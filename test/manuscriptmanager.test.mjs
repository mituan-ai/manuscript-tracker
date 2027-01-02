import test from 'node:test';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import mm from '../adapters/manuscriptmanager.js';
import { EXTRACTORS } from '../lib/extract.js';
import { connectionOrigins, platformOrigins, queryOrigins, sessionSiteOf } from '../lib/hosts.js';
import { credentialOriginOk, trackedRequest } from '../lib/http.js';
import { pagePlatform } from '../lib/report.js';
import { stageOf } from '../lib/normalize.js';
import { CRED_ID } from '../lib/vault.js';

globalThis.chrome = { permissions: { contains: async () => true } };
const id = 'manuscriptmanager';
const base = 'https://aams.manuscriptmanager.net';
const root = base + '/sLib/v5/';
const dash = root + 'authordash2.php';
const extract = (name, html) => EXTRACTORS[name](parseHTML(html).document);
function context(request, sites = { aams: { version: 'v5' } }) {
  let state = { sites };
  return { extract, request, alive: () => true, getState: () => state, updateState: fn => { state = fn(state); }, getCred: () => null };
}
const row = (group, label, number = '') => `<tr class="list-item" data-monitor-category="${group}" data-submission-id="random">
  <td data-order="2026-09-03"><span class="label">${label}</span><b>A title</b>
  <div>${number && 'Manuscript ID: ' + number}</div><div hidden>This manuscript is requested withdrawn</div></td></tr>`;
const list = (rows, counts) => `<span class="footer-company-name">Example Journal</span>
  ${['', 'drafts', 'in-review', 'awaiting-revision', 'decided'].map((key, i) => `<span data-count-for="${key}">${counts[i]}</span>`).join('')}
  <table id="submissions-list"><thead><tr><th>Title / Manuscript ID</th></tr></thead><tbody>${rows}</tbody></table>`;
const empty = list('<tr><td class="dt-empty">No data available in table</td></tr>', [0, 0, 0, 0, 0]);
const draft = row('drafts', 'Draft');
const full = list(draft + row('in-review', 'Submitted', 'A-34') + row('awaiting-revision', 'Minor revision') +
  row('decided', 'Decision Accept', 'A-35') + row('decided', 'Withdrawn', 'A-36'), [5, 1, 1, 1, 2]);
const run = text => mm.run(context(async url => ({ status: 200, url, text })));

test('ManuscriptManager 只申请一项可选权限，诊断识别作者页，密码只发给同刊登录接口', () => {
  for (const origins of [connectionOrigins, platformOrigins, queryOrigins]) assert.deepEqual(origins(id), ['https://*.manuscriptmanager.net/*']);
  assert.equal(pagePlatform(dash), id);
  assert.equal(pagePlatform(root + 'login.php?paramScreen=x'), id);
  assert.equal(sessionSiteOf(dash), id);
  assert.equal(sessionSiteOf(dash.replace('aams.', 'www.')), null);
  assert.ok(!CRED_ID.test(id));
  const account = id + ':aams';
  assert.ok(CRED_ID.test(account));
  const auth = root + 'router.php/login/auth';
  assert.ok(credentialOriginOk(account, auth));
  for (const url of [dash, auth.replace('aams', 'other'), auth.replace('https', 'http'), auth + '?next=x', auth.replace('.net', '.net.invalid')])
    assert.ok(!credentialOriginOk(account, url));
});

test('ManuscriptManager 明确空表或只有草稿才报零篇', async () => {
  for (const html of [empty, list(draft, [1, 1, 0, 0, 0])]) assert.deepEqual((await run(html)).items, []);
  for (const html of [list('', [0, 0, 0, 0, 0]), '<table></table>', empty.replace('dt-empty', 'error')])
    await assert.rejects(run(html), { code: 'parse-error' });
});

test('ManuscriptManager 按分类和标签区分阶段，稿号优先，无号键不随加密串变化', async () => {
  const { items } = await run(full);
  assert.deepEqual(items.map(it => stageOf(it.status, it.section, it.platform)), ['submitted', 'revision', 'accepted', 'withdrawn']);
  assert.equal(stageOf('Decision Reject', 'decided', id), 'rejected');
  assert.equal(stageOf('Pending', 'in-review', id), 'reviewing');
  assert.equal(stageOf('Pending', 'awaiting-revision', id), 'revision');
  assert.equal(items[0].key, id + ':aams:A-34');
  assert.equal(items[0].venue, 'Example Journal');
  assert.equal(items[1].status, 'Minor revision');
  assert.match(items[1].key, /:title:[a-f0-9]{64}$/);
  assert.deepEqual((await run(full.replaceAll('random', 'changed'))).items, items);
});

test('ManuscriptManager 分类计数冲突、缺行、缺状态、重复键均拒收整刊', async () => {
  for (const html of [full.replace('decided">2', 'decided">1'), full.replace('list-item', 'unknown'), full.replace('</tbody>', ''),
    full.replace('Minor revision', ''), full.replace('A-36', 'A-35'), full.replace('data-count-for="drafts"', '')])
    await assert.rejects(run(html), { code: 'parse-error' });
});

test('ManuscriptManager 过期 302、浏览器不透明跳转和 401 都提示登录', async () => {
  for (const status of [302, 0, 401]) await assert.rejects(mm.run(context(async (url, opts) => {
    assert.equal(opts.redirect, 'manual');
    return { status, url, text: empty };
  })), { code: 'need-human' });
});

const login = `<form id="sign-in-form" data-route="/login/auth"><input name="password"></form>
  <input type="hidden" name="router[0]" value="route"><input type="hidden" name="dbName" value="db">
  <input type="hidden" name="debug" value="0">`;
function renewal(t, result) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push(url);
    const reply = (text, final = url) => Object.defineProperty(new Response(text), 'url', { value: final });
    if (url === dash) return new Response(null, { status: 302 });
    if (url === base + '/aams') return reply(login, root + 'login.php?paramScreen=x');
    if (url === root + 'router.php/login/auth') {
      assert.equal(init.redirect, 'manual');
      assert.ok(init.body instanceof FormData);
      assert.deepEqual(Object.fromEntries(init.body), { email: 'test@example.invalid', password: 'offline',
        dbName: 'db', 'context[dbName]': 'db', debug: '0', 'context[debug]': '0', 0: 'route', 'routers[0]': 'route' });
      return typeof result === 'function' ? result() : Response.json(result);
    }
    if (url === root + 'role.php') return reply('<a class="role-select" href="redirect.php?option=role&amp;paramScreen=x">Author</a>');
    assert.equal(url, root + 'redirect.php?option=role&paramScreen=x');
    return reply(full, dash);
  });
  const ctx = context(trackedRequest([]));
  ctx.getCred = key => {
    assert.equal(key, id + ':aams');
    return { username: 'test@example.invalid', password: 'offline', savedAt: 123 };
  };
  return { ctx, calls };
}

test('ManuscriptManager 从期刊入口取隐藏值，以 multipart 续登并选 Author 后读取', async t => {
  const { ctx, calls } = renewal(t, { isAuthorized: true, redirect: './role.php' });
  assert.equal((await mm.run(ctx)).items.length, 4);
  assert.equal(calls.length, 5);
});

for (const rateLimited of [false, true]) test('ManuscriptManager ' + (rateLimited ? '限流' : '密码错误') + '后不重试该刊密码', async t => {
  const { ctx, calls } = renewal(t, { isAuthorized: false, rateLimited });
  for (let i = 0; i < 2; i++) await assert.rejects(mm.run(ctx), { code: 'need-human' });
  assert.equal(calls.length, 4);
  assert.equal(calls.at(-1), dash);
});

for (const [status, body, error, stop] of [
  [429, '{', { code: 'need-human' }, true],
  [503, 'Unavailable', /HTTP 503/, false],
  [503, '{"isAuthorized":false}', /HTTP 503/, false],
  [424, '{"rateLimited":true}', /HTTP 424/, false],
  [200, '{', { code: 'parse-error' }, false],
  [200, '{"rateLimited":"false"}', { code: 'parse-error' }, false],
  [200, '{}', { code: 'parse-error' }, false],
  [401, '{"isAuthorized":false}', { code: 'need-human' }, true],
]) test('ManuscriptManager 认证 HTTP ' + status + ' ' + body + ' 仅明确拒绝或限流时停用', async t => {
  const { ctx, calls } = renewal(t, () => new Response(body, { status }));
  for (let i = 0; i < 2; i++) await assert.rejects(mm.run(ctx), error);
  assert.equal(calls.filter(url => url.endsWith('/login/auth')).length, stop ? 1 : 2);
  assert.equal(ctx.getState().rejected?.aams, stop ? 'manuscriptmanager:aams@123' : undefined);
});

for (const name of ['mmLogin', 'mmAuthor']) test('ManuscriptManager ' + name + ' 结构缺失不记密码被拒', async t => {
  const { ctx } = renewal(t, { isAuthorized: true });
  ctx.extract = (key, html) => key === name ? null : extract(key, html);
  await assert.rejects(mm.run(ctx), { code: 'parse-error' });
  assert.equal(ctx.getState().rejected, undefined);
});

test('ManuscriptManager 各刊按自身版本查询，一刊过期不借另一刊账号', async () => {
  const ctx = context(async url => {
    if (url === dash) return { status: 401 };
    assert.equal(url, 'https://jus.manuscriptmanager.net/sLib/v4/authordash2.php');
    return { status: 200, text: full };
  }, { aams: { version: 'v5' }, jus: { version: 'v4' } });
  ctx.getCred = key => { assert.equal(key, id + ':aams'); return null; };
  const result = await mm.run(ctx);
  assert.equal(result.warnings.length, 1);
  assert.equal(result.items[0].key, id + ':jus:A-34');
  assert.deepEqual(ctx.getState().expired, ['aams']);
});

const local = new URL('./fixtures.local/manuscriptmanager/', import.meta.url);
const files = ['empty', 'empty.dom', 'draft', 'draft.dom', 'draft-untitled'].map(name => 'authordash2-' + name + '.html');
const missing = files.filter(name => !existsSync(new URL(name, local)));
test('ManuscriptManager 本地作者页原始响应和渲染结果均能读出刊名和零篇正式稿', { skip: missing.length ? '缺少本机样本：' + missing.join('、') : false }, async () => {
  for (const name of files) {
    const html = readFileSync(new URL(name, local), 'utf8');
    const ctx = context(async () => ({ status: 200, text: html }));
    assert.deepEqual((await mm.run(ctx)).items, []);
    assert.equal(ctx.getState().sites.aams.journal, 'Annals, Academy of Medicine, Singapore');
  }
});

test('ManuscriptManager 登录页只捕获登录表单，显示限流后丢弃暂存密码', async () => {
  const { document } = parseHTML(`<html><body><form id="sign-in-form" data-route="/login/auth">
    <input id="account-email" name="email"><input id="password" name="password" type="password">
    <button id="sign-in-submit-button">Sign in</button></form><form><button id="reset">Reset</button></form>
    <div id="sign-in-rate-limit-error"></div></body></html>`);
  const window = {}, messages = [], timers = [];
  window.top = window;
  let limited = false;
  document.querySelector('#password').getClientRects = () => [{}];
  document.querySelector('#sign-in-rate-limit-error').getClientRects = () => limited ? [{}] : [];
  const runtime = { id: 'demo', onMessage: { addListener() {} }, sendMessage: async msg => {
    messages.push(msg);
    return { role: 'normal', capture: true };
  } };
  runInNewContext(readFileSync(new URL('../content/login.js', import.meta.url), 'utf8'), {
    window, document, location: new URL(root + 'login.php?paramScreen=x'), URL, chrome: { runtime }, addEventListener() {}, setTimeout: fn => timers.push(fn),
  });
  await new Promise(setImmediate);
  document.querySelector('#account-email').value = 'test@example.invalid';
  document.querySelector('#password').value = 'offline';
  document.querySelector('#reset').click();
  assert.equal(messages.length, 1);
  document.querySelector('#sign-in-submit-button').click();
  limited = true;
  timers[0]();
  assert.deepEqual(messages.map(m => m.type), ['tracker:hello', 'tracker:capture', 'tracker:loginError']);
  assert.deepEqual([messages[1].platform, messages[1].username, messages[1].password], [id, 'test@example.invalid', 'offline']);
});

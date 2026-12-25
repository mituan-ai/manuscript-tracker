import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import './fake.mjs';
import nestor from '../adapters/nestor.js';
import { EXTRACTORS } from '../lib/extract.js';
import { connectionOrigins, nestorJournal, orcidKeyOf, orcidReturnOf, platformOrigins, sessionSiteOf } from '../lib/hosts.js';
import { credentialOriginOk } from '../lib/http.js';
import { resolveItems } from '../lib/normalize.js';
import { cleanVault, newItems } from '../lib/backup.js';
import { pageSummary } from '../lib/report.js';
import { signInWindow } from '../lib/worker.js';

const origin = 'https://nestor.aanda.org';
const dashboard = origin + '/demo/dashboard';
const login = origin + '/login/demo';
const account = { username: 'test@example.org', password: 'test-only' };
const form = '<form method="post"><input id="inputEmail"><input id="inputPassword" type="password"><input type="hidden" name="_csrf_token" value="abc"><button type="submit">Log me in</button></form><a href="/redirect/orcid/auth">ORCID</a>';
const doc = (html) => parseHTML('<html><body>' + html + '</body></html>').document;
// 按实测空看板构造，非空行均为虚构。特意用另一个期刊代码。
const empty = '<li class="list-group-item"><i>No article</i></li>';
const board = (...rows) => '<a id="navbarDropdownMenuJournals" href="/demo/dashboard">Demo Journal</a><span id="navbarDropdownMenuRoles">Author</span>' +
  ['To-do list', 'In progress', 'Finished'].map((name, i) => '<div class="card"><div class="card-header"><h4>' + name +
    '</h4></div><div class="card-block"><ul class="list-group list-group-flush">' + (rows[i] ?? empty) + '</ul></div></div>').join('');
const full = board(
  '<li><a href="/demo/user/submission/71/show">Example A</a><span class="status">Upload files</span></li>',
  '<li><a href="/demo/article/72">Example B</a><b>DEMO-12345</b><span>Under review</span></li>',
  '<li>Manuscript ID: TEST-28 <h5>Example C</h5> Status: Accepted</li><li><a href="/demo/submission/74">Example D</a><span class="badge">Archived</span></li>',
);
const context = (html, url = dashboard, status = 200) => ({
  getState: async (id) => id === 'orcid' ? { usedBy: { nestor: 1 } } : { journal: 'demo', connected: true },
  getCred: async () => null,
  request: async (u) => { assert.equal(u, dashboard); return { text: html, url, status }; },
  extract: async (name, text, u) => EXTRACTORS[name](doc(text), u),
  log() {},
});

test('NESTOR 后台读取三栏，稿号优先于内部编号，恢复备份后仍保留分栏', async () => {
  const { items } = await nestor.run(context(full));
  assert.deepEqual(items.map((x) => x.manuscriptId), ['71', 'DEMO-12345', 'TEST-28', '74']);
  assert.deepEqual(items.map((x) => x.title), ['Example A', 'Example B', 'Example C', 'Example D']);
  assert.equal(items[1].key, 'nestor:demo:DEMO-12345');
  assert.ok(items.every((x) => x.url === dashboard && x.venue === 'Demo Journal'));
  const saved = newItems({}, Object.fromEntries(items.map((x) => [x.key, x])), new Set(['nestor']));
  assert.deepEqual(resolveItems(saved).map((x) => x.stage), ['revision', 'reviewing', 'accepted', 'expired']);
});

const progressRow = (status) => `<li class="list-group-item">
  <div><div><div><div><span class="font-italic">DEMO12345-26</span> ${status}</div>
    <div class="article-title">Example E</div><div>Demo authors</div></div></div></div>
  <div><div><a href="/demo/article/75"><span>View</span></a></div></div>
</li>`;

for (const label of [' class="label label-inverse-primary-border"', '']) {
  test(`NESTOR 从${label ? '看板标签' : '无类名的 span'}读取 Registration，按正式稿号显示已投稿`, async () => {
    const row = progressRow(`<span${label}>Registration</span>`);
    const { items } = await nestor.run(context(board(empty, row)));
    assert.equal(items.length, 1);
    assert.equal(items[0].manuscriptId, 'DEMO12345-26');
    assert.equal(items[0].status, 'Registration');
    assert.equal(resolveItems({ [items[0].key]: items[0] })[0].stage, 'submitted');
  });
}

test('NESTOR 保留看板标签里的未知状态，忽略标题和链接中的标签', async () => {
  const row = progressRow('<span class="label">Demo phase</span>');
  const { items } = await nestor.run(context(board(empty, row)));
  assert.equal(items[0].status, 'Demo phase');
  const missing = progressRow('').replace('Example E', '<span class="label">Registration</span>')
    .replace('<span>View</span>', '<span class="label">Accepted</span>');
  await assert.rejects(nestor.run(context(board(empty, missing))), { code: 'parse-error', message: /缺少字段 status/ });
});

const finalize = '<a href="/demo/edit/article/uuid/0123456789abcdef0123456789abcdef">Finalize submission</a>';
const draft = `<li class="list-group-item">
  <div class="article-reference"><span class="font-italic">Reference pending</span> —
    <span class="label label-inverse-info-border">Article in preparation</span></div>
  <div class="article-title font-italic">Title pending</div>
  ${finalize}<button id="delete_0123456789abcdef0123456789abcdef">Delete article</button>
</li>`;

test('NESTOR 跳过未投完的草稿，同栏及其他栏的正式稿件照常读出', async () => {
  const todo = '<li><span class="article-number">DEMO-17</span><span class="status">Upload files</span></li>';
  const active = '<li><a href="/demo/article/72">Demo paper</a><span class="status">Under review</span></li>';
  const { items } = await nestor.run(context(board(draft + todo, active)));
  assert.deepEqual(items.map((it) => [it.section, it.manuscriptId, it.status]), [
    ['To-do list', 'DEMO-17', 'Upload files'], ['In progress', '72', 'Under review'],
  ]);
});

test('NESTOR 只有草稿时正常返回零篇，组合标记和单独的完成投稿链接都能识别', async () => {
  for (const row of [draft, draft.replace(finalize, ''), '<li>' + finalize + '</li>'])
    assert.deepEqual(await nestor.run(context(board(row))), { items: [] });
});

test('NESTOR 有正式稿号的编辑行缺状态仍报错，不把单个提示或无关链接当成草稿', async () => {
  const numbered = '<li><span class="article-number">DEMO-17</span>' + finalize + '</li>';
  await assert.rejects(nestor.run(context(board(draft + numbered))), { code: 'parse-error', message: /缺少字段 status/ });
  for (const row of [
    draft.replace(finalize, '').replace('Article in preparation', ''),
    '<li>' + finalize.replace('Finalize submission', 'View article') + '</li>',
    '<li>' + finalize.replace('/demo/', '/other/') + '</li>',
  ]) await assert.rejects(nestor.run(context(board(row))), { code: 'parse-error', message: /manuscriptId/ });
});

test('NESTOR 三栏明确为空时报零，缺栏、列表空壳、身份不对、HTTP 错误分别报错', async () => {
  assert.deepEqual(await nestor.run(context(board())), { items: [] });
  assert.equal(EXTRACTORS.nestorPage(doc(board()), origin + '/dashboard').journal, 'demo');
  for (const html of [board().replace('Finished', 'Other'), board(''), board().replace(empty, '<li></li>')])
    await assert.rejects(nestor.run(context(html)), { code: 'parse-error' });
  await assert.rejects(nestor.run(context(board().replace('Author', 'Reviewer'))), { code: 'need-human', message: /作者身份/ });
  await assert.rejects(nestor.run(context(board(), dashboard, 404)), /HTTP 404/);
  await assert.rejects(nestor.run(context('')), /未能读取/);
});

test('NESTOR 缺稿号或状态整次报错，日志和页面诊断的行骨架不带标题、属性值、链接', async () => {
  const bad = board(empty, '<li class="private"><h5>Private review title</h5><a href="https://example.org/article/87654">Secret</a></li>');
  const logs = [];
  await assert.rejects(nestor.run({ ...context(bad), log: (s) => logs.push(s) }), { code: 'parse-error', message: /In progress.*manuscriptId.*status/ });
  assert.match(logs.at(-1), /li\(h5 a\)/);
  assert.doesNotMatch(logs.join(' ') + pageSummary(doc(bad), dashboard).outline, /private|secret|example|87654/i);
  await assert.rejects(nestor.run(context(board('<li>DEMO-12345</li>'))), /status/);
  await assert.rejects(nestor.run(context(board('<li><span class="status">Under review</span></li>'))), /manuscriptId/);
});

test('NESTOR 只申请本站可选权限，从登录和稿件地址取期刊代码，密码只给本站登录页', async (t) => {
  for (const url of [login, dashboard, origin + '/demo/user/submission/new']) {
    assert.equal(sessionSiteOf(url), 'nestor');
    assert.equal(nestorJournal(url), 'demo');
  }
  assert.equal(nestorJournal(origin + '/aa/dashboard?x'), 'aa');
  assert.equal(nestorJournal(origin + '/redirect/orcid/auth'), null);
  assert.equal(nestor.openUrlFor({}), origin + '/dashboard');
  for (const url of [login.replace('https:', 'http:'), login.replace('.org', '.org.evil.test'), login.replace('.org', '.org:9999')]) {
    assert.equal(sessionSiteOf(url), null);
    assert.equal(nestorJournal(url), null);
    assert.ok(!credentialOriginOk('nestor', url));
  }
  assert.ok(credentialOriginOk('nestor', login));
  assert.ok(!credentialOriginOk('nestor', dashboard));
  assert.ok(!credentialOriginOk('orcid', login));
  assert.equal(cleanVault({ creds: { nestor: account } }).creds.nestor.username, account.username);
  const origins = [origin + '/*'];
  assert.deepEqual(connectionOrigins('nestor'), origins);
  assert.deepEqual(platformOrigins('nestor'), origins);
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url)));
  assert.ok(!manifest.host_permissions.includes(origins[0]));
  t.mock.method(chrome.permissions, 'contains', async ({ origins: got }) => { assert.deepEqual(got, origins); return false; });
  await assert.rejects(nestor.run({}), { code: 'need-credential' });
});

test('NESTOR 登录页转到最小化窗口，直接读窗口里的看板，不在后台重发', async () => {
  const ctx = context(form);
  assert.equal(EXTRACTORS.nestorPage(doc(form), dashboard).kind, 'login');
  let reads = 0;
  chrome.tabs = { sendMessage: async (id, msg) => {
    assert.equal(id, 7);
    assert.equal(msg.type, 'tracker:html');
    reads++;
    return { html: full, url: dashboard };
  } };
  try {
    const result = await nestor.run({ ...ctx, getCred: async () => account, signIn: async (opts) => {
      assert.equal(opts.url, dashboard);
      assert.equal(opts.credId, 'nestor');
      assert.ok(opts.atLogin({ url: login }));
      assert.ok(!opts.ready({}, { url: login }));
      assert.ok(opts.ready({}, { url: dashboard }));
      return opts.check({ tabId: 7 });
    } });
    assert.equal(result.items.length, 4);
    assert.equal(reads, 1);
  } finally {
    delete chrome.tabs;
  }
});

test('NESTOR 未登录、等待超时和 DataDome 拦截分别提示，人机验证不重试', async (t) => {
  await assert.rejects(nestor.run({ ...context(form, login), signIn: async () => null }), { code: 'need-human', message: /未登录/ });
  chrome.windows = { create: async () => ({ id: 4, tabs: [{ id: 7 }] }) };
  t.after(() => { delete chrome.windows; });
  const ctx = { ...context(form, login), getCred: async () => account };
  ctx.signIn = (opts) => signInWindow(ctx, { ...opts, timeoutMs: 0 });
  await assert.rejects(nestor.run(ctx), { code: 'need-human', message: /超时/, windowId: 4 });
  await assert.rejects(nestor.run(context('<script src="https://geo.captcha-delivery.com/captcha/"></script>', login, 403)), { code: 'need-human', message: /人机验证/ });
});

const script = readFileSync(new URL('../content/login.js', import.meta.url), 'utf8');

// 页面脚本不能 import，连同正则标志一起比对两处实际使用的表达式。
test('NESTOR 页面脚本和后台使用相同的 DataDome 识别规则', () => {
  const adapter = readFileSync(new URL('../adapters/nestor.js', import.meta.url), 'utf8');
  const pattern = (source) => source.match(/(\/[^\n]*?datadome[^\n]*?\/[a-z]*)\.test\(/i)?.[1];
  const expected = pattern(adapter);
  assert.ok(expected);
  assert.equal(pattern(script), expected);
});

async function simulate(url, html, info) {
  const document = doc(html);
  const window = {};
  window.top = window;
  const messages = [], clicks = [];
  const location = new URL(url);
  location.assign = (url) => clicks.push(url);
  for (const el of document.querySelectorAll('*')) el.getClientRects = () => [{}];
  document.addEventListener('click', (e) => clicks.push(e.target.tagName));
  const runtime = { id: 'demo', onMessage: { addListener() {} }, sendMessage: async (msg) => {
    messages.push(msg);
    return msg.type === 'tracker:hello' ? info : { ok: true };
  } };
  runInNewContext(script, {
    chrome: { runtime }, window, document, location, URL, Event: document.defaultView.Event,
    sessionStorage: { getItem: (k) => k === 'tracker-orcid-filled' ? '1' : null, setItem() {} },
    setTimeout: (fn, ms) => { if (ms === 400) fn(); },
  });
  await new Promise(setImmediate);
  return { document, messages, clicks };
}

test('NESTOR 手动提交记账号，自动登录保留防伪令牌，表单缺失或验证页不提交', async () => {
  const manual = await simulate(login, form, { role: 'normal', capture: true });
  manual.document.querySelector('#inputEmail').value = account.username;
  manual.document.querySelector('#inputPassword').value = account.password;
  manual.document.querySelector('button').click();
  assert.equal(manual.messages.find((m) => m.type === 'tracker:capture').platform, 'nestor');
  const worker = { role: 'worker', platform: 'nestor', ...account };
  const auto = await simulate(login, form, worker);
  assert.deepEqual(auto.clicks, ['BUTTON']);
  assert.equal(auto.document.querySelector('#inputEmail').value, account.username);
  assert.equal(auto.document.querySelector('#inputPassword').value, account.password);
  assert.equal(auto.document.querySelector('[name=_csrf_token]').value, 'abc');
  const broken = await simulate(login, form.replace('_csrf_token', 'other'), worker);
  assert.equal(broken.messages.at(-1).page.kind, 'missing-form');
  const blocked = await simulate(login, form + '<iframe src="https://geo.captcha-delivery.com/"></iframe>', worker);
  assert.deepEqual(blocked.clicks, []);
  assert.equal(blocked.messages.at(-1).page.kind, 'verification');
});

test('NESTOR 只用已关联的 ORCID，核对回跳地址，即使填过密码也不点授权', async () => {
  const url = 'https://orcid.org/signin?redirect_uri=' + encodeURIComponent(origin + '/orcid/callback');
  assert.equal(orcidKeyOf('nestor', login), 'nestor');
  assert.equal(orcidReturnOf(url), 'nestor');
  assert.equal(orcidReturnOf(url.replace('aanda.org', 'aanda.org.evil.test')), null);
  assert.equal(orcidReturnOf(url.replace('orcid%2Fcallback', 'account')), null);
  const ctx = { ...context(form, login), getCred: async (id) => id === 'orcid' ? account : null };
  await assert.rejects(nestor.run({ ...ctx, signIn: async (opts) => {
    assert.equal(opts.credId, 'orcid');
    assert.equal(opts.orcid, 'nestor');
    return null;
  } }), { code: 'need-human' });
  const worker = { role: 'worker', platform: 'nestor', via: 'orcid' };
  assert.deepEqual((await simulate(login, form, worker)).clicks, ['/redirect/orcid/auth']);
  const consent = await simulate(url.replace('/signin', '/oauth/authorize'), '<button id="authorize-button"></button>', worker);
  assert.deepEqual(consent.clicks, []);
  assert.equal(consent.messages.at(-1).page.kind, 'consent');
});

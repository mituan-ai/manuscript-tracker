import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import { mockWorkerTab } from './helpers/fake.mjs';
import inderscience from '../adapters/inderscience.js';
import { EXTRACTORS } from '../lib/extract.js';
import { platformOrigins, connectionOrigins, queryOrigins, sessionSiteOf, SESSION_SITES } from '../lib/hosts.js';
import { SIGN_IN_FAILED, signInTab, isWorkerTab, onWorkerAttempt, onWorkerPage } from '../lib/worker.js';
import { credentialOriginOk } from '../lib/http.js';
import { stageOf } from '../lib/normalize.js';
import { cleanVault } from '../lib/backup.js';
import { NATIVE_HOSTS } from '../lib/scan.js';

const host = 'https://www.indersciencesubmissions.com';
const bare = 'https://indersciencesubmissions.com';
const list = host + '/track/index.php?mode=c';
const login = '<form method="post"><input name="txtUsername"><input type="password" name="txtPassword"><input type="submit" name="cmdSubmit" value="Log in"></form>';
const signed = '<p class="login">Logged in as: sample <a href="/session/index.php?action=logout">Log out</a></p>';
const headers = '<tr><td>Submission ID</td><td>Submission Title</td><td>Submission Date</td><td>Action</td><td>Status</td></tr>';
const table = (rows, head = headers) => signed + '<p id="breadcrumbtrail">Home › Your Submissions</p><table><tr><td>' +
  '<table id="myTable1"><thead>' + head + '</thead><tbody>' + rows + '</tbody></table>' +
  '<b>STATUS GUIDE</b><ul><li>Incomplete</li></ul></td></tr></table><div hidden>' + login + '</div>';
const row = (id, status, action = '', date = '05-Feb-2026') => '<tr><td>' + id + '</td><td>Example title</td><td>' + date +
  '</td><td>' + action + '</td><td><span><b>' + status + ' </b></span></td></tr>';
const empty = table('<tr><td colspan="5">You have no submitted articles. <a>Submit a new article</a></td></tr>', '<tr><td colspan="5">&nbsp;</td></tr>');
const context = (html, url = list, status = 200) => {
  const state = { connected: true };
  const logs = [];
  return {
    state, logs, getState: async () => state, setState: async (patch) => Object.assign(state, patch),
    log: (msg) => logs.push(msg), signIn: assert.fail,
    request: async (u) => { assert.equal(u, list); return { text: html, url, status }; },
    extract: async (name, text, u) => EXTRACTORS[name](parseHTML('<html><body>' + text + '</body></html>').document, u),
  };
};

test('Inderscience 只读取作者已投稿列表，跳过草稿和审稿任务，日志只含计数', async () => {
  const ctx = context(table(row('DEMO-101', 'Final Review') + row('DEMO-102', 'Incomplete') +
    row('DEMO-103', 'Under review', 'Review Manuscript') + row('DEMO-104', '', 'Continue Submission')));
  assert.deepEqual((await inderscience.run(ctx)).items, [{
    key: 'inderscience:DEMO-101', platform: 'inderscience', venue: 'DEMO', manuscriptId: 'DEMO-101',
    title: 'Example title', status: 'Final Review', submittedAt: new Date(2026, 1, 5).getTime(), url: list,
  }]);
  assert.deepEqual(ctx.logs, ['Inderscience total=4 author=1 drafts=2 reviewer=1 missing=0 skipped=3']);
  assert.deepEqual(await inderscience.run(context(table(row('', 'Incomplete')))), { items: [] });
  await assert.rejects(inderscience.run(context(empty, list.replace('mode=c', 'mode=d'))), { code: 'parse-error' });
  await assert.rejects(inderscience.run(context(empty.replace('Your Submissions', 'Reviewer Tasks'))), { code: 'parse-error' });
});

test('Inderscience 明确空页才报零，缺字段和陌生结构只记页面骨架，登录页、拦截和读取失败分别处理', async () => {
  assert.deepEqual(await inderscience.run(context(empty)), { items: [] });
  for (const html of [table(''), '<main>Private</main>', table(row('DEMO-201', '')), table(row('', 'Accepted')), table(row('DEMO-201', 'Rejected').replace('Example title', ''))]) {
    const ctx = context(html);
    await assert.rejects(inderscience.run(ctx), { code: 'parse-error', message: /未认出|缺少字段/ });
    assert.match(ctx.state.failure.outline, /body/);
    assert.doesNotMatch(JSON.stringify([ctx.logs, ctx.state.failure]), /Private|sample|DEMO|Example|Accepted|Rejected|txtPassword/);
  }
  await assert.rejects(inderscience.run(context('')), /未能读取/);
  await assert.rejects(inderscience.run(context(empty, list, 404)), /HTTP 404/);
  for (const [html, http] of [['<iframe src="/_Incapsula_Resource?demo"></iframe>', 200], ['Incapsula incident ID', 403], ['Access Denied by Imperva', 503]])
    await assert.rejects(inderscience.run(context(html, list, http)), { code: 'need-human', message: /人机验证/ });
});

test('Inderscience 只有缺日期时补读本站详情，不访问其他动作和外站链接', async () => {
  const detail = host + '/track/index.php?action=view&intSubmissionId=305';
  const link = (href) => '<a href="' + href + '">View</a>';
  const ctx = context(table(row('DEMO-305', 'Accepted', link(detail + '&token=private'), '') + row('DEMO-306', 'Screening', link(detail.replace('305', '306')))));
  const requests = [];
  const read = ctx.request;
  ctx.request = async (url) => {
    requests.push(url);
    return url === list ? read(url) : { url, status: 200, text: '<table><tr><td>Submission Date:</td><td>24-Jan-2026</td></tr></table>' };
  };
  const { items } = await inderscience.run(ctx);
  assert.equal(items[0].submittedAt, new Date(2026, 0, 24).getTime());
  assert.equal(items[0].url, detail);
  assert.deepEqual(requests, [list, detail]);
  for (const href of [detail.replace('view', 'delete'), detail.replace('.com', '.com.invalid')])
    await assert.rejects(inderscience.run(context(table(row('DEMO-305', 'Accepted', link(href), '')))), /submittedAt/);
});

test('Inderscience 会话失效只尝试一次，错密、超时和无账号分别提示', async () => {
  for (const ctx of [context(login), context('', list, 401)]) {
    let windows = 0;
    ctx.signIn = async (opts) => {
      windows++;
      assert.equal(opts.url, host + '/index.php');
      assert.equal(opts.credId, 'inderscience');
      assert.equal(opts.maxAttempts, 1);
      assert.equal(await opts.ready({ page: { kind: 'login' } }), false);
      assert.equal(await opts.ready({ page: { kind: 'signed-in' } }), true);
      await assert.rejects(opts.ready({ attempts: 1, page: { kind: 'rejected' } }), { code: 'auth-rejected' });
      assert.match(opts.timeoutError().message, /超时/);
      return null;
    };
    await assert.rejects(inderscience.run(ctx), { code: 'need-human', message: /请登录一次 Inderscience/ });
    assert.equal(windows, 1);
  }
});

test('Inderscience 提交后跳到裸域登录页只回查一次 www，确认成功即关闭标签页，否则仍处理拒绝和验证', async (t) => {
  t.mock.method(globalThis, 'setTimeout', (fn) => setImmediate(fn));
  for (const [html, last] of [[empty], [table(row('DEMO-901', 'Screening'))], [login, 'rejected'], [login, 'verification']]) {
    const ctx = context(login);
    const events = [];
    const pages = ['login', 'login', 'login', last];
    mockWorkerTab(t, 7, { remove: async () => events.push('close'), get: async (id) => {
      const kind = pages.shift();
      if (!kind) return null;
      const url = (pages.length === 3 ? host : bare) + '/index.php';
      onWorkerPage(id, { kind, url });
      if (kind === 'login' && onWorkerAttempt(id)) events.push('submit');
      return { url, status: 'complete' };
    } });
    ctx.getCred = async () => ({ username: 'demo', password: 'offline' });
    ctx.signIn = (opts) => signInTab(ctx, opts);
    ctx.request = async (url) => {
      events.push(url);
      return { url, status: 200, text: events.length === 1 ? login : html };
    };
    if (last === 'verification') await assert.rejects(inderscience.run(ctx), { code: 'need-human', tabId: 7 });
    else if (last === 'rejected') await assert.rejects(inderscience.run(ctx), { code: 'auth-rejected' });
    else {
      const { items } = await inderscience.run(ctx);
      assert.deepEqual(items.map((item) => item.manuscriptId), html === empty ? [] : ['DEMO-901']);
      assert.equal(pages.length, 2);
    }
    assert.deepEqual(events, [list, 'submit', list, ...(last === 'verification' ? [] : ['close'])]);
  }
});

const script = readFileSync(new URL('../content/login.js', import.meta.url), 'utf8');
async function simulate(url, html, info) {
  const { document, Event } = parseHTML('<html><body>' + html + '</body></html>');
  const window = {};
  window.top = window;
  const messages = [], clicks = [];
  for (const form of document.querySelectorAll('form')) {
    form.method = form.getAttribute('method');
    form.action = new URL(form.getAttribute('action') || url, url).href;
    for (const el of form.querySelectorAll('input')) {
      el.form = form;
      el.getClientRects = () => form.closest('[hidden]') ? [] : [{}];
    }
  }
  document.addEventListener('click', (e) => clicks.push(e.target.name));
  const runtime = { id: 'demo', onMessage: { addListener() {} }, sendMessage: async (msg) => {
    messages.push(msg);
    return msg.type === 'tracker:hello' ? info : { ok: true };
  } };
  runInNewContext(script, { chrome: { runtime }, window, document, location: new URL(url), URL, Event,
    setTimeout: (fn, ms) => { if (ms === 400) fn(); } });
  await new Promise(setImmediate);
  return { document, messages, clicks };
}

test('Inderscience 两个登录站都能记账号、填表、识别错密和登录成功，拒绝跨源表单', async () => {
  const worker = { role: 'worker', username: 'sample', password: 'offline' };
  for (const origin of [host, bare]) {
    const url = origin + '/index.php';
    const form = login.replace('<form', '<form action="' + url + '?action=login"');
    const manual = await simulate(url, form, { role: 'normal', capture: true });
    assert.equal(manual.messages[0].loginForm, true);
    manual.document.querySelector('[name=txtUsername]').value = worker.username;
    manual.document.querySelector('[name=txtPassword]').value = worker.password;
    manual.document.querySelector('[name=cmdSubmit]').click();
    const captured = manual.messages.at(-1);
    assert.equal(captured.type, 'tracker:capture');
    assert.equal(captured.platform, 'inderscience');
    assert.equal(captured.username, worker.username);
    assert.equal(captured.password, worker.password);
    const auto = await simulate(url, form, worker);
    assert.deepEqual(auto.clicks, ['cmdSubmit']);
    assert.equal(auto.document.querySelector('[name=txtUsername]').value, worker.username);
    assert.equal(auto.document.querySelector('[name=txtPassword]').value, worker.password);
    const error = await simulate(url, '<p>Incorrect username or password</p>' + form, worker);
    assert.equal(error.messages.at(-1).page.kind, 'rejected');
    assert.deepEqual(error.clicks, []);
    const board = await simulate(origin + '/track/index.php', empty.replace('as:', 'as'), worker);
    assert.equal(board.messages[0].authorPage, true);
    assert.equal(board.messages.at(-1).page.kind, 'signed-in');
    const cross = await simulate(url, form.replace(origin, origin === bare ? host : bare), worker);
    assert.equal(cross.messages[0].loginForm, false);
    assert.deepEqual(cross.clicks, []);
  }
});

test('Inderscience 后台读取 www，续登标签页同源读列表和缺日期的详情，入库链接统一用 www', async (t) => {
  const path = '/track/index.php?action=view&intSubmissionId=305';
  const requests = [];
  t.after(() => { delete chrome.tabs; });
  chrome.tabs = { sendMessage: async (tabId, { type, url }) => {
    assert.equal(tabId, 7);
    assert.equal(type, 'tracker:fetch');
    requests.push(url);
    const text = url.endsWith(path) ? '<table><tr><td>Submission Date:</td><td>24-Jan-2026</td></tr></table>'
      : table(row('DEMO-305', 'Accepted', '<a href="' + path + '">View</a>', '') + row('DEMO-306', 'Screening'));
    return { ok: true, res: { url, text, status: 200 } };
  } };
  for (const origin of [host, bare]) {
    const ctx = context(login);
    const read = ctx.request;
    ctx.request = async (u) => typeof u === 'function' ? u() : read(u);
    ctx.signIn = async ({ check }) => {
      const checkAt = (site) => check({ tabId: 7, page: { kind: 'signed-in', url: site + '/track/index.php' } });
      assert.equal(await checkAt(origin + '.evil.test'), SIGN_IN_FAILED);
      return checkAt(origin);
    };
    const { items } = await inderscience.run(ctx);
    assert.deepEqual(requests.splice(0), [origin + '/track/index.php?mode=c', origin + path]);
    assert.deepEqual(items.map((item) => item.url), [host + path, list]);
    assert.equal(items[0].submittedAt, new Date(2026, 0, 24).getTime());
  }
});

test('Inderscience 标签内请求发送时关页，不把消失的标签交给用户验证', async t => {
  const ctx = context(login);
  const read = ctx.request;
  ctx.request = async target => typeof target === 'function' ? target() : read(target);
  ctx.getCred = async () => ({ id: 'inderscience' });
  ctx.signIn = opts => signInTab(ctx, opts);
  t.mock.method(globalThis, 'setTimeout', fn => setImmediate(fn));
  let closed = false;
  mockWorkerTab(t, 8, {
    get: async id => {
      if (closed) throw new Error('No tab with id: ' + id + '.');
      onWorkerPage(id, { kind: 'signed-in', url: list });
      return { status: 'complete', url: list };
    },
    sendMessage: async id => {
      closed = true;
      throw new Error('No tab with id: ' + id + '.');
    },
  });
  await assert.rejects(inderscience.run(ctx), e => {
    assert.equal(e.code, 'need-human', e.message);
    assert.match(e.message, /Inderscience.*请.*登录.*Sign in/);
    assert.equal(e.tabId, undefined);
    return true;
  });
  assert.equal(isWorkerTab(8), false);
});

test('Inderscience 续登标签页被拦截保留验证窗口，超时按网络失败处理', async t => {
  const ctx = context(login);
  const read = ctx.request;
  ctx.signIn = ({ check }) => check({ tabId: 7, page: { kind: 'signed-in', url: list } });
  ctx.request = async target => typeof target === 'function' ? target() : read(target);
  t.after(() => { delete chrome.tabs; });
  chrome.tabs = { get: async id => ({ id, url: list }), sendMessage: async () => { throw { code: 'blocked' }; } };
  await assert.rejects(inderscience.run(ctx), { code: 'need-human', keep: true });
  chrome.tabs.sendMessage = () => new Promise(() => {});
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => { assert.equal(ms, 25000); return setImmediate(fn); });
  await assert.rejects(inderscience.run(ctx), e => !e.code && /读取 Inderscience 页面超时/.test(e.message));
});

test('Inderscience 一次申请两个可选源，账号限本站登录入口，拒绝伪造来源', async (t) => {
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url)));
  assert.ok(!manifest.host_permissions.some((x) => x.includes('inderscience')));
  const both = [host + '/*', bare + '/*'];
  for (const origins of [platformOrigins, connectionOrigins, queryOrigins]) assert.deepEqual(origins('inderscience'), both);
  for (const origin of [host, bare]) {
    assert.ok(NATIVE_HOSTS.test(new URL(origin).hostname));
    for (const path of ['/', '/index.php?action=login', '/session/index.php', '/track/index.php']) {
      assert.equal(sessionSiteOf(origin + path), 'inderscience');
      assert.equal(credentialOriginOk('inderscience', origin + path), !path.startsWith('/track/'));
    }
    for (const site of [origin.replace('https:', 'http:'), origin + '.evil.test', origin + ':8844',
      origin.replace('//', '//foo.'), origin.replace('//', '//user:pass@')]) {
      const url = site + '/index.php';
      assert.ok(!credentialOriginOk('inderscience', url));
      assert.equal(sessionSiteOf(url), null);
      assert.ok(!SESSION_SITES.inderscience.pages.test(url));
      assert.deepEqual((await simulate(url, login, { role: 'worker' })).messages, []);
    }
  }
  assert.ok(cleanVault({ creds: { inderscience: { username: 'sample', password: 'offline' } } }).creds.inderscience);
  t.mock.method(chrome.permissions, 'contains', async ({ origins }) => { assert.deepEqual(origins, both); return false; });
  await assert.rejects(inderscience.run({ request: assert.fail, signIn: assert.fail }), { code: 'need-credential' });
});

test('Inderscience 状态说明中 Incomplete 为草稿，其余 22 项逐一归类', () => {
  const stages = {
    submitted: ['Screening'], withdrawn: ['Removed'], revision: ['Query with Author', 'Author Revising'],
    reviewing: ['Under review', 'Re-Review waiting', 'Re-Reviewing'], deciding: ['Final Review'], rejected: ['Rejected'],
    accepted: ['Accepted', 'Quality Assurance', 'QA completed for AFV', 'Admitted into Production', 'Assigned to Typesetter',
      'Typesetter to Author for First Proof', 'Author to Typesetter for Amends', 'Typesetter to Author for Final Proof',
      'Author to Typesetter - Proof Approved', 'Entering Publication Schedule', 'Authorised for publishing',
      'Complete for Publication', 'Article is available online'],
  };
  for (const [stage, statuses] of Object.entries(stages)) {
    for (const s of statuses) {
      assert.equal(stageOf(s, undefined, 'inderscience'), stage, s);
      assert.equal(stageOf(s), s === 'Removed' ? 'unknown' : stage, s);
    }
  }
  assert.equal(stageOf(' REMOVED ', undefined, 'inderscience'), 'withdrawn');
});

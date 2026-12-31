import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import { mockWorkerTab, response } from './helpers/fake.mjs';
import ame from '../adapters/ame.js';
import { cleanVault } from '../lib/backup.js';
import { EXTRACTORS } from '../lib/extract.js';
import { ameJournal, ameLoginJournal, connectionOrigins, sessionSiteOf } from '../lib/hosts.js';
import { credentialOriginOk, trackedRequest } from '../lib/http.js';
import { ameSubmittedAt, parseDate, resolveItems, stageOf } from '../lib/normalize.js';
import { NATIVE_HOSTS } from '../lib/scan.js';
import { onWorkerAttempt, signInTab } from '../lib/worker.js';

const site = 'https://tlcr.amegroups.org', author = site + '/author', archive = author + '/index/completed';
const service = site + '/login?source=%2Fauthor';
const signIn = (back) => 'https://auth.amegroups.cn/sign-in?service=' + encodeURIComponent(back) + '&lang=en-US';
const login = signIn(service);
const account = { username: 'demo@example.invalid', password: 'only-offline' };
const redirect = response(author, 0);
const review = 'Under Review (Step 2/5)';
const row = (id, date, status) => `<tr class="article-row"><td class="submission-id">${id}</td>
  <td>${date}</td><td>OA</td><td>Test</td><td><a href="/author/submission/1">Title &amp; sample</a></td><td>${status}</td></tr>`;
const draft = row('TEST-2026-0001', '—', 'Awaiting Submission<br><a>Edit Submission</a> | <a>Delete</a>');
const paper = row('TLCR-2026-0002', '12-11', '<a>' + review + '</a>');
const empty = '<tr><td colspan="6" class="nodata">No Submissions</td></tr>';
function list(rows = empty, done = false, journal = 'Test Journal') {
  const cell = done ? 'td' : 'th';
  const headers = ['ID', 'Submitted Date', 'Section', 'Authors', 'Title', 'Status'].map((s) => `<${cell}><a>${s}</a></${cell}>`).join('');
  return `<html><head><title>${done ? 'Archive' : 'Active Submissions'}  - ${journal}</title></head>
    <body><table class="listing"><thead><tr${done ? ' class="heading"' : ''}>${headers}</tr>${done ? rows + '</thead>' : '</thead><tbody>' + rows + '</tbody>'}</table></body></html>`;
}

function context(t, pages, codes = ['tlcr']) {
  const state = { connected: true, sites: Object.fromEntries(codes.map((code) => [code, {}])) };
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    urls.push(url);
    assert.equal(opts.method, 'GET');
    assert.equal(opts.redirect, 'manual');
    const page = pages.shift();
    assert.notEqual(page, undefined, url);
    return typeof page === 'string' ? response(url, 200, page) : page;
  });
  const ctx = {
    urls, state, platform: 'ame', log: t.mock.fn(), request: trackedRequest([]),
    getState: async () => state, updateState: async (fn) => Object.assign(state, fn(state)),
    extract: (key, html, url) => EXTRACTORS[key](parseHTML(html).document, url),
    signIn: (opts) => signInTab(ctx, opts),
  };
  return ctx;
}

test('AME 只从 HTTPS 作者列表连接，凭据只给带本刊作者回跳的统一登录页', () => {
  assert.deepEqual(connectionOrigins('ame'), ['https://*.amegroups.org/*', 'https://auth.amegroups.cn/*']);
  assert.ok(NATIVE_HOSTS.test('tlcr.amegroups.org'));
  assert.equal(cleanVault({ creds: { ame: account } }).creds.ame.username, account.username);
  for (const url of [author, author + '/index?sort=title', author + '/index/active/', archive + '#list']) {
    assert.equal(ameJournal(url), 'tlcr');
    assert.equal(sessionSiteOf(url), 'ame');
  }
  for (const url of [author + '/submit/2', site + '/user', site + '/editor', author.replace('https:', 'http:'),
    author.replace('.org', '.org.invalid'), author.replace('tlcr', 'user@tlcr'), author.replace('.org', '.org:444'), login])
    assert.equal(sessionSiteOf(url), null, url);
  assert.equal(ameLoginJournal(login), 'tlcr');
  assert.ok(credentialOriginOk('ame', signIn(service + '%2Findex%2Fcompleted')));
  for (const url of [author, service, login.replace('https:', 'http:'), login.replace('.cn', '.cn.invalid'),
    login.replace('sign-in', 'register'), login + '&service=other', signIn(service + '&source=other'),
    signIn(service.replace('author', 'editor')), signIn(service.replace('.org', '.org.invalid')), signIn(service.replace('https:', 'http:'))])
    assert.ok(!credentialOriginOk('ame', url), url);
});

test('AME 月日在本地零点取稿号年份，只有流水号时取不晚于今天的最近一次', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: +new Date(2026, 0, 5, 8) });
  assert.equal(parseDate('12-11'), null);
  for (const [value, number, want] of [
    ['12-11', 'TLCR-2026-0002', '2026-12-11'], ['03-04', 'TEST-2023-2026', '2023-03-04'],
    ['01-05', 'TEST-1987', '2026-01-05'], ['01-06', 'TEST-301', '2025-01-06'],
    ['12-31', '12345', '2025-12-31'], ['02-29', 'TEST-42', '2024-02-29'],
    ['2024-01-09', 'TEST-2025-2', '2024-01-09'], ['02-29', 'TEST-2025-2', null],
    ['02-30', 'TEST-88', null], ['13-09', 'TEST-2025-3', null], ['—', 'TEST-2025-3', null],
  ]) assert.equal(ameSubmittedAt(value, number), parseDate(want), value + ' ' + number);
});

test('AME 等待分配归为编辑处理，月日采用稿号年份', async (t) => {
  const ctx = context(t, [list(row('TEST-2026-0003', '12-24', 'Awaiting assignment')), list(empty, true)]);
  const { items: [item] } = await ame.run(ctx);
  assert.equal(item.submittedAt, +new Date(2026, 11, 24));
  assert.equal(stageOf(item.status, item.section, item.platform), 'editor');
});

test('AME 逐刊合并两栏，保留完整状态，跳过草稿和操作链接，同号不同刊各自追踪', async (t) => {
  const ctx = context(t, [list(draft + paper), list(row('TEST-2025-03', '04-13', 'Accepted<br><a>View</a>'), true),
    list(paper, false, 'Second Journal'), list(empty, true, 'Second Journal')], ['tlcr', 'jtd']);
  const { items } = await ame.run(ctx);
  assert.deepEqual(ctx.urls, [author, archive, author.replace('tlcr', 'jtd'), archive.replace('tlcr', 'jtd')]);
  assert.deepEqual(items.map((it) => stageOf(it.status, it.section, it.platform)), ['reviewing', 'accepted', 'reviewing']);
  assert.deepEqual(items[0], { key: 'ame:tlcr:TLCR-2026-0002', platform: 'ame', site: 'tlcr', venue: 'Test Journal',
    manuscriptId: 'TLCR-2026-0002', title: 'Title & sample', status: review, submittedAt: +new Date(2026, 11, 11), url: author });
  assert.equal(items[1].url, archive);
  assert.equal(items[1].status, 'Accepted');
  assert.equal(items[2].key, 'ame:jtd:TLCR-2026-0002');
  assert.equal(ctx.state.sites.jtd.journal, 'Second Journal');
  assert.ok(ctx.state.sites.tlcr.okAt);
  const old = { ...items[0], platform: 'web', site: 'tlcr.amegroups.org', venue: site, submittedAt: +new Date(2001, 11, 11) };
  assert.deepEqual(resolveItems({ old, current: items[0], other: items[2] }).map((it) => it.submittedAt),
    [+new Date(2026, 11, 11), +new Date(2026, 11, 11)]);
  assert.equal(resolveItems({ old, other: items[2] }).length, 2);
});

test('AME 两栏明确为空或只有草稿才报零，缺列、残行、陌生页面均报解析错误', async (t) => {
  for (const rows of [empty, draft])
    assert.deepEqual(await ame.run(context(t, [list(rows), list(empty, true)])), { items: [] });
  for (const page of ['<p>Maintenance</p>', list(''), list(empty).replace('No Submissions', 'Failed'),
    list(paper).replace('Submitted Date', 'Other'), list(paper + row('TEST-2', '01-01', '')),
    list(row('', '10-12', review)), response(archive.replace('tlcr', 'jtd'), 200, list())])
    await assert.rejects(ame.run(context(t, [list(), page])), { code: 'parse-error' });
});

test('AME TP 在投空行在 tbody、归档空行在 thead，两栏空表和正式稿均查询成功且不记诊断', async (t) => {
  const active = row('TP-2026-01', '01-02', 'Under Review');
  const archived = row('TP-2025-02', '10-11', 'Accepted');
  for (const [a, b, expected] of [[empty, empty, []], [active, archived, ['TP-2026-01', 'TP-2025-02']]]) {
    const ctx = context(t, [list(a), list(b, true)], ['tp']);
    const { items } = await ame.run(ctx);
    assert.deepEqual(items.map(it => it.manuscriptId), expected);
    assert.ok(ctx.state.sites.tp.okAt);
    assert.equal(ctx.log.mock.callCount(), 0);
  }
});

test('AME TP 归档读不全时仍报错，诊断只含栏位、页码和失败原因', async (t) => {
  const active = list(row('TP-2026-01', '01-02', 'Under Review'));
  for (const [page, reason] of [
    ['<p>Maintenance</p>', 'no-table'],
    [list(empty, true).replace('Status', 'Other'), 'headers'],
    [list('', true), 'no-rows'],
    [list(row('TP-2025-02', '04-05', ''), true), 'missing-status'],
    [list(paper + '<tr><td>1 - 2 of 2 Items</td></tr>', true), 'range'],
    [list(row('TP-2026-01', '01-02', 'Accepted'), true), 'duplicate-id'],
    [response('https://example.invalid/?secret=private', 200, list(empty, true)), 'url'],
  ]) {
    const ctx = context(t, [active, page], ['tp']);
    await assert.rejects(ame.run(ctx), { code: 'parse-error' });
    assert.equal(ctx.state.sites.tp.okAt, undefined);
    assert.deepEqual(ctx.log.mock.calls.map(c => c.arguments), [[`list=archive page=1 reason=${reason}`, 'warn']]);
  }
});

test('AME TP 第二次请求也可能是在投第 2 页，总数变化按实际页码记诊断', async (t) => {
  const first = list(draft + '<tr><td>1 - 1 of 2 Items</td><td><a href="?submissionsPage=2">2</a></td></tr>');
  const next = list(paper + '<tr><td>2 - 2 of 3 Items</td><td><a href="?submissionsPage=3">3</a></td></tr>');
  const ctx = context(t, [first, next], ['tp']);
  await assert.rejects(ame.run(ctx), { code: 'parse-error' });
  assert.equal(ctx.urls[1], 'https://tp.amegroups.org/author?submissionsPage=2');
  assert.deepEqual(ctx.log.mock.calls.map(c => c.arguments), [['list=active page=2 reason=total-changed', 'warn']]);
});

test('AME 共用 OJS 2 分页，核对草稿在内的总数并保留本刊的稿号年份', async (t) => {
  const first = list(draft + '<tr><td>1 - 1 of 2 Items</td><td><a href="?submissionsPage=2">2</a></td></tr>');
  const last = list(paper + '<tr><td>2 - 2 of 2 Items</td><td><a href="?submissionsPage=1">1</a></td></tr>');
  const ctx = context(t, [first, last, list(empty, true)]);
  const { items } = await ame.run(ctx);
  assert.deepEqual(ctx.urls, [author, author + '?submissionsPage=2', archive]);
  assert.equal(items.length, 1);
  assert.equal(items[0].submittedAt, +new Date(2026, 11, 11));
  assert.equal(items[0].url, ctx.urls[1]);
  await assert.rejects(ame.run(context(t, [first, first])), { code: 'parse-error' });
});

// 续登用真实的 signInTab，只模拟浏览器导航和网络。
function navigate(t, ctx, tabs, cred) {
  const events = [];
  ctx.getCred = async (id) => { assert.equal(id, 'ame'); return cred; };
  t.mock.method(globalThis, 'setTimeout', (fn) => setImmediate(fn));
  mockWorkerTab(t, 3, {
    onCreate: (opts) => events.push(opts.url),
    get: async (id) => {
      const url = tabs.shift();
      if (url === login && cred) events.push(onWorkerAttempt(id) ? 'submit' : 'stopped');
      if (url === 'rejected') onWorkerAttempt(id, { error: 'The account or password is incorrect.' });
      return url && { status: 'complete', url };
    },
    remove: async () => events.push('closed'),
  });
  return events;
}

test('AME 归档过期后仅在本刊回跳时重读两栏，不混入旧会话，密码至多提交一次', async (t) => {
  const ctx = context(t, [list(paper), redirect, list(), list(empty, true)]);
  const events = navigate(t, ctx, [login, login, author.replace('tlcr', 'jtd'), author], account);
  assert.deepEqual(await ame.run(ctx), { items: [] });
  assert.deepEqual(events, [author, 'submit', 'stopped', 'closed']);
  assert.deepEqual(ctx.urls, [author, archive, author, archive]);
});

test('AME 没有保存账号也能静默回跳，重读仍跳转则提示登录', async (t) => {
  const ctx = context(t, [response(author, 302), list(paper), list(empty, true)]);
  const events = navigate(t, ctx, [author]);
  assert.equal((await ame.run(ctx)).items.length, 1);
  assert.deepEqual(events, [author, 'closed']);
  const again = context(t, [redirect, redirect]);
  navigate(t, again, [author], account);
  await assert.rejects(ame.run(again), { code: 'need-human' });
  assert.deepEqual(again.urls, [author, author]);
});

test('AME 统一账号被拒即停，不拿同一个密码再试下一刊', async (t) => {
  const ctx = context(t, [redirect], ['tlcr', 'jtd']);
  const events = navigate(t, ctx, [login, 'rejected'], account);
  await assert.rejects(ame.run(ctx), { code: 'auth-rejected' });
  assert.deepEqual(ctx.urls, [author]);
  assert.deepEqual(events, [author, 'submit', 'closed']);
});

test('AME 单刊过期仍保留其他刊的结果，打开待登录刊，断开或非法刊名不查询', async (t) => {
  const ctx = context(t, [list(paper), list(empty, true), redirect], ['tlcr', 'qims', 'x.invalid']);
  const events = navigate(t, ctx, [login.replace('tlcr', 'qims')]);
  const { items, warnings } = await ame.run(ctx);
  assert.equal(items.length, 1);
  assert.match(warnings[0], /QIMS/);
  assert.deepEqual(ctx.state.expired, ['qims']);
  assert.deepEqual(events, [ame.openUrlFor(ctx.state), 'closed']);
  assert.equal(events[0], author.replace('tlcr', 'qims'));
  assert.equal(await ame.enabled(ctx), true);
  ctx.state.connected = false;
  assert.equal(await ame.enabled(ctx), false);
});

const script = readFileSync(new URL('../content/login.js', import.meta.url), 'utf8');
async function loginPage({ url = login, action = url, extra = '', manual = false, reject = false } = {}) {
  const { document, Event, HTMLInputElement } = parseHTML(`<html><body><form>
    <input class="account" type="text"><input class="password" type="password">
    <div class="row btn_login"><div class="btn_login">Sign in</div></div>
    <div class="register">Register</div>${extra}</form></body></html>`);
  const form = document.querySelector('form'), user = document.querySelector('.account'), pass = document.querySelector('.password');
  user.form = pass.form = form;
  form.action = action;
  for (const el of document.querySelectorAll('*')) el.getClientRects = () => [{}];
  const messages = [], clicks = [], window = {};
  window.top = window;
  const runtime = { id: 'demo', onMessage: { addListener() {} }, sendMessage: async (msg) => {
    messages.push(msg);
    if (msg.type === 'tracker:hello') return manual ? { role: 'normal', capture: true } : { role: 'worker', ...account };
    return { ok: !msg.error };
  } };
  document.addEventListener('click', (e) => {
    clicks.push(e.target.textContent);
    if (reject) document.body.append('The account or password is incorrect.');
  });
  runInNewContext(script, {
    chrome: { runtime }, window, document, Event, HTMLInputElement, location: new URL(url), URL, addEventListener() {},
    setTimeout: (fn, ms) => { if (ms === 400 || (reject && ms === 1000)) fn(); },
  });
  await new Promise(setImmediate);
  return { user, pass, messages, clicks, document };
}

test('AME 工作标签页只点一次 React 登录按钮，密码被拒即上报，站外表单和验证页不填', async () => {
  const page = await loginPage({ reject: true });
  assert.equal(page.user.value, account.username);
  assert.equal(page.pass.value, account.password);
  assert.deepEqual(page.clicks, ['Sign in']);
  assert.ok(page.messages.some((m) => m.type === 'tracker:attempt' && /incorrect/.test(m.error)));
  for (const opts of [{ url: login.replace('sign-in', 'register') }, { url: login.replace('.cn', '.cn.invalid') },
    { action: site + '/login' }, { extra: '<input name="captcha">' }]) {
    const bad = await loginPage(opts);
    assert.ok(!bad.user.value && !bad.pass.value);
    assert.deepEqual(bad.clicks, []);
  }
});

test('AME 手动登录只暂存密码表单，不记注册按钮', async () => {
  const { user, pass, messages, document } = await loginPage({ manual: true });
  user.value = account.username;
  pass.value = account.password;
  document.querySelector('.register').click();
  assert.ok(!messages.some((m) => m.type === 'tracker:capture'));
  document.querySelector('.btn_login > .btn_login').click();
  const captured = messages.find((m) => m.type === 'tracker:capture');
  assert.equal(captured.platform, 'ame');
  assert.equal(captured.username, account.username);
  assert.equal(captured.password, account.password);
});

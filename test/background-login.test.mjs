// 验证站点连接、登录确认、账号保存和重新查询的顺序。
import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import ame from '../adapters/ame.js';
import { closeWorker, openWorker } from '../lib/worker.js';
import { getCredential, setCredential } from '../lib/vault.js';
import { EXTRACTORS } from '../lib/extract.js';
import { buildReport, pageSummary } from '../lib/report.js';
import { problems } from '../lib/view.js';
import { scanPage } from '../lib/scan.js';
import rex from '../adapters/rex.js';
import { byId } from '../lib/platforms.js';
import { platformOrigins } from '../lib/hosts.js';
import { events, alarms, stored, scripts, send, popup, mockLoginStorage } from './helpers/background.mjs';

async function manualLogin(t, platform, url) {
  const pending = mockLoginStorage(t);
  const set = chrome.storage.local.set;
  t.mock.method(chrome.storage.local, 'set', (patch) => {
    if (patch.vault) assert.equal(stored['state:' + platform]?.connected, true, '连接后才能保存账号');
    return set(patch);
  });
  const msg = { type: 'tracker:capture', platform, username: 'test@example.invalid', password: 'offline' };
  const capture = await new Promise((resolve) => events.message(msg, { tab: { id: 7 }, url }, resolve));
  return { pending, capture, username: msg.username };
}

test('删除单刊账号时清理该刊审稿任务，保留其他期刊', async (t) => {
  stored['state:scholarone'] = { connected: true };
  await manualLogin(t, 'scholarone', 'https://mc.manuscriptcentral.com/demo');
  await setCredential('scholarone:demo', 'demo', 'offline', 'manual');
  stored.reviews = { demo: { tasks: [] }, other: { tasks: [] } };
  const result = await send('deleteCred', { id: 'scholarone:demo' });
  await tracker.enqueue('web');
  assert.ok(result.ok);
  assert.deepEqual(Object.keys(stored.reviews), ['other']);
});

function expiredRex(t, count) {
  stored.platforms = { rex: { status: 'need-credential', lastOkAt: 1, count } };
  stored['state:rex'] = { noSession: false };
  const signIn = t.mock.fn(async () => null);
  const run = rex.run;
  t.mock.method(rex, 'run', (ctx) => run({ ...ctx, signIn }));
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 401 }));
  return { signIn, fetch };
}

test('ReX 无账号且上次成功为 0 篇，续登失败后暂停，用户再打开已登录的看板才恢复', async (t) => {
  const { signIn, fetch } = expiredRex(t, 0);
  await tracker.runPlatform('rex');
  assert.equal(stored.platforms.rex.status, 'disabled');
  assert.match(stored.platforms.rex.message, /未配置/);
  assert.equal(stored['state:rex'].noSession, true);
  await tracker.runPlatform('rex');
  assert.equal(signIn.mock.callCount(), 1);

  const open = () => new Promise((resolve) => events.message({ type: 'tracker:hello', platform: 'rex' }, { tab: { id: 7 }, url: rex.openUrl }, resolve));
  await open();
  assert.equal(stored['state:rex'].noSession, true);
  fetch.mock.mockImplementationOnce(async () => Response.json({ userId: 'demo' }));
  await open();
  assert.equal(stored['state:rex'].noSession, false);
  assert.ok(alarms.has('soon:rex'));
  await tracker.runPlatform('rex');
  assert.equal(signIn.mock.callCount(), 2);
});

test('ReX 无账号但上次查到过稿件，下一轮仍尝试续登', async (t) => {
  const { signIn } = expiredRex(t, 1);
  await tracker.runPlatform('rex');
  assert.equal(stored.platforms.rex.status, 'need-credential');
  await tracker.runPlatform('rex');
  assert.equal(signIn.mock.callCount(), 2);
});

const ssphLogin = 'https://www.ssph-journal.org/people/login';

test('SSPH+ 首次登录，401 不连接，204 自动连接、保存账号并查到零篇，断开后不再自动连回', async (t) => {
  const board = 'https://myfrontiers.ssph-journal.org/overview';
  const load = (url) => events.updated(7, { url }, { id: 7, status: 'complete', url });
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 204 }));
  fetch.mock.mockImplementationOnce(async () => new Response(null, { status: 401 }));
  const access = t.mock.method(chrome.permissions, 'contains', async () => true);
  access.mock.mockImplementationOnce(async () => false);
  const { capture, username } = await manualLogin(t, 'ssph', ssphLogin);
  assert.ok(capture.pending);
  await load(board);
  await load('https://www.ssph-journal.org/register/link-account');
  assert.equal(fetch.mock.callCount(), 0);
  await load(board);
  assert.ok(!stored['state:ssph']?.connected);
  assert.equal(await getCredential('ssph'), null);
  await load('https://myfrontiers.ssph-journal.org/projects');
  await tracker.enqueue('web');
  assert.equal(stored['state:ssph'].connected, true);
  assert.equal((await getCredential('ssph')).username, username);
  assert.equal(stored.platforms.ssph.status, 'ok');
  assert.equal(stored.platforms.ssph.count, 0);
  stored['state:ssph'] = { connected: false, off: true };
  await load(board);
  assert.deepEqual(fetch.mock.calls.map((c) => c.arguments[0]), Array(3).fill('https://ebhub-api.ssph-journal.org/v2/projects'));
});

test('SSPH+ 手动登录等本站接口确认才保存，关联页、Frontiers 和 401 不能提前确认', async (t) => {
  stored['state:ssph'] = { connected: true };
  const { pending, capture, username } = await manualLogin(t, 'ssph', ssphLogin);
  assert.ok(capture.pending);
  const load = (url) => events.updated(7, { status: 'complete' }, { id: 7, url });
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 204 }));
  fetch.mock.mockImplementationOnce(async () => new Response(null, { status: 401 }));
  await load('https://www.ssph-journal.org/register/link-account');
  await load('https://myfrontiers.frontiersin.org/overview');
  assert.equal(fetch.mock.callCount(), 0);
  await load('https://myfrontiers.ssph-journal.org/overview');
  assert.ok(pending['capture:7']);
  assert.equal(await getCredential('ssph'), null);
  await load('https://myfrontiers.ssph-journal.org/projects');
  assert.ok(!pending['capture:7']);
  assert.equal((await getCredential('ssph')).username, username);
  assert.equal(await getCredential('frontiers'), null);
  assert.ok(alarms.has('soon:ssph'));
});

const ameLogin = 'https://auth.amegroups.cn/sign-in?service=' + encodeURIComponent('https://tlcr.amegroups.org/login?source=%2Fauthor');

test('AME 首次登录等本刊作者列表确认后自动加刊、保存账号并立即查询', async (t) => {
  const load = (code) => events.updated(7, { status: 'complete' }, { id: 7, url: 'https://' + code + '.amegroups.org/author' });
  const queries = [];
  t.mock.method(ame, 'run', async (ctx) => {
    queries.push(Object.keys((await ctx.getState()).sites));
    return { items: [] };
  });
  let html = '<p>Loading</p>';
  chrome.scripting.executeScript = async ({ func, args }) => {
    const { document } = parseHTML('<html><body>' + html + '</body></html>');
    return [{ result: await runInNewContext('(' + func + ')', { document, location: new URL(args[1]) })(...args) }];
  };
  const { capture, username, pending } = await manualLogin(t, 'ame', ameLogin);
  assert.ok(capture.pending);
  await load('tlcr');
  html = '<table class="listing"><tr><td class="nodata">Error</td></tr></table>';
  await load('tlcr');
  html = '<table class="listing"><tr><td class="nodata">No Submissions</td></tr></table>';
  const access = t.mock.method(chrome.permissions, 'contains', async () => false);
  await load('tlcr');
  assert.ok(!stored['state:ame']?.connected);
  assert.equal(pending['capture:7'].site, 'tlcr');
  assert.equal(await getCredential('ame'), null);
  access.mock.restore();
  await load('tlcr');
  assert.ok(!pending['capture:7']);
  assert.equal((await getCredential('ame')).username, username);
  await tracker.enqueue('web');
  for (const code of ['tlcr', 'qims']) {
    await load(code);
    await tracker.enqueue('web');
  }
  assert.deepEqual(queries, [['tlcr'], ['tlcr', 'qims']]);
  stored['state:ame'] = { off: true, connected: false };
  await load('jtd');
  assert.equal(stored['state:ame'].connected, false);
});

for (const [name, id, url] of [
  ['已断开的 AME', 'ame', ameLogin],
  ['尚未手动连接的 Frontiers', 'frontiers', 'https://www.frontiersin.org/people/login'],
]) {
  test(name + ' 不暂存账号', async (t) => {
    if (id === 'ame') stored['state:ame'] = { off: true, connected: false };
    const { capture, pending } = await manualLogin(t, id, url);
    assert.equal(capture.ok, false);
    assert.deepEqual(pending, {});
    assert.equal(await getCredential(id), null);
  });
}

test('AME 续登只给工作标签页内回跳本刊的顶层登录页填密码', async (t) => {
  chrome.windows = { getLastFocused: async () => ({ id: 1, type: 'normal' }) };
  chrome.tabs.create = async () => ({ id: 7 });
  chrome.tabs.remove = async () => {};
  const worker = await openWorker({ platform: 'ame', credId: 'ame', site: 'tlcr', url: 'https://tlcr.amegroups.org/author' });
  worker.credential = { username: 'demo@example.invalid', password: 'offline' };
  t.after(() => closeWorker(worker));
  const hello = (code, frameId = 0) => {
    const service = 'https://' + code + '.amegroups.org/login?source=%2Fauthor';
    const url = 'https://auth.amegroups.cn/sign-in?service=' + encodeURIComponent(service);
    return new Promise((resolve) => events.message({ type: 'tracker:hello', platform: 'ame', loginForm: true },
      { tab: { id: worker.tabId }, url, frameId }, resolve));
  };
  assert.equal((await hello('tlcr')).password, 'offline');
  assert.ok(!(await hello('qims')).password);
  assert.ok(!(await hello('tlcr', 1)).password);
});

test('JournalX 经典版小写目录只注册本刊三条登录脚本路径，回到作者桌面可重查', async () => {
  const site = 'journals.example/journalx_demo';
  const base = 'https://' + site + '/';
  const url = base + 'author/Author.action';
  stored['state:web'] = { pages: { [site]: { site, url, status: 'expired' } } };
  await events.added({});
  assert.deepEqual(scripts.get('journalx-login')?.matches, [base + 'authorLogOn.action*', base + 'Login.action*', url + '*']);
  assert.ok(!scripts.has('web-capture'));
  await new Promise((resolve) => events.message({ type: 'tracker:hello', platform: 'journalx', authorPage: true }, { tab: { id: 7 }, url }, resolve));
  assert.ok(alarms.has('soon:web'));
});

test('JournalX 经典版 HTTP 仅给已授权的本刊注册脚本、记账号和续登，同目录 HTTPS 隔离', async (t) => {
  const pending = mockLoginStorage(t);
  const old = 'journals.example/journalx_demo';
  const site = 'http://' + old;
  const id = 'journalx:' + site;
  const url = site + '/author/Author.action';
  const login = site + '/authorLogOn.action';
  const https = (u) => u.replace('http:', 'https:');
  const access = t.mock.method(chrome.permissions, 'contains', async () => false);
  const added = await popup('webAdd', { url, journalX: url, journal: '' });
  assert.equal(added.journal, old);
  assert.equal(stored['state:web'].pages[site].url, url);
  assert.ok(!scripts.has('journalx-login'));
  stored['state:web'].pages[old] = { site: old, url: https(url) };
  access.mock.mockImplementation(async ({ origins }) => origins.length === 1 && origins[0] === 'http://journals.example/*');
  await events.added({});
  assert.deepEqual(scripts.get('journalx-login')?.matches, [login + '*', site + '/Login.action*', url + '*']);
  assert.ok(!scripts.has('web-capture'));
  access.mock.mockImplementation(async () => true);
  const message = (url, data) => new Promise(resolve => events.message({ type: 'tracker:hello', platform: 'journalx', ...data },
    { tab: { id: 7 }, url }, resolve));
  await message(login + '?mag_Id=1', { type: 'tracker:capture', username: 'reader', password: 'offline' });
  assert.equal(pending['capture:7'].platform, id);
  await message(https(url), { authorPage: true });
  assert.equal(await getCredential('journalx:' + old), null);
  await message(url, { authorPage: true });
  assert.equal((await getCredential(id)).username, 'reader');
  assert.ok(!JSON.stringify(stored.logs).includes('http://'));
  chrome.windows = { getLastFocused: async () => ({ id: 1, type: 'normal' }) };
  chrome.tabs.create = async () => ({ id: 7 });
  chrome.tabs.remove = async () => {};
  const worker = await openWorker({ platform: 'web', credId: id, site, url: login });
  t.after(() => closeWorker(worker));
  worker.alive = () => true;
  worker.credential = await getCredential(id);
  assert.equal((await message(login, { loginForm: true }))?.password, 'offline');
  assert.equal((await message(https(login), { loginForm: true }))?.password, undefined);
  assert.equal((await message(site + '/Login.action', { loginForm: true }))?.password, undefined);
});

test('JournalX3 登录过期后本人在网页上回到工作桌面，一分钟后重查；经典版、别的路径和未过期都不触发', async () => {
  const home = 'https://alphaauthor.manuscriptcloud.com/userInfo/common/userMain';
  const classic = 'https://example.org/Journalx_demo/author/Author.action';
  stored['state:web'] = { pages: {
    'alphaauthor.manuscriptcloud.com': { site: 'alphaauthor.manuscriptcloud.com', url: home, status: 'expired' },
    'beta.example.org': { site: 'beta.example.org', url: 'https://beta.example.org/userInfo/common/userMain', status: 'ok' },
    'example.org/Journalx_demo': { site: 'example.org/Journalx_demo', url: classic, status: 'expired' },
  } };
  const load = (url) => events.updated(7, { status: 'complete' }, { id: 7, windowId: 1, status: 'complete', url });
  for (const url of [home.replace('common/userMain', 'author/handlingManus'), 'https://beta.example.org/userInfo/common/userMain?v=1', classic])
    await load(url);
  assert.deepEqual([...alarms], []);
  await load(home + '?version=2');
  assert.deepEqual([...alarms], ['soon:web']);
});

test('JournalX3 子路径不注入脚本，手动登录回到本目录的桌面才重查', async () => {
  const site = 'journals.example/webm';
  const url = 'https://' + site + '/userInfo/common/userMain';
  stored['state:web'] = { pages: { [site]: { site, url, status: 'expired' } } };
  await events.added({});
  assert.ok(!scripts.has('web-capture') && !scripts.has('journalx-login'));
  const load = (url) => events.updated(7, { status: 'complete' }, { id: 7, windowId: 1, status: 'complete', url });
  await load(url.replace('/webm', '/other'));
  assert.ok(!alarms.has('soon:web'));
  await load(url + '?version=2');
  assert.ok(alarms.has('soon:web'));
});

test('OJS 3.3 单稿页未授权只登记期刊，重复打开不覆盖上次查询失败', async t => {
  t.mock.method(console, 'log', () => {});
  t.mock.method(chrome.permissions, 'contains', async () => false);
  const site = 'demo.example/';
  const msg = { url: 'https://demo.example/authorDashboard/submission/41?stageId=3', ojs: site, journal: 'Demo', rows: [] };
  assert.ok((await popup('webAdd', msg)).first);
  const page = stored['state:web'].pages[site];
  assert.equal(page.url, 'https://demo.example/submissions');
  assert.deepEqual([page.status, page.count, page.lastOkAt], [undefined, undefined, undefined]);
  assert.notEqual(stored.platforms?.web?.status, 'ok');
  Object.assign(page, { status: 'error', message: 'failed', count: 3, lastOkAt: 42 });
  assert.ok((await popup('webAdd', msg)).ok);
  const saved = stored['state:web'].pages[site];
  assert.deepEqual([saved.status, saved.message, saved.count, saved.lastOkAt], ['error', 'failed', 3, 42]);
});

// PKP stable-3_3_0 的后台列表包含本人参与的多个角色，工作流页上的表格并不是稿件列表。
for (const [site, path] of [
  ['demo.example/', 'submissions'],
  ['demo.example/', 'authorDashboard/submission/41'],
  ['journals.example/index.php/Alpha', 'authorDashboard/submission/41'],
]) test(`OJS 3.3 从 ${site} 的 ${path} 连接，查询本刊并只保留本人正式稿`, async t => {
  t.mock.method(console, 'log', () => {});
  const base = 'https://' + site.replace(/\/$/, '');
  const list = base + '/submissions';
  const url = base + '/' + path + '?stageId=3#review';
  const page = classes => `<html><head><script>pkp.currentUser = {"id":17,"roles":[4096,65536]};</script></head>
    <body class="${classes}"><header><a class="app__contextTitle">Demo Journal</a></header>
    <a class="app__returnHeaderLink" href="${list}">Back</a>
    <table><tr><th>ID</th><th>Title</th><th>Status</th></tr><tr><td>88</td><td>File</td><td>Submitted</td></tr></table></body></html>`;
  const board = page('pkp_page_submissions pkp_op_index');
  const source = path === 'submissions' ? board : page('pkp_page_authorDashboard pkp_op_submission');
  const scan = scanPage(parseHTML(source).document, url);
  assert.equal(scan.ojs, site);
  assert.deepEqual(scan.rows, []);
  assert.equal(scan.menu, true);
  assert.equal(scan.journal, 'Demo Journal');
  const paper = (id, role, statusId) => ({
    id, currentPublicationId: id + 10, dateSubmitted: '2026-09-11 08:00:01', dateLastActivity: '2026-10-10 13:31:19',
    stageId: 3, status: 1, submissionProgress: 0,
    publications: [{ id: id + 10, locale: 'en_US', fullTitle: { en_US: 'Paper ' + id, es_ES: '' } }],
    stages: [{ id: 3, isActiveStage: true, currentUserAssignedRoles: [role] }],
    reviewRounds: [{ id: 1, stageId: 3, round: 1, statusId }],
  });
  const items = [paper(41, 65536, 1), paper(42, 4096, 7), paper(43, 65536, 11),
    { ...paper(44, 65536, 7), submissionProgress: 2, dateSubmitted: null }];
  const finished = Promise.withResolvers();
  t.mock.method(chrome.runtime, 'sendMessage', async m => {
    if (m.type === 'checks-finished') finished.resolve();
    if (m.target === 'offscreen') return { ok: true, data: EXTRACTORS[m.name](parseHTML(m.html).document, m.url) };
  });
  const fetch = t.mock.method(globalThis, 'fetch', async target => Object.defineProperty(
    target === list ? new Response(board) : Response.json({ itemsMax: items.length, items }), 'url', { value: target }));
  assert.ok((await popup('webAdd', { url, ...scan })).ok);
  await finished.promise;
  const saved = stored['state:web'].pages[site];
  assert.deepEqual([saved.url, saved.status, saved.count], [list, 'ok', 2]);
  assert.deepEqual(fetch.mock.calls.map(c => c.arguments[0]), [list, base + '/api/v1/_submissions?assignedTo=17&count=100&offset=0']);
  assert.ok(scripts.get('ojs-login').matches.includes(base + '/login*'));
  assert.deepEqual(Object.values(stored.items).map(it => [it.manuscriptId, it.title, it.status]), [
    ['41', 'Paper 41', 'Revisions requested'], ['43', 'Paper 43', 'Revisions submitted'],
  ]);
  assert.ok((await send('pauseCheck', { unit: 'web:' + site, paused: true })).ok);
});

async function connectOjs2(t, secondTotal = 2) {
  t.mock.method(console, 'log', () => {});
  const site = 'journals.example/index.php/alpha';
  const author = 'https://' + site + '/author', url = author + '?submissionsPage=2';
  const page = (n, total = 2) => '<html><head><meta name="generator" content="Open Journal Systems 2.4"></head><body>' +
    '<table class="listing"><tr><td>ID</td><td>MM-DD Submit</td><td>Title</td><td>Status</td></tr>' +
    (n ? `<tr><td>${n}</td><td>03-01</td><td>Paper ${n}</td><td>In Review</td></tr>
      <tr><td>${n} - ${n} of ${total} Items</td><td><a href="?submissionsPage=${3 - n}">Other</a></td></tr>`
      : '<tr><td class="nodata">No Submissions</td></tr>') + '</table></body></html>';
  const scan = scanPage(parseHTML(page(2)).document, url);
  assert.equal(scan.ojs, site);
  const finished = Promise.withResolvers();
  t.mock.method(chrome.runtime, 'sendMessage', async m => {
    if (m.type === 'checks-finished') finished.resolve();
    if (m.target === 'offscreen') return { ok: true, data: EXTRACTORS[m.name](parseHTML(m.html).document, m.url) };
  });
  const fetch = t.mock.method(globalThis, 'fetch', async target =>
    Object.defineProperty(new Response(target === url ? page(2, secondTotal) : page(target === author ? 1 : 0)), 'url', { value: target }));
  const added = await popup('webAdd', { url, ...scan });
  assert.ok(added.ok && added.first);
  await finished.promise;
  return { site, author, url, calls: fetch.mock.calls.map(c => c.arguments[0]), saved: stored['state:web'].pages[site] };
}

test('OJS 2 从第二页首次连接，保存本刊入口并立即从第一页读完两栏', async t => {
  const { site, author, url, calls, saved } = await connectOjs2(t);
  assert.deepEqual(calls, [author, url, author + '/index/completed']);
  assert.deepEqual([saved.url, saved.status, saved.count], [author, 'ok', 2]);
  assert.deepEqual(Object.values(stored.items).filter(it => it.site === site).map(it => it.manuscriptId).sort(), ['1', '2']);
});

test('OJS 2 首次连接时两页总数不一致，登记期刊后本轮查询报读取失败', async t => {
  const { author, url, calls, saved } = await connectOjs2(t, 3);
  assert.deepEqual(calls, [author, url]);
  assert.equal(saved.status, 'error');
  assert.match(saved.message, /没有读到 OJS 作者列表/);
});

test('勤云按站授权后才查询，连接不记会话参数、不注入脚本，重新登录同刊才触发重查', async t => {
  t.mock.method(console, 'log', () => {});
  const site = 'journals.example/alpha';
  const url = 'https://journals.example/mainx.aspx?psu=demo&jid=alpha&login_flag=author';
  const pattern = 'https://journals.example/*';
  let allowed = false;
  t.mock.method(chrome.permissions, 'contains', async ({ origins }) => allowed && origins.length === 1 && origins[0] === pattern);
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(''));
  const added = await popup('webAdd', { url, journal: '示例刊' });
  assert.ok(added.ok);
  const page = () => stored['state:web'].pages[site];
  assert.equal(page().url, url.replace('psu=demo&', ''));
  assert.equal(page().count, undefined);
  assert.equal(fetch.mock.callCount(), 0);
  allowed = true;
  await events.added({ origins: [pattern] });
  await new Promise(setImmediate);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(page().status, 'expired');
  assert.ok(stored.logs.some(entry => entry.msg.includes('登录已过期')));
  assert.ok(!stored.logs.some(entry => entry.msg.includes('本次查到 0 篇')));
  assert.equal(scripts.size, 0);
  const load = url => events.updated(7, { status: 'complete' }, { id: 7, status: 'complete', url });
  await load(url.replace('alpha', 'beta'));
  await load(url.replace('author', 'editor'));
  assert.ok(!alarms.has('soon:web'));
  await load(url);
  assert.ok(alarms.has('soon:web'));
});

test('EDAS 按站授权，登录后自动连接即查，过期手动登录后重查，断开后不再自动连接', async t => {
  const base = 'https://edas.info', url = base + '/index.php';
  const connect = on => popup('session', { id: 'edas', connect: on, url });
  const load = () => events.updated(7, { status: 'complete' }, { id: 7, url });
  let allowed = false, signed = true;
  const title = 'EDAS (73821 - demo@example.invalid):';
  const list = `<html><head><title>Conferences, journals, and grants containing my submissions ${title}</title></head>
    <body><div id="main"><p>All papers and proposals are shown.</p></div></body></html>`;
  t.mock.method(console, 'log', () => {});
  t.mock.method(chrome.permissions, 'contains', async ({ origins }) => allowed && origins.length === 1 && origins[0] === base + '/*');
  chrome.scripting.executeScript = async ({ func, args }) => {
    const { document } = parseHTML(`<html><head><title>Home ${title}</title></head><body>${signed ? '<a href="logout.php"></a>' : ''}</body></html>`);
    return [{ result: await runInNewContext('(' + func + ')', { document, location: new URL(url) })(...args) }];
  };
  t.mock.method(chrome.runtime, 'sendMessage', async m => m.target === 'offscreen' &&
    { ok: true, data: EXTRACTORS[m.name](parseHTML(m.html).document, m.url) });
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(list));
  assert.equal((await connect(true)).ok, false);
  await load();
  allowed = true;
  signed = false;
  await load();
  assert.ok(!stored['state:edas']?.connected);
  assert.equal(fetch.mock.callCount(), 0);
  signed = true;
  await load();
  await tracker.enqueue('web');
  assert.deepEqual(stored['state:edas'], { connected: true, off: false });
  assert.equal(stored.platforms.edas.status, 'ok');
  assert.equal(stored.platforms.edas.count, 0);
  fetch.mock.mockImplementationOnce(async () => new Response('<form id="login-form"></form>'));
  await tracker.runPlatform('edas');
  assert.equal(stored.platforms.edas.status, 'need-human');
  await load();
  assert.ok(alarms.has('soon:edas'));
  events.alarm({ name: 'soon:edas' });
  await tracker.enqueue('web');
  assert.equal(stored.platforms.edas.status, 'ok');
  assert.ok((await connect(false)).ok);
  await load();
  assert.equal(fetch.mock.callCount(), 5);
  let content = '<table><tr><th>Title</th><th>ID</th><th>Status</th></tr><tr><td>Example</td><td>42</td><td>active</td></tr></table>';
  fetch.mock.mockImplementation(async () => new Response(list.replace('</div>', content + '</div>')));
  assert.ok((await connect(true)).checking);
  await tracker.enqueue('web');
  assert.equal(fetch.mock.callCount(), 7);
  assert.equal(stored.platforms.edas.count, 1);
  const { lastOkAt } = stored.platforms.edas;
  content = content.replace('Status', 'Stage code');
  await tracker.runPlatform('edas');
  const [issue] = problems({ ...stored, adapters: [{ id: 'edas' }], running: [] });
  assert.deepEqual([issue.family, issue.status, issue.level], ['edas', 'parse-error', 'warn']);
  assert.deepEqual([stored.platforms.edas.count, stored.platforms.edas.lastOkAt], [1, lastOkAt]);
  assert.equal(stored.items['edas:42'].status, 'active');
  assert.ok(!scripts.has('login-extra'));
  assert.doesNotMatch(JSON.stringify(stored.logs), /73821|demo@example/);
});

test('INSTICC 个人页须核验会话后才连接、保存账号并查询作者页', async t => {
  const base = 'https://www.insticc.org';
  const url = base + '/Primoris/person/PersonalPage.aspx';
  const load = () => events.updated(7, { status: 'complete' }, { id: 7, url });
  const { capture, username } = await manualLogin(t, 'insticc', base + '/Primoris/Default.aspx?ReturnUrl=x');
  assert.ok(capture.pending);
  const fetch = t.mock.method(globalThis, 'fetch', async target => {
    if (target === base + '/primoris/api/login') return Response.json(JSON.stringify({ Email: username, Roles: ['person'] }));
    assert.equal(target, base + '/Primoris/person/author/AuthorsHome.aspx');
    return new Response('<span id="ctl00_Main_HomeAuthor_Label1">You have no Papers submitted!</span><div id="ctl00_Main_HomeAuthor_PanelPapers"></div>');
  });
  t.mock.method(chrome.runtime, 'sendMessage', async m => m.target === 'offscreen' &&
    { ok: true, data: EXTRACTORS[m.name](parseHTML(m.html).document, m.url) });
  fetch.mock.mockImplementationOnce(async () => new Response(null, { status: 401 }));
  await load();
  assert.ok(!stored['state:insticc']?.connected);
  assert.equal(await getCredential('insticc'), null);
  await load();
  await tracker.enqueue('web');
  assert.equal(stored['state:insticc'].connected, true);
  assert.equal((await getCredential('insticc')).username, username);
  assert.equal(stored.platforms.insticc.status, 'ok');
  assert.equal(stored.platforms.insticc.count, 0);
});

test('IJS 授权后打开 Submitted，只有接口确认会话才自动连接、保存账号并查询', async (t) => {
  const app = 'https://ijs.tspsubmission.com/page/index.html#';
  const load = (route) => events.updated(7, { url: app + route }, { id: 7, url: app + route, status: 'complete' });
  const fetch = t.mock.method(globalThis, 'fetch', async (url) => Response.json({
    code: 2000, data: url.endsWith('/drafts') ? [] : { list: [], total: 0, allowPage: true },
  }));
  fetch.mock.mockImplementationOnce(async () => Response.json({ code: 4004, data: null }));
  const { capture, username } = await manualLogin(t, 'ijs', app + '/c/login');
  assert.ok(capture.pending);
  await load('/v2/home/co-authored');
  assert.equal(fetch.mock.callCount(), 0);
  await load('/v2/home/submitted');
  assert.ok(!stored['state:ijs']?.connected);
  assert.equal(await getCredential('ijs'), null);
  await load('/v2/home/submitted');
  await tracker.enqueue('web');
  assert.equal(stored['state:ijs'].connected, true);
  assert.equal((await getCredential('ijs')).username, username);
  assert.equal(stored.platforms.ijs.status, 'ok');
  assert.equal(stored.platforms.ijs.count, 0);
  stored['state:ijs'] = { off: true };
  await load('/v2/home/submitted');
  assert.equal(fetch.mock.callCount(), 6);
});

test('Scholastica 首次登录后在单篇页核对邮箱、自动连接并查询，断开后不再自动连接', async t => {
  const base = 'https://app.scholasticahq.com';
  const load = path => events.updated(7, { status: 'complete' }, { id: 7, url: base + path });
  let granted = false;
  t.mock.method(chrome.permissions, 'contains', async ({ origins }) => granted && origins.length === 1 && origins[0] === base + '/*');
  const fetch = t.mock.method(globalThis, 'fetch', async url => url.endsWith('/submissions')
    ? Response.json({ submission_history: [], law_review_submissions_only: [] })
    : Response.json({ success: true, data: { id: 42, email: username } }));
  fetch.mock.mockImplementationOnce(async () => new Response(null, { status: 401 }));
  await load('/manuscripts/84');
  granted = true;
  await events.startup();
  assert.deepEqual(scripts.get('login-extra').matches, [base + '/*']);
  const { capture, username, pending } = await manualLogin(t, 'scholastica', base + '/login');
  assert.ok(capture.pending);
  await load('/login');
  assert.equal(fetch.mock.callCount(), 0);
  await load('/');
  assert.ok(!stored['state:scholastica']?.connected);
  fetch.mock.mockImplementationOnce(async () => Response.json({ success: true, data: { id: 47, email: 'other@example.invalid' } }));
  await load('/my-manuscripts/47');
  assert.ok(!stored['state:scholastica']?.connected);
  assert.equal(await getCredential('scholastica'), null);
  await load('/manuscripts/84');
  await tracker.enqueue('web');
  assert.ok(!pending['capture:7']);
  assert.equal((await getCredential('scholastica')).username, username);
  assert.equal(stored.platforms.scholastica.status, 'ok');
  assert.equal(stored.platforms.scholastica.count, 0);
  stored['state:scholastica'] = { off: true, connected: false };
  await load('/');
  assert.deepEqual(fetch.mock.calls.map(c => c.arguments[0]), [
    ...Array(4).fill(base + '/api/auth/validate_token.json'), base + '/api/v1/users/42/submissions',
  ]);
});

test('Scholastica 手动连接即查，只有群投时保留上次数量，单篇页诊断能看到平台和警告', async t => {
  const url = 'https://app.scholasticahq.com/manuscripts/845673';
  const connect = () => popup('session', { id: 'scholastica', connect: true, url });
  const fetch = t.mock.method(globalThis, 'fetch', async target => target.endsWith('/submissions')
    ? Response.json({ submission_history: [{ type: 'manuscript_group' }], law_review_submissions_only: [] })
    : Response.json({ success: true, data: { id: 42 } }));
  const access = t.mock.method(chrome.permissions, 'contains', async () => false);
  assert.equal((await connect()).ok, false);
  assert.equal(fetch.mock.callCount(), 0);
  access.mock.restore();
  t.mock.method(console, 'log', () => {});
  stored.platforms = { scholastica: { status: 'ok', count: 2, lastOkAt: 12 } };
  assert.ok((await connect()).checking);
  await tracker.enqueue('web');
  const page = pageSummary(parseHTML('<html><body><table><tr></tr><tr></tr></table><table><tr></tr><tr></tr><tr></tr></table></body></html>').document, url);
  const report = await buildReport({ ...stored, items: {}, settings: {}, adapters: [{ id: 'scholastica' }] }, [page]);
  const p = report.platforms.scholastica;
  assert.deepEqual([p.status, p.count, p.lastOkAt], ['error', 2, 12]);
  assert.match(p.message, /群投|group submissions/);
  assert.deepEqual(report.pages.map(x => [x.platform, x.tables, x.rows]), [['scholastica', 2, 5]]);
  assert.ok(!JSON.stringify(report).includes('845673'));
});

test('Scholastica 登录过期后不靠暂存账号，手动登录经接口确认后一分钟自动重查', async t => {
  const base = 'https://app.scholasticahq.com';
  stored['state:scholastica'] = { connected: true };
  stored.platforms = { scholastica: { status: 'need-human', lastRunAt: Date.now() } };
  t.mock.method(console, 'log', () => {});
  const alarm = t.mock.method(chrome.alarms, 'create');
  const fetch = t.mock.method(globalThis, 'fetch', async url => url.endsWith('/submissions')
    ? Response.json({ submission_history: [], law_review_submissions_only: [] })
    : Response.json({ success: true, data: { id: 42 } }));
  fetch.mock.mockImplementationOnce(async () => new Response(null, { status: 401 }));
  const open = () => events.updated(7, { status: 'complete' }, { id: 7, url: base + '/' });
  await open();
  assert.equal(alarm.mock.callCount(), 0);
  await open();
  assert.deepEqual(alarm.mock.calls.map(c => c.arguments), [['soon:scholastica', { delayInMinutes: 1 }]]);
  events.alarm({ name: 'soon:scholastica' });
  await tracker.enqueue('web');
  assert.equal(stored.platforms.scholastica.status, 'ok');
  assert.equal(fetch.mock.calls.at(-1).arguments[0], base + '/api/v1/users/42/submissions');
});

test('SSPH+ 旧会话的确认结果不能保存同一标签页后来提交的账号', async t => {
  stored['state:ssph'] = { connected: true };
  const { pending } = await manualLogin(t, 'ssph', ssphLogin);
  const next = { ...pending['capture:7'], username: 'next@example.invalid', at: Date.now() + 1 };
  const board = () => events.updated(7, { status: 'complete' }, { id: 7, url: 'https://myfrontiers.ssph-journal.org/overview' });
  t.mock.method(globalThis, 'fetch', async () => {
    pending['capture:7'] = next;
    return new Response(null, { status: 204 });
  });
  await board();
  assert.equal((await getCredential('ssph'))?.username, undefined);
  assert.equal(pending['capture:7'], next);
  await board();
  assert.equal((await getCredential('ssph')).username, next.username);
});

test('删除单账号后，晚到的作者页不能重新保存删除前暂存的登录', async t => {
  stored['state:ssph'] = { connected: true };
  const { pending, username } = await manualLogin(t, 'ssph', ssphLogin);
  await setCredential('ssph', username, 'offline');
  pending['capture:8'] = { platform: 'frontiers' };
  pending['capture:9'] = { ...pending['capture:7'] };
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 204 }));
  assert.ok((await send('deleteCred', { id: 'ssph' })).ok);
  await tracker.enqueue('web');
  await events.updated(7, { status: 'complete' }, { id: 7, url: 'https://myfrontiers.ssph-journal.org/overview' });
  assert.equal((await getCredential('ssph'))?.username, undefined);
  assert.deepEqual(Object.keys(pending), ['capture:8']);
});

test('ReX 确认期间换账号不保存后来提交的登录，归属只用本次确认的用户编号', async t => {
  const pending = mockLoginStorage(t);
  const first = { platform: 'ieee', username: 'first@example.invalid', password: 'offline', at: Date.now() };
  const next = { ...first, username: 'second@example.invalid' };
  pending['capture:7'] = first;
  const hello = () => new Promise(resolve => events.message({ type: 'tracker:hello', platform: 'rex' },
    { tab: { id: 7 }, url: rex.openUrl }, resolve));
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ userId: 'other' }));
  fetch.mock.mockImplementationOnce(async () => {
    pending['capture:7'] = next;
    return Response.json({ userId: 'first' });
  });
  await hello();
  assert.equal((await getCredential('ieee'))?.username, undefined);
  assert.equal(pending['capture:7'], next);
  fetch.mock.mockImplementationOnce(async () => Response.json({ userId: 'second' }));
  await hello();
  assert.equal((await getCredential('ieee')).username, next.username);
  const { rexOwner, loginOwner } = await import('../lib/accounts.js');
  const owner = await rexOwner('second', await loginOwner('ieee', next.username));
  assert.deepEqual(stored.accountLinks, { [owner.accountId]: owner });
  assert.equal(fetch.mock.callCount(), 2);
});

test('ManuscriptManager 同刊作者表确认后才保存账号，手动连接其他刊立即查询', async t => {
  const id = 'manuscriptmanager';
  const root = 'https://aams.manuscriptmanager.net/sLib/v5/';
  const author = root + 'authordash2.php';
  const adapter = (await import('../adapters/manuscriptmanager.js')).default;
  const queries = [];
  t.mock.method(adapter, 'run', async ctx => {
    queries.push(Object.keys((await ctx.getState()).sites));
    return { items: [] };
  });
  let html = '<p>Loading</p>';
  chrome.scripting.executeScript = async ({ func, args }) => {
    const { document } = parseHTML('<html><body>' + html + '</body></html>');
    return [{ result: await runInNewContext('(' + func + ')', { document, location: new URL(args[1]) })(...args) }];
  };
  const { capture, username, pending } = await manualLogin(t, id, root + 'login.php?paramScreen=x');
  assert.ok(capture.pending);
  const load = url => events.updated(7, { status: 'complete' }, { id: 7, url });
  await load(author);
  assert.ok(!stored['state:' + id]?.connected);
  html = '<table id="submissions-list"><tbody></tbody></table>';
  await load(author.replace('aams.', 'other.'));
  assert.ok(pending['capture:7']);
  assert.equal(await getCredential(id + ':other'), null);
  await load(author);
  await tracker.enqueue('web');
  assert.equal((await getCredential(id + ':aams')).username, username);
  assert.ok(!pending['capture:7']);
  const url = author.replace('aams.', 'jus.').replace('v5', 'v4');
  assert.ok((await popup('session', { id, connect: true, url })).checking);
  await tracker.enqueue('web');
  assert.equal(stored['state:' + id].sites.jus.version, 'v4');
  assert.deepEqual(queries.at(-1), ['other', 'aams', 'jus']);
  assert.ok(scripts.get('login-extra').matches.includes('https://*.manuscriptmanager.net/*'));
});

test('ManuscriptManager 同邮箱分刊保存，备份恢复保留版本和分类，删除只影响该刊', async t => {
  const id = 'manuscriptmanager';
  mockLoginStorage(t);
  chrome.tabs.query = async () => [];
  const adapter = (await import('../adapters/manuscriptmanager.js')).default;
  t.mock.method(adapter, 'run', async () => ({ items: [] }));
  stored['state:' + id] = { connected: true, sites: { aams: { version: 'v5' }, jus: { version: 'v4' } } };
  for (const site of ['aams', 'jus']) {
    const saved = await send('saveCred', { id: id + ':' + site, username: 'user@example.invalid', password: 'offline-' + site });
    assert.ok(saved.ok);
    await tracker.enqueue('web');
  }
  const key = id + ':jus:B-7';
  stored.items = { [key]: { key, platform: id, status: 'Pending', section: 'awaiting-revision' } };
  const password = 'test-only';
  const backup = await send('exportBackup', { password });
  assert.ok(backup.ok);
  delete stored.vault;
  delete stored.items;
  delete stored['state:' + id];
  const restored = await send('importBackup', { text: backup.text, password });
  assert.equal(restored.accounts, 2);
  await tracker.enqueue('web');
  assert.equal(stored.items[key].section, 'awaiting-revision');
  assert.equal(stored['state:' + id].sites.jus.version, 'v4');
  assert.equal(stored['state:' + id].sites.aams.version, 'v5');
  assert.equal((await getCredential(id + ':jus')).password, 'offline-jus');
  assert.ok((await send('deleteCred', { id: id + ':jus' })).ok);
  await tracker.enqueue('web');
  assert.equal(await getCredential(id + ':jus'), null);
  assert.equal((await getCredential(id + ':aams')).password, 'offline-aams');
});

test('IMR Press 空壳和过期令牌不记账号，验证分组后连接，断开清除本地令牌', async t => {
  const base = 'https://submit.imrpress.com', url = base + '/author/submitted-manuscripts';
  const load = () => events.updated(7, { url }, { id: 7, url, status: 'complete' });
  t.mock.method(chrome.permissions, 'contains', async ({ origins }) => origins.length === 1 && origins[0] === base + '/*');
  await events.startup();
  assert.deepEqual(scripts.get('login-extra').matches, [base + '/*']);
  const { capture, username, pending } = await manualLogin(t, 'imrpress', base + '/login');
  assert.ok(capture.pending);
  let token;
  chrome.scripting.executeScript = async () => [{ result: token }];
  const fetch = t.mock.method(globalThis, 'fetch', async (u, init) => {
    if (init.headers.Authorization === 'Bearer expired') return Response.json({ code: 'A11015' }, { status: 401 });
    const data = u.endsWith('/getNum') ? { Under_Processing: '0', Rejected: '0', Accepted: '0' }
      : u.endsWith('/grant/login') ? { token: 'verified-token' } : { list: [], total: 0 };
    return Response.json({ code: '200', data });
  });
  await load();
  assert.equal(fetch.mock.callCount(), 0);
  token = 'expired';
  await load();
  assert.equal(await getCredential('imrpress'), null);
  assert.ok(!stored['state:imrpress']?.connected);
  token = 'web-token';
  await load();
  await tracker.enqueue('web');
  assert.equal((await getCredential('imrpress')).username, username);
  assert.equal(stored.platforms.imrpress.status, 'ok');
  assert.equal(stored.platforms.imrpress.count, 0);
  assert.ok(!pending['capture:7']);
  assert.equal(pending.imrpressToken.token, 'web-token');
  assert.ok(!fetch.mock.calls.some(c => c.arguments[0].endsWith('/grant/login')));
  assert.doesNotMatch(JSON.stringify(stored), /web-token|verified-token/);
  chrome.storage.local.set.mock.restore(); // manualLogin 只在保存账号时检查连接状态，断开要写回删除账号后的库。
  assert.deepEqual(await send('session', { id: 'imrpress', connect: false }), { ok: true });
  assert.ok(!pending.imrpressToken);
  await load();
  assert.equal(await getCredential('imrpress'), null);
  assert.equal(stored['state:imrpress'].connected, false);
});

test('IMR Press 分组读取失败保留上次数量和稿件，密码被拒后停止重试', async t => {
  mockLoginStorage(t);
  chrome.notifications.create = () => {};
  const id = 'imrpress', key = id + ':XYZ1';
  stored['state:imrpress'] = { connected: true };
  stored.platforms = { imrpress: { status: 'ok', count: 2 } };
  stored.items = { [key]: { key, platform: id, status: 'Submitted' } };
  await setCredential(id, 'author@example.invalid', 'offline');
  const fetch = t.mock.method(globalThis, 'fetch', async url => {
    const data = url.endsWith('/grant/login') ? { token: 't' }
      : url.endsWith('/getNum') ? { Under_Processing: '1', Rejected: '0', Accepted: '1' }
      : { list: [{ manuscriptNo: 'XYZ1', articleTitle: 'Title', status: 'Peer Review' }], total: 1 };
    return Response.json({ code: '200', data });
  });
  await tracker.runPlatform(id);
  assert.equal(stored.platforms.imrpress.status, 'parse-error');
  assert.equal(stored.platforms.imrpress.count, 2);
  assert.equal(stored.items[key].status, 'Submitted');
  await setCredential(id, 'author@example.invalid', 'updated');
  fetch.mock.mockImplementation(async () => Response.json({ code: 'synthetic', msg: 'Incorrect password' }, { status: 400 }));
  await tracker.runPlatform(id);
  assert.equal(stored.platforms.imrpress.status, 'auth-rejected');
  const calls = fetch.mock.callCount();
  await tracker.runPlatform(id);
  assert.equal(fetch.mock.callCount(), calls);
});

test('IMR Press 已连接时网页换令牌即缓存，关页后无账号也能查询，断开清缓存', async t => {
  const session = mockLoginStorage(t);
  const url = 'https://submit.imrpress.com/dashboard';
  stored['state:imrpress'] = { connected: true };
  stored.platforms = { imrpress: { status: 'ok' } };
  chrome.scripting.executeScript = async () => [{ result: 'new-web' }];
  const fetch = t.mock.method(globalThis, 'fetch', async u => Response.json({ code: '200',
    data: u.endsWith('/getNum') ? { Under_Processing: '0', Accepted: '0', Rejected: '0' } : { list: [], total: 0 } }));
  await events.updated(7, { url }, { id: 7, url, status: 'complete' });
  assert.equal(session.imrpressToken?.token, 'new-web');
  await tracker.runPlatform('imrpress');
  assert.equal(stored.platforms.imrpress.status, 'ok');
  assert.ok(fetch.mock.calls.every(c => c.arguments[1].headers.Authorization === 'Bearer new-web'));
  await send('session', { id: 'imrpress', connect: false });
  assert.ok(!session.imrpressToken);
});

test('IMR Press 非看板页只更新令牌，断开期间返回的分组不能重新写入', async t => {
  const session = mockLoginStorage(t);
  const url = 'https://submit.imrpress.com/visitor';
  const load = () => events.updated(7, { url }, { id: 7, url, status: 'complete' });
  let token = 'first';
  chrome.scripting.executeScript = async () => [{ result: token }];
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    if (token === 'second') await send('session', { id: 'imrpress', connect: false });
    return Response.json({ code: '200', data: { Under_Processing: '0', Accepted: '0', Rejected: '0' } });
  });
  await load();
  assert.equal(fetch.mock.callCount(), 0);
  stored['state:imrpress'] = { connected: true };
  await load();
  await load();
  assert.equal(session.imrpressToken.token, 'first');
  assert.equal(fetch.mock.callCount(), 1);
  token = 'second';
  await load();
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(stored['state:imrpress'].connected, false);
  assert.ok(!session.imrpressToken);
});

for (const [id, connect] of [['science', send], ['openreview', popup]]) {
  for (const grantFirst of [true, false]) {
    test(id + (grantFirst ? ' 授权同步期间连接' : ' 连接查询期间授权') + '只查一次，单独重授再查一次', async t => {
      mockLoginStorage(t);
      const grant = () => events.added({ origins: platformOrigins(id) });
      let grantDuringRun = !grantFirst;
      const run = t.mock.method(byId[id], 'run', async () => {
        if (grantDuringRun) {
          grantDuringRun = false;
          await grant();
        }
        return { items: [] };
      });
      // 暂停授权事件同步网页脚本，让连接查询在它恢复前跑完。
      const gate = Promise.withResolvers();
      const get = chrome.storage.local.get;
      if (grantFirst) t.mock.method(chrome.storage.local, 'get', async key => {
        if (key === 'state:web') await gate.promise;
        return get(key);
      });
      const added = grantFirst && grant();
      assert.equal((await connect('session', { id, connect: true })).checking, true);
      await new Promise(setImmediate);
      gate.resolve();
      await added;
      await tracker.enqueue('web');
      assert.equal(run.mock.callCount(), 1);
      assert.equal(stored.platforms[id].checks.length, 1);
      await events.removed({ origins: platformOrigins(id) });
      await grant();
      await tracker.enqueue('web');
      assert.equal(run.mock.callCount(), 2);
      assert.equal(stored.platforms[id].checks.length, 2);
    });
  }
}

test('已连接平台在授权同步结束前完成新检查，不再补查，更新密码仍单独验证', async t => {
  mockLoginStorage(t);
  const id = 'science';
  stored['state:science'] = { connected: true };
  const run = t.mock.method(byId[id], 'run', async () => ({ items: [] }));
  const gate = Promise.withResolvers();
  const get = chrome.storage.local.get;
  t.mock.method(chrome.storage.local, 'get', async key => {
    if (key === 'state:web') await gate.promise;
    return get(key);
  });
  const added = events.added({ origins: platformOrigins(id) });
  await tracker.enqueue(id, { reason: '手动' });
  gate.resolve();
  await added;
  await tracker.enqueue('web');
  assert.equal(run.mock.callCount(), 1);
  assert.ok((await send('saveCred', { id, username: 'author@example.invalid', password: 'offline' })).ok);
  await tracker.enqueue('web');
  assert.equal(run.mock.callCount(), 2);
});

test('IMR Press 保存账号验证期间收到授权事件，只查询一轮，重新授权仍会查询', async t => {
  mockLoginStorage(t);
  const permission = { origins: ['https://submit.imrpress.com/*'] };
  const fetch = t.mock.method(globalThis, 'fetch', async u => {
    if (u.endsWith('/grant/login')) {
      await events.added(permission);
      return Response.json({ code: '200', data: { token: 'synthetic' } });
    }
    return Response.json({ code: '200', data: u.endsWith('/getNum')
      ? { Under_Processing: '0', Accepted: '0', Rejected: '0' } : { list: [], total: 0 } });
  });
  assert.ok((await send('saveCred', { id: 'imrpress', username: 'author@example.invalid', password: 'offline' })).ok);
  await tracker.enqueue('web');
  await tracker.enqueue('web');
  const counts = () => fetch.mock.calls.filter(c => c.arguments[0].endsWith('/getNum')).length;
  assert.equal(counts(), 1);
  await events.added(permission);
  await tracker.enqueue('web');
  assert.equal(counts(), 2);
});

test('Research Square 仅授权后在 /home 核验本人接口，确认登录才连接和查询，断开清诊断', async t => {
  const base = 'https://www.researchsquare.com';
  const load = path => events.updated(7, { url: base + path }, { id: 7, status: 'complete', url: base + path });
  let granted = false;
  t.mock.method(chrome.permissions, 'contains', async ({ origins }) => granted && origins.length === 1 && origins[0] === base + '/*');
  const fetch = t.mock.method(globalThis, 'fetch', async url => {
    if (url === base + '/api/auth/user') return Response.json({ user: { identity: 'demo', roles: ['author'] } });
    assert.equal(url, base + '/api/article/list?offset=0');
    return Response.json({ data: [], total: 1, offset: 0, limit: 10, rows: 0 });
  });
  await load('/home');
  granted = true;
  await events.startup();
  assert.deepEqual(scripts.get('login-extra').matches, [base + '/*']);
  const { capture, username } = await manualLogin(t, 'researchsquare', base + '/login');
  assert.ok(capture.pending);
  await load('/login');
  await load('/dashboard');
  assert.equal(fetch.mock.callCount(), 0);
  fetch.mock.mockImplementationOnce(async () => Response.json({ user: null }));
  await load('/home');
  assert.ok(!stored['state:researchsquare']?.connected);
  assert.equal(await getCredential('researchsquare'), null);
  await load('/home');
  await tracker.enqueue('web');
  assert.equal((await getCredential('researchsquare')).username, username);
  assert.equal(stored.platforms.researchsquare.status, 'ok');
  assert.equal(stored.platforms.researchsquare.count, 0);
  stored['state:researchsquare'].articleList = { fields: ['status'] };
  chrome.storage.local.set.mock.restore(); // 断开时还要写回删除账号后的库。
  assert.deepEqual(await send('session', { id: 'researchsquare', connect: false }), { ok: true });
  await load('/home');
  assert.equal(stored['state:researchsquare'].articleList, null);
  assert.equal(await getCredential('researchsquare'), null);
  assert.equal(fetch.mock.callCount(), 4);
});

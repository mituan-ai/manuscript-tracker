import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import ame from '../adapters/ame.js';
import { closeWorker, openWorker } from '../lib/worker.js';
import { EM_CLASSIC } from '../lib/em-login.js';
import { LOGIN_PERMISSION } from '../lib/hosts.js';
import { getCredential, setCredential } from '../lib/vault.js';
import { EXTRACTORS, s1Page } from '../lib/extract.js';
import { buildReport, pageSummary, submissionUrl } from '../lib/report.js';
import { cleanSettings, openBackup } from '../lib/backup.js';
import { toMarkdown } from '../ui/common.js';
import { problems, reviewRows } from '../lib/view.js';
import { scanPage } from '../lib/scan.js';
import rex from '../adapters/rex.js';

// 直接调用后台事件监听器，监听器返回的 Promise 若被拒绝，在扩展里就会报 unhandledrejection。
const ignore = { addListener() {} };
const events = {};
const event = (name) => ({ addListener(fn) { events[name] = fn; } });
const tabRemoved = [];
const alarms = new Set();
const stored = {};
const scripts = new Map();
globalThis.self = { addEventListener() {} };
globalThis.chrome = {
  runtime: {
    onInstalled: event('installed'), onStartup: event('startup'), onMessage: event('message'),
    sendMessage: async () => {},
    getManifest: () => ({ content_scripts: [] }), id: 'test', getURL: (path) => 'chrome-extension://test/' + path,
  },
  i18n: { getMessage: () => '' },
  action: { setTitle() {}, setBadgeBackgroundColor() {}, setBadgeText() {} },
  alarms: { onAlarm: event('alarm'), get: async () => ({}), create: (name) => alarms.add(name) },
  storage: { onChanged: event('changed'), local: { setAccessLevel() {}, get: async () => stored, set: async (patch) => Object.assign(stored, patch) } },
  notifications: { onClicked: event('clicked'), clear() {} },
  tabs: { onActivated: ignore, onRemoved: { addListener(fn) { tabRemoved.push(fn); } }, onUpdated: event('updated') },
  permissions: { onAdded: event('added'), onRemoved: event('removed'), contains: async () => true },
  scripting: {
    getRegisteredContentScripts: async ({ ids: [id] }) => [scripts.get(id)],
    registerContentScripts: async ([def]) => scripts.set(def.id, def),
    updateContentScripts: async ([def]) => scripts.set(def.id, def),
    unregisterContentScripts: async ({ ids: [id] }) => scripts.delete(id),
  },
};
await import('../background.js');

const sendFrom = page => (type, args) => new Promise(resolve =>
  events.message({ type: 'ui:' + type, ...args }, { id: 'test', url: chrome.runtime.getURL('ui/' + page) }, resolve));
const send = sendFrom('options.html');
const popup = sendFrom('popup.html');

test.beforeEach(() => {
  scripts.clear();
  alarms.clear();
  delete stored.settings;
  delete stored.platforms;
  stored.logs = [];
  stored['state:web'] = {};
});

const reviewPage = (queue, rows = '<tr><td data-label="NoResults" colspan="5">There are no submissions in this queue</td></tr>') =>
  `<form><input name="XIK_CUR_USER_ID" value="session"><input name="XIK_CUR_ROLE_ID" value="reviewer">
  <input name="CURRENT_PAGE" value="REVIEWER_VIEW_MANUSCRIPTS"><input name="XIK_TAGACT" value="accept">
  <input name="XIK_DOCUMENT_TASK_ID" value="private"><input name="INVITATION_RESPONSE_SENT" value="Y">
  <input name="MS_LIST_TO_DISPLAY_FOR_REVIEWER" value="${queue}"><input name="PAGE_TOKEN" value="next">
  <table id="reviewerDashboardQueue"><thead><tr><th>Action</th><th>Due Date</th><th>Type</th><th>ID/Title</th><th>Status</th></tr></thead>
  <tbody id="queueTableTBody">${rows}</tbody></table></form>`;
const reviewRow = (id, due, type = '') => `<tr><td><a href="/private-review">Private action</a></td><td data-label="Due Date">${due}</td>
  <td>${type}</td><td data-label="ID/Title"><b>${id}</b><br>Secret title</td><td></td></tr>`;
const doc = (html) => parseHTML('<html><body>' + html + '</body></html>').document;

test('ScholarOne 审稿队列只认明确的空行，按稿号或类型识别再审，跳过无法确认的行', () => {
  assert.deepEqual(s1Page(doc(reviewPage(0))).review.tasks, []);
  assert.ok(!s1Page(doc(reviewPage(0, ''))).review);
  assert.deepEqual(s1Page(doc(reviewPage(0, reviewRow('ABC-456', '12/11/2026')))).review, { queue: '0', tasks: [], skipped: true });
  const { tasks, skipped } = s1Page(doc(reviewPage(0, reviewRow('ABC-123', '03-Mar-2027', 'Major Revision') +
    reviewRow('Title', '04-Mar-2027') + reviewRow('ABC-456', 'unknown')))).review;
  assert.ok(skipped);
  assert.deepEqual(tasks, [{ id: 'ABC-123', revision: true, due: +new Date(2027, 2, 3), invited: false }]);
});

test('ScholarOne 审稿开关隔离请求、令牌、存储与外发，审稿失败不影响下一轮作者查询', async (t) => {
  const url = 'https://mc.manuscriptcentral.com/demo';
  const save = async (patch) => assert.ok((await send('saveSettings', { patch })).ok);
  const state = () => stored['state:scholarone'];
  stored['state:scholarone'] = { tokens: { demo: { pairs: [], roleId: 'author' } } };
  const author = `<a class="brand">Journal</a><a href="javascript:setDataAndNextPage('XIK_CUR_ROLE_ID','author','AUTHOR_VIEW_MANUSCRIPTS')">Author</a>
    <a href="javascript:setDataAndNextPage('XIK_CUR_ROLE_ID', 'reviewer', 'REVIEWER_VIEW_MANUSCRIPTS');">Review</a>
    <form><input name="XIK_CUR_USER_ID" value="session"><input name="PAGE_TOKEN" value="author-page">
    <table id="authorDashboardQueue"><tr><td data-label="id">OWN-1</td></tr></table></form>`;
  const score = reviewPage(0, reviewRow('EX-26-1234.R1', '05-Mar-2027'));
  let invitations = reviewPage(2, reviewRow('EX-26-1235', ''));
  let duringReview;
  const requests = [], notices = [];
  chrome.runtime.getContexts = async () => [{}];
  chrome.notifications.create = (...args) => notices.push(args);
  chrome.alarms.getAll = async () => [];
  chrome.storage.session = { get: async () => ({}), remove() {} };
  chrome.storage.local.remove = async (key) => delete stored[key];
  t.after(() => {
    delete chrome.runtime.getContexts; delete chrome.notifications.create; delete chrome.alarms.getAll;
    delete chrome.storage.local.remove; delete chrome.storage.session;
    for (const key of ['state:scholarone', 'items', 'reviews']) delete stored[key];
  });
  t.mock.method(chrome.runtime, 'sendMessage', async (m) => ({ ok: true, data: s1Page(doc(m.html), m.url) }));
  t.mock.method(globalThis, 'setTimeout', (fn) => setImmediate(fn));
  const fetch = t.mock.method(globalThis, 'fetch', async (target, { body }) => {
    const q = body.get('MS_LIST_TO_DISPLAY_FOR_REVIEWER');
    requests.push([target, body.get('NEXT_PAGE'), body.get('XIK_CUR_ROLE_ID'), q, body.get('XIK_TAGACT'), body.get('PAGE_TOKEN')]);
    if (q === '0' && duringReview) await save(duringReview);
    if (q === '2' && invitations instanceof Error) throw invitations;
    return new Response(q === '0' ? score : q === '2' ? invitations : author);
  });
  const check = () => tracker.runPlatform('scholarone');
  await check();
  assert.deepEqual(requests.splice(0), [[url, 'AUTHOR_VIEW_MANUSCRIPTS', 'author', null, '', null]]);
  assert.equal(stored.reviews, undefined);
  await save({ reviews: true, scholaroneSites: ['demo'], push: { on: true, key: 'SCTtest' }, phones: { bark: { on: true, key: 'test' } } });
  await check();
  const expected = [[url, 'AUTHOR_VIEW_MANUSCRIPTS', 'author', null, '', 'author-page'],
    [url, 'REVIEWER_VIEW_MANUSCRIPTS', 'reviewer', '0', '', 'author-page'],
    [url, 'REVIEWER_VIEW_MANUSCRIPTS', 'reviewer', '2', '', 'next']];
  assert.deepEqual(requests.splice(0), expected);
  assert.equal(state().tokens.demo.roleId, 'author');
  assert.deepEqual(stored.reviews.demo.tasks, [
    { id: 'EX-26-1234.R1', journal: 'Journal', url, revision: true, due: +new Date(2027, 2, 5), invited: false },
    { id: 'EX-26-1235', journal: 'Journal', url, revision: false, due: null, invited: true },
  ]);
  const manual = await new Promise(resolve => events.message({ type: 'tracker:s1tokens', roleId: 'author',
    pairs: s1Page(doc(score)).pairs }, { tab: { id: 6 }, url }, resolve));
  assert.deepEqual(manual, { ok: false });
  invitations = '<title>EX-26-1235</title><form></form>';
  await check();
  assert.deepEqual(requests, expected);
  assert.equal(stored.platforms.scholarone.status, 'ok');
  assert.equal(stored.platforms.scholarone.count, 1);
  assert.deepEqual(notices, []);
  assert.equal(fetch.mock.callCount(), 7, '只有三轮作者请求和两轮审稿列表，无微信或手机推送');
  for (const call of fetch.mock.calls) assert.doesNotMatch(String(call.arguments[1].body), /DOCUMENT_TASK|INVITATION_RESPONSE|accept/);
  assert.equal(stored.logs.filter((l) => l.level === 'warn' && l.msg.includes('demo')).length, 1);
  invitations = new Error('EX-26-1235');
  await check();
  assert.equal(stored.platforms.scholarone.status, 'ok');
  assert.equal(stored.logs.filter((l) => l.level === 'warn').length, 2);
  assert.equal(stored.reviews.demo.tasks.length, 2, '读失败保留上次完整列表');
  assert.deepEqual(Object.keys(stored.items), ['scholarone:demo:OWN-1']);
  const report = await buildReport({ ...stored, adapters: [{ id: 'scholarone' }] }, [pageSummary(doc(score), url)]);
  const backup = await openBackup((await send('exportBackup', { password: 'test-only' })).text, 'test-only');
  assert.equal(cleanSettings(backup.settings).reviews, true);
  assert.equal(report.settings.reviews, true);
  assert.match(report.pages[0].outline, /tbody\s+tr\s+td\s+a\s+td/);
  assert.doesNotMatch(JSON.stringify([stored.logs, report, backup, toMarkdown(stored.items)]), /EX-26|Secret title|Private action|private-review/);
  invitations = reviewPage(2);
  duringReview = { scholaroneSites: [] };
  await check();
  assert.ok(!stored.reviews?.demo, '中途删除手填站点后不写回');
  await save({ scholaroneSites: ['demo'] });
  duringReview = null;
  await check();
  assert.equal(stored.reviews.demo.tasks.length, 1);
  duringReview = { reviews: false };
  await check();
  assert.ok(!('reviews' in stored), '中途关闭后不写回');
});

test('Reviewer Hub 只读授权源的两队列，翻页、保留旧结果、按稿号合并，移除时只清该站', async t => {
  t.mock.method(console, 'log', () => {}); // 断言仍检查 stored.logs，不向 node:test 的子进程通信流写日志
  const site = 'reviewerhub.elsevier.com', hub = 'https://' + site, root = EM_CLASSIC + '/demo/';
  const em = 'editorialmanager.com/demo';
  chrome.alarms.getAll = async () => [];
  chrome.permissions.remove = async () => true;
  chrome.storage.local.remove = async key => delete stored[key];
  t.after(() => {
    delete chrome.alarms.getAll; delete chrome.permissions.remove; delete chrome.storage.local.remove;
    for (const k of ['reviews', 'items', 'removedItems']) delete stored[k];
  });
  let allowed = false, failure = 0, empty = false;
  t.mock.method(chrome.permissions, 'contains', async ({ origins }) => allowed && origins.length === 1 && origins[0] === hub + '/*');
  stored.settings = { reviews: true, push: { on: true, key: 'SCTtest' }, phones: { bark: { on: true, key: 'test' } } };
  const due = +new Date(2027, 2, 10);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init.method, init.credentials, init.redirect]);
    const q = new URL(url).searchParams, invited = q.get('status') === 'Invited', offset = +q.get('offset');
    if (!invited && failure) return new Response('', { status: failure });
    if (empty) return Response.json({ reviewCount: 0, reviews: [] });
    const reviews = Array.from({ length: offset ? 1 : 10 }, (_, i) => ({
      journal: { title: 'Example journal', acronym: 'ABC' }, revision: invited ? 0 : 1,
      manuscript: { number: invited ? '123-' + (i + offset) : 'DEMO-26-' + (i + offset) + 'R1', title: 'Private title',
        emAssignmentsUrl: root + 'reviewer_current.asp', emInvitationsUrl: root + 'Reviewer_NewInvitations.aspx' },
      ...(!invited && { dueDate: due }),
    }));
    if (!offset) {
      reviews[1].manuscript.emInvitationsUrl = 'https://example.invalid/invite';
      delete reviews[1].manuscript.emAssignmentsUrl;
      if (invited) {
        delete reviews[2].manuscript.number;
        reviews[2].id = 7654321;
        delete reviews[3].manuscript.number;
      }
    }
    return Response.json({ reviewCount: 11, reviews });
  });
  assert.ok((await popup('webAdd', { url: hub + '/private/path?token=x', journal: 'Elsevier Reviewer Hub', review: true })).ok);
  assert.equal(stored['state:web'].pages[site].url, hub + '/');
  await tracker.runPlatform('web');
  assert.equal(calls.length, 0);
  allowed = true;
  await events.added({ origins: [hub + '/*'] });
  await new Promise(setImmediate);
  assert.ok(!scripts.has('web-capture'));
  const expected = ['Invited&order=Descending&sort=startDate', 'InProgress&order=Ascending&sort=dueDate'].flatMap(status =>
    [0, 10].map(offset => [hub + '/api/v1/sessionUser/reviews?limit=10&offset=' + offset + '&status=' + status, 'GET', 'include', 'manual']));
  assert.deepEqual(calls, expected, '无推送或其他请求');
  const previous = stored.reviews[site];
  assert.equal(previous.tasks.length, 21);
  assert.equal(previous.tasks[1].url, hub + '/reviewer/reviews/invitations');
  assert.equal(previous.tasks[11].url, hub + '/reviewer/reviews/in-progress');
  assert.deepEqual(previous.tasks.slice(2, 4).map(t => t.id), ['7654321', '123-4']);
  assert.deepEqual(previous.tasks[0], { id: '123-0', journal: 'Example journal', acronym: 'ABC', revision: false,
    due: null, invited: true, url: root + 'Reviewer_NewInvitations.aspx' });
  assert.deepEqual(previous.tasks.at(-1), { id: 'DEMO-26-10R1', journal: 'Example journal', acronym: 'ABC', revision: true,
    due, invited: false, url: root + 'reviewer_current.asp' });
  stored.reviews[em] = { at: previous.at - 1, tasks: [{ ...previous.tasks[11], invited: true }] };
  const rows = reviewRows(stored.reviews);
  assert.equal(rows.length, 21);
  assert.deepEqual([rows[0].abbr, rows[0].invited, rows.at(-1).abbr], ['DEMO', false, 'ABC']);
  for (failure of [401, 302]) {
    await tracker.runPlatform('web');
    assert.deepEqual(stored.reviews[site], previous);
    assert.ok(!['error', 'partial'].includes(stored.platforms.web.status));
  }
  const html = doc('<h2>Private title</h2><table><tr><th>Manuscript Number</th><th>Status</th></tr>' +
    '<tr><td>DEMO-26-10R1</td><td><a href="/private-action">Under Review</a></td></tr></table>');
  const pages = [hub + '/DEMO-26-10R1', root + 'reviewer_current.asp', root + 'Reviewer_NewInvitations.aspx'].map(url => {
    assert.ok(scanPage(html, url).notAuthor);
    assert.equal(submissionUrl(url), new URL(url).origin + '/');
    return pageSummary(html, url);
  });
  const report = await buildReport({ ...stored, adapters: [{ id: 'web' }] }, pages);
  const backup = await openBackup((await popup('exportBackup', { password: 'test-only' })).text, 'test-only');
  assert.doesNotMatch(JSON.stringify([stored.logs, report, backup, toMarkdown(stored.items || {})]), /DEMO-26|123-0|Private title|private-action|private\/path/);
  failure = 0;
  empty = true;
  await tracker.runPlatform('web');
  assert.deepEqual(stored.reviews[site].tasks, []);
  assert.ok((await popup('webRemove', { site })).ok);
  assert.deepEqual(Object.keys(stored.reviews), [em]);
  assert.ok((await popup('saveSettings', { patch: { reviews: false } })).ok);
  assert.ok(!('reviews' in stored));
});

test('删除单刊账号时清理该刊审稿任务，保留其他期刊', async (t) => {
  stored['state:scholarone'] = { connected: true };
  await manualLogin(t, 'scholarone', 'https://mc.manuscriptcentral.com/demo');
  t.after(() => { for (const key of ['reviews', 'removedAccounts', 'items', 'removedItems']) delete stored[key]; });
  await setCredential('scholarone:demo', 'demo', 'offline', 'manual');
  stored.reviews = { demo: { tasks: [] }, other: { tasks: [] } };
  const result = await send('deleteCred', { id: 'scholarone:demo' });
  await tracker.enqueue('web');
  assert.ok(result.ok);
  assert.deepEqual(Object.keys(stored.reviews), ['other']);
});

test('查询频率：启动替换旧周期闹钟，切档只在周期变化时重设，丢失时补建', async (t) => {
  let tick = { periodInMinutes: 10 };
  const periods = [];
  t.mock.method(chrome.alarms, 'get', async () => tick);
  t.mock.method(chrome.alarms, 'create', (name, options) => {
    if (name !== 'tick') return;
    tick = options;
    periods.push(tick.periodInMinutes);
  });
  const change = async (interval) => {
    const oldValue = stored.settings;
    stored.settings = { interval };
    await events.changed({ settings: { oldValue, newValue: stored.settings } });
  };
  stored.settings = { interval: 10 };
  await events.startup();
  assert.deepEqual(periods, [1]);
  await change(30);
  await events.startup();
  assert.deepEqual(periods, [1]);
  await change(240);
  await change(10);
  tick = undefined;
  await events.startup();
  assert.deepEqual(periods, [1, 10, 1, 1]);
});

// 用未配置的适配器观测是否到期，不发请求。等队尾的 web 跑完再读调用次数。
function dueProbe(t) {
  const now = Date.UTC(2026, 0, 1);
  t.mock.timers.enable({ apis: ['Date'], now });
  const enabled = t.mock.method(rex, 'enabled', async () => false);
  const random = t.mock.method(Math, 'random');
  return async (interval, elapsed, draw, status = {}) => {
    stored.settings = { interval };
    stored.platforms = { rex: { status: 'ok', lastRunAt: now - elapsed * 60000, ...status } };
    random.mock.mockImplementation(() => draw);
    enabled.mock.resetCalls();
    await tracker.runDue();
    await tracker.enqueue('web');
    return enabled.mock.callCount();
  };
}

test('查询频率：分钟档不提前，到期最迟再等一个 tick，小时档保留正负 10% 抖动', async (t) => {
  const due = dueProbe(t);
  for (const [interval, latest] of [[10, 11], [30, 32]]) {
    assert.equal(await due(interval, interval - 0.01, 0), 0);
    assert.equal(await due(interval, interval, 0), 1);
    assert.equal(await due(interval, interval, 0.999), 0);
    assert.equal(await due(interval, latest, 0.999), 1);
  }
  for (const interval of [60, 240, 720]) {
    assert.equal(await due(interval, interval * 0.9, 0), 1);
    assert.equal(await due(interval, interval, 0.999), 0);
    assert.equal(await due(interval, interval * 1.1, 0.999), 1);
  }
});

test('查询频率：分钟档失败退避，保留指定重试时间、人工处理冷却和错密停用', async (t) => {
  const due = dueProbe(t);
  for (const status of ['error', 'need-credential', 'parse-error', 'link-expired', 'partial']) {
    assert.equal(await due(10, 12, 0, { status }), 0, status);
    assert.equal(await due(30, 33, 0, { status }), 0, status);
    assert.equal(await due(10, 60, 0, { status }), 1, status);
    assert.equal(await due(240, 60, 0, { status }), 0, status);
  }
  assert.equal(await due(10, 12, 0, { retryAt: Date.now() + 1 }), 0);
  assert.equal(await due(10, 15, 0, { status: 'partial', retryAt: Date.now() }), 1);
  for (const status of ['blocked', 'need-human']) {
    assert.equal(await due(10, 719, 0, { status, retryAt: Date.now() }), 0);
    assert.equal(await due(10, 720, 0, { status }), 1);
  }
  assert.equal(await due(10, 1440, 0, { status: 'auth-rejected', rejectedStamp: '' }), 0);
});

test('查询频率：上一轮还没结束时，定时闹钟不再给同一平台排队', async (t) => {
  stored.settings = { interval: 10 };
  const enabled = t.mock.method(rex, 'enabled', async () => false);
  enabled.mock.mockImplementationOnce(async () => { await tracker.runDue(); return false; });
  await tracker.enqueue('rex', { scheduled: true });
  await tracker.enqueue('web');
  assert.equal(enabled.mock.callCount(), 1);
});

function expiredRex(t, count) {
  stored.platforms = { rex: { status: 'need-credential', lastOkAt: 1, count } };
  stored['state:rex'] = { noSession: false };
  t.after(() => { delete stored['state:rex']; delete chrome.storage.session; });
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

  chrome.storage.session = { get: async () => ({}) };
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

test('通知和面板按验证标签页聚焦当前所在窗口，只还原最小化窗口', async (t) => {
  const calls = [];
  const tab = { id: 7, windowId: 20 };
  let state = 'minimized';
  chrome.storage.session = { get: async () => ({ handed: { 7: { platform: 'acs' } } }) };
  chrome.tabs.get = async () => tab;
  chrome.tabs.update = async (id, opts) => { calls.push([id, opts]); return tab; };
  chrome.windows = { get: async () => ({ state }), update: async (id, opts) => calls.push([id, opts]) };
  t.after(() => { delete chrome.storage.session; delete chrome.tabs.get; delete chrome.tabs.update; delete chrome.windows; });
  await events.clicked('tab:7');
  tab.windowId = 30;
  state = 'maximized';
  const result = await send('focusTab', { tabId: 7 });
  assert.ok(result.ok);
  assert.deepEqual(calls, [
    [7, { active: true }], [20, { state: 'normal', focused: true }],
    [7, { active: true }], [30, { focused: true }],
  ]);
});

test('同窗关闭一个验证标签页只清理它的状态，整窗关闭也按标签页处理', async (t) => {
  const session = { handed: { 7: { platform: 'acs' }, 8: { platform: 'aip', site: 'simax.siam.org' } } };
  chrome.storage.session = { get: async () => structuredClone(session), set: async (patch) => Object.assign(session, patch), remove() {} };
  const waiting = (tabId) => ({ tabId, status: 'need-human', message: '验证' });
  stored.platforms = { acs: waiting(7), aip: waiting(8) };
  stored['state:aip'] = { sites: { 'simax.siam.org': { check: waiting(8) } } };
  t.after(() => { delete stored.platforms; delete stored['state:aip']; delete chrome.storage.session; });
  const remove = (id, isWindowClosing) => Promise.all(tabRemoved.map((fn) => fn(id, { windowId: 20, isWindowClosing })));
  await remove(9, false);
  assert.deepEqual(stored.platforms, { acs: waiting(7), aip: waiting(8) });
  await remove(7, false);
  assert.equal(stored.platforms.acs.tabId, null);
  assert.equal(stored.platforms.acs.message, null);
  assert.deepEqual(stored.platforms.aip, waiting(8));
  assert.deepEqual(Object.keys(session.handed), ['8']);
  await remove(8, true);
  assert.equal(stored.platforms.aip.tabId, null);
  assert.equal(stored['state:aip'].sites['simax.siam.org'].check.tabId, null);
  assert.deepEqual(session.handed, {});
});

test('启动时清除旧版的验证窗口提示，不把旧窗口编号当作标签页编号', async (t) => {
  const old = { status: 'need-human', windowId: 7, message: '请在登录窗口里完成验证' };
  stored.platforms = { acs: { ...old } };
  stored['state:aip'] = { sites: { 'simax.siam.org': { check: { ...old } } } };
  t.after(() => { delete stored.platforms; delete stored['state:aip']; });
  await events.startup();
  const cleared = { status: 'need-human', tabId: null, message: null };
  assert.deepEqual(stored.platforms.acs, cleared);
  assert.deepEqual(stored['state:aip'].sites['simax.siam.org'].check, cleared);
});

test('OAE 授权后只在两个列表路径注册响应脚本，撤权即移除', async (t) => {
  const home = 'https://www.oaecenter.com';
  let granted = true;
  t.mock.method(chrome.permissions, 'contains', async ({ origins }) => granted && origins[0] === home + '/*');
  await events.startup();
  assert.deepEqual(scripts.get('oae-response'), {
    id: 'oae-response', matches: [home + '/author_manuscript', home + '/co_authored_manscripts'],
    js: ['content/oae.js'], world: 'MAIN', runAt: 'document_start',
  });
  assert.ok(!scripts.has('login-extra'));
  granted = false;
  await events.removed();
  assert.ok(!scripts.has('oae-response'));
});

test('SSPH+ 只给已授权的登录站注册响应脚本，撤回权限后移除', async (t) => {
  let granted = true;
  t.mock.method(chrome.permissions, 'contains', async ({ origins }) => granted && origins[0] === LOGIN_PERMISSION.ssph);
  await events.startup();
  assert.deepEqual(scripts.get('login-extra').matches, ['https://www.ssph-journal.org/*']);
  assert.deepEqual(scripts.get('frontiers-response').matches, ['https://www.ssph-journal.org/people/login*']);
  granted = false;
  await events.removed();
  assert.ok(!scripts.has('frontiers-response'));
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

function mockLoginStorage(t, platform) {
  t.mock.method(console, 'log', () => {}); // 后台日志仍写入 stored.logs，不混入 node:test 的子进程输出
  const pending = {};
  chrome.storage.session = { get: async () => pending, set: async (patch) => Object.assign(pending, patch), remove: async keys => { for (const key of [keys].flat()) delete pending[key]; } };
  // 只模拟设备密钥存储，账号沿用实际凭据库。
  globalThis.indexedDB = { open() {
    const req = { result: { close() {}, transaction() {
      const tx = { objectStore: () => ({ get: () => ({}), put: () => ({}) }) };
      queueMicrotask(() => tx.oncomplete());
      return tx;
    } } };
    queueMicrotask(() => req.onsuccess());
    return req;
  } };
  const set = chrome.storage.local.set;
  t.mock.method(chrome.storage.local, 'set', (patch) => {
    if (platform && patch.vault) assert.equal(stored['state:' + platform]?.connected, true, '连接后才能保存账号');
    return set(patch);
  });
  t.after(() => {
    delete chrome.storage.session;
    delete globalThis.indexedDB;
    delete stored.vault;
    if (platform) delete stored['state:' + platform];
  });
  return pending;
}

async function manualLogin(t, platform, url) {
  const pending = mockLoginStorage(t, platform);
  const msg = { type: 'tracker:capture', platform, username: 'test@example.invalid', password: 'offline' };
  const capture = await new Promise((resolve) => events.message(msg, { tab: { id: 7 }, url }, resolve));
  return { pending, capture, username: msg.username };
}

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

test('启动时登录脚本暂时无法读取，重试注册并继续同步登录响应脚本和启动闹钟', async (t) => {
  const register = t.mock.method(chrome.scripting, 'registerContentScripts');
  register.mock.mockImplementationOnce(async () => { throw new Error('无法为脚本加载 JavaScript“content/login.js”。'); });
  await events.startup();
  assert.equal(register.mock.calls.filter(({ arguments: [[def]] }) => def.id === 'login-extra').length, 2);
  assert.ok(scripts.get('login-extra').matches.includes(LOGIN_PERMISSION.frontiers));
  assert.ok(scripts.has('frontiers-response'));
  assert.ok(alarms.has('startup'));
  assert.deepEqual(stored.logs, []);
});

test('权限变动时 EM 脚本更新连续失败，保留旧注册并在下一次同步恢复', async (t) => {
  const old = { id: 'em-login', matches: [] };
  scripts.set(old.id, old);
  stored['state:web'] = { pages: { demo: { url: EM_CLASSIC + '/demo/' } } };
  const update = t.mock.method(chrome.scripting, 'updateContentScripts', async () => {
    throw new Error('スクリプトを更新できませんでした');
  });
  await events.added({});
  assert.equal(update.mock.callCount(), 2);
  assert.equal(scripts.get(old.id), old);
  assert.ok(scripts.has('login-extra'));
  assert.deepEqual(stored.logs.map((e) => e.level), ['warn']);
  assert.match(stored.logs.at(-1).msg, /em-login/);
  update.mock.restore();
  await events.removed();
  assert.deepEqual(scripts.get(old.id).matches, [EM_CLASSIC + '/*']);
});

test('手动连接时登录脚本重试仍失败，界面能收到错误', async (t) => {
  const error = 'Invalid match pattern';
  const register = t.mock.method(chrome.scripting, 'registerContentScripts', async () => { throw new Error(error); });
  const result = await send('session', { id: 'frontiers', connect: true });
  assert.equal(register.mock.callCount(), 2);
  assert.equal(result.ok, false);
  assert.equal(result.error, error);
});

test('后台注册报错不含文件名时仍重试一次，失败后继续启动', async (t) => {
  const register = t.mock.method(chrome.scripting, 'registerContentScripts', async ([def]) => {
    if (def.id === 'login-extra') throw new Error('無法註冊指令碼');
    scripts.set(def.id, def);
  });
  await events.startup();
  assert.equal(register.mock.calls.filter(({ arguments: [[def]] }) => def.id === 'login-extra').length, 2);
  assert.ok(scripts.has('frontiers-response'));
  assert.ok(alarms.has('startup'));
  assert.deepEqual(stored.logs.map((e) => e.level), ['warn']);
  assert.match(stored.logs[0].msg, /login-extra/);
});

for (const method of ['getRegisteredContentScripts', 'unregisterContentScripts']) {
  test(`启动时 ${method} 连续失败仍同步其他脚本和闹钟`, async (t) => {
    scripts.set('web-capture', { id: 'web-capture' });
    const original = chrome.scripting[method];
    let attempts = 0;
    t.mock.method(chrome.scripting, method, async (filter) => {
      if (filter.ids[0] !== 'web-capture') return original(filter);
      attempts++;
      throw new Error('unavailable');
    });
    await events.startup();
    assert.equal(attempts, 2);
    assert.deepEqual(stored.logs.map((e) => e.level), ['warn']);
    assert.ok(scripts.has('login-extra'));
    assert.ok(alarms.has('startup'));
  });
}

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
  t.after(() => { delete chrome.scripting.executeScript; });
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
  t.after(async () => {
    await closeWorker(worker);
    delete chrome.windows;
    delete chrome.tabs.create;
    delete chrome.tabs.remove;
  });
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

test('JournalX 经典版小写目录只注册本刊三条登录脚本路径，回到作者桌面可重查', async (t) => {
  const site = 'journals.example/journalx_demo';
  const base = 'https://' + site + '/';
  const url = base + 'author/Author.action';
  stored['state:web'] = { pages: { [site]: { site, url, status: 'expired' } } };
  await events.added({});
  assert.deepEqual(scripts.get('journalx-login')?.matches, [base + 'authorLogOn.action*', base + 'Login.action*', url + '*']);
  assert.ok(!scripts.has('web-capture'));
  chrome.storage.session = { get: async () => ({}) };
  t.after(() => { delete chrome.storage.session; });
  await new Promise((resolve) => events.message({ type: 'tracker:hello', platform: 'journalx', authorPage: true }, { tab: { id: 7 }, url }, resolve));
  assert.ok(alarms.has('soon:web'));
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

test('勤云按站授权后才查询，连接不记会话参数、不注入脚本，重新登录同刊才触发重查', async t => {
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
  chrome.storage.session = { get: async () => ({}) };
  chrome.scripting.executeScript = async ({ func, args }) => {
    const { document } = parseHTML(`<html><head><title>Home ${title}</title></head><body>${signed ? '<a href="logout.php"></a>' : ''}</body></html>`);
    return [{ result: await runInNewContext('(' + func + ')', { document, location: new URL(url) })(...args) }];
  };
  chrome.runtime.getContexts = async () => [{}];
  t.after(() => {
    delete chrome.storage.session; delete chrome.scripting.executeScript; delete chrome.runtime.getContexts;
    delete stored['state:edas']; delete stored.items;
  });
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
  chrome.alarms.getAll = async () => [];
  t.after(() => { delete chrome.alarms.getAll; delete stored['state:scholastica']; });
  stored.platforms = { scholastica: { status: 'ok', count: 2, lastOkAt: 12 } };
  assert.ok((await connect()).checking);
  await tracker.enqueue('web');
  const page = pageSummary(doc('<table><tr></tr><tr></tr></table><table><tr></tr><tr></tr><tr></tr></table>'), url);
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
  chrome.storage.session = { get: async () => ({}) };
  t.after(() => { delete chrome.storage.session; delete stored['state:scholastica']; });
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

test('扩展更新保留稿件和归属，备份恢复合并本机设置，面板只读账号摘要', async t => {
  mockLoginStorage(t);
  chrome.storage.local.remove = async key => delete stored[key];
  chrome.tabs.query = async () => [];
  t.after(() => {
    delete chrome.tabs.query;
    delete chrome.storage.local.remove;
    delete stored['state:ame'];
    for (const key of ['items', 'removedItems', 'removedAccounts', 'state:scholarone', 'state:rex', 'state:aip']) delete stored[key];
  });
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected request'); });
  const run = t.mock.method(ame, 'run', async () => ({ items: [] }));
  stored.items = { 'rex:42': { key: 'rex:42', platform: 'rex', status: 'Submitted', rexOwners: ['a'.repeat(64)] } };
  stored['state:ame'] = { connected: true, sites: { tlcr: { journal: 'TLCR' } } };
  await events.installed({ reason: 'update' });
  assert.ok(alarms.has('installed'));
  assert.deepEqual(stored.items['rex:42'].owners, [{ accountId: 'a'.repeat(64) }]);
  await setCredential('ame', 'reader', 'offline-only');
  await send('saveSettings', { patch: { interval: 30, push: { on: true, key: 'local' } } });
  const password = 'test-only';
  const backup = await send('exportBackup', { password });
  assert.ok(backup.ok);
  const data = await openBackup(backup.text, password);
  assert.ok(!data.settings.push && !data.settings.phones);
  assert.deepEqual(data.sessions.ame.journals, ['tlcr']);
  delete stored.vault;
  delete stored.items;
  delete stored['state:ame'];
  stored.settings = { captureLogins: false, push: { key: 'keep' } };
  const restored = await send('importBackup', { text: backup.text, password });
  assert.ok(restored.ok, restored.error);
  assert.deepEqual([restored.items, restored.accounts], [1, 1]);
  await tracker.enqueue('web');
  const state = await send('state');
  assert.equal(state.creds.creds.ame.username, 'reader');
  assert.ok(!JSON.stringify(state).includes('offline-only'));
  assert.equal(state.items['rex:42'].status, 'Submitted');
  assert.deepEqual(state.sessions.ame.sites, [['tlcr', 'TLCR']]);
  assert.deepEqual([state.settings.interval, state.settings.captureLogins, state.settings.push.key], [30, false, 'keep']);
  assert.deepEqual(state.running, []);
  assert.equal(run.mock.callCount(), 1);
  assert.equal(fetch.mock.callCount(), 0);
});

test('页面脚本不能发面板消息，离屏解析消息不由后台响应', () => {
  const sender = { id: 'test', url: 'https://example.org/', tab: { id: 7 } };
  assert.equal(events.message({ type: 'ui:state' }, sender, assert.fail), false);
  assert.equal(events.message({ type: 'tracker:hello', target: 'offscreen' }, sender, assert.fail), false);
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

test('弹窗和页面识别更新同一网站，保留同源文件夹，移除站点后撤权', async t => {
  const site = 'journal.example.org', url = 'https://' + site + '/author';
  const row = { id: 'EX-7', status: 'Submitted' };
  const removed = [];
  chrome.permissions.remove = async options => removed.push(options);
  chrome.runtime.getContexts = async () => [{}];
  t.mock.method(console, 'log', () => {});
  t.mock.method(chrome.runtime, 'sendMessage', async () => ({ ok: true, data: { rows: [row] } }));
  t.after(() => { delete chrome.permissions.remove; delete chrome.runtime.getContexts; delete stored.items; });
  const result = await popup('webAdd', { url, journal: 'Demo', rows: [row], folders: [url + '/2', 'https://other.example.org/'] });
  assert.deepEqual(result, { ok: true, first: true, journal: 'Demo' });
  await new Promise(resolve => events.message({ type: 'tracker:webpage', html: '<table></table>' },
    { tab: { id: 7 }, url: url + '/3#anchor' }, resolve));
  const [page] = (await send('state')).web;
  assert.deepEqual(page.more, [url + '/2', url + '/3']);
  assert.equal(page.count, 1);
  assert.ok(stored.items['web:' + site + ':EX-7']);
  assert.ok((await send('webRemove', { site })).ok);
  assert.equal(stored.items['web:' + site + ':EX-7'], undefined);
  assert.deepEqual(removed, [{ origins: ['https://' + site + '/*'] }]);
});

test('ReX 确认期间换账号不保存后来提交的登录，归属只用本次确认的用户编号', async t => {
  const pending = mockLoginStorage(t);
  t.after(() => { delete stored['state:rex']; delete stored.accountLinks; });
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

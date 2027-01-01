import test from 'node:test';
import assert from 'node:assert/strict';
import { events, send, stored, tabRemoved, mockLoginStorage } from './helpers/background.mjs';
import { prepareItems, problems } from '../lib/view.js';
import { setLang } from '../lib/i18n.js';
import { s1Url, parseS1Site } from '../lib/hosts.js';
import { migrate } from '../lib/restore.js';
import { setCredential, credentialSummary } from '../lib/vault.js';
import { deferredHtml } from '../ui/common.js';
import { trackS1Tab } from '../lib/checks.js';

function setup(t, sites) {
  setLang('zh');
  t.mock.method(console, 'log', () => {});
  stored.settings = { scholaroneSites: sites, interval: 720, lang: 'zh' };
  const token = { pairs: [], roleId: 'r' };
  stored['state:scholarone'] = { tokens: Object.fromEntries(sites.map(site => [site, token])) };
  const tabs = [{ id: 9, url: s1Url('a'), status: 'complete', active: false }];
  const removed = [], requests = [], notes = [];
  chrome.tabs.query = async ({ url }) => tabs.filter(tab => tab.url.startsWith(url.slice(0, -1)));
  chrome.tabs.get = async id => tabs.find(tab => tab.id === id);
  chrome.tabs.remove = async id => removed.push(id);
  chrome.notifications.create = key => notes.push(key);
  t.mock.method(globalThis, 'fetch', async url => { requests.push(url); return new Response('ok'); });
  chrome.runtime.sendMessage = async () => ({ ok: true, data: { ...token, kind: 'dashboard', queues: [], rows: [] } });
  const issues = () => problems({ ...stored, adapters: [{ id: 'scholarone' }], running: [] });
  const check = async (scheduled = true) => {
    await tracker.runPlatform('scholarone', { scheduled });
    return stored.platforms.scholarone;
  };
  return { tabs, removed, requests, notes, issues, check };
}

test('ScholarOne 登录中转不能添加期刊或保存令牌，保留名称相近的期刊', async () => {
  const msg = { type: 'tracker:s1tokens', roleId: 'author', pairs: [] };
  for (const site of ['broker', 'BROKER/login', 'site/broker/auth/login', 'mc03/broker']) {
    const url = s1Url(site);
    const reply = await new Promise(resolve => events.message(msg, { tab: { id: 5 }, url }, resolve));
    assert.equal(reply.ok, false);
    assert.equal(parseS1Site(url), null);
  }
  assert.equal(parseS1Site('broker'), null);
  assert.equal(parseS1Site('site'), null);
  assert.equal(parseS1Site(s1Url('site/broker-j/auth/login')), 'broker-j');
  assert.ok(!stored['state:scholarone']);
});

test('ScholarOne 读取旧站点时排除中转页，权限、面板和查询只保留期刊', async t => {
  const { tabs, requests, check } = setup(t, ['broker', 'a']);
  tabs.length = 0;
  stored['state:rex'] = { sites: ['BROKER', 'mc03/broker', 'a'] };
  chrome.permissions.contains = async ({ origins }) => !origins[0]?.includes('mc03.');
  const state = await send('state');
  assert.deepEqual(state.discovered.scholaroneSites, ['a']);
  assert.deepEqual(state.discovered.ieeeSites, ['a']);
  assert.deepEqual(state.discovered.s1Ungranted, []);
  assert.deepEqual(state.settings.scholaroneSites, ['a']);
  assert.equal((await check()).status, 'ok');
  assert.deepEqual(requests, [s1Url('a')]);
});

test('ScholarOne 升级清除中转页缓存及门户映射，保留真刊', async () => {
  stored.settings = { scholaroneSites: ['broker', 'demo'], lang: 'en' };
  stored['state:rex'] = { sites: ['broker', 'demo'], siteNames: { broker: 'Transit' },
    siteOf: { x: { site: 'broker' }, y: { site: 'demo' } } };
  stored['state:scholarone'] = { tokens: { broker: {}, demo: {} }, rejected: { 'mc03/broker': 1 },
    rotationRead: { 'broker:account': 2 }, names: { BROKER: 'Transit' } };
  await migrate();
  assert.deepEqual(stored.settings, { scholaroneSites: ['demo'], lang: 'en' });
  assert.deepEqual(stored['state:scholarone'], { tokens: { demo: {} }, rejected: {}, rotationRead: {}, names: {} });
  assert.deepEqual(stored['state:rex'], { sites: ['demo'], siteNames: {}, siteOf: { y: { site: 'demo' } } });
});

async function pending(t, sites) {
  const f = setup(t, sites);
  const { url } = f.tabs[0];
  const address = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url)))).join('.');
  const session = { handed: { 9: { platform: 'scholarone', site: 'a', origin: new URL(url).origin, address } } };
  chrome.storage.session = { get: async () => structuredClone(session), set: async patch => Object.assign(session, patch), remove() {} };
  stored.platforms = { scholarone: { status: 'need-human', tabId: 9, message: 'ScholarOne a：请在登录标签页完成验证', lastRunAt: 1 } };
  return { ...f, session };
}

for (const [name, mixed, active] of [['单服', false, false], ['另一服成功', true, false], ['另一服成功且验证页在前台', true, true]]) {
  test('ScholarOne ' + name + '，保留交接和验证提示，不提示关闭验证页', async t => {
    const { tabs, session, removed, requests, notes, check, issues } = await pending(t, mixed ? ['a', 'b', 'mc03/c'] : ['a']);
    tabs[0].active = active;
    const p = await check();
    assert.deepEqual(requests, mixed ? [s1Url('mc03/c')] : []);
    assert.deepEqual(removed, []);
    assert.equal(session.handed[9]?.site, 'a');
    assert.equal(p.tabId, 9);
    assert.deepEqual(issues().map(i => [i.tabId, i.detail]), [[9, 'ScholarOne a：请在登录标签页完成验证']]);
    assert.deepEqual(notes, []);
    tabs.pop();
    await Promise.all(tabRemoved.map(fn => fn(9, { isWindowClosing: false })));
    assert.equal(stored.platforms.scholarone.tabId, null);
    assert.deepEqual(session.handed, {});
    assert.ok(!issues().some(i => i.tabId));
  });
}

test('ScholarOne 只有交接页回到原刊作者中心才结束验证，保留用户页面', async t => {
  const { tabs, session, removed, issues } = await pending(t, ['a', 'b']);
  const visit = async (id, site) => {
    const url = s1Url(site);
    if (id === 9) tabs[0].url = url;
    const result = await new Promise(resolve => events.message({ type: 'tracker:s1tokens', roleId: 'r', pairs: [['PAGE_TOKEN', 't']] },
      { tab: { id }, url }, resolve));
    assert.ok(result.ok);
  };
  await visit(8, 'a');
  await visit(9, 'b');
  assert.equal(session.handed[9].site, 'a');
  await visit(9, 'a');
  assert.deepEqual(session.handed, {});
  assert.equal(stored.platforms.scholarone.tabId, null);
  assert.deepEqual(issues(), []);
  assert.deepEqual(removed, []);
});

test('ScholarOne 另一服未授权时保留具体主机和授权入口，不把推迟记作失败', async t => {
  const { check, issues, requests, notes } = setup(t, ['a', 'mc03/c']);
  chrome.permissions.contains = async ({ origins }) => !origins[0].includes('mc03.');
  const p = await check();
  assert.equal(p.status, 'error');
  assert.ok(!p.lastOkAt);
  assert.ok(p.retryAt > Date.now());
  const warning = issues().find(i => i.level === 'warn');
  assert.match(warning.detail, /mc03\.manuscriptcentral\.com.*允许/);
  assert.doesNotMatch(warning.detail, /关闭/);
  assert.deepEqual(requests, []);
  assert.deepEqual(notes, []);
});

test('ScholarOne 首次和手动刷新均按服提示推迟，保留成功时间，恢复后清除', async t => {
  const { tabs, requests, notes, check, issues } = setup(t, ['a', 'b', 'mc03/c']);
  tabs.push({ id: 10, url: s1Url('mc03/c') });
  const initial = await check();
  assert.deepEqual(initial.deferred, [
    { site: 'a', scope: 'check' }, { site: 'b', scope: 'check' }, { site: 'mc03/c', scope: 'check' },
  ]);
  stored.platforms.scholarone = { status: 'ok', lastOkAt: 1, count: 4 };
  const manual = await check(false);
  assert.deepEqual(manual.deferred, initial.deferred);
  assert.equal(manual.lastOkAt, 1);
  assert.equal(manual.count, 4);
  assert.deepEqual(issues(), []);
  assert.deepEqual(requests, []);
  tabs.length = 0;
  const resumed = await check(false);
  assert.deepEqual(resumed.deferred, []);
  assert.equal(resumed.retryAt, null);
  assert.equal(requests.length, 3);
  assert.deepEqual(notes, []);
});

function schedule(t, sites, interval = 720) {
  const now = Date.UTC(2026, 0, 1);
  t.mock.timers.enable({ apis: ['Date'], now });
  t.mock.method(Math, 'random', () => 0.5);
  const f = setup(t, sites);
  stored.settings.interval = interval;
  const tick = async minutes => {
    t.mock.timers.setTime(now + minutes * 60000);
    await tracker.runDue();
    await tracker.enqueue('web');
    return f.requests.splice(0);
  };
  return { ...f, tick };
}

test('ScholarOne 仅门户发现的期刊不报错，有令牌后自动参加定时查询', async t => {
  const { check, tick, tabs, requests, notes, issues } = schedule(t, [], 10);
  tabs.pop();
  stored['state:rex'] = { sites: ['one-j', 'two-j'] };
  assert.equal((await check()).status, 'disabled');
  assert.deepEqual(requests, []);
  stored['state:scholarone'].tokens['two-j'] = { roleId: 'r', pairs: [] };
  assert.deepEqual(await tick(11), [s1Url('two-j')]);
  assert.equal(stored.platforms.scholarone.status, 'ok');
  assert.deepEqual(issues(), []);
  assert.deepEqual(notes, []);
});

test('ScholarOne 门户发现后又手动添加、未打开作者中心的期刊单独提示，正常刊按十分钟档续查', async t => {
  const { check, tick, tabs, requests, notes, issues } = schedule(t, ['active', 'one-j'], 10);
  tabs.pop();
  delete stored['state:scholarone'].tokens['one-j'];
  stored['state:rex'] = { sites: ['one-j', 'two-j'] };
  chrome.runtime.sendMessage = async () => ({ ok: true, data: { kind: 'dashboard', queues: [],
    rows: [{ id: 'EX-42', title: 'Example', status: 'Under Review' }] } });
  const result = await check();
  assert.deepEqual(requests.splice(0), [s1Url('active')]);
  assert.equal(result.count, 1);
  assert.ok(stored.items['scholarone:active:EX-42']);
  assert.deepEqual(await tick(11), [s1Url('active')]);
  assert.equal(issues().length, 1);
  assert.match(issues()[0].title, /one-j/);
  assert.doesNotMatch(issues()[0].title, /two-j|active/);
  assert.deepEqual(notes, []);
});

test('ScholarOne 仅有门户发现又手动添加的期刊且未打开作者中心时点名提示，不记成功零篇', async t => {
  const { check, tabs, requests, notes, issues } = setup(t, ['one-j', 'two-j']);
  tabs.pop();
  stored['state:scholarone'].tokens = {};
  stored['state:rex'] = { sites: ['one-j', 'two-j', 'other'] };
  for (const scheduled of [true, false]) {
    const result = await check(scheduled);
    assert.equal(result.status, 'need-credential');
    assert.ok(!result.lastOkAt);
    assert.match(issues()[0].detail, /one-j.*two-j/);
    assert.doesNotMatch(issues()[0].detail, /other/);
    assert.equal(issues()[0].level, 'quiet');
  }
  assert.deepEqual(requests, []);
  assert.deepEqual(notes, []);
});

test('ScholarOne 曾打开作者中心的期刊令牌失效仍按真实失败处理', async t => {
  const { check, tick, tabs, requests } = schedule(t, ['active', 'expired'], 10);
  tabs.pop();
  chrome.runtime.sendMessage = async () => ({ ok: true, data: requests.at(-1) === s1Url('expired')
    ? { kind: 'login' } : { kind: 'dashboard', queues: [], rows: [] } });
  const result = await check();
  assert.equal(result.status, 'partial');
  assert.equal(result.supplementalOnly, false);
  assert.deepEqual(requests.splice(0), [s1Url('active'), s1Url('expired')]);
  assert.deepEqual(await tick(11), []);
});

test('ScholarOne 补查后仍按站点提示未打开作者中心的期刊', async t => {
  const { check, tick, tabs, issues, requests } = schedule(t, ['a', 'mc03/c', 'mc03/new-j']);
  stored['state:rex'] = { sites: ['mc03/new-j'] };
  delete stored['state:scholarone'].tokens['mc03/new-j'];
  await check();
  assert.deepEqual(requests.splice(0), [s1Url('mc03/c')]);
  tabs.pop();
  assert.deepEqual(await tick(16), [s1Url('a')]);
  assert.match(issues()[0].title, /mc03\/new-j/);
});

function closeFixture(t, sites) {
  const f = setup(t, sites);
  const session = {};
  chrome.storage.session = {
    get: async () => structuredClone(session),
    set: async patch => Object.assign(session, patch),
    remove: async keys => { for (const key of [keys].flat()) delete session[key]; },
  };
  chrome.tabs.query = async ({ url }) => f.tabs.filter(tab => url.includes('*.') || tab.url.startsWith(url.slice(0, -1)));
  const close = async id => {
    const i = f.tabs.findIndex(tab => tab.id === id);
    if (i >= 0) f.tabs.splice(i, 1);
    await Promise.all(tabRemoved.map(fn => fn(id, { isWindowClosing: false })));
  };
  return { ...f, session, close };
}

test('ScholarOne 只在最后一张同服用户页关闭时补查，保留其他服和原周期，同稿旧系统状态优先', async t => {
  const { tabs, close, check, requests, notes, session } = closeFixture(t, ['a', 'b', 'mc03/c', 'mc04/d']);
  tabs.push({ id: 10, url: s1Url('b') + '?private' }, { id: 11, url: s1Url('mc03/c') });
  const same = { manuscriptId: 'EX-27-1', venue: 'IEEE Transactions on Examples' };
  stored.items = {
    'rex:EX-27-1': { ...same, platform: 'rex', status: 'Under Review', lastSeenAt: Date.now() },
    'scholarone:a:EX-27-1': { ...same, platform: 'scholarone', site: 'a', status: 'Awaiting Admin Processing', lastSeenAt: 1 },
  };
  const { regularAt, retryAt } = await check();
  assert.deepEqual(requests.splice(0), [s1Url('mc04/d')]);
  assert.deepEqual(prepareItems(stored.items).map(i => [i.platform, i.status]), [['scholarone', 'Awaiting Admin Processing']]);
  assert.doesNotMatch(JSON.stringify(session), /private/);
  await close(99);
  await close(9);
  assert.deepEqual(requests, []);
  await close(10);
  assert.deepEqual(requests.splice(0), [s1Url('a'), s1Url('b')]);
  const p = stored.platforms.scholarone;
  assert.equal(p.regularAt, regularAt);
  assert.equal(p.retryAt, retryAt);
  assert.equal(p.status, 'partial');
  assert.deepEqual(p.deferred, [{ site: 'mc03/c', scope: 'check' }]);
  await close(11);
  assert.deepEqual(requests, [s1Url('mc03/c')]);
  assert.deepEqual(stored.platforms.scholarone.deferred, []);
  assert.equal(stored.platforms.scholarone.status, 'ok');
  assert.equal(stored.platforms.scholarone.regularAt, regularAt);
  assert.deepEqual(notes, []);
});

test('ScholarOne 关页发生在查询写回前也会补查，合并同服同时关闭，跳过暂停站点', async t => {
  const { tabs, close, requests } = closeFixture(t, ['a', 'b', 'mc03/c']);
  tabs.push({ id: 10, url: s1Url('b') });
  let closing;
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url);
    if (url === s1Url('mc03/c')) {
      stored.settings.pausedChecks = ['scholarone:b'];
      closing = Promise.all([close(9), close(10)]);
      await new Promise(setImmediate);
    }
    return new Response('ok');
  });
  await tracker.enqueue('scholarone');
  await closing;
  assert.deepEqual(requests, [s1Url('mc03/c'), s1Url('a')]);
  assert.equal(stored.platforms.scholarone.checks.length, 2);
});

test('ScholarOne 最后一张用户页直接离站也补查，随后关闭不再重复', async t => {
  const { tabs, close, check, requests } = closeFixture(t, ['a']);
  await check();
  tabs[0].url = 'https://example.org/';
  await trackS1Tab(9, { url: tabs[0].url }, tabs[0]);
  assert.deepEqual(requests, [s1Url('a')]);
  await trackS1Tab(9, { status: 'complete' }, tabs[0]);
  await close(9);
  assert.deepEqual(requests, [s1Url('a')]);
});

test('ScholarOne 跨服跳转补查原服务器，按新服务器登记，暂停后关闭不补查', async t => {
  const { tabs, close, check, requests } = closeFixture(t, ['a', 'mc03/c']);
  tabs.push({ id: 10, url: s1Url('mc03/c') });
  await check();
  tabs[0].url = s1Url('mc03/d');
  await trackS1Tab(9, { url: tabs[0].url }, tabs[0]);
  assert.deepEqual(requests.splice(0), [s1Url('a')]);
  await close(9);
  assert.deepEqual(requests, []);
  stored.settings.pausedChecks = ['scholarone'];
  await close(10);
  assert.deepEqual(requests, []);
  assert.deepEqual(stored.platforms.scholarone.deferred, [{ site: 'mc03/c', scope: 'check' }]);
});

test('ScholarOne 轮换只在所有服务器用户页关闭后补查，普通补查仍按服进行', async t => {
  const { tabs, close, check, requests } = closeFixture(t, ['a', 'mc03/c']);
  tabs.push({ id: 10, url: s1Url('mc03/c') });
  await check();
  stored.platforms.scholarone.deferred = [{ site: 'a', scope: 'rotation' }, { site: 'mc03/c', scope: 'check' }];
  await close(9);
  assert.deepEqual(requests, []);
  assert.equal(stored.platforms.scholarone.deferred.length, 2);
  await close(10);
  assert.deepEqual(requests, [s1Url('a'), s1Url('mc03/c')]);
  assert.deepEqual(stored.platforms.scholarone.deferred, []);
});

test('ScholarOne 同服三刊切换会话后，一刊成功、两刊延后，关页补查仍报告被拒账号', async t => {
  mockLoginStorage(t);
  const { tabs, check, requests, issues, notes } = setup(t, ['empty', 'active', 'denied']);
  const id = 'scholarone:denied';
  await setCredential(id, 'example', 'offline');
  const stamp = id + '@' + (await credentialSummary()).creds[id].savedAt;
  const s1 = stored['state:scholarone'];
  s1.rejected = { denied: stamp };
  delete s1.tokens.denied;
  tabs.pop();
  chrome.tabs.sendMessage = async () => ({ session: 'active-user' });
  chrome.runtime.sendMessage = async () => {
    const active = requests.at(-1) === s1Url('active');
    if (!active && tabs.length) return { ok: true, data: { kind: 'login' } };
    const rows = active ? Array.from({ length: 5 }, (_, i) => ({ id: 'EX-' + i, title: 'Example ' + i, status: 'Under Review' })) : [];
    return { ok: true, data: { kind: 'dashboard', queues: [], rows, roleId: 'r', pairs: [['PAGE_TOKEN', 'example'], ['XIK_CUR_USER_ID', 'active-user']] } };
  };
  const before = await check(false);
  assert.equal(before.status, 'partial');
  assert.equal(before.count, 5);
  assert.match(before.message, /denied/);
  assert.deepEqual(requests.splice(0), [s1Url('empty'), s1Url('active')]);
  stored.logs.length = 0;
  tabs.push({ id: 9, url: s1Url('active'), status: 'complete' });
  const result = await check(false);
  assert.deepEqual(requests.splice(0), [s1Url('active')]);
  t.diagnostic(JSON.stringify({ status: result.status, count: result.count, deferred: result.deferred,
    logs: stored.logs.map(l => l.msg.split('␞')[0]) }));
  assert.deepEqual(result.deferred, [{ site: 'empty', scope: 'check' }, { site: 'denied', scope: 'check' }]);
  assert.equal(result.status, 'partial');
  assert.equal(result.count, 5);
  assert.ok(result.retryAt > Date.now());
  assert.deepEqual(issues(), []);
  assert.match(deferredHtml(stored), /关闭 mc 上的 ScholarOne 页面后会自动重试/);
  for (const site of ['empty', 'denied']) assert.ok(stored.logs.some(l => l.msg.includes(site) && l.msg.includes('关闭')));
  assert.equal(stored['state:scholarone'].rejected.denied, stamp);
  tabs.pop();
  await tracker.enqueue('scholarone', { scheduled: true, retryOnly: true });
  assert.deepEqual(requests, [s1Url('empty')]);
  assert.deepEqual(stored.platforms.scholarone.deferred, []);
  assert.equal(stored.platforms.scholarone.status, 'partial');
  assert.match(stored.platforms.scholarone.message, /denied/);
  assert.deepEqual(notes, []);
});

test('ScholarOne 作者查询全部延后不能沿用上轮成功状态，补查成功后清除延后', async t => {
  const { tabs, check, requests, issues, tick } = schedule(t, ['a', 'mc03/c']);
  stored.platforms = { scholarone: { status: 'ok', count: 2, lastOkAt: 1 } };
  tabs.push({ id: 10, url: s1Url('mc03/c') });
  const blocked = await check(false);
  assert.equal(blocked.status, 'skipped');
  assert.equal(blocked.lastOkAt, 1);
  assert.deepEqual(requests, []);
  tabs.pop();
  assert.deepEqual(await tick(16), [s1Url('mc03/c')]);
  assert.equal(stored.platforms.scholarone.status, 'partial');
  assert.deepEqual(issues(), []);
  tabs.pop();
  assert.deepEqual(await tick(32), [s1Url('a')]);
  assert.equal(stored.platforms.scholarone.status, 'ok');
  assert.deepEqual(stored.platforms.scholarone.deferred, []);
  assert.deepEqual(issues(), []);
});

test('ScholarOne 短周期仅补被挡的刊，不重查正常服，不推迟原到期时间', async t => {
  const { tabs, check, requests, tick, notes, issues } = schedule(t, ['a', 'b', 'mc03/c']);
  const c = s1Url('mc03/c');
  await check();
  assert.deepEqual(requests.splice(0), [c]);
  assert.deepEqual(issues(), []);
  assert.deepEqual(await tick(16), []);
  tabs.pop();
  assert.deepEqual(await tick(32), [s1Url('a'), s1Url('b')]);
  assert.deepEqual(stored.platforms.scholarone.deferred, []);
  assert.deepEqual(await tick(719), []);
  assert.deepEqual(await tick(720), [s1Url('a'), s1Url('b'), c]);
  assert.deepEqual(notes, []);
});

test('ScholarOne 十分钟档正常服按期查询，手动刷新不受补查范围限制', async t => {
  const { check, requests, tick } = schedule(t, ['a', 'mc03/c'], 10);
  const c = s1Url('mc03/c');
  await check();
  assert.deepEqual(requests.splice(0), [c]);
  assert.deepEqual(await tick(11), [c]);
  await check(false);
  assert.deepEqual(requests, [c]);
});

test('ScholarOne 短周期碰到跨服轮换仍被挡时，不重查原账号', async t => {
  const { tick, tabs } = schedule(t, ['mc03/c']);
  const now = Date.now();
  stored.platforms = { scholarone: { status: 'ok', lastRunAt: now, lastOkAt: now, retryAt: now + 900000,
    deferred: [{ site: 'mc03/c', scope: 'rotation' }] } };
  chrome.tabs.query = async ({ url }) => url.includes('*.') ? tabs : [];
  assert.deepEqual(await tick(16), []);
  assert.deepEqual(stored.platforms.scholarone.deferred, [{ site: 'mc03/c', scope: 'rotation' }]);
  tabs.pop();
  assert.deepEqual(await tick(32), [s1Url('mc03/c')]);
  assert.deepEqual(stored.platforms.scholarone.deferred, []);
});

test('ScholarOne 短周期恢复后仍提示另一服缺权限', async t => {
  const { check, tick, tabs, issues } = schedule(t, ['a', 'mc03/c']);
  chrome.permissions.contains = async ({ origins }) => !origins[0].includes('mc03.');
  await check();
  await tick(16);
  assert.match(issues()[0].detail, /mc03\.manuscriptcentral\.com/);
  tabs.pop();
  assert.deepEqual(await tick(32), [s1Url('a')]);
  assert.match(issues()[0].detail, /mc03\.manuscriptcentral\.com/);
});

test('ScholarOne 短周期补审稿从作者入口进入，不重复读取已查过的作者队列', async t => {
  const { tick, tabs } = schedule(t, ['a']);
  tabs.pop();
  const now = Date.now();
  stored.settings.reviews = true;
  stored.platforms = { scholarone: { status: 'ok', lastRunAt: now, lastOkAt: now, retryAt: now + 900000,
    deferred: [{ site: 'a', scope: 'reviews' }] } };
  const calls = [];
  let queue;
  t.mock.method(globalThis, 'setTimeout', fn => setImmediate(fn));
  t.mock.method(globalThis, 'fetch', async (_, { body }) => {
    queue = body.get('MS_LIST_TO_DISPLAY_FOR_REVIEWER');
    calls.push(queue || body.get('MS_LIST_TO_DISPLAY') || 'author');
    return new Response('ok');
  });
  chrome.runtime.sendMessage = async () => ({ ok: true, data: queue
    ? { pairs: [['XIK_CUR_ROLE_ID', 'reviewer']], review: { queue, tasks: [] } }
    : { kind: 'dashboard', roleId: 'r', reviewerRoleId: 'reviewer', queues: [{ value: 'old' }], rows: [], pairs: [['PAGE_TOKEN', 't']] } });
  await tick(16);
  assert.deepEqual(calls, ['author', '0', '2']);
  assert.deepEqual(stored.reviews.a.tasks, []);
  assert.deepEqual(stored.platforms.scholarone.deferred, []);
});

test('ScholarOne 短周期等待和恢复时保留另一服读取失败，不误报全部成功', async t => {
  const { check, tick, tabs, issues } = schedule(t, ['a', 'mc03/c', 'mc04/d']);
  chrome.runtime.sendMessage = async m => {
    if (m.html === 'failed') throw new Error('unreadable');
    return { ok: true, data: { kind: 'dashboard', rows: [], queues: [], pairs: [] } };
  };
  t.mock.method(globalThis, 'fetch', async url => new Response(url === s1Url('mc04/d') ? 'failed' : 'ok'));
  await check();
  assert.equal(issues()[0]?.status, 'partial');
  await tick(16);
  assert.equal(issues()[0]?.status, 'partial');
  tabs.pop();
  await tick(32);
  assert.equal(issues()[0]?.status, 'partial');
  assert.match(issues()[0].detail, /mc04\/d/);
});

test('ScholarOne 验证页挡住同服查询时，另一服的权限提示仍可见', async t => {
  const { check, issues, notes } = await pending(t, ['a', 'mc03/c']);
  chrome.permissions.contains = async ({ origins }) => !origins[0].includes('mc03.');
  await check();
  const list = issues();
  assert.equal(list.find(i => i.level === 'action')?.tabId, 9);
  assert.match(list.find(i => i.level === 'warn')?.detail || '', /mc03\.manuscriptcentral\.com.*允许/);
  assert.deepEqual(notes, []);
});

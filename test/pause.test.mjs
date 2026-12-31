import test from 'node:test';
import assert from 'node:assert/strict';
import { response } from './helpers/fake.mjs';
import { events, stored, send, mockLoginStorage } from './helpers/background.mjs';
import { ADAPTERS, byId } from '../lib/platforms.js';
import { sessionPage } from '../lib/sessions.js';
import { openBackup } from '../lib/backup.js';
import { restoreBackup } from '../lib/restore.js';
import { buildReport } from '../lib/report.js';
import { problems } from '../lib/view.js';
import { readReviewList } from '../ui/reviews.js';

function requests(t, pausedChecks) {
  stored.settings = { pausedChecks, notify: false };
  t.mock.method(console, 'log', () => {});
  const urls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(url);
    return response(url, 200, '{"content":[]}', 'application/json');
  });
  return urls;
}

for (const mode of ['定时', '全部', '卡片', '登录重查']) {
  test('Wiley 暂停后跳过' + mode + '，保留历史和成功时间，恢复后可查', async t => {
    const urls = requests(t, ['wiley']);
    const before = { status: 'ok', count: 0, lastOkAt: 1, lastRunAt: 1 };
    const history = { 'wiley:x': { key: 'wiley:x', platform: 'wiley', status: 'Accepted', history: [{ status: 'Submitted', at: 1 }] } };
    stored.items = structuredClone(history);
    stored.platforms = { wiley: { ...before } };
    stored['state:wiley'] = { connected: true };
    const original = ADAPTERS.splice(0, ADAPTERS.length, byId.wiley);
    t.after(() => ADAPTERS.splice(0, ADAPTERS.length, ...original));
    if (mode === '定时') await tracker.runDue();
    if (mode === '全部') await send('refresh');
    if (mode === '卡片') await send('refresh', { id: 'wiley', family: 'wiley' });
    if (mode === '登录重查') events.alarm({ name: 'soon:wiley' });
    await tracker.enqueue('web');
    assert.deepEqual(urls, []);
    assert.deepEqual(stored.platforms.wiley, before);
    assert.deepEqual(stored.items, history);
    assert.ok((await send('pauseCheck', { unit: 'wiley', paused: false })).ok);
    await tracker.runDue();
    await tracker.enqueue('web');
    assert.equal(urls.length, 1);
    assert.equal(stored.platforms.wiley.status, 'ok');
  });
}

test('暂停的 Wiley 打开网页不发起会话接口检查，恢复后正常检查', async t => {
  requests(t, ['wiley']);
  stored['state:wiley'] = { connected: true };
  const probe = chrome.scripting.executeScript = t.mock.fn(async () => []);
  const visit = () => sessionPage('wiley', { id: 1, url: byId.wiley.openUrl });
  await visit();
  assert.equal(probe.mock.callCount(), 0);
  stored.settings.pausedChecks = [];
  await visit();
  assert.equal(probe.mock.callCount(), 1);
});

test('账号页和稿件行共用的操作支持零篇、同时修改及重复点击，恢复后重新请求', async t => {
  const urls = requests(t, []);
  stored['state:wiley'] = { connected: true };
  const toggle = (unit, paused) => send('pauseCheck', { unit, paused });
  await Promise.all([toggle('wiley', true), toggle('ame:jtd', true), toggle('wiley', true)]);
  await tracker.enqueue('wiley');
  assert.deepEqual(urls, []);
  assert.deepEqual(stored.settings.pausedChecks, ['wiley', 'ame:jtd']);
  assert.equal((await toggle('ame', true)).ok, false);
  await toggle('wiley', false);
  await tracker.enqueue('wiley');
  assert.equal(urls.length, 1);
  assert.deepEqual(stored.settings.pausedChecks, ['ame:jtd']);
});

test('暂停 IEEE 门户后打开普通看板不额外探测身份', async t => {
  const urls = requests(t, ['rex']);
  const hello = () => new Promise(resolve => events.message({ type: 'tracker:hello', platform: 'rex' },
    { tab: { id: 1 }, url: byId.rex.openUrl }, resolve));
  await hello();
  assert.deepEqual(urls, []);
  stored.settings.pausedChecks = [];
  await hello();
  assert.equal(urls.length, 1);
});

test('暂停网站仍接收本人已打开页面上的稿件，不再主动请求', async t => {
  const site = 'example.invalid', url = 'https://' + site + '/author';
  const urls = requests(t, ['web:' + site]);
  stored['state:web'] = { pages: { [site]: { site, url, journal: 'Example' } } };
  t.mock.method(chrome.runtime, 'sendMessage', async msg => msg.name === 'webPage'
    ? { ok: true, data: { rows: [{ id: 'ONE', status: 'Submitted' }], folders: [], tables: 1 } } : undefined);
  const result = await new Promise(resolve => events.message({ type: 'tracker:webpage', html: 'offline' },
    { tab: { id: 1 }, url }, resolve));
  assert.equal(result.rows, 1);
  assert.equal(stored.items['web:example.invalid:ONE'].status, 'Submitted');
  await tracker.enqueue('web');
  assert.deepEqual(urls, []);
});

test('AME 共用账号只请求未暂停刊的在投和归档，两刊全暂停不写失败', async t => {
  const urls = requests(t, ['ame:tlcr']);
  stored['state:ame'] = { connected: true, sites: { tlcr: {}, jtd: {} } };
  t.mock.method(chrome.runtime, 'sendMessage', async msg => msg.name === 'amePage'
    ? { ok: true, data: { rows: [], first: 1, last: 0, total: 0 } } : undefined);
  await tracker.enqueue('ame', { scheduled: true });
  assert.deepEqual(urls.map(url => new URL(url).hostname), ['jtd.amegroups.org', 'jtd.amegroups.org']);
  assert.deepEqual(stored['state:ame'].sites.tlcr, {});
  assert.ok(stored['state:ame'].sites.jtd.okAt);
  stored.settings.pausedChecks.push('ame:jtd');
  const before = structuredClone(stored.platforms.ame);
  await tracker.enqueue('ame');
  assert.equal(urls.length, 2);
  assert.deepEqual(stored.platforms.ame, before);
});

test('EM 按期刊过滤，包括保存账号后的单刊查询，其他刊照常请求', async t => {
  const urls = requests(t, ['web:editorialmanager.com/one']);
  const pages = {};
  for (const code of ['one', 'two']) {
    const site = 'editorialmanager.com/' + code;
    pages[site] = { site, url: 'https://www.' + site + '/AuthorMainMenu.aspx', journal: code };
  }
  stored['state:web'] = { pages };
  t.mock.method(chrome.runtime, 'sendMessage', async msg => msg.name === 'webPage'
    ? { ok: true, data: { rows: [], folders: [], tables: 1 } } : undefined);
  await tracker.enqueue('web', { webSite: 'editorialmanager.com/one' });
  assert.deepEqual(urls, []);
  assert.ok(!stored.platforms?.web?.status);
  await tracker.enqueue('web');
  assert.deepEqual(urls, ['https://www.editorialmanager.com/two/AuthorMainMenu.aspx']);
  assert.equal(stored.platforms.web.status, 'ok');
  assert.deepEqual(stored['state:web'].pages['editorialmanager.com/one'], pages['editorialmanager.com/one']);
});

test('ScholarOne 全查和补查都在申请站点权限前排除暂停刊，其他服务器不受影响', async t => {
  requests(t, ['scholarone:mc03/first']);
  stored.settings.scholaroneSites = ['mc03/first', 'mc04/second'];
  const origins = [];
  t.mock.method(chrome.permissions, 'contains', async q => { origins.push(...q.origins); return false; });
  await tracker.enqueue('scholarone');
  assert.deepEqual(origins, ['https://mc04.manuscriptcentral.com/*']);
  origins.length = 0;
  stored.platforms.scholarone = { status: 'ok', deferred: [{ site: 'mc03/first', scope: 'check' }] };
  await tracker.enqueue('scholarone', { retryOnly: true });
  assert.deepEqual(origins, []);
  assert.equal(stored.platforms.scholarone.status, 'ok');
  stored.settings.pausedChecks.push('scholarone:mc04/second');
  const before = structuredClone(stored.platforms.scholarone);
  const logs = stored.logs.length;
  await tracker.enqueue('scholarone');
  assert.equal(stored.logs.length, logs);
  assert.deepEqual(stored.platforms.scholarone, before);
});

test('AIP 同一张卡按刊暂停，过期恢复也跳过', async t => {
  requests(t, ['aip:apl.peerx-press.org']);
  stored['state:aip'] = { connected: true, sites: { 'apl.peerx-press.org': {}, 'jap.peerx-press.org': {} } };
  const visits = [];
  t.mock.method(byId.aip, 'run', async ctx => { visits.push([...ctx.ejpSites]); return { items: [] }; });
  await tracker.enqueue('aip', { family: 'aip' });
  await tracker.enqueue('aip', { sites: ['apl.peerx-press.org'], recovery: true });
  assert.deepEqual(visits, [['jap.peerx-press.org']]);
});

test('暂停列表随加密备份往返，恢复合并本机选择并丢弃无效单位', async t => {
  mockLoginStorage(t);
  const pausedChecks = ['wiley', 'scholarone:mc03/first', 'web:editorialmanager.com/one', 'ame:tlcr', 'aip:apl.peerx-press.org'];
  stored.settings = { pausedChecks };
  const password = 'test-only';
  const backup = await openBackup((await send('exportBackup', { password })).text, password);
  assert.deepEqual(backup.settings.pausedChecks, pausedChecks);
  backup.settings.pausedChecks.push('ame', 'web', 'scholarone', 'wiley:foo', 'web:user@example.org?key=1', 'invalid', null);
  stored.settings = { pausedChecks: ['mdpi', 'wiley'] };
  await restoreBackup(backup, () => true);
  assert.deepEqual(stored.settings.pausedChecks, ['mdpi', ...pausedChecks]);
});

test('暂停审稿来源保留上次任务，不因这轮没有查询标成更新失败', async t => {
  requests(t, ['scholarone:tii']);
  stored.settings.scholaroneSites = ['tii'];
  stored.reviews = { tii: { at: 1, tasks: [{ id: 'REVIEW', invited: true }] } };
  const list = await readReviewList(await send('state'));
  assert.equal(list.stale, false);
  assert.deepEqual(list.tasks.map(task => task.id), ['REVIEW']);
});

test('诊断列出暂停单位，未勾选诊断时不附带，暂停不再提示旧错误', async t => {
  requests(t, ['wiley', 'scholarone:tii']);
  stored.platforms = { wiley: { status: 'error', message: 'old failure' } };
  const site = 'example.invalid/index.php/journal';
  stored['state:web'] = { pages: { [site]: { site, url: 'https://' + site + '/submissions', journal: 'Demo Journal' } } };
  stored.settings.pausedChecks.push('web:' + site);
  const state = await send('state');
  assert.deepEqual((await buildReport(state)).settings.pausedChecks, ['wiley', 'scholarone:tii', 'web:Demo Journal']);
  assert.ok(!JSON.stringify(await buildReport(state, [], { include: false })).includes('tii'));
  assert.deepEqual(problems(state), []);
});

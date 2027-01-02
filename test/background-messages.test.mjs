// 验证后台消息来源、备份恢复及面板和弹窗的读写。
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { buildReport, pageSummary } from '../lib/report.js';
import ame from '../adapters/ame.js';
import { byId } from '../lib/platforms.js';
import { connectionOrigins } from '../lib/hosts.js';
import { setCredential, updateVault } from '../lib/vault.js';
import { openBackup } from '../lib/backup.js';
import { groupByJournal, prepareItems } from '../lib/view.js';
import { events, alarms, stored, send, popup, mockLoginStorage } from './helpers/background.mjs';
const { restoreBackup } = await import('../lib/restore.js');

test('加密备份恢复改题、改刊和同刊简称，不迁移询问记录', async t => {
  mockLoginStorage(t);
  const key = 'rex:7', journal = 'Local Journal', password = 'test-only';
  stored.items = { [key]: { key, platform: 'rex', status: 'Submitted', manuscriptId: 'EX-7', venue: 'Original' } };
  const edited = await send('editItem', { key, title: 'Edited', venue: journal, journal, abbr: 'LJ' });
  assert.ok(edited.suggestion && stored.askedAbbrs.length);
  const backup = await openBackup((await send('exportBackup', { password })).text, password);
  assert.ok(!Object.hasOwn(backup, 'askedAbbrs'));
  for (const field of ['items', 'journalAbbrs', 'askedAbbrs']) delete stored[field];
  const result = await restoreBackup(backup, () => true);
  const state = await send('state');
  const [group] = groupByJournal(prepareItems(state.items), state.journalAbbrs);
  assert.deepEqual([result.items, group.items[0].title, group.name, group.abbr], [1, 'Edited', journal, 'LJ']);
  assert.ok(!stored.askedAbbrs);
});

test('恢复简称只接受规范刊名键和有效短文本，保留本机同刊设置', async t => {
  mockLoginStorage(t);
  stored.journalAbbrs = { local: 'Keep' };
  await restoreBackup({ journalAbbrs: {
    local: 'Replace', 中文期刊: ' 中刊 ', '': 'Empty', 'Bad Key': 'Bad', ['__proto__']: 'Bad', constructor: 'Bad',
    ['x'.repeat(1001)]: 'Long', blank: '   ', number: 123, obj: {}, long: 'x'.repeat(33), lines: 'a\nb',
  } }, () => true);
  assert.deepEqual(stored.journalAbbrs, { local: 'Keep', 中文期刊: '中刊' });
});

test('简称建议在本机排除其他稿件、停追记录与多账号信息，只返回可预览的两项', async t => {
  mockLoginStorage(t);
  await setCredential('ieee', 'firstLogin', 'offline-only');
  await setCredential('ieee', 'nextLogin', 'offline-only');
  await setCredential('ame', 'soloLogin', 'offline-only');
  const key = 'rex:53', journal = 'Example Journal';
  stored.items = {
    [key]: { key, platform: 'rex', venue: journal, status: 'Submitted', manuscriptId: 'DEMO-53' },
    'rex:54': { key: 'rex:54', platform: 'rex', status: 'Submitted', manuscriptId: 'DEMO-54',
      title: 'Second Private Study', edits: { title: 'Local Revision' }, people: [{ name: 'Demo Editor' }] },
    'rex:55': { key: 'rex:55', platform: 'rex', status: 'Submitted', manuscriptId: 'DEMO-55',
      title: 'Paused Study', edits: { title: 'Former Title' }, people: 'Other Editor', owners: [{ shortName: 'oldLogin' }] },
  };
  assert.ok((await send('trackItem', { key: 'rex:55' })).ok);
  stored.accountLinks = { link: { shortName: 'linkedLogin' } };
  const leaked = [];
  for (const value of ['DEMO-54', 'Second Private Study', 'Local Revision', 'Demo Editor', 'DEMO-55',
    'Paused Study', 'Former%20Title', 'Other Editor', 'FIRSTLOGIN', 'nextLogin', 'soloLogin', 'oldLogin', 'linkedLogin', 'New Title']) {
    for (const [venue, abbr] of [[journal, value], ['Test ' + value, 'Private']]) {
      const result = await send('editItem', { key, title: 'New Title', venue, journal: venue, abbr });
      assert.ok(result.ok);
      if (result.suggestion) leaked.push(result.suggestion);
    }
  }
  assert.deepEqual(leaked, []);
  assert.ok(!stored.askedAbbrs);
  const saved = await send('editItem', { key, venue: journal, journal, abbr: 'EJ' });
  assert.deepEqual(saved.suggestion, { journal, abbr: 'EJ' });
});

test('简称和刊名含链接、编码邮箱或控制字符时仅本地保存', async () => {
  const key = 'rex:53', journal = 'Example Journal';
  stored.items = { [key]: { key, platform: 'rex', venue: journal, status: 'Submitted' } };
  const leaked = [];
  for (const value of ['//example.org/paper', 'See example.org/a', 'demo.org:80', 'alias%40example.org',
    'alias%40intranet', 'A\tB', 'A\x00B', 'A\x7fB', 'A\x85B', 'A\u2028B']) {
    for (const [venue, abbr] of [[journal, value], [value, 'Local']]) {
      const result = await send('editItem', { key, venue, journal: venue, abbr });
      assert.ok(result.ok);
      if (venue === journal) assert.equal(stored.journalAbbrs.examplejournal, value);
      if (result.suggestion) leaked.push(result.suggestion);
    }
  }
  assert.deepEqual(leaked, []);
  assert.ok(!stored.askedAbbrs);
});

test('改题后停追前后，反馈页面和日志都隐去原题与改题', async () => {
  const key = 'elsevier:53', title = 'Peer Review of Synthetic Records', edited = 'Review of Private Cases';
  stored.items = { [key]: { key, platform: 'elsevier', title, status: 'Submitted', manuscriptId: 'EX-53' } };
  assert.ok((await send('editItem', { key, title: edited })).ok);
  const { document } = parseHTML(`<html><body><div>${title}</div><div>${edited}</div></body></html>`);
  const page = pageSummary(document, 'https://track.authorhub.elsevier.com/');
  assert.ok(page.outline.includes(title) && page.outline.includes(edited));
  stored.logs = [{ source: 'Tracker', msg: title + ' / ' + encodeURIComponent(edited) }];
  const snapshots = [];
  for (const paused of [false, true]) {
    if (paused) assert.ok((await send('trackItem', { key })).ok);
    const state = await send('state');
    const report = await buildReport(state, [page]);
    snapshots.push([report.pages[0].outline, report.logs[0].msg]);
    if (paused) assert.deepEqual(report.manuscripts, []);
  }
  const redacted = ['body\n  div "…"\n  div "…"', '… / …'];
  assert.deepEqual(snapshots, [redacted, redacted]);
});

test('扩展更新保留稿件和归属，备份恢复合并本机设置，面板只读账号摘要', async t => {
  mockLoginStorage(t);
  chrome.tabs.query = async () => [];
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

test('弹窗和页面识别更新同一网站，保留同源文件夹，移除站点后撤权', async t => {
  const site = 'journal.example.org', url = 'https://' + site + '/author';
  const row = { id: 'EX-7', status: 'Submitted' };
  const removed = [];
  chrome.permissions.remove = async options => removed.push(options);
  t.mock.method(console, 'log', () => {});
  t.mock.method(chrome.runtime, 'sendMessage', async () => ({ ok: true, data: { rows: [row] } }));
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

test('按稿号查询先检查权限，空库不启用，部分请求失败时保留其他稿，拦截时立即停下', async t => {
  mockLoginStorage(t);
  const request = t.mock.fn(assert.fail);
  let granted = false, id;
  chrome.permissions.contains = async ({ origins }) => {
    assert.deepEqual(origins, connectionOrigins(id));
    return granted;
  };
  const track = { aps: ['LX12345|Demo', 'LX12346|Example'], iop: ['JPCM-123456', 'JPCM-123457'] };
  for (id of ['ieice', 'cmsworkshops', 'ams', 'aps', 'iop']) {
    const adapter = byId[id];
    assert.equal(await adapter.enabled(), false, id);
    assert.deepEqual(adapter.credIds, []);
    await assert.rejects(adapter.run({ request }), { code: 'need-credential' });
    assert.equal(request.mock.callCount(), 0, id);
  }
  granted = true;
  await updateVault(() => ({ track, elsevier: ['first', 'second'] }));
  for (id of ['aps', 'iop', 'elsevier']) {
    const adapter = byId[id];
    assert.equal(await adapter.enabled(), true, id);
    let calls = 0;
    const ctx = { alive: () => true, log: () => {}, request: async () => {
      if (++calls === 1) throw new Error('offline');
      return { ok: true, status: 200, text: JSON.stringify({ stage: 2, sub_stage: 2, PubdNumber: 'MS-2', Status: 3 }) };
    }, extract: () => ({ found: true, events: [], status: 'Submitted' }) };
    const { items, warnings } = await adapter.run(ctx);
    assert.deepEqual(warnings, ['offline']);
    assert.deepEqual(items.map(it => it.key), [{ aps: 'aps:LX12346', iop: 'iop:JPCM-123457', elsevier: 'elsevier:MS-2' }[id]]);
    await assert.rejects(adapter.run({ ...ctx, request: async () => { throw Object.assign(new Error(), { code: 'blocked' }); } }), { code: 'blocked' });
  }
});

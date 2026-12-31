import test from 'node:test';
import assert from 'node:assert/strict';
import { response } from './helpers/fake.mjs';
import { stored } from './helpers/background.mjs';
import { runPlatform } from '../lib/checks.js';
import { pair } from '../lib/i18n.js';

const site = 'journal.example/webm';
const other = 'journal.example/other';
const accepted = 'acceptedgManuList';
const rejected = 'rejectionManuList';
const item = (id, journal = site) => stored.items[`web:${journal}:${id}`];

function setup(t, sites = [site]) {
  t.mock.method(console, 'log', () => {});
  stored['state:web'].pages = Object.fromEntries(sites.map(s => [s, {
    site: s, url: 'https://' + s + '/userInfo/common/userMain', journal: s === site ? '示例刊' : '另一刊',
  }]));
  stored.settings = { notify: true, lang: 'zh' };
  const notes = [];
  chrome.notifications.create = async (_, options) => notes.push(options.message);
  const lists = {};
  t.mock.method(globalThis, 'fetch', async url => {
    const [root, name] = url.split('?')[0].split('/userInfo/author/');
    const ids = lists[root.slice('https://'.length)]?.[name];
    if (ids === null) return response(url, 200, '<title>首页</title>');
    const rows = (ids || []).map(manuId => ({
      manuId, manuNumber: 'T-' + manuId, titleCnDisplay: '示例稿' + manuId, phaseName: '外审',
    }));
    return response(url, 200, JSON.stringify({ code: 200, rows, total: rows.length }), 'application/json');
  });
  return { lists, notes };
}

test('JournalX3 录用和退稿在读到、失败、恢复三轮中不回退、不重复通知，真正改判只通知一次', async t => {
  const { lists, notes } = setup(t, [site, other]);
  lists[site] = { [accepted]: [1], [rejected]: [2], handlingManuList: [1, 2] };
  lists[other] = { handlingManuList: [1] };
  await runPlatform('web');
  assert.deepEqual([item(1).status, item(2).status], ['已录用', '退稿']);
  const before = [1, 2].map(id => structuredClone(item(id).history));
  assert.deepEqual(notes, []);

  for (const failed of [true, false]) {
    lists[site][accepted] = failed ? null : [1];
    lists[site][rejected] = failed ? null : [2];
    lists[site].handlingManuList = [1, 2, 3];
    lists[other][accepted] = failed ? null : [];
    await runPlatform('web');
    assert.deepEqual([item(1).status, item(2).status], ['已录用', '退稿']);
    assert.deepEqual([item(1).history, item(2).history], before);
    assert.ok(!item(1).unseen && !item(2).unseen);
    assert.equal(item(1, other).status, '外审');
    assert.equal(item(3).status, '外审');
    const page = stored['state:web'].pages[site];
    assert.equal(stored.platforms.web.supplementalOnly, failed);
    if (failed) assert.match(page.message, /已录用.*退稿/);
    else assert.equal(page.message, null);
    assert.deepEqual(notes, []);
  }

  lists[site][accepted] = [];
  lists[site][rejected] = [1, 2];
  await runPlatform('web');
  assert.deepEqual(item(1).history.map(h => h.status), ['已录用', '退稿']);
  assert.equal(item(1).unseen, true);
  assert.deepEqual(notes, ['示例刊 T-1：已录用 → 退稿']);
});

test('JournalX3 两栏决定冲突保留旧稿，首次冲突不猜决定，其他稿照常读', async t => {
  const { lists, notes } = setup(t);
  lists[site] = { [rejected]: [1] };
  await runPlatform('web');
  const prior = structuredClone(item(1));
  lists[site] = { [accepted]: [1, 2, 3], [rejected]: [1, 2], handlingManuList: [1, 2, 4] };
  await runPlatform('web');
  assert.deepEqual(item(1), prior);
  assert.equal(item(2), undefined);
  assert.equal(item(3).status, '已录用');
  assert.equal(item(4).status, '外审');
  assert.deepEqual(notes, []);
  assert.equal(stored.platforms.web.supplementalOnly, true);
  assert.match(stored['state:web'].pages[site].message, /冲突/);
  const [zh, en] = pair(stored.platforms.web.message);
  assert.match(zh, /示例刊.*冲突/);
  assert.match(en, /示例刊.*conflict/i);
});

test('JournalX3 补查失败仍显示新到的待校样动作', async t => {
  const { lists, notes } = setup(t);
  lists[site] = { [accepted]: [1] };
  await runPlatform('web');
  lists[site] = { [accepted]: null, manuscriptModifyPublishList: [1], handlingManuList: [1] };
  await runPlatform('web');
  assert.equal(item(1).status, '需要校样');
  assert.deepEqual(notes, ['示例刊 T-1：已录用 → 需要校样']);
});

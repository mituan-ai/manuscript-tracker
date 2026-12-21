import test from 'node:test';
import assert from 'node:assert/strict';
import { toItems } from '../adapters/web.js';
import { siteOf } from '../lib/scan.js';
import { migrateEm } from '../lib/em.js';
import { applyResults, snapshot } from '../lib/store.js';

const site = 'editorialmanager.com/demo';
const alias = 'submit.editorialmanager.com/DEMO';
const page = { site, url: 'https://www.editorialmanager.com/Demo/AuthorMainMenu.aspx', journal: 'Demo' };
const submit = { site: alias, url: 'https://submit.editorialmanager.com/DEMO/submissions', journal: 'My Demo', family: 'elsevier' };
const row = (p, id, props) => ({
  ...toItems(p, [{ id, title: 'Example manuscript title', status: 'Under Review', submitted: '2026-05-01' }])[0],
  ...props,
});
const records = (...rows) => Object.fromEntries(rows.map((r) => [r.key, r]));

test('EM：三个入口按刊归一，其他子域名、同号不同刊和修改稿独立', () => {
  for (const url of [page.url, submit.url, 'https://editorialmanager.com/dEmO']) assert.equal(siteOf(url), site);
  for (const host of ['other.editorialmanager.com', 'submit.editorialmanager.com.example.org'])
    assert.notEqual(siteOf('https://' + host + '/demo'), site);
  const original = row(page, 'X-1');
  const duplicate = row({ ...submit, site: siteOf(submit.url) }, 'X-1');
  assert.deepEqual(snapshot([original, duplicate]).items, [original]);
  const other = row({ ...page, site: siteOf('https://editorialmanager.com/other') }, 'X-1');
  assert.equal(snapshot([original, other, row(page, 'X-1R1')]).items.length, 3);
});

test('EM：升级保留最早添加的站点、读过的状态、手动结束和双方历史，迁移独有稿件且可重复执行', () => {
  const web = { pages: { [site]: { ...page, addedAt: 20 }, [alias]: { ...submit, addedAt: 10 } } };
  const manualEnd = { stage: 'expired', at: 15, status: 'Under Review' };
  const early = row(submit, 'X-1', { manualEnd, history: [{ at: 1, initial: true, status: 'Submitted' }], unlinked: ['A'] });
  const later = row(page, 'X-1', { unseen: true, history: [{ at: 2, from: 'Submitted', status: 'Under Review' }], unlinked: ['B'] });
  const items = records(later, early, row(page, 'X-2'), row(submit, 'X-3', { unseen: true }));
  migrateEm(items, web);
  assert.deepEqual(web.pages, { [site]: { ...submit, site, addedAt: 10, count: 3 } });
  assert.deepEqual(Object.keys(items).sort(), ['X-1', 'X-2', 'X-3'].map((id) => 'web:' + site + ':' + id));
  const kept = items[later.key];
  assert.equal(kept.key, later.key);
  assert.equal(kept.site, site);
  assert.equal(kept.unseen, undefined);
  assert.equal(items[row(page, 'X-3').key].unseen, true);
  assert.deepEqual(kept.manualEnd, manualEnd);
  assert.deepEqual(kept.history, [...early.history, ...later.history]);
  assert.deepEqual(kept.unlinked, ['A', 'B']);
  const before = structuredClone({ items, web });
  migrateEm(items, web);
  assert.deepEqual({ items, web }, before);
});

test('EM：旧站先添加时保留其未读状态，无稿号只按同刊同题同投稿日唯一补号', () => {
  const numbered = row(page, 'X-1', { unseen: true });
  const partial = row(submit, '');
  const web = { pages: { [alias]: { ...submit, addedAt: 20 }, [site]: { ...page, addedAt: 10 } } };
  const items = records(partial, numbered);
  migrateEm(items, web);
  assert.equal(web.pages[site].url, page.url);
  assert.deepEqual(Object.keys(items), [numbered.key]);
  assert.equal(items[numbered.key].unseen, true);
  for (const rows of [[row(page, 'X-1R1'), numbered], [row(page, 'X-2', { submittedAt: 100 })], [row(page, 'X-3', { title: 'Another paper' })]]) {
    const separate = records(partial, ...rows);
    migrateEm(separate, {});
    assert.equal(Object.keys(separate).length, rows.length + 1);
  }
});

test('EM：恢复旧备份沿用首个入口的标记，补号时同步更新「不是同一篇」', () => {
  const partial = row(submit, '', { manualEnd: { stage: 'expired', status: 'Under Review', at: 5 } });
  const full = row(page, 'X-1', { unseen: true });
  const older = row(page, 'X-0', { title: 'Different title', unlinked: [partial.key] });
  const items = records(full, partial, older);
  const web = { pages: { [site]: { ...submit, site } } };
  migrateEm(items, web, new Map([[site, alias]]));
  assert.deepEqual(items[full.key].manualEnd, partial.manualEnd);
  assert.equal(items[full.key].unseen, undefined);
  assert.deepEqual(items[older.key].unlinked, ['X-1']);
  assert.equal(web.pages[site].count, 2);
});

test('EM：补号与反复切换入口不重复提醒，真正变化只通知一次', async () => {
  const now = Date.now();
  const full = row(page, 'X-1', { submittedAt: now });
  const partial = row(submit, '', { submittedAt: now });
  const mem = { items: {} };
  globalThis.chrome = { storage: { local: { get: async () => structuredClone(mem), set: async (v) => Object.assign(mem, v) } } };
  const refresh = (...rows) => applyResults(snapshot(rows), { firstRun: false });
  await applyResults([partial], { firstRun: true });
  const first = structuredClone(mem.items[row(page, '').key]);
  assert.deepEqual(await refresh(full), []);
  assert.deepEqual(await refresh(partial, full), []);
  assert.deepEqual(Object.keys(mem.items), [full.key]);
  assert.deepEqual(mem.items[full.key].history, first.history);
  const accepted = { ...partial, status: 'Accepted' };
  assert.deepEqual((await refresh(accepted)).map((c) => c.type), ['status']);
  assert.deepEqual(await refresh({ ...full, status: 'Accepted' }), []);
  assert.equal(mem.items[full.key].history.length, 2);
});

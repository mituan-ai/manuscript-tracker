import test from 'node:test';
import assert from 'node:assert/strict';
import webAdapter, { toItems } from '../adapters/web.js';
import { NATIVE_HOSTS, siteOf } from '../lib/scan.js';
import { resolveItems, sameSubmission, sameVersion, workId } from '../lib/normalize.js';
import { msRow, toMarkdown } from '../ui/common.js';
import { parseSubmissions } from '../adapters/emsubmit.js';
import { buildReport } from '../lib/report.js';
import { emSite, migrateEm } from '../lib/em.js';
import { applyResults, setItemEdits, setManualEnd, snapshot } from '../lib/store.js';

const site = 'editorialmanager.com/demo';
const alias = 'www.editorialmanager.com/DEMO';
const page = { site, url: 'https://www.editorialmanager.com/Demo/AuthorMainMenu.aspx', journal: 'Demo' };
const legacy = { site: alias, url: 'https://www.editorialmanager.com/DEMO/list', journal: 'My Demo', family: 'elsevier' };
const row = (p, id, props) => ({
  ...toItems(p, [{ id, title: 'Example manuscript title', status: 'Under Review', submitted: '2026-05-01' }])[0],
  ...props,
});
const records = (...rows) => Object.fromEntries(rows.map((r) => [r.key, r]));

test('EM：旧版 www 和裸域按刊归一，其他子域名、同号不同刊和修改稿独立', () => {
  for (const url of [page.url, legacy.url, 'https://editorialmanager.com/dEmO']) assert.equal(siteOf(url), site);
  for (const host of ['other.editorialmanager.com', 'submit.editorialmanager.com.example.org'])
    assert.notEqual(siteOf('https://' + host + '/demo'), site);
  const original = row(page, 'X-1');
  const duplicate = row({ ...legacy, site: siteOf(legacy.url) }, 'X-1');
  assert.deepEqual(snapshot([original, duplicate]).items, [original]);
  const other = row({ ...page, site: siteOf('https://editorialmanager.com/other') }, 'X-1');
  assert.equal(snapshot([original, other, row(page, 'X-1R1')]).items.length, 3);
});

test('EM：升级保留最早添加的站点、读过的状态、手动结束和双方历史，迁移独有稿件且可重复执行', () => {
  const web = { pages: { [site]: { ...page, addedAt: 20 }, [alias]: { ...legacy, addedAt: 10 } } };
  const manualEnd = { stage: 'expired', at: 15, status: 'Under Review' };
  const early = row(legacy, 'X-1', { manualEnd, history: [{ at: 1, initial: true, status: 'Submitted' }], unlinked: ['A'] });
  const later = row(page, 'X-1', { unseen: true, history: [{ at: 2, from: 'Submitted', status: 'Under Review' }], unlinked: ['B'] });
  const items = records(later, early, row(page, 'X-2'), row(legacy, 'X-3', { unseen: true }));
  migrateEm(items, web);
  assert.deepEqual(web.pages, { [site]: { ...legacy, site, addedAt: 10, count: 3 } });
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
  const partial = row(legacy, '');
  const web = { pages: { [alias]: { ...legacy, addedAt: 20 }, [site]: { ...page, addedAt: 10 } } };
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
  const partial = row(legacy, '', { manualEnd: { stage: 'expired', status: 'Under Review', at: 5 } });
  const full = row(page, 'X-1', { unseen: true });
  const older = row(page, 'X-0', { title: 'Different title', unlinked: [partial.key] });
  const items = records(full, partial, older);
  const web = { pages: { [site]: { ...legacy, site } } };
  migrateEm(items, web, new Map([[site, alias]]));
  assert.deepEqual(items[full.key].manualEnd, partial.manualEnd);
  assert.equal(items[full.key].unseen, undefined);
  assert.deepEqual(items[older.key].unlinked, ['X-1']);
  assert.equal(web.pages[site].count, 2);
});

test('EM：补号与反复切换入口不重复提醒，真正变化只通知一次', async () => {
  const now = Date.now();
  const full = row(page, 'X-1', { submittedAt: now });
  const partial = row(legacy, '', { submittedAt: now });
  const mem = { items: {} };
  globalThis.chrome = { storage: { local: { get: async () => structuredClone(mem), set: async (v) => Object.assign(mem, v) } } };
  const refresh = (...rows) => applyResults(snapshot(rows), { firstRun: false });
  await applyResults([partial], { firstRun: true });
  const first = structuredClone(mem.items[row(page, '').key]);
  assert.ok((await setItemEdits({ key: first.key, title: 'Local title', venue: 'Local journal' })).ok);
  assert.deepEqual(await refresh(full), []);
  assert.deepEqual(await refresh(partial, full), []);
  assert.deepEqual(Object.keys(mem.items), [full.key]);
  assert.deepEqual(mem.items[full.key].history, first.history);
  assert.deepEqual(mem.items[full.key].edits, { title: 'Local title', venue: 'Local journal' });
  const accepted = { ...partial, status: 'Accepted' };
  assert.deepEqual((await refresh(accepted)).map((c) => c.type), ['status']);
  assert.deepEqual(await refresh({ ...full, status: 'Accepted' }), []);
  assert.equal(mem.items[full.key].history.length, 2);
});

const submit = { site: 'submit.editorialmanager.com/demo', url: 'https://submit.editorialmanager.com/DEMO/submissions', journal: 'Demo Journal' };
const api = (props = {}) => ({
  key: 'emsubmit:uuid', platform: 'emsubmit', url: submit.url, venue: 'Demo Journal', manuscriptId: 'uuid',
  title: 'Example manuscript title', status: 'Under Review', submittedAt: new Date(2026, 4, 1, 12).getTime(), ...props,
});

const uuid = 'abcdef00-1111-2222-3333-444444444444';
const current = api({ key: 'emsubmit:' + uuid, manuscriptId: uuid, submittedAt: new Date(2026, 4, 1, 22).getTime() });
const track = { platform: 'elsevier', key: 'elsevier:DEMO-D-26-001', manuscriptId: 'DEMO-D-26-001',
  title: current.title, venue: current.venue, submittedAt: new Date(2026, 4, 2, 2).getTime(),
  status: 'Under Review', extra: { reviewSummary: { ReviewsCompleted: 3 } } };

test('Track 与无稿号新版 EM 跨日合并，保留新版和审稿人数', () => {
  const web = row(page, track.manuscriptId);
  for (const date of [0, 1, 2]) {
    const link = { ...track, submittedAt: new Date(2026, 4, date, 2).getTime() };
    const shown = resolveItems(records(link, current, web));
    assert.deepEqual(shown.map((it) => it.platform), ['emsubmit']);
    assert.deepEqual(shown[0].extra.reviewSummary, track.extra.reviewSummary);
    assert.ok(sameSubmission(current, link) && sameVersion(link, current));
  }
  assert.equal(resolveItems(records({ ...web, submittedAt: track.submittedAt }, current)).length, 1);
  assert.equal(resolveItems(records({ ...track, venue: 'DEMO' }, current)).length, 1);
});

const classic = row(page, 'DEMO-D-26-00042', { venue: current.venue, status: 'With Editor' });
for (const offset of [-1, 0, 1]) {
  test(`经典 EM 与新版相差 ${offset} 天，只显示新版审稿状态，不判重投`, () => {
    const web = { ...classic, submittedAt: new Date(2026, 4, 1 + offset).getTime() };
    const shown = resolveItems(records(web, current));
    assert.deepEqual(shown.map((it) => [it.key, it.stage, it.supersededBy]), [[current.key, 'reviewing', undefined]]);
    assert.ok(sameVersion(web, current));
  });
}

test('经典 EM 状态日期更晚时只更新同稿的新版展示副本，手动结束跟随经典状态', async () => {
  const [submitted] = parseSubmissions([{ id: '00000000-0000-4000-8000-000000000001', journal: 'DEMO', journalTitle: 'Demo Journal',
    status: 'SUBMITTED', emStatus: 'Submitted to Journal', metadata: { title: 'Example paper on demo signals' },
    submittedTime: '2026-04-02T01:27:16Z', emUpdatedTime: '2026-04-02T01:34:09Z' }], assert.fail);
  const web = { journal: submitted.venue, submitted: '2026-04-01', updated: '2026-04-03', status: 'With Editor' };
  const [editor, other] = toItems(page, [
    { ...web, id: 'DEMO-D-26-00012', title: submitted.title },
    { ...web, id: 'DEMO-D-26-00013', title: 'Another paper on demo systems' },
  ]);
  const shown = resolveItems(records(submitted, editor, other));
  assert.deepEqual(shown.map((it) => [it.key, it.manuscriptId]), [[submitted.key, editor.manuscriptId], [other.key, other.manuscriptId]]);
  assert.equal(shown[0].status, 'With Editor');
  assert.equal(shown[0].stage, 'editor');
  assert.equal(shown[0].updatedAt, editor.updatedAt);
  assert.equal(submitted.status, 'Submitted to Journal');

  const unchanged = (a, b, stage = 'submitted') => assert.deepEqual(
    resolveItems(records(a, b)).map((it) => [it.status, it.stage, it.updatedAt]), [[a.status, stage, a.updatedAt]]);
  for (const hour of [-1, 23]) unchanged(submitted, { ...editor, updatedAt: new Date(submitted.updatedAt).setHours(hour) });
  unchanged(submitted, { ...editor, status: submitted.status });
  unchanged({ ...submitted, updatedAt: null }, editor);
  unchanged(submitted, { ...track, title: submitted.title, submittedAt: submitted.submittedAt, updatedAt: editor.updatedAt });
  unchanged({ ...submitted, manualEnd: { status: submitted.status, stage: 'expired' } }, editor, 'expired');

  const mem = { items: records({ ...submitted, unseen: true }, editor, other) };
  globalThis.chrome = { storage: { local: { get: async () => structuredClone(mem), set: async v => Object.assign(mem, v) } } };
  const end = { key: submitted.key, status: shown[0].status, stage: 'expired' };
  const read = () => resolveItems(mem.items)[0];
  assert.ok(await setManualEnd(end));
  assert.equal(read().stage, 'expired');
  assert.ok(!read().unseen && !mem.items[submitted.key].manualEnd && !mem.items[other.key].manualEnd);
  assert.ok(await setManualEnd({ ...end, at: read().manualEnd.at, stage: null }));
  assert.equal(read().stage, 'editor');
  assert.ok(await setManualEnd(end));
  await applyResults([{ ...editor, status: 'Under Review' }], { firstRun: false });
  assert.equal(read().stage, 'reviewing');
  assert.equal(await setManualEnd(end), false);
  await applyResults([editor], { firstRun: false });
  assert.equal(read().stage, 'editor');
});

test('Track 隐藏后仍能在合并稿件时间线看见站点更新，不改新版 EM 的存储记录', () => {
  const event = { at: 5, from: track.status, status: track.status, review: '4/3/3', reviewFrom: '4/3/3' };
  const items = records(current, { ...track, history: [event], lastChangedAt: 5 });
  const [shown] = resolveItems(items);
  assert.equal(shown.key, current.key);
  assert.deepEqual(shown.history, [event]);
  assert.equal(shown.lastChangedAt, 5);
  assert.equal(items[current.key].history, undefined);
});

test('经典 EM 跨日仍要求同刊同题、相差至多一天、双向唯一', () => {
  const earlier = { ...classic, submittedAt: new Date(2026, 3, 30).getTime() };
  for (const extra of [row(page, 'DEMO-D-26-00043'), api()]) {
    assert.equal(resolveItems(records(earlier, current, extra)).length, 3);
  }
  for (const change of [{ site: 'editorialmanager.com/other' }, { title: earlier.title + ' II' },
    { submittedAt: new Date(2026, 3, 29).getTime() }])
    assert.equal(resolveItems(records({ ...earlier, ...change }, current)).length, 2);
});

for (const source of [classic, { ...track, manuscriptId: 'DEMO-D-26-00042R1' }]) {
  test(`新版 EM 面板显示 ${source.platform} 正式稿号，保留原键和「不是同一篇」`, () => {
    const items = records(source, current);
    const [shown] = resolveItems(items);
    assert.ok(msRow(shown).includes(`class="id">${source.manuscriptId}</span>`));
    assert.equal(shown.key, current.key);
    assert.equal(items[current.key].manuscriptId, uuid);
    assert.equal(workId(shown), workId(current));
    for (const excluded of [workId(current), workId(source)]) {
      const old = row(page, 'DEMO-D-25-00001', { venue: current.venue, submittedAt: new Date(2025, 0, 1).getTime(), unlinked: [excluded] });
      assert.equal(resolveItems(records(old, source, current)).find((it) => it.key === old.key).supersededBy, undefined);
    }
  });
}

test('旧版存下的内部编号不会作为稿号或标题显示、导出或报告', async () => {
  for (const other of [[], [row(page, '12345')], [row(page, 'DEMO-X-26-00042')], [{ ...track, manuscriptId: 'temporary' }]]) {
    const [shown] = resolveItems(records(current, ...other));
    assert.equal(shown.manuscriptId, '');
    assert.ok(!msRow(shown).includes('>' + uuid + '<'));
  }
  const items = records({ ...current, title: '' });
  assert.doesNotMatch(msRow(resolveItems(items)[0]), /class="t idt"/);
  assert.ok(!toMarkdown(items).includes(uuid));
  globalThis.chrome = { runtime: { getManifest: () => ({ version: '1' }) }, storage: { local: { get: async () => ({}) } } };
  const report = await buildReport({ items, settings: {}, adapters: [] });
  assert.equal(report.manuscripts[0].idShape, null);
  assert.ok(!JSON.stringify(report).includes(uuid));
});

test('新版 EM 刷新清除旧 UUID 稿号，仍能配对、补号和沿用旧排除关系', async () => {
  const row = { id: uuid, journal: 'DEMO', journalTitle: current.venue, metadata: { title: current.title },
    status: current.status, submittedTime: new Date(current.submittedAt).toISOString(), updatedTime: '2026-05-05' };
  const [missing, numbered] = parseSubmissions([{ ...row, emManuscriptNumber: uuid }, { ...row, emManuscriptNumber: classic.manuscriptId }], assert.fail);
  const old = api({ key: 'emsubmit:previous', manuscriptId: 'DEMO-D-25-00001', submittedAt: new Date(2025, 0, 1).getTime(), unlinked: [uuid.toUpperCase()] });
  const mem = { items: records(old, { ...current, history: [{ at: 1, status: current.status, initial: true }] }) };
  globalThis.chrome = { storage: { local: { get: async () => structuredClone(mem), set: async (v) => Object.assign(mem, v) } } };
  for (const it of [missing, numbered]) {
    assert.equal(it.key, current.key);
    assert.deepEqual(await applyResults([it], { firstRun: false }), []);
    assert.equal(mem.items[current.key].manuscriptId, it === missing ? '' : classic.manuscriptId);
    assert.equal(mem.items[current.key].history.length, 1);
    assert.equal(resolveItems(mem.items).find((i) => i.key === old.key).supersededBy, undefined);
    const shown = resolveItems(records(mem.items[current.key], classic, { ...track, manuscriptId: classic.manuscriptId }));
    assert.equal(shown.length, 1);
    assert.equal(shown[0].manuscriptId, classic.manuscriptId);
    assert.deepEqual(shown[0].extra.reviewSummary, track.extra.reviewSummary);
  }
});

test('跨日首次补入新版不重复通知，同状态同步已读、手动结束和排除关系', async () => {
  const now = new Date();
  const prev = { ...classic, status: current.status, unlinked: ['OLD'], submittedAt: new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime() };
  const next = { ...current, submittedAt: now.getTime() };
  const mem = { items: records(prev) };
  globalThis.chrome = { storage: { local: { get: async () => structuredClone(mem), set: async (v) => Object.assign(mem, v) } } };
  assert.deepEqual((await applyResults([next], { firstRun: false })).map((c) => c.type), []);
  assert.ok(!mem.items[next.key].unseen);
  assert.deepEqual(mem.items[next.key].unlinked, prev.unlinked);
  assert.ok(await setManualEnd({ key: next.key, status: next.status, stage: 'expired' }));
  assert.deepEqual(mem.items[prev.key].manualEnd, mem.items[next.key].manualEnd);
  const accepted = { ...next, status: 'Accepted' };
  assert.deepEqual((await applyResults([accepted], { firstRun: false })).map((c) => c.type), ['status']);
  assert.deepEqual(await applyResults([accepted], { firstRun: false }), []);
  assert.equal(resolveItems(mem.items)[0].stage, 'accepted');
});

test('Track 与新版 EM 双向唯一才合并，不跨刊、跨两日或覆盖不同正式稿号', () => {
  const second = api({ key: 'emsubmit:other', manuscriptId: 'other' });
  const another = { ...track, key: 'elsevier:DEMO-D-26-002', manuscriptId: 'DEMO-D-26-002' };
  for (const extra of [second, another]) {
    const shown = resolveItems(records(current, track, extra));
    assert.equal(shown.length, 3);
    assert.equal(shown.find((it) => it.key === current.key).extra, undefined);
  }
  for (const change of [{ venue: 'Other Journal' }, { venue: '' }, { title: 'Another title' }, { title: '' },
    { submittedAt: null }, { submittedAt: new Date(2026, 4, 3).getTime() }])
    assert.equal(resolveItems(records({ ...track, ...change }, current)).length, 2);
  assert.equal(resolveItems(records(track, { ...current, manuscriptId: another.manuscriptId })).length, 2);
});

for (const [first, next] of [[track, current], [current, track]]) {
  test('首次从 ' + next.platform + ' 读到同稿，不重复提醒，保留未读和排除关系', async () => {
    const now = Date.now();
    const old = { ...first, submittedAt: now, unseen: true, unlinked: ['DEMO-D-26-999'] };
    const incoming = { ...next, submittedAt: now - 4 * 3600000 };
    const mem = { items: records(old) };
    globalThis.chrome = { storage: { local: { get: async () => structuredClone(mem), set: async (v) => Object.assign(mem, v) } } };
    const changes = await applyResults([incoming], { firstRun: false });
    assert.deepEqual(changes.map((c) => c.type), []);
    assert.ok(mem.items[current.key].unseen);
    assert.ok(!mem.items[track.key].unseen);
    assert.deepEqual(mem.items[incoming.key].unlinked, old.unlinked);
    assert.ok(await setManualEnd({ key: current.key, status: current.status, stage: 'expired' }));
    assert.ok(mem.items[track.key].manualEnd);
  });
}

test('Track 有两个新版候选时仍提醒，手动结束只影响所选记录', async () => {
  const submittedAt = Date.now();
  const mem = { items: records({ ...current, submittedAt }, api({ submittedAt })) };
  globalThis.chrome = { storage: { local: { get: async () => structuredClone(mem), set: async (v) => Object.assign(mem, v) } } };
  const changes = await applyResults([{ ...track, submittedAt }], { firstRun: false });
  assert.deepEqual(changes.map((c) => c.type), ['new']);
  assert.ok(await setManualEnd({ key: track.key, status: track.status, stage: 'expired' }));
  assert.ok(!mem.items[current.key].manualEnd);
});

test('新版 EM 域名不再由 web 扫描，移除旧站配置时保留无对应稿件', async () => {
  assert.ok(NATIVE_HOSTS.test('submit.editorialmanager.com'));
  assert.equal(emSite(submit.site), null);
  assert.notEqual(siteOf(submit.url), site);
  const web = { pages: { [submit.site]: submit } };
  const ctx = { getState: async () => web, request: assert.fail, updateState: async () => {} };
  assert.equal(await webAdapter.enabled(ctx), false);
  assert.deepEqual((await webAdapter.run(ctx)).items, []);
  const original = row(submit, '', { unseen: true });
  const items = records(original);
  assert.ok(migrateEm(items, web));
  assert.deepEqual(web.pages, {});
  assert.deepEqual(items, records(original));
  assert.equal(resolveItems(items).length, 1);
  assert.equal(migrateEm(items, web), false);
});

test('迁移到同刊旧版稿号，保留已读、历史、手动结束及排除关系，未匹配稿件仍可查阅', () => {
  const web = { pages: { [submit.site]: submit, [site]: { ...page, more: [submit.url] } } };
  const old = row(submit, '', { history: [{ at: 1, initial: true, status: 'Submitted' }],
    manualEnd: { stage: 'expired', at: 3, status: 'Under Review' }, unlinked: ['B'] });
  const legacy = row(page, 'X-1', { unseen: true, history: [{ at: 2, status: 'Under Review', from: 'Submitted' }] });
  const other = row(submit, 'Y-2', { title: 'Unmatched', unlinked: [old.key], unseen: true });
  const items = records(old, legacy, other);
  migrateEm(items, web);
  assert.deepEqual(web.pages, { [site]: { ...page, more: [], count: 1 } });
  assert.equal(items[old.key], undefined);
  assert.deepEqual(items[legacy.key].manualEnd, old.manualEnd);
  assert.deepEqual(items[legacy.key].history.map((h) => h.at), [1, 2]);
  assert.ok(!items[legacy.key].unseen);
  assert.deepEqual(items[legacy.key].unlinked, ['B']);
  assert.deepEqual(items[other.key].unlinked, ['X-1']);
  assert.equal(items[other.key].unseen, true);
  const before = structuredClone({ items, web });
  migrateEm(items, web);
  assert.deepEqual({ items, web }, before);
});

test('新版列表跨刊迁移按行内刊名，稿号冲突、同日同题多解和不同日期均保留', () => {
  const old = row(submit, '', { venue: 'Other Journal', manualEnd: { status: 'Under Review', stage: 'expired', at: 4 } });
  const current = api({ venue: 'Other Journal', url: submit.url.replace('DEMO', 'OTHER') });
  const items = records(current, old, row(page, 'DEMO-1', { venue: 'Demo Journal' }));
  migrateEm(items, {});
  assert.equal(items[old.key], undefined);
  assert.deepEqual(items[current.key].manualEnd, old.manualEnd);
  const numbered = row(submit, 'X-2');
  for (const rows of [
    [numbered, api({ manuscriptId: 'X-1' })],
    [old, current, { ...current, key: 'emsubmit:second', manuscriptId: 'X-1' }],
    [old, { ...current, submittedAt: current.submittedAt + 86400000 }],
    [old, api()],
  ]) {
    const separate = records(...rows);
    migrateEm(separate, {});
    assert.equal(Object.keys(separate).length, rows.length);
  }
});

test('新版和旧版都在查时按完整稿号优先，无号要求同刊同题双向唯一，原记录各自保留', () => {
  const full = row(page, 'X-1');
  const both = records(full, api());
  assert.deepEqual(resolveItems(both).map((it) => it.platform), ['emsubmit']);
  assert.equal(Object.keys(both).length, 2);
  assert.equal(resolveItems(records(full, api({ title: 'Corrected title', manuscriptId: 'X-1' }))).length, 1);
  assert.equal(resolveItems(records(row(page, ''), api({ manuscriptId: 'X-1' }))).length, 1);
  assert.equal(resolveItems(records(full, api({ manuscriptId: 'X-1R1' }))).length, 2);
  assert.equal(resolveItems(records(full, api({ url: submit.url.replace('DEMO', 'OTHER') }))).length, 2);
  assert.equal(resolveItems(records(full, api({ title: '' }))).length, 2);
  assert.equal(resolveItems(records(full, api({ submittedAt: null }))).length, 2);
  assert.equal(resolveItems(records(full, row(page, 'X-2'), api())).length, 3);
  assert.equal(resolveItems(records(full, api(), api({ key: 'emsubmit:other', manuscriptId: 'other' }))).length, 3);
});

test('首次连接新版时再匹配孤立记录，补录不重复通知，状态变化只提醒一次', async () => {
  const now = Date.now();
  const old = row(submit, '', { submittedAt: now, history: [{ at: 1, status: 'Under Review', initial: true }],
    manualEnd: { stage: 'expired', at: 2, status: 'Under Review' } });
  const mem = { items: records(old) };
  migrateEm(mem.items, { pages: { [submit.site]: submit } });
  globalThis.chrome = { storage: { local: { get: async () => structuredClone(mem), set: async (v) => Object.assign(mem, v) } } };
  const paper = api({ submittedAt: now });
  assert.deepEqual(await applyResults([paper], { firstRun: false }), []);
  assert.deepEqual(Object.keys(mem.items), [paper.key]);
  assert.deepEqual(mem.items[paper.key].manualEnd, old.manualEnd);
  assert.deepEqual(mem.items[paper.key].history, old.history);
  const result = { ...paper, status: 'Accepted' };
  assert.deepEqual((await applyResults([result], { firstRun: false })).map((c) => c.type), ['status']);
  assert.equal(mem.items[paper.key].manualEnd.invalidated, true);
  assert.deepEqual(await applyResults([result], { firstRun: false }), []);
  assert.deepEqual(await applyResults([row(page, 'X-1', { submittedAt: now })], { firstRun: false }), []);
  assert.equal(resolveItems(mem.items).length, 1);
});

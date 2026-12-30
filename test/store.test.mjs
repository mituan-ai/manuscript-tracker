// 用内存版 chrome.storage 测试结果合并：首次入库不提醒、状态变化提醒、旧稿件补录不提醒。
import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareItems, isActive, showInPopup, needsYou, canNotify, FILTERS } from '../lib/view.js';
import { newItems, restoreItems } from '../lib/backup.js';
import { fmtDate, toMarkdown } from '../ui/common.js';
import { getLang, setLang } from '../lib/i18n.js';

const mem = {};
globalThis.chrome = {
  storage: {
    local: {
      async get(k) {
        const keys = typeof k === 'string' ? [k] : k;
        return Object.fromEntries(keys.filter((x) => x in mem).map((x) => [x, structuredClone(mem[x])]));
      },
      async set(o) {
        Object.assign(mem, structuredClone(o));
      },
    },
  },
};
const { applyResults, migrateInterval, INTERVALS, setManualEnd, setItemEdits } = await import('../lib/store.js');

const DAY = 86400000;
const item = (id, status, extra = {}) => ({ key: `scholarone:tii:${id}`, platform: 'scholarone', manuscriptId: id, status, ...extra });

test('稿件编辑只改显示，刷新保留本地值，清空恢复最新自动值', async () => {
  const row = item('MM-2026-11', 'Submitted', { title: 'Original', venue: 'Journal' });
  const { key } = row;
  await applyResults([row], { firstRun: true });
  const shown = () => prepareItems(mem.items).find((i) => i.key === key);
  assert.ok((await setItemEdits({ key, title: ' Revised ', venue: 'Other Journal', status: 'Accepted', manuscriptId: 'X' })).ok);
  assert.equal(shown().title, 'Revised');
  assert.equal(shown().venue, 'Other Journal');
  assert.equal(shown().status, row.status);
  assert.equal(shown().manuscriptId, row.manuscriptId);
  assert.equal(mem.items[key].title, row.title);
  const saved = { ...mem.items[key], edits: { ...mem.items[key].edits, status: 'Rejected', manuscriptId: 'X' } };
  assert.deepEqual(newItems({}, { [key]: saved }, new Set(['scholarone']))[key].edits, { title: 'Revised', venue: 'Other Journal' });
  await applyResults([{ ...row, title: 'Updated', venue: 'Updated Journal', status: 'Under Review', edits: { title: 'Injected' } }], { firstRun: false });
  assert.equal(shown().status, 'Under Review');
  assert.equal(shown().title, 'Revised');
  assert.match(toMarkdown(mem.items), /Other Journal/);
  await setItemEdits({ key, title: '', venue: '  ' });
  assert.equal(shown().title, 'Updated');
  assert.equal(shown().venue, 'Updated Journal');
  assert.ok(!mem.items[key].edits);
  delete mem.items[key];
});

test('稿件编辑跟随同版去重来源，换键且无法确认同篇时不迁移', async () => {
  const paper = item('MM-2026-12', 'Submitted', { title: 'Original', venue: 'Journal' });
  const rex = { ...paper, platform: 'rex', key: 'rex:12' };
  const other = { ...rex, venue: 'Another journal', key: 'rex:13' };
  await applyResults([rex], { firstRun: true });
  await setItemEdits({ key: rex.key, title: 'Local', venue: 'New name' });
  await applyResults([paper, other], { firstRun: false });
  const shown = prepareItems(mem.items);
  assert.ok(!shown.some((i) => i.key === rex.key));
  assert.equal(shown.find((i) => i.key === paper.key).title, 'Local');
  assert.equal(shown.find((i) => i.key === other.key).title, 'Original');
  assert.equal(mem.items[paper.key].edits.venue, 'New name');
  await setItemEdits({ key: paper.key, title: 'Again' });
  assert.equal(mem.items[rex.key].edits.title, 'Again');
  await setItemEdits({ key: paper.key, title: '', venue: '' });
  assert.ok(!mem.items[rex.key].edits);
  for (const i of [paper, rex, other]) delete mem.items[i.key];
});

test('稿件编辑的简称按新刊名共用，优先于内置简称，清空后再填不重复问', async () => {
  const { groupByJournal } = await import('../lib/view.js');
  const journal = 'IEEE Test Journal';
  const row = item('MM-2026-13', 'Submitted', { venue: 'Wrong' });
  const peer = item('MM-2026-14', 'Under Review', { venue: journal });
  await applyResults([row, peer], { firstRun: true });
  const save = (key, abbr, venue) => setItemEdits({ key, venue, abbr, journal });
  const group = (it) => groupByJournal(prepareItems({ [it.key]: mem.items[it.key] }), mem.journalAbbrs)[0];
  assert.equal(group(peer).abbr, 'TMM');
  assert.deepEqual((await save(row.key, 'MyJ', journal)).suggestion, { journal, abbr: 'MyJ' });
  assert.equal(group(peer).abbr, 'MyJ');
  assert.equal(group(row).abbr, 'MyJ');
  assert.ok(!(await save(peer.key, '')).suggestion);
  assert.equal(group(row).abbr, 'TMM');
  assert.ok(!(await save(peer.key, 'MyJ')).suggestion);
  assert.deepEqual((await save(row.key, 'Next')).suggestion, { journal, abbr: 'Next' });
  assert.equal((await setItemEdits({ key: peer.key, journal: 'Stale Journal', abbr: 'Oops' })).ok, false);
  assert.equal(group(peer).abbr, 'Next');
  for (const name of ['https://example.org/secret', 'example.org', 'a@example.org', row.manuscriptId, row.status]) {
    const result = await setItemEdits({ key: row.key, venue: name, journal: name, abbr: 'Local' });
    assert.ok(result.ok && !result.suggestion);
    assert.equal(group(row).abbr, 'Local');
  }
  for (const i of [row, peer]) delete mem.items[i.key];
});

test('站点大小写不同的旧稿只显示一条，升级保留已读、手动结束和归属，不重报新稿', async () => {
  const status = 'Under Review', submittedAt = Date.now();
  const row = (site) => item('S-42', status, { key: 'scholarone:' + site + ':S-42', site, submittedAt,
    venue: (site === 'sample-j' ? '' : 'IEEE ') + 'Example Journal' });
  const a = row('sample-j'), b = row('SAMPLE-J');
  const manualEnd = { stage: 'accepted', status, at: 4 };
  mem.items = {
    [a.key]: { ...a, firstSeenAt: 1, lastSeenAt: 3, owners: [{ accountId: 'a' }], manualEnd },
    [b.key]: { ...b, firstSeenAt: 2, lastSeenAt: 5, owners: [{ accountId: 'b' }], unseen: true, unlinked: ['S-41'] },
    'rex:42': { ...b, platform: 'rex', key: 'rex:42' },
  };
  assert.deepEqual(prepareItems(mem.items).map((i) => i.key), [a.key]);
  const { migrateS1 } = await import('../adapters/scholarone.js');
  const paused = { [b.key]: b, 'rex:42': { platform: 'rex', status, removedWith: b.key } };
  const restored = restoreItems({}, { removedItems: paused, items: { [a.key]: a } }, new Set(['rex', 'scholarone']), {});
  assert.deepEqual(restored.add, {});
  assert.equal(restored.removedItems['rex:42'].removedWith, a.key);
  migrateS1({}, paused, {}, {}, {});
  assert.ok(paused[a.key]);
  assert.equal(paused['rex:42'].removedWith, a.key);
  migrateS1(mem.items, {}, {}, {}, {});
  assert.deepEqual(await applyResults([a], { firstRun: false }), []);
  assert.deepEqual(Object.keys(mem.items).sort(), ['rex:42', a.key]);
  const merged = mem.items[a.key];
  assert.equal(merged.firstSeenAt, 1);
  assert.ok(!merged.unseen);
  assert.deepEqual(merged.manualEnd, manualEnd);
  assert.deepEqual(merged.unlinked, ['S-41']);
  assert.deepEqual(merged.owners.map((o) => o.accountId).sort(), ['a', 'b']);
  mem.items = { [b.key]: b };
  migrateS1(mem.items, {}, {}, {}, {});
  assert.deepEqual(await applyResults([a], { firstRun: false }), []);
  assert.deepEqual(Object.keys(mem.items), [a.key]);
  assert.equal(prepareItems({ [a.key]: a, other: row('different'), server: { ...row('mc03/sample-j'), venue: 'Other Journal' } }).length, 3);
  mem.items = {};
});

test('首次查询只入库，不提醒', async () => {
  const ch = await applyResults([item('A', 'Under Review'), item('B', 'Reject', { decidedAt: Date.now() - 100 * DAY })], { firstRun: true });
  assert.equal(ch.length, 0);
  assert.equal(mem.items['scholarone:tii:A'].unseen, undefined);
  assert.ok(mem.items['scholarone:tii:B'].lastChangedAt < Date.now() - 99 * DAY, '首次记录用平台给的日期');
});

test('新连接的 PNAS 只补录，已连接的 AIP 在同批次仍通知新稿', async () => {
  const a = 'jap.peerx-press.org', b = 'www.pnascentral.org';
  const row = (site, key) => ({ platform: 'aip', key, site, manuscriptId: key, status: 'Submitted', submittedAt: Date.now() });
  const changes = await applyResults([row(a, 'aip:NEW'), row(b, 'aip:' + b + ':OLD')], { firstRun: (it) => it.site === b });
  assert.deepEqual(changes.map((c) => c.item.site), [a]);
  assert.equal(mem.items['aip:' + b + ':OLD'].unseen, undefined);
});

test('手动结束与撤销：保留原文、历史和日期，退出进行中和弹窗，撤销后恢复', async () => {
  const row = item('EX-401', 'Reject (Resubmission Allowed)', { submittedAt: Date.now() - DAY });
  const { key, status } = row;
  await applyResults([row], { firstRun: true });
  const before = structuredClone(mem.items[key]);
  const records = () => ({ [key]: mem.items[key] });
  const need = () => needsYou('scholarone', { status: 'need-human' }, records());
  assert.ok(need());
  for (const stage of ['accepted', 'rejected', 'transferred', 'resubmitted', 'expired']) {
    assert.ok(await setManualEnd({ key, status, stage }));
    const { at } = mem.items[key].manualEnd;
    assert.ok(Number.isFinite(at));
    assert.deepEqual(mem.items[key], { ...before, manualEnd: { stage, status, at } });
    const [ended] = prepareItems(records());
    assert.equal(ended.stage, stage);
    assert.ok(FILTERS.all.test(ended) && FILTERS.ended.test(ended));
    assert.ok(!isActive(ended) && !FILTERS.revision.test(ended));
    assert.ok(!canNotify(ended) && !need() && !showInPopup(ended));
    assert.equal(await setManualEnd({ key, status, at: at - 1, stage: null }), false);
    assert.ok(await setManualEnd({ key, status, at, stage: null }));
    assert.deepEqual(mem.items[key], before);
    assert.ok(FILTERS.revision.test(prepareItems(records())[0]) && need());
  }
});

test('手动接收和拒稿不关联同题新稿，网站状态变化后恢复提醒，变回原文也不复用标记', async () => {
  for (const stage of ['accepted', 'rejected']) {
    const paper = { title: 'Synthetic manuscript about ' + stage, venue: 'Demo Journal' };
    const row = item('OLD-' + stage, 'Major Revision', { ...paper, submittedAt: Date.now() - DAY });
    const { key, status } = row;
    const current = () => prepareItems({ [key]: mem.items[key] })[0];
    await applyResults([row], { firstRun: false });
    assert.ok(await setManualEnd({ key, status, stage }));
    await applyResults([row], { firstRun: false });
    const next = item('NEW-' + stage, 'Submitted', { ...paper, submittedAt: Date.now() });
    assert.equal(prepareItems({ [key]: row, [next.key]: next })[0].supersededBy, next.key);
    const ended = prepareItems({ [key]: mem.items[key], [next.key]: next })[0];
    assert.equal(ended.stage, stage);
    assert.equal(ended.supersededBy, undefined);
    assert.ok(!ended.unseen && !canNotify(ended) && !showInPopup(ended));
    await applyResults([{ ...row, status: 'Under Review' }], { firstRun: false });
    assert.equal(current().stage, 'reviewing');
    assert.ok(current().unseen && canNotify(current()));
    await applyResults([row], { firstRun: false });
    assert.equal(current().stage, 'revision');
  }
});

test('手动已重投不生成关联，网站新结果让标记失效，弹窗只在该版本未读时显示', async () => {
  const { markSeen } = await import('../lib/store.js');
  const row = item('EX-404', 'Major Revision', { submittedAt: Date.now() - DAY });
  const { key, status } = row;
  const current = () => prepareItems({ [key]: mem.items[key] })[0];
  await applyResults([row], { firstRun: false });
  const before = current().lastChangedAt;
  assert.ok(await setManualEnd({ key, status, stage: 'resubmitted' }));
  assert.equal(current().supersededBy, undefined);
  assert.ok(!current().unseen && !showInPopup(current()));
  await applyResults([{ ...row, status: 'Rejected' }], { firstRun: false });
  await markSeen({ [key]: before });
  assert.equal(current().stage, 'rejected');
  assert.ok(showInPopup(current()));
  await markSeen({ [key]: current().lastChangedAt });
  assert.ok(!showInPopup(current()));
  assert.ok(FILTERS.ended.test(current()) && FILTERS.all.test(current()));
});

test('手动结束后审稿人数变化仍保留标记，原始状态一变就失效，变回原文也不复用', async () => {
  const key = 'elsevier:demo-402', status = 'Under Review';
  const row = { key, platform: 'elsevier', status, extra: { reviewSummary: { ReviewsCompleted: 0 } } };
  const refresh = (it) => applyResults([it], { firstRun: false });
  const current = () => prepareItems({ [key]: mem.items[key] })[0];
  await refresh(row);
  assert.ok(await setManualEnd({ key, status, stage: 'expired' }));
  const mark = structuredClone(mem.items[key].manualEnd);
  await refresh({ ...row, manualEnd: null, extra: { reviewSummary: { ReviewsCompleted: 1 } } });
  assert.deepEqual(mem.items[key].manualEnd, mark);
  assert.equal(current().stage, 'expired');
  assert.ok(!canNotify(current()));
  await refresh({ ...row, status: 'With Editor' });
  assert.equal(current().stage, 'editor');
  assert.ok(isActive(current()) && canNotify(current()) && current().unseen);
  assert.deepEqual(mem.items[key].manualEnd, { ...mark, invalidated: true });
  assert.equal(await setManualEnd({ key, status, stage: 'transferred' }), false);
  await refresh(row);
  assert.equal(current().stage, 'reviewing');
  assert.ok(await setManualEnd({ key, status, stage: 'transferred' }));
  await refresh({ ...row, status: 'Accepted' });
  assert.equal(current().stage, 'accepted');
  assert.ok(canNotify(current()));
  assert.equal(await setManualEnd({ key, status: 'Accepted', stage: 'expired' }), false);
});

test('手动结束后同版同状态切换期刊站可撤销，不影响另一修订版', async () => {
  const status = 'Submitted';
  const broker = item('EX-403.R1', status, { key: 'scholarone:broker:EX-403.R1', site: 'broker', venue: 'Journal A' });
  const journal = item('EX-403.R1', status, { site: 'tii', venue: 'Journal A' });
  const revision = item('EX-403.R2', status, { site: 'tii', venue: 'Journal A' });
  await applyResults([broker, revision], { firstRun: true });
  assert.ok(await setManualEnd({ key: broker.key, status, stage: 'expired' }));
  await applyResults([journal], { firstRun: false });
  assert.deepEqual(mem.items[journal.key].manualEnd, mem.items[broker.key].manualEnd);
  assert.ok(!mem.items[revision.key].manualEnd);
  assert.ok(await setManualEnd({ key: journal.key, status, stage: null, at: mem.items[journal.key].manualEnd.at }));
  assert.ok(!mem.items[broker.key].manualEnd && !mem.items[journal.key].manualEnd);
});

test('状态变化会提醒并记入历史', async () => {
  const ch = await applyResults([item('A', 'Awaiting AE Recommendation'), item('B', 'Reject', { decidedAt: Date.now() - 100 * DAY })], { firstRun: false });
  assert.equal(ch.length, 1);
  assert.equal(ch[0].type, 'status');
  assert.equal(ch[0].from, 'Under Review');
  const a = mem.items['scholarone:tii:A'];
  assert.equal(a.unseen, true);
  assert.deepEqual(a.history.map((h) => h.status), ['Under Review', 'Awaiting AE Recommendation']);
});

test('新版 EM 和 Track 状态变化显示网站日期，通知和未读仍按查询时间记录', async (t) => {
  const seen = new Date(2026, 11, 21, 12).getTime();
  const siteAt = new Date(2026, 11, 23, 19, 25).getTime();
  const now = new Date(2026, 11, 25, 15, 56).getTime();
  let clock = seen;
  t.mock.method(Date, 'now', () => clock);
  for (const platform of ['emsubmit', 'elsevier']) {
    const key = platform + ':site-date';
    clock = seen;
    await applyResults([{ key, platform, status: 'With Editor', updatedAt: seen }], { firstRun: true });
    clock = now;
    const changes = await applyResults([{ key, platform, status: 'Under Review', updatedAt: siteAt }], { firstRun: false });
    const row = mem.items[key];
    assert.deepEqual(changes.map((c) => c.type), ['status']);
    assert.equal(row.lastChangedAt, now);
    assert.equal(row.unseen, true);
    assert.deepEqual(row.history, [
      { at: seen, status: 'With Editor', initial: true },
      { at: now, siteAt, status: 'Under Review', from: 'With Editor' },
    ]);
    const text = toMarkdown({ [key]: { ...row, decidedAt: siteAt } });
    assert.ok(text.includes(`${fmtDate(siteAt)}: Under Review`));
    assert.doesNotMatch(text, /决定日期|Decision date/);
  }
});

test('网站日期须在两次查询之间且比旧日期新，仅用于新版 EM 和 Track 的状态变化', async (t) => {
  const now = 500, lastSeenAt = 200;
  mem.items ??= {};
  t.mock.method(Date, 'now', () => now);
  for (const [platform, previous, updatedAt, expected] of [
    ['emsubmit', 100, 150, false], ['emsubmit', 100, lastSeenAt, false],
    ['emsubmit', 300, 300, false], ['elsevier', 400, 300, false],
    ['elsevier', 100, now + 1, false], ['emsubmit', null, '300', false],
    ['web', 100, 300, false], ['snapp', 100, 300, false],
    ['emsubmit', null, 300, true], ['elsevier', 100, now, true],
  ]) {
    const key = platform + ':date-window';
    mem.items[key] = { key, platform, lastSeenAt, updatedAt: previous, status: 'With Editor' };
    await applyResults([{ key, platform, updatedAt, status: 'Under Review' }], { firstRun: false });
    const event = mem.items[key].history.at(-1);
    assert.equal(Object.hasOwn(event, 'siteAt'), expected, `${platform} ${previous} → ${updatedAt}`);
  }
  const key = 'emsubmit:date-only';
  mem.items[key] = { key, platform: 'emsubmit', lastSeenAt, updatedAt: 100, status: 'Under Review' };
  assert.deepEqual(await applyResults([{ key, platform: 'emsubmit', updatedAt: 300, status: 'Under Review' }], { firstRun: false }), []);
  assert.deepEqual(mem.items[key].history, [{ at: now, status: 'Under Review', from: 'Under Review', review: 'site' }]);
});

test('新出现的稿件：最近投的提醒，很久以前的只补录', async () => {
  const ch = await applyResults([item('C', 'Submitted', { submittedAt: Date.now() - 2 * DAY }), item('D', 'Reject', { submittedAt: Date.now() - 400 * DAY, decidedAt: Date.now() - 300 * DAY })],
    { firstRun: false },
  );
  assert.deepEqual(ch.map((c) => c.item.manuscriptId), ['C']);
  assert.equal(mem.items['scholarone:tii:D'].unseen, undefined);
});

test('Elsevier 审稿人数变化也算变化', async () => {
  const e = (n) => ({ key: 'elsevier:1', platform: 'elsevier', status: 'Under Review', extra: { reviewSummary: { ReviewsCompleted: n } } });
  await applyResults([e(0)], { firstRun: true });
  const ch = await applyResults([e(1)], { firstRun: false });
  assert.equal(ch.length, 1);
  const last = mem.items['elsevier:1'].history.at(-1);
  assert.equal(last.reviewFrom, '?/?/0');
  assert.equal(last.review, '?/?/1');
});

const progress = (updatedAt, props) => ({
  key: 'elsevier:dates', platform: 'elsevier', status: 'Under Review', updatedAt,
  extra: { reviewSummary: { ReviewInvitationsSent: '2+', ReviewInvitationsAccepted: 2, ReviewsCompleted: 1 } }, ...props,
});

test('Elsevier 人数不变但日期前进时只记一次，不通知，回退和缺失不重复记', async (t) => {
  const { key } = progress();
  const refresh = (at) => applyResults([progress(at)], { firstRun: false });
  await refresh(100);
  const before = mem.items[key].lastChangedAt;
  assert.deepEqual(await refresh(200), []);
  const { history, lastChangedAt, unseen } = mem.items[key];
  assert.equal(history.length, 2);
  assert.ok(lastChangedAt > before);
  assert.ok(!unseen);
  for (const at of [200, 100, 200, null, 200]) {
    assert.deepEqual(await refresh(at), []);
    assert.deepEqual(mem.items[key].history, history);
    assert.equal(mem.items[key].lastChangedAt, lastChangedAt);
  }
  const restored = newItems({}, { [key]: mem.items[key] }, new Set(['elsevier']));
  const lang = getLang();
  t.after(() => setLang(lang));
  setLang('zh');
  assert.match(toMarkdown(restored), /站点更新了审稿进度/);
  setLang('en');
  assert.match(toMarkdown(restored), /Site updated review progress/);
  assert.deepEqual(await refresh(300), []);
  assert.equal(mem.items[key].history.length, 3);
});

test('新版 EM 同状态日期前进只记站点更新，缺失、回退、重复不重记，状态变化仍通知', async (t) => {
  const key = 'emsubmit:dates';
  const refresh = (updatedAt, status = 'Under Review') => applyResults([{ key, platform: 'emsubmit', status, updatedAt }], { firstRun: false });
  await refresh(null);
  await refresh(100);
  assert.equal(mem.items[key].history.length, 1);
  const before = mem.items[key].lastChangedAt;
  for (const at of [200, null, 100, 200]) assert.deepEqual(await refresh(at), []);
  const row = mem.items[key];
  assert.equal(row.history.length, 2);
  assert.ok(row.lastChangedAt > before);
  assert.ok(!row.unseen);
  assert.equal(row.updatedAt, 200);
  const restored = newItems({}, { [key]: row }, new Set(['emsubmit']));
  const lang = getLang();
  t.after(() => setLang(lang));
  setLang('zh');
  assert.match(toMarkdown(restored), /站点有更新/);
  setLang('en');
  assert.match(toMarkdown(restored), /Site updated the submission/);
  assert.equal((await refresh(300, 'Accepted')).length, 1);
  assert.equal(mem.items[key].history.length, 3);
  assert.ok(mem.items[key].unseen);
});

test('Elsevier Track 两次都有日期且人数相同时记录站点更新，状态或人数变化仍只通知一次', async () => {
  for (const [first, next] of [
    [progress(null), progress(100)], [progress(100), progress(null)], [progress(200), progress(100)],
    [progress(100, { extra: null }), progress(200)], [progress(100), progress(200, { extra: null })],
    [100, 200].map((at) => progress(at, { key: 'snapp:dates', platform: 'snapp' })),
  ]) {
    delete mem.items?.[first.key];
    await applyResults([first], { firstRun: true });
    assert.deepEqual(await applyResults([next], { firstRun: false }), []);
    assert.equal(mem.items[first.key].history.length, 1);
  }
  for (const patch of [{ status: 'Required Reviews Complete' }, { extra: { reviewSummary: { ReviewsCompleted: 2 } } }]) {
    const { key } = progress();
    delete mem.items[key];
    await applyResults([progress(100)], { firstRun: true });
    assert.equal((await applyResults([progress(200, patch)], { firstRun: false })).length, 1);
    assert.equal(mem.items[key].history.length, 2);
    assert.ok(mem.items[key].unseen);
  }
});

test('Elsevier 只有字段顺序或其他字段变了：不算变化', async () => {
  const e = (summary) => ({ key: 'elsevier:2', platform: 'elsevier', status: 'Under Review', extra: { reviewSummary: summary } });
  await applyResults([e({ ReviewInvitationsSent: '2+', ReviewInvitationsAccepted: 1, ReviewsCompleted: 0, Other: 1 })], { firstRun: true });
  const ch = await applyResults([e({ ReviewsCompleted: 0, ReviewInvitationsAccepted: 1, ReviewInvitationsSent: '2+', Other: 2 })], { firstRun: false });
  assert.equal(ch.length, 0);
  assert.equal(mem.items['elsevier:2'].history.length, 1);
});

test('Elsevier 一边没有审稿进度（从备份恢复）：不算变化；旧版本记下的「A → A」合并时清掉', async () => {
  const day = 86400000;
  mem.items['elsevier:3'] = {
    key: 'elsevier:3', platform: 'elsevier', status: 'Under Review', firstSeenAt: 1000, lastChangedAt: 9 * day,
    history: [{ at: 1000, status: 'Under Review', initial: true }, { at: 8 * day, status: 'Under Review', from: 'Under Review' }, { at: 9 * day, status: 'Under Review', from: 'Under Review' }],
  };
  const ch = await applyResults([{ key: 'elsevier:3', platform: 'elsevier', status: 'Under Review', updatedAt: 5 * day, extra: { reviewSummary: { ReviewsCompleted: 0 } } }], { firstRun: false });
  assert.equal(ch.length, 0);
  assert.deepEqual(mem.items['elsevier:3'].history.map((h) => !!h.initial), [true]);
  assert.equal(mem.items['elsevier:3'].lastChangedAt, 5 * day);
});

test('查询频率：五档统一间隔都能保存，默认每 4 小时', async (t) => {
  const { getSettings, saveSettings } = await import('../lib/store.js');
  t.after(() => { delete mem.settings; });
  assert.deepEqual(INTERVALS, [10, 30, 60, 240, 720]);
  assert.equal((await getSettings()).interval, 240);
  for (const interval of INTERVALS) {
    await saveSettings({ interval });
    assert.equal((await getSettings()).interval, interval);
  }
});

test('查询频率：旧的分平台间隔只迁到原来的 1、4、12 小时档', () => {
  const old = (s1, other) => ({ intervals: { scholarone: s1, rex: other, paperplaza: other, css: other, ras: other, tcct: other, elsevier: other, web: other } });
  assert.equal(migrateInterval(old(10, 10)), 60);
  assert.equal(migrateInterval(old(10, 30)), 60);
  assert.equal(migrateInterval(old(60, 120)), 60); // 高频
  assert.equal(migrateInterval(old(120, 360)), 240); // 标准
  assert.equal(migrateInterval(old(360, 720)), 720); // 低频
  assert.equal(migrateInterval(old(120, 180)), 240); // 自定义：取最近的一档
  assert.equal(migrateInterval({}), 240); // 新装
  for (const interval of [60, 240, 720]) assert.equal(migrateInterval({ interval, intervals: { scholarone: 30 } }), interval);
  assert.equal(migrateInterval({ interval: 99 }), 240); // 不认识的值
});

test('同批次的冲突行不能产生反复变化，明确日期取最新', async () => {
  const a = item('dup', 'Under Review');
  const b = item('dup', 'With Editor');
  await applyResults([a], { firstRun: true });
  for (const rows of [[a, b], [b, a]]) {
    assert.deepEqual(await applyResults(rows, { firstRun: false }), []);
    assert.equal(mem.items[a.key].history.length, 1);
  }
  const changes = await applyResults([{ ...b, updatedAt: 20 }, { ...a, updatedAt: 10 }], { firstRun: false });
  assert.equal(changes.length, 1);
  assert.equal(mem.items[a.key].status, b.status);
});

test('跨来源的同一修订版只提醒一次，已读确认不覆盖后续变化', async () => {
  const { markSeen } = await import('../lib/store.js');
  const r = { ...item('TII-001.R1', 'Under Review'), key: 'rex:TII-001.R1', platform: 'rex', submittedAt: Date.now() - DAY };
  assert.equal((await applyResults([r], { firstRun: false })).length, 1);
  const s = { ...r, key: 'scholarone:tii:TII-001.R1', platform: 'scholarone' };
  assert.deepEqual(await applyResults([s], { firstRun: false }), []);
  assert.ok(mem.items[s.key].unseen);
  const before = mem.items[s.key].lastChangedAt;
  await applyResults([{ ...s, status: 'Accepted' }], { firstRun: false });
  await markSeen({ [s.key]: before });
  assert.ok(mem.items[s.key].unseen);
  await markSeen({ [s.key]: mem.items[s.key].lastChangedAt });
  assert.ok(!mem.items[s.key].unseen);
});

test('IEEE 同稿去重：第二个来源只接过未读标记，不重复提醒新稿', async () => {
  const manuscriptId = '25-TIE-1234', submittedAt = Date.now() - DAY;
  const rex = { platform: 'rex', key: 'rex:' + manuscriptId, manuscriptId, submittedAt,
    venue: 'IEEE Transactions on Industrial Electronics', status: 'In Review' };
  const s1 = item(manuscriptId, 'Under Review', { key: 'scholarone:tie-ieee:' + manuscriptId,
    site: 'tie-ieee', venue: 'Transactions on Industrial Electronics', submittedAt });
  assert.deepEqual((await applyResults([rex], { firstRun: false })).map((c) => c.type), ['new']);
  assert.deepEqual(await applyResults([s1], { firstRun: false }), []);
  assert.ok(mem.items[s1.key].unseen && !mem.items[rex.key].unseen);
});

test('IEEE 同稿去重：旧版已存的两条拒稿记录立即合并，刷新不补发通知', async () => {
  const manuscriptId = 'TMECH-99-9999-99999', submittedAt = Date.now() - DAY;
  const rex = { platform: 'rex', key: 'rex:' + manuscriptId, manuscriptId, submittedAt,
    venue: 'IEEE/ASME Transactions on Mechatronics', status: 'Rejected' };
  const s1 = item(manuscriptId, 'Immediate Reject (12-Apr-2026)', { key: 'scholarone:tmech-ieee:' + manuscriptId,
    site: 'tmech-ieee', venue: 'Transactions on Mechatronics', submittedAt });
  const rows = [rex, s1];
  mem.items = Object.fromEntries(rows.map((row) => [row.key, { ...row, history: [{ at: submittedAt, status: row.status, initial: true }] }]));
  const shown = () => prepareItems(mem.items);
  assert.deepEqual(shown().map((it) => [it.key, it.status]), [[s1.key, s1.status]]);
  for (const row of rows) {
    assert.deepEqual(await applyResults([row], { firstRun: false }), []);
    assert.equal(mem.items[row.key].history.length, 1);
  }
  assert.deepEqual(shown().map((it) => it.key), [s1.key]);
});

test('ScholarOne 汇总站先收录：期刊站后来收录同一版只接过未读标记', async () => {
  const broker = item('EX-26-204.R1', 'Submitted', { key: 'scholarone:broker:EX-26-204.R1', site: 'broker', venue: 'Journal of Examples', submittedAt: Date.now() - DAY });
  const journal = { ...broker, site: 'examples', key: 'scholarone:examples:EX-26-204.R1' };
  assert.equal((await applyResults([broker], { firstRun: false })).length, 1);
  assert.deepEqual(await applyResults([journal], { firstRun: false }), []);
  assert.ok(mem.items[journal.key].unseen);
  assert.ok(!mem.items[broker.key].unseen);
});

test('ReX 修改稿先入库时 ScholarOne 不重复提醒，停止追踪时两条一起移走', async () => {
  const { trackItem } = await import('../lib/store.js');
  const uuid = '99999999-0000-4000-8000-111111111111';
  const draft = { key: 'rex:id:' + uuid, manuscriptId: uuid, platform: 'rex', title: 'Synthetic Revision',
    status: 'In Revision', submittedAt: Date.now(), extra: { productCode: 'TII' } };
  const paper = item('TII-2099-003', 'Major Revision', { title: draft.title, submittedAt: draft.submittedAt });
  assert.equal((await applyResults([draft], { firstRun: false })).length, 1);
  assert.deepEqual(await applyResults([paper], { firstRun: false }), []);
  assert.ok(mem.items[paper.key].unseen && !mem.items[draft.key].unseen);
  await trackItem(paper.key, false);
  assert.ok(!mem.items[paper.key] && !mem.items[draft.key]);
  await trackItem(paper.key, true);
  assert.ok(mem.items[paper.key] && mem.items[draft.key]);
});

test('没有投稿日期及旧稿近期更新不触发新稿提醒', async () => {
  const old = item('old', 'Under Review', { submittedAt: Date.now() - 60 * DAY, updatedAt: Date.now() });
  assert.deepEqual(await applyResults([old, item('undated', 'Submitted')], { firstRun: false }), []);
});

test('「不是同一篇」：同一稿件从新来源出现时继承，旧来源删掉后仍有效', async () => {
  const { applyResults } = await import('../lib/store.js');
  const now = Date.now();
  await chrome.storage.local.set({ items: { 'rex:EX-1': { key: 'rex:EX-1', platform: 'rex', venue: 'Journal A', manuscriptId: 'EX-1', title: 'x', status: 'Major Revision', unlinked: ['EX-2'], firstSeenAt: now, history: [] } } });
  await applyResults([{ key: 'scholarone:ja:EX-1', platform: 'scholarone', site: 'ja', venue: 'Journal A', manuscriptId: 'EX-1', title: 'x', status: 'Major Revision' }], { firstRun: false });
  const { items } = await chrome.storage.local.get('items');
  assert.deepEqual(items['scholarone:ja:EX-1'].unlinked, ['EX-2']);
});

test('不再追踪按键阻断再读及通知，恢复保留历史并重新接收更新', async () => {
  const { trackItem } = await import('../lib/store.js');
  const row = item('STOP', 'Submitted', { submittedAt: Date.now() });
  await applyResults([row], { firstRun: false });
  const history = mem.items[row.key].history;
  await trackItem(row.key, false);
  assert.deepEqual(await applyResults([{ ...row, status: 'Accepted' }], { firstRun: false }), []);
  assert.equal(mem.items[row.key], undefined);
  await trackItem(row.key, true);
  assert.deepEqual(mem.items[row.key].history, history);
  assert.ok(!mem.items[row.key].unseen);
  assert.equal((await applyResults([{ ...row, status: 'Accepted' }], { firstRun: false })).length, 1);
});

test('移除账号后阻断独有稿和共享稿更新，其他账号照常更新', async (t) => {
  t.after(() => { delete mem.removedAccounts; delete mem.accountLinks; });
  const a = { accountId: 'a'.repeat(64), loginId: 'c'.repeat(64), shortName: 'one' };
  const b = { accountId: 'b'.repeat(64), shortName: 'two' };
  const shared = item('SHARED', 'Submitted'), only = item('ONLY', 'Submitted');
  await applyResults([{ ...shared, owner: a }, { ...only, owner: a }], { firstRun: true });
  await applyResults([{ ...shared, owner: b }], { firstRun: true });
  assert.deepEqual(mem.items[shared.key].owners, [a, b]);
  const { removeOwned } = await import('../lib/accounts.js');
  mem.removedAccounts = { [a.loginId]: 'scholarone' };
  removeOwned(mem.items, mem.accountLinks, a.loginId, true);
  assert.equal(mem.items[only.key], undefined);
  assert.deepEqual(mem.items[shared.key].owners, [b]);
  const update = (owner) => applyResults([shared, only].map((it) => ({ ...it, owner, status: 'Accepted' })), { firstRun: false });
  assert.deepEqual(await update({ accountId: a.accountId }), []);
  assert.equal(mem.items[only.key], undefined);
  assert.equal(mem.items[shared.key].status, 'Submitted');
  assert.equal((await update(b)).length, 1);
});

test('不再追踪同时移走已折叠的同版来源，逐篇恢复且不动其他版本', async () => {
  const { trackItem } = await import('../lib/store.js');
  const s1 = item('DEMO-77', 'Submitted', { venue: 'Demo' });
  const rex = { ...s1, key: 'rex:DEMO-77', platform: 'rex' };
  const revision = item('DEMO-77.R1', 'Submitted', { venue: 'Demo' });
  await applyResults([s1, rex, revision], { firstRun: true });
  await trackItem(s1.key, false);
  assert.ok(!mem.items[rex.key] && mem.items[revision.key]);
  assert.deepEqual(await applyResults([{ ...rex, status: 'Rejected' }], { firstRun: false }), []);
  await trackItem(s1.key, true);
  assert.equal(mem.items[rex.key].status, 'Submitted');
});

for (const [id, platform, site] of [['emsubmit', 'web', 'editorialmanager.com/demo'], ['scholarone:demo', 'scholarone', 'demo']]) {
  test(id + ' 借会话只跳过已删除键，已识别的其他账号仍可读同键', async (t) => {
    t.after(() => { delete mem.removedAccounts; });
    const row = (manuscriptId) => ({ platform, site, manuscriptId, key: [platform, site, manuscriptId].join(':'),
      submittedAt: Date.now(), status: 'Submitted' });
    const old = row('OLD-7'), fresh = row('NEW-8');
    const a = { accountId: 'a'.repeat(64) }, b = { accountId: 'b'.repeat(64) };
    mem.items = {};
    mem.removedAccounts = { [a.accountId]: { id, keys: [old.key] } };
    const read = (rows) => applyResults(rows, { firstRun: false });
    assert.deepEqual(await read([{ ...fresh, owner: a }]), []);
    const changes = await read([old, fresh]);
    assert.deepEqual(changes.map((c) => c.item.key), [fresh.key]);
    assert.equal(mem.items[old.key], undefined);
    assert.equal(mem.items[fresh.key].owners, undefined);
    await read([{ ...old, owner: b }]);
    assert.deepEqual(mem.items[old.key].owners, [b]);
  });
}

test('不再追踪同时移走 Springer Nature 统一后台与唯一对应的原站记录，同题多篇不联动', async t => {
  const { trackItem } = await import('../lib/store.js');
  t.after(() => { delete mem.items; delete mem.removedItems; });
  const paper = { key: 'aip:mts-demo.nature.com:1', platform: 'aip', site: 'mts-demo.nature.com',
    venue: 'Demo Journal', title: 'A shared title', status: 'Submitted', manuscriptId: 'DEMO-1' };
  const card = { ...paper, key: 'snapp:link:1', platform: 'snapp', manuscriptId: '' };
  mem.items = { [paper.key]: paper, [card.key]: card };
  mem.removedItems = {};
  assert.deepEqual(prepareItems(mem.items).map(it => it.key), [paper.key]);
  await trackItem(paper.key, false);
  assert.deepEqual(mem.items, {});
  assert.equal(mem.removedItems[card.key].removedWith, paper.key);
  await trackItem(paper.key, true);
  assert.deepEqual(mem.items, { [paper.key]: paper, [card.key]: card });

  const other = { ...paper, key: 'aip:mts-demo.nature.com:2', manuscriptId: 'DEMO-2' };
  mem.items[other.key] = other;
  await trackItem(paper.key, false);
  assert.deepEqual(mem.items, { [card.key]: card, [other.key]: other });
});

test('保存设置时丢弃旧的 ScholarOne 暂停分钟数，保留现有设置', async () => {
  const { getSettings, saveSettings } = await import('../lib/store.js');
  mem.settings = { pauseWhenActiveMinutes: 0, interval: 720, scholaroneSites: ['demo'] };
  try {
    assert.ok(!('pauseWhenActiveMinutes' in await getSettings()));
    await saveSettings({ notify: false });
    assert.ok(!('pauseWhenActiveMinutes' in mem.settings));
    assert.equal(mem.settings.interval, 720);
    assert.deepEqual(mem.settings.scholaroneSites, ['demo']);
  } finally {
    delete mem.settings;
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import { events, scripts, stored, send, mockLoginStorage } from './helpers/background.mjs';
import { resolveItems, stageOf } from '../lib/normalize.js';
import { updateVault } from '../lib/vault.js';
import { TRACK_LINK, trackRef } from '../adapters/elsevier.js';
import { applyResults } from '../lib/store.js';
import { ADAPTERS } from '../lib/platforms.js';
import { familyOfItem } from '../lib/view.js';

const host = 'https://webapps.elsevier.cn';
const query = host + '/st-wechat/manuscript-query';
const status = host + '/st-wechat/manuscript-status?id=opaque';
const detail = { manuscriptNumber: 'DEMO-D-26-00001', journalName: 'Demo Journal', manuscriptTitle: 'Synthetic paper',
  status: 'Under Review', submissionDate: '2026-03-04', lastUpdated: '2026-05-06', reviewersInvited: '5+', reviewersAccepted: 2, reviewersCompleted: 1 };
const row = { platform: 'elsevierCN', key: 'elsevierCN:demojournal:' + detail.manuscriptNumber, manuscriptId: detail.manuscriptNumber,
  title: detail.manuscriptTitle, venue: detail.journalName, status: detail.status, submittedAt: new Date(2026, 2, 4).getTime() };
const content = (msg, url = status, frameId = 0, initial = url) => new Promise(resolve =>
  events.message(msg, { url: initial, tab: { id: 1, url }, frameId }, resolve));

// 按 DetailsView 和 DetailsViewMobile 的插槽造页面。移动版没有提交日期。
function result(d, mobile = false) {
  const date = v => v.replace(/-(\d+)-(\d+)/, (_, m, day) => '年' + +m + '月' + +day + '日');
  const cell = (key, label, value) => `<div data-cy="details-${key}"><div class="cell-item-left">${label}</div><div class="cell-item-right"><span>${value}</span></div></div>`;
  return `<div data-cy="details-manuscript-title">${d.manuscriptTitle}</div>
    <div data-cy="details-manuscript-lastUpdated"><span>更新时间：</span><span>${date(d.lastUpdated)}</span></div>
    ${mobile ? cell('manuscript-status', '当前进度', d.status) : `<div data-cy="details-manuscript-status"><div>当前进度：</div><div><span class="text-orange">${d.status}</span></div></div>`}
    <div data-cy="details-amount-reviewersInvited">发出评审邀请<span>*</span><div><span>${d.reviewersInvited}</span><span>**</span></div></div>
    <div data-cy="details-amount-reviewersAccepted">接受评审邀请<div><span>1</span><span class="text-orange">${d.reviewersAccepted}</span></div></div>
    ${cell('amount-reviewersCompleted', '评审完成', d.reviewersCompleted)}
    ${cell('manuscriptnumber', 'Manuscript Number', d.manuscriptNumber)}${cell('journalname', '期刊', d.journalName)}
    ${cell('correspondingauthor', '通讯作者', 'DO_NOT_COLLECT')}
    ${mobile ? '' : cell('history-submissiondate', '提交日期', date(d.submissionDate))}`;
}

function page(t, url, html) {
  const { document, MutationObserver } = parseHTML('<html><body>' + html + '</body></html>');
  const messages = [], pending = [], timers = new Map();
  const ctx = { document, MutationObserver, location: new URL(url), URL,
    setTimeout(fn, ms) { timers.set(fn, ms); return fn; }, clearTimeout(fn) { timers.delete(fn); },
    chrome: { runtime: { id: 'test', sendMessage(msg) {
      messages.push(msg);
      const reply = content(msg, ctx.location.href, 0, url);
      pending.push(reply);
      return reply;
    } } } };
  stored.settings = { notify: false };
  t.mock.method(console, 'log', () => {});
  const inject = () => runInNewContext(readFileSync(new URL('../content/elsevier-cn.js', import.meta.url), 'utf8'), ctx);
  inject();
  return { messages, inject, async render(url, html, wait = 1000) {
    if (url) ctx.location = new URL(url);
    if (html !== undefined) document.body.innerHTML = html;
    await Promise.resolve();
    for (const [fn, ms] of [...timers]) if (ms <= wait && timers.delete(fn)) fn();
    await Promise.all(pending);
  } };
}

test('中国查询只注册可选权限内的隔离脚本，授权时补读已打开页面，撤权即卸载，后台不调度', async t => {
  const origin = host + '/*';
  const calls = [];
  let granted = true;
  t.mock.method(chrome.permissions, 'contains', async ({ origins }) => granted && origins.length === 1 && origins[0] === origin);
  chrome.tabs.query = async ({ url }) => { assert.deepEqual([url].flat(), [host + '/st-wechat/*']); return [{ id: 7, url: status }]; };
  chrome.scripting.executeScript = async def => calls.push(def);
  await events.added({ origins: [origin] });
  const script = scripts.get('elsevier-cn');
  assert.ok(script);
  assert.deepEqual(script.matches, [host + '/st-wechat/*']);
  assert.deepEqual(script.js, ['content/elsevier-cn.js']);
  assert.equal(script.world || 'ISOLATED', 'ISOLATED');
  assert.deepEqual(calls, [{ target: { tabId: 7 }, files: script.js }]);
  assert.ok(!ADAPTERS.some(a => a.id === 'elsevierCN'));
  granted = false;
  await events.removed();
  assert.ok(!scripts.has(script.id));
});

test('桌面读已打开结果，移动切换稿件，返回原稿更新状态并保留投稿日期，不读作者和私有地址', async t => {
  const p = page(t, status, result(detail));
  p.inject();
  await p.render();
  assert.equal(p.messages.length, 1);
  const item = stored.items[row.key];
  for (const [k, v] of Object.entries(row)) assert.equal(item[k], v);
  assert.equal(item.updatedAt, new Date(2026, 4, 6).getTime());
  assert.equal(item.url, query);
  assert.deepEqual(item.extra.reviewSummary, { ReviewInvitationsSent: '5+', ReviewInvitationsAccepted: '2', ReviewsCompleted: '1' });
  assert.equal(familyOfItem(item, {}).id, 'elsevier');
  assert.doesNotMatch(JSON.stringify([p.messages, stored]), /DO_NOT_COLLECT|opaque/);
  await p.render(status + '2', result({ ...detail, manuscriptNumber: 'DEMO-D-26-00002' }, true));
  assert.equal(Object.keys(stored.items).length, 2);
  await p.render(query, '<input value="DO_NOT_COLLECT">', 60000);
  assert.equal(p.messages.length, 2);
  await p.render(status, result({ ...detail, status: 'Required Reviews Complete' }, true));
  assert.equal(stored.items[row.key].submittedAt, row.submittedAt);
  assert.equal(stored.items[row.key].history.length, 2);
  assert.equal(resolveItems(stored.items).find(it => it.key === row.key).stage, 'deciding');
});

test('不同期刊同稿号分别更新，缺失的审稿人数不抹掉历史', async t => {
  const p = page(t, status, result(detail));
  await p.render();
  await p.render(status + '2', result({ ...detail, journalName: 'Another Journal', status: 'With Editor' }));
  assert.equal(Object.keys(stored.items).length, 2);
  await p.render(status, result({ ...detail, reviewersCompleted: '' }));
  assert.equal(stored.items[row.key].extra.reviewSummary.ReviewsCompleted, '1');
  assert.equal(stored.items[row.key].history.length, 1);
});

test('结果页加载中不误报，部分字段缺失不覆盖，完全读不到才报失败，恢复后清除错误', async t => {
  const p = page(t, query, '');
  await p.render(status, result(detail));
  const before = structuredClone(stored.items);
  await p.render(status + '2', '');
  assert.equal(p.messages.length, 1);
  await p.render(null, '<div data-cy="details-manuscript-title">Loading</div>', 60000);
  assert.equal(p.messages.length, 1);
  await p.render(null, '<main>unavailable</main>', 60000);
  assert.equal(stored.platforms.elsevierCN.status, 'parse-error');
  assert.deepEqual(stored.items, before);
  await p.render(null, result(detail));
  assert.equal(stored.platforms.elsevierCN.status, 'ok');
  assert.equal(stored.items[row.key].history.length, 1);
  const msg = p.messages[0];
  for (const url of [query, status.replace('https:', 'http:'), status.replace('.cn/', '.cn.invalid/')]) assert.equal((await content(msg, url))?.ok, false);
  assert.equal((await content(msg, status, 1))?.ok, false);
  assert.equal((await content(msg, status, 0, 'https://example.invalid/'))?.ok, false);
  t.mock.method(chrome.permissions, 'contains', async () => false);
  assert.equal((await content(msg))?.ok, false);
});

test('中国查询沿用 Elsevier 状态规则', () => {
  for (const s of ['Submitted to Journal', 'With Editor', 'Under Review', 'Review Complete', 'Required Reviews Complete', 'Transfer Pending'])
    assert.equal(stageOf(s, null, row.platform), stageOf(s, null, 'elsevier'), s);
});

const classic = { ...row, key: 'web:demo', platform: 'web', site: 'editorialmanager.com/demo' };
const track = { ...row, key: 'elsevier:' + row.manuscriptId, platform: 'elsevier' };
const submit = { ...row, key: 'emsubmit:demo', platform: 'emsubmit', url: 'https://submit.editorialmanager.com/demo/' };
const shown = (...items) => resolveItems(Object.fromEntries(items.map(it => [it.key, it])));
test('同刊同版优先 EM 或 Track，补空字段，保留异刊、修订和无关网站', () => {
  for (const source of [classic, track, submit]) {
    const items = shown(row, { ...source, submittedAt: null, title: '', status: 'Accepted' });
    assert.equal(items.length, 1, source.platform);
    assert.equal(items[0].key, source.key);
    assert.equal(items[0].stage, 'accepted');
    assert.equal(items[0].title, row.title);
    assert.equal(items[0].submittedAt, row.submittedAt);
    assert.equal(shown(row, { ...source, venue: 'Another journal' }).length, 2);
    assert.equal(shown(row, { ...source, manuscriptId: row.manuscriptId + 'R1' }).length, 2);
  }
  assert.equal(shown(row, { ...classic, site: 'unrelated.test' }).length, 2);
  assert.equal(shown(row, track, classic, submit).length, 1);
});
test('Track 和经典 EM 同时存在时，只有手动来源读到的字段仍能补到展示稿件', () => {
  const summary = { ReviewInvitationsSent: '4', ReviewInvitationsAccepted: '2', ReviewsCompleted: '1' };
  const [it] = shown({ ...row, extra: { reviewSummary: summary } }, { ...classic, title: '' }, { ...track, title: '' });
  assert.equal(it.platform, 'elsevier');
  assert.equal(it.title, row.title);
  assert.deepEqual(it.extra?.reviewSummary, summary);
});
test('同稿号在 Track 只有缩写时核对稿号的刊码，经典 EM 缺号须有唯一对应项', () => {
  assert.equal(shown(row, { ...track, venue: 'DEMO' }).length, 1);
  assert.equal(shown(row, { ...track, venue: 'FAKE' }).length, 2);
  const matched = shown(row, { ...classic, manuscriptId: '' });
  assert.equal(matched.length, 1);
  assert.equal(matched[0].manuscriptId, row.manuscriptId);
  assert.equal(shown(row, { ...classic, manuscriptId: '' }, { ...row, key: 'elsevierCN:other', manuscriptId: 'DEMO-D-26-00003' }).length, 3);
});
const other = { ...row, key: 'elsevierCN:other', venue: 'Other Journal', title: 'Other paper' };
const codeOnly = { ...track, venue: 'DEMO' };
test('两刊同号时仅有刊码的 Track 和经典 EM 都独立显示，不借用标题', () => {
  for (const source of [codeOnly, { ...classic, venue: 'DEMO' }]) {
    const items = shown({ ...source, title: '' }, other, row);
    assert.deepEqual(items.map(it => it.key), [source.key, other.key, row.key]);
    assert.equal(items[0].title, '');
  }
  assert.deepEqual(shown(other, track, row).map(it => it.key), [other.key, track.key]);
});

test('两刊同号时编辑、结束、停追和恢复只作用于选中的 Track', async () => {
  await applyResults([row, other, codeOnly], { firstRun: true });
  const { key, status } = codeOnly;
  assert.ok((await send('editItem', { key, title: 'Updated' })).ok);
  assert.ok((await send('manualEnd', { key, status, stage: 'accepted' })).ok);
  for (const field of ['edits', 'manualEnd'])
    assert.deepEqual(Object.keys(stored.items).filter(k => stored.items[k][field]), [key]);
  await send('trackItem', { key });
  assert.deepEqual(Object.keys(stored.removedItems), [key]);
  await send('trackItem', { key, restore: true });
  assert.equal(resolveItems(stored.items).length, 3);
});

test('仅刊码 Track 有唯一同版时同步编辑、同状态手动结束、停追和恢复', async () => {
  await applyResults([row, codeOnly], { firstRun: true });
  const { key, status } = codeOnly;
  await send('editItem', { key, title: 'Updated' });
  await send('manualEnd', { key, status, stage: 'accepted' });
  assert.equal(stored.items[row.key].edits.title, 'Updated');
  assert.equal(stored.items[row.key].manualEnd?.stage, 'accepted');
  await send('trackItem', { key });
  assert.deepEqual(stored.items, {});
  await send('trackItem', { key, restore: true });
  assert.equal(Object.keys(stored.items).length, 2);
  assert.equal(resolveItems(stored.items).length, 1);
});

test('同版有两条仅刊码 Track 时不猜，唯一配对也不覆盖不同状态的手动结束', async () => {
  assert.equal(shown(row, codeOnly, { ...codeOnly, key: 'elsevier:second' }).length, 3);
  await applyResults([row, { ...codeOnly, status: 'With Editor' }], { firstRun: true });
  await send('manualEnd', { key: codeOnly.key, status: 'With Editor', stage: 'accepted' });
  assert.equal(stored.items[codeOnly.key].manualEnd.stage, 'accepted');
  assert.equal(stored.items[row.key].manualEnd, undefined);
});

test('首次读入仅刊码 Track 时不继承冲突稿件的编辑和排除关系', async () => {
  stored.items = { [row.key]: { ...row, edits: { title: 'Local' }, unlinked: ['X'] }, [other.key]: other };
  const changes = await applyResults([{ ...codeOnly, submittedAt: Date.now() }], { firstRun: false });
  assert.deepEqual(changes.map(c => c.type), ['new']);
  assert.equal(stored.items[track.key].edits, undefined);
  assert.equal(stored.items[track.key].unlinked, undefined);
});

test('新版 EM 只有内部号时要求同刊同题日期相近且双向唯一，Track 和中国查询各自配对', () => {
  const missing = { ...submit, manuscriptId: '' };
  const items = shown(row, track, missing);
  assert.equal(items.length, 1);
  assert.equal(items[0].manuscriptId, row.manuscriptId);
  assert.equal(shown(row, missing, { ...missing, key: 'emsubmit:second' }).length, 3);
  assert.equal(shown(row, { ...missing, submittedAt: row.submittedAt + 2 * 86400000 }).length, 2);
});
test('停止追踪同版一起停，恢复后单删 Track 链接仍保留手动来源', async t => {
  mockLoginStorage(t);
  const id = '00000000-0000-0000-0000-000000000001';
  await updateVault(v => { v.elsevier = [id]; });
  await applyResults([row, { ...track, trackRef: await trackRef(id) }], { firstRun: true });
  await send('trackItem', { key: track.key });
  assert.deepEqual(stored.items, {});
  await applyResults([row], { firstRun: true });
  assert.deepEqual(stored.items, {});
  await send('trackItem', { key: track.key, restore: true });
  assert.equal(Object.keys(stored.items).length, 2);
  assert.equal((await send('setElsevier', { before: [TRACK_LINK + id], text: '' })).ok, true);
  assert.deepEqual(Object.keys(stored.items), [row.key]);
});

test('撤权后不收新结果，重新授权补读当前页，备份恢复后保留手动记录且不发查询', async t => {
  mockLoginStorage(t);
  let allowed = false;
  t.mock.method(chrome.permissions, 'contains', async ({ origins }) => allowed && origins[0] === host + '/*');
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected request'); });
  const p = page(t, status, result(detail));
  await p.render();
  assert.equal(stored.items, undefined);
  allowed = true;
  p.inject();
  await p.render();
  assert.equal(stored.items[row.key].status, detail.status);
  const password = 'test-only';
  const { text } = await send('exportBackup', { password });
  delete stored.items;
  allowed = false;
  const restored = await send('importBackup', { password, text });
  assert.equal(restored.items, 1);
  await tracker.enqueue('web');
  assert.equal(stored.items[row.key].url, query);
  assert.equal(stored.items[row.key].status, detail.status);
  assert.equal(fetch.mock.callCount(), 0);
});

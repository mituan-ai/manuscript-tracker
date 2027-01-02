import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { stored, send } from './helpers/background.mjs';
import frontiers from '../adapters/frontiers.js';
import mdpi, { mdpiItem } from '../adapters/mdpi.js';
import { resolveItems, stageOf } from '../lib/normalize.js';
import { EXTRACTORS } from '../lib/extract.js';
import { reviewRows } from '../lib/view.js';
import { pageSummary } from '../lib/report.js';
import { setLang } from '../lib/i18n.js';
import { ADAPTERS, byId } from '../lib/platforms.js';
import { runPlatform, runDue, busy, enqueue } from '../lib/checks.js';

const projects = 'https://ebhub-api.frontiersin.org/v2/projects';
const status = 'https://susy.mdpi.com/user/reviewer/status';
const front = 'myfrontiers.frontiersin.org', susy = 'susy.mdpi.com';
const doc = body => parseHTML('<html><body>' + body + '</body></html>').document;
const rows = () => reviewRows(stored.reviews, +new Date(2027, 2, 5, 23));
const previous = { at: 1, tasks: [{ id: 'old' }] };

function fixture(t) {
  setLang('zh');
  stored.settings = { reviews: true };
  t.mock.method(globalThis, 'setTimeout', fn => setImmediate(fn));
  const calls = [];
  const replies = new Map();
  const ctx = {
    settings: stored.settings, alive: () => true, log() {}, getCred: async () => null,
    getState: async () => ({}), signIn: async () => null,
    extract: async (kind, body, url) => EXTRACTORS[kind](doc(body), url),
    request: async url => {
      calls.push(url);
      if (replies.has(url)) return { url, status: 200, ok: true, ...replies.get(url) };
      const text = url === mdpi.openUrl ? "susy_csrf_token: 'synthetic'" :
        url.endsWith('/get_api_jwt') ? '{"token":"synthetic"}' :
        url.includes('/restapi/my_manuscript/list?') ? '{"success":true,"data":{"results":[],"count":0}}' :
        url.endsWith('/manuscripts/co-authored') ? '<div id="maincol">There are no co-authored manuscripts.</div>' : assert.fail(url);
      return { ok: true, status: 200, url, text };
    },
  };
  return { calls, replies, ctx };
}

const review = { assignmentType: 'reviewing', filterLabel: 'current', stage: 'inIndependentReview', journal: 'Journal A',
  manuscriptId: 101, dueDate: '2027-03-08', title: 'Private title', actionUrl: 'https://example.invalid/accept' };
const author = { assignmentType: 'authoring', id: 2, stage: 'submitted' };
const data = (...items) => ({ text: JSON.stringify({ total: items.length, items }) });

test('Frontiers 已结束的未知身份不影响新任务，未确认身份保留上轮完整任务', async t => {
  const { replies, ctx } = fixture(t);
  const other = { assignmentType: 'newRole' };
  replies.set(projects, data(author, review, { ...other, filterLabel: 'completed' }));
  await frontiers.run(ctx);
  assert.deepEqual(rows().map(r => r.id), ['101']);
  replies.set(projects, data(author, { ...review, manuscriptId: 202 }, other));
  const result = await frontiers.run(ctx);
  assert.deepEqual(result.items.map(r => r.manuscriptId), ['2']);
  assert.match(result.supplementalWarnings.join(''), /审稿/);
  assert.deepEqual(rows().map(r => r.id), ['101']);
});

test('审稿缓存损坏不阻断 Frontiers 作者更新，MDPI 断开后能单独重试清理', async t => {
  const { replies, ctx } = fixture(t);
  stored.reviews = { [front]: previous, [susy]: previous };
  stored['state:mdpi'] = { connected: true };
  stored.items = { 'mdpi:test': mdpiItem({ ms_id: 'test' }) };
  const get = chrome.storage.local.get;
  const read = t.mock.method(chrome.storage.local, 'get', async key => {
    if (key?.includes('reviews')) throw Error('synthetic');
    return get(key);
  });
  replies.set(projects, data({ ...author, stage: 'accepted' }, review));
  const result = await frontiers.run(ctx);
  assert.equal(result.items[0].status, 'accepted');
  assert.match(result.supplementalWarnings.join(''), /审稿/);
  const disconnect = () => send('session', { id: 'mdpi', connect: false });
  assert.equal((await disconnect()).reviewCleanupPending, true);
  assert.equal(stored['state:mdpi'].connected, false);
  assert.equal(stored.platforms.mdpi.status, 'disabled');
  assert.deepEqual(stored.items, {});
  assert.deepEqual(stored.reviews[susy], previous);
  read.mock.restore();
  assert.deepEqual(await send('session', { id: 'mdpi', retryReviewCleanup: true }), { ok: true });
  assert.deepEqual(stored.reviews, { [front]: previous });
});

for (const platform of ['frontiers', 'mdpi', 'web', 'em']) test(platform + ' 补充警告不延长作者查询周期，主查询失败仍退避', async t => {
  const { replies, ctx, calls } = fixture(t);
  const id = platform === 'em' ? 'web' : platform;
  const original = ADAPTERS.splice(0, ADAPTERS.length, byId[id]);
  t.after(() => ADAPTERS.splice(0, ADAPTERS.length, ...original));
  t.mock.method(console, 'log', () => {});
  const interval = stored.settings.interval = platform === 'mdpi' ? 30 : 10;
  const page = site => ({ site, journal: site, url: 'https://' + site + '/userInfo/common/userMain' });
  const site = 'editorialmanager.com/demo';
  stored['state:' + id] = id !== 'web' ? { connected: true } : { pages: platform === 'em'
    ? { [site]: { site, journal: 'Demo', url: 'https://www.editorialmanager.com/demo/' } }
    : { 'a.example.org': page('a.example.org'), 'b.example.org': page('b.example.org') } };
  replies.set(projects, data(author, { assignmentType: 'unknown' }));
  replies.set(status, { text: 'unexpected' });
  const run = byId[id].run;
  let broken = false, empty = false;
  t.mock.method(byId[id], 'run', async runtime => {
    if (broken) return { items: [], warnings: ['主列表缺行'], supplementalWarnings: ['补查失败'] };
    return run.call(byId[id], { ...runtime, extract: ctx.extract, request: async url => {
      if (id !== 'web') return ctx.request(url);
      calls.push(url);
      const rows = url.includes('handlingManuList') && !(empty && url.includes('a.example')) ? [{ manuId: 1, manuNumber: 'MS-1', phaseName: '外审' }] : [];
      const text = platform === 'em' ? url.includes('AuthorMainMenu') ? '<h1>Author Main Menu</h1><a href="active.asp">Submissions Being Processed (0)</a><a href="decided.asp">Submissions with a Decision (0)</a>' : '<input type=password>'
        : url.includes('acceptedgManuList') && url.includes('a.example') ? '<html>error</html>' : JSON.stringify({ rows, total: rows.length, code: 200 });
      return { url, ok: true, status: 200, text };
    } });
  });
  await runPlatform(id);
  const p = stored.platforms[id];
  assert.match(p.message, /审稿|已录用/);
  assert.equal(p.status, 'partial');
  if (platform !== 'web') assert.equal(p.reviewChecks[platform === 'em' ? site : platform === 'frontiers' ? front : susy], false);
  if (platform === 'web') assert.equal(p.count, 2);
  const due = async () => {
    stored.platforms[id].lastRunAt = Date.now() - (interval + 3) * 60000;
    await runDue();
    while (busy().length) await new Promise(setImmediate);
  };
  const before = calls.length;
  await due();
  assert.ok(calls.length > before);
  if (platform === 'web') {
    empty = true;
    await runPlatform(id);
    const a = stored['state:web'].pages['a.example.org'];
    assert.deepEqual([a.status, a.count], ['error', 1]);
    const mark = calls.length;
    await due();
    assert.ok(calls.slice(mark).some(url => url.includes('b.example')));
  }
  broken = true;
  await runPlatform(id);
  assert.match(stored.platforms[id].message, /主列表缺行/);
  const checks = byId[id].run.mock.callCount();
  await due();
  assert.equal(byId[id].run.mock.callCount(), checks);
});

test('审稿结果按来源单独记录，Frontiers 主查询失败不能沿用前次成功标记', async t => {
  t.mock.method(console, 'log', () => {});
  stored.settings = { reviews: true };
  stored['state:frontiers'] = { connected: true };
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ total: 2, items: [author, review] }));
  await runPlatform('frontiers');
  assert.equal(stored.platforms.frontiers.reviewChecks[front], true);
  const cached = stored.reviews[front];
  fetch.mock.mockImplementation(async () => new Response('bad', { status: 200 }));
  await runPlatform('frontiers');
  assert.equal(stored.platforms.frontiers.reviewChecks[front], false);
  assert.deepEqual(stored.reviews[front], cached);
  fetch.mock.mockImplementation(async () => Response.json({ total: 1, items: [] }));
  for (const reviews of [false, true]) {
    stored.settings.reviews = reviews;
    stored.platforms.frontiers.lastOkAt = 123;
    await runPlatform('frontiers');
    const p = stored.platforms.frontiers;
    assert.deepEqual([p.status, p.count, p.lastOkAt], ['error', 1, 123]);
    assert.match(p.message, /项目列表不完整/);
    if (reviews) assert.equal(p.reviewChecks[front], false);
    assert.deepEqual(stored.reviews[front], cached);
  }
});

test('Frontiers 同一次列表查询分开投稿和审稿，排除已结束、编辑和草稿，区分邀请和再审', async t => {
  const { calls, replies, ctx } = fixture(t);
  replies.set(projects, data(author, review, { ...review, manuscriptId: 102, stage: 'inInteractiveReview', dueDate: '2027-03-04' },
    { ...review, manuscriptId: 103, reviewAssignamentStatus: 'Invited', dueDate: null },
    { ...review, filterLabel: 'completed', stage: 'rejected' }, { assignmentType: 'editing' }, { assignmentType: 'draftSubmission' }));
  const result = await frontiers.run(ctx);
  assert.deepEqual(calls, [projects]);
  assert.deepEqual(result.items.map(i => i.manuscriptId), ['2']);
  assert.deepEqual(rows().map(r => [r.id, r.journal, r.label, r.revision]), [
    ['102', 'Journal A', '逾期 1 天', true], ['101', 'Journal A', '还剩 3 天', false], ['103', 'Journal A', '待回复', false]]);
  assert.ok(rows().every(r => r.url === frontiers.openUrl));
  assert.doesNotMatch(JSON.stringify(stored.reviews), /Private title/);
});

test('Frontiers 登录过期、结构异常和列表不全时保留旧任务，确认没有当前审稿才清空', async t => {
  const { ctx, replies } = fixture(t);
  stored.reviews = { [front]: previous };
  replies.set(projects, { status: 401 });
  await assert.rejects(frontiers.run(ctx), { code: 'need-human' });
  assert.deepEqual(stored.reviews[front], previous);
  for (const response of [data({ ...review, dueDate: 'unknown' }), data({ ...review, manuscriptId: null }),
    data({ ...review, filterLabel: 'other' }), data({}), data(review, review)]) {
    replies.set(projects, response);
    assert.match((await frontiers.run(ctx)).supplementalWarnings.join(''), /审稿/);
    assert.deepEqual(stored.reviews[front], previous);
  }
  replies.set(projects, { text: JSON.stringify({ total: 2, items: [author] }) });
  const partial = await frontiers.run(ctx);
  assert.deepEqual(partial.items.map(it => it.manuscriptId), ['2']);
  assert.match(partial.warnings.join(''), /项目列表不完整/);
  assert.deepEqual(stored.reviews[front], previous);
  replies.set(projects, data(author, { ...review, filterLabel: 'completed' }));
  await frontiers.run(ctx);
  assert.deepEqual(stored.reviews[front].tasks, []);
});

const pending = (count, table = '') => `<div id="maincol"><h1>Reviews</h1>
  <a>Pending (${count})</a> | <a>Finished (3)</a> | <a>Declined (0)</a>${table}</div>`;
const table = `<table><tr><th>Manuscript-ID</th><th>Journal</th><th>Title</th><th>Invited Date</th>
  <th>Manuscript Status</th><th>Due Date</th><th>Round</th><th>Action</th></tr>
  <tr><td>test-123456</td><td>Test</td><td>Private title</td><td>2027-03-01</td><td>Under review</td>
    <td>2027-03-08</td><td>1</td><td><a href="/submit/private">Submit Review</a></td></tr>
  <tr><td>test-123457</td><td>Test</td><td>Second</td><td></td><td>Under review</td>
    <td>06-Mar-2027</td><td>2</td><td>Review revised manuscript</td></tr>
  <tr><td>test-123458</td><td>Test</td><td>Third</td><td></td><td>Invited</td>
    <td></td><td></td><td><button>Accept</button><button>Decline</button></td></tr></table>`;

test('MDPI 只读 Pending，按表头区分邀请日期和截止日，链接不带审稿操作', async t => {
  const { calls, replies, ctx } = fixture(t);
  replies.set(status, { text: pending(3, table) });
  assert.deepEqual((await mdpi.run(ctx)).items, []);
  assert.deepEqual(calls.filter(url => url.includes('/reviewer/')), [status]);
  assert.deepEqual(rows().map(r => [r.id, r.journal, r.label, r.revision]), [
    ['test-123457', 'Test', '还剩 1 天', true], ['test-123456', 'Test', '还剩 3 天', false], ['test-123458', 'Test', '待回复', false]]);
  assert.ok(rows().every(r => r.url === status));
  assert.doesNotMatch(JSON.stringify(stored.reviews), /Private title|submit\/private/);
  const days = table.replace('Due Date', 'Days Left').replace('2027-03-08', '3').replace('06-Mar-2027', '1');
  replies.set(status, { text: pending(3, days) });
  await mdpi.run(ctx);
  assert.deepEqual(reviewRows(stored.reviews).map(r => r.label), ['还剩 1 天', '还剩 3 天', '待回复']);
});

test('MDPI 登录过期、误入历史页、缺行、错列和日期异常均保留旧任务，Pending (0) 才清空', async t => {
  const { replies, ctx } = fixture(t);
  stored.reviews = { [susy]: previous };
  for (const response of [{ status: 401, ok: false }, { url: 'https://auth.mdpi.com/login', text: pending(0) },
    { text: '<input type=password>' + pending(0) }, { url: status + '/finished', text: pending(0) },
    { text: pending(4, table) }, { text: pending(0, table) }, { text: pending(3, table.replace('Due Date', 'Updated')) },
    { text: pending(3, table.replace('06-Mar-2027', 'bad')) }, { text: '<h1>Reviews</h1>' }]) {
    replies.set(status, response);
    const result = await mdpi.run(ctx);
    assert.match(result.supplementalWarnings.join(''), /审稿/);
    assert.deepEqual(stored.reviews[susy], previous);
  }
  replies.set(status, { text: pending(0) });
  await mdpi.run(ctx);
  assert.deepEqual(stored.reviews[susy].tasks, []);
});

test('MDPI 同网址选中历史标签不覆盖任务，分区只取 Pending', async t => {
  const { replies, ctx } = fixture(t);
  stored.reviews = { [susy]: previous };
  for (const marker of ['class="active"', 'aria-current="page"', 'aria-selected="true"']) {
    replies.set(status, { text: pending(3, table).replace('<a>Finished', '<a ' + marker + '>Finished') });
    await mdpi.run(ctx);
    assert.deepEqual(stored.reviews[susy], previous);
  }
  const panels = '<div id="pending">' + table + '</div><div id="finished">' + table.replaceAll('test-', 'old-') + '</div>';
  replies.set(status, { text: pending(3, panels).replace('<a>Pending', '<a href="#pending">Pending') });
  await mdpi.run(ctx);
  assert.deepEqual(stored.reviews[susy].tasks.map(task => task.id), ['test-123456', 'test-123457', 'test-123458']);
});

test('MDPI 作者 Pending review 仍在预检，Under review 才是同行评审，保留原文', () => {
  for (const [status, stage] of [['Pending review', 'submitted'], ['Under review', 'reviewing'], ['Accepted', 'accepted']]) {
    const item = mdpiItem({ ms_id: 'test-123456', status });
    const [resolved] = resolveItems({ [item.key]: item });
    assert.deepEqual([resolved.status, resolved.stage], [status, stage]);
  }
  assert.equal(stageOf('Pending review', null, 'web'), 'reviewing');
});

test('Frontiers 混合看板根页和 overview 的反馈只留标签结构', () => {
  const page = doc('<h2>A review of synthetic observations</h2><a href="/review/short">EX-12</a><button>Review</button>');
  for (const path of ['/', '/?tab=review', '/#review', '/overview']) {
    const summary = pageSummary(page, 'https://' + front + path);
    assert.match(summary.outline, /h2/);
    assert.doesNotMatch(JSON.stringify(summary), /observations|EX-12|short|Review/);
  }
});

test('关闭审稿不加请求、不写缓存，断开只清本平台，审稿页诊断不带稿号', async t => {
  const { calls, replies, ctx } = fixture(t);
  ctx.settings.reviews = false;
  replies.set(projects, data(review));
  await frontiers.run(ctx);
  await mdpi.run(ctx);
  assert.equal(calls.includes(status), false);
  assert.equal(stored.reviews, undefined);
  stored.settings.reviews = true;
  stored.reviews = { [front]: previous, [susy]: previous, demo: previous };
  for (const id of ['frontiers', 'mdpi']) assert.ok((await send('session', { id, connect: false })).ok);
  assert.deepEqual(Object.keys(stored.reviews), ['demo']);
  for (const url of [status + '/test-123456', frontiers.openUrl, 'https://review.frontiersin.org/review/test-123456/1/2'])
    assert.doesNotMatch(JSON.stringify(pageSummary(doc(table), url)), /test-123456|private/i);
});

test('EM 两次保存合并只查两刊，保留其他刊审稿结果和常规时钟；合入全量时查全部', async t => {
  fixture(t);
  t.mock.method(console, 'log', () => {});
  const seen = [];
  stored.platforms = { web: { lastRunAt: 123, reviewChecks: { other: true } } };
  t.mock.method(byId.web, 'enabled', async () => true);
  t.mock.method(byId.web, 'run', async ctx => {
    seen.push(ctx.webSites ? [...ctx.webSites] : 'all');
    return { items: [] };
  });
  const a = { webSite: 'editorialmanager.com/a' }, b = { webSite: 'editorialmanager.com/b' };
  await Promise.all([enqueue('web', a), enqueue('web', b)]);
  assert.deepEqual(seen, [[a.webSite, b.webSite]]);
  assert.equal(stored.platforms.web.regularAt, 123);
  assert.equal(stored.platforms.web.reviewChecks.other, true);
  await Promise.all([enqueue('web', a), enqueue('web')]);
  assert.deepEqual(seen, [[a.webSite, b.webSite], 'all']);
  assert.equal(stored.platforms.web.regularAt, null);
});

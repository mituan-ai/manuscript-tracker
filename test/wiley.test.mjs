// Wiley 适配器 run() 对各种响应的分类（模拟 fetch 与 chrome）。真实行为：没登录时 cards 302 到同源的 /dashboard/error。
import test from 'node:test';
import assert from 'node:assert/strict';
import { stageOf } from '../lib/normalize.js';
import { response } from './helpers/fake.mjs';
import { request } from '../lib/http.js';
import { applyResults } from '../lib/store.js';
import { prepareItems } from '../lib/view.js';

const { wileyItems, default: wiley } = await import('../adapters/wiley.js');

const ctx = { request, log: () => {}, alive: () => true, known: async () => [], getCred: async () => null, getState: async () => ({}), signIn: async () => null };
function respond(url, status, body, type = 'application/json') {
  globalThis.fetch = async () => response(url, status, body, type);
}
const CARDS = 'https://authors.wiley.com/dashboard/api/v2/cards';
const card = { submissionId: 's1', journalId: 'j', manuscriptId: 'advs.1', cardState: { name: 'Submitted', status: 'InProgress' }, title: { text: 'T', variables: [] }, dates: [] };

for (const [name, url, status, body, code] of [
  ['没登录（转到同源错误页）→ 需要登录', 'https://authors.wiley.com/dashboard/error', 200, '<html></html>', 'need-human'],
  ['被转到别的网站 → 格式不对，不当成没登录', 'https://wiley.scienceconnect.io/login', 403, '', 'parse-error'],
]) {
  test('Wiley：' + name, async () => {
    respond(url, status, body, 'text/html');
    await assert.rejects(wiley.run(ctx), e => e.code === code);
  });
}

test('Wiley：错误页上的 503 是暂时故障，不是没登录', async () => {
  respond('https://authors.wiley.com/dashboard/error', 503, '');
  await assert.rejects(wiley.run(ctx), (e) => !e.code && /503/.test(e.message));
});

test('Wiley：部分返回只提示来源不全，读取失败不判断缺稿', async () => {
  const partial = { ...ctx, known: async () => assert.fail('未读全时不比较历史稿件') };
  for (const [status, fields] of [[206, { affectedSystem: 'AS' }], [206, {}], [200, { affectedSystem: ['AS'] }], [200, { errorMessage: 'error' }]]) {
    respond(CARDS, status, JSON.stringify({ content: [card], ...fields }));
    const r = await wiley.run(partial);
    assert.deepEqual(r.items.map((i) => i.key), ['wiley:s1']);
    assert.equal(r.warnings.length, 1);
    assert.match(r.warnings[0], /一部分稿件暂时没取到/);
  }
  respond(CARDS, 200, '{}');
  await assert.rejects(wiley.run(partial), { code: 'parse-error' });
  respond(CARDS, 200, JSON.stringify({ content: [card], journalInfoList: [], affectedSystem: [], errorMessage: null }));
  assert.deepEqual((await wiley.run(ctx)).warnings, []);
});

test('Wiley：完整看板从两篇变为一篇，提示缺稿并保留旧记录，重新读到大修才更新', async (t) => {
  const db = { items: {} };
  chrome.storage = { local: { get: async () => structuredClone(db), set: async (data) => Object.assign(db, data) } };
  t.after(() => { delete chrome.storage; });
  const read = async (content) => {
    respond(CARDS, 200, JSON.stringify({ content }));
    const r = await wiley.run({ ...ctx, known: async () => Object.values(db.items) });
    await applyResults(r.items, { firstRun: false });
    return r;
  };
  const active = { ...card, cardState: { name: 'Under Review' } };
  const ended = { ...card, submissionId: 's2', manuscriptId: 'advs.2', cardState: { name: 'Rejected' } };
  assert.deepEqual((await read([active, ended])).warnings, []);
  const previous = structuredClone(db.items['wiley:s1']);
  const r = await read([ended]);
  assert.deepEqual(r.items.map(i => i.key), ['wiley:s2']);
  assert.deepEqual(db.items['wiley:s1'], previous);
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /网站上没找到 1 篇进行中的稿件/);
  assert.deepEqual((await read([{ ...active, cardState: { name: 'Major Revision' } }])).warnings, []);
  assert.equal(stageOf(db.items['wiley:s1'].status, undefined, 'wiley'), 'revision');
});

test('Wiley 同刊同版只显示 ScholarOne 的大修，看板后续变为 Submitted 也不倒退', async (t) => {
  const { authorItems } = await import('../adapters/scholarone.js');
  const db = { items: {} };
  chrome.storage = { local: { get: async () => structuredClone(db), set: async (data) => Object.assign(db, data) } };
  t.after(() => { delete chrome.storage; });
  const venue = 'Journal of Examples', id = 'EX-26-00123.R1';
  const [s1] = authorItems('examples', venue, [{ id, status: 'Major Revision' }]);
  const dashboard = (name) => wileyItems({
    journalInfoList: [{ journalId: 'j', publicationName: venue }],
    content: [{ ...card, manuscriptId: id.toLowerCase(), cardState: { name } }],
  })[0];
  const shown = () => prepareItems(db.items).map(i => [i.platform, i.status, i.stage]);
  const submitted = dashboard('Submitted');
  for (const rows of [[dashboard('Under Review'), s1], [s1, dashboard('Under Review')]]) {
    db.items = {};
    for (const row of rows) await applyResults([row], { firstRun: true });
    await applyResults([submitted], { firstRun: false });
    assert.equal(db.items[submitted.key].status, 'Submitted');
    assert.deepEqual(shown(), [['scholarone', 'Major Revision', 'revision']]);
  }
  delete db.items[s1.key];
  assert.deepEqual(shown(), [['wiley', 'Submitted', 'submitted']]);
});

test('Wiley 修订号旁有空白仍只显示同版 ScholarOne，不合并不同修订号', () => {
  const w = { platform: 'wiley', venue: 'Journal of Examples', manuscriptId: ' EX-26-00123.r1 ', status: 'Submitted' };
  const s = { ...w, platform: 'scholarone', site: 'examples', manuscriptId: 'EX-26-00123.R1', status: 'Major Revision' };
  assert.deepEqual(prepareItems({ w, s }).map(it => it.key), ['s']);
  assert.equal(prepareItems({ w, s: { ...s, manuscriptId: 'EX-26-00123.R2' } }).length, 2);
});

test('Wiley 同题但不同刊、缺刊名、缺稿号或完整稿号不同，保留两行', () => {
  const w = { platform: 'wiley', title: 'Synthetic study', venue: 'Journal of Examples', manuscriptId: 'EX-26-00123', status: 'Submitted' };
  const s = { ...w, platform: 'scholarone', site: 'examples', status: 'Major Revision' };
  for (const patch of [
    { venue: 'Other Journal' }, { venue: '' }, { manuscriptId: '' }, { manuscriptId: 'EX-26-00124' },
    { manuscriptId: 'EX-26-00123.R1' }, { manuscriptId: 'EX-26-00123.R0' },
  ]) {
    assert.deepEqual(prepareItems({ w, s: { ...s, ...patch } }).map(i => i.key), ['w', 's']);
  }
  assert.equal(prepareItems({ w: { ...w, venue: 'Wiley' }, s: { ...s, venue: 'Wiley' } }).length, 2);
});

test('Wiley：空看板只提示进行中的稿件，手动结束和 Closed 不计，卡片无法辨认时不报缺稿', async () => {
  const active = { platform: 'wiley', key: 'wiley:s1', status: 'Under Review' };
  const ended = [{ ...active, key: 'wiley:s2', status: 'Closed' },
    { ...active, key: 'wiley:s3', manualEnd: { status: active.status, stage: 'expired' } }];
  const read = async (content, known) => {
    respond(CARDS, 200, JSON.stringify({ content }));
    return wiley.run({ ...ctx, known: async () => known });
  };
  assert.deepEqual((await read([], ended)).warnings, []);
  assert.match((await read([], [active, ...ended])).warnings[0], /没找到 1 篇/);
  assert.deepEqual((await read([{}], [active])).warnings, []);
  assert.deepEqual((await read([{ ...card, cardState: { name: 'Draft' } }], [active])).warnings, []);
});

test('Wiley：没登录 → 在窗口里自动登录，登上后用新会话读到的稿件', async () => {
  respond('https://authors.wiley.com/dashboard/error', 200, '<html></html>', 'text/html');
  let opts = null;
  const signIn = async (o) => {
    opts = o;
    return { r: { status: 200 }, j: { content: [card], journalInfoList: [] } };
  };
  const r = await wiley.run({ ...ctx, signIn });
  assert.equal(opts.credId, 'wiley');
  assert.ok(opts.ready(null, { url: 'https://authors.wiley.com/dashboard' }));
  assert.ok(!opts.ready(null, { url: 'https://authors.wiley.com/dashboard/error' }));
  assert.ok(!opts.ready(null, { url: 'https://wiley.scienceconnect.io/login' }));
  assert.equal(r.items.length, 1);
});

test('Wiley：没有 Wiley 密码、你用 ORCID 登录过 → 用 ORCID 账号在窗口里登录', async () => {
  globalThis.fetch = async (url) => response('https://authors.wiley.com/dashboard/error', 200, '<html></html>');
  let opts = null;
  const c = { ...ctx, getCred: async (id) => (id === 'orcid' ? { id, savedAt: 1, username: 'u', password: 'p' } : null), getState: async (id) => (id === 'orcid' ? { usedBy: { wiley: 1 } } : {}), signIn: async (o) => ((opts = o), null) };
  await assert.rejects(wiley.run(c), (e) => e.code === 'need-human');
  assert.equal(opts.credId, 'orcid');
  assert.equal(opts.orcid, 'wiley');
});

// 结构照 2026-12 真实 cards 接口的返回（草稿那张原样，在审那张按看板截图虚构）
const wileyCard = (o) => ({
  submissionId: 'sub-1', journalId: 'j-advs', manuscriptId: null, sourceSystem: 'rex', modifiedAt: '2026-12-05T04:22:44.142Z',
  title: { format: 'text/markdown', text: 'A Synthetic Paper', variables: [{ name: 'url', type: 'link', value: 'https://submission.wiley.com/submission/submissionBoard/sub-1' }] },
  cardState: { name: 'Draft', status: 'InProgress' },
  metaData: { articleDisplayType: 'Research Article' },
  dates: [{ label: 'Started', dateValue: { text: '{{date}}', variables: [{ name: 'date', type: 'date-time', value: '2026-12-05T04:22:44.142Z' }] } }],
  ...o,
});

test('Wiley：看板卡片 → 稿件，草稿不追踪（虚构数据）', () => {
  const items = wileyItems({
    journalInfoList: [{ journalId: 'j-advs', publicationName: 'Advanced Science' }, { journalId: 'j-lpor', publicationName: 'Laser & Photonics Reviews' }],
    content: [
      wileyCard({}),
      wileyCard({
        submissionId: 'sub-2', journalId: 'j-lpor', manuscriptId: 'lpor.202612345',
        cardState: { name: 'Editor Assignment in Progress', status: 'InProgress' },
        dates: [
          { label: 'Submitted', dateValue: { variables: [{ type: 'date-time', value: '2026-11-20T08:00:00Z' }] } },
          { label: 'Revised', dateValue: { variables: [{ type: 'date-time', value: '2026-12-01T08:00:00Z' }] } },
        ],
      }),
      wileyCard({ submissionId: 'sub-3', manuscriptId: 'advs.1', title: { text: 'x', variables: [{ type: 'link', value: 'https://evil.example.com/' }] }, cardState: { name: 'Submitted', status: 'InProgress' } }),
    ],
  });
  assert.equal(items.length, 2);
  const [lpr, advs] = items;
  assert.equal(lpr.key, 'wiley:sub-2'); // 稿号可能晚出现，键用不变的 submissionId
  assert.equal(lpr.manuscriptId, 'lpor.202612345');
  assert.equal(lpr.venue, 'Laser & Photonics Reviews');
  assert.equal(stageOf(lpr.status), 'editor');
  assert.equal(new Date(lpr.submittedAt).toISOString(), '2026-11-20T08:00:00.000Z');
  assert.equal(lpr.extra.revisedAt, Date.parse('2026-12-01T08:00:00Z'));
  assert.equal(lpr.url, 'https://submission.wiley.com/submission/submissionBoard/sub-1');
  assert.equal(advs.url, 'https://authors.wiley.com/dashboard');
});

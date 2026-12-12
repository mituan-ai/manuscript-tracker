// Wiley 适配器 run() 对各种响应的分类（模拟 fetch 与 chrome）。真实行为：没登录时 cards 302 到同源的 /dashboard/error。
import test from 'node:test';
import assert from 'node:assert/strict';
import { response } from './fake.mjs';
import { request } from '../lib/http.js';

const { default: wiley } = await import('../adapters/wiley.js');

const ctx = { request, log: () => {}, alive: () => true, getCred: async () => null, signIn: async () => null };
function respond(url, status, body, type = 'application/json') {
  globalThis.fetch = async () => response(url, status, body, type);
}
const CARDS = 'https://authors.wiley.com/dashboard/api/v2/cards';
const card = { submissionId: 's1', journalId: 'j', manuscriptId: 'advs.1', cardState: { name: 'Submitted', status: 'InProgress' }, title: { text: 'T', variables: [] }, dates: [] };

test('Wiley：没登录（转到同源错误页）→ 需要登录', async () => {
  respond('https://authors.wiley.com/dashboard/error', 200, '<html></html>', 'text/html');
  await assert.rejects(wiley.run(ctx), (e) => e.code === 'need-human');
});

test('Wiley：错误页上的 503 是暂时故障，不是没登录', async () => {
  respond('https://authors.wiley.com/dashboard/error', 503, '');
  await assert.rejects(wiley.run(ctx), (e) => !e.code && /503/.test(e.message));
});

test('Wiley：被转到别的网站 → 格式不对，不当成没登录', async () => {
  respond('https://wiley.scienceconnect.io/login', 403, '', 'text/html');
  await assert.rejects(wiley.run(ctx), (e) => e.code === 'parse-error');
});

test('Wiley：206 部分结果 → 照常更新并提示；正常结果没有提示', async () => {
  respond(CARDS, 206, JSON.stringify({ content: [card], journalInfoList: [], affectedSystem: 'AS' }));
  const r = await wiley.run(ctx);
  assert.deepEqual(r.items.map((i) => i.key), ['wiley:s1']);
  assert.equal(r.warnings.length, 1);
  respond(CARDS, 200, JSON.stringify({ content: [card], journalInfoList: [], affectedSystem: [], errorMessage: null }));
  assert.deepEqual((await wiley.run(ctx)).warnings, []);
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

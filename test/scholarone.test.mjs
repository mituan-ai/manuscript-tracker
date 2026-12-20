// 用虚构页面验证三种读取路径共用的成功判定，不登录真实平台。
import test from 'node:test';
import assert from 'node:assert/strict';
import './fake.mjs';
import { onWorkerPage } from '../lib/worker.js';
import scholarone from '../adapters/scholarone.js';

test('ScholarOne 窗口读到稿件，另一期刊缺账号，保留成功项并提示部分失败', async () => {
  chrome.windows = {
    create: async ({ url }) => {
      setTimeout(() => onWorkerPage(10, { kind: 'dashboard', url, html: '' }), 1);
      return { id: 20, tabs: [{ id: 10 }] };
    },
    remove: async () => {},
  };
  chrome.tabs = { get: async () => ({}) };
  const ctx = {
    settings: { scholaroneSites: ['a', 'b'] }, getState: async () => ({}),
    getCred: async (id) => id === 'scholarone:a' ? { id, savedAt: 1 } : null,
    alive: () => true, log: () => {}, updateState: async (fn) => fn({}),
    request: async () => { throw Object.assign(new Error('test'), { code: 'blocked' }); },
    extract: async () => ({ kind: 'dashboard', journal: 'Example', queues: [], rows: [{ id: 'A-123', status: 'Under Review' }] }),
  };
  const result = await scholarone.run(ctx);
  assert.deepEqual(result.items.map((it) => it.manuscriptId), ['A-123']);
  assert.equal(result.warnings.length, 1);
});

// 你正在用 ScholarOne：有令牌的期刊照查，要登录的期刊不打开登录页（会把你登出），稍后再查
test('ScholarOne 使用中：用令牌查询，不登录', async () => {
  chrome.tabs = { query: async () => [{ id: 1, lastAccessed: Date.now() }] };
  chrome.windows = { getLastFocused: async () => null };
  const urls = [];
  const ctx = {
    settings: { scholaroneSites: ['a', 'b'], pauseWhenActiveMinutes: 10 },
    getState: async () => ({ tokens: { a: { pairs: [['X', '1']], roleId: 'r' } } }),
    getCred: async (id) => ({ id, savedAt: 1 }),
    alive: () => true, log: () => {}, updateState: async (fn) => fn({}),
    request: async (url, opts) => { urls.push(new URLSearchParams(opts?.form).get('NEXT_PAGE')); return { text: '', url }; },
    extract: async () => ({ kind: 'dashboard', journal: 'A', queues: [], rows: [{ id: 'A-1', status: 'Under Review' }], pairs: [], roleId: 'r' }),
  };
  const result = await scholarone.run(ctx);
  assert.deepEqual(result.items.map((it) => it.manuscriptId), ['A-1']);
  assert.ok(!urls.includes('LOGIN'));
  assert.equal(result.retryLater, true);
  assert.equal(result.warnings.length, 1);

  // 所有期刊都要登录：整轮稍后再查
  ctx.getState = async () => ({});
  urls.length = 0;
  assert.equal((await scholarone.run(ctx)).skipped, true);
  assert.deepEqual(urls, []);
});

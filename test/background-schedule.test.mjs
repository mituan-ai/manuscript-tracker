// 验证周期闹钟、到期判断、失败退避和重复调度。
import test from 'node:test';
import assert from 'node:assert/strict';
import rex from '../adapters/rex.js';
import { events, stored } from './helpers/background.mjs';
import { pair } from '../lib/i18n.js';
import { ADAPTERS } from '../lib/platforms.js';
import { busy } from '../lib/checks.js';

test('查询日志：定时、启动和安装原因按中英文记录，单语原因不混入英文', async t => {
  t.mock.method(console, 'log', () => {});
  const original = ADAPTERS.splice(0, ADAPTERS.length, rex);
  t.after(() => ADAPTERS.splice(0, ADAPTERS.length, ...original));
  t.mock.method(rex, 'enabled', async () => true);
  t.mock.method(rex, 'run', async () => ({ items: [] }));
  for (const name of ['tick', 'startup', 'installed']) {
    stored.platforms = {};
    events.alarm({ name });
    await new Promise(setImmediate);
    assert.deepEqual(busy(), []);
  }
  await tracker.enqueue('rex', { reason: '连接测试站' });
  assert.deepEqual(stored.logs.map(l => pair(l.msg)).filter(([zh]) => zh.startsWith('开始查询')), [
    ['开始查询（定时）', 'Starting check (scheduled)'],
    ['开始查询（浏览器启动）', 'Starting check (browser startup)'],
    ['开始查询（安装或更新）', 'Starting check (install or update)'],
    ['开始查询（连接测试站）', 'Starting check'],
  ]);
});

test('查询频率：启动替换旧周期闹钟，切档只在周期变化时重设，丢失时补建', async (t) => {
  let tick = { periodInMinutes: 10 };
  const periods = [];
  t.mock.method(chrome.alarms, 'get', async () => tick);
  t.mock.method(chrome.alarms, 'create', (name, options) => {
    if (name !== 'tick') return;
    tick = options;
    periods.push(tick.periodInMinutes);
  });
  const change = async (interval) => {
    const oldValue = stored.settings;
    stored.settings = { interval };
    await events.changed({ settings: { oldValue, newValue: stored.settings } });
  };
  stored.settings = { interval: 10 };
  await events.startup();
  assert.deepEqual(periods, [1]);
  await change(30);
  await events.startup();
  assert.deepEqual(periods, [1]);
  await change(240);
  await change(10);
  tick = undefined;
  await events.startup();
  assert.deepEqual(periods, [1, 10, 1, 1]);
});

// 用未配置的适配器观测是否到期，不发请求。等队尾的 web 跑完再读调用次数。
function dueProbe(t) {
  const now = Date.UTC(2026, 0, 1);
  t.mock.timers.enable({ apis: ['Date'], now });
  const enabled = t.mock.method(rex, 'enabled', async () => false);
  const random = t.mock.method(Math, 'random');
  return async (interval, elapsed, draw, status = {}) => {
    stored.settings = { interval };
    stored.platforms = { rex: { status: 'ok', lastRunAt: now - elapsed * 60000, ...status } };
    random.mock.mockImplementation(() => draw);
    enabled.mock.resetCalls();
    await tracker.runDue();
    await tracker.enqueue('web');
    return enabled.mock.callCount();
  };
}

test('查询频率：分钟档不提前，到期最迟再等一个 tick，小时档保留正负 10% 抖动', async (t) => {
  const due = dueProbe(t);
  for (const [interval, latest] of [[10, 11], [30, 32]]) {
    assert.equal(await due(interval, interval - 0.01, 0), 0);
    assert.equal(await due(interval, interval, 0), 1);
    assert.equal(await due(interval, interval, 0.999), 0);
    assert.equal(await due(interval, latest, 0.999), 1);
  }
  for (const interval of [60, 240, 720]) {
    assert.equal(await due(interval, interval * 0.9, 0), 1);
    assert.equal(await due(interval, interval, 0.999), 0);
    assert.equal(await due(interval, interval * 1.1, 0.999), 1);
  }
});

test('查询频率：分钟档失败退避，保留指定重试时间、人工处理冷却和错密停用', async (t) => {
  const due = dueProbe(t);
  for (const status of ['error', 'need-credential', 'parse-error', 'link-expired', 'partial']) {
    assert.equal(await due(10, 12, 0, { status }), 0, status);
    assert.equal(await due(30, 33, 0, { status }), 0, status);
    assert.equal(await due(10, 60, 0, { status }), 1, status);
    assert.equal(await due(240, 60, 0, { status }), 0, status);
  }
  assert.equal(await due(10, 12, 0, { retryAt: Date.now() + 1 }), 0);
  assert.equal(await due(10, 15, 0, { status: 'partial', retryAt: Date.now() }), 1);
  for (const status of ['blocked', 'need-human']) {
    assert.equal(await due(10, 719, 0, { status, retryAt: Date.now() }), 0);
    assert.equal(await due(10, 720, 0, { status }), 1);
  }
  assert.equal(await due(10, 1440, 0, { status: 'auth-rejected', rejectedStamp: '' }), 0);
});

test('查询频率：上一轮还没结束时，定时闹钟不再给同一平台排队', async (t) => {
  stored.settings = { interval: 10 };
  const enabled = t.mock.method(rex, 'enabled', async () => false);
  enabled.mock.mockImplementationOnce(async () => { await tracker.runDue(); return false; });
  await tracker.enqueue('rex', { scheduled: true });
  await tracker.enqueue('web');
  assert.equal(enabled.mock.callCount(), 1);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { openWorker, waitWorker, handedTab, closeHandedTab, closeWorker, isWorkerTab, signInTab, fetchViaTab, readDashboardTab } from '../lib/worker.js';
import { fetchTabPage } from '../adapters/session.js';

const home = 'https://simax.siam.org/cgi-bin/main.plex?form_type=home';
const simax = { platform: 'aip', site: 'simax.siam.org', label: 'SIMAX', url: home };
const acs = { platform: 'acs', label: 'ACS', url: 'https://login.acs.org/u/login?token=secret' };
const normal = { id: 1, type: 'normal', incognito: false };
const popup = { id: 2, type: 'popup' };
const incognito = { id: 3, type: 'normal', incognito: true };

function setup(windows = [normal]) {
  const state = {};
  const tabs = new Map();
  const opened = [], created = [], removed = [];
  function add(opts) {
    const tab = { id: 10 + opened.length, status: 'complete', ...opts };
    opened.push(opts);
    tabs.set(tab.id, tab);
    return tab;
  }
  globalThis.chrome = {
    storage: { session: {
      get: async () => structuredClone(state),
      set: async (patch) => Object.assign(state, structuredClone(patch)),
    } },
    windows: {
      getLastFocused: async () => {
        if (!windows.length) throw new Error('No windows');
        return windows.at(-1);
      },
      getAll: async () => windows,
      create: async (opts) => {
        created.push(opts);
        return { id: 5, tabs: [add({ windowId: 5, url: opts.url, active: true })] };
      },
    },
    tabs: {
      create: async (opts) => add(opts),
      get: async (id) => tabs.get(id),
      remove: async (id) => { removed.push(id); tabs.delete(id); },
    },
  };
  return { state, tabs, opened, created, removed };
}

async function timeout(options = simax) {
  const w = await openWorker(options);
  await assert.rejects(waitWorker(w, () => null, 0), { code: 'need-human', tabId: w.tabId });
  assert.equal(isWorkerTab(w.tabId), false);
  return w;
}

test('优先使用最近的普通窗口，最小化也不还原，跳过弹出窗口和无痕窗口', async () => {
  const minimized = { ...normal, id: 4, state: 'minimized' };
  for (const [windows, windowId] of [[[normal, minimized], 4], [[popup, normal, incognito], 1], [[incognito, normal, popup], 1]]) {
    const { tabs, opened, created, removed } = setup(windows);
    tabs.set(99, { id: 99, windowId, active: true });
    const w = await openWorker(simax);
    assert.deepEqual(opened, [{ windowId, url: home, active: false }]);
    assert.deepEqual(created, []);
    await closeWorker(w);
    assert.deepEqual(removed, [w.tabId]);
    assert.ok(tabs.get(99).active);
  }
});

test('没有普通窗口时才开最小化窗口，省略 focused，结束时只关工作标签页', async () => {
  for (const windows of [[], [popup, incognito]]) {
    const { created, tabs, removed } = setup(windows);
    const w = await openWorker(simax);
    assert.deepEqual(created, [{ url: home, state: 'minimized', type: 'normal' }]);
    tabs.set(99, { id: 99, windowId: 5 });
    await closeWorker(w);
    assert.deepEqual(removed, [w.tabId]);
    assert.ok(tabs.has(99));
  }
});

test('两个平台在同一窗口同时交接，重查或收起一个不影响另一个和用户的标签页', async () => {
  const { state, tabs, opened, removed } = setup();
  tabs.set(99, { id: 99, windowId: normal.id, active: true });
  const [a, b] = await Promise.all([timeout(simax), timeout(acs)]);
  assert.equal(tabs.get(a.tabId).windowId, tabs.get(b.tabId).windowId);
  assert.deepEqual(Object.keys(state.handed), [String(a.tabId), String(b.tabId)]);
  for (const [opts, w] of [[simax, a], [acs, b]]) {
    assert.equal(await handedTab(w.tabId, opts.platform, opts.site), tabs.get(w.tabId));
    await assert.rejects(openWorker(opts), { code: 'need-human', tabId: w.tabId });
  }
  assert.equal(opened.length, 2);
  await closeHandedTab(a.tabId);
  assert.equal(await handedTab(a.tabId), null);
  assert.equal(await handedTab(b.tabId, 'acs'), tabs.get(b.tabId));
  assert.deepEqual(removed, [a.tabId]);
  assert.ok(tabs.get(99).active);
});

test('只收起会话内原地址加载完成的非当前标签页，移到其他窗口仍按标签页识别', async () => {
  for (const [mode, patch] of Object.entries({
    restart: {}, closed: {}, active: { active: true }, loading: { status: 'loading' }, pending: { pendingUrl: home },
    otherOrigin: { url: 'https://example.org/' }, sameOrigin: { url: home + '&other' }, unknown: { url: undefined },
    moved: { windowId: 8 }, unchanged: {},
  })) {
    const { state, tabs, removed } = setup();
    const { tabId } = await timeout();
    const tab = tabs.get(tabId);
    assert.equal(await handedTab(tabId, 'aip', 'other.siam.org'), null);
    assert.equal(await handedTab(tabId, 'acs'), null);
    if (mode === 'restart') delete state.handed;
    if (mode === 'closed') tabs.delete(tabId);
    Object.assign(tab, patch);
    tabs.set(99, { ...tab, id: 99 });
    if (mode === 'otherOrigin') assert.equal(await handedTab(tabId), null);
    if (mode === 'moved') assert.equal(await handedTab(tabId), tab);
    await closeHandedTab(tabId);
    assert.deepEqual(removed, ['moved', 'unchanged'].includes(mode) ? [tabId] : [], mode);
    assert.equal(await handedTab(tabId), null);
  }
});

test('eJP 同刊跨轮不借给新账号，另一刊独立，原标签页关闭后允许重试', async () => {
  const { opened, tabs, removed } = setup();
  const w = await timeout();
  await assert.rejects(openWorker({ ...simax, credId: 'aip:' + simax.site }), { code: 'need-human', tabId: w.tabId });
  assert.equal(opened.length, 1);
  const other = await openWorker({ ...simax, site: 'other.siam.org', url: home.replace('simax', 'other') });
  await closeWorker(other);
  tabs.delete(w.tabId);
  const next = await timeout();
  assert.equal(opened.length, 3);
  await closeHandedTab(next.tabId);
  assert.deepEqual(removed, [other.tabId, next.tabId]);
});

test('标签内请求发送失败后只在原工作标签已消失时清理并提示登录', async () => {
  const { tabs } = setup();
  const w = await openWorker(simax);
  const failure = new Error('No receiving end');
  chrome.tabs.sendMessage = async id => {
    if (!tabs.has(id)) throw new Error('No tab with id: ' + id + '.');
    throw failure;
  };
  try {
    await assert.rejects(fetchViaTab(w.tabId, home), e => e === failure);
    assert.ok(isWorkerTab(w.tabId));
    tabs.delete(w.tabId);
    await assert.rejects(fetchTabPage(w.tabId, home, assert.fail), { code: 'need-human', message: /SIMAX.*请.*登录.*Sign in/ });
    assert.equal(isWorkerTab(w.tabId), false);
  } finally {
    await closeWorker(w);
  }
});

test('标签内请求在工作记录已清理后才失败，仍不暴露标签编号', async () => {
  setup();
  chrome.tabs.sendMessage = chrome.tabs.get = async () => { throw new Error('No tab with id: 8.'); };
  await assert.rejects(fetchTabPage(8, home, assert.fail), e => {
    assert.equal(e.code, 'need-human', e.message);
    assert.match(e.message, /请.*登录.*Sign in/);
    assert.doesNotMatch(e.message, /undefined|No tab/);
    return true;
  });
});

test('标签内请求读看板失败后区分站内跳转、解析失败和关页', async () => {
  const { tabs } = setup();
  const w = await openWorker(acs);
  const read = () => readDashboardTab(w.tabId, async () => { throw new Error('No receiver'); }, /login/, '读取失败');
  try {
    await assert.rejects(read(), { code: 'parse-error', message: '读取失败' });
    tabs.get(w.tabId).status = 'loading';
    assert.equal(await read(), null);
    tabs.delete(w.tabId);
    await assert.rejects(read(), { code: 'need-human', message: /ACS.*请.*登录/ });
    assert.equal(isWorkerTab(w.tabId), false);
  } finally {
    await closeWorker(w);
  }
});

test('续登超时后再次运行仍指向原标签页，存储中没有凭据或重定向参数', async () => {
  const { state, opened } = setup();
  const ctx = { platform: 'acs', log() {}, getCred: async () => ({ id: 'acs', password: 'dummy-password' }) };
  const signIn = () => signInTab(ctx, { ...acs, credId: 'acs', timeoutMs: 0 });
  for (let i = 0; i < 2; i++) await assert.rejects(signIn(), { code: 'need-human', tabId: 10 });
  assert.equal(opened.length, 1);
  assert.doesNotMatch(JSON.stringify(state), /dummy-password|secret/);
});

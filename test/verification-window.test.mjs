import assert from 'node:assert/strict';
import test from 'node:test';
import { openWorker, waitWorker, handedTab, closeHandedWindow, closeWorker, isWorkerTab, signInWindow } from '../lib/worker.js';

const home = 'https://simax.siam.org/cgi-bin/main.plex?form_type=home';
const simax = { platform: 'aip', site: 'simax.siam.org', label: 'SIMAX', url: home };

function setup() {
  const state = {};
  const tabs = new Map();
  const removed = [];
  let created = 0;
  globalThis.chrome = {
    storage: { session: {
      get: async () => structuredClone(state),
      set: async (patch) => Object.assign(state, structuredClone(patch)),
    } },
    windows: {
      create: async ({ url }) => {
        const id = ++created;
        const tab = { id: id * 10, windowId: id, url };
        tabs.set(tab.id, tab);
        return { id, tabs: [tab] };
      },
      get: async (id) => ({ state: 'minimized', tabs: [...tabs.values()].filter((tab) => tab.windowId === id) }),
      remove: async () => assert.fail('不能按编号关闭整个窗口'),
    },
    tabs: {
      get: async (id) => tabs.get(id),
      remove: async (id) => { removed.push(id); tabs.delete(id); },
    },
  };
  return { state, tabs, removed, count: () => created };
}

async function timeout(options = simax) {
  const w = await openWorker(options);
  await assert.rejects(waitWorker(w, () => null, 0), { code: 'need-human', windowId: w.windowId });
  assert.equal(isWorkerTab(w.tabId), false);
  return w;
}

test('验证交接只认本次会话里的原标签，重启或窗口编号复用后不操作用户窗口', async () => {
  for (const mode of ['restart', 'new-tab', 'moved', 'other-origin', 'same-origin', 'more-tabs', 'normal']) {
    const { state, tabs, removed } = setup();
    const w = await timeout();
    const tab = tabs.get(w.tabId);
    assert.equal(await handedTab(w.windowId, 'aip', simax.site), tab);
    assert.equal(await handedTab(w.windowId, 'aip', 'other.siam.org'), null);
    assert.equal(await handedTab(w.windowId, 'acs'), null);
    if (mode === 'restart') delete state.handed;
    if (mode === 'new-tab') tabs.delete(w.tabId);
    if (mode === 'new-tab' || mode === 'more-tabs') tabs.set(99, { ...tab, id: 99 });
    if (mode === 'moved') tab.windowId++;
    if (mode === 'same-origin') tab.url = home + '&other';
    if (mode === 'other-origin') tab.url = 'https://example.org/';
    if (mode === 'normal') chrome.windows.get = async () => ({ state: 'normal', tabs: [tab] });
    await closeHandedWindow(w.windowId);
    assert.deepEqual(removed, [], mode);
    assert.equal(await handedTab(w.windowId), null);
  }
});

test('eJP 同刊跨轮不再开窗，不借给新账号，另一刊独立，原窗关闭后允许重试', async () => {
  const { count, tabs, removed } = setup();
  const w = await timeout();
  await assert.rejects(openWorker({ ...simax, credId: 'aip:' + simax.site }), { code: 'need-human', windowId: w.windowId });
  assert.equal(count(), 1);
  const other = await openWorker({ ...simax, site: 'other.siam.org', url: home.replace('simax', 'other') });
  assert.equal(count(), 2);
  tabs.set(99, { id: 99, windowId: other.windowId });
  await closeWorker(other);
  assert.ok(tabs.has(99));
  tabs.delete(w.tabId);
  const next = await timeout();
  assert.equal(count(), 3);
  await closeHandedWindow(next.windowId);
  assert.deepEqual(removed, [other.tabId, next.tabId]);
});

test('共用续登窗口超时后再次运行仍指向原窗，存储中没有凭据或重定向参数', async () => {
  const { state, count } = setup();
  const ctx = { platform: 'acs', log() {}, getCred: async () => ({ id: 'acs', password: 'dummy-password' }) };
  const signIn = () => signInWindow(ctx, { credId: 'acs', label: 'ACS', timeoutMs: 0, url: 'https://login.acs.org/u/login?token=secret' });
  for (let i = 0; i < 2; i++) await assert.rejects(signIn(), { code: 'need-human', windowId: 1 });
  assert.equal(count(), 1);
  assert.doesNotMatch(JSON.stringify(state), /dummy-password|secret/);
});

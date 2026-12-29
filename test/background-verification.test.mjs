// 检查验证页的窗口激活、关闭和旧状态清理。
import test from 'node:test';
import assert from 'node:assert/strict';
import { events, tabRemoved, stored, send } from './helpers/background.mjs';

test('通知和面板按验证标签页聚焦当前所在窗口，只还原最小化窗口', async () => {
  const calls = [];
  const tab = { id: 7, windowId: 20 };
  let state = 'minimized';
  chrome.storage.session = { get: async () => ({ handed: { 7: { platform: 'acs' } } }) };
  chrome.tabs.get = async () => tab;
  chrome.tabs.update = async (id, opts) => { calls.push([id, opts]); return tab; };
  chrome.windows = { get: async () => ({ state }), update: async (id, opts) => calls.push([id, opts]) };
  await events.clicked('tab:7');
  tab.windowId = 30;
  state = 'maximized';
  const result = await send('focusTab', { tabId: 7 });
  assert.ok(result.ok);
  assert.deepEqual(calls, [
    [7, { active: true }], [20, { state: 'normal', focused: true }],
    [7, { active: true }], [30, { focused: true }],
  ]);
});

test('同窗关闭一个验证标签页只清理它的状态，整窗关闭也按标签页处理', async () => {
  const session = { handed: { 7: { platform: 'acs' }, 8: { platform: 'aip', site: 'simax.siam.org' } } };
  chrome.storage.session = { get: async () => structuredClone(session), set: async (patch) => Object.assign(session, patch), remove() {} };
  const waiting = (tabId) => ({ tabId, status: 'need-human', message: '验证' });
  stored.platforms = { acs: waiting(7), aip: waiting(8) };
  stored['state:aip'] = { sites: { 'simax.siam.org': { check: waiting(8) } } };
  const remove = (id, isWindowClosing) => Promise.all(tabRemoved.map((fn) => fn(id, { windowId: 20, isWindowClosing })));
  await remove(9, false);
  assert.deepEqual(stored.platforms, { acs: waiting(7), aip: waiting(8) });
  await remove(7, false);
  assert.equal(stored.platforms.acs.tabId, null);
  assert.equal(stored.platforms.acs.message, null);
  assert.deepEqual(stored.platforms.aip, waiting(8));
  assert.deepEqual(Object.keys(session.handed), ['8']);
  await remove(8, true);
  assert.equal(stored.platforms.aip.tabId, null);
  assert.equal(stored['state:aip'].sites['simax.siam.org'].check.tabId, null);
  assert.deepEqual(session.handed, {});
});

test('启动时清除旧版的验证窗口提示，不把旧窗口编号当作标签页编号', async () => {
  const old = { status: 'need-human', windowId: 7, message: '请在登录窗口里完成验证' };
  stored.platforms = { acs: { ...old } };
  stored['state:aip'] = { sites: { 'simax.siam.org': { check: { ...old } } } };
  await events.startup();
  const cleared = { status: 'need-human', tabId: null, message: null };
  assert.deepEqual(stored.platforms.acs, cleared);
  assert.deepEqual(stored['state:aip'].sites['simax.siam.org'].check, cleared);
});

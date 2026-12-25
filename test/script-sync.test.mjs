import test from 'node:test';
import assert from 'node:assert/strict';
import { EM_CLASSIC } from '../lib/em-login.js';
import { LOGIN_PERMISSION } from '../lib/hosts.js';

// 直接调用后台事件监听器，监听器返回的 Promise 若被拒绝，在扩展里就会报 unhandledrejection。
const ignore = { addListener() {} };
const events = {};
const event = (name) => ({ addListener(fn) { events[name] = fn; } });
const alarms = new Set();
const stored = {};
const scripts = new Map();
globalThis.self = { addEventListener() {} };
globalThis.chrome = {
  runtime: {
    onInstalled: ignore, onStartup: event('startup'), onMessage: event('message'),
    getManifest: () => ({ content_scripts: [] }), id: 'test', getURL: (path) => 'chrome-extension://test/' + path,
  },
  i18n: { getMessage: () => '' },
  action: { setTitle() {} },
  alarms: { onAlarm: ignore, get: async () => ({}), create: (name) => alarms.add(name) },
  storage: { onChanged: ignore, local: { setAccessLevel() {}, get: async () => stored, set: async (patch) => Object.assign(stored, patch) } },
  notifications: { onClicked: ignore },
  tabs: { onActivated: ignore, onRemoved: ignore, onUpdated: event('updated') },
  windows: { onRemoved: ignore },
  permissions: { onAdded: event('added'), onRemoved: event('removed'), contains: async () => true },
  scripting: {
    getRegisteredContentScripts: async ({ ids: [id] }) => [scripts.get(id)],
    registerContentScripts: async ([def]) => scripts.set(def.id, def),
    updateContentScripts: async ([def]) => scripts.set(def.id, def),
    unregisterContentScripts: async ({ ids: [id] }) => scripts.delete(id),
  },
};
await import('../background.js');

test.beforeEach(() => {
  scripts.clear();
  alarms.clear();
  stored.logs = [];
  stored['state:web'] = {};
});

test('启动时登录脚本暂时无法读取，重试注册并继续同步登录响应脚本和启动闹钟', async (t) => {
  const register = t.mock.method(chrome.scripting, 'registerContentScripts');
  register.mock.mockImplementationOnce(async () => { throw new Error('无法为脚本加载 JavaScript“content/login.js”。'); });
  await events.startup();
  assert.equal(register.mock.calls.filter(({ arguments: [[def]] }) => def.id === 'login-extra').length, 2);
  assert.ok(scripts.get('login-extra').matches.includes(LOGIN_PERMISSION.frontiers));
  assert.ok(scripts.has('frontiers-response'));
  assert.ok(alarms.has('startup'));
  assert.deepEqual(stored.logs, []);
});

test('权限变动时 EM 脚本更新连续失败，保留旧注册并在下一次同步恢复', async (t) => {
  const old = { id: 'em-login', matches: [] };
  scripts.set(old.id, old);
  stored['state:web'] = { pages: { demo: { url: EM_CLASSIC + '/demo/' } } };
  const update = t.mock.method(chrome.scripting, 'updateContentScripts', async () => {
    throw new Error('スクリプトを更新できませんでした');
  });
  await events.added({});
  assert.equal(update.mock.callCount(), 2);
  assert.equal(scripts.get(old.id), old);
  assert.ok(scripts.has('login-extra'));
  assert.deepEqual(stored.logs.map((e) => e.level), ['warn']);
  assert.match(stored.logs.at(-1).msg, /em-login/);
  update.mock.restore();
  await events.removed();
  assert.deepEqual(scripts.get(old.id).matches, [EM_CLASSIC + '/*']);
});

test('手动连接时登录脚本重试仍失败，界面能收到错误', async (t) => {
  const error = 'Invalid match pattern';
  const register = t.mock.method(chrome.scripting, 'registerContentScripts', async () => { throw new Error(error); });
  const sender = { id: 'test', url: chrome.runtime.getURL('ui/options.html') };
  const result = await new Promise((resolve) => events.message({ type: 'ui:session', id: 'frontiers', connect: true }, sender, resolve));
  assert.equal(register.mock.callCount(), 2);
  assert.equal(result.ok, false);
  assert.equal(result.error, error);
});

test('后台注册报错不含文件名时仍重试一次，失败后继续启动', async (t) => {
  const register = t.mock.method(chrome.scripting, 'registerContentScripts', async ([def]) => {
    if (def.id === 'login-extra') throw new Error('無法註冊指令碼');
    scripts.set(def.id, def);
  });
  await events.startup();
  assert.equal(register.mock.calls.filter(({ arguments: [[def]] }) => def.id === 'login-extra').length, 2);
  assert.ok(scripts.has('frontiers-response'));
  assert.ok(alarms.has('startup'));
  assert.deepEqual(stored.logs.map((e) => e.level), ['warn']);
  assert.match(stored.logs[0].msg, /login-extra/);
});

for (const method of ['getRegisteredContentScripts', 'unregisterContentScripts']) {
  test(`启动时 ${method} 连续失败仍同步其他脚本和闹钟`, async (t) => {
    scripts.set('web-capture', { id: 'web-capture' });
    const original = chrome.scripting[method];
    let attempts = 0;
    t.mock.method(chrome.scripting, method, async (filter) => {
      if (filter.ids[0] !== 'web-capture') return original(filter);
      attempts++;
      throw new Error('unavailable');
    });
    await events.startup();
    assert.equal(attempts, 2);
    assert.deepEqual(stored.logs.map((e) => e.level), ['warn']);
    assert.ok(scripts.has('login-extra'));
    assert.ok(alarms.has('startup'));
  });
}

test('JournalX3 登录过期后本人在网页上回到工作桌面，一分钟后重查；经典版、别的路径和未过期都不触发', async () => {
  const home = 'https://alphaauthor.manuscriptcloud.com/userInfo/common/userMain';
  const classic = 'https://example.org/Journalx_demo/author/Author.action';
  stored['state:web'] = { pages: {
    'alphaauthor.manuscriptcloud.com': { site: 'alphaauthor.manuscriptcloud.com', url: home, status: 'expired' },
    'beta.example.org': { site: 'beta.example.org', url: 'https://beta.example.org/userInfo/common/userMain', status: 'ok' },
    'example.org/Journalx_demo': { site: 'example.org/Journalx_demo', url: classic, status: 'expired' },
  } };
  const load = (url) => events.updated(7, { status: 'complete' }, { id: 7, windowId: 1, status: 'complete', url });
  for (const url of [home.replace('common/userMain', 'author/handlingManus'), 'https://beta.example.org/userInfo/common/userMain?v=1', classic])
    await load(url);
  assert.deepEqual([...alarms], []);
  await load(home + '?version=2');
  assert.deepEqual([...alarms], ['soon:web']);
});

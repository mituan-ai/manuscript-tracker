import test from 'node:test';

// 直接调用后台事件监听器，监听器返回的 Promise 若被拒绝，在扩展里就会报 unhandledrejection。
const ignore = { addListener() {} };
const events = {};
const event = (name) => ({ addListener(fn) { events[name] = fn; } });
const tabRemoved = [];
const alarms = new Set();
let stored = {};
const scripts = new Map();
globalThis.self = { addEventListener() {} };
const mockChrome = () => ({
  runtime: {
    onInstalled: event('installed'), onStartup: event('startup'), onMessage: event('message'), onUpdateAvailable: event('updateAvailable'),
    sendMessage: async () => {}, getContexts: async () => [{}],
    getManifest: () => ({ content_scripts: [], optional_host_permissions: ['https://*/*', 'http://*/*'] }), id: 'test', getURL: (path) => 'chrome-extension://test/' + path,
  },
  i18n: { getMessage: () => '' },
  action: { setTitle() {}, setBadgeBackgroundColor() {}, setBadgeText() {} },
  alarms: { onAlarm: event('alarm'), getAll: async () => [], get: async () => ({}), create: (name) => alarms.add(name) },
  storage: {
    onChanged: event('changed'),
    local: { setAccessLevel() {}, get: async () => stored, set: async patch => Object.assign(stored, patch), remove: async key => delete stored[key] },
    session: { get: async () => ({}), remove() {} },
  },
  notifications: { onClicked: event('clicked'), clear() {} },
  tabs: { query: async () => [], onActivated: ignore, onRemoved: { addListener(fn) { tabRemoved.push(fn); } }, onUpdated: event('updated') },
  permissions: { onAdded: event('added'), onRemoved: event('removed'), contains: async () => true },
  scripting: {
    getRegisteredContentScripts: async ({ ids: [id] }) => [scripts.get(id)],
    registerContentScripts: async ([def]) => scripts.set(def.id, def),
    updateContentScripts: async ([def]) => scripts.set(def.id, def),
    unregisterContentScripts: async ({ ids: [id] }) => scripts.delete(id),
  },
});
globalThis.chrome = mockChrome();
await import('../../background.js');

const sendFrom = page => (type, args) => new Promise(resolve =>
  events.message({ type: 'ui:' + type, ...args }, { id: 'test', url: chrome.runtime.getURL('ui/' + page) }, resolve));
const send = sendFrom('options.html');
const popup = sendFrom('popup.html');

test.beforeEach(() => {
  scripts.clear();
  alarms.clear();
  // 后台只注册一次监听器，每个用例独立模拟浏览器接口和存储。
  globalThis.chrome = mockChrome();
  stored = { logs: [], 'state:web': {} };
});

function mockLoginStorage(t) {
  t.mock.method(console, 'log', () => {}); // 后台日志仍写入 stored.logs，不混入 node:test 的子进程输出
  const pending = {};
  chrome.storage.session = { get: async () => pending, set: async (patch) => Object.assign(pending, patch), remove: async keys => { for (const key of [keys].flat()) delete pending[key]; } };
  // 只模拟设备密钥存储，账号沿用实际凭据库。
  globalThis.indexedDB = { open() {
    const req = { result: { close() {}, transaction() {
      const tx = { objectStore: () => ({ get: () => ({}), put: () => ({}) }) };
      queueMicrotask(() => tx.oncomplete());
      return tx;
    } } };
    queueMicrotask(() => req.onsuccess());
    return req;
  } };
  t.after(() => { delete globalThis.indexedDB; });
  return pending;
}

export { events, tabRemoved, alarms, stored, scripts, send, popup, mockLoginStorage };

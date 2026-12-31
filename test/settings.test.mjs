import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import { setLang } from '../lib/i18n.js';
import { isDev } from '../lib/distribution.js';
import { events, send } from './helpers/background.mjs';
import { byId } from '../lib/platforms.js';
import { busy, enqueue } from '../lib/checks.js';
import { withCookies } from '../lib/rotation.js';

const html = readFileSync(new URL('../ui/options.html', import.meta.url), 'utf8');
const chromeStore = 'https://clients2.google.com/service/update2/crx';
const edgeStore = 'https://edge.microsoft.com/extensionwebstorebase/v1/crx';

async function settings(t, lang, update_url, requestUpdateCheck, downloaded) {
  setLang(lang);
  globalThis.document = parseHTML(html).document;
  // linkedom 的 select 没有 selectedOptions，初始化设置页时还没有选项。
  for (const el of document.querySelectorAll('select')) el.selectedOptions = [];
  const listeners = [], session = {};
  const reload = t.mock.fn();
  Object.assign(chrome.runtime, { getManifest: () => ({ version: '1.0', update_url }), requestUpdateCheck, reload });
  chrome.storage.onChanged.addListener = fn => listeners.push(fn);
  chrome.storage.session = {
    get: async () => ({ ...session }),
    set: async patch => {
      Object.assign(session, patch);
      for (const fn of listeners) fn(Object.fromEntries(Object.entries(patch).map(([k, newValue]) => [k, { newValue }])), 'session');
    },
  };
  if (downloaded) await events.updateAvailable({ version: downloaded });
  // 设置模块加载时会保存控件引用，每个用例用自己的页面。
  const { initSettings } = await import(`../ui/settings.js?case=${encodeURIComponent(t.name)}`);
  initSettings(() => {}, await isDev());
  const button = document.querySelector('#view-settings #checkUpdate');
  assert.ok(button, '设置里有检查更新按钮');
  assert.match(document.querySelector('#extensionVersion').textContent, /v1\.0/);
  const result = document.querySelector('#updateResult');
  return { button, result, reload };
}

for (const [lang, store] of [['zh', chromeStore], ['en', edgeStore]]) {
  test('设置检查更新：未发现更新、限流、有新版和手动重载 ' + lang, async t => {
    const responses = [{ status: 'no_update' }, { status: 'throttled' }, { status: 'update_available', version: '2.0' }];
    const check = t.mock.fn(async () => responses.shift());
    const { button, result, reload } = await settings(t, lang, store, check);
    const zh = lang === 'zh';
    const label = zh ? '检查更新' : 'Check for updates';
    for (const expected of zh ? ['未发现更新', '检查过于频繁，请稍后再试', '发现新版本 v2.0，下载完成后可更新']
      : ['No updates found.', 'Too many checks. Try again later.', 'v2.0 found. You can update once the download finishes.']) {
      assert.equal(button.textContent, label);
      button.click();
      assert.equal(button.disabled, true);
      await new Promise(setImmediate);
      assert.equal(button.disabled, false);
      assert.equal(result.textContent, expected);
      assert.equal(reload.mock.callCount(), 0);
    }
    assert.equal(button.textContent, label);
    await events.updateAvailable({ version: '2.0' });
    assert.equal(result.textContent, zh ? 'v2.0 已下载' : 'v2.0 downloaded');
    assert.equal(button.textContent, zh ? '重新加载并更新' : 'Reload to update');
    const request = t.mock.method(chrome.runtime, 'sendMessage', async () => ({ ok: true, waiting: true }));
    await button.onclick();
    assert.equal(check.mock.callCount(), 3);
    assert.equal(reload.mock.callCount(), 0);
    assert.deepEqual(request.mock.calls[0].arguments, [{ type: 'ui:reloadForUpdate' }]);
    assert.equal(result.textContent, zh ? '当前查询结束后自动更新' : 'The update will install when checks finish.');
    assert.equal(button.disabled, true);
  });
}

test('设置检查更新：下载完成后才打开面板，无需再查商店', async t => {
  const check = t.mock.fn();
  const { button, result } = await settings(t, 'zh', chromeStore, check, '2.1');
  assert.equal(button.textContent, '重新加载并更新');
  assert.equal(result.textContent, 'v2.1 已下载');
  assert.equal(check.mock.callCount(), 0);
});

test('设置检查更新：未下载时再点只会检查，检查中下载完成后不被迟到的结果覆盖', async t => {
  const check = t.mock.fn(async () => ({ status: 'update_available', version: '2.0' }));
  const { button, result, reload } = await settings(t, 'zh', chromeStore, check);
  await button.onclick();
  const pending = button.onclick();
  assert.equal(reload.mock.callCount(), 0);
  assert.equal(check.mock.callCount(), 2);
  await events.updateAvailable({ version: '2.1' });
  await pending;
  assert.equal(result.textContent, 'v2.1 已下载');
  assert.equal(button.textContent, '重新加载并更新');
});

test('开发版不向商店查询', async t => {
  const check = t.mock.fn();
  const { button, result } = await settings(t, 'zh', undefined, check);
  button.click();
  await new Promise(setImmediate);
  assert.equal(result.textContent, '开发版请手动更新');
  assert.equal(check.mock.callCount(), 0);
});

test('浏览器不支持检查更新时给出提示', async t => {
  const { button, result } = await settings(t, 'en', edgeStore, undefined);
  button.click();
  await new Promise(setImmediate);
  assert.equal(result.textContent, 'Update checks aren’t supported.');
});

test('检查失败后可重试，不误报已是最新', async t => {
  const check = async () => { throw new Error('offline'); };
  const { button, result, reload } = await settings(t, 'zh', chromeStore, check);
  button.click();
  await new Promise(setImmediate);
  assert.equal(result.textContent, '检查失败，请稍后再试');
  assert.equal(button.disabled, false);
  assert.equal(reload.mock.callCount(), 0);
});

test('设置更新：轮换时点击只排一次重载，恢复 Cookie 前不重载，也不接新查询', async t => {
  t.mock.method(console, 'log', () => {});
  const { button, result, reload } = await settings(t, 'zh', chromeStore, null, '2.0');
  chrome.runtime.sendMessage = async ({ type }) => type.startsWith('ui:') ? send(type.slice(3)) : undefined;
  const host = 'mc.manuscriptcentral.com';
  const original = { domain: host, hostOnly: true, session: true, storeId: '0', name: 'SESSION', path: '/', value: 'original' };
  let jar = [original], verified = false, during;
  chrome.cookies = {
    getAll: async () => structuredClone(jar),
    get: async () => null,
    set: async ({ value, expirationDate }) => { jar = expirationDate === 1 ? [] : [{ ...original, value }]; },
  };
  const reloaded = [];
  reload.mock.mockImplementation(() => reloaded.push([jar[0]?.value, verified, busy()]));
  t.mock.method(byId.scholarone, 'enabled', async () => true);
  t.mock.method(byId.scholarone, 'run', () => withCookies([host], async () => {
    jar = [{ ...original, value: 'temporary' }];
    await button.onclick();
    await send('reloadForUpdate');
    const refresh = await send('refresh', { id: 'rex' });
    enqueue('mdpi', { scheduled: true });
    during = [busy(), result.textContent, refresh.code];
    return { items: [] };
  }, async () => (verified = jar[0]?.value === 'original')));
  await enqueue('scholarone');
  await new Promise(setImmediate); // 重载在查询队列完成后的回调里。
  assert.deepEqual(reloaded, [['original', true, []]]);
  assert.deepEqual(during, [['scholarone'], '当前查询结束后自动更新', 'updating']);
});

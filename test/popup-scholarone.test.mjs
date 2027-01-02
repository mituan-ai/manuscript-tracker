import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import { setLang } from '../lib/i18n.js';

test('ScholarOne 弹窗显示刷新推迟原因，添加失败不注入登录脚本或提示成功', async t => {
  setLang('zh');
  globalThis.document = parseHTML(readFileSync(new URL('../ui/popup.html', import.meta.url), 'utf8')).document;
  globalThis.matchMedia = () => ({ matches: true });
  globalThis.IntersectionObserver = class { disconnect() {} };
  const p = {};
  const listener = { addListener() {} };
  const state = { items: {}, adapters: [{ id: 'scholarone' }], platforms: { scholarone: p }, running: [], web: [],
    creds: { creds: {} }, sessions: {}, discovered: { scholaroneSites: [] }, settings: { reviews: false, scholaroneSites: [] } };
  let open = true;
  globalThis.chrome = {
    tabs: { query: async () => [{ id: 7, url: 'https://mc.manuscriptcentral.com/demo' }] }, storage: { onChanged: listener },
    permissions: { contains: async () => false, request: async () => true },
    scripting: { executeScript: t.mock.fn(async () => {}) },
    runtime: { onMessage: listener, getManifest: () => ({}), sendMessage: async ({ type }) => {
      if (type === 'ui:refresh') p.deferred = open ? [{ site: 'a', scope: 'check' }, { site: 'b', scope: 'check' }] : [];
      if (type === 'ui:s1Add') return { ok: false, code: 'clearing' };
      return state;
    } },
  };
  await import('../ui/popup.js');
  const refresh = async () => {
    document.querySelector('#refresh').click();
    await new Promise(setImmediate);
    return document.querySelector('#alerts').textContent;
  };
  assert.equal(await refresh(), '关闭 mc 上的 ScholarOne 页面后会自动重试');
  assert.doesNotMatch(document.querySelector('#list').textContent, /刷新|连接投稿账号/);
  open = false;
  assert.equal(await refresh(), '');
  document.querySelector('#hereS1').click();
  await new Promise(setImmediate);
  assert.equal(document.querySelector('#here b').textContent, '未能保存，请重试');
  assert.equal(chrome.scripting.executeScript.mock.callCount(), 0);
});

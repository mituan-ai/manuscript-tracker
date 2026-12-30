import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import { setLang } from '../lib/i18n.js';

test('ScholarOne 弹窗点刷新后显示同服推迟原因，恢复后取消提示', async () => {
  setLang('zh');
  globalThis.document = parseHTML(readFileSync(new URL('../ui/popup.html', import.meta.url), 'utf8')).document;
  globalThis.matchMedia = () => ({ matches: true });
  globalThis.IntersectionObserver = class { disconnect() {} };
  const p = {};
  const listener = { addListener() {} };
  const state = { items: {}, adapters: [{ id: 'scholarone' }], platforms: { scholarone: p }, running: [], web: [],
    creds: { creds: {} }, sessions: {}, settings: { reviews: false } };
  let open = true;
  globalThis.chrome = {
    tabs: { query: async () => [] }, storage: { onChanged: listener },
    runtime: { onMessage: listener, getManifest: () => ({}), sendMessage: async ({ type }) => {
      if (type === 'ui:refresh') p.deferred = open ? [{ site: 'a', scope: 'check' }, { site: 'b', scope: 'check' }] : [];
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
});

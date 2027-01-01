import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DOMParser, parseHTML } from 'linkedom';
import { setLang } from '../lib/i18n.js';
import './helpers/background.mjs';

const popup = readFileSync(new URL('../ui/popup.html', import.meta.url), 'utf8');
const url = 'https://demo.example/authorDashboard/submission/41';
const html = '<html><body class="pkp_page_authorDashboard pkp_op_submission">' +
  '<script>pkp.currentUser = {"id":17,"roles":[65536]};</script></body></html>';

for (const lang of ['zh', 'en']) test('OJS 单稿页未授权时弹窗只显示一次授权入口 ' + lang, async () => {
  setLang(lang);
  globalThis.document = parseHTML(popup).document;
  globalThis.DOMParser = DOMParser;
  globalThis.matchMedia = () => ({ matches: true });
  globalThis.IntersectionObserver = class { disconnect() {} };
  chrome.tabs.query = async () => [{ id: 7, url }];
  chrome.scripting.executeScript = async () => [{ result: { url, html } }];
  chrome.runtime.sendMessage = async ({ type }) => type === 'ui:webAdd' ? { ok: true } : {
    items: {}, adapters: [], running: [], platforms: {}, settings: {}, creds: { creds: {} }, sessions: {},
    web: [{ site: 'demo.example/', url: 'https://demo.example/submissions', journal: 'Demo', granted: false }],
  };
  await import('../ui/popup.js?ojs=' + lang);
  await new Promise(setImmediate);
  const grant = document.querySelector('#hereGrant');
  assert.equal(grant.textContent, lang === 'zh' ? '允许后台更新' : 'Allow background updates');
  assert.equal(grant.parentElement.textContent, grant.textContent);
});

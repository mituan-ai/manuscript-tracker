import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import { setLang } from '../lib/i18n.js';
import { loadState, state } from '../ui/panel.js';
import { initAccounts, renderAccounts } from '../ui/accounts.js';

const { document, HTMLElement } = parseHTML(readFileSync(new URL('../ui/options.html', import.meta.url), 'utf8'));
globalThis.document = document;
const $ = selector => document.querySelector(selector);
// linkedom 不提供表单控件集合和焦点状态。用面板原有表单，模拟未聚焦的页面。
Object.defineProperty(HTMLElement.prototype, 'elements', {
  get() { return Object.fromEntries([...this.querySelectorAll('[name]')].map(el => [el.name, el])); },
});
const matches = HTMLElement.prototype.matches;
HTMLElement.prototype.matches = function (selector) {
  return selector === ':focus-within' ? false : matches.call(this, selector);
};
HTMLElement.prototype.moveBefore = HTMLElement.prototype.insertBefore;
globalThis.chrome = { runtime: { sendMessage: async () => ({
  items: {}, adapters: [], platforms: {}, running: [], web: [], discovered: { scholaroneSites: [] },
  creds: { creds: {} }, sessions: {}, granted: {}, settings: { ratePrompted: true },
}) } };
initAccounts(() => {});
test.beforeEach(async () => {
  setLang('zh');
  await loadState();
});

test('账号页同域 HTTP 站显示协议，HTTPS 仍只显示主机名', () => {
  const host = 'journals.example';
  state.web = ['http:', 'https:'].map(protocol => ({
    host, journal: 'Example', url: protocol + '//' + host + '/journalx_demo/author/Author.action',
    site: (protocol === 'http:' ? 'http://' : '') + host + '/journalx_demo', granted: true,
  }));
  renderAccounts();
  assert.deepEqual([...document.querySelectorAll('.web .small')].map(el => el.textContent), ['http://' + host, host]);
});

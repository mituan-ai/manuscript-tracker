import test from 'node:test';
import assert from 'node:assert/strict';
import { response } from './fake.mjs';
import { parseHTML } from 'linkedom';
import { pushTitle, readSendKey, sendPush, sendWeChatTest } from '../lib/push.js';
import { setLang } from '../lib/i18n.js';
import { buildReport } from '../lib/report.js';
import { DEFAULT_SETTINGS } from '../lib/store.js';

const title = '稿件变化 & 审稿', text = '期刊 A：提交 → 审稿\n期刊 B：新稿件';
const push = { on: true, key: 'SCTprivate-token' };

test('手机标题直接显示单条变化，多条显示数量，服务号长标题保留最新状态', () => {
  const line = 'IEEE TII 123：审稿中 → 修改';
  assert.equal(pushTitle([line]), line);
  const long = 'IEEE TII ' + '1'.repeat(35) + '：审稿中 → 修改';
  const short = pushTitle([long]);
  assert.equal([...short].length, 32);
  assert.match(short, /^IEEE TII .*审稿中 → 修改$/);
  setLang('zh');
  assert.equal(pushTitle(text.split('\n')), '2 篇投稿状态有变化');
  setLang('en');
  assert.equal(pushTitle(text.split('\n')), '2 manuscripts changed status');
});

test('只在扫码页插入一次提示条，重绘后补回，只读取 SCT 开头的 SendKey', (t) => {
  globalThis.location = { origin: 'https://sct.ftqq.com' };
  globalThis.document = parseHTML('<html><body></body></html>').document;
  globalThis.localStorage = {};
  t.after(() => { delete globalThis.location; delete globalThis.localStorage; delete globalThis.document; });
  const notice = 'mituan 投稿追踪：扫码';
  assert.equal(readSendKey(notice), undefined);
  localStorage.SC2_SAVED = '{';
  assert.equal(readSendKey(notice), undefined);
  const bar = document.getElementById('mituan-wechat-notice');
  assert.equal(bar.parentNode, document.documentElement);
  assert.equal(bar.textContent, notice);
  assert.equal(document.querySelectorAll('#mituan-wechat-notice').length, 1);
  bar.remove();
  for (const key of ['other', 'SCT', 'SCTbad key', 'SCTdemo']) {
    localStorage.SC2_SAVED = JSON.stringify({ token: 'demo', user: { sendkey: key } });
    assert.equal(readSendKey(notice), key === 'SCTdemo' ? key : undefined);
  }
  document.getElementById('mituan-wechat-notice').remove();
  location.origin = 'https://other.example';
  assert.equal(readSendKey(notice), undefined);
  assert.equal(document.getElementById('mituan-wechat-notice'), null);
});

test('微信提醒只向固定源 POST 标题和全文，绑定与手动测试共用双语消息', async (t) => {
  const permissions = t.mock.method(chrome.permissions, 'contains', async () => true);
  const request = t.mock.method(globalThis, 'fetch', async (url) => response(url, 200));
  assert.equal(await sendPush(push, title, text), true);
  assert.deepEqual(permissions.mock.calls[0].arguments, [{ origins: ['https://sctapi.ftqq.com/*'] }]);
  const [url, init] = request.mock.calls[0].arguments;
  assert.equal(url, 'https://sctapi.ftqq.com/SCTprivate-token.send');
  assert.equal(init.method, 'POST');
  assert.equal(init.redirect, 'error');
  assert.ok(init.body instanceof URLSearchParams);
  assert.deepEqual(Object.fromEntries(init.body), { title, desp: text });
  for (const [lang, title, desp] of [
    ['zh', 'mituan 投稿追踪：微信提醒已开启', '稿件状态变化时会发到这里。可在插件设置里暂停或解除绑定。'],
    ['en', 'mituan Manuscript Tracker: WeChat alerts on', 'Status changes will arrive here. Pause or unlink in the extension settings.'],
  ]) {
    setLang(lang);
    assert.equal(await sendWeChatTest(push), true);
    assert.deepEqual(Object.fromEntries(request.mock.calls.at(-1).arguments[1].body), { title, desp });
  }
});

test('默认不推送，HTTP、网络和权限失败只记日志，密钥不进诊断报告', async () => {
  const store = {};
  chrome.storage = { local: { get: async () => store, set: async (o) => Object.assign(store, o) } };
  chrome.runtime = { getManifest: () => ({ version: '1' }) };
  let calls = 0;
  globalThis.fetch = async (url) => {
    if (++calls === 3) throw new Error(url);
    return response(url, calls === 1 ? 204 : 503);
  };
  assert.deepEqual(DEFAULT_SETTINGS.push, { on: false, key: '' });
  for (const disabled of [DEFAULT_SETTINGS.push, { ...push, on: false }, { ...push, key: 'other' }, { ...push, key: '' }])
    assert.equal(await sendPush(disabled, title, text), false);
  assert.equal(calls, 0);
  assert.equal(await sendPush(push, title, text), true);
  assert.equal(await sendPush(push, title, text), false);
  assert.equal(await sendPush(push, title, text), false);
  chrome.permissions.contains = async () => false;
  assert.equal(await sendPush(push, title, text), false);
  assert.equal(calls, 3);
  assert.equal(store.logs.length, 3);
  assert.match(store.logs[0].msg, /HTTP 503/);
  const report = await buildReport({ items: {}, settings: { push }, platforms: {}, adapters: [] });
  assert.doesNotMatch(JSON.stringify([store.logs, report]), /private-token/);
});

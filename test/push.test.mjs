import test from 'node:test';
import assert from 'node:assert/strict';
import { response } from './fake.mjs';
import { parseHTML } from 'linkedom';
import { pushPermission, pushRequest, pushTitle, readSendKey, removeWeChatNotice, sendPush, sendPushes, sendWeChatTest } from '../lib/push.js';
import { B, setLang } from '../lib/i18n.js';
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

test('扫码退出后移除提示条，保留页面内容', (t) => {
  globalThis.location = { origin: 'https://sct.ftqq.com' };
  globalThis.document = parseHTML('<html><body><main>扫码页</main></body></html>').document;
  t.after(() => { delete globalThis.location; delete globalThis.document; });
  readSendKey('扫码');
  assert.ok(document.getElementById('mituan-wechat-notice'));
  removeWeChatNotice();
  assert.equal(document.getElementById('mituan-wechat-notice'), null);
  assert.equal(document.querySelector('main').textContent, '扫码页');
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
    ['en', 'mituan: WeChat alerts on', 'Status changes will arrive here. Pause or unlink in the extension settings.'],
  ]) {
    setLang(lang);
    assert.equal(await sendWeChatTest(push), true);
    assert.deepEqual(Object.fromEntries(request.mock.calls.at(-1).arguments[1].body), { title, desp });
  }
});

const otherPush = { kind: 'bark', key: 'https://push.example/private-token' };

test('iPhone、企业微信群与自定义地址按渠道构造 JSON，只申请该网站权限', () => {
  const bot = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=demo';
  const custom = 'http://push.example:8080/path/demo';
  for (const [kind, key, url, data] of [
    ['wecom', bot, bot, { msgtype: 'text', text: { content: title + '\n' + text } }],
    ['bark', 'demo', 'https://api.day.app/demo', { title, body: text }],
    ['bark', custom, custom, { title, body: text }],
    ['webhook', custom, custom, { title, text }],
  ]) assert.deepEqual(pushRequest({ kind, key }, title, text), { url, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  for (const key of [custom, 'http://qyapi.weixin.qq.com', 'https://qyapi.weixin.qq.com.example', 'https://qyapi.weixin.qq.com:8443'])
    assert.throws(() => pushRequest({ kind: 'wecom', key }, title, text));
  assert.deepEqual(pushPermission(custom), { origins: ['http://push.example/*'] });
  for (const url of ['https://*/*', 'file:///demo']) assert.throws(() => pushPermission(url));
});

test('手机 App 用主题名或完整地址，中文标题放查询参数，保留已有参数', () => {
  const custom = 'https://notify.example/path/topic?priority=high';
  for (const [key, url] of [['demo', 'https://ntfy.sh/demo?'], [custom, custom + '&']])
    assert.deepEqual(pushRequest({ kind: 'ntfy', key }, title, text), { url: url + new URLSearchParams({ title }), body: text });
});

test('关闭或未配置时不发，暂停微信不影响其他推送，两路可以同时 POST', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async (url) => response(url, 204));
  const paused = { ...push, on: false };
  assert.deepEqual(DEFAULT_SETTINGS.push, { on: false, key: '' });
  assert.deepEqual(DEFAULT_SETTINGS.otherPush, { kind: '', key: '' });
  assert.deepEqual(await sendPushes(DEFAULT_SETTINGS, title, text), [false, false]);
  for (const disabled of [paused, { ...push, key: 'other' }, { ...push, key: 'sctp123tdemo' }, { ...push, key: '' }, { kind: 'ntfy', key: '' }])
    assert.equal(await sendPush(disabled, title, text), false);
  assert.equal(request.mock.callCount(), 0);
  assert.deepEqual(await sendPushes({ push: paused, otherPush }, title, text), [false, true]);
  assert.deepEqual(await sendPushes({ push, otherPush }, title, text), [true, true]);
  assert.deepEqual(request.mock.calls.map(({ arguments: [url, init] }) => [url, init.method, init.redirect]), [
    [otherPush.key, 'POST', 'error'], ['https://sctapi.ftqq.com/SCTprivate-token.send', 'POST', 'error'], [otherPush.key, 'POST', 'error'],
  ]);
});

test('单路失败不影响另一路，失败只记功能名，日志和诊断报告不带地址和密钥', async (t) => {
  const store = {};
  chrome.storage = { local: { get: async () => store, set: async (o) => Object.assign(store, o) } };
  chrome.runtime = { getManifest: () => ({ version: '1' }) };
  const request = t.mock.method(globalThis, 'fetch', async (url) => {
    if (url === otherPush.key) throw new Error(url);
    return response(url, 204);
  });
  assert.deepEqual(await sendPushes({ push, otherPush }, title, text), [true, false]);
  request.mock.mockImplementation(async (url) => response(url, 503));
  assert.equal(await sendPush(push, title, text), false);
  t.mock.method(chrome.permissions, 'contains', async () => false);
  assert.equal(await sendPush(otherPush, title, text), false);
  assert.equal(request.mock.callCount(), 3);
  assert.deepEqual(store.logs.map(({ source, msg }) => [source, msg]), [
    [B('iPhone 通知', 'iPhone notifications'), B('发送失败', 'Send failed')],
    [B('微信提醒', 'WeChat alerts'), 'HTTP 503'],
    [B('iPhone 通知', 'iPhone notifications'), B('未授权', 'Access denied')],
  ]);
  const report = await buildReport({ items: {}, settings: { push, otherPush }, platforms: {}, adapters: [] });
  assert.doesNotMatch(JSON.stringify([store.logs, report]), /private-token|push\.example|ftqq\.com|bark|serverchan/i);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { response } from './fake.mjs';
import { pushPermission, pushRequest, pushTitle, readSendKey, sendPush } from '../lib/push.js';
import { setLang } from '../lib/i18n.js';
import { buildReport } from '../lib/report.js';
import { DEFAULT_SETTINGS } from '../lib/store.js';

const title = '稿件变化 & 审稿', text = '期刊 A：提交 → 审稿\n期刊 B：新稿件';
const request = (kind, key) => pushRequest({ kind, key }, title, text);

test('手机标题直接显示单条变化，多条显示数量，服务号长标题保留最新状态', () => {
  const line = 'IEEE TII 123：审稿中 → 修改';
  assert.equal(pushTitle([line], 'serverchan'), line);
  const long = 'IEEE TII ' + '1'.repeat(35) + '：审稿中 → 修改';
  assert.equal(pushTitle([long], 'bark'), long);
  const short = pushTitle([long], 'serverchan');
  assert.equal([...short].length, 32);
  assert.match(short, /^IEEE TII .*审稿中 → 修改$/);
  setLang('zh');
  assert.equal(pushTitle(text.split('\n')), '2 篇投稿状态有变化');
  setLang('en');
  assert.equal(pushTitle(text.split('\n')), '2 manuscripts changed status');
});

test('只在方糖页面读取已保存的 SendKey，不带回登录信息', (t) => {
  globalThis.location = { origin: 'https://sct.ftqq.com' };
  globalThis.localStorage = {};
  t.after(() => { delete globalThis.location; delete globalThis.localStorage; });
  assert.equal(readSendKey(), undefined);
  localStorage.SC2_SAVED = '{';
  assert.equal(readSendKey(), undefined);
  for (const key of ['other', 'SCTdemo', 'sctp123tdemo']) {
    localStorage.SC2_SAVED = JSON.stringify({ token: 'demo', user: { sendkey: key } });
    assert.equal(readSendKey(), key === 'other' ? undefined : key);
  }
  location.origin = 'https://other.example';
  assert.equal(readSendKey(), undefined);
});

test('Server酱和 Server酱³ 按 SendKey 选择服务器，表单提交标题和全文', () => {
  for (const [key, base] of [['SCTdemo', 'https://sctapi.ftqq.com'], ['sctp123tdemo', 'https://123.push.ft07.com/send']]) {
    const r = request('serverchan', key);
    assert.equal(r.method, 'POST');
    assert.equal(r.url, `${base}/${key}.send`);
    assert.deepEqual(Object.fromEntries(r.body), { title, desp: text });
  }
});

test('企业微信群机器人、Bark 和通用 Webhook 按各自格式 POST JSON', () => {
  const bot = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=demo';
  const custom = 'http://push.example:8080/path/demo';
  for (const [kind, key, url, data] of [
    ['wecom', bot, bot, { msgtype: 'text', text: { content: title + '\n' + text } }],
    ['bark', 'demo', 'https://api.day.app/demo', { title, body: text }],
    ['bark', custom, custom, { title, body: text }],
    ['webhook', custom, custom, { title, text }],
  ]) assert.deepEqual(request(kind, key), { url, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  assert.throws(() => request('wecom', custom));
  assert.deepEqual(pushPermission(custom), { origins: ['http://push.example/*'] });
  assert.throws(() => pushPermission('https://*/*'));
});

test('ntfy 中文标题只放查询参数，保留自建服务器地址已有参数', () => {
  const custom = 'https://notify.example/path/topic?priority=high';
  for (const [key, url] of [['demo', 'https://ntfy.sh/demo?'], [custom, custom + '&']])
    assert.deepEqual(request('ntfy', key), { url: url + new URLSearchParams({ title }), method: 'POST', body: text });
});

test('默认不推送，HTTP、网络和权限失败只记日志，密钥不进诊断报告', async () => {
  const store = {};
  chrome.storage = { local: { get: async () => store, set: async (o) => Object.assign(store, o) } };
  chrome.runtime = { getManifest: () => ({ version: '1' }) };
  const push = { on: true, kind: 'webhook', key: 'https://push.example/private-token' };
  let calls = 0;
  globalThis.fetch = async (url) => {
    if (++calls === 3) throw new Error(url);
    return response(url, calls === 1 ? 204 : 503);
  };
  assert.deepEqual(DEFAULT_SETTINGS.push, { on: false, kind: '', key: '' });
  for (const disabled of [DEFAULT_SETTINGS.push, { ...push, on: false }, { ...push, kind: '' }, { ...push, key: '' }])
    assert.equal(await sendPush(disabled, title, text), false);
  assert.equal(calls, 0);
  assert.equal(await sendPush(push, title, text), true);
  assert.equal(await sendPush(push, title, text), false);
  assert.equal(await sendPush(push, title, text), false);
  chrome.permissions.contains = async () => false;
  assert.equal(await sendPush(push, title, text), false);
  assert.equal(calls, 3);
  assert.equal(store.logs.length, 3);
  assert.match(store.logs[0].msg, /webhook.*503/);
  const report = await buildReport({ items: {}, settings: { push }, platforms: {}, adapters: [] });
  assert.doesNotMatch(JSON.stringify([store.logs, report]), /private-token/);
});

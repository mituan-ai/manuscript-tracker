import test from 'node:test';
import assert from 'node:assert/strict';
import { response } from './helpers/fake.mjs';
import { parseHTML } from 'linkedom';
import { PHONE_NAMES, barkKey, hasPush, ntfyTopic, pushPermission, pushRequest, pushTitle, readSendKey, removeWeChatNotice, sendPush, sendPushes, sendWeChatTest } from '../lib/push.js';
import { B, setLang } from '../lib/i18n.js';
import { buildReport } from '../lib/report.js';
import { DEFAULT_SETTINGS, getSettings } from '../lib/store.js';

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
    ['zh', 'mituan 投稿追踪：微信提醒已开启', '稿件状态变化时会发到这里。可在扩展设置里暂停或解除绑定。'],
    ['en', 'mituan: WeChat alerts on', 'Status changes will arrive here. Pause or unlink in the extension settings.'],
  ]) {
    setLang(lang);
    assert.equal(await sendWeChatTest(push), true);
    assert.deepEqual(Object.fromEntries(request.mock.calls.at(-1).arguments[1].body), { title, desp });
  }
});

const key = 'abcDEFghiJKL1234567890';
const phones = {
  bark: { on: true, key },
  ntfy: { on: true, key: ntfyTopic() },
};

test('Bark 拒绝 64 位十六进制 Device Token，仍接受常规 key 和推送地址', () => {
  const token = '0123456789aBcDeF'.repeat(4);
  assert.equal(barkKey(token), undefined);
  assert.equal(barkKey('https://api.day.app/' + token + '/内容'), undefined);
  assert.equal(barkKey(key), key);
  assert.equal(barkKey('https://api.day.app/' + key + '/内容'), key);
});

test('iPhone 从完整地址、带示例内容的文本或裸 key 提取第一段，只接受 api.day.app', () => {
  const url = 'https://api.day.app/' + key;
  for (const input of [url, url + '/', url + '/标题/测试内容?group=test', '打开 ' + url + '/复制这条\n下一行', ' ' + key + '\n'])
    assert.equal(barkKey(input), key);
  for (const input of ['', 'wrong', 'not a key', 'https://api.day.app/', 'https://api.day.app.evil.test/' + key, 'http://api.day.app/' + key, 'https://example.org/' + key])
    assert.equal(barkKey(input), undefined);
  assert.deepEqual(pushPermission('bark'), { origins: ['https://api.day.app/*'] });
  assert.deepEqual(pushRequest({ kind: 'bark', key }, title, text), {
    url: 'https://api.day.app/push', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device_key: key, title, body: text, group: 'mituan' }),
  });
});

test('安卓手机每次生成新主题，中文标题用查询参数，全文放请求体', () => {
  const key = ntfyTopic();
  // App 订阅列表直接显示订阅名，前缀要看得懂，随机部分要猜不到。
  assert.match(key, /^mituan-[a-z2-9]{12}$/);
  assert.notEqual(key, ntfyTopic());
  assert.deepEqual(pushPermission('ntfy'), { origins: ['https://ntfy.sh/*'] });
  assert.deepEqual(pushRequest({ kind: 'ntfy', key }, title, text), {
    url: 'https://ntfy.sh/' + key + '?' + new URLSearchParams({ title }), body: text,
  });
});

test('开发版微信保留，废弃地址从设置剔除', async () => {
  chrome.storage = { local: { get: async () => ({ settings: { push, otherPush: { kind: 'webhook', key } } }) } };
  assert.deepEqual(await getSettings(), { ...DEFAULT_SETTINGS, push });
});

test('三路独立开关，未配置、暂停和已移除的企业微信都不发，全部开启时并发 POST', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async (url) => response(url, 200));
  assert.deepEqual(DEFAULT_SETTINGS.push, { on: false, key: '' });
  assert.deepEqual(DEFAULT_SETTINGS.phones, {});
  assert.equal(hasPush(DEFAULT_SETTINGS), false);
  assert.deepEqual(await sendPushes(DEFAULT_SETTINGS, title, text), [false, false, false]);
  const legacy = { push: DEFAULT_SETTINGS.push, phones: { wecom: { on: true, key } } };
  assert.equal(hasPush(legacy), false);
  assert.deepEqual(await sendPushes(legacy, title, text), [false, false, false]);
  for (const key of ['other', 'sctp123tdemo', '']) assert.equal(await sendPush({ on: true, key }, title, text), false);
  for (const disabled of [{ on: false, key }, { on: true, key: '' }]) {
    const settings = { push: disabled, phones: { bark: disabled, ntfy: disabled } };
    assert.equal(hasPush(settings), false);
    assert.deepEqual(await sendPushes(settings, title, text), [false, false, false]);
  }
  assert.equal(request.mock.callCount(), 0);
  const paused = { push: { ...push, on: false }, phones: { ...phones, ntfy: { ...phones.ntfy, on: false } } };
  assert.equal(hasPush(paused), true);
  assert.deepEqual(await sendPushes(paused, title, text), [false, true, false]);
  assert.deepEqual(await sendPushes({ push, phones }, title, text), [true, true, true]);
  assert.deepEqual(request.mock.calls.slice(-3).map(({ arguments: [url, init] }) => [new URL(url).host, init.method, init.redirect]),
    ['sctapi.ftqq.com', 'api.day.app', 'ntfy.sh'].map((host) => [host, 'POST', 'error']));
});

test('Bark 400 日志提示重新复制地址且不泄露 key，500 和其他渠道保持 HTTP 状态码', async (t) => {
  const store = {};
  chrome.storage = { local: { get: async () => store, set: async (o) => Object.assign(store, o) } };
  const statuses = [400, 500, 400];
  t.mock.method(globalThis, 'fetch', async (url) => response(url, statuses.shift(), url + key));
  for (const kind of ['bark', 'bark', 'ntfy'])
    assert.equal(await sendPush({ kind, ...phones[kind] }, title, text), false);
  assert.deepEqual(store.logs.map(({ msg }) => msg), [
    B('Bark 地址无效，请重新复制 App 首页的推送地址', "Invalid Bark address. Copy the push address from the app's home screen again"),
    'HTTP 500', 'HTTP 400',
  ]);
  assert.ok(!JSON.stringify(store.logs).includes(key));
  assert.doesNotMatch(JSON.stringify(store.logs), /https?:\/\//);
});

test('单路失败不影响其余推送，日志和诊断不带地址和密钥', async (t) => {
  const store = {};
  chrome.storage = { local: { get: async () => store, set: async (o) => Object.assign(store, o) } };
  chrome.runtime = { getManifest: () => ({ version: '1' }) };
  const request = t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (String(init.body).includes(key)) throw new Error(url + init.body);
    return response(url, 204);
  });
  assert.deepEqual(await sendPushes({ push, phones }, title, text), [true, false, true]);
  request.mock.mockImplementation(async (url) => response(url, 503));
  assert.equal(await sendPush(push, title, text), false);
  t.mock.method(chrome.permissions, 'contains', async () => false);
  assert.equal(await sendPush({ kind: 'ntfy', ...phones.ntfy }, title, text), false);
  assert.equal(request.mock.callCount(), 4);
  assert.deepEqual(store.logs.map(({ source, msg }) => [source, msg]), [
    [B('苹果手机通知', 'iPhone notifications'), B('发送失败', 'Send failed')],
    [B('微信通知', 'WeChat notifications'), 'HTTP 503'],
    [B('安卓手机通知', 'Android notifications'), B('未授权', 'Access denied')],
  ]);
  const report = await buildReport({ items: {}, settings: { push, phones }, platforms: {}, adapters: [] });
  const data = JSON.stringify([store.logs, report]);
  assert.doesNotMatch(data, /day\.app|ntfy\.sh|ftqq\.com|bark|serverchan/i);
  for (const channel of Object.values(phones)) assert.ok(!data.includes(channel.key));
});

test('manifest 的可选权限覆盖各推送渠道要申请的地址', async () => {
  const { readFile } = await import('node:fs/promises');
  const manifest = JSON.parse(await readFile(new URL('../manifest.json', import.meta.url), 'utf8'));
  const patterns = [...manifest.host_permissions, ...manifest.optional_host_permissions]
    .map((p) => new RegExp('^' + p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$'));
  const origins = ['wechat', ...Object.keys(PHONE_NAMES)].flatMap((kind) => pushPermission(kind).origins).concat('https://sct.ftqq.com/*');
  for (const origin of origins) assert.ok(patterns.some((re) => re.test(origin)), origin);
});

test('超长正文按各渠道字节上限在整行处截断，中文不出现半个字', () => {
  const long = Array.from({ length: 200 }, (_, i) => `期刊 ${i}：审稿中 → 已接收`).join('\n');
  const size = (s) => new TextEncoder().encode(s).length;
  const bark = JSON.parse(pushRequest({ kind: 'bark', key }, title, long).body).body;
  const ntfy = pushRequest({ kind: 'ntfy', key: 'mituan-test' }, title, long).body;
  for (const [text, max] of [[bark, 3000], [ntfy, 4000]]) {
    assert.ok(size(text) <= max, String(size(text)));
    assert.ok(text.endsWith('\n…') && !text.includes('\uFFFD'));
    assert.match(text.split('\n').at(-2), /^期刊 \d+：审稿中 → 已接收$/);
  }
});

// 验证权限变化时的脚本注册、撤销和失败恢复。
import test from 'node:test';
import assert from 'node:assert/strict';
import { EM_CLASSIC } from '../lib/em-login.js';
import { LOGIN_PERMISSION } from '../lib/hosts.js';
import { events, alarms, stored, scripts, send } from './helpers/background.mjs';

test('OAE 授权后只在两个列表路径注册响应脚本，撤权即移除', async (t) => {
  const home = 'https://www.oaecenter.com';
  let granted = true;
  t.mock.method(chrome.permissions, 'contains', async ({ origins }) => granted && origins[0] === home + '/*');
  await events.startup();
  assert.deepEqual(scripts.get('oae-response'), {
    id: 'oae-response', matches: [home + '/author_manuscript', home + '/co_authored_manscripts'],
    js: ['content/oae.js'], world: 'MAIN', runAt: 'document_start',
  });
  assert.ok(!scripts.has('login-extra'));
  granted = false;
  await events.removed();
  assert.ok(!scripts.has('oae-response'));
});

test('SSPH+ 只给已授权的登录站注册响应脚本，撤回权限后移除', async (t) => {
  let granted = true;
  t.mock.method(chrome.permissions, 'contains', async ({ origins }) => granted && origins[0] === LOGIN_PERMISSION.ssph);
  await events.startup();
  assert.deepEqual(scripts.get('login-extra').matches, ['https://www.ssph-journal.org/*']);
  assert.deepEqual(scripts.get('frontiers-response').matches, ['https://www.ssph-journal.org/people/login*']);
  granted = false;
  await events.removed();
  assert.ok(!scripts.has('frontiers-response'));
});

test('启动时登录脚本暂时无法读取，重试注册并继续同步登录响应脚本和启动闹钟', async (t) => {
  const register = t.mock.method(chrome.scripting, 'registerContentScripts');
  register.mock.mockImplementationOnce(async () => { throw new Error('无法为脚本加载 JavaScript“content/login.js”。'); });
  await events.startup();
  assert.equal(register.mock.calls.filter(({ arguments: [[def]] }) => def.id === 'login-extra').length, 2);
  assert.ok(scripts.get('login-extra').matches.includes(LOGIN_PERMISSION.frontiers));
  assert.ok(scripts.has('frontiers-response'));
  assert.ok(alarms.has('startup'));
  assert.deepEqual(stored.logs, []);
});

test('权限变动时 EM 脚本更新连续失败，保留旧注册并在下一次同步恢复', async (t) => {
  const old = { id: 'em-login', matches: [] };
  scripts.set(old.id, old);
  stored['state:web'] = { pages: { demo: { url: EM_CLASSIC + '/demo/' } } };
  const update = t.mock.method(chrome.scripting, 'updateContentScripts', async () => {
    throw new Error('スクリプトを更新できませんでした');
  });
  await events.added({});
  assert.equal(update.mock.callCount(), 2);
  assert.equal(scripts.get(old.id), old);
  assert.ok(scripts.has('login-extra'));
  assert.deepEqual(stored.logs.map((e) => e.level), ['warn']);
  assert.match(stored.logs.at(-1).msg, /em-login/);
  update.mock.restore();
  await events.removed();
  assert.deepEqual(scripts.get(old.id).matches, [EM_CLASSIC + '/*']);
});

test('手动连接时登录脚本重试仍失败，界面能收到错误', async (t) => {
  const error = 'Invalid match pattern';
  const register = t.mock.method(chrome.scripting, 'registerContentScripts', async () => { throw new Error(error); });
  const result = await send('session', { id: 'frontiers', connect: true });
  assert.equal(register.mock.callCount(), 2);
  assert.equal(result.ok, false);
  assert.equal(result.error, error);
});

test('后台注册报错不含文件名时仍重试一次，失败后继续启动', async (t) => {
  const register = t.mock.method(chrome.scripting, 'registerContentScripts', async ([def]) => {
    if (def.id === 'login-extra') throw new Error('無法註冊指令碼');
    scripts.set(def.id, def);
  });
  await events.startup();
  assert.equal(register.mock.calls.filter(({ arguments: [[def]] }) => def.id === 'login-extra').length, 2);
  assert.ok(scripts.has('frontiers-response'));
  assert.ok(alarms.has('startup'));
  assert.deepEqual(stored.logs.map((e) => e.level), ['warn']);
  assert.match(stored.logs[0].msg, /login-extra/);
});

for (const method of ['getRegisteredContentScripts', 'unregisterContentScripts']) {
  test(`启动时 ${method} 连续失败仍同步其他脚本和闹钟`, async (t) => {
    scripts.set('web-capture', { id: 'web-capture' });
    const original = chrome.scripting[method];
    let attempts = 0;
    t.mock.method(chrome.scripting, method, async (filter) => {
      if (filter.ids[0] !== 'web-capture') return original(filter);
      attempts++;
      throw new Error('unavailable');
    });
    await events.startup();
    assert.equal(attempts, 2);
    assert.deepEqual(stored.logs.map((e) => e.level), ['warn']);
    assert.ok(scripts.has('login-extra'));
    assert.ok(alarms.has('startup'));
  });
}

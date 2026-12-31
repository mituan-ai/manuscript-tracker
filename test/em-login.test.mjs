import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import './helpers/fake.mjs';
import web from '../adapters/web.js';
import { EXTRACTORS } from '../lib/extract.js';
import { credentialOriginOk } from '../lib/http.js';
import { cleanVault } from '../lib/backup.js';
import { authRejected, needHuman } from '../lib/errors.js';

const base = 'https://www.editorialmanager.com/';
const login = (code) => base + code + '/login.asp';
const identity = (code) => 'https://id.editorialmanager.com/?journalAcronym=' + code +
  '&redirectUrl=' + base + code + '/RequiredRegistrationQuestions.aspx&embedded=true&provider=ELSEVIER';

test('经典 EM 只允许本刊 HTTPS 登录表单和同刊的统一登录回跳', () => {
  assert.ok(credentialOriginOk('em:demo', login('DEMO')));
  for (const url of [login('other'), login('demo2'), login('demo%2fother'), login('demo/../other'),
    login('demo').replace('www.', ''), login('demo').replace('www.', 'fake.www.'),
    login('demo').replace('https:', 'http:'), login('demo').replace('.com/', '.com:444/'),
    login('demo').replace('www.', 'user@www.'), identity('demo')]) assert.equal(credentialOriginOk('em:demo', url), false, url);
  assert.ok(credentialOriginOk('emsubmit', identity('demo'), 'demo'));
  for (const url of [identity('other'), identity('demo').replace('/demo/', '/other/'), identity('demo') + '&journalAcronym=other',
    identity('demo').replace('id.', 'fake.id.'), identity('demo').replace('https:', 'http:'),
    identity('demo').replace('.com/', '.com:8443/'), identity('demo').replace('ELSEVIER', 'OTHER'),
    identity('demo').replace('www.', 'fake.'), login('demo')]) assert.equal(credentialOriginOk('emsubmit', url, 'demo'), false, url);
  assert.equal(credentialOriginOk('emsubmit', identity('demo')), false);
});

test('备份仅恢复合法的按刊账号和原有共用账号', () => {
  const ids = ['em:demo-1', 'emsubmit', 'em:', 'em:Demo', 'em:demo/other', 'em:../demo'];
  const creds = Object.fromEntries(ids.map((k) => [k, { username: 'local', password: 'offline' }]));
  assert.deepEqual(Object.keys(cleanVault({ creds }).creds), ids.slice(0, 2));
});

function fixture(journals, creds = {}) {
  const events = [], logs = [], urls = [];
  let state = { pages: {} };
  for (const code in journals) {
    const site = 'editorialmanager.com/' + code;
    state.pages[site] = { site, url: base + code + '/default2.aspx', journal: code, family: 'other-publishers' };
  }
  const ctx = {
    getState: async () => state, updateState: async (fn) => { state = fn(state); },
    getCred: async (id) => creds[id] ? { ...creds[id], id } : null,
    extract: async (name, html, url) => EXTRACTORS[name](parseHTML('<html><body>' + html + '</body></html>').document, url),
    log: (message) => logs.push(message),
    request: async (url) => {
      const code = new URL(url).pathname.split('/')[1];
      const journal = journals[code];
      if (url === login(code)) return { ok: true, url, text: '<input type="hidden" id="hdnUseIdentityLogin" value="' +
        (journal.unknown ? '' : journal.shared ? 'True' : 'False') + '">' };
      events.push('read:' + code);
      return { ok: true, url, text: journal.active
        ? '<table><tr><th>Manuscript ID</th><th>Status</th></tr><tr><td>' + code + '-1</td><td>Submitted</td></tr></table>'
        : '<input type="password">' };
    },
    signIn: async (options) => {
      urls.push(options.url);
      const code = options.site;
      events.push('login:' + code + ':' + (options.credId || '-') + ':' + options.maxAttempts);
      const journal = journals[code];
      if (journal.error) throw journal.error;
      if (journal.form) return null;
      for (const j of Object.values(journals)) j.active = false;
      journal.active = true;
      return true;
    },
  };
  return { run: (options) => web.run({ ...ctx, ...options }), events, logs, urls, state: () => state };
}

test('EM 有按刊账号时两种刊均从本刊登录，统一刊没有任何账号时借 Identity 会话', async () => {
  const f = fixture({ a: { shared: true }, b: {} }, { 'em:a': {}, 'em:b': {} });
  assert.equal((await f.run()).items.length, 2);
  assert.deepEqual(f.urls, [login('a'), login('b')]);
  const borrowed = fixture({ c: { shared: true } });
  await borrowed.run();
  assert.deepEqual(borrowed.events, ['read:c', 'login:c:-:1', 'read:c']);
  assert.equal(decodeURIComponent(borrowed.urls[0]), identity('c'));
});

test('经典 EM 先读有效期刊，再逐刊登录并立即读，人工验证不影响下一刊', async () => {
  const f = fixture({ a: { error: needHuman('captcha') }, b: {}, c: { active: true }, d: {} },
    { 'em:a': {}, 'em:b': {}, 'em:d': {} });
  const result = await f.run();
  assert.deepEqual(result.items.map((it) => it.key), ['c', 'b', 'd'].map((x) => 'web:editorialmanager.com/' + x + ':' + x + '-1'));
  assert.deepEqual(f.events, ['read:a', 'read:b', 'read:c', 'read:d', 'login:a:em:a:1', 'login:b:em:b:1', 'read:b', 'login:d:em:d:1', 'read:d']);
  assert.equal(f.state().pages['editorialmanager.com/a'].status, 'expired');
});

test('查询频率：同组有成功的期刊时，过期的经典 EM 不在每个分钟档周期重开登录窗口', async (t) => {
  t.mock.method(globalThis, 'setTimeout', (fn) => setImmediate(fn));
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const f = fixture({ a: { error: needHuman('captcha') }, b: { active: true } }, { 'em:a': {} });
  const scheduled = { scheduled: true, settings: { interval: 10 } };
  const first = await f.run(scheduled);
  assert.equal(first.checked, true);
  assert.deepEqual(first.warnings, []);
  t.mock.timers.tick(12 * 60000);
  assert.equal((await f.run(scheduled)).items[0].manuscriptId, 'b-1');
  assert.deepEqual(f.events, ['read:a', 'read:b', 'login:a:em:a:1', 'read:b']);
  t.mock.timers.tick(48 * 60000);
  await f.run(scheduled);
  await f.run({ ...scheduled, scheduled: false });
  assert.equal(f.events.filter((e) => e.startsWith('login:a:')).length, 3);
});

test('统一登录借会话，真停在表单就结束，独立账号缺失和未知类型不开窗口', async () => {
  const f = fixture({ a: { shared: true }, b: { shared: true, form: true }, c: {}, d: { unknown: true } }, { 'em:d': {} });
  assert.equal((await f.run()).items.length, 1);
  assert.deepEqual(f.events.slice(4), ['login:a:-:1', 'read:a', 'login:b:-:1']);
  assert.deepEqual(Object.values(f.state().pages).map((p) => p.status), ['ok', 'expired', 'expired', 'expired']);
});

test('统一刊已有账号不依赖 Identity 权限，无账号未获授权时保持过期', async () => {
  const f = fixture({ a: { shared: true } }, { emsubmit: {}, 'em:a': {} });
  await f.run();
  assert.deepEqual(f.events, ['read:a', 'login:a:em:a:1', 'read:a']);
  const before = chrome.permissions.contains;
  try {
    chrome.permissions.contains = async ({ origins }) => !origins.includes('https://id.editorialmanager.com/*');
    const local = fixture({ a: { shared: true } }, { 'em:a': {} });
    await local.run();
    assert.deepEqual(local.urls, [login('a')]);
    for (const creds of [{}, { emsubmit: {} }]) {
      const denied = fixture({ a: { shared: true } }, creds);
      await denied.run();
      assert.deepEqual(denied.events, ['read:a']);
      assert.equal(denied.state().pages['editorialmanager.com/a'].status, 'expired');
    }
  } finally { chrome.permissions.contains = before; }
});

test('错密不写入日志和平台状态，也不阻断其他期刊', async () => {
  const f = fixture({ a: { error: authRejected('private-password') }, b: {} }, { 'em:a': {}, 'em:b': {} });
  await f.run();
  assert.deepEqual(f.events.slice(2), ['login:a:em:a:1', 'login:b:em:b:1', 'read:b']);
  assert.doesNotMatch(JSON.stringify([f.state(), f.logs]), /private-password/);
});

test('经典 EM 在网址规范化前拒绝显式的 HTTPS 默认端口', () => {
  assert.equal(credentialOriginOk('em:demo', login('demo').replace('.com/', '.com:443/')), false);
  assert.equal(credentialOriginOk('emsubmit', identity('demo').replace('.com/', '.com:443/'), 'demo'), false);
});

test('折叠登录被拒只停本刊这份凭据，更新后可再续登', async t => {
  t.mock.method(globalThis, 'setTimeout', fn => setImmediate(fn));
  const a = { shared: true, error: authRejected() };
  const local = { savedAt: 1 };
  const f = fixture({ a, b: { shared: true } }, { 'em:a': local, 'em:b': { savedAt: 1 } });
  assert.equal((await f.run()).items.length, 1);
  await f.run();
  assert.deepEqual(f.urls, [login('a'), login('b')]);
  a.error = null;
  local.savedAt++;
  await f.run();
  assert.deepEqual(f.urls, [login('a'), login('b'), login('a')]);
});

test('EM 统一刊优先本刊用户名，保留中间空格，只有缺按刊账号才用旧 emsubmit 登录 Identity', async t => {
  t.mock.method(globalThis, 'setTimeout', fn => setImmediate(fn));
  const f = fixture({ a: { shared: true }, b: { shared: true }, c: { shared: true }, d: {}, e: { shared: true } }, {
    'em:a': { username: 'DemoUser' }, 'em:b': { username: 'Demo User' }, emsubmit: { username: 'identity' },
    'em:e': { rejected: true },
  });
  const sent = [];
  await f.run({ signIn: async opts => {
    sent.push([opts.site, opts.credId, opts.credential?.username, decodeURIComponent(opts.url)]);
    return null;
  } });
  assert.deepEqual(sent, [
    ['a', 'em:a', 'DemoUser', login('a')], ['b', 'em:b', 'Demo User', login('b')], ['c', 'emsubmit', 'identity', identity('c')],
  ]);
});

test('保存 EM 账号后仅验证本刊，常规查询仍读所有刊', async t => {
  t.mock.method(globalThis, 'setTimeout', fn => setImmediate(fn));
  const f = fixture({ a: { active: true }, b: { active: true } });
  await f.run({ webSites: new Set(['editorialmanager.com/b']) });
  assert.deepEqual(f.events, ['read:b']);
  await f.run();
  assert.deepEqual(f.events, ['read:b', 'read:a', 'read:b']);
});

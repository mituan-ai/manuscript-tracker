import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import { mockWorkerTab } from './helpers/fake.mjs';
import frontiers, { ssph, parseProjects } from '../adapters/frontiers.js';
import { sessionSiteOf, connectionOrigins, platformOrigins, queryOrigins } from '../lib/hosts.js';
import { credentialOriginOk } from '../lib/http.js';
import { cleanVault } from '../lib/backup.js';
import { NATIVE_HOSTS } from '../lib/scan.js';
import { resolveItems } from '../lib/normalize.js';
import { familyOf } from '../lib/view.js';
import { onWorkerPage, onWorkerAttempt, signInTab } from '../lib/worker.js';

const board = 'https://myfrontiers.ssph-journal.org/overview';
const projects = 'https://myfrontiers.ssph-journal.org/projects?tab=all';
const login = 'https://www.ssph-journal.org/people/login?returnUrl=demo';
const link = 'https://www.ssph-journal.org/register/link-account';
const api = 'https://ebhub-api.ssph-journal.org/v2/projects';
const action = 'https://ssph-journal.org/submission/submit';
const account = { username: 'demo@example.invalid', password: 'offline-only' };
const author = { assignmentType: 'authoring', manuscriptId: 73, journal: 'Test Journal', title: 'Demo', stage: 'rejectionRecommended', actionUrl: action };
const empty = { status: 204, text: '' };
const expired = { status: 401, text: '' };

test('SSPH+ 与 Frontiers 共用卡片，只申请本站三项可选权限，登录账号不能跨站使用', async (t) => {
  assert.equal(familyOf('ssph').id, 'frontiers');
  assert.equal(ssph.openUrl, board);
  const origins = ['myfrontiers', 'ebhub-api', 'www'].map((sub) => 'https://' + sub + '.ssph-journal.org/*');
  for (const fn of [platformOrigins, connectionOrigins, queryOrigins]) assert.deepEqual(fn('ssph'), origins);
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url)));
  assert.ok(manifest.optional_host_permissions.includes('https://*/*'));
  assert.ok(!manifest.host_permissions.some((x) => x.includes('ssph-journal.org')));
  for (const url of [board, projects, login, action, 'https://review.ssph-journal.org/review/73']) {
    assert.equal(sessionSiteOf(url), 'ssph');
    assert.ok(NATIVE_HOSTS.test(new URL(url).hostname));
  }
  for (const url of [board.replace('https:', 'http:'), board.replace('.org', '.org.invalid'), board.replace('myfrontiers', 'user@myfrontiers')])
    assert.equal(sessionSiteOf(url), null);
  assert.equal(cleanVault({ creds: { ssph: account } }).creds.ssph.username, account.username);
  assert.ok(credentialOriginOk('ssph', login));
  assert.ok(!credentialOriginOk('frontiers', login));
  for (const url of [board, link, login.replace('ssph-journal', 'frontiersin'), login.replace('.org', '.org.invalid'), login.replace('login', 'login/reset')])
    assert.ok(!credentialOriginOk('ssph', url), url);
  t.mock.method(chrome.permissions, 'contains', async (p) => { assert.deepEqual(p.origins, origins); return false; });
  await assert.rejects(ssph.run({ request: assert.fail, signIn: assert.fail }), { code: 'need-credential' });
});

test('SSPH+ 只把 204 和有效空列表当零篇，200 空正文或结构不符仍报解析错误', async () => {
  const run = (r) => ssph.run({ request: async () => r, signIn: assert.fail });
  assert.deepEqual(await run(empty), { items: [] });
  assert.deepEqual(await run({ status: 200, text: '{"items":[]}' }), { items: [] });
  for (const text of ['', '{}', '<html>unknown</html>']) await assert.rejects(run({ status: 200, text }), { code: 'parse-error' });
  await assert.rejects(ssph.run({ request: async () => expired, signIn: async () => null }), { code: 'need-human', message: /登录一次 SSPH\+/ });
});

test('SSPH+ 401 用本站账号续登，回到看板后查作者稿，排除草稿和其他身份，同号稿件分站保存', async () => {
  let calls = 0;
  const { items } = await ssph.run({
    request: async (url) => {
      assert.equal(url, api);
      const rows = [author, { assignmentType: 'draftSubmission' }, { assignmentType: 'reviewing' }];
      return calls++ ? { status: 200, text: JSON.stringify({ total: 3, items: rows }) } : expired;
    },
    signIn: async (opts) => {
      assert.deepEqual([opts.credId, opts.url, opts.maxAttempts], ['ssph', board, 1]);
      assert.ok(opts.atLogin({ status: 'complete', url: login }));
      assert.ok(!opts.atLogin({ status: 'complete', url: login.replace('ssph-journal', 'frontiersin') }));
      for (const url of [board, projects]) assert.ok(opts.ready({}, { url }));
      for (const url of [frontiers.openUrl, login, board + '/other']) assert.ok(!opts.ready({}, { url }));
      return opts.check();
    },
  });
  assert.equal(calls, 2);
  assert.deepEqual(items.map((x) => [x.platform, x.key, x.url]), [['ssph', 'ssph:73', action]]);
  assert.equal(resolveItems({ [items[0].key]: items[0] })[0].stage, 'deciding');
  const [original] = parseProjects({ items: [author] }).items;
  assert.equal(original.key, 'frontiers:73');
  assert.equal(original.url, frontiers.openUrl);
  for (const url of ['https://review.ssph-journal.org/review/73', action.replace('.org', '.org.invalid'), frontiers.openUrl]) {
    const [row] = parseProjects({ items: [{ ...author, actionUrl: url }] }, undefined, 'ssph').items;
    assert.equal(row.url, url.startsWith('https://review.') ? url : board);
  }
});

const source = (file) => readFileSync(new URL('../content/' + file, import.meta.url), 'utf8');
async function loginPage(manual, code) {
  const { document, Event, HTMLInputElement } = parseHTML('<html><body><input name="emailAddress"><input type="password" name="password"><button id="button-login">Log in with email</button></body></html>');
  for (const el of document.querySelectorAll('*')) el.getClientRects = () => [{}];
  const messages = [], window = {};
  window.top = window;
  const runtime = { id: 'test', onMessage: { addListener() {} }, sendMessage: async (msg) => {
    messages.push(msg);
    if (msg.type === 'tracker:hello') return manual ? { role: 'normal', capture: true } : { role: 'worker', ...account };
    if (msg.type === 'tracker:page') onWorkerPage(7, msg.page);
    if (msg.type === 'tracker:attempt') return { ok: onWorkerAttempt(7, msg) };
  } };
  class XMLHttpRequest extends EventTarget { open() {} }
  const context = { location: new URL(login), window, document, URL, Event, HTMLInputElement, XMLHttpRequest,
    chrome: { runtime }, addEventListener() {}, setTimeout(fn, ms) { if (ms === 400) fn(); } };
  const user = document.querySelector('[name=emailAddress]'), pass = document.querySelector('[name=password]');
  const button = document.querySelector('button');
  button.addEventListener('click', () => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/onboarding-ui/v1/session/login');
    Object.assign(xhr, { status: 412, responseText: JSON.stringify({ Code: code }) });
    queueMicrotask(() => xhr.dispatchEvent(new globalThis.Event('loadend')));
  });
  runInNewContext(source('frontiers.js'), context);
  runInNewContext(source('login.js'), context);
  await new Promise(setImmediate);
  if (manual) {
    user.value = account.username;
    pass.value = account.password;
    button.click();
    await new Promise(setImmediate);
  }
  assert.deepEqual([user.value, pass.value], [account.username, account.password]);
  return messages;
}

test('SSPH+ 手动登录只暂存本站账号，收到 412 Code 6 通知后台丢弃', async () => {
  const messages = await loginPage(true, 6);
  assert.deepEqual(messages.map((m) => [m.type, m.platform]), [
    ['tracker:hello', 'ssph'], ['tracker:capture', 'ssph'], ['tracker:loginError', 'ssph'],
  ]);
});

test('SSPH+ 自动续登遇 412 Code 6 停用错密，Code 66 或跳转关联页须本人处理', async (t) => {
  t.mock.method(globalThis, 'setTimeout', (fn) => setImmediate(fn));
  for (const code of [6, 66, null]) {
    const closed = [];
    mockWorkerTab(t, 7, {
      async get() {
        if (code) await loginPage(false, code);
        return { status: 'complete', url: code ? login : link };
      },
      remove: async (id) => closed.push(id),
    });
    const ctx = { platform: 'ssph', log() {}, request: async () => expired, signIn: (opts) => signInTab(ctx, opts),
      getCred: async (id) => { assert.equal(id, 'ssph'); return account; } };
    await assert.rejects(ssph.run(ctx), code === 6 ? { code: 'auth-rejected' } :
      { code: 'need-human', tabId: 7, message: /请先在 SSPH\+ 网站登录一次完成账号关联/ });
    assert.deepEqual(closed, code === 6 ? [7] : []);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import './fake.mjs';
import spie, { spieSignedIn } from '../adapters/spie.js';
import { connectionOrigins, sessionSiteOf } from '../lib/hosts.js';
import { credentialOriginOk, trackedRequest } from '../lib/http.js';
import { cleanVault, newItems } from '../lib/backup.js';
import { NATIVE_HOSTS } from '../lib/scan.js';
import { stageOf } from '../lib/normalize.js';
import { signInWindow, onWorkerAttempt } from '../lib/worker.js';

const hub = 'https://authorhub.spie.org', oauth = 'https://oauth.spie.org';
const board = hub + '/dashboard', login = oauth + '/Account/Login', options = login + 'Options';
const passwordUrl = login + 'WithPassword?returnUrl=%2F';
const account = { username: 'demo_author', password: 'offline-only' };
const key = 'oidc.user:https://oauth.spie.org:d6a4ff5c-f8c0-490c-8f8c-12017a40c2d4';
const session = { access_token: 'demo-token', expires_at: Date.now() / 1000 + 3600, profile: { sub: 'ID+1', spie_web_username: account.username } };
const row = {
  trackingNumber: 'TEST-1', htmlTitle: '<i>A</i> &amp; <math><mi>B</mi></math>', journalCode: 'TEST', journalTitle: 'Demo Journal',
  dateSubmitted: '2026-01-02T15:04:05Z', lastActivity: '2026-01-03T08:05:06.097', submissionStatus: '100000000', pubStatus: 'In review',
};
const draft = { ...row, trackingNumber: 'TEST-2', submissionStatus: '166000000', dateSubmitted: null, pubStatus: 'Incomplete' };

test('SPIE 只申请两站可选权限，用户名可进凭证库，密码只交给 OAuth 登录页', () => {
  assert.equal(sessionSiteOf(board), 'spie');
  assert.deepEqual(connectionOrigins('spie'), [hub + '/*', oauth + '/*']);
  assert.ok(NATIVE_HOSTS.test('authorhub.spie.org'));
  assert.equal(cleanVault({ creds: { spie: account } }).creds.spie.username, account.username);
  for (const url of [login, options + '?returnUrl=%2F', passwordUrl]) {
    assert.equal(sessionSiteOf(url), 'spie');
    assert.ok(credentialOriginOk('spie', url));
  }
  for (const url of [board, oauth + '/connect/token', login + 'Other', login + 'WithPasswordOther', login.replace('https:', 'http:'), login.replace('.org', '.org.invalid')])
    assert.ok(!credentialOriginOk('spie', url), url);
});

test('SPIE 用前端数字枚举区分同名 In review，未知码不猜决定', () => {
  for (const [stage, codes] of Object.entries({
    submitted: [166000002, 100000018], editor: [100000000], reviewing: [100000009, 100000010, 100000025],
    deciding: [100000002, 100000017], revision: [100000001, 100000011, 100000020, 100000023],
    accepted: [100000004, 100000006, 100000008, 100000015, 100000016, 100000019, 100000021],
    rejected: [100000003], withdrawn: [100000005], transferred: [100000007], expired: [100000012, 100000024],
    unknown: [100000013, 100000014, 100000022, 166000000, 999999999],
  })) for (const code of codes) assert.equal(stageOf('In review', String(code), 'spie'), stage, String(code));
});

// 真正走 signInWindow 和注入函数，只有窗口、网络与 OIDC 存储用合成数据。
function mock(t, pages, responses, cred = account) {
  t.mock.method(globalThis, 'setTimeout', (fn) => setImmediate(fn));
  t.after(() => { delete chrome.windows; delete chrome.tabs; delete chrome.scripting; });
  const requests = [], calls = [], events = [], results = [];
  const ctx = { platform: 'spie', log() {}, getCred: async () => cred, request: trackedRequest(requests), signIn: (opts) => signInWindow(ctx, opts) };
  chrome.windows = {
    create: async (opts) => { events.push([opts.url, opts.state]); return { id: 2, tabs: [{ id: 3 }] }; },
    remove: async () => events.push('closed'),
  };
  let current;
  chrome.tabs = {
    get: async (id) => {
      current = pages.shift();
      if (!current) return null;
      if (typeof current !== 'string') return { status: 'complete', url: board };
      if (cred && onWorkerAttempt(id)) events.push(current);
      return { status: 'complete', url: current };
    },
    update: async (id, opts) => events.push(opts.url),
  };
  const { document } = parseHTML('<html></html>');
  // linkedom 的 DocumentFragment.textContent 固定为 null，模板元素自身可读到解析后的文本。
  const template = document.createElement('template');
  Object.defineProperty(template, 'content', { get: () => ({ textContent: template.textContent }) });
  document.createElement = () => template;
  chrome.scripting = { executeScript: async ({ func, args }) => {
    const read = runInNewContext('(' + func + ')', {
      location: new URL(board), document, URL, URLSearchParams, AbortSignal,
      localStorage: { getItem: (k) => k === key ? JSON.stringify(current) : null },
      fetch: async (url, opts) => {
        calls.push([String(url), opts.method, opts.headers.Authorization, opts.headers['Content-Type'], opts.body]);
        const r = responses.shift();
        return r instanceof Response ? r : Response.json(r);
      },
    });
    const result = structuredClone(await read(...(args || [])));
    results.push(result);
    return [{ result }];
  } };
  return { run: () => spie.run(ctx), events, calls, requests, results };
}

test('SPIE 等页面静默续期，用 sub 和 Bearer 无正文 POST，过滤草稿，标题去标签，备份保留状态码', async (t) => {
  const accepted = { ...row, trackingNumber: 'TEST-3', submissionStatus: 100000004, pubStatus: 'Accepted' };
  const m = mock(t, [{}, { ...session, expires_at: 1 }, session], [{ status: true, data: [row, draft, accepted] }]);
  const { items } = await m.run();
  assert.deepEqual(m.calls, [[hub + '/api/GeneralUserSubmission/GetSubmissionsByContact?contactId=ID%2B1', 'POST', 'Bearer demo-token', 'application/json', undefined]]);
  assert.doesNotMatch(JSON.stringify(m.results), /demo-token|ID\+1|demo_author/);
  assert.deepEqual(items.map((i) => [i.manuscriptId, i.status, stageOf(i.status, i.section, i.platform)]),
    [['TEST-1', 'In review', 'editor'], ['TEST-3', 'Accepted', 'accepted']]);
  const [item] = items;
  assert.equal(item.title, 'A & B');
  assert.equal(item.venue, row.journalTitle);
  assert.equal(m.results.at(-1).rows[1].url, hub + '/submission/landing?journal=TEST&trackingNumber=TEST-2&wizardType=js');
  assert.equal(item.submittedAt, Date.parse(row.dateSubmitted));
  assert.equal(item.updatedAt, new Date(2026, 0, 3, 8, 5, 6, 97).getTime());
  assert.equal(item.url, board + '/details?journal=TEST&trackingNumber=TEST-1&wizardType=js');
  assert.equal(newItems({}, { [item.key]: item }, new Set(['spie']))[item.key].section, '100000000');
});

test('SPIE 手动登录回跳要核对账号和有效会话，只返回核对结果', async (t) => {
  const m = mock(t, [{}, { ...session, expires_at: 1 }, session, session], []);
  for (const [username, expected] of [[account.username, false], [account.username, false], ['other', false], [account.username, true]]) {
    await chrome.tabs.get(3);
    assert.equal(await spieSignedIn(3, username), expected);
  }
  assert.deepEqual(m.calls, []);
  assert.doesNotMatch(JSON.stringify(m.results), /demo-token|ID\+1|demo_author/);
});

test('SPIE 仅成功空列表或全是草稿算零篇，失败响应、残缺稿件不算', async (t) => {
  for (const data of [[], [draft]]) assert.deepEqual(await mock(t, [session], [{ status: true, data }]).run(), { items: [] });
  for (const response of [{ status: false, data: [] }, { status: true }, new Response('<html>'), { status: true, data: [row, { ...row, pubStatus: '' }] }])
    await assert.rejects(mock(t, [session, session], [response]).run(), { code: 'parse-error' });
});

test('SPIE 无账号遇登录页、连续 401 或续登后仍 401 都报过期，最多重读一次', async (t) => {
  const unauthorized = () => new Response(null, { status: 401 });
  for (const [pages, cred, count] of [[[login], null, 0], [[session], null, 1], [[session, session], account, 2], [[login, options, session], account, 1]]) {
    const m = mock(t, pages, [unauthorized(), unauthorized()], cred);
    await assert.rejects(m.run(), { code: 'need-human', message: /SPIE/ });
    assert.equal(m.calls.length, count);
    assert.equal(m.events.at(-1), 'closed');
  }
  const m = mock(t, [session, login, options, session], [unauthorized(), { status: true, data: [row] }]);
  assert.equal((await m.run()).items.length, 1);
  assert.deepEqual(m.events, [[board, 'minimized'], board, login, options, 'closed']);
  assert.deepEqual(m.requests.map((r) => r.status), [401, 200]);
});

const script = readFileSync(new URL('../content/login.js', import.meta.url), 'utf8');
async function formPage(second, { action = '/Account/LoginOptions', passwordAction = passwordUrl, url = second ? options : login, error = '', username = account.username, manual = false } = {}) {
  const { document, Event } = parseHTML(`<html><body><form id="LoginForm" method="post" ${second ? 'action="' + action + '?returnUrl=%2F"' : ''}>
    <input type="hidden" name="LoginStage" id="LoginStage" value="${second ? 'LoginOptions' : 'UsernameEntry'}">
    <input type="${second ? 'hidden' : 'text'}" name="Username" id="Username" value="${second ? username : ''}">
    ${second ? '<input type="radio" name="SelectedLoginMethod" value="email" checked><input type="radio" name="SelectedLoginMethod" id="passwordOption" value="password"><input type="password" name="Password" id="Password">' : ''}
    ${error}<button type="submit" id="continue-button" ${second ? '' : 'formaction="' + action + '"'}>Continue</button></form></body></html>`);
  const form = document.querySelector('form'), button = document.querySelector('button');
  const radio = document.querySelector('#passwordOption'), pass = document.querySelector('#Password');
  const messages = [], clicks = [], window = {};
  window.top = window;
  form.method = 'post';
  form.action = new URL(form.getAttribute('action') || login, oauth).href;
  button.formAction = new URL(action, oauth).href;
  for (const el of document.querySelectorAll('*')) {
    el.form = form;
    el.getClientRects = () => el.type === 'hidden' || el === pass && !radio.checked ? [] : [{}];
  }
  radio?.addEventListener('click', () => {
    radio.checked = true;
    form.action = passwordAction;
    button.textContent = 'Sign In';
  });
  document.addEventListener('click', (e) => clicks.push(e.target.id));
  const runtime = { id: 'demo', onMessage: { addListener() {} }, sendMessage: async (msg) => {
    messages.push(msg);
    if (msg.type === 'tracker:hello') return manual ? { role: 'normal', capture: true } : { role: 'worker', ...account };
    return { ok: true };
  } };
  runInNewContext(script, { chrome: { runtime }, window, document, Event, location: new URL(url), URL, setTimeout(fn, ms) { if (ms === 400) fn(); } });
  await new Promise(setImmediate);
  return { messages, clicks, radio, button, form, user: document.querySelector('#Username'), pass };
}

test('SPIE 分两次提交用户名和密码，先选密码方式，识别用户名错误，拒绝外站或错账号表单', async () => {
  const first = await formPage(false);
  assert.equal(first.user.value, account.username);
  assert.deepEqual(first.clicks, ['continue-button']);
  const second = await formPage(true);
  assert.equal(second.form.action, passwordUrl);
  assert.equal(second.pass.value, account.password);
  assert.deepEqual(second.clicks, ['passwordOption', 'continue-button']);
  const failure = await formPage(false, { error: '<div class="danger">We could not complete your Sign in request.</div>' });
  assert.deepEqual(failure.clicks, []);
  assert.ok(failure.messages.some((m) => m.loginError));
  assert.ok(failure.messages.some((m) => m.type === 'tracker:attempt' && m.error));
  for (const bad of [await formPage(false, { action: 'https://other.invalid/' }), await formPage(true, { action: '/other' }), await formPage(true, { username: 'other' })]) {
    assert.deepEqual(bad.clicks, []);
    assert.ok(!bad.pass?.value);
  }
});

test('SPIE 仅选中密码方式后允许 LoginWithPassword，防止密码交给错误地址', async () => {
  for (const second of [false, true]) {
    const page = await formPage(second, { action: '/Account/LoginWithPassword' });
    assert.deepEqual(page.clicks, []);
  }
  for (const passwordAction of [options, passwordUrl.replace('.org', '.org.invalid')]) {
    const page = await formPage(true, { passwordAction });
    assert.deepEqual(page.clicks, ['passwordOption']);
    assert.ok(!page.pass.value);
  }
});

test('SPIE 密码提交后停在 LoginWithPassword 的错误页，报告登录失败，避免误报缺少表单', async () => {
  const page = await formPage(true, { url: passwordUrl, action: '/Account/LoginWithPassword', error: '<div class="danger">We could not complete your Sign in request.</div>' });
  assert.ok(page.messages.some((m) => m.platform === 'spie' && m.loginError));
  assert.ok(page.messages.some((m) => m.type === 'tracker:attempt' && m.error));
  assert.ok(!page.messages.some((m) => m.page?.kind === 'missing-form'));
  assert.deepEqual(page.clicks, []);
});

test('SPIE 手动登录只记选了密码的第二步，默认邮件方式不记', async () => {
  const m = await formPage(true, { manual: true });
  m.pass.value = account.password;
  m.button.click();
  assert.ok(!m.messages.some((msg) => msg.type === 'tracker:capture'));
  m.radio.click();
  m.button.click();
  const captured = m.messages.find((msg) => msg.type === 'tracker:capture');
  assert.equal(captured.username, account.username);
  assert.equal(captured.password, account.password);
});

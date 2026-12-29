import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import { response } from './helpers/fake.mjs';
import optica from '../adapters/optica.js';
import { EXTRACTORS } from '../lib/extract.js';
import { sessionSiteOf, connectionOrigins, queryOrigins } from '../lib/hosts.js';
import { credentialOriginOk, trackedRequest } from '../lib/http.js';
import { cleanVault } from '../lib/backup.js';
import { stageOf } from '../lib/normalize.js';
import { NATIVE_HOSTS } from '../lib/scan.js';

const origin = 'https://prism.optica.org';
const list = origin + '/Author';
const login = origin + '/Account/Login';
const expired = login + '?ReturnUrl=%2FAuthor';
const account = { username: 'demo@example.invalid', password: 'offline +&=' };
const form = '<div id="tabs-1"><form method="post" action="/Account/Login?ReturnUrl=%2FAuthor">' +
  '<input type="hidden" name="__RequestVerificationToken" value="mock+token"><input name="UserName">' +
  '<input type="password" name="Password"><input name="RememberMe" type="hidden" value="false">' +
  '<input type="submit" name="Command" value="Login"></form></div>';
const table = (n, rows) => `<div id="tabs-${n}"><table class="queue"><thead><tr>
  <th>Title</th><th>Journal</th><th>Action Required</th><th>Manuscript ID</th><th>Process</th><th>Start Date</th>
  </tr></thead><tbody>${rows}</tbody></table></div>`;
const row = (id, status, date = '') => `<tr><td><a href="/Author/Details/${id}">Example ${id}</a></td>
  <td>Test Journal</td><td><a href="/Author/ContinueCurrentProcess/${id}">Continue</a></td>
  <td>${id}</td><td>${status}</td><td>${date}</td></tr>`;
const board = (author = '', coauthor = '') => table(1, author) + table(2, coauthor);
const extract = (name, html, url) => EXTRACTORS[name](parseHTML(html).document, url);

test('Optica 仅连接本站，凭据限密码登录路径，沿用账号库', () => {
  assert.equal(sessionSiteOf(list), 'optica');
  assert.ok(NATIVE_HOSTS.test('prism.optica.org'));
  for (const origins of [connectionOrigins, queryOrigins]) assert.deepEqual(origins('optica'), [origin + '/*']);
  assert.ok(cleanVault({ creds: { optica: account } }).creds.optica);
  for (const url of [login, expired]) assert.ok(credentialOriginOk('optica', url));
  for (const url of [list, login + 'ByEmail', login.replace('https:', 'http:'), login.replace('.org', '.org:81'),
    login.replace('.org', '.org.invalid'), login.replace('//', '//name@')]) {
    assert.equal(credentialOriginOk('optica', url), false);
    if (!url.startsWith(origin + '/')) assert.equal(sessionSiteOf(url), null);
  }
});

test('Optica 按流程名归类，申诉、申请转投和不明确的结果不猜终态', () => {
  for (const [stage, names] of Object.entries({
    editor: ['Editorial Review'], reviewing: ['Peer Review', 'Rereview'],
    deciding: ['First Manuscript Decision', 'Rereview Decision', 'Final Manuscript Decision'],
    revision: ['Preproduction Review', 'preproduction review'], accepted: ['Production'],
    unknown: ['Appeal', 'Transfer Requested', 'Not ready for peer review'],
  })) for (const name of names) assert.equal(stageOf(name, null, 'optica'), stage, name);
});

test('Optica 识别出版、拒稿和撤回，Inactive 有子状态时按子状态判断', () => {
  for (const [stage, names] of Object.entries({
    accepted: ['Published'], rejected: ['Rejected', 'Inactive · Rejected'],
    withdrawn: ['Withdrawn', 'Inactive · Withdrawn'], expired: ['Inactive'],
    revision: ['Inactive · Preproduction Review'], unknown: ['Inactive · Other'],
  })) for (const name of names) assert.equal(stageOf(name, null, 'optica'), stage, name);
});

test('Optica 空表和仅草稿都算零篇，缺页、缺状态、非数字稿号不能当空表', () => {
  for (const html of [board(), board(row(7, 'Submit Manuscript'))])
    assert.deepEqual(extract('opticaPage', html, list), { kind: 'list', rows: [] });
  for (const html of [table(1, ''), board().replace('Process', 'Other'), board(row('x', 'Peer Review')), board('', row(3, ''))])
    assert.equal(extract('opticaPage', html, list).kind, 'unknown');
});

function context(t, replies, cred) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls.push([url, opts.method, opts.redirect, opts.body && Object.fromEntries(opts.body)]);
    return replies.shift();
  });
  return { calls, request: trackedRequest([]), extract, getCred: async (id) => {
    assert.equal(id, 'optica');
    return cred;
  } };
}

test('Optica 两张表按表头读，忽略草稿和操作链接，保留未知状态，日期解析失败留空', async (t) => {
  const html = board(row(101, 'Editorial Review', '5 2月 2026') + row(102, 'Submit Manuscript'),
    row(103, 'Peer Review', '15 Dec 2026') + row(104, 'Unlisted', '待定'));
  const ctx = context(t, [response(list, 200, html)]);
  const { items } = await optica.run(ctx);
  assert.equal(ctx.calls.length, 1);
  assert.equal(ctx.calls[0][0], list);
  assert.deepEqual(items[0], { key: 'optica:101', platform: 'optica', manuscriptId: '101', title: 'Example 101',
    venue: 'Test Journal', status: 'Editorial Review', updatedAt: new Date(2026, 1, 5).getTime(), url: list + '/Details/101' });
  assert.deepEqual(items.map((it) => stageOf(it.status, null, it.platform)), ['editor', 'reviewing', 'unknown']);
  assert.equal(items[1].updatedAt, new Date(2026, 11, 15).getTime());
  assert.equal(items[2].updatedAt, null);
});

test('Optica 跳到登录页后只提交一次密码表单，再次 GET 作者列表确认结果', async (t) => {
  const email = '<div id="tabs-2"><form><input name="__RequestVerificationToken" value="wrong"></form></div>';
  const ctx = context(t, [response(expired, 200, email + form), response(login, 0), response(list, 200, board())], account);
  assert.deepEqual(await optica.run(ctx), { items: [] });
  assert.deepEqual(ctx.calls, [
    [list, 'GET', undefined, undefined],
    [login, 'POST', 'manual', { __RequestVerificationToken: 'mock+token', UserName: account.username,
      Password: account.password, RememberMe: 'false', Command: 'Login' }],
    [list, 'GET', undefined, undefined],
  ]);
});

test('Optica 未存账号、返回登录表单或续登后仍过期都提示登录，缺令牌不提交', async (t) => {
  for (const [replies, cred, code, count] of [
    [[response(expired, 200, form)], null, 'need-human', 1],
    [[response(list, 200, form)], null, 'need-human', 1],
    [[response(expired, 200, form), response(login, 0), response(expired, 200, form)], account, 'need-human', 3],
    [[response(expired, 200, form), response(login, 200, '<p>Invalid username or password</p>')], account, 'auth-rejected', 2],
    [[response(list, 401), response(login, 200, '<form></form>')], account, 'parse-error', 2],
    [[response(list, 200, '<p>Loading</p>')], null, 'parse-error', 1],
  ]) {
    const ctx = context(t, replies, cred);
    await assert.rejects(optica.run(ctx), { code });
    assert.equal(ctx.calls.length, count);
  }
});

test('Optica 页面脚本只记第一栏的密码登录，在作者表格出现后确认登录', async () => {
  const script = readFileSync(new URL('../content/login.js', import.meta.url), 'utf8');
  async function visit(url, html) {
    const window = {};
    const { document } = parseHTML('<html><body>' + html + '</body></html>');
    for (const input of document.querySelectorAll('input')) input.getClientRects = () => [{}];
    const messages = [];
    const runtime = { id: 'demo', onMessage: { addListener() {} }, sendMessage: async (msg) => {
      messages.push(msg);
      return { role: 'normal', capture: true };
    } };
    window.top = window;
    runInNewContext(script, { chrome: { runtime }, window, document, location: new URL(url), URL, setTimeout() {} });
    await new Promise(setImmediate);
    return { document, messages };
  }
  const { document, messages } = await visit(expired, form + '<div id="tabs-2"><form><input type="submit"></form></div>');
  document.querySelector('[name=UserName]').value = account.username;
  document.querySelector('[name=Password]').value = account.password;
  document.querySelector('#tabs-2 input').click();
  assert.equal(messages.length, 1);
  document.querySelector('[name=Command]').click();
  assert.deepEqual({ ...messages[1] }, { type: 'tracker:capture', platform: 'optica', journal: undefined, ...account });
  assert.equal((await visit(list, '<p>Loading</p>')).messages[0].authorPage, false);
  assert.equal((await visit(list, board())).messages[0].authorPage, true);
});

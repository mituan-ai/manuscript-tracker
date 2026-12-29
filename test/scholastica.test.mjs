import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import { mockWorkerTab, response } from './helpers/fake.mjs';
import scholastica from '../adapters/scholastica.js';
import { cleanVault } from '../lib/backup.js';
import { credentialOriginOk, trackedRequest } from '../lib/http.js';
import { signInTab } from '../lib/worker.js';
import { connectionOrigins, platformOrigins, queryOrigins, sessionSiteOf } from '../lib/hosts.js';
import { stageOf } from '../lib/normalize.js';
import { pagePlatform } from '../lib/report.js';
import { NATIVE_HOSTS } from '../lib/scan.js';

const base = 'https://app.scholasticahq.com';
const validate = '/api/auth/validate_token.json', login = '/api/auth/sign_in.json', list = '/api/v1/users/42/submissions';
const account = { id: 'scholastica', username: 'author@example.invalid', password: 'offline' };
const profile = [validate, 200, { success: true, data: { id: 42, email: account.username } }];
const expired = [validate, 401, { success: false }];
const empty = { submission_history: [], law_review_submissions_only: [] };
const history = (...rows) => [list, 200, { ...empty, submission_history: rows }];
// 正式稿件没有真实样本，按前端读取的字段合成。
const paper = {
  type: 'manuscript', id: 84, title: 'Synthetic title', journal_name: 'Example Journal', manage_url: '/manuscripts/84',
  created_at: '2026-06-01T23:45:01.230Z', updated_at: '2026-07-02T05:30:00.000Z',
  workflow_group_text: 'Under review', workflow_state_text: 'Reviewers Confirmed',
};

function run(t, cred, ...steps) {
  const backend = t.mock.method(globalThis, 'fetch', async (url, opts) => {
    // 真机对照中，扩展后台能打开登录页，但提交相同的 JSON 会收到 422。
    if (url === base + '/login') return response(url, 200);
    if (url === base + login) return response(url, 422, '{"status":422,"error":"Unprocessable Content"}');
    const [path, status, body] = steps.shift();
    assert.equal(url, base + path);
    assert.equal(opts.credentials, 'include');
    assert.equal(opts.headers['X-CSRF-Token'], undefined);
    return response(url, status, typeof body === 'string' ? body : JSON.stringify(body), 'application/json');
  });
  t.after(() => {
    assert.deepEqual(steps, []);
    assert.ok(backend.mock.calls.every(c => c.arguments[1].method === 'GET'), '不从扩展后台提交登录');
  });
  const ctx = { platform: 'scholastica', log() {}, request: trackedRequest([]), signIn: opts => signInTab(ctx, opts),
    getCred: async id => { assert.equal(id, 'scholastica'); return cred; } };
  return scholastica.run(ctx);
}

// 工作页的 fetch 和扩展后台分开模拟，执行实际注入函数。
function loginTab(t) {
  const url = base + '/login';
  const page = { href: url, cookie: 'other=1; XSRF-TOKEN=demo%2B%2F%3D; another=2', status: 200, posts: [], closed: [] };
  chrome.cookies = { get: async () => ({ value: 'demo%2B%2F%3D' }) };
  t.mock.method(globalThis, 'setTimeout', fn => setImmediate(fn));
  mockWorkerTab(t, 7, {
    onCreate: opts => assert.deepEqual(opts, { windowId: 1, url, active: false }),
    get: async () => ({ url, status: 'complete' }), remove: async id => page.closed.push(id),
  });
  chrome.scripting = { executeScript: async ({ target, world, func, args }) => {
    assert.deepEqual(target, { tabId: 7 });
    assert.notEqual(world, 'MAIN');
    const fetch = async (url, opts) => { page.posts.push([url, opts]); return { status: page.status }; };
    const result = await runInNewContext('(' + func + ')(...args)', {
      args, fetch, location: new URL(page.href), document: { cookie: page.cookie }, AbortSignal,
    });
    return [{ result: structuredClone(result) }];
  } };
  t.after(() => { delete chrome.scripting; delete chrome.cookies; });
  return page;
}

test('Scholastica 首页、单篇和列表均识别为本站，只申请这一项可选权限，密码仅发往登录接口', async t => {
  for (const path of ['/', '/manuscripts/84?source=mail', '/my-manuscripts/42', '/submissions/23', '/login']) {
    assert.equal(sessionSiteOf(base + path), 'scholastica');
    assert.equal(pagePlatform(base + path), 'scholastica');
    assert.ok(!credentialOriginOk('scholastica', base + path));
  }
  assert.ok(NATIVE_HOSTS.test('app.scholasticahq.com'));
  for (const origins of [connectionOrigins, platformOrigins, queryOrigins]) assert.deepEqual(origins('scholastica'), [base + '/*']);
  assert.ok(!JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url))).host_permissions.includes(base + '/*'));
  assert.ok(cleanVault({ creds: { scholastica: account } }).creds.scholastica);
  assert.ok(credentialOriginOk('scholastica', base + login));
  for (const other of [base + '.invalid', base + ':8443', base.replace('https:', 'http:'), base.replace('//', '//user@')]) {
    assert.equal(sessionSiteOf(other + login), null);
    assert.ok(!credentialOriginOk('scholastica', other + login));
  }
  t.mock.method(chrome.permissions, 'contains', async () => false);
  await assert.rejects(scholastica.run({ request: assert.fail }), { code: 'need-credential' });
});

test('Scholastica 无投稿或仅有草稿时返回零篇，草稿不会覆盖同号正式稿，UTC 时间保留毫秒', async t => {
  const draft = { type: 'draft_submission', id: 84, title: 'Draft', journal_name: 'Example Journal' };
  for (const rows of [[], [draft]]) assert.deepEqual(await run(t, account, profile, history(...rows)), { items: [] });
  const { items } = await run(t, account, profile, history(draft, paper, { ...paper, id: 85, manage_url: '//outside.invalid/m' }));
  assert.equal(items.length, 2);
  assert.deepEqual(items[0], {
    platform: 'scholastica', key: 'scholastica:84', manuscriptId: '84', title: 'Synthetic title', venue: 'Example Journal',
    status: 'Under review · Reviewers Confirmed', url: base + '/manuscripts/84',
    submittedAt: Date.UTC(2026, 5, 1, 23, 45, 1, 230), updatedAt: Date.UTC(2026, 6, 2, 5, 30),
  });
  assert.equal(items[1].url, base + '/my-manuscripts/42');
});

test('Scholastica 保留主状态和子状态，Inactive 依据具体决定区分，未知决定不猜', async t => {
  const cases = [
    ...['No Reviewers Invited', 'Reviewers Invited', 'Reviewers Confirmed', '(2) Reviews Submitted'].map(s => ['Under Review', s, 'reviewing']),
    ['Inactive', 'Withdrawn', 'withdrawn'], ['Inactive', 'Rejected', 'rejected'], ['Inactive', 'Desk Rejected', 'rejected'],
    ['Inactive', 'Revise and Resubmit', 'revision'], ['Inactive', null, 'revision', true],
    ['Inactive', 'Publication Offer Declined', 'expired'], ['Inactive', 'Publication Offer Expired', 'expired'],
    ['Inactive', '', 'unknown'], ['Inactive', 'Other', 'unknown'], ['Conditionally accepted', '', 'accepted'],
    ['Accepted', 'Accepted', 'accepted'], ['Accepted', 'Pending Publication Offer', 'accepted'],
  ];
  const rows = cases.map(([group, state, , revise], i) => ({ ...paper, id: i + 1, workflow_group_text: group,
    workflow_state_text: state, is_revise_and_resubmit: revise }));
  const { items } = await run(t, null, profile, history(...rows));
  assert.deepEqual(items.map(it => stageOf(it.status, it.section, it.platform)), cases.map(c => c[2]));
  assert.equal(items.at(-2).status, 'Accepted');
  assert.equal(items.at(-1).status, 'Accepted · Pending Publication Offer');
  assert.equal(stageOf('Inactive · Publication Offer Declined'), 'rejected');
});

test('Scholastica 群投、法学评论和未知类型单独出现时不能报零篇，混合时保留普通稿和警告', async t => {
  for (const step of [history({ type: 'manuscript_group' }), history({ type: 'draft_manuscript_group' }),
    history({ type: 'other' }), [list, 200, { ...empty, law_review_submissions_only: [{ id: 65 }] }]]) {
    const result = await run(t, null, profile, step);
    assert.equal(result.checked, false);
    assert.match(result.warnings[0], /群投或未识别/);
  }
  const result = await run(t, null, profile, history(paper, { type: 'manuscript_group' }));
  assert.deepEqual(result.items.map(it => it.key), ['scholastica:84']);
  assert.equal(result.warnings.length, 1);
});

test('Scholastica 未登录、结构变化、空正文、错误响应与正式稿缺字段不当成零篇', async t => {
  for (const steps of [[expired], [profile, [list, 401]]]) await assert.rejects(run(t, null, ...steps), { code: 'need-human' });
  for (const steps of [[[validate, 200, { success: true, data: { id: '../other' } }]],
    [profile, [list, 200, '<html>']], [profile, [list, 204]], [profile, [list, 200, { ...empty, error: 'failed' }]],
    [profile, [list, 200, {}]], [profile, history(null)], [profile, history({ ...paper, id: null })],
    [profile, history({ ...paper, workflow_group_text: '' })]])
    await assert.rejects(run(t, account, ...steps), { code: 'parse-error' });
});

test('Scholastica 列表中途 401 时在登录页取 XSRF 并同源续登，核对邮箱和新用户 ID 后重读', async t => {
  const page = loginTab(t);
  const old = [validate, 200, { success: true, data: { id: 28 } }];
  const result = await run(t, account, old, ['/api/v1/users/28/submissions', 401], profile, history(paper));
  assert.equal(page.posts.length, 1);
  const [[url, opts]] = page.posts;
  assert.equal(url, base + login);
  assert.equal(opts.method, 'POST');
  assert.equal(opts.mode, 'same-origin');
  assert.equal(opts.credentials, 'include');
  assert.equal(opts.redirect, 'manual');
  assert.equal(opts.headers['Content-Type'], 'application/json');
  assert.equal(opts.headers['X-CSRF-Token'], 'demo+/=');
  assert.deepEqual(JSON.parse(opts.body), { email: account.username, password: account.password });
  assert.deepEqual(page.closed, [7]);
  assert.equal(result.items[0].manuscriptId, '84');
});

test('Scholastica 工作页跳走或缺令牌不提交，密码被拒明确报错，续登后过期或账号不符不循环', async t => {
  const page = loginTab(t);
  page.href = 'https://other.invalid/login';
  await assert.rejects(run(t, account, expired), { code: 'need-human' });
  page.href = base + '/login';
  page.cookie = 'OTHER-XSRF-TOKEN=unrelated';
  await assert.rejects(run(t, account, expired), { code: 'need-human' });
  assert.equal(page.posts.length, 0);
  page.cookie = 'XSRF-TOKEN=demo';
  page.status = 401;
  await assert.rejects(run(t, account, expired), { code: 'auth-rejected', message: /邮箱或密码错误/ });
  page.status = 200;
  for (const steps of [[expired], [[validate, 200, { success: true, data: { id: 45, email: 'other@example.invalid' } }]], [profile, [list, 401]]])
    await assert.rejects(run(t, account, expired, ...steps), { code: 'need-human' });
  assert.equal(page.posts.length, 4);
});

test('Scholastica 续登返回 422 按登录过期处理，允许手动登录后恢复查询', async t => {
  const page = loginTab(t);
  for (const status of [422, 403, 503, 0]) {
    page.status = status;
    await assert.rejects(run(t, account, expired), { code: 'need-human' });
  }
  assert.equal(page.posts.length, 4);
  assert.deepEqual(page.closed, [7, 7, 7, 7]);
});

test('Scholastica 只在本站登录表单暂存手动输入，Angular 提示错密后丢弃', async () => {
  for (const path of ['/login', '/users/sign_up', '/login/reset']) {
    const { document } = parseHTML('<html><body><form id="scholastica-login-form"><input id="username" name="user_email">' +
      '<input id="password" name="user_password" type="password"><button id="login" type="submit">Sign in</button></form><p></p></body></html>');
    const pass = document.querySelector('#password');
    pass.getClientRects = () => [{}];
    const window = {}, messages = [], timers = [];
    window.top = window;
    const runtime = { id: 'demo', onMessage: { addListener() {} }, sendMessage: async msg => {
      messages.push(msg);
      return { role: 'normal', capture: true };
    } };
    runInNewContext(readFileSync(new URL('../content/login.js', import.meta.url), 'utf8'), {
      window, document, location: new URL(base + path), URL, chrome: { runtime }, addEventListener() {}, setTimeout: fn => timers.push(fn),
    });
    await new Promise(setImmediate);
    document.querySelector('#username').value = account.username;
    pass.value = account.password;
    document.querySelector('#login').click();
    document.querySelector('p').textContent = 'Please check the email and password you entered and try again.';
    timers[0]?.();
    assert.deepEqual(messages.map(m => m.type), path === '/login' ? ['tracker:hello', 'tracker:capture', 'tracker:loginError'] : []);
    if (messages.length) assert.deepEqual([messages[1].platform, messages[1].username, messages[1].password],
      ['scholastica', account.username, account.password]);
  }
});

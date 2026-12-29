import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import { response } from './helpers/fake.mjs';
import ijs, { ijsSignedIn } from '../adapters/ijs.js';
import { cleanVault } from '../lib/backup.js';
import { credentialOriginOk, trackedRequest } from '../lib/http.js';
import { connectionOrigins, platformOrigins, queryOrigins, sessionSiteOf } from '../lib/hosts.js';
import { stageOf } from '../lib/normalize.js';
import { NATIVE_HOSTS } from '../lib/scan.js';
import { SIGN_IN_FAILED } from '../lib/worker.js';

const origin = 'https://ijs.tspsubmission.com';
const app = origin + '/page/index.html#', login = app + '/c/login';
const account = { username: 'author@example.invalid', password: 'only-offline' };
const page = (list, total = list.length) => ({ list, total, allowPage: true });
const empty = page([]), expired = { code: 4004, data: null };
const row = (articleId, statusText = 'Under Review') => ({
  articleId, statusText, title: 'Synthetic title', journalAbbreviation: 'CMC', submissionDate: '2026-06-10',
});

function context(t, ...pages) {
  const calls = [], logs = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(opts.credentials, 'include');
    assert.equal(opts.method, 'GET');
    assert.ok(url.startsWith(origin + '/v2/api/submissions/'));
    calls.push(url.split('submissions/')[1]);
    const data = pages.shift();
    assert.notEqual(data, undefined);
    return response(url, 200, typeof data === 'string' ? data : JSON.stringify(data?.code ? data : { code: 2000, data }), 'application/json');
  });
  return { request: trackedRequest([]), calls, logs, log: (s) => logs.push(s), signIn: assert.fail };
}

test('IJS 只允许本站可选权限和密码登录路由', async (t) => {
  assert.equal(sessionSiteOf(ijs.openUrl), 'ijs');
  assert.ok(NATIVE_HOSTS.test('ijs.tspsubmission.com'));
  for (const origins of [connectionOrigins, platformOrigins, queryOrigins]) assert.deepEqual(origins('ijs'), [origin + '/*']);
  for (const url of [login.replace('https:', 'http:'), login.replace('.com/', '.com.invalid/'), login.replace('.com/', '.com:444/')]) {
    assert.equal(sessionSiteOf(url), null);
    assert.ok(!credentialOriginOk('ijs', url));
  }
  assert.ok(credentialOriginOk('ijs', login));
  for (const url of [ijs.openUrl, app + '/c/register', login + '-other']) assert.ok(!credentialOriginOk('ijs', url));
  assert.ok(cleanVault({ creds: { ijs: account } }).creds.ijs);
  t.mock.method(chrome.permissions, 'contains', async () => false);
  await assert.rejects(ijs.run({ request: assert.fail }), { code: 'need-credential' });
});

test('IJS 主列表、归档、合著分别翻页，跨栏去重，修回草稿不覆盖正式稿', async (t) => {
  const ctx = context(t, page([{ ...row(501), submissionTimestamp: 1800000000000 }], 2), page([row(502)], 2),
    page([row(502)], 2), page([row(503, 'Online First')], 2),
    page([row(501)], 2), page([{ ...row(504), journalAbbreviation: 'TEST' }], 2),
    [{ draftId: 601, articleId: 501, updateTime: '2026-08-02T12:34:56' }]);
  const { items } = await ijs.run(ctx);
  assert.deepEqual(ctx.calls, [...['submitted?tab=ALL', 'submitted?tab=ARCHIVED', 'co-authored?tab=ALL']
    .flatMap((path) => [1, 2].map((n) => path + '&pageNo=' + n + '&pageSize=10')), 'drafts']);
  assert.deepEqual(items.map((i) => i.key), ['ijs:501', 'ijs:502', 'ijs:503', 'ijs:504']);
  assert.deepEqual(items[0], { key: 'ijs:501', platform: 'ijs', title: 'Synthetic title', venue: 'CMC',
    manuscriptId: '501', status: 'Under Review', submittedAt: 1800000000000, url: ijs.openUrl });
  assert.equal(items[1].submittedAt, new Date(2026, 5, 10).getTime());
  assert.equal(items[3].venue, 'TEST');
  assert.equal(items[3].url, app + '/v2/home/co-authored');
});

test('IJS 三栏全空也另读草稿，未投稿项只计数，不把更新时间当投稿日', async (t) => {
  const ctx = context(t, empty, empty, empty, [{ draftId: 602, articleId: null, updateTime: '2026-08-02T12:34:56' }]);
  assert.deepEqual(await ijs.run(ctx), { items: [] });
  assert.deepEqual(ctx.logs, ['IJS parsed=0 drafts=1']);
  assert.deepEqual(await ijs.run(context(t, page([row(503, 'In Preparation')]), empty, empty, [])), { items: [] });
});

test('IJS 归类仅扩展本站，处理中不推断已送外审', () => {
  for (const [status, stage] of Object.entries({ 'In Processing': 'submitted', 'Online First': 'accepted',
    Published: 'accepted', Rejected: 'rejected', Withdrawn: 'withdrawn', 'Under Review': 'reviewing', Unclear: 'unknown' }))
    assert.equal(stageOf(status, null, 'ijs'), stage);
});

test('IJS 空壳、错误码、缺字段、重复或漏页、草稿读取失败均不报零', async (t) => {
  for (const pages of [['<html>'], [{ code: 5000 }], [null], [{}], [page([], 1)], [page([row(501, '')])],
    [page([row(501)], 2), page([row(501)], 2)], [empty, empty, empty, {}], [empty, empty, empty, [null]]])
    await assert.rejects(ijs.run(context(t, ...pages)), { code: 'parse-error' });
});

test('IJS 中途 4004 续登一次，重新读取全部栏目，接口证实会话才成功', async (t) => {
  const ctx = context(t, page([row(501)]), expired, empty, empty, empty, []);
  ctx.signIn = async (plan) => {
    assert.equal(plan.url, login);
    assert.equal(plan.maxAttempts, 1);
    assert.ok(plan.atLogin({ url: login, status: 'complete' }));
    assert.ok(!plan.ready({}, { url: login }));
    assert.ok(plan.ready({}, { url: ijs.openUrl }));
    return plan.check();
  };
  assert.deepEqual(await ijs.run(ctx), { items: [] });
  const retry = context(t, expired, expired);
  retry.signIn = async (plan) => { assert.equal(await plan.check(), SIGN_IN_FAILED); return null; };
  await assert.rejects(ijs.run(retry), { code: 'need-human' });
  const check = context(t, expired, empty);
  assert.equal(await ijsSignedIn(check.request), false);
  assert.equal(await ijsSignedIn(check.request), true);
});

test('IJS 只在密码登录表单记账号和续登，不点击 ORCID 或填写注册页', async () => {
  for (const role of ['worker', 'normal']) for (const url of [login, app + '/c/register']) {
    const { document, Event } = parseHTML('<html><body><form class="card-form"><input id=email type=email><input id=password type=password>' +
      '<button class="sign-in-btn" type=submit>Sign In</button><button class="sign-in-btn" type=button>ORCID</button></form></body></html>');
    for (const el of document.querySelectorAll('input,button')) {
      el.getClientRects = () => [{}];
      el.form = el.closest('form');
    }
    const messages = [], window = {}, location = new URL(url);
    window.top = window;
    const runtime = { id: 'demo', onMessage: { addListener() {} }, sendMessage: async (msg) => {
      messages.push(msg);
      return msg.type === 'tracker:hello' ? { role, capture: true, ...account } : { ok: true };
    } };
    let clicks = 0;
    const submit = document.querySelector('button');
    submit.onclick = () => { clicks++; };
    document.querySelector('[type=button]').onclick = assert.fail;
    runInNewContext(readFileSync(new URL('../content/login.js', import.meta.url), 'utf8'),
      { window, document, location, URL, Event, chrome: { runtime }, addEventListener() {}, setTimeout(fn, ms) { if (ms === 400) fn(); } });
    await new Promise(setImmediate);
    const pass = document.querySelector('#password');
    if (role === 'worker') {
      assert.equal(clicks, url === login ? 1 : 0);
      assert.equal(pass.value, url === login ? account.password : '');
    } else {
      document.querySelector('#email').value = account.username;
      pass.value = account.password;
      submit.click();
      assert.equal(messages.filter((m) => m.type === 'tracker:capture' && m.platform === 'ijs').length, url === login ? 1 : 0);
    }
  }
});

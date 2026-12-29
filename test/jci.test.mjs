import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { response } from './helpers/fake.mjs';
import jci from '../adapters/jci.js';
import { cleanVault } from '../lib/backup.js';
import { EXTRACTORS } from '../lib/extract.js';
import { connectionOrigins, platformOrigins, queryOrigins, sessionSiteOf } from '../lib/hosts.js';
import { credentialOriginOk, trackedRequest } from '../lib/http.js';
import { stageOf } from '../lib/normalize.js';
import { NATIVE_HOSTS } from '../lib/scan.js';

const origin = 'https://www.the-jci.org';
const base = origin + '/controllers/';
const list = base + 'ViewContextController.php?action=view&section=';
const active = list + 'in-progress', history = list + 'history';
const login = base + 'SessionController.php?action=loginWithJms';
const expired = base + 'UserAccountController.php?message=unauthenticated';
const form = `<form action="${login}"><input name="username"><input name="password" type="password"></form>`;
const empty = 'No manuscripts need your attention at this time.';
const none = 'You are not an author on any previous manuscripts.';
const editor = 'Under consideration by Editorial Board', external = 'In external peer review';
const account = { username: 'demo_user', password: 'only&offline+', savedAt: 123 };
const row = (id, status, date = 'Submitted: May 6, 2026') => `
  <div class="manuscript_iteration"><div class="rb"><span class="label radius">${status}</span></div>
  <div class="r2"><strong>Journal</strong> reference: <strong>${id}</strong> |
    <a href="/delete">Delete</a><div>${date}</div></div></div>`;
const paper = (rows) => `<div class="padded-section"><h4>Sample <i>title</i></h4><div>${rows}</div></div>`;
const draft = paper(row('800-INS-RG-1', 'Incomplete', 'Started: May 4, 2026'));

function context(t, pages, cred) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls.push([url, opts]);
    const page = pages.shift();
    assert.notEqual(page, undefined, url);
    return typeof page === 'string' ? response(url, 200, page) : page;
  });
  return {
    calls, request: trackedRequest([]),
    getCred: async (id) => { assert.equal(id, 'jci'); return cred; },
    extract: (name, html, url) => EXTRACTORS[name](parseHTML('<html><body>' + html + '</body></html>').document, url),
  };
}

test('JCI 只申请投稿站可选权限，只允许固定的登录入口接收凭据', () => {
  assert.equal(sessionSiteOf(active), 'jci');
  assert.equal(sessionSiteOf(expired), 'jci');
  assert.ok(NATIVE_HOSTS.test('www.the-jci.org'));
  for (const origins of [connectionOrigins, platformOrigins, queryOrigins]) assert.deepEqual(origins('jci'), [origin + '/*']);
  assert.equal(cleanVault({ creds: { jci: account } }).creds.jci.username, account.username);
  assert.ok(credentialOriginOk('jci', login));
  for (const url of ['https://jms.jci.org/login', login.replace('https:', 'http:'), login.replace('.org/', '.org.invalid/')]) {
    assert.equal(sessionSiteOf(url), null);
    assert.ok(!credentialOriginOk('jci', url));
  }
  for (const url of [active, expired, login + '&other=1']) assert.ok(!credentialOriginOk('jci', url));
});

test('JCI 只认已知的编辑部评估和外审，其他状态不按关键词猜测', () => {
  for (const [status, stage] of [[editor, 'editor'], [external, 'reviewing'], ['Review options', 'unknown']])
    assert.equal(stageOf(status, null, 'jci'), stage);
});

test('JCI 两刊两栏合并，同一篇取数字版本最大的正式稿，草稿不覆盖正式稿', async (t) => {
  const current = paper(row('901-INS-RG-10', external) + row('901-INS-RG-11', 'Incomplete'));
  const ctx = context(t, [draft + current + paper(row('902-JCI-R-1', editor)),
    draft + current + paper(row('901-INS-RG-2', editor)) + paper(row('903-JCI-R-1', 'Review options', 'Started: May 6, 2026'))]);
  const { items } = await jci.run(ctx);
  assert.deepEqual(ctx.calls.map(([url]) => url), [active, history]);
  assert.equal(items.length, 3);
  assert.deepEqual(items[0], {
    platform: 'jci', key: 'jci:901', manuscriptId: '901-INS-RG-10', title: 'Sample title', status: external,
    venue: 'JCI Insight', submittedAt: new Date(2026, 4, 6).getTime(),
    url: base + 'manuscript/ManuscriptSubmissionController.php?action=summary&ms_id=901',
  });
  assert.equal(items[1].venue, 'The Journal of Clinical Investigation');
  assert.equal(items[1].status, editor);
  assert.equal(items[2].status, 'Review options');
  assert.equal(items[2].submittedAt, null);
});

test('JCI 两栏明确为空或只有草稿才报零，缺字段、缺栏或页面异常时报错', async (t) => {
  for (const pages of [[empty, none], [draft, draft]]) assert.deepEqual(await jci.run(context(t, pages)), { items: [] });
  for (const html of ['', empty, paper(row('bad-id', editor)), paper(row('901-INS-RG-1', '')), row('901-INS-RG-1', external)])
    await assert.rejects(jci.run(context(t, [empty, html])), { code: 'parse-error' });
});

test('JCI 历史列表跳回登录页，续登一次后重读两栏，不混入旧会话', async (t) => {
  const ctx = context(t, [paper(row('902-JCI-RG-1', editor)), response(expired, 200), response(login, 0), empty, none], account);
  assert.deepEqual(await jci.run(ctx), { items: [] });
  assert.deepEqual(ctx.calls.map(([url]) => url), [active, history, login, active, history]);
  const opts = ctx.calls[2][1];
  assert.equal(opts.method, 'POST');
  assert.equal(opts.redirect, 'manual');
  assert.equal(opts.credentials, 'include');
  assert.deepEqual([...opts.body], [['username', account.username], ['password', account.password]]);
});

test('JCI 无账号或重试仍未登录时提示过期，不报零也不重复提交密码', async (t) => {
  const ctx = context(t, [form + empty]);
  await assert.rejects(jci.run(ctx), { code: 'need-human' });
  assert.equal(ctx.calls.length, 1);
  const retry = context(t, [response(active, 401), response(login, 0), response(expired, 200, form)], account);
  await assert.rejects(jci.run(retry), { code: 'need-human' });
  assert.deepEqual(retry.calls.map(([url]) => url), [active, login, active]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { response } from './helpers/fake.mjs';
import { EXTRACTORS } from '../lib/extract.js';
import { connectionOrigins, sessionSiteOf } from '../lib/hosts.js';
import { credentialOriginOk, request } from '../lib/http.js';
import { cleanVault } from '../lib/backup.js';
import { stageOf } from '../lib/normalize.js';
import { familyById } from '../lib/view.js';
import { NATIVE_HOSTS } from '../lib/scan.js';

const origin = 'https://peerj.com';
const list = origin + '/manuscripts/';
const empty = origin + '/new/';
const login = origin + '/login/';
const cred = { username: 'author+demo@example.org', password: 'offline&only' };
const form = '<form><input name="_csrf_token" value="wrong"></form>' +
  '<form id="pw-login" action="/login_check" method="post"><input name="_csrf_token" value="a+b">' +
  '<input name="_username"><input type="password" name="_password"></form>';
const article = (id, status, title = 'Example ' + id) => `<div class="dashboard-item">
  <span class="label">PeerJ</span><span class="label-dashboard item-meta"><span class="label badge-info">${status}</span></span>
  <div class="dashboard-item-title"><a href="/manuscripts/${id}/">${title}</a></div>
  <div class="dashboard-item-metadata">Created 5 mins ago</div></div>`;
const draft = article(5, 'Not Submitted', '');
const expired = [[list, 200, '<h1>Login</h1>', origin + '/login']];
const renew = [[login, 200, form], [origin + '/login_check', 0]];

async function run(t, steps, saved) {
  const { default: peerj } = await import('../adapters/peerj.js');
  const replies = [...steps];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    const [expected, status, body = '', final = url] = replies.shift();
    assert.equal(url, expected);
    assert.equal(opts.credentials, 'include');
    if (url === origin + '/login_check') {
      assert.equal(opts.method, 'POST');
      assert.equal(opts.redirect, 'manual');
      assert.deepEqual(Object.fromEntries(opts.body), { _csrf_token: 'a+b', _username: cred.username, _password: cred.password });
    } else assert.equal(opts.method, 'GET');
    return response(final, status, body);
  });
  try {
    return await peerj.run({
      request, getCred: (id) => { assert.equal(id, 'peerj'); return saved; },
      extract: (name, html, url) => EXTRACTORS[name](parseHTML(html).document, url),
    });
  } finally {
    assert.equal(replies.length, 0);
    t.mock.restoreAll();
  }
}

test('PeerJ 仅连接本站 HTTPS，账号进现有凭证库，手动登录只认密码入口', () => {
  assert.equal(sessionSiteOf(origin + '/new/'), 'peerj');
  assert.ok(NATIVE_HOSTS.test('peerj.com'));
  assert.deepEqual(connectionOrigins('peerj'), [origin + '/*']);
  assert.deepEqual(familyById('peerj').blocks, ['session:peerj']);
  assert.ok(cleanVault({ creds: { peerj: cred } }).creds.peerj);
  assert.ok(credentialOriginOk('peerj', login));
  assert.ok(!credentialOriginOk('peerj', login + 'magic-link'));
  for (const url of ['http://peerj.com/login/', origin + '.invalid/login/', origin + ':8443/login/', 'https://a@peerj.com/login/']) {
    assert.equal(sessionSiteOf(url), null);
    assert.ok(!credentialOriginOk('peerj', url));
  }
});

test('PeerJ 完整标签映射，含决定关键词的未知文本仍为其他', () => {
  for (const [status, stage] of Object.entries({
    'With Academic Editor': 'editor', 'Under Review': 'reviewing', 'Awaiting Decision': 'deciding',
    'Minor Revisions': 'revision', 'Major Revision': 'revision', Submitted: 'submitted',
    Accepted: 'accepted', Published: 'accepted', Rejected: 'rejected', Withdrawn: 'withdrawn',
    'Reviewer accepted invitation': 'unknown',
  })) assert.equal(stageOf(status, null, 'peerj'), stage, status);
});

test('PeerJ 读取列表页的状态、标题和详情地址，跳过无标题草稿', async (t) => {
  const html = draft + article(11, ' Under review ') + article(12, 'Accepted', 'A &amp; B');
  const { items } = await run(t, [[list, 200, html]]);
  assert.deepEqual(items.map((i) => [i.key, i.status]), [['peerj:11', 'Under review'], ['peerj:12', 'Accepted']]);
  assert.equal(items[0].platform, 'peerj');
  assert.equal(items[0].title, 'Example 11');
  assert.equal(items[1].title, 'A & B');
  assert.equal(items[0].manuscriptId, '11');
  assert.equal(items[0].url, list + '11/');
  assert.equal(items[0].updatedAt, undefined);
  assert.equal(items[0].submittedAt, undefined);
});

test('PeerJ 跳到 /new/ 和只有草稿均为 0 篇', async (t) => {
  assert.deepEqual((await run(t, [[list, 200, '<h1>New submission</h1>', empty]], cred)).items, []);
  assert.deepEqual((await run(t, [[list, 200, draft]])).items, []);
});

test('PeerJ 未知页面或列表缺字段时整轮失败，不提交密码', async (t) => {
  const row = article(9, 'Submitted');
  for (const reply of [[list, 404, '', empty], [list, 200, '', 'https://example.org/new/'], [list, 200, '<h1>Unknown</h1>'],
    [list, 200, row + article(10, '')], [list, 200, row + row], [list, 200, article(9, 'Submitted', '')],
    [list, 200, row.replace('/manuscripts/9/', '/manuscripts/9/edit/')]])
    await assert.rejects(run(t, [reply], cred), { code: 'parse-error' });
});

test('PeerJ 跳回 /login 或返回登录表单，没有账号提示登录', async (t) => {
  for (const steps of [expired, [[list, 200, form, login]], [[list, 200, form]]])
    await assert.rejects(run(t, steps), { code: 'need-human' });
});

test('PeerJ 请求登录页时已跳回列表或新投稿页，直接读取，不提交密码', async (t) => {
  const result = await run(t, [...expired, [login, 200, article(7, 'Submitted'), list]], cred);
  assert.equal(result.items[0].key, 'peerj:7');
  assert.deepEqual((await run(t, [...expired, [login, 200, '<h1>New submission</h1>', empty]], cred)).items, []);
});

test('PeerJ 续登只提交密码表单的令牌，重读列表一次，仍过期则停止', async (t) => {
  const steps = [...expired, ...renew];
  const result = await run(t, [...steps, [list, 200, article(7, 'Submitted')]], cred);
  assert.equal(result.items[0].key, 'peerj:7');
  await assert.rejects(run(t, [...steps, ...expired], cred), { code: 'need-human' });
  await assert.rejects(run(t, [...expired, renew[0], [origin + '/login_check', 401, 'Invalid credentials']], cred),
    { code: 'auth-rejected' });
});

test('PeerJ 缺令牌或表单指向外站时不发密码', async (t) => {
  for (const html of [form.replace('a+b', ''), form.replace('/login_check', 'https://example.org/')])
    await assert.rejects(run(t, [...expired, [login, 200, html]], cred), { code: 'parse-error' });
});

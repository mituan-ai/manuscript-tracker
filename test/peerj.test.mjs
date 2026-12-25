import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { response } from './fake.mjs';
import { EXTRACTORS } from '../lib/extract.js';
import { connectionOrigins, sessionSiteOf } from '../lib/hosts.js';
import { credentialOriginOk, request } from '../lib/http.js';
import { cleanVault } from '../lib/backup.js';
import { stageOf } from '../lib/normalize.js';
import { familyById } from '../lib/view.js';
import { NATIVE_HOSTS } from '../lib/scan.js';

const origin = 'https://peerj.com';
const api = origin + '/api/v2/articles';
const me = origin + '/api/users/me/';
const login = origin + '/login/';
const cred = { username: 'author+demo@example.org', password: 'offline&only' };
const form = '<form><input name="_csrf_token" value="wrong"></form>' +
  '<form id="pw-login" action="/login_check" method="post"><input name="_csrf_token" value="a+b">' +
  '<input name="_username"><input type="password" name="_password"></form>';
const article = (id, statusLabel) => ({
  id, title: 'Example ' + id, created: '2026-01-01T00:00:00Z', updated: '2026-02-01T12:00:00+00:00',
  currentRevision: { status: 'code', statusLabel },
});
const draft = { id: 5, title: null, currentRevision: { status: 'new', statusLabel: 'new' } };
const collection = (rows, total = rows.length) => ({ 'hydra:member': rows, 'hydra:totalItems': total });
const expired = [[api, 404], [me, 401]];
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
    return response(final, status, typeof body === 'string' ? body : JSON.stringify(body));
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

test('PeerJ 分页按总数核对，跳过无标题草稿，保存当前状态和详情地址', async (t) => {
  const first = collection([draft, article(11, 'Under review')], 3);
  first['hydra:view'] = { 'hydra:next': '/api/v2/articles?page=2' };
  const { items } = await run(t, [[api, 200, first], [api + '?page=2', 200, collection([article(12, 'Accepted')], 3)]]);
  assert.deepEqual(items.map((i) => [i.key, i.status]), [['peerj:11', 'Under review'], ['peerj:12', 'Accepted']]);
  assert.equal(items[0].platform, 'peerj');
  assert.equal(items[0].title, 'Example 11');
  assert.equal(items[0].manuscriptId, '11');
  assert.equal(items[0].url, origin + '/manuscripts/11/');
  assert.equal(items[0].updatedAt, Date.parse('2026-02-01T12:00Z'));
  assert.equal(items[0].submittedAt, undefined);
});

test('PeerJ 明确空集和只有草稿均为 0 篇', async (t) => {
  for (const rows of [[], [draft]]) assert.deepEqual((await run(t, [[api, 200, collection(rows)]])).items, []);
});

test('PeerJ 404 仍有会话、列表缺字段或不完整均报读取失败，不提交密码', async (t) => {
  await assert.rejects(run(t, [[api, 404], [me, 200, { id: 1 }]], cred), { code: 'parse-error' });
  for (const data of [{}, collection([], 1), collection([{}]), collection([draft, draft]),
    collection([article(9, '')]), { ...collection([draft], 2), 'hydra:view': { 'hydra:next': 'https://example.org/' } }])
    await assert.rejects(run(t, [[api, 200, data]], cred), { code: 'parse-error' });
});

test('PeerJ 404 再查本人 401，或跳回登录页，没有账号提示登录', async (t) => {
  for (const steps of [expired, [[api, 200, form, login]], [[api, 200, form]]])
    await assert.rejects(run(t, steps), { code: 'need-human' });
});

test('PeerJ 续登只提交密码表单的令牌，重读列表一次，仍过期则停止', async (t) => {
  const steps = [...expired, ...renew];
  const result = await run(t, [...steps, [api, 200, collection([article(7, 'Submitted')])]], cred);
  assert.equal(result.items[0].key, 'peerj:7');
  await assert.rejects(run(t, [...steps, ...expired], cred), { code: 'need-human' });
  await assert.rejects(run(t, [...expired, renew[0], [origin + '/login_check', 401, 'Invalid credentials']], cred),
    { code: 'auth-rejected' });
});

test('PeerJ 缺令牌或表单指向外站时不发密码', async (t) => {
  for (const html of [form.replace('a+b', ''), form.replace('/login_check', 'https://example.org/')])
    await assert.rejects(run(t, [...expired, [login, 200, html]], cred), { code: 'parse-error' });
});

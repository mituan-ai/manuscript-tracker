import test from 'node:test';
import assert from 'node:assert/strict';
import { response } from './helpers/fake.mjs';
import * as confcomm from '../adapters/confcomm.js';
import { connectionOrigins, sessionSiteOf } from '../lib/hosts.js';
import { credentialOriginOk, request } from '../lib/http.js';
import { cleanVault } from '../lib/backup.js';
import { NATIVE_HOSTS } from '../lib/scan.js';
import { stageOf } from '../lib/normalize.js';

const origin = (id) => 'https://confcomm.ieee-' + id + '.org';
const account = { username: 'demo@example.invalid', password: 'synthetic' };
const expired = [403, { statusCode: 403, message: 'Forbidden resource' }];
const paper = { id: 42, transaction: 'TEST-7', title: 'Example', state: 'under_review', event: 'DEMO27', submissionDate: '2026-03-01T00:00:00Z' };

test('Conferences Community 分站连接、授权、保存账号，密码仅发往本站登录接口', () => {
  for (const id of ['eds', 'ies']) {
    const base = origin(id);
    const login = base + '/auth/login';
    assert.equal(sessionSiteOf(base), id);
    assert.equal(sessionSiteOf(base + '/app/submissions/current'), id);
    assert.ok(NATIVE_HOSTS.test(new URL(base).host));
    assert.deepEqual(connectionOrigins(id), [base + '/*']);
    assert.ok(cleanVault({ creds: { [id]: account } }).creds[id]);
    assert.ok(credentialOriginOk(id, login));
    assert.ok(!credentialOriginOk(id === 'eds' ? 'ies' : 'eds', login));
    assert.ok(!credentialOriginOk(id, base + '/papers'));
    for (const bad of [login.replace('https:', 'http:'), login.replace('.org', '.org:8443'),
      login.replace('//', '//user@'), login.replace('.org', '.org.invalid')]) {
      assert.equal(sessionSiteOf(bad), null);
      assert.ok(!credentialOriginOk(id, bad));
    }
  }
});

const stages = {
  initial_submitted: 'submitted', under_review: 'reviewing', initial_approved: 'revision', initial_rejected: 'rejected',
  final_submitted: 'submitted', validating: 'deciding', final_approved: 'accepted', final_rejected: 'rejected', withdrawn: 'withdrawn',
};

test('初审通过还需交终稿，终稿通过才结束', () => {
  for (const id of ['eds', 'ies']) {
    assert.equal(stageOf('Initial approved', null, id), 'revision');
    assert.equal(stageOf('Final approved', null, id), 'accepted');
    assert.equal(stageOf('Initial pending', null, id), 'unknown');
  }
});

async function run(t, id, cred, ...steps) {
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const [path, status, body] = steps.shift();
    assert.equal(url, origin(id) + path);
    assert.equal(init.credentials, 'include');
    if (path === '/auth/login') {
      assert.equal(init.method, 'POST');
      assert.equal(init.redirect, 'manual');
      assert.equal(init.headers['Content-Type'], 'application/json');
      assert.deepEqual(JSON.parse(init.body), { email: account.username, password: account.password });
    } else assert.equal(init.method, 'GET');
    return response(url, status, JSON.stringify(body), 'application/json');
  });
  t.after(() => assert.deepEqual(steps, []));
  return confcomm[id].run({ request, getCred: async (key) => { assert.equal(key, id); return cred; } });
}

test('非空列表读取会议代码、稿号、详情、日期和各阶段，忽略草稿', async (t) => {
  const rows = Object.keys(stages).map((state, i) => ({ ...paper, id: 42 + i, transaction: 'TEST-' + (7 + i), state }));
  const { items } = await run(t, 'eds', null, ['/papers', 200, [{ state: 'draft' }, ...rows]]);
  assert.deepEqual(items.map((it) => stageOf(it.status, it.section, it.platform)), Object.values(stages));
  assert.deepEqual(items[0], {
    platform: 'eds', key: 'eds:42', manuscriptId: 'TEST-7', venue: 'DEMO27', title: 'Example',
    url: origin('eds') + '/app/submissions/detail/42', status: 'Initial submitted', submittedAt: Date.parse(paper.submissionDate),
  });
});

test('空数组为零篇，已有会话不续登', async (t) => {
  assert.deepEqual(await run(t, 'ies', account, ['/papers', 200, []]), { items: [] });
});

test('403 后凭保存账号登录，用 /auth/me 确认身份再重试一次', async (t) => {
  const { items } = await run(t, 'ies', account, ['/papers', ...expired], ['/auth/login', 0],
    ['/auth/me', 200, { email: account.username }], ['/papers', 200, [paper]]);
  assert.equal(items[0].url, origin('ies') + '/app/submissions/detail/42');
  assert.equal(items[0].key, 'ies:42');
});

test('403 无账号提示过期，不能报零篇', async (t) => {
  await assert.rejects(run(t, 'eds', null, ['/papers', ...expired]), { code: 'need-human' });
});

test('续登后仍过期不循环，拒绝错密和账号不符，异常列表不报零篇', async (t) => {
  for (const [code, ...steps] of [
    ['auth-rejected', ['/papers', ...expired], ['/auth/login', 401]],
    ['need-human', ['/papers', ...expired], ['/auth/login', 0], ['/auth/me', ...expired]],
    ['need-human', ['/papers', ...expired], ['/auth/login', 0], ['/auth/me', 200, { email: 'other@example.invalid' }]],
    ['need-human', ['/papers', ...expired], ['/auth/login', 0], ['/auth/me', 200, { email: account.username }], ['/papers', ...expired]],
    ['parse-error', ['/papers', 200]],
    ['parse-error', ['/papers', 200, {}]],
    ['parse-error', ['/papers', 200, [{ ...paper, transaction: null }]]],
  ]) await assert.rejects(run(t, 'eds', account, ...steps), { code });
});

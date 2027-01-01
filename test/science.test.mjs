import './helpers/fake.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { NATIVE_HOSTS } from '../lib/scan.js';
import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import { runInNewContext } from 'node:vm';
import science, { parseTasks, scienceSignedIn } from '../adapters/science.js';
import { connectionOrigins, queryOrigins, platformOrigins, sessionSiteOf } from '../lib/hosts.js';
import { credentialOriginOk } from '../lib/http.js';
import { resolveItems, stageOf } from '../lib/normalize.js';
import { cleanVault, newItems } from '../lib/backup.js';
import { failureOutline } from '../lib/report.js';
import { SIGN_IN_FAILED } from '../lib/worker.js';

const home = 'https://cts.sciencemag.org/scc/';
const login = home + '#/login';
const account = { username: 'demo@example.invalid', password: 'offline-only' };
const paper = { role: 'author', manuscriptNumber: 'SYN-101', articleUUID: 'abc-123', publicationName: 'Science Advances',
  articleTitle: 'Synthetic paper', articleStatus: 'Under Review', lastActivityDate: 1789911111000 };
const draft = { role: 'author', articleStatus: 'Not Submitted', articleTitle: '', submissionActive: true };
const reply = (data) => ({ status: 200, text: JSON.stringify(data) });
const ctx = { getCred: async () => account, signIn: assert.fail, log: () => {} };
const cookie = (value) => { chrome.cookies = { get: async (query) => {
  assert.deepEqual(query, { name: 'TOKEN', url: home + 'api/article/tasks/external' });
  return value ? { value } : null;
} }; };

test('Science 只保存正式作者稿，区分空列表、草稿、审稿和其他任务，日志只有计数', () => {
  const logs = [];
  const { items } = parseTasks([draft, { ...paper, role: 'reviewer' }, { role: 'editor' },
    { ...paper, submissionActive: true, articleStatus: 'Submission in progress' }, { ...paper, submissionActive: true }], (m) => logs.push(m));
  assert.deepEqual(items, [{ platform: 'science', key: 'science:SYN-101', manuscriptId: 'SYN-101', title: paper.articleTitle,
    venue: paper.publicationName, status: paper.articleStatus, updatedAt: paper.lastActivityDate, url: home + '#/article/abc-123', section: null }]);
  assert.deepEqual(logs, ['Science total=5 authors=1 drafts=2 reviewers=1 other=1 missing=0 skipped=4']);
  assert.deepEqual(parseTasks([]), { items: [] });
  assert.deepEqual(parseTasks([draft, { role: 'reviewer' }]), { items: [] });
  assert.equal(parseTasks([{ ...paper, articleUUID: '../escape' }]).items[0].url, home);
});

test('Science Advances 的 From Revision 是已交回的当前稿，仍有作者待办时优先提示修改', () => {
  const row = { ...paper, articleStatus: 'From Revision' };
  const stage = (fields) => {
    const [it] = parseTasks([{ ...row, ...fields }]).items;
    assert.equal(it?.status, row.articleStatus);
    return resolveItems({ [it.key]: it })[0].stage;
  };
  assert.equal(stage({}), 'submitted');
  assert.equal(stage({ submissionActive: true }), 'submitted');
  assert.equal(stage({ revisionActive: true }), 'revision');
  assert.equal(stage({ resubmissionActive: true }), 'revision');
  assert.equal(stageOf(row.articleStatus, null, 'web'), 'unknown');
});

test('Science 四种作者待办保留原状态，备份后仍为待办，标志取消后回到通用阶段', () => {
  const stage = (row) => {
    const [it] = parseTasks([row]).items;
    assert.equal(it.status, row.articleStatus);
    return resolveItems(newItems({}, { [it.key]: it }, new Set(['science'])))[0].stage;
  };
  for (const field of ['revisionActive', 'resubmissionActive', 'proofRevisionActive', 'transferInitiatedNotSubmittedActive'])
    assert.equal(stage({ ...paper, [field]: true, articleStatus: 'Accepted' }), 'revision');
  assert.equal(stage(paper), 'reviewing');
  assert.equal(stage({ ...paper, articleStatus: 'Recommended for transfer: The corresponding author needs to choose another journal.' }), 'rejected');
  assert.deepEqual(parseTasks([{ ...draft, revisionActive: true }]), { items: [] });
});

test('Science 字段缺失、无法识别的页面、超时都不报零篇，失败诊断不带内容', async () => {
  cookie('secret');
  for (const key of ['role', 'articleStatus', 'manuscriptNumber', 'articleTitle', 'publicationName'])
    assert.throws(() => parseTasks([paper, { ...paper, [key]: null }]), { code: 'parse-error', message: new RegExp(key) });
  const state = {};
  const run = (r) => science.run({ ...ctx, request: async () => r, setState: async (patch) => Object.assign(state, patch),
    extract: async (name, html) => {
      assert.equal(name, 'failureOutline');
      return failureOutline(parseHTML(html).document.body);
    } });
  await assert.rejects(run({ status: 200, text: '<html><body><main data-secret="private">Synthetic paper</main></body></html>' }), { code: 'parse-error' });
  assert.match(state.failure.outline, /body\s+main/);
  assert.doesNotMatch(JSON.stringify(state), /private|Synthetic|secret/);
  await assert.rejects(run(reply({ rows: [] })), { code: 'parse-error' });
  await assert.rejects(run(reply([{ ...paper, articleStatus: '' }])), { code: 'parse-error' });
  assert.match(state.failure.outline, /articleStatus=false/);
  assert.doesNotMatch(JSON.stringify(state), /SYN-101|Synthetic|secret/);
  await assert.rejects(run({ status: 200, text: '<main id="challenge-form"></main>' }), { code: 'need-human' });
  await assert.rejects(science.run({ ...ctx, request: async () => { throw new Error('请求超时'); } }), /超时/);
});

test('Science 令牌过期或返回登录页，只续登一次，更新令牌再读列表', async () => {
  for (const expired of [{ status: 401 }, { status: 403 }, { status: 200, url: login }, { status: 200, text: '<input name=password>' }]) {
    cookie('old');
    const calls = [];
    const result = await science.run({ ...ctx, request: async (url, { headers, redirect }) => {
      assert.equal(url, home + 'api/article/tasks/external');
      assert.equal(redirect, 'manual');
      calls.push(headers.token);
      return headers.token === 'old' ? expired : reply([paper]);
    }, signIn: async (opts) => {
      assert.equal(opts.maxAttempts, 1);
      assert.equal(opts.url, login);
      assert.ok(opts.atLogin({ status: 'complete', url: login }));
      assert.equal(await opts.ready({}, { url: login }), false);
      assert.equal(await opts.ready({}, { url: home + '#/desk' }), true);
      assert.equal(await opts.check(), null);
      assert.match(opts.timeoutError().message, /超时/);
      cookie('new');
      return opts.check();
    } });
    assert.deepEqual(calls, ['old', 'new']);
    assert.equal(result.items.length, 1);
  }
});

test('Science 未保存账号但令牌有效，直接读列表，不开登录窗口', async () => {
  cookie('existing');
  const calls = [];
  const result = await science.run({ getCred: async () => null, signIn: assert.fail, request: async (url, { headers }) => {
    calls.push([url, headers.token]);
    return reply([paper]);
  } });
  assert.deepEqual(calls, [[home + 'api/article/tasks/external', 'existing']]);
  assert.equal(result.items[0].manuscriptId, paper.manuscriptNumber);
});

test('Science 未保存账号且令牌失效，窗口只用新令牌，借不到会话则提示登录', async () => {
  for (const renewed of [true, false]) {
    cookie('old');
    const calls = [];
    const run = science.run({ getCred: async () => null, request: async (_, { headers }) => {
      calls.push(headers.token);
      return headers.token === 'old' ? { status: 401 } : reply([paper]);
    }, signIn: async (opts) => {
      assert.equal(opts.url, home);
      assert.deepEqual(calls, ['old']);
      if (renewed) cookie('new');
      const result = await opts.check();
      return result === SIGN_IN_FAILED ? null : result;
    } });
    if (renewed) assert.equal((await run).items.length, 1);
    else await assert.rejects(run, { code: 'need-human', message: /请登录一次 Science/ });
    assert.deepEqual(calls, renewed ? ['old', 'new'] : ['old']);
  }
  cookie(null);
  await assert.rejects(science.run({ getCred: async () => null, request: assert.fail, signIn: async () => null }),
    { code: 'need-human', message: /请登录一次 Science/ });
});

test('Science 手动登录只信用户接口的邮箱，单页路由和其他账号都不能确认', async () => {
  cookie('current');
  for (const [r, ok] of [[{ status: 401 }, false], [reply({}), false], [reply({ personInfo: { email: 'other@example.invalid' } }), false],
    [reply({ personInfo: { email: account.username.toUpperCase() } }), true]]) {
    assert.equal(await scienceSignedIn(async (url, { headers }) => {
      assert.equal(url, home + 'api/security/user/info');
      assert.equal(headers.token, 'current');
      return r;
    }, account.username), ok);
  }
});

test('Science 只申请一个可选域名，凭据只给本站登录页', async (t) => {
  const origins = ['https://cts.sciencemag.org/*'];
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url)));
  assert.ok(!manifest.host_permissions.some((v) => v.includes('sciencemag.org')));
  for (const fn of [connectionOrigins, queryOrigins, platformOrigins]) assert.deepEqual(fn('science'), origins);
  assert.equal(sessionSiteOf(login), 'science');
  assert.equal(sessionSiteOf(login.replace('.org', '.org.example')), null);
  assert.ok(credentialOriginOk('science', login));
  for (const url of [home, login + '/reset', home + '#/register', login.replace('https:', 'http:'), login.replace('.org', '.org.example')])
    assert.ok(!credentialOriginOk('science', url));
  assert.ok(cleanVault({ creds: { science: account } }).creds.science);
  t.mock.method(chrome.permissions, 'contains', async () => false);
  await assert.rejects(science.run({ request: assert.fail, signIn: assert.fail }), { code: 'need-credential' });
});

test('Science 登录页显示密码错误时立即报告，人机验证不填表', async () => {
  for (const verification of [true, false]) {
    const { document, Event } = parseHTML('<html><body><form><input name=email><input name=password type=password><button>Sign In</button></form>' +
      (verification ? '<img src="/captcha">' : '') + '</body></html>');
    for (const el of document.querySelectorAll('*')) el.getClientRects = () => [{}];
    const messages = [];
    const window = {};
    window.top = window;
    const runtime = { id: 'demo', onMessage: { addListener() {} }, sendMessage: async (msg) => {
      messages.push(msg);
      if (msg.type === 'tracker:hello') return { role: 'worker', platform: 'science', ...account };
      return { ok: !msg.error };
    } };
    document.querySelector('button').onclick = () => document.body.append('The email or password entered is incorrect.');
    runInNewContext(readFileSync(new URL('../content/login.js', import.meta.url), 'utf8'),
      { window, document, location: new URL(login), URL, Event, chrome: { runtime }, setTimeout: (fn) => fn() });
    await new Promise(setImmediate);
    if (verification) {
      assert.equal(messages.at(-1).page.kind, 'verification');
      assert.equal(document.querySelector('[name=password]').value, '');
    } else {
      assert.match(messages.at(-1).error, /password entered is incorrect/);
      assert.equal(messages.filter((m) => m.type === 'tracker:attempt' && !m.error).length, 1);
    }
  }
});

test('Science 已接入，不再提示暂不支持', () => {
  const host = 'cts.sciencemag.org';
  assert.ok(NATIVE_HOSTS.test(host));
  assert.equal(sessionSiteOf(`https://${host}/`), 'science');
});

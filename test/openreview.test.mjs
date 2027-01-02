import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import { mockWorkerTab } from './helpers/fake.mjs';
import openreview, { openreviewProfile, readNotes } from '../adapters/openreview.js';
import { connectionOrigins, platformOrigins, sessionSiteOf } from '../lib/hosts.js';
import { credentialOriginOk, trackedRequest } from '../lib/http.js';
import { NATIVE_HOSTS } from '../lib/scan.js';
import { resolveItems, stageOf } from '../lib/normalize.js';
import { cleanVault } from '../lib/backup.js';
import { signInTab } from '../lib/worker.js';
import { problems } from '../lib/view.js';
import { setLang } from '../lib/i18n.js';

const home = 'https://openreview.net/';
const login = home + 'login';
const account = { username: 'demo@example.org', password: 'test-only' };
const profile = '~Demo_Author1';
const cookie = { value: encodeURIComponent(JSON.stringify({ profile: { id: profile } })) };
const note = {
  id: 'example', forum: 'example', number: 27, cdate: 1735000000000, tmdate: 1765000000000,
  invitations: ['Example/Conference/-/Edit', 'Example/Conference/-/Submission'],
  content: { title: { value: 'Demo paper' }, venueid: { value: 'Example.cc/2026/Conference/Submission' }, venue: { value: 'Submitted to Example 2026' } },
};

test('OpenReview 连接一次申请两站可选权限，凭证仅用于本站登录页', async (t) => {
  const origins = ['https://api2.openreview.net/*', 'https://openreview.net/*'];
  assert.equal(sessionSiteOf(home + 'group?id=demo'), 'openreview');
  assert.equal(sessionSiteOf(login), 'openreview');
  assert.equal(sessionSiteOf('http://openreview.net/'), null);
  assert.ok(NATIVE_HOSTS.test('openreview.net'));
  assert.deepEqual(platformOrigins('openreview'), origins);
  assert.deepEqual(connectionOrigins('openreview'), origins);
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url)));
  assert.ok(!manifest.host_permissions.some((s) => s.includes('openreview')));
  assert.equal(cleanVault({ creds: { openreview: account } }).creds.openreview.username, account.username);
  assert.ok(credentialOriginOk('openreview', login + '?redirect=/'));
  for (const url of [home, home + 'register', 'https://api2.openreview.net/login', 'http://openreview.net/login', 'https://openreview.net:444/login'])
    assert.ok(!credentialOriginOk('openreview', url));
  t.mock.method(chrome.permissions, 'contains', async (req) => {
    assert.deepEqual(req.origins, origins);
    return false;
  });
  await assert.rejects(openreview.run({}), { code: 'need-credential' });
});

// 把页面函数放在独立环境，确保注入时不依赖外部模块。只接受虚构的本地响应。
function mock(t, pages) {
  const logs = [], calls = [];
  const requests = [];
  const ctx = { alive: () => true, requests, request: trackedRequest(requests), log: (s) => logs.push(s), signIn: (opts) => opts.check({ tabId: 7 }) };
  chrome.cookies = { get: async () => cookie };
  chrome.scripting = {
    executeScript: async ({ func, args }) => {
      assert.equal(func, readNotes);
      const fetch = async (url, opts) => {
        calls.push(url);
        assert.equal(opts.credentials, 'include');
        const next = pages.shift();
        if (next instanceof Error) throw next;
        return next instanceof Response ? next : Response.json(next);
      };
      const page = runInNewContext('(' + func + ')', {
        location: new URL(home), document: { querySelector: () => null }, URL, URLSearchParams, AbortSignal, fetch,
      });
      return [{ result: await page(...args) }];
    },
  };
  t.after(() => { delete chrome.cookies; delete chrome.scripting; delete chrome.tabs; });
  return { ctx, calls, logs };
}

test('OpenReview 按作品分页，跳过非投稿，保留会议、稿号、原始状态及日期', async (t) => {
  const { ctx, calls } = mock(t, [
    { notes: [{ id: 'import', invitations: ['Archive/-/Publication'] }], count: 2 },
    { notes: [note], count: 2 },
  ]);
  const { items } = await openreview.run(ctx);
  assert.deepEqual(calls.map((u) => u.searchParams.get('offset')), ['0', '1']);
  assert.ok(calls.every((u) => u.origin + u.pathname === 'https://api2.openreview.net/notes' && u.searchParams.get('content.authorids') === profile));
  assert.deepEqual(items, [{
    platform: 'openreview', key: 'openreview:example', manuscriptId: 'Example 2026 #27',
    title: 'Demo paper', venue: 'Example 2026', status: 'Submitted to Example 2026',
    submittedAt: note.cdate, updatedAt: note.tmdate, url: home + 'forum?id=example',
  }]);
  for (const count of [2, undefined, 4]) {
    const pages = [{ notes: [note], count: 3 }, { notes: [{ ...note, id: 'second' }], count }];
    await assert.rejects(openreview.run(mock(t, pages).ctx), { code: 'parse-error', message: /分页不完整/ }, '3 → ' + count);
  }
});

test('OpenReview 无 count 的整页继续翻，状态只有决定词时用 venueid 取会议', async (t) => {
  const imports = Array.from({ length: 100 }, (_, i) => ({ id: 'paper' + i, invitations: ['Archive/-/Paper'] }));
  const withdrawn = { ...note, content: { ...note.content, venue: { value: 'Withdrawn' } } };
  const { ctx, calls } = mock(t, [{ notes: imports }, { notes: [withdrawn] }]);
  const { items } = await openreview.run(ctx);
  assert.equal(calls[1].searchParams.get('offset'), '100');
  assert.equal(items[0].venue, 'Example 2026');
  assert.equal(items[0].status, 'Withdrawn');
});

test('OpenReview 会议名加 Submission 归为已投稿，保留会议名、稿号和原始状态', async (t) => {
  const statuses = ['CVPR 2027 Conference Submission', 'CVPR 2026 Conference Submission', 'Example 2028 Submission'];
  const groups = ['thecvf.com/CVPR/2027', 'thecvf.com/CVPR/2026', 'Example.cc/2028'];
  const notes = statuses.map((status, i) => ({
    ...note, id: 'demo' + i, content: { ...note.content, venue: { value: status }, venueid: { value: groups[i] + '/Conference/Submission' } },
  }));
  const { ctx } = mock(t, [{ notes }]);
  const { items } = await openreview.run(ctx);
  assert.deepEqual(items.map((it) => it.status), statuses);
  assert.deepEqual(items.map((it) => [it.venue, it.manuscriptId]), [
    ['thecvf CVPR 2027', 'thecvf CVPR 2027 #27'], ['thecvf CVPR 2026', 'thecvf CVPR 2026 #27'], ['Example 2028', 'Example 2028 #27'],
  ]);
  const shown = resolveItems(Object.fromEntries(items.map((it) => [it.key, it])));
  assert.deepEqual(shown.map((it) => it.stage), ['submitted', 'submitted', 'submitted']);
});

test('OpenReview 只有已投稿且可见正式评审才转为审稿中，保留决定和撤稿', async (t) => {
  const submission = 'Example 2027 Conference Submission';
  const cases = [
    [submission, 'Official_Review', 'reviewing'],
    ['Submitted to Example 2027', 'Official_Review', 'reviewing'],
    [submission, 'Official_Comment', 'submitted'],
    [submission, 'Meta_Review', 'submitted'],
    ['Example 2027 Poster', 'Official_Review', 'accepted'],
    ['Rejected Submission', 'Official_Review', 'rejected'],
    ['Withdrawn Submission', 'Official_Review', 'withdrawn'],
  ];
  const notes = cases.map(([venue, reply], i) => ({
    ...note, id: 'demo' + i, content: { ...note.content, venue: { value: venue } },
    details: { directReplies: [{ invitations: ['Example/Submission27/-/' + reply], content: { review: { value: 'private' } } }] },
  }));
  const { ctx, calls } = mock(t, [{ notes }]);
  const { items } = await openreview.run(ctx);
  assert.deepEqual(items.map((it) => stageOf(it.status, it.section, it.platform)), cases.map((c) => c[2]));
  assert.deepEqual(items.slice(2).map((it) => it.status), cases.slice(2).map((c) => c[0]));
  assert.deepEqual(calls.map((u) => u.searchParams.get('details')), ['directReplies']);
  assert.doesNotMatch(JSON.stringify(items), /private/);
});

test('OpenReview 保留决定、盲审和其他状态，会议投稿规则不影响通用网站', () => {
  for (const [status, stage] of Object.entries({
    'Withdrawn Submission': 'withdrawn', 'Desk Rejected Submission': 'rejected', 'Example 2027 Rejected Submission': 'rejected',
    'Blind Submission': 'unknown', 'Example 2027 Blind Submission': 'unknown', 'Example 2027 Poster': 'accepted',
    'Submitted to Example 2027': 'submitted', 'Example 2027 Submission Pending': 'unknown', Submission: 'unknown',
  })) assert.equal(stageOf(status, null, 'openreview'), stage, status);
  assert.equal(stageOf('Example 2027 Conference Submission', null, 'web'), 'unknown');
});

test('会议海报、口头报告、重点报告算接收，投稿、撤稿、拒稿和等待决定不混淆', () => {
  for (const [s, stage] of Object.entries({
    'Submitted to Example 2026': 'submitted', 'Example 2026 Poster': 'accepted', 'Sample 2027 Oral': 'accepted',
    'Example 2026 Spotlight': 'accepted', Withdrawn: 'withdrawn', 'Desk Rejected': 'rejected', 'Example 2027 Reject': 'rejected',
    'Submitted to Example 2026 Poster': 'submitted', 'Awaiting decision on Example 2026 Poster': 'deciding',
  })) assert.equal(stageOf(s), stage, s);
});

test('OpenReview 实测结构的空列表为零，缺字段、分页截断、登录页、网络错误和超时分别报告', async (t) => {
  const { ctx } = mock(t, [
    { notes: [] }, {}, { notes: [{ ...note, invitations: null }] },
    { notes: [note, { ...note, id: 'bad', content: { title: note.content.title } }] },
    { notes: [], count: 1 }, new Response('<input id="password-input">'), new Error('offline'), new DOMException('slow', 'TimeoutError'),
  ]);
  assert.deepEqual(await openreview.run(ctx), { items: [] });
  for (const message of [/无法读取/, /invitations/, /content.venue.value/, /分页不完整/])
    await assert.rejects(openreview.run(ctx), { code: 'parse-error', message });
  const redirects = [];
  chrome.tabs = { update: async (_, { url }) => redirects.push(url) };
  ctx.signIn = async (opts) => {
    assert.equal(await opts.check({ tabId: 7 }), null);
    assert.ok(opts.atLogin({ url: login }));
    return null;
  };
  await assert.rejects(openreview.run(ctx), { code: 'need-human', message: /未登录/ });
  assert.deepEqual(redirects, [login]);
  ctx.signIn = (opts) => opts.check({ tabId: 7 });
  await assert.rejects(openreview.run(ctx), /无法读取/);
  await assert.rejects(openreview.run(ctx), /超时/);
});

test('OpenReview 过期后打开登录页，重新登录再查询，接口要求人机验证时停下', async (t) => {
  const { ctx, calls, logs } = mock(t, [Response.json({ name: 'ChallengeRequiredError' }, { status: 403 })]);
  chrome.cookies.get = async () => ({ value: '%bad' });
  await assert.rejects(openreviewProfile(), { code: 'parse-error', message: /profile.id/ });
  chrome.cookies.get = async () => null;
  ctx.signIn = async (opts) => {
    assert.equal(opts.credId, 'openreview');
    assert.equal(opts.url, login);
    assert.match(opts.loginMessage, /登录页/);
    assert.equal(opts.ready({}, { url: login }), false);
    chrome.cookies.get = async () => cookie;
    assert.equal(opts.ready({}, { url: home }), true);
    return opts.check({ tabId: 7 });
  };
  await assert.rejects(openreview.run(ctx), { code: 'need-human', keep: true, message: /验证/ });
  assert.equal(calls.length, 1);
  assert.equal(ctx.requests[0].status, 403);
  assert.match(logs.join(' '), /投稿列表/);
  assert.ok(!logs.join(' ').includes(profile));
});

const loginScript = readFileSync(new URL('../content/login.js', import.meta.url), 'utf8');
async function loginPage(info, extra = '') {
  // Edge 实测的登录按钮在表单外，导航和对话框里也有普通按钮。
  const { document, Event, HTMLInputElement } = parseHTML(`<html><body>
    <button type="button">Menu</button><button type="button">×</button>
    <input id="email-input"><input type="password" id="password-input">
    <button type="button" class="btn btn-sm btn-login">Login to OpenReview</button>
    <button type="button">Done</button>${extra}</body></html>`);
  for (const el of document.querySelectorAll('*')) el.getClientRects = () => [{}];
  const messages = [], window = {};
  window.top = window;
  const runtime = { id: 'demo', onMessage: { addListener() {} }, sendMessage: async (msg) => {
    messages.push(msg);
    return msg.type === 'tracker:hello' ? info : { ok: true };
  } };
  const clicks = [];
  document.addEventListener('click', (e) => clicks.push(e.target.textContent));
  runInNewContext(loginScript, {
    chrome: { runtime }, window, document, Event, HTMLInputElement, location: new URL(login), URL,
    addEventListener() {}, setTimeout: (fn, ms) => { if (ms === 400) fn(); },
  });
  await new Promise(setImmediate);
  return { document, messages, clicks };
}

test('OpenReview 点导航和对话框按钮不记账号，工作标签页只点表单外的 btn-login', async () => {
  const manual = await loginPage({ role: 'normal', capture: true });
  manual.document.querySelector('#email-input').value = account.username;
  manual.document.querySelector('#password-input').value = account.password;
  for (const other of manual.document.querySelectorAll('button:not(.btn-login)')) other.click();
  assert.ok(!manual.messages.some((m) => m.type === 'tracker:capture'));
  manual.document.querySelector('button.btn-login').click();
  const capture = manual.messages.find((m) => m.type === 'tracker:capture');
  assert.equal(capture.platform, 'openreview');
  assert.equal(capture.username, account.username);
  assert.equal(capture.password, account.password);
  const worker = { role: 'worker', platform: 'openreview', ...account };
  const auto = await loginPage(worker);
  assert.equal(auto.document.querySelector('#email-input').value, account.username);
  assert.equal(auto.document.querySelector('#password-input').value, account.password);
  assert.deepEqual(auto.clicks, ['Login to OpenReview']);
});

test('OpenReview 出现验证码或 Turnstile 不提交，交给用户验证', async () => {
  const worker = { role: 'worker', platform: 'openreview', ...account };
  for (const html of ['<input id="verification-code">', '<div class="cf-turnstile"></div>']) {
    const verify = await loginPage(worker, html);
    assert.deepEqual(verify.clicks, []);
    assert.ok(verify.messages.some((m) => m.page?.kind === 'verification'));
  }
});

test('OpenReview 普通登录超时保留标签页，中英文提示都不误报验证', async (t) => {
  const { ctx } = mock(t, []);
  mockWorkerTab(t, 7);
  ctx.getCred = async () => account;
  ctx.signIn = (opts) => signInTab(ctx, { ...opts, timeoutMs: 0 });
  await assert.rejects(openreview.run(ctx), (error) => {
    assert.equal(error.code, 'need-human');
    assert.equal(error.tabId, 7);
    assert.equal(error.title, 'platform');
    const state = { adapters: [openreview], running: [], platforms: { openreview: { status: error.code, message: error.message, tabId: error.tabId } } };
    for (const [lang, expected] of [['zh', /没能自动登录/], ['en', /Could not sign in/]]) {
      setLang(lang);
      const [problem] = problems(state);
      assert.equal(problem.tabId, 7);
      assert.match(problem.detail, expected);
      assert.doesNotMatch(problem.title + problem.detail, /验证|verif/i);
    }
    return true;
  });
});

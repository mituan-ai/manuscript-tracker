import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import { mockWorkerTab } from './fake.mjs';
import acs, { readAcsDashboard } from '../adapters/acs.js';
import { connectionOrigins, platformOrigins, SESSION_SITES, sessionSiteOf, s1SiteOf, UNSUPPORTED_SITES } from '../lib/hosts.js';
import { NATIVE_HOSTS } from '../lib/scan.js';
import { credentialOriginOk } from '../lib/http.js';
import { cleanVault } from '../lib/backup.js';
import { stageOf } from '../lib/normalize.js';
import { onWorkerAttempt, onWorkerPage, signInTab, isWorkerTab } from '../lib/worker.js';

const dashboard = 'https://publish.acs.org/app/dashboard';
const login = 'https://login.acs.org/u/login?state=demo';
const account = { username: 'demo-id', password: 'test-only' };
const cookie = 'e-shop=other=1&CHRONOSPRODUCTION=demo%2Fsid; platform_token=demo-token';
const board = (groups = {}) => {
  const swimlanes = ['draft', 'inProcess', 'decisioned', 'accepted', 'published'].map((key) => {
    const cards = groups[key] || [];
    return { key, count: cards.length, cards };
  });
  return { cardCount: swimlanes.reduce((n, lane) => n + lane.count, 0), swimlanes };
};
const card = { manuscriptId: 'DEMO-1', title: 'Demo paper', journalName: 'Demo Journal', submittedDate: '2026-03-05' };

// 在隔离环境执行与页面相同的函数，不提供真实网络。
async function read(data, { url = dashboard, cookies = cookie, verify = false, calls = [], me = { value: 'demo-user' } } = {}) {
  const fetch = async (url, opts) => {
    calls.push({ url, opts });
    const body = calls.length === 1 ? me : data;
    if (body instanceof Error) throw body;
    return body instanceof Response ? body : Response.json(body);
  };
  const result = await runInNewContext('(' + readAcsDashboard + ')(verify, 0)', {
    verify, location: new URL(url), document: { cookie: cookies }, URLSearchParams, AbortSignal, fetch,
  });
  return structuredClone(result);
}
const run = (page) => acs.run({ signIn: async () => page });

test('ACS 作者看板按分栏读稿，草稿跳过，决定和审理细分状态走通用判定', async () => {
  const calls = [];
  const page = await read(board({
    draft: [{}],
    inProcess: [card, { ...card, manuscriptId: 'DEMO-2', status: 'With Editor' }],
    decisioned: [{ manuscriptNumber: 'DEMO-3', manuscriptTitle: 'New', journal: { name: 'Another' }, status: 'Rejected' },
      { ...card, manuscriptId: 4, decision: 'Major Revision' }],
    accepted: [{ ...card, manuscriptId: 'DEMO-5', status: 'Preparing to Publish' }],
    published: [{ ...card, manuscriptId: 'DEMO-6' }],
  }), { calls });
  assert.equal(calls[0].url, '/handlers/api/platform/users/me?sessionid=demo%2Fsid');
  assert.equal(calls[0].opts.headers, undefined);
  assert.equal(calls[1].url, 'https://api-platform-prod.chronoshub.io/Core/Author/AuthorDashboard/dashboard/acs/demo-user');
  assert.equal(calls[1].opts.headers.Authorization, 'Bearer demo-token');
  assert.doesNotMatch(JSON.stringify(page), /demo-token|demo-user|demo%2Fsid/);
  const { items } = await run(page);
  assert.deepEqual(items.map((i) => stageOf(i.status)), ['reviewing', 'editor', 'rejected', 'revision', 'accepted', 'accepted']);
  assert.deepEqual(items[0], { key: 'acs:DEMO-1', platform: 'acs', manuscriptId: 'DEMO-1', url: dashboard,
    venue: 'Demo Journal', title: card.title, status: 'Under Review', submittedAt: new Date(2026, 2, 5).getTime() });
  assert.equal(items[2].venue, 'Another');
  assert.equal(items[2].manuscriptId, 'DEMO-3');
});

test('ACS 处理中 submitted 采用新版作者卡片标题，无标题时使用分栏文字', async () => {
  const data = board({ inProcess: [
    { ...card, status: 'submitted', label: 'In Peer Review' },
    { ...card, manuscriptId: 2, status: 'submitted' },
    { ...card, manuscriptId: 3, status: 'submitted', documentStatus: { status: 'With Editor' } },
  ] });
  data.swimlanes.find((s) => s.key === 'inProcess').title = 'In Review';
  const calls = [];
  const { items } = await run(await read(data, { calls }));
  assert.equal(calls.length, 2);
  assert.deepEqual(items.map((it) => [it.status, stageOf(it.status)]), [
    ['In Peer Review', 'reviewing'], ['In Review', 'reviewing'], ['With Editor', 'editor'],
  ]);
});

test('ACS 分栏工作流忽略大小写，优先于顶层配置，其他分栏保留未匹配状态', async () => {
  const data = board({
    inProcess: [{ ...card, status: 'submitted' }, { ...card, manuscriptId: 2, status: 'editorAssigned' }],
    decisioned: [{ ...card, manuscriptId: 3, status: 'chronosHubOther' }],
  });
  const lane = data.swimlanes.find((s) => s.key === 'inProcess');
  lane.title = 'In Process';
  lane.workflows = [{ flow: 'Submitted', title: 'In Peer Review' }];
  data.workflows = [{ flow: 'submitted', title: 'Submitted' }, { flow: 'EDITORASSIGNED', title: 'With Editor' }];
  const { items } = await run(await read(data));
  assert.deepEqual(items.map((it) => [it.status, stageOf(it.status)]), [
    ['In Peer Review', 'reviewing'], ['With Editor', 'editor'], ['chronosHubOther', 'unknown'],
  ]);
});

test('ACS 按网站卡片显示标题，按通用规则归类，处理中缺少标题时按分栏兜底', async () => {
  const revised = { documentStatus: { documentStatusName: 'Revised' } };
  const transfer = { decisionType: 'REJECT_WITH_TRANSFER' };
  const cases = [
    ['submitted', { documentStatus: { status: 'In Peer Review' } }, 'In Peer Review', 'reviewing'],
    ['submitted', {}, 'Under Review', 'reviewing'],
    ['Withdrawn', {}, 'Withdrawn', 'withdrawn'],
    ['revisionsRequested', { decisionType: 'REJECT_WITH_RESUBMIT' }, 'Rejected: Option to Resubmit', 'revision'],
    ['revisionsRequested', {}, 'Revision Requested', 'revision'],
    ['revisionReceived', { documentStatus: { status: 'With Editor', documentStatusName: 'Revised' } }, 'With Editor', 'editor'],
    ['revisionReceived', revised, 'Revision Received', 'submitted'],
    ['revisionReceived', {}, 'Resubmission Received', 'submitted'],
    ['incompleteRevision', revised, 'Awaiting Revision', 'revision'],
    ['incompleteRevision', {}, 'Awaiting Resubmission', 'revision'],
    ['unsubmitted', { documentStatusName: 'Revised' }, 'Awaiting Corrected Revision', 'revision'],
    ['unsubmitted', { documentStatus: { documentStatusName: 'Resubmitted' } }, 'Awaiting Corrected Resubmission', 'revision'],
    ['unsubmitted', {}, 'Sent Back to Author', 'revision'],
    ['expired', { decisionType: 'REJECT', documentStatusName: 'Withdrawn' }, 'Rejected', 'rejected'],
    ['expired', { ...transfer, transferInfo: { transferStartedDatetime: '2026-12-02' } }, 'Transfer Offer Accepted', 'transferred'],
    ['expired', transfer, 'Transfer Offer Declined', 'rejected'],
    ['expired', { documentStatusName: 'Withdrawn' }, 'Withdrawn', 'withdrawn'],
    ['expired', revised, 'Revision Offer Expired', 'expired'],
    ['expired', {}, 'Resubmission Offer Expired', 'expired'],
    ['chronosHubProduction', {}, 'In Production', 'accepted'],
    ['chronosHubOther', {}, 'Under Review', 'reviewing'],
  ];
  const data = board({ inProcess: cases.map(([status, fields], i) => ({ ...card, manuscriptId: i + 1, status, ...fields })) });
  data.workflows = [{ flow: 'unsubmitted', title: 'Sent Back to Author' }, { flow: 'chronosHubProduction', title: 'In Production' }];
  const { items } = await run(await read(data));
  assert.deepEqual(items.map((it) => [it.status, stageOf(it.status)]), cases.map((c) => c.slice(2)));
});

test('ACS 投稿和更新时间分别取首个可解析值，支持看板日期数组，不用转投或出版日期替代', async () => {
  const day = new Date(2026, 11, 10).getTime();
  const iso = '2026-12-11T14:05:06+08:00';
  const time = Date.parse(iso);
  const cases = [
    [{ submittedDate: '10 Dec 2026', lastUpdatedDate: iso, dates: [{ key: 'submittedDate', value: iso }] }, day, time],
    [{ submittedDate: null, dates: [{ key: 'lastUpdatedDate', date: iso }, { key: 'submittedDate', value: '10-Dec-2026' }] }, day, time],
    [{ submittedDate: 'invalid', dates: [{ key: 'submittedDate', date: '2026-12-10' }] }, day, undefined],
    [{ submittedDate: time / 1000, lastUpdatedDate: time }, time, time],
    [{ submittedDate: String(time), lastUpdatedDate: String(time / 1000) }, time, time],
    [{ submittedDate: '', submissionDate: 'December 10, 2026' }, day, undefined],
    [{ submittedDate: null, submittedAt: iso }, time, undefined],
    [{ submittedDate: 'invalid', lastUpdatedDate: 'invalid', webPublishingDate: iso, unsubmittedDate: iso,
      transferInfo: { transferStartedDatetime: iso } }, null, null],
  ];
  const data = board({ inProcess: cases.map(([fields], i) => ({ ...card, manuscriptId: i + 1, ...fields })) });
  const { items } = await run(await read(data));
  assert.deepEqual(items.map((it) => [it.submittedAt, it.updatedAt]), cases.map((c) => c.slice(1)));
  assert.ok(items.every((it) => !it.decidedAt));
});

test('ACS 日志逐卡保留枚举和日期格式，解析失败也不记录原文或标题', async () => {
  const page = await read(board({ inProcess: [
    { ...card, status: 'submitted', documentStatus: { status: 'In Peer Review', documentStatusName: 'Revised' },
      submittedDate: '31/Secret/2026', dates: [{ key: 'submittedDate', value: '10 Dec 2026' }], lastUpdatedDate: '2026-12-11T01:00:00Z' },
    { ...card, manuscriptId: 2, status: 'expired', decisionType: 'REJECT_WITH_TRANSFER', webPublishingDate: 1780000000,
      unsubmittedDate: '2026-12-10', transferInfo: { transferStartedDatetime: '12/11/2026' } },
    { ...card, manuscriptId: 3, status: 'Under Review', decisionType: 'private@example.org', documentStatusName: 'Not an enum' },
  ] }));
  const logs = [];
  const { items } = await acs.run({ signIn: async () => page, log: (msg) => logs.push(msg) });
  assert.equal(logs.length, 3);
  assert.match(logs[0], /status=submitted decisionType=- documentStatusName=Revised/);
  assert.match(logs[0], /submittedDate=99\/Aaaaaa\/9999 dates\.submittedDate=99 Aaa 9999 lastUpdatedDate=9999-99-99A99:99:99A/);
  assert.match(logs[1], /status=expired decisionType=REJECT_WITH_TRANSFER/);
  assert.match(logs[1], /webPublishingDate=number\(10\) unsubmittedDate=9999-99-99 transferStartedDatetime=99\/99\/9999/);
  assert.doesNotMatch(logs.join(' '), /Demo|DEMO|Review|Secret|2026|1780000000|private|Not an enum|Transfer Offer/);
  assert.ok(items.every((it) => !('diagnostic' in it)));
});

test('ACS 五栏明确为空或只有草稿可返回零篇，缺栏、缺卡片或总数异常报错', async () => {
  for (const data of [board(), board({ draft: [{}] })]) assert.deepEqual(await run(await read(data)), { items: [] });
  for (const data of [{}, { swimlanes: [] }, { cardCount: 0, swimlanes: [{ key: 'draft', cards: [] }] },
    { swimlanes: [{ key: 'inProcess' }] }, { ...board(), cardCount: 2 }]) {
    assert.match((await read(data)).kind, /^(fields|incomplete)$/);
  }
});

test('ACS 已发表栏未查全，保留该栏和其他栏已读稿件；没有读到卡片时不记成功', async () => {
  const data = board({ inProcess: [card], published: [{ ...card, manuscriptId: 'DEMO-2' }] });
  data.swimlanes.find((s) => s.key === 'published').count = 20;
  data.cardCount = 21;
  const result = await run(await read(data));
  assert.deepEqual(result.items.map((it) => it.status), ['Under Review', 'Published']);
  assert.equal(result.checked, true);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /published.*未查全/);
  assert.doesNotMatch(result.warnings[0], /inProcess/);
  const empty = await run(await read({ swimlanes: [{ key: 'accepted', count: 1, cards: [] }] }));
  assert.equal(empty.checked, false);
  assert.match(empty.warnings[0], /accepted/);
});

test('ACS 部分卡片缺关键字段也整次报错，诊断只含键名', async () => {
  const bad = await read(board({ inProcess: [card], decisioned: [{ ...card, privateField: 'secret text' }] }));
  assert.equal(bad.kind, 'card');
  assert.doesNotMatch(JSON.stringify(bad), /secret text|DEMO-1|Demo paper|Demo Journal/);
  assert.equal((await read(board({ published: [{ title: 'Only title' }] }))).kind, 'card');
  chrome.scripting = { executeScript: async () => [{ result: bad }] };
  try {
    await assert.rejects(acs.run({ signIn: (opts) => opts.check({ tabId: 1 }) }), { code: 'parse-error', message: /卡片缺少字段.*decisioned.*privateField/ });
  } finally {
    delete chrome.scripting;
  }
});

test('ACS 连接只申请投稿和登录两站，审稿站不作为作者来源，只在 ACS ID 登录页使用账号', async (t) => {
  const origins = ['https://publish.acs.org/*', 'https://login.acs.org/*'];
  assert.deepEqual(platformOrigins('acs'), origins);
  assert.deepEqual(connectionOrigins('acs'), origins);
  assert.deepEqual(SESSION_SITES.acs.connectHint, ['连接 ACS 投稿中心', 'Connect to ACS Publishing Center']);
  assert.deepEqual(SESSION_SITES.tandf.connectHint, ['连接投稿门户', 'Connect to the Submission Portal']);
  assert.ok(SESSION_SITES.acs.injectLogin(new URL(login).hostname));
  assert.ok(!SESSION_SITES.acs.injectLogin(new URL(dashboard).hostname));
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url)));
  assert.ok(origins.every((o) => !manifest.host_permissions.includes(o)));
  for (const host of ['publish.acs.org', 'acsparagonplus.acs.org']) {
    assert.equal(sessionSiteOf('https://' + host + '/'), 'acs');
    assert.ok(!UNSUPPORTED_SITES.some((s) => s.host.test(host)));
  }
  const reviewer = 'https://acs.manuscriptcentral.com/acs';
  assert.equal(sessionSiteOf(reviewer), null);
  assert.equal(s1SiteOf(reviewer), null);
  assert.ok(NATIVE_HOSTS.test(new URL(reviewer).hostname));
  assert.equal(await read(null, { url: reviewer }), null);
  assert.equal(cleanVault({ creds: { acs: account } }).creds.acs.username, account.username);
  assert.equal(sessionSiteOf(login), 'acs');
  assert.ok(credentialOriginOk('acs', login));
  for (const u of [dashboard, reviewer, login.replace('https:', 'http:'), login.replace('.org', '.org.evil'), login.replace('/login?', '/signup?')])
    assert.ok(!credentialOriginOk('acs', u));
  t.mock.method(chrome.permissions, 'contains', async (req) => { assert.deepEqual(req.origins, origins); return false; });
  await assert.rejects(acs.run({}), { code: 'need-credential' });
});

test('ACS 只在用户接口确认成功后记住账号，缺会话号及过期令牌不发送请求', async () => {
  const calls = [];
  assert.deepEqual(await read(null, { verify: true, calls }), { kind: 'signed-in' });
  assert.equal(calls.length, 1);
  assert.deepEqual(await read(null, { verify: true, me: {} }), { kind: 'fields', step: 'users/me' });
  assert.deepEqual(await read(null, { cookies: 'platform_token=token', calls }), { kind: 'fields', step: 'sessionid' });
  assert.equal((await read(null, { cookies: cookie + '; token_expires_at=1', calls })).kind, 'login');
  assert.equal(calls.length, 1);
});

test('ACS 看板每秒只检查一次，截止前补齐的会话仍能确认', async () => {
  const document = { cookie: '' };
  let now = 0;
  const result = await runInNewContext('(' + readAcsDashboard + ')(true)', {
    document, location: new URL(dashboard), URLSearchParams, AbortSignal,
    Date: { now: () => now }, fetch: async () => Response.json({ value: 'demo-user' }),
    setTimeout(fn, ms) {
      now += Math.max(1000, ms);
      if (now >= 14900) document.cookie = cookie;
      fn();
    },
  });
  assert.equal(result.kind, 'signed-in');
  assert.equal(now, 15000);
});

test('ACS 区分登录页、会话失效、超时和接口失败，同一标签页只发起一次续登', async (t) => {
  const ctx = { alive: () => true, log() {}, signIn: async (opts) => {
    assert.equal(opts.credId, 'acs');
    assert.ok(opts.atLogin({ url: login }));
    assert.ok(!opts.ready({}, { url: login }));
    return null;
  } };
  await assert.rejects(acs.run(ctx), { code: 'need-human', message: /未登录/ });
  let result;
  const updates = [];
  chrome.scripting = { executeScript: async () => [{ result }] };
  chrome.tabs = { update: async (id, opts) => updates.push(opts.url) };
  t.after(() => { delete chrome.scripting; delete chrome.tabs; });
  ctx.signIn = (opts) => opts.check({ tabId: 1 });
  for (const [data, expected] of [
    [new Response('<input type="password">'), /登录已过期.*AuthorDashboard/],
    [new Response('<div class="cf-turnstile"></div>', { status: 403 }), /完成验证.*AuthorDashboard/],
    [new Response('error', { status: 503 }), /未能读取.*AuthorDashboard HTTP 503/],
    [new DOMException('timeout', 'TimeoutError'), /请求超时.*AuthorDashboard/],
    [new Response('invalid'), /未能读取.*AuthorDashboard/],
  ]) {
    result = await read(data);
    await assert.rejects(acs.run(ctx), expected);
  }
  result = await read(null, { me: new Response('', { status: 401 }) });
  ctx.signIn = async (opts) => {
    const worker = { tabId: 1, credId: 'acs' };
    assert.equal(await opts.check(worker), null);
    return opts.check(worker);
  };
  await assert.rejects(acs.run(ctx), { code: 'need-human', message: /users\/me/ });
  assert.deepEqual(updates, ['https://publish.acs.org/app/login']);
});

const loginScript = readFileSync(new URL('../content/login.js', import.meta.url), 'utf8');
async function form(info, extra = '', afterClick = '', attempt = () => true, tick) {
  const { document, Event } = parseHTML('<html><body><form><input id="username"><input id="password" type="password">' +
    extra + '<button type="submit" name="action" id="signin" value="default">Sign in</button></form></body></html>');
  const window = {};
  window.top = window;
  const messages = [];
  const runtime = { id: 'demo', onMessage: { addListener() {} }, sendMessage: async (msg) => {
    messages.push(msg);
    if (msg.type === 'tracker:attempt') return { ok: attempt(msg) };
    return msg.type === 'tracker:hello' ? info : { ok: true };
  } };
  const show = () => {
    for (const el of document.querySelectorAll('*')) {
      el.getClientRects = () => [{}];
      el.checkVisibility = () => true;
      el.offsetWidth = el.offsetHeight = 100;
    }
  };
  show();
  document.addEventListener('click', (e) => {
    messages.push({ type: 'click', id: e.target.id });
    if (afterClick) {
      document.body.insertAdjacentHTML('beforeend', afterClick);
      show();
    }
  });
  let now = 0;
  runInNewContext(loginScript, { chrome: { runtime }, window, document, location: new URL(login), URL, Event,
    Date: { now: () => now }, setTimeout: (fn, ms) => {
      now += tick ? Math.max(ms, 1000) : ms;
      tick?.(now, document);
      fn();
    } });
  await new Promise(setImmediate);
  return { document, messages };
}

test('ACS ID 可记住手动提交', async () => {
  const manual = await form({ role: 'normal', capture: true });
  manual.document.querySelector('#username').value = account.username;
  manual.document.querySelector('#password').value = account.password;
  manual.document.querySelector('button').click();
  const capture = manual.messages.find((m) => m.type === 'tracker:capture');
  assert.equal(capture.platform, 'acs');
  assert.equal(capture.username, account.username);
  assert.equal(capture.password, account.password);
});

const worker = { role: 'worker', platform: 'acs', ...account };
const risk = '<div data-captcha-provider="auth0_v2"><input name="captcha" type="hidden"><div class="cf-turnstile"></div></div>';
const decoy = '<button type="submit" name="action" value="default" aria-hidden="true" tabindex="-1" id="decoy"></button>';

test('ACS 验证每秒只检查一次，10 秒内自动放行则提交，否则按时交接', async () => {
  for (const passed of [false, true]) {
    let elapsed;
    const { messages } = await form(worker, risk + '<div class="cf-turnstile"><iframe></iframe></div>', '', undefined, (now, doc) => {
      elapsed = now;
      if (passed && now >= 9000) doc.querySelector('[name=captcha]').value = 'passed';
    });
    assert.equal(messages.filter((m) => m.type === 'click').length, passed ? 1 : 0);
    assert.equal(messages.some((m) => m.page?.kind === 'verification'), !passed);
    if (!passed) assert.equal(elapsed, 10000);
  }
});

test('ACS ID 的 auth0_v2 隐藏字段不阻止提交，跳过第一个诱饵按钮', async () => {
  const { document, messages } = await form(worker, risk + decoy);
  assert.equal(document.querySelector('#username').value, account.username);
  assert.equal(document.querySelector('#password').value, account.password);
  assert.deepEqual(messages.filter((m) => m.type === 'click').map((m) => m.id), ['signin']);
  assert.ok(!messages.some((m) => m.page?.kind === 'verification'));
});

test('ACS ID 自动放行后验证框仍显示，提交一次且不误报人工验证', async () => {
  const { messages } = await form(worker, '<input type="hidden" name="captcha" value="passed"><div class="cf-turnstile"><iframe></iframe></div>');
  assert.deepEqual(messages.filter((m) => m.type === 'click').map((m) => m.id), ['signin']);
  assert.ok(!messages.some((m) => m.page?.kind === 'verification'));
});

test('ACS ID 提交后跳回登录页，能识别普通段落里的密码错误，不再点提交', async () => {
  const { messages } = await form(worker, risk + decoy + '<p>Incorrect user name or password</p>');
  assert.ok(!messages.some((m) => m.type === 'click'));
  assert.equal(messages.at(-1).type, 'tracker:attempt');
  assert.equal(messages.at(-1).error, 'Incorrect user name or password');
});

test('ACS ID 提交后才出现可见验证码或 Turnstile 时交给用户', async () => {
  for (const challenge of ['<input name="captcha">', '<img alt="captcha">', '<div class="cf-turnstile"><iframe></iframe></div>']) {
    const { messages } = await form(worker, risk, challenge);
    assert.equal(messages.filter((m) => m.type === 'click').length, 1);
    assert.equal(messages.at(-1).page.kind, 'verification');
  }
});

test('ACS ID 填表时已有可见的 Auth0 验证控件，填好后直接交给用户提交', async () => {
  for (const control of ['<iframe></iframe>', '<input type="checkbox">']) {
    const { document, messages } = await form(worker, `<div data-captcha-provider="auth0_v2"><div id="ulp-auth0-v2-captcha">${control}</div></div>`);
    assert.equal(document.querySelector('#password').value, account.password);
    assert.ok(!messages.some((m) => m.type === 'click'));
    assert.equal(messages.at(-1).page.kind, 'verification');
  }
});

test('ACS ID 提交后页面提示账号密码不正确，走密码被拒流程且不重复提交', async (t) => {
  let closed = false;
  mockWorkerTab(t, 13, { remove: async () => { closed = true; }, get: async () => {
    const { messages } = await form(worker, risk + decoy, '<p>Incorrect user name or password</p>', (msg) => onWorkerAttempt(13, msg));
    assert.equal(messages.filter((m) => m.type === 'click').length, 1);
    return { url: login, status: 'complete' };
  } });
  const ctx = { platform: 'acs', getCred: async () => account, log() {} };
  await assert.rejects(acs.run({ ...ctx, signIn: (opts) => signInTab(ctx, opts) }), { code: 'auth-rejected', message: /Incorrect user name or password/ });
  assert.ok(closed);
  assert.ok(!isWorkerTab(13));
});

test('ACS 人机验证把标签页留给用户，不重复提交', async (t) => {
  mockWorkerTab(t, 11, { remove: () => assert.fail('验证标签页不应关闭'), get: async () => {
    assert.ok(onWorkerAttempt(11));
    assert.ok(!onWorkerAttempt(11));
    onWorkerPage(11, { kind: 'verification' });
    return { url: login, status: 'complete' };
  } });
  const ctx = { platform: 'acs', getCred: async () => account, log() {} };
  await assert.rejects(acs.run({ ...ctx, signIn: (opts) => signInTab(ctx, opts) }), { code: 'need-human', tabId: 11, keep: true, message: /完成验证/ });
  assert.ok(!isWorkerTab(11));
});

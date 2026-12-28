import './fake.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import frontiers, { parseProjects } from '../adapters/frontiers.js';
import { connectionOrigins, platformOrigins, queryOrigins, sessionSiteOf, orcidReturnOf, orcidKeyOf, UNSUPPORTED_SITES } from '../lib/hosts.js';
import { credentialOriginOk } from '../lib/http.js';
import { cleanVault } from '../lib/backup.js';
import { resolveItems } from '../lib/normalize.js';
import { NATIVE_HOSTS } from '../lib/scan.js';

const login = 'https://www.frontiersin.org/people/login?returnUrl=demo';
const api = 'https://ebhub-api.frontiersin.org/v2/projects';
const actionUrl = 'https://review.frontiersin.org/review/demo';
const author = { assignmentType: 'authoring', id: 101, manuscriptId: 102, title: 'Synthetic paper', journal: 'Demo Journal', stage: 'submitted', actionUrl };
const response = (data) => ({ status: 200, text: JSON.stringify(data) });
const noLog = () => {};

test('Frontiers 作者阶段逐一归类，建议拒稿未出决定，未知阶段保留原文并走通用判定', () => {
  const groups = {
    submitted: ['submitted', 'initialValidation'], editor: ['editorialAssignment'],
    reviewing: ['inIndependentReview', 'inDiscussion', 'additionalReview'],
    revision: ['inInteractiveReview'],
    deciding: ['reviewFinalized', 'rejectionRecommended', 'finalValidation'],
    accepted: ['accepted', 'inCopyEditing', 'copyEdited', 'copyApproved', 'inProduction', 'authorsProof',
      'authorsProofApproved', 'publishersProof', 'publishersProofApproved', 'published', 'deposited'],
    rejected: ['rejected'], expired: ['deleted'], unknown: ['inPreparation', 'newStage'],
  };
  for (const [expected, stages] of Object.entries(groups)) for (const stage of stages) {
    const { items: [item] } = parseProjects({ items: [{ ...author, stage, status: null }] }, noLog);
    assert.equal(item.status, stage);
    assert.equal(resolveItems({ [item.key]: item })[0].stage, expected, stage);
  }
});

test('Frontiers 截止日期提示不覆盖稿件阶段，缺少阶段时不猜', () => {
  for (const [status, stage, expected] of [
    ['delayed', 'inIndependentReview', 'reviewing'], ['delayed', 'editorialAssignment', 'editor'],
    ['dueSoon', 'reviewFinalized', 'deciding'], ['onTime', 'initialValidation', 'submitted'],
    ['delayed', null, 'unknown'], ['Delayed', 'accepted', 'unknown'],
  ]) {
    const { items: [item] } = parseProjects({ items: [{ ...author, status, stage }] });
    assert.equal(resolveItems({ item })[0].stage, expected, status);
    assert.equal(item.status, expected === 'unknown' ? status : stage);
  }
});

test('Frontiers 优先状态文字和稿号，分开记录投稿、拒稿和出版日期', () => {
  const suggestionDate = '2025-01-01T00:00:00Z', publicationDate = '2025-08-10T00:00:00Z', rejectionDate = '2025-02-01T00:00:00Z';
  const { items: [a, b, c] } = parseProjects({ items: [
    { ...author, stage: 'accepted', status: ' You have an editor assessing your submission ', suggestionDate },
    { ...author, manuscriptId: null, stage: 'rejected', rejectionDate, actionUrl: 'https://frontiersin.org.example/demo' },
    { ...author, manuscriptId: 'TEST-09', status: 'English correction done', publicationDate },
  ] }, noLog);
  assert.deepEqual(a, { key: 'frontiers:102', platform: 'frontiers', manuscriptId: '102', url: actionUrl,
    title: 'Synthetic paper', venue: 'Demo Journal', status: 'You have an editor assessing your submission',
    submittedAt: Date.parse(suggestionDate), decidedAt: null, publishedAt: null });
  assert.equal(resolveItems({ a })[0].stage, 'editor');
  assert.equal(b.manuscriptId, '101');
  assert.equal(b.url, frontiers.openUrl);
  assert.equal(b.decidedAt, Date.parse(rejectionDate));
  assert.equal(c.publishedAt, Date.parse(publicationDate));
  assert.equal(c.decidedAt, null);
  assert.equal(resolveItems({ c })[0].stage, 'accepted');
});

test('Frontiers 过滤草稿和所有非作者身份，诊断只有计数，缺失必需字段不报零篇', () => {
  const rows = ['reviewing', 'editing', 'hosting', 'contributing', 'draftSubmission', 'newRole']
    .map((assignmentType, i) => ({ ...author, assignmentType, manuscriptId: i, title: 'Excluded' }));
  const logs = [];
  const result = parseProjects({ total: 7, items: [...rows, author] }, (msg) => logs.push(msg));
  assert.deepEqual(result.items.map((it) => it.key), ['frontiers:102']);
  assert.deepEqual(logs, ['Frontiers total=7 authoring=1 drafts=1 reviewing=1 editing=1 hosting=1 contributing=1 other=1 skipped=6']);
  assert.deepEqual(parseProjects({ items: rows }, noLog), { items: [] });
  const invalid = { ...author, id: null, manuscriptId: null };
  assert.throws(() => parseProjects({ items: [invalid] }, noLog), { code: 'parse-error' });
  assert.ok(parseProjects({ items: [invalid, author] }, noLog).warnings.length);
});

test('Frontiers 区分空列表、结构错误和验证页，不反复登录', async () => {
  const run = (r) => frontiers.run({ log: noLog, request: async () => r, signIn: assert.fail });
  assert.deepEqual(await run(response({ items: [] })), { items: [] });
  for (const r of [response(null), response([]), response({}), response({ items: {} }), { status: 200, text: '<html>unexpected</html>' }])
    await assert.rejects(run(r), { code: 'parse-error' });
  await assert.rejects(run({ status: 403, text: '<form id="challenge-form">' }), { code: 'need-human' });
  await assert.rejects(frontiers.run({ request: async () => { throw { code: 'blocked' }; } }), { code: 'need-human' });
});

test('Frontiers 401、403 和登录页都先借窗口会话，回到看板后再请求一次', async () => {
  for (const first of [{ status: 401 }, { status: 403 }, { status: 200, url: login }, { status: 200, text: '<input name=emailAddress>' }]) {
    let calls = 0;
    const result = await frontiers.run({
      log: noLog, getState: async () => ({}), getCred: async () => null,
      request: async (url) => {
        assert.equal(url, api);
        return calls++ ? response({ items: [author] }) : first;
      },
      signIn: async (opts) => {
        assert.equal(opts.maxAttempts, 1);
        assert.equal(opts.atLogin({ status: 'complete', url: login }), true);
        assert.equal(opts.ready({}, { url: login }), false);
        assert.equal(opts.ready({}, { url: frontiers.openUrl }), true);
        return opts.check({});
      },
    });
    assert.equal(result.items.length, 1);
    assert.equal(calls, 2);
  }
});

test('Frontiers 连接申请三个可选主机，登录账号只在本站登录页使用', async (t) => {
  const origins = ['https://myfrontiers.frontiersin.org/*', 'https://ebhub-api.frontiersin.org/*', 'https://www.frontiersin.org/*'];
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url)));
  assert.ok(manifest.optional_host_permissions.includes('https://*/*'));
  assert.ok(!manifest.host_permissions.some((o) => o.includes('frontiersin.org')));
  for (const fn of [platformOrigins, connectionOrigins, queryOrigins]) assert.deepEqual(fn('frontiers'), origins);
  for (const url of [login, frontiers.openUrl, actionUrl, 'https://www.frontiersin.org/submission/submit']) {
    const host = new URL(url).hostname;
    assert.equal(sessionSiteOf(url), 'frontiers');
    assert.ok(NATIVE_HOSTS.test(host));
    assert.ok(!UNSUPPORTED_SITES.some((s) => s.host.test(host)));
  }
  assert.ok(credentialOriginOk('frontiers', login));
  for (const url of [frontiers.openUrl, actionUrl, login.replace('https:', 'http:'), login.replace('.org', '.org.example'), login.replace('login', 'login/reset')])
    assert.ok(!credentialOriginOk('frontiers', url));
  const account = { username: 'demo@example.invalid', password: 'offline' };
  assert.ok(cleanVault({ creds: { frontiers: account } }).creds.frontiers);
  t.mock.method(chrome.permissions, 'contains', async (r) => { assert.deepEqual(r.origins, origins); return false; });
  await assert.rejects(frontiers.run({ request: assert.fail, signIn: assert.fail }), { code: 'need-credential' });
});

test('Frontiers 邮箱和 ORCID 续登都可落在官网首页或其他页面，登录页和中转站不确认', async () => {
  const home = 'https://www.frontiersin.org/';
  for (const id of ['frontiers', 'orcid']) {
    await frontiers.run({
      request: async () => ({ status: 401 }), getState: async () => ({ usedBy: { frontiers: 1 } }),
      getCred: async (key) => key === id ? { savedAt: 1 } : null,
      signIn: async (opts) => {
        assert.equal(opts.credId, id);
        for (const url of [home, home + '?from=login', home + 'journals/demo', home + 'submission/submit', frontiers.openUrl])
          assert.equal(opts.ready({}, { url }), true, url);
        for (const url of [login, home + 'people/login', home + 'people/login/#test', 'https://identityprovider.frontiersin.org/',
          'http://www.frontiersin.org/', 'https://www.frontiersin.org.example/'])
          assert.equal(opts.ready({}, { url }), false, url);
        return { items: [] };
      },
    });
  }
});

test('Frontiers ORCID 核对回跳主机和客户端，自动选入口，授权留给本人，验证页不填表', async () => {
  const url = 'https://orcid.org/signin?client_id=APP-4DPEW6SVSNQHKC8G&redirect_uri=https://identityprovider.frontiersin.org/demo';
  assert.equal(orcidKeyOf('frontiers', login), 'frontiers');
  assert.equal(orcidReturnOf(url), 'frontiers');
  assert.equal(orcidReturnOf(url.replace('APP-', 'OTHER-')), null);
  assert.equal(orcidReturnOf(url.replace('frontiersin.org', 'frontiersin.org.example')), null);
  const source = readFileSync(new URL('../content/login.js', import.meta.url), 'utf8');
  async function page(href, html) {
    const { document, Event } = parseHTML('<html><body>' + html + '</body></html>');
    const window = {};
    window.top = window;
    const actions = [];
    for (const el of document.querySelectorAll('*')) el.getClientRects = () => [{}];
    document.addEventListener('click', (e) => actions.push(e.target.id));
    const runtime = { id: 'demo', onMessage: { addListener() {} }, sendMessage: async (m) => {
      if (m.type === 'tracker:hello') return { role: 'worker', platform: 'frontiers', via: 'orcid' };
      if (m.page) actions.push(m.page.kind);
    } };
    runInNewContext(source, { document, window, Event, URL, location: new URL(href), chrome: { runtime },
      sessionStorage: { getItem: (k) => k === 'tracker-orcid-filled' ? '1' : null, setItem() {} }, setTimeout() {} });
    await new Promise(setImmediate);
    return actions;
  }
  const entry = '<button>Log in with email</button><button id="entry">Continue with ORCID</button>';
  assert.deepEqual(await page(login, entry), ['other', 'entry']);
  assert.deepEqual(await page(login, '<div id="challenge-form"></div>' + entry), ['verification']);
  assert.deepEqual(await page(url, '<button id="authorize-button">Allow</button>'), ['consent']);
});

test('Frontiers 只接受登录请求返回的 412 Code 6，页面只发拒绝信号', async () => {
  const endpoint = '/api/onboarding-ui/v1/session/login';
  const events = [];
  const document = new EventTarget();
  document.addEventListener('tracker:frontiers-rejected', (e) => events.push(e.detail));
  class XMLHttpRequest extends EventTarget { open() {} }
  let status = 412, Code = 6;
  const window = { fetch: async () => Response.json({ Code }, { status }) };
  runInNewContext(readFileSync(new URL('../content/frontiers.js', import.meta.url), 'utf8'),
    { location: new URL(login), window, XMLHttpRequest, URL, document, Event });
  for (const path of [endpoint + '/other', 'https://example.invalid' + endpoint, endpoint]) {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', path);
    Object.assign(xhr, { status, responseText: JSON.stringify({ Code }) });
    xhr.dispatchEvent(new Event('loadend'));
  }
  assert.deepEqual(events, [undefined]);
  Code = 5;
  await window.fetch(endpoint, { method: 'POST' });
  Code = 6;
  status = 400;
  await window.fetch(endpoint, { method: 'POST' });
  status = 412;
  await window.fetch(endpoint, { method: 'GET' });
  await new Promise(setImmediate);
  assert.equal(events.length, 1);
});

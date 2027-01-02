import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import { byId } from '../lib/platforms.js';
import { connectionOrigins, platformOrigins, queryOrigins, sessionSiteOf } from '../lib/hosts.js';
import { credentialOriginOk } from '../lib/http.js';
import { stageOf } from '../lib/normalize.js';
import { buildReport, pageSummary } from '../lib/report.js';
import { NATIVE_HOSTS } from '../lib/scan.js';
import { SIGN_IN_FAILED } from '../lib/worker.js';

const id = 'researchsquare', rs = byId[id], base = 'https://www.researchsquare.com';
const auth = base + '/api/auth/user', list = base + '/api/article/list?offset=';
const user = { user: { identity: 'sample', roles: ['author'] } };
const denied = { status: 403, text: '{"error":"forbidden","message":"Unauthorized."}' };
const row = (n, patch) => ({ identity: 'rs-' + n, manuscriptTitle: 'Sample title', status: 'Posted',
  journal: { title: 'Sample Journal' }, recentEditorialEvents: [], ...patch });
const page = (data = [], offset = 0, total = offset + data.length) => ({ data, total, limit: 10, offset, rows: data.length });
const full = Array.from({ length: 10 }, (_, i) => row(i + 1));
globalThis.chrome = { permissions: { contains: async () => true } };

function context(...responses) {
  const calls = [], state = {};
  return {
    calls, state, getState: async () => state, setState: async patch => Object.assign(state, patch),
    getCred: async () => null, signIn: assert.fail,
    request: async (url, options) => {
      calls.push(url);
      assert.deepEqual(options, { redirect: 'error' });
      assert.ok(responses.length, '多发了请求 ' + url);
      const data = responses.shift();
      return data.text !== undefined ? data : { status: 200, text: JSON.stringify(data) };
    },
  };
}

test('Research Square 只申请 www 可选权限，账号限于本站登录页', () => {
  for (const origins of [connectionOrigins, platformOrigins, queryOrigins]) assert.deepEqual(origins(id), [base + '/*']);
  assert.equal(rs.openUrl, base + '/home');
  assert.ok(NATIVE_HOSTS.test('www.researchsquare.com'));
  assert.equal(sessionSiteOf(base + '/home'), id);
  assert.equal(sessionSiteOf('https://researchsquare.com/home'), null);
  assert.ok(credentialOriginOk(id, base + '/login?next=/home'));
  for (const url of [base + '/login/reset', rs.openUrl, auth, 'https://researchsquare.com/login', 'https://idp.springernature.com/login'])
    assert.ok(!credentialOriginOk(id, url));
});

test('Research Square 登录后空表与仅有私有草稿均为 0 篇，不能按 total 追页', async () => {
  for (const total of [0, 1]) {
    const ctx = context(user, page([], 0, total));
    assert.deepEqual(await rs.run(ctx), { items: [] });
    assert.deepEqual(ctx.calls, [auth, list + 0]);
  }
});

test('Research Square 未登录与非 JSON、异常 403、用户或分页结构损坏分开处理', async () => {
  for (const responses of [[denied], [{ status: 401, text: '' }], [{ user: null }], [user, denied]])
    await assert.rejects(rs.run(context(...responses)), { code: 'need-human' });
  for (const bad of [{ status: 200, text: '<html>' }, { status: 403, text: 'Forbidden' }, { status: 403, text: '{}' }, {}]) {
    await assert.rejects(rs.run(context(bad)), { code: 'parse-error' });
    await assert.rejects(rs.run(context(user, bad)), { code: 'parse-error' });
  }
  for (const bad of [{ rows: 1 }, { data: null }, { offset: 10 }, { limit: 0 }, { total: -1 }, { error: 'bad' }])
    await assert.rejects(rs.run(context(user, { ...page(), ...bad })), { code: 'parse-error' });
});

test('Research Square 续登最多一次，回到 /home 后重查本人接口和列表', async () => {
  for (const valid of [true, false]) {
    const ctx = context(user, denied, valid ? user : denied, page());
    ctx.getCred = async () => ({ id, username: 'demo@example.invalid' });
    ctx.signIn = async opts => {
      assert.equal(opts.url, base + '/login');
      assert.equal(opts.maxAttempts, 1);
      assert.equal(opts.credId, id);
      assert.equal(opts.ready({}, { url: base + '/dashboard' }), false);
      assert.equal(opts.ready({}, { url: base + '/home' }), true);
      const result = await opts.check({});
      return result === SIGN_IN_FAILED ? null : result;
    };
    if (valid) assert.deepEqual(await rs.run(ctx), { items: [] });
    else await assert.rejects(rs.run(ctx), { code: 'need-human' });
    assert.deepEqual(ctx.calls, [auth, list + 0, auth, ...(valid ? [list + 0] : [])]);
  }
});

test('Research Square 按 rows 翻页，跳过草稿，保留已发布文章的修订草稿之外的正式版本', async () => {
  const ctx = context(user, page(full, 0, 14), page([
    row(11, { status: 'New Draft' }),
    row(13, { status: null, draftVersion: { status: 'draft' }, nonDraftVersions: [] }),
    row(12, { published: true, allowDirectSubmit: true, draftVersion: { status: 'draft' },
      postedDate: '2026-12-05', updatedAt: '2026-12-06T10:00:00Z' }),
  ], 10, 14));
  const { items } = await rs.run(ctx);
  assert.deepEqual(ctx.calls, [auth, list + 0, list + 10]);
  assert.equal(items.length, 11);
  assert.deepEqual(items.at(-1), {
    platform: id, key: id + ':rs-12', manuscriptId: 'rs-12', title: 'Sample title', venue: 'Sample Journal',
    status: 'Posted', submittedAt: new Date(2026, 11, 5).getTime(), updatedAt: Date.parse('2026-12-06T10:00:00Z'),
    url: base + '/article/rs-12/private/article-overview',
  });
  const last = context(user, page(full, 0, 11), page([], 10, 11));
  assert.equal((await rs.run(last)).items.length, 10);
  assert.deepEqual(last.calls, [auth, list + 0, list + 10]);
  for (const tail of [page(full, 10, 21), page([], 0, 14), { status: 200, text: 'oops' }])
    await assert.rejects(rs.run(context(user, page(full, 0, 21), tail)), { code: 'parse-error' });
});

test('Research Square 翻页总数变动或行数超过总数时不能报成功', async () => {
  for (const pages of [
    [page([row(1)], 0, 0)],
    [page(full, 0, 21), page([], 10, 10)],
    [page(full, 0, 11), page([row(11)], 10, 12)],
    [page(full, 0, 11), page([row(11), row(12)], 10, 11)],
  ]) await assert.rejects(rs.run(context(user, ...pages)), { code: 'parse-error' });
});

test('Research Square 没有转投去向时不显示残缺的介词', async () => {
  const rows = ['', 'Sample Journal'].map((content, i) => row(i, { recentEditorialEvents: [{ type: 'transferred', content }] }));
  const { items } = await rs.run(context(user, page(rows)));
  assert.deepEqual(items.map(it => it.status), ['Posted · Transferred', 'Posted · Transferred to Sample Journal']);
});

test('Research Square 按卡片链接和最新进展显示，预印本公开不等于期刊录用', async () => {
  const cases = [
    [{ published: true }, 'Posted', 'unknown', 'latest'],
    [{ status: 'QA/QC check', allowDirectSubmit: true }, 'QA/QC check', 'submitted', 'private/article-overview'],
    [{ status: 'Published' }, 'Published', 'unknown'],
    [{ recentEditorialEvents: [{ type: 'submitted', content: 'Sample Journal' }] }, 'Posted · Submitted to Sample Journal', 'submitted'],
    [{ recentEditorialEvents: [{ type: 'reviewerAgreed', index: 'hide' }] }, 'Posted · Reviewers agreed', 'reviewing'],
    [{ status: 'Out for review', recentEditorialEvents: [{ type: 'editorInvitedReview', index: 2 }, { type: 'submitted' }] },
      'Out for review · Review #2 received', 'reviewing'],
    [{ recentEditorialEvents: [{ type: 'editorAssigned' }] }, 'Posted · Editor assigned', 'editor'],
    [{ recentEditorialEvents: [{ type: 'decision', content: 'Major revision' }] }, 'Posted · Editorial decision: Major revision', 'revision'],
    [{ recentEditorialEvents: [{ type: 'reviewersInvited', content: '3' }] }, 'Posted · 3 reviewer(s) invited', 'reviewing'],
    [{ status: 'Unmapped review value', recentEditorialEvents: [{ type: 'futureEvent' }] }, 'Unmapped review value · futureEvent', 'unknown'],
  ];
  const ctx = context(user, page(cases.map(([patch], i) => row(i + 1, patch))));
  const { items } = await rs.run(ctx);
  assert.equal(items.length, cases.length);
  cases.forEach(([, status, stage, path = 'private/timeline'], i) => {
    assert.equal(items[i].status, status);
    assert.equal(stageOf(status, '', id), stage);
    assert.equal(items[i].url, base + '/article/rs-' + (i + 1) + '/' + path);
  });
  assert.deepEqual(ctx.calls, [auth, list + 0]);
});

test('Research Square 只为缺状态的行补详情，详情身份不符、拒绝访问或缺标题不报空', async () => {
  const missing = page([row(1), row(2, { status: null })]);
  const ctx = context(user, missing, row(2, { status: 'Out for review' }));
  assert.equal((await rs.run(ctx)).items[1].status, 'Out for review');
  assert.deepEqual(ctx.calls, [auth, list + 0, base + '/api/article/rs-2']);
  for (const bad of [row(3), denied, row(2, { status: null })])
    await assert.rejects(rs.run(context(user, missing, bad)), { code: 'parse-error' });
  for (const bad of [row(1, { identity: '../draft' }), row(2, { manuscriptTitle: null }), null])
    await assert.rejects(rs.run(context(user, page([bad]))), { code: 'parse-error' });
});

test('Research Square 成功和失败均可反馈列表字段与状态，排除标题、人名、编号、自由文字及页面内容', async () => {
  for (const fail of [false, true]) {
    const article = row(12345678, { published: true, manuscriptTitle: 'Private title', authors: ['Jane Doe'],
      recentEditorialEvents: [{ type: 'editorAssigned', content: 'Jane Doe' }], email: 'user@example.invalid' });
    const ctx = context(user, page([article, row(2, { status: 'Jane Doe', identity: fail ? '' : 'rs-2' })]));
    const items = {};
    if (fail) await assert.rejects(rs.run(ctx), { code: 'parse-error' });
    else for (const item of (await rs.run(ctx)).items) items[item.key] = { ...item, history: [{ status: item.status, from: 'Editorial decision: Jane Doe' }] };
    chrome.runtime = { getManifest: () => ({ version: 'test' }) };
    chrome.storage = { local: { get: async keys => keys.includes('state:' + id) ? { ['state:' + id]: ctx.state } : {} } };
    const state = { settings: {}, items, adapters: [rs], platforms: { [id]: { status: fail ? 'parse-error' : 'ok' } } };
    const doc = parseHTML('<html><body><h3>Private title</h3><b>Jane Doe</b></body></html>').document;
    const report = await buildReport(state, [pageSummary(doc, base + '/home')]);
    const diag = report.platforms[id].articleList;
    assert.ok(diag.fields.includes('manuscriptTitle') && diag.fields.includes('authors'));
    assert.ok(diag.status.includes('Posted') && diag.eventTypes.includes('editorAssigned'));
    assert.deepEqual(diag.published, [true]);
    assert.deepEqual(diag.eventFields, ['type', 'content']);
    if (!fail) assert.equal(report.manuscripts[0].status, 'Posted · Editor assigned');
    assert.doesNotMatch(JSON.stringify([ctx.state, report]), /Private title|Jane|Doe|12345678|user@/);
    assert.deepEqual((await buildReport(state, [], { include: false })).platforms, {});
  }
});

test('Research Square 后台仅提交本站登录表单一次，遇到验证码、跨站表单、注册或统一登录按钮不填', async () => {
  const source = readFileSync(new URL('../content/login.js', import.meta.url), 'utf8');
  const form = '<form><input type=email><input type=password><button type=submit>Log in</button></form>';
  for (const html of [form, form + '<input name=captcha>', form.replace('<form>', '<form action="https://example.invalid/">'),
    form.replace('type=submit', 'type=submit formmethod=get'), form.replace('Log in', 'Log in with Springer Nature'), form.replace('type=password', 'type=password autocomplete=new-password')]) {
    const { document, Event, HTMLInputElement } = parseHTML('<html><body>' + html + '</body></html>');
    const location = new URL(base + '/login'), window = {};
    window.top = window;
    const login = document.querySelector('form');
    login.action = new URL(login.getAttribute('action') || location.href, location).href;
    for (const el of document.querySelectorAll('input,button')) {
      el.form = login;
      el.getClientRects = () => [{}];
    }
    let clicks = 0;
    document.querySelector('button').addEventListener('click', () => clicks++);
    const sendMessage = async msg => msg.type === 'tracker:hello' ?
      { role: 'worker', username: 'test@example.invalid', password: 'offline' } : { ok: true };
    runInNewContext(source, { window, document, location, URL, Event, HTMLInputElement,
      chrome: { runtime: { id: 'test', onMessage: { addListener() {} }, sendMessage } },
      setTimeout(fn, ms) { if (ms === 400) queueMicrotask(fn); }, addEventListener() {} });
    await new Promise(setImmediate);
    assert.equal(clicks, html === form ? 1 : 0);
    assert.equal(document.querySelector('input[type=password]').value, html === form ? 'offline' : '');
    if (html === form) assert.equal(login.dispatchEvent(new Event('submit', { cancelable: true })), false);
  }
});

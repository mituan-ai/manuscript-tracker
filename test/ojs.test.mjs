import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { response } from './fake.mjs';
import web, { toItems } from '../adapters/web.js';
import { EXTRACTORS } from '../lib/extract.js';
import { resolveItems, stageOf, parseDate } from '../lib/normalize.js';
import { cleanVault } from '../lib/backup.js';
import { request } from '../lib/http.js';

const site = 'journals.example/index.php/alpha';
const base = 'https://' + site;
const url = base + '/dashboard/mySubmissions?currentViewId=active';
const legacy = base + '/submissions';
const html = (classes, body) => '<html><body class="' + classes + '">' + body + '</body></html>';
const extract = (name, source, url) => EXTRACTORS[name](parseHTML(source).document, url);
const user = '<script>pkp.currentUser = {"csrfToken":"dummy","id":17,"roles":[65536,4096]};</script>';
const oldPage = html('pkp_page_submissions pkp_op_index', user);

test('OJS 点图标读取 Vue 表格，去除排序说明和作者，跳过未提交的行', () => {
  const row = (id, stage, activity) => '<tr><td>' + id + '</td><th id="submission-title-' + id +
    '"><span class="text-base-bold">A.</span> — <span class="text-base-normal"><b>Test</b> paper</span></th><td>' +
    stage + '</td><td>' + activity + '</td><td>View</td></tr>';
  const table = '<table><tr><th><button>ID<span class="-screenReader">Sort</span></button></th><th>Submissions</th><th>Stage</th><th>Editorial Activity</th><th>Actions</th></tr>' +
    row(41, 'Review (Round 2)', 'Review update 0/2') + row(42, 'Incomplete', '') +
    row(43, 'Review (Round 1)', 'Revision requested<button>Submit revisions</button>') + '</table>';
  const page = html('pkp_page_dashboard pkp_op_mySubmissions', table);
  const scan = extract('webPage', page, url);
  assert.deepEqual(scan.rows.map(({ id, title, status }) => [id, title, status]),
    [['41', 'Test paper', 'Review (Round 2)'], ['43', 'Test paper', 'Revisions requested']]);
  assert.equal(scan.ojs, site);
  assert.equal(extract('webPage', page, url.replace('active', 'incomplete-submissions')).rows.length, 0);
});

test('OJS 可以添加未渲染的作者看板和旧看板，但不添加编辑、审稿看板和普通同名页面', () => {
  const empty = html('pkp_page_dashboard pkp_op_mySubmissions', '');
  assert.equal(extract('webPage', empty, url).ojs, site);
  assert.equal(extract('webPage', oldPage, legacy).ojs, site);
  assert.equal(extract('webPage', empty, url.replace('alpha', 'beta')).ojs, site.replace('alpha', 'beta'));
  assert.ok(!extract('webPage', html('', ''), legacy).ojs);
  for (const op of ['reviewAssignments', 'editorial']) {
    const other = html('pkp_page_dashboard pkp_op_' + op, '<table><tr><th>ID</th><th>Stage</th></tr><tr><td>44</td><td>Review</td></tr></table>');
    assert.ok(extract('webPage', other, url.replace('mySubmissions', op)).notAuthor);
  }
});

test('OJS 阶段完整说法，修回后仍算在投', () => {
  for (const [label, stage] of Object.entries({ Submission: 'submitted', Review: 'reviewing', 'Review (Round 2)': 'reviewing',
    Copyediting: 'accepted', Production: 'accepted', 'Revisions requested': 'revision', 'Revisions submitted': 'submitted',
    'Scheduled for publication': 'accepted', 'Pre-production checks': 'unknown', 'Submission incomplete': 'unknown' })) {
    for (const dashboard of [url, legacy]) {
      const [item] = toItems({ site, url: dashboard }, [{ id: '1', status: label }]);
      assert.equal(resolveItems({ [item.key]: item })[0].stage, stage, label);
    }
  }
});

test('同一状态只对 OJS 看板生效，普通网站、OpenReview 和无来源的文本保持原判', () => {
  for (const status of ['Submission', 'Production', 'Scheduled for publication']) {
    const table = '<table><tr><th>ID</th><th>Stage</th></tr><tr><td>11</td><td>' + status + '</td></tr></table>';
    assert.equal(extract('webPage', html('pkp_page_dashboard pkp_op_mySubmissions', table), url).rows[0].status, status);
    assert.deepEqual(extract('webPage', html('', table), url).rows, []);
    for (const platform of ['web', 'openreview', undefined]) assert.equal(stageOf(status, null, platform), 'unknown', status);
    for (const other of [{ site: 'journals.example', url }, { site, url: base + '/other' }]) {
      const [item] = toItems(other, [{ id: '1', status }]);
      assert.equal(resolveItems({ [item.key]: item })[0].stage, 'unknown', status);
    }
  }
});

const paper = (id, extra) => ({ id, stageId: 3, status: 1, submissionProgress: '', dateSubmitted: '2026-03-04',
  dateLastActivity: '2026-08-02 12:00:00', currentPublicationId: 8, publications: [{ id: 7, title: { en: 'Old' } },
    { id: 8, locale: 'fr', fullTitle: { en: 'Other', fr: '<i>Test</i> &amp; code' } }],
  stages: [{ currentUserAssignedRoles: [65536] }], reviewRounds: [{ stageId: 3, round: 2, statusId: 7 }], ...extra });
const mixed = [paper(1), paper(2, { stages: [{ currentUserAssignedRoles: [4096] }] }),
  paper(3, { submissionProgress: 'files' }), paper(4, { dateSubmitted: null })];
const json = (u, items, itemsMax = items.length) => response(u, 200, JSON.stringify({ itemsMax, items }), 'application/json');
const cred = { id: 'ojs:' + site, username: 'demo', password: 'offline', savedAt: 42 };
function fixture(t, dashboard, fetch, account = null) {
  let state = { pages: { [site]: { site, url: dashboard, journal: 'Demo' } } };
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (u, opts) => {
    calls.push([u, opts]);
    return fetch(u, opts);
  });
  const ctx = { getState: async () => state, updateState: async (fn) => { state = fn(state); },
    getCred: async (id) => id === cred.id ? account : null, extract, request, log() {} };
  return { calls, run: () => web.run(ctx), status: () => state.pages[site].status, count: () => state.pages[site].count };
}

test('OJS 3.5 按作者角色翻页，按当前版本、最新审稿轮和终态读取', async (t) => {
  const rest = [paper(5, { revisionsRequested: true }), paper(6, { stageId: 4, revisionsRequested: true }),
    paper(7, { status: 4 }), paper(8, { status: 3 }), paper(9, { stageId: 5 }), paper(10, { revisionsSubmitted: true })];
  const f = fixture(t, url, (u) => json(u, new URL(u).searchParams.get('offset') === '0' ? mixed : rest, 10));
  const { items } = await f.run();
  assert.deepEqual(items.map((x) => [x.manuscriptId, x.status]), [['1', 'Review (Round 2)'], ['5', 'Revisions requested'],
    ['6', 'Copyediting'], ['7', 'Declined'], ['8', 'Published'], ['9', 'Production'], ['10', 'Revisions submitted']]);
  assert.equal(items[0].title, 'Test & code');
  assert.equal(items[0].submittedAt, parseDate('2026-03-04'));
  assert.equal(items[0].updatedAt, parseDate('2026-08-02'));
  assert.deepEqual(f.calls.map(([u]) => new URL(u).searchParams.get('offset')), ['0', '4']);
  for (const [u, opts] of f.calls) {
    assert.equal(u.split('?')[0], base + '/api/v1/_submissions/assigned');
    assert.equal(new URL(u).searchParams.get('assignedWithRoles[]'), '65536');
    assert.equal(opts.credentials, 'include');
    assert.equal(opts.method, 'GET');
  }
});

test('OJS 3.4 只查询本人的分配，混合队列逐篇核对作者角色', async (t) => {
  const f = fixture(t, legacy, (u) => u === legacy ? response(u, 200, oldPage) : json(u, [...mixed,
    paper(5, { reviewRounds: [{ stageId: 3, round: 2, statusId: 11 }, { stageId: 3, round: 1, statusId: 1 }] }),
    paper(6, { reviewRounds: [{ stageId: 3, round: 1, statusId: 2 }] })]));
  assert.deepEqual((await f.run()).items.map((x) => x.status), ['Review (Round 2)', 'Revisions submitted', 'Revisions requested']);
  assert.equal(f.calls[1][0].split('?')[0], base + '/api/v1/_submissions');
  assert.equal(new URL(f.calls[1][0]).searchParams.get('assignedTo'), '17');
});

const login = base + '/login';
test('OJS 401 明确拒绝当前角色时按零篇处理，已保存账号也不续登', async (t) => {
  const f = fixture(t, url, (u) => response(u, 401, JSON.stringify({
    error: 'user.authorization.roleBasedAccessDenied', errorMessage: 'Role unavailable',
  }), 'application/json'), cred);
  const result = await f.run();
  assert.equal(f.status(), 'ok');
  assert.equal(f.count(), 0);
  assert.equal(result.checked, true);
  assert.deepEqual(result.items, []);
  assert.deepEqual(result.warnings, []);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0][1].method, 'GET');
});

test('OJS 其他 401、403 和跳到登录页仍按登录过期处理', async (t) => {
  const denied = 'user.authorization.roleBasedAccessDenied';
  const replies = [
    (u) => response(u, 401, JSON.stringify({ error: 'unauthorized', errorMessage: denied }), 'application/json'),
    (u) => response(u, 401, 'unauthorized'),
    (u) => response(u, 403, JSON.stringify({ error: denied }), 'application/json'),
    () => response(login + '?source=dashboard', 200, '<form></form>'),
  ];
  let reply;
  const f = fixture(t, url, (u) => reply(u));
  for (reply of replies) {
    assert.equal((await f.run()).checked, false);
    assert.equal(f.status(), 'expired');
  }
});

const form = (action) => html('pkp_page_login pkp_op_index', '<form id="login" method="post" action="' + action +
  '"><input name="username"><input type="password" name="password"><input name="csrfToken" value="token"></form>');
test('OJS 登录过期仅向本刊提交一次防伪表单，登录后须重新读到稿件', async (t) => {
  let active = false;
  const f = fixture(t, url, (u) => {
    if (u === login) return response(u, 200, form(login + '/signIn'));
    if (u === login + '/signIn') { active = true; return response(u, 0); }
    return active ? json(u, [paper(1)]) : response(u, 401);
  }, cred);
  assert.equal((await f.run()).items.length, 1);
  assert.equal(f.status(), 'ok');
  assert.equal(f.calls.length, 4);
  assert.equal(f.calls[2][1].redirect, 'manual');
  assert.deepEqual(Object.fromEntries(f.calls[2][1].body), { username: 'demo', password: 'offline', csrfToken: 'token' });
});

test('OJS 跨刊登录表单不发密码，无登录态显示过期，非法返回不报零篇', async (t) => {
  let bad = false;
  const f = fixture(t, url, (u) => bad ? response(u, 200, '{}') : u === login ?
    response(u, 200, form(login.replace('alpha', 'beta') + '/signIn')) : response(u, 401), cred);
  await f.run();
  assert.equal(f.status(), 'expired');
  assert.equal(f.calls.length, 2);
  assert.ok(f.calls.every(([, opts]) => opts.method === 'GET'));
  bad = true;
  await f.run();
  assert.equal(f.status(), 'error');
});

test('OJS 按刊账号可恢复，拒绝非规范路径', () => {
  const creds = Object.fromEntries([cred.id, 'ojs:host/../alpha', 'ojs:host/x?y', 'ojs:user@host/x'].map((id) => [id, cred]));
  assert.deepEqual(Object.keys(cleanVault({ creds }).creds), [cred.id]);
});

test('OJS 验证码和未授权网站不提交表单，遭拒后不反复尝试', async (t) => {
  let captcha = true;
  const f = fixture(t, url, (u) => u === login ? response(u, 200,
    form(login + '/signIn').replace('</form>', (captcha ? '<div class="g-recaptcha"></div>' : '') + '</form>')) :
    response(u, 401), cred);
  const permission = t.mock.method(chrome.permissions, 'contains', async () => false);
  await f.run();
  assert.equal(f.status(), 'no-permission');
  assert.equal(f.calls.length, 0);
  permission.mock.restore();
  await f.run();
  assert.equal(f.calls.length, 2);
  assert.equal(f.status(), 'expired');
  captcha = false;
  await f.run();
  await f.run();
  assert.equal(f.status(), 'expired');
  assert.equal(f.calls.filter(([, opts]) => opts.method === 'POST').length, 1);
});

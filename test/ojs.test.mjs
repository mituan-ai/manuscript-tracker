import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { response } from './helpers/fake.mjs';
import web, { toItems } from '../adapters/web.js';
import { EXTRACTORS } from '../lib/extract.js';
import { resolveItems, stageOf, parseDate } from '../lib/normalize.js';
import { cleanVault } from '../lib/backup.js';
import { request } from '../lib/http.js';
import { ojsSite } from '../lib/ojs.js';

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

test('OJS 3.5 看板未渲染时使用查询入口，不能把空页面当成查到零篇', () => {
  const scan = extract('webPage', html('pkp_page_dashboard pkp_op_mySubmissions', ''), url);
  assert.equal(scan.menu, true);
  assert.deepEqual(scan.rows, []);
});

test('OJS 3.3 单稿页必须匹配作者路径和角色，根目录普通投稿站不走 OJS', () => {
  const source = html('pkp_page_authorDashboard pkp_op_submission', user);
  const detail = base + '/authorDashboard/submission/17';
  assert.equal(extract('webPage', source, detail).ojs, site);
  assert.equal(extract('webPage', source, detail.replace('/17', '?submissionId=17')).ojs, site);
  for (const u of [base + '/workflow/access/17', detail + '/edit', detail.replace('/17', '/other')])
    assert.ok(!extract('webPage', source, u).ojs);
  assert.ok(!extract('webPage', source.replace('65536,', ''), detail).ojs);
  const root = 'https://demo.example/submissions';
  assert.ok(!extract('webPage', html('', ''), root).ojs);
  const [item] = toItems({ site: 'demo.example', url: root }, [{ id: '1', status: 'Production' }]);
  assert.equal(resolveItems({ [item.key]: item })[0].stage, 'unknown');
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
  const site = ojsSite(dashboard);
  let state = { pages: { [site]: { site, url: dashboard, journal: 'Demo' } } };
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (u, opts) => {
    calls.push([u, opts]);
    return fetch(u, opts);
  });
  const ctx = { getState: async () => state, updateState: async (fn) => { state = fn(state); },
    getCred: async (id) => id === 'ojs:' + site ? account : null, extract, request, log() {} };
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

const origin = 'https://journals.example';
const rootList = origin + '/submissions';
const board33 = oldPage.replace('</body>', '<script>pkp.app = {"contextPath":"alpha","apiBasePath":"/api/v1"};</script></body>');
const endpoint = '/api/v1/_submissions';
const draft = { id: 31, dateSubmitted: null, submissionProgress: 1 };

test('OJS 3.3 根目录接口 307 到 index.php 本刊，后页保留本人筛选并跳过草稿', async t => {
  const f = fixture(t, rootList, u => {
    if (u === rootList) return response(u, 200, board33);
    // fetch 已跟随 307，首个响应只暴露最终 200 的网址。后页不沿用跳转附带的参数。
    if (new URL(u).searchParams.get('offset') === '0') return json(base + endpoint + '?extra=1', [draft], 3);
    return json(u, [paper(32, { submissionProgress: 0 }), paper(33, { stages: [{ currentUserAssignedRoles: [4096] }] })], 3);
  });
  const result = await f.run();
  assert.equal(f.status(), 'ok');
  assert.deepEqual(result.items.map(it => [it.manuscriptId, it.title, it.status]), [['32', 'Test & code', 'Review (Round 2)']]);
  assert.deepEqual(f.calls.map(([u]) => u), [rootList, origin + endpoint + '?assignedTo=17&count=100&offset=0',
    base + endpoint + '?assignedTo=17&count=100&offset=1']);
});

test('OJS 3.3 根目录 307 到 index.php 后只有草稿，成功返回零篇', async t => {
  const f = fixture(t, rootList, u => u === rootList ? response(u, 200, oldPage) : json(base + endpoint, [draft]));
  const result = await f.run();
  assert.equal(result.checked, true);
  assert.deepEqual([f.status(), f.count(), result.items, result.warnings], ['ok', 0, [], []]);
});

test('OJS 3.5 同刊 index.php 改写保留 assigned 接口，跨刊和换接口仍报错', async t => {
  let target = base + endpoint + '/assigned';
  const f = fixture(t, origin + '/alpha/dashboard/mySubmissions', () => json(target, [paper(34)]));
  assert.deepEqual((await f.run()).items.map(it => it.manuscriptId), ['34']);
  for (target of [base + endpoint, base.replace('alpha', 'beta') + endpoint + '/assigned']) {
    assert.equal((await f.run()).checked, false);
    assert.equal(f.status(), 'error');
  }
});

test('OJS 3.3 根目录 index.php 跳转拒绝跨源、跨刊、换接口和后页换刊', async t => {
  let reply;
  const f = fixture(t, rootList, u => u === rootList ? response(u, 200, board33) : reply(u));
  const other = base.replace('alpha', 'beta') + endpoint;
  for (reply of [
    () => json('https://other.example/index.php/alpha' + endpoint, [paper(35)]),
    () => json(other, [paper(35)]),
    () => json(base + endpoint + '/assigned', [paper(35)]),
    () => json(base + '/api/v1/submissions', [paper(35)]),
    () => json(origin + '/other/index.php/alpha' + endpoint, [paper(35)]),
    () => response('https://other.example/index.php/alpha/login', 401, '<body class="pkp_page_login">'),
    u => u.includes('offset=0') ? json(base + endpoint, [paper(35)], 2) : json(other, [paper(36)], 2),
    u => u.includes('offset=0') ? json(base + endpoint, [paper(35)], 2) : json(base + '/index.php/alpha' + endpoint, [paper(36)], 2),
  ]) {
    const result = await f.run();
    assert.equal(f.status(), 'error');
    assert.equal(result.checked, false);
    assert.deepEqual(result.items, []);
  }
});

test('OJS 3.3 根目录没有刊代码时，后页不能改到另一条期刊路径', async t => {
  const f = fixture(t, rootList, u => {
    if (u === rootList) return response(u, 200, oldPage);
    return u.includes('offset=0') ? json(u, [paper(1)], 2) : json(base + endpoint, [paper(2)], 2);
  });
  const result = await f.run();
  assert.deepEqual([result.checked, f.status(), result.items.length], [false, 'error', 0]);
});

test('OJS 3.3 看板或接口跳到同源 index.php 登录页都按过期处理', async t => {
  let board;
  const f = fixture(t, rootList, u => u === rootList && board ? response(u, 200, board33)
    : response(base + '/login?source=dashboard', 200, '<form></form>'));
  for (board of [true, false]) {
    assert.equal((await f.run()).checked, false);
    assert.equal(f.status(), 'expired');
  }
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

test('OJS 3 翻页时总数缩水、返回行数超额或中途失去作者身份都不能报成功', async t => {
  let reply;
  const f = fixture(t, url, u => u.includes('offset=0') ? json(u, [paper(1)], 3) : reply(u));
  for (reply of [u => json(u, [paper(2)], 2), u => json(u, [paper(2), paper(3), paper(4)], 3),
    u => response(u, 401, JSON.stringify({ error: 'user.authorization.roleBasedAccessDenied' }))]) {
    const result = await f.run();
    assert.equal(result.checked, false);
    assert.deepEqual(result.items, []);
    assert.equal(f.status(), 'error');
  }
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
  const root = 'ojs:demo.example/';
  const creds = Object.fromEntries([cred.id, root, 'ojs:demo.example', 'ojs:host/../alpha', 'ojs:host/x?y', 'ojs:user@host/x'].map((id) => [id, cred]));
  assert.deepEqual(Object.keys(cleanVault({ creds }).creds), [cred.id, root]);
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

const query = 'https://journals.example/index.php?journal=alpha&page=';
const generator = '<meta name="generator" content="Open Journal Systems 2.4.3.0">';
const noPapers = '<tr><td colspan="6" class="nodata">No Submissions</td></tr>';
const listing = (rows = noPapers) => '<html><head>' + generator + '</head><body><div id="headerTitle">Example Journal</div>' +
  '<table class="listing"><tr><td class="headseparator" colspan="6">&nbsp;</td></tr>' +
  '<tr class="heading"><td>ID</td><td>MM-DD<br>Submit</td><td>Sec</td><td>Authors</td><td>Title</td><td>Status</td></tr>' +
  '<tr><td colspan="6">&nbsp;</td></tr>' + rows + '<tr><td class="endseparator" colspan="6">&nbsp;</td></tr></table></body></html>';
const entry = (id, status) => '<tr><td>' + id + '</td><td>12-31</td><td>A</td><td>B</td><td>Example</td>' +
  '<td><a>' + status + '</a><br><a>Delete</a></td></tr>';
const formal = entry('X-2018-42', 'In Review');
const incomplete = entry('D', 'Incomplete');
const paged = (rows, range, next = 2) => listing(rows + '<tr><td colspan="4">' + range +
  ' Items</td><td colspan="2"><a href="?submissionsPage=' + next + '#submissions">Next</a></td></tr>');
const signIn2 = (action) => generator + '<form id="signinForm" method="post" action="' + action +
  '"><input name="username"><input type="password" name="password"><input name="source"><input name="remember"></form>';

test('OJS 2 按刊识别两种作者列表，月日不从稿号取年，跳过草稿和操作', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: +new Date(2026, 0, 5, 8) });
  for (const u of [query + 'author', query + 'author&op=index&path%5B%5D=completed', base + '/author/index/active']) {
    const scan = extract('webPage', listing(formal + incomplete + '<tr><td>1 - 2 of 2 Items</td><td></td></tr>'), u);
    assert.equal(scan.ojs, site);
    assert.equal(scan.journal, 'Example Journal');
    assert.deepEqual(scan.rows, [{ id: 'X-2018-42', title: 'Example', status: 'In Review', submitted: '31-Dec-2025' }]);
    assert.equal(extract('webPage', listing(), u).ojs, site);
    assert.equal(extract('webPage', listing(incomplete), u.replace('alpha', 'Beta')).ojs, site.replace('alpha', 'Beta'));
  }
  assert.equal(stageOf('In Editing', null, 'ojs'), 'accepted');
  assert.equal(stageOf('In Review', null, 'ojs'), 'reviewing');
});

test('OJS 2 排除其他站点、角色、缺列和未读全的列表', () => {
  for (const u of [query + 'editor', query + 'author&journal=beta', query + 'author&op=submit', base + '/author/submission/1',
    query.replace('https:', 'http:') + 'author', query.replace('alpha', '..') + 'author'])
    assert.deepEqual(extract('webPage', listing(formal), u).rows, []);
  for (const source of [listing().replace(generator, ''), listing().replace('2.4.', '3.4.'), listing(''),
    listing().replace('Status', 'Other'), listing().replace('No Submissions', 'Error'), listing(formal + noPapers),
    listing(formal + '<tr><td>1 - 1 of 5 Items</td><td></td></tr>'), listing(entry('A', ''))])
    assert.equal(extract('ojs2Page', source), null);
});

test('OJS 2 路径式读取两栏，归档损坏或跨刊时不报零篇', async (t) => {
  let archive = response(base + '/author/index/completed', 200, listing(formal));
  const f = fixture(t, base + '/author', (u) => u.endsWith('/author') ? response(u, 200, listing(incomplete)) : archive);
  const { items } = await f.run();
  assert.equal(items.length, 1);
  assert.equal(items[0].url, base + '/author/index/completed');
  for (archive of [response(items[0].url, 200, 'Error'), response(items[0].url.replace('alpha', 'beta'), 200, listing())]) {
    assert.equal((await f.run()).checked, false);
    assert.equal(f.status(), 'error');
  }
});

test('OJS 2 首次连接能从多页作者列表的任一页认刊，只显示本页的正式稿', () => {
  for (const author of [base + '/author', query + 'author']) {
    const second = author + (author.includes('?') ? '&' : '?') + 'submissionsPage=2';
    const first = extract('webPage', paged(incomplete + formal, '1 - 2 of 3'), author);
    assert.equal(first.ojs, site);
    assert.deepEqual(first.rows.map((r) => r.id), ['X-2018-42']);
    const last = extract('webPage', paged(entry('B', 'In Editing'), '3 - 3 of 3', 1), second);
    assert.equal(last.ojs, site);
    assert.deepEqual(last.rows.map((r) => r.id), ['B']);
    assert.ok(!extract('webPage', paged(formal, '1 - 2 of 3'), author).ojs);
    assert.ok(!extract('webPage', paged(noPapers, '1 - 0 of 3'), author).ojs);
    assert.equal(extract('webPage', listing(noPapers + '<tr><td>0 - 0 of 0 Items</td></tr>'), author).ojs, site);
  }
});

test('OJS 2 两种路由的在投和归档独立翻页，草稿计入页脚总数，稿件链接指向所在页', async (t) => {
  for (const [author, archive, separator] of [[base + '/author', base + '/author/index/completed', '?'],
    [query + 'author', query + 'author&op=index&path%5B%5D=completed', '&']]) {
    const second = author + separator + 'submissionsPage=2';
    const pages = new Map([
      [author, paged(incomplete, '1 - 1 of 3')], [second, paged(formal, '2 - 2 of 3', 3)],
      [author + separator + 'submissionsPage=3', paged(entry('B', 'In Review'), '3 - 3 of 3', 2)],
      [archive, paged(entry('C', 'Published'), '1 - 1 of 2')],
      [archive + separator + 'submissionsPage=2', paged(entry('D2', 'Declined'), '2 - 2 of 2', 1)],
    ]);
    const f = fixture(t, second, (u) => response(u, 200, pages.get(u)));
    const { items } = await f.run();
    assert.equal(f.status(), 'ok');
    assert.deepEqual(f.calls.map(([u]) => u), [...pages.keys()]);
    assert.deepEqual(items.map((it) => it.manuscriptId), ['X-2018-42', 'B', 'C', 'D2']);
    assert.deepEqual(items.map((it) => it.url), [...pages.keys()].slice(1));
    assert.equal(items[0].title, 'Example');
    assert.equal(items[0].status, 'In Review');
  }
});

test('OJS 2 后页重复、断档、总数改变或行数不符都不保存前页，过期仍报过期', async (t) => {
  const author = base + '/author';
  const first = paged(formal, '1 - 1 of 2');
  const other = entry('B', 'In Review');
  let second;
  const f = fixture(t, author, (u) => u === author ? response(u, 200, first) : second
    ? response(u, 200, second) : response(u, 401));
  for (second of [first, paged(formal, '2 - 2 of 2'), paged(other, '3 - 3 of 3'), paged(other, '2 - 2 of 3'),
    paged(other + incomplete, '2 - 2 of 2'), listing(other), listing()]) {
    const result = await f.run();
    assert.equal(result.checked, false);
    assert.deepEqual(result.items, []);
    assert.equal(f.status(), 'error');
  }
  second = null;
  await f.run();
  assert.equal(f.status(), 'expired');
});

test('OJS 2 查询式归档过期，向本刊续登后重读两栏', async (t) => {
  let active = false;
  const author = query + 'author', archive = author + '&op=index&path%5B%5D=completed';
  const login = query + 'login', post = login + '&op=signIn';
  const f = fixture(t, author, (u) => {
    if (u === login) return response(u, 200, signIn2(post));
    if (u === post) { active = true; return response(u, 0); }
    if (u === archive && !active) return response(login + '&source=old', 200, signIn2(post));
    return response(u, 200, u === archive ? listing() : listing(active ? formal : entry('old', 'In Review')));
  }, cred);
  assert.deepEqual((await f.run()).items.map((it) => it.manuscriptId), ['X-2018-42']);
  assert.deepEqual(f.calls.map(([u]) => u), [author, archive, login, post, author, archive]);
  assert.equal(f.calls[3][1].redirect, 'manual');
  assert.deepEqual(Object.fromEntries(f.calls[3][1].body), { username: 'demo', password: 'offline',
    source: '/index.php?journal=alpha&page=author', remember: '1' });
});

test('OJS 2 跨刊、验证码不发密码，续登未恢复时不报零且不反复提交', async (t) => {
  const login = base + '/login', form = signIn2(login + '/signIn');
  let source;
  const f = fixture(t, base + '/author', (u) => u === login ? response(u, 200, source) : response(u, 401), cred);
  for (source of [form.replace('alpha', 'beta'), form.replace('</form>', '<input name="captcha"></form>'), form.replace(generator, '')]) {
    await f.run();
    assert.equal(f.status(), 'expired');
    assert.ok(f.calls.every(([, o]) => o.method === 'GET'));
  }
  source = form;
  await f.run();
  await f.run();
  assert.equal(f.status(), 'expired');
  assert.equal(f.calls.filter(([, o]) => o.method === 'POST').length, 1);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { response } from './helpers/fake.mjs';
import scicloud from '../adapters/scicloud.js';
import { cleanVault } from '../lib/backup.js';
import { EXTRACTORS } from '../lib/extract.js';
import { connectionOrigins, sessionSiteOf } from '../lib/hosts.js';
import { credentialOriginOk, trackedRequest } from '../lib/http.js';
import { stageOf } from '../lib/normalize.js';
import { NATIVE_HOSTS } from '../lib/scan.js';
import { familyOf } from '../lib/view.js';

const origin = 'https://www.scicloudcenter.com';
const base = origin + '/Demo', author = base + '/author/';
const navi = author + 'authorLeftNavi', login = base + '/login/index', auth = base + '/webAuth';
const expired = response(login.replace('https:', 'http:'), 200);
const redirect = response(navi, 0);
const cred = { username: 'demo@example.invalid', password: 'only+offline&', savedAt: 1 };
const form = `<form id="loginForm" method="post" action="/Demo/webAuth">
  <input name="name"><input type="password" name="password"></form>
  <form id="smsLoginForm"><input name="imgCode"></form><input id="securityCheckFlag" value="">
  <div id="securityCheckModal" class="modal fade"><input id="securityVcode"></div>`;
const folder = (name, label, n = 1) => `<li name="${name}"><a href="/Demo/author/${name}"><span class="label-badge">${n}</span>${label}</a></li>`;
const menu = (folders = '') => `<ul class="left-menu"><li name="newSubmission"><a href="/Demo/author/newSubmission">投稿</a></li></ul>
  <ul class="left-menu">${folders}</ul><ul class="left-menu">${folder('orderList', '我的账单', 3)}</ul>`;
const submitted = menu(folder('submitted', '已提交的稿件'));
const row = (number, node = '') => `<tr><td>合成标题 ${number}<a>查看提交内容</a></td><td>2026-01-02</td>
  <td>编辑：示例<br>${node ? '● ' + node : '<a>查看评审意见</a>'}</td>
  <td>Demo-2026-${String(number).padStart(4, '0')}</td><td>2026-01-01</td></tr>`;
const list = (rows, page = 1) => `<form method="post"><input type="hidden" name="_csrf" value="fake">
  <table id="dataTable"><thead><tr><th>标题</th><th>投稿日期</th><th>稿件状态</th><th>稿号</th><th>创建日期</th></tr></thead>
  <tbody>${rows}<tr><td colspan="5"><select id="pageSelect"><option value="1">1-10</option></select>
  <input type="hidden" name="pageNo" value="${page}"><input type="hidden" name="pageSize" value="10"></td></tr></tbody></table></form>`;
const englishMenu = `<ul class="nav nav-primary nav-stacked left-menu">
  <li name="newSubmission"><a class="left-menu-tab" href="/Demo/author/newSubmission">Start New Submission</a></li></ul>
  <ul class="nav nav-primary nav-stacked left-menu"><li name="submitted">
    <a class="left-menu-tab" href="/Demo/author/submitted">Submitted Manuscripts<span class="label-badge">1</span></a>
  </li></ul>`;
const englishList = `<table id="dataTable" class="table table-bordered table-word-keep">
  <thead><tr><th>Status</th><th>Manuscript ID</th><th>Manuscript Title</th><th>Created</th><th>Submitted</th></tr></thead>
  <tbody><tr>
    <td><div><p>ED: Test Editor</p><p><i class="icon icon-circle"></i>Awaiting Reviewer Confirmation (ED)</p></div></td>
    <td><p><a href="#">ABC-2026-0001</a></p><p><a href="#">Contact Editorial Office</a></p></td>
    <td><p><a href="#">A synthetic example</a></p><p><a href="#">View Submission</a></p></td>
    <td>2026-01-01 10:00</td><td>2026-01-02 12:30</td>
  </tr><tr><td colspan="5"><div class="pull-right"><div class="input-group">
    <select id="pageSelect"><option>1-1</option></select>
    <input type="hidden" name="pageNo" value="1"><input type="hidden" name="pageSize" value="10">
  </div></div></td></tr></tbody></table>`;

function context(t, pages, account, codes = ['Demo']) {
  const calls = [], state = { connected: true, sites: Object.fromEntries(codes.map((code) => [code, {}])) };
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls.push([url, opts]);
    const page = pages.shift();
    assert.notEqual(page, undefined, url);
    return typeof page === 'string' ? response(url, 200, page) : page;
  });
  return {
    calls, request: trackedRequest([]), getState: async () => state,
    updateState: async (fn) => Object.assign(state, fn(state)),
    getCred: async (id) => { assert.equal(id, 'scicloud'); return account; },
    extract: (name, html, url) => EXTRACTORS[name](parseHTML('<html><body>' + html + '</body></html>').document, url),
  };
}
const { run } = scicloud;
const stage = (it) => stageOf(it.status, it.section, it.platform);

test('SciCloud 仅从作者页按刊连接，保留刊代码大小写，凭据只发往 HTTPS webAuth', () => {
  assert.equal(sessionSiteOf(author + 'newSubmission?roleId=fake'), 'scicloud');
  assert.equal(sessionSiteOf(author.replace('https:', 'http:') + 'submitted'), 'scicloud');
  assert.equal(familyOf('scicloud').id, 'scicloud');
  assert.ok(NATIVE_HOSTS.test('www.scicloudcenter.com'));
  assert.deepEqual(connectionOrigins('scicloud'), [origin + '/*']);
  assert.equal(cleanVault({ creds: { scicloud: cred } }).creds.scicloud.username, cred.username);
  assert.ok(credentialOriginOk('scicloud', auth));
  for (const url of [login, origin + '/Portal/main/journals', base + '/editor/tasks', author.replace('.com', '.com.invalid') + 'submitted'])
    assert.equal(sessionSiteOf(url), null);
  for (const url of [auth.replace('https:', 'http:'), auth.replace('.com', '.com.invalid'), auth + '?x=1', login, author + 'submitted'])
    assert.ok(!credentialOriginOk('scicloud', url));
});

test('SciCloud 连接时在目录精确匹配本刊，后续沿用站点刊名，目录失败或无匹配时用代码', async (t) => {
  const directory = origin + '/Portal/main/journals';
  const entry = (code, title) => `<tr><td> ${title} </td><td><a href="${origin}/${code}">入口</a></td></tr>`;
  const other = entry('DemoX', '其他期刊') + entry('DEMO', '大写期刊');
  const ctx = context(t, ['<table>' + other + entry('Demo', '合成学报') + '</table>', submitted, list(row(1))]);
  const state = await ctx.getState();
  state.sites.Demo.journal = await scicloud.journalName(ctx, 'Demo');
  assert.equal((await run(ctx)).items[0].venue, '合成学报');
  assert.equal(state.sites.Demo.journal, '合成学报');
  assert.deepEqual(ctx.calls.map(([url]) => url), [directory, navi, author + 'submitted']);
  for (const page of ['<table>' + other + '</table>', response(directory, 503)])
    assert.equal(await scicloud.journalName(context(t, [page]), 'Demo'), 'Demo');
});

test('SciCloud 从菜单发现录用等文件夹，按表头读流程，忽略编辑姓名、操作链接、账单与草稿', async (t) => {
  const folders = [['submitted', '已提交的稿件', 3], ['revised', '未提交修改稿'], ['revising', '待提交修改稿'],
    ['exampleFinal', '已录用稿件'], ['withdrawn', '已驳回稿件'], ['coAuthored', '我参与合著的稿件']];
  const ctx = context(t, [menu(folder('unsubmit', '未提交草稿') + folders.map((f) => folder(...f)).join('')),
    list(row(1, '编务分配稿件') + row(2, '外审中') + row(3, '拟录用待确认')),
    list(row(4)), list(row(5)), list(row(6)), list(row(7)), list(row(8, '编辑初筛'))]);
  const { items } = await run(ctx);
  assert.deepEqual(ctx.calls.map(([url]) => url), [navi, ...folders.map(([name]) => author + name)]);
  assert.deepEqual(items.map(stage), ['editor', 'reviewing', 'unknown', 'revision', 'revision', 'accepted', 'withdrawn', 'editor']);
  assert.equal(items[0].status, '编务分配稿件');
  assert.equal(items[0].key, 'scicloud:Demo:Demo-2026-0001');
  assert.equal(items[0].title, '合成标题 1');
  assert.equal(items[0].submittedAt, new Date(2026, 0, 2).getTime());
  assert.equal(items[0].url, author + 'submitted');
  assert.equal(items[3].status, '未提交修改稿');
});

test('SciCloud 英文列表按表头读取一篇正式稿，排除操作链接、编辑和分页行', async (t) => {
  const ctx = context(t, [englishMenu, englishList]);
  const { items } = await run(ctx);
  assert.deepEqual(ctx.calls.map(([url]) => url), [navi, author + 'submitted']);
  assert.equal(items.length, 1);
  assert.equal(items[0].key, 'scicloud:Demo:ABC-2026-0001');
  assert.equal(items[0].title, 'A synthetic example');
  assert.equal(items[0].section, 'Submitted Manuscripts');
  assert.equal(items[0].status, 'Awaiting Reviewer Confirmation (ED)');
  assert.equal(stage(items[0]), 'reviewing');
  assert.equal(items[0].submittedAt, new Date(2026, 0, 2, 12, 30).getTime());
});

const withStatus = html => englishList.replace(/<div><p>ED:.*?<\/div>/, '<div>' + html + '</div>');
for (const [name, html, status] of [
  ['只有 ED 行', '<p>ED: Test Editor</p>', 'Submitted Manuscripts'],
  ['节点空白', '<p>ED: Test Editor</p><p><i class="icon-circle"></i> </p>', 'Submitted Manuscripts'],
  ['人员行在末尾', '<p><i class="icon-circle"></i>Under Review</p><p>编辑：示例</p><p>AE: Test Editor</p>', 'Under Review'],
  ['同段的图标分隔流程', 'ED: Test Editor<i class="icon-circle"></i>\n  Under Review<br>ED：Example', 'Under Review'],
]) test('SciCloud 状态格' + name + '时不取编辑姓名', async t => {
  const { items } = await run(context(t, [englishMenu, withStatus(html)]));
  assert.equal(items[0].status, status);
});

test('SciCloud 只有人员行且文件夹不能确定阶段时报未读全', async t => {
  const folders = menu(folder('coAuthored', '我参与合著的稿件'));
  await assert.rejects(run(context(t, [folders, withStatus('<p>编辑：示例</p>')])), { code: 'parse-error' });
});

test('SciCloud 英文状态忽略末尾角色，按完整状态归类，保留中文文件夹优先级', () => {
  for (const [status, expected] of Object.entries({
    'Submitted Manuscripts': 'submitted', Submitted: 'submitted',
    'With Editor': 'editor', 'Awaiting Editor Assignment': 'editor', 'Awaiting AE Assignment': 'editor',
    'Awaiting Reviewer Confirmation': 'reviewing', 'Awaiting Reviewer Invitation (AE)': 'reviewing',
    'Awaiting Reviewer Assignment': 'reviewing', 'Awaiting Reviewer Selection': 'reviewing',
    'Awaiting Reviewer Acceptance': 'reviewing', 'Awaiting Reviewer Scores': 'reviewing',
    'Under Review': 'reviewing', ' IN   REVIEW (ed) ': 'reviewing', 'Under Peer Review': 'reviewing',
    'Awaiting Decision (EIC)': 'deciding', 'Awaiting AE Recommendation': 'deciding', 'Awaiting EIC Decision': 'deciding',
    Revision: 'revision', 'Major Revision': 'revision', 'Minor Revision': 'revision', 'Revision Required': 'revision',
    'Revision Requested': 'revision', 'Awaiting Revision': 'revision',
    'Accepted (ED)': 'accepted', Rejected: 'rejected', Withdrawn: 'withdrawn',
    'Recommended for Acceptance': 'unknown', 'Not yet accepted': 'unknown', 'Accepted (TBD)': 'unknown',
    'Rejection recommended': 'unknown', 'Withdrawal requested': 'unknown', 'Revision submitted': 'unknown',
  })) assert.equal(stageOf(status, 'Submitted Manuscripts', 'scicloud'), expected, status);
  assert.equal(stageOf('Under Review (ED)', '待提交修改稿', 'scicloud'), 'revision');
});

test('SciCloud 英文列表缺少稿号或标题时仍报错，操作链接不能代替缺失的值', async (t) => {
  for (const missing of ['Manuscript ID', 'Manuscript Title', 'ABC-2026-0001', 'A synthetic example'])
    await assert.rejects(run(context(t, [englishMenu, englishList.replace(missing, '')])), { code: 'parse-error' });
});

test('SciCloud 已确认空菜单、仅草稿、空夹跳回投稿页均为零，结构缺失或跨刊链接报解析错误', async (t) => {
  const draft = '<table id="dataTable"><tr><th>操作</th><th>稿号</th><th>评审意见</th><th>标题</th><th>创建日期</th></tr>' +
    '<tr><td>继续</td><td>草稿</td><td></td><td>示例</td><td>2026-01-01</td></tr></table>';
  for (const pages of [[menu()], [menu(folder('unsubmit', '未提交草稿'))], [submitted, draft],
    [englishMenu, englishList.replace('ABC-2026-0001', 'Draft')],
    [submitted, response(author.replace('https:', 'http:') + 'newSubmission?roleId=fake', 200)],
    [submitted, response(author + 'submitted', 0)], [submitted, response(author + 'submitted', 302)]])
    assert.deepEqual((await run(context(t, pages))).items, []);
  for (const pages of [[''], [submitted, '<p>维护中</p>'], [submitted, list(row(1)).replace('稿号', '编号')],
    [submitted.replace('/Demo/author/submitted', '/Other/author/submitted')], [submitted, list(row(1)).replace('Demo-2026-0001', '')]])
    await assert.rejects(run(context(t, pages)), { code: 'parse-error' });
});

test('SciCloud 沿用表单翻页，读够菜单计数或本页无新稿号时停止', async (t) => {
  const many = menu(folder('submitted', '已提交的稿件', 11));
  const first = list(Array.from({ length: 10 }, (_, i) => row(i + 1, '编辑分配执行主编')).join(''))
    .replace('</select>', '<option value="2">11-11</option></select>');
  const ctx = context(t, [many, first, list(row(11, '外审中'), 2)]);
  const { items } = await run(ctx);
  assert.equal(items.length, 11);
  assert.equal(stage(items[0]), 'editor');
  const [url, opts] = ctx.calls[2];
  assert.equal(url, author + 'submitted');
  assert.equal(opts.method, 'POST');
  assert.deepEqual(Object.fromEntries(opts.body), { _csrf: 'fake', pageNo: '2', pageSize: '10' });
  assert.equal((await run(context(t, [many, first, first]))).items.length, 10);
  const overlap = context(t, [many, list(row(1), 5), list(row(1) + row(2)), list('')]);
  assert.deepEqual((await run(overlap)).items.map((it) => it.title), ['合成标题 1', '合成标题 2']);
});

test('SciCloud 首页全是草稿但翻页表单还有下一页时，继续读取正式稿', async t => {
  const many = menu(folder('submitted', '已提交的稿件', 11));
  const first = list(row(1).replace('Demo-2026-0001', '草稿').repeat(10))
    .replace('</select>', '<option value="2">11-11</option></select>');
  const ctx = context(t, [many, first, list(row(11, '外审中'), 2)]);
  const { items } = await run(ctx);
  assert.deepEqual(items.map(it => it.manuscriptId), ['Demo-2026-0011']);
  assert.equal(ctx.calls[2][1].body.get('pageNo'), '2');
});

test('SciCloud 过期跳 HTTP 或不透明跳转时逐刊续登，共用账号，重读菜单确认', async (t) => {
  const ctx = context(t, [expired, form, response(auth, 0), submitted, list(row(1, '编辑初筛')),
    redirect, form.replace('/Demo/', '/TB/'), response(origin + '/TB/author/newSubmission?roleId=test', 200),
    menu().replaceAll('/Demo/', '/TB/')], cred, ['Demo', 'TB']);
  const { items } = await run(ctx);
  assert.equal(items.length, 1);
  assert.deepEqual(ctx.calls.map(([url]) => url), [navi, login, auth, navi, author + 'submitted',
    ...[navi, login, auth, navi].map((url) => url.replace('/Demo/', '/TB/'))]);
  for (const [, opts] of ctx.calls.filter(([url]) => url.endsWith('/webAuth'))) {
    assert.equal(opts.method, 'POST');
    assert.equal(opts.credentials, 'include');
    assert.equal(opts.redirect, 'manual');
    assert.deepEqual(Object.fromEntries(opts.body), { name: cred.username, password: cred.password, locale: 'zh-CN' });
  }
});

test('SciCloud 列表中途过期丢掉旧结果，重试仍过期或无账号需本人登录', async (t) => {
  const ctx = context(t, [menu(folder('submitted', '已提交的稿件') + folder('withdrawn', '已驳回稿件')),
    list(row(1)), expired, form, response(auth, 0), menu()], cred);
  assert.deepEqual((await run(ctx)).items, []);
  const retry = context(t, [redirect, form, response(auth, 0), expired], cred);
  await assert.rejects(run(retry), { code: 'need-human' });
  assert.equal(retry.calls.filter(([url]) => url === auth).length, 1);
  for (const page of [expired, form, redirect]) await assert.rejects(run(context(t, [page])), { code: 'need-human' });
  await assert.rejects(run(context(t, [submitted, response(author + 'newSubmission', 200, form)])), { code: 'need-human' });
  const foreign = context(t, [expired, form.replace('/Demo/webAuth', '/Other/webAuth')], cred);
  await assert.rejects(run(foreign), { code: 'parse-error' });
  assert.deepEqual(foreign.calls.map(([url]) => url), [navi, login]);
});

test('SciCloud 一刊过期不丢另一刊的稿件，状态图标无文本也能读到流程节点', async (t) => {
  const noBullet = row(9).replace('编辑：示例<br><a>查看评审意见</a>', '<p>编辑：示例</p><p><i></i>外审中</p>');
  const ctx = context(t, [submitted, list(noBullet), expired], null, ['Demo', 'TB']);
  const { items, warnings } = await run(ctx);
  assert.deepEqual(items.map(stage), ['reviewing']);
  assert.match(warnings[0], /TB/);
  const state = await ctx.getState();
  assert.ok(state.sites.Demo.okAt && !state.sites.TB.okAt);
  assert.equal(scicloud.openUrlFor(state), origin + '/TB/login/index');
});

test('SciCloud 图形码或邮箱验证交本人，普通登录页自带的隐藏短信和邮箱弹窗不拦续登', async (t) => {
  for (const page of [form.replace('</form>', '<input name="vcode"></form>'), form.replace('value=""', 'value="true"')]) {
    const ctx = context(t, [expired, page], cred);
    await assert.rejects(run(ctx), { code: 'need-human' });
    assert.deepEqual(ctx.calls.map(([url]) => url), [navi, login]);
  }
  const after = context(t, [expired, form, form.replace('modal fade', 'modal fade in')], cred);
  await assert.rejects(run(after), { code: 'need-human' });
  assert.deepEqual(after.calls.map(([url]) => url), [navi, login, auth]);
});

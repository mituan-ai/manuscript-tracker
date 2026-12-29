import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import './helpers/fake.mjs';
import dove from '../adapters/dove.js';
import { EXTRACTORS } from '../lib/extract.js';
import { connectionOrigins, platformOrigins, queryOrigins, sessionSiteOf } from '../lib/hosts.js';
import { credentialOriginOk } from '../lib/http.js';
import { stageOf } from '../lib/normalize.js';
import { cleanVault, newItems } from '../lib/backup.js';
import { NATIVE_HOSTS } from '../lib/scan.js';
import { buildReport, pageSummary } from '../lib/report.js';

const origin = 'https://www.dovepress.com';
const list = origin + '/script_status.php';
const login = origin + '/login.php';
const expired = origin + '/login_required.php';
const empty = '<div class="tabs-bg group"><div class="tabs-padding group"> <h1>Manuscript Status (0)</h1> <select id="input-filter_submission_stage" class="select-field"> <option value="" selected="selected">All manuscripts</option><option value="in_progress" >In Progress</option><option value="peer_review" >Peer review</option><option value="revision" >Revision</option><option value="invoicing" >Invoicing</option><option value="production" >Production</option><option value="published" >Published</option><option value="rejected" >Rejected / Withdrawn</option></select> <div class="tab-content"> <div class="copy"> <p>No records.</p> </div> <!-- /end articles --> </div> </div></div>';
const block = (stage, html) => '<div class="html-submission_quick_summary" data-submission_stage="' + stage + '">' + html + '</div>';
const board = (n, html) => '<a href="logout.php">Logout</a><h1>Manuscript Status (' + n + ')</h1>' + html;
const doc = (html) => parseHTML('<html><body>' + html + '</body></html>').document;
function context(text, url = list) {
  const state = { connected: true };
  const calls = [];
  return {
    state, calls, signIn: assert.fail,
    getState: async () => state, setState: async (patch) => Object.assign(state, patch),
    request: async (u, opts) => {
      calls.push([u, opts?.method || 'GET', opts?.form]);
      return { status: 200, url, text };
    },
    extract: (name, html, url) => EXTRACTORS[name](doc(html), url),
  };
}

test('Dove 仅申请 www 的 HTTPS 权限，只给 login.php 发凭据，拒绝伪造来源', () => {
  assert.equal(sessionSiteOf(list), 'dove');
  assert.ok(NATIVE_HOSTS.test('www.dovepress.com'));
  for (const origins of [connectionOrigins, platformOrigins, queryOrigins]) assert.deepEqual(origins('dove'), [origin + '/*']);
  assert.ok(cleanVault({ creds: { dove: { username: 'demo', password: 'offline' } } }).creds.dove);
  assert.ok(credentialOriginOk('dove', login));
  for (const url of [list, expired, login + '?pa=withdraw', login + '/other', login.replace('www.', ''),
    login.replace('https:', 'http:'), login.replace('//', '//fake@'), login.replace('.com', '.com:8443'),
    login.replace('.com', '.com.invalid'), login.replace('.com', '.com@other.invalid')]) {
    assert.equal(credentialOriginOk('dove', url), false, url);
    if (!url.startsWith(origin + '/')) assert.equal(sessionSiteOf(url), null, url);
  }
});

test('Dove 仅有明确零篇和 No records. 才算空，计数不符或重复稿号时报不完整', async () => {
  assert.deepEqual(await dove.run(context(empty)), { items: [] });
  const row = block('revision', '<h3>Example</h3><p>Manuscript ID: DEMO-1</p>');
  for (const html of [board(0, row), board(2, row), board(2, row + row), board(1, '<p>No records.</p>')])
    await assert.rejects(dove.run(context(html)), /列表不完整/);
  for (const html of [board(0, ''), '<p>No records.</p>', '<div></div>'])
    await assert.rejects(dove.run(context(html)), /未认出/);
});

test('Dove 七种分组、撤回、原始状态和备份恢复，只请求一次固定列表，不访问撤稿链接', async () => {
  const stages = ['in_progress', 'peer_review', 'revision', 'invoicing', 'production', 'published', 'rejected', 'rejected'];
  const statuses = ['Initial check', '4a', 'Author action', 'Invoice', 'In production', 'Published', 'Rejected', 'Paper Withdrawn'];
  const ctx = context(board(stages.length, stages.map((section, i) => block(section,
    '<h3>Demo ' + i + '</h3><p>Manuscript number: TEST-' + i + '</p><p>Submission date: 2026-03-12</p>' +
    '<dt>Journal</dt><dd>Demo journal</dd><p>Status: ' + statuses[i] + '</p>' +
    (i ? '' : '<a class="btn-withdraw_submission" data-submission_id="9001" href="script_status.php?pa=withdraw&submission_id=9001">Withdraw</a>'))).join('')));
  const { items } = await dove.run(ctx);
  assert.deepEqual(ctx.calls, [[list, 'GET', undefined]]);
  assert.deepEqual(items.map((it) => it.status), statuses);
  assert.deepEqual(items.map((it) => it.section), stages);
  assert.deepEqual(items.map((it) => it.manuscriptId), ['9001', ...stages.slice(1).map((_, i) => 'TEST-' + (i + 1))]);
  assert.equal(items[0].title, 'Demo 0');
  assert.equal(items[0].venue, 'Demo journal');
  assert.equal(items[0].submittedAt, new Date(2026, 2, 12).getTime());
  assert.ok(items.every((it) => it.url === list));
  const restored = newItems({}, Object.fromEntries(items.map((it) => [it.key, it])), new Set(['dove']));
  assert.deepEqual(Object.values(restored).map((it) => stageOf(it.status, it.section, it.platform)),
    ['submitted', 'revision', 'revision', 'accepted', 'accepted', 'accepted', 'rejected', 'withdrawn']);
});

test('Dove 完整状态码优先，无码或未知码回退到分组，保留撤回判断', async () => {
  const cases = [
    ['revision', '4b - Resubmitted Manuscript Received', 'submitted'],
    ['revision', '4bd', 'submitted'],
    ['revision', '4c', 'deciding'],
    ['revision', '4a', 'revision'],
    ['revision', '', 'revision'],
    ['peer_review', '2fx', 'revision'],
    ['peer_review', '2fxx', 'reviewing'],
    ['production', '6b', 'revision'],
    ['rejected', 'Paper Withdrawn', 'withdrawn'],
  ];
  const html = cases.map(([section, status], i) => block(section,
    '<h3>Demo ' + i + '</h3><p>Submission ID: EX-' + i + '</p>' + (status ? '<p>Status: ' + status + '</p>' : ''))).join('');
  const { items } = await dove.run(context(board(cases.length, html)));
  assert.deepEqual(items.map((it) => stageOf(it.status, it.section, it.platform)), cases.map(([, , expected]) => expected));
});

test('Dove 仅用完整码细分 In Progress，不把标题、稿号或代码前缀当作状态', async () => {
  for (const [expected, codes] of Object.entries({
    revision: ['1e', '1ec', '1ed', '1da', '2fx', '4a', '4bc', '6b', '7j'],
    submitted: ['1a_2', '1ecx', '6b0', 'X1ed', '1e_extra', '11e', '4a-9'],
    reviewing: ['1f', '2a', '2f', '4cr'], deciding: ['2g', '3a', '4cx', '5ab'],
    accepted: ['5ay', '6bx', '7f'], withdrawn: ['7g'], rejected: ['7h'],
  })) for (const code of codes) assert.equal(stageOf(code + ' - Example', 'in_progress', 'dove'), expected, code);
  const { items } = await dove.run(context(board(2,
    block('in_progress', '<p>Title: Demo</p><p>Submission ID: 999</p><span>4a</span>') +
    block('in_progress', '<p>Title: 1e Study</p><p>Submission ID: 6b</p>'))));
  assert.deepEqual(items.map((it) => it.status), ['4a', 'In progress']);
  assert.equal(stageOf('6b', 'in_progress', 'web'), 'unknown');
});

test('Dove 缺标题、稿号或分组拒绝整页，诊断只留出错块的标签层次', async () => {
  for (const [section, html, field] of [
    ['published', '<p>Manuscript ID: SECRET-99</p>', 'title'],
    ['peer_review', '<h3>Hidden example</h3>', 'manuscriptId'],
    ['new-stage', '<h3>Hidden example</h3><p>Manuscript ID: SECRET-99</p>', 'stage'],
  ]) {
    const page = board(1, block(section, html + '<p class="Private">Status: Accepted</p>'));
    const ctx = context(page);
    await assert.rejects(dove.run(ctx), { code: 'parse-error', message: new RegExp(field) });
    assert.equal(ctx.state.failure.reason, 'fields');
    assert.match(ctx.state.failure.outline, /^div/);
    assert.doesNotMatch(ctx.state.failure.outline, /body|h1|html-submission/);
    assert.doesNotMatch(JSON.stringify([ctx.state.failure, pageSummary(doc(page), list)]), /SECRET|Hidden|Private|Accepted|Logout/);
  }
});

const table = (rows) => '<table><tbody>' + rows.map(([label, value, cell = 'td']) =>
  `<tr><${cell}>${label}</${cell}><td><p>${value}</p></td></tr>`).join('') + '</tbody></table><div></div>';

test('Dove 七行列表从首行空锚点外读标题，从右列稿件详情链接读稿号', async () => {
  const rows = table([
    ['<h2><a name="demo"></a> Hidden sample title</h2>', 'Private value'],
    ['<h2>Journal:</h2>', 'Demo journal'],
    ['<h2>Details:</h2>', '<a href="submission_at_a_glance.php?submission_id=812">View</a>'],
    ['<h2>Contact:</h2>', 'Private author'], ['<h2>Status:</h2>', '2a - Demo'],
    ['<h2>Notes:</h2>', 'Private note'], ['<h2>Files:</h2>', 'Private file'],
  ]);
  const ctx = context(board(1, block('peer_review', rows)));
  const { items: [item] } = await dove.run(ctx);
  assert.deepEqual([item.title, item.manuscriptId, item.venue, item.status],
    ['Hidden sample title', '812', 'Demo journal', '2a - Demo']);
  assert.deepEqual(ctx.calls, [[list, 'GET', undefined]]);

  const explicit = rows + '<p>Title: Explicit title</p><button data-submission_id="813"></button>';
  const { items: [preferred] } = await dove.run(context(board(1, block('revision', explicit))));
  assert.deepEqual([preferred.title, preferred.manuscriptId], ['Explicit title', '813']);

  const missing = context(board(1, block('peer_review', rows.replace('submission_at_a_glance.php', 'author.php'))));
  await assert.rejects(dove.run(missing), { code: 'parse-error', message: /字段 manuscriptId/ });
  assert.deepEqual(missing.state.failure.labels, ['[link]', 'Journal:', '[text]', '[text]', 'Status:', '[text]', '[text]']);
  assert.deepEqual(missing.state.failure.structure,
    { tables: 1, columns: [2], headingLink: 'empty', headingText: 'text', valueLinkId: true });
  assert.doesNotMatch(JSON.stringify(missing.state.failure), /Private|Hidden|sample|author.php/);
});

test('Dove 右列仅接受同源稿件详情的 submission_id，作者和期刊链接不能提供稿号', async () => {
  const detail = '/submission_at_a_glance.php';
  const sample = (href) => context(board(1, block('revision', table([
    ['<h2>Title:</h2>', 'Demo title'],
    ['<h2>Journal:</h2>', '<a href="/journal.php?id=15">Demo journal</a>'],
    ['<h2>Contact:</h2>', `<a href="${href}">Demo</a>`],
  ]))));
  for (const href of [
    '/author.php?submission_id=123', '/other' + detail + '?submission_id=123',
    origin + '.invalid' + detail + '?submission_id=123', 'http://www.dovepress.com' + detail + '?submission_id=123',
    detail + '?id=123&manuscript_id=456', detail + '?submission_id=abc', detail + '?submission_id=12%203',
  ]) await assert.rejects(dove.run(sample(href)), { code: 'parse-error', message: /manuscriptId/ }, href);
  const { items } = await dove.run(sample(origin + detail + '?id=15&submission_id=DEMO-814'));
  assert.equal(items[0].manuscriptId, 'DEMO-814');
});

test('Dove 仅首行空锚点外的非字段、非状态码文本可作标题', async () => {
  for (const heading of ['Authors:', '2a - Demo', '']) {
    const ctx = context(board(1, block('revision', table([
      [`<h2><a name="demo"></a>${heading}</h2>`, 'Private'],
      ['<h2><a name="other"></a>Other label</h2>', 'Private'],
      ['Manuscript ID', 'DEMO-815'],
    ]))));
    await assert.rejects(dove.run(ctx), { code: 'parse-error', message: /title/ });
  }
});

test('Dove #151 只诊断失败的稿件块，不把上传页或其他右列链接当稿件来源', async () => {
  const rows = table([
    ['<h2><a href="/info">Reference</a></h2>', 'Hidden title'],
    ['<h2>Journal:</h2>', 'Hidden venue'],
    ['<h2>Contact:</h2>', '<a href="/view?submission_id=DEMO-741&t=Private">Hidden author</a>'],
    ['<h2>Details:</h2>', 'Private'], ['<h2>Status:</h2>', '2a'],
    ['<h2>Notes:</h2>', 'Private'], ['<h2>Files:</h2>', 'Private'],
  ]);
  const good = block('revision', '<h3>Good example</h3><p>Submission ID: DEMO-1</p>');
  const page = board(2, good + block('peer_review', rows));
  const upload = context(page, origin + '/upload_files_new.php?submission_id=DEMO-741&t=Private');
  await assert.rejects(dove.run(upload), /未认出/);
  const ctx = context(page);
  await assert.rejects(dove.run(ctx), { code: 'parse-error', message: /title, manuscriptId/ });
  assert.deepEqual(ctx.calls, [[list, 'GET', undefined]]);
  const expected = { tables: 1, columns: [2], headingLink: 'field', headingText: 'field', valueLinkId: true };
  assert.deepEqual(ctx.state.failure.structure, expected);
  chrome.runtime = { getManifest: () => ({ version: '1' }) };
  chrome.storage = { local: { get: async () => ({ 'state:dove': ctx.state }) } };
  const report = async () => (await buildReport({
    adapters: [dove], items: {}, settings: {}, platforms: { dove: { status: 'parse-error' } },
  })).platforms.dove.failure;
  assert.deepEqual((await report()).structure, expected);
  assert.doesNotMatch(JSON.stringify([ctx.state.failure, await report()]), /DEMO|Hidden|Private|submission_id/);
  ctx.state.failure.structure.headingText = 'Private heading';
  assert.equal((await report()).structure.headingText, undefined);
  ctx.state.failure.structure = { tables: 'Private', columns: ['Hidden'], headingLink: 'Private', valueLinkId: 'DEMO-741' };
  assert.doesNotMatch(JSON.stringify(await report()), /DEMO|Hidden|Private/);
});

test('Dove 缺字段时区分空链接与无链接，记录每表列数，不把空行当稿件', async () => {
  const extra = '<table><tr></tr><tr><td></td><td></td><td></td></tr></table>';
  for (const [heading, headingLink] of [['<a href="/info"></a>', 'empty'], ['', 'absent']]) {
    const ctx = context(board(1, block('revision', table([['<h2>' + heading + '</h2>', 'Private']]) + extra)));
    await assert.rejects(dove.run(ctx), /title, manuscriptId/);
    const expected = { tables: 2, columns: [2, 3], headingLink, valueLinkId: false };
    if (heading) expected.headingText = 'empty';
    assert.deepEqual(ctx.state.failure.structure, expected);
  }
  const ctx = context(board(1, block('revision', table([['Title', 'Example'], ['Manuscript ID', 'DEMO-1']]) + extra)));
  assert.equal((await dove.run(ctx)).items.length, 1);
});

test('Dove 表格从相邻单元格读五个字段，已有编号优先于表格和链接', async () => {
  const rows = table([
    ['<h2><a href="?id=700">Manuscript No.:</a></h2>', 'DEMO-701'],
    ['<h2>Manuscript Title</h2>', 'Demo label test'],
    ['<h2>Journal Name</h2>', '<a href="?id=702">Demo venue</a>'],
    ['<h2>Date of Submission</h2>', '2026-03-12'],
    ['<h2>Current Status:</h2>', '2a - Demo'],
    ['<h2>Author</h2>', 'Demo person'], ['<h2>Type</h2>', 'Demo type'], ['<h2>More</h2>', 'Demo value'],
  ]);
  const ctx = context(board(2, block('peer_review', rows) + block('revision', rows + '<button data-submission_id="703"></button>')));
  const { items } = await dove.run(ctx);
  assert.deepEqual(items.map((it) => it.manuscriptId), ['DEMO-701', '703']);
  const { title, venue, submittedAt, status } = items[0];
  assert.deepEqual([title, venue, submittedAt, status], ['Demo label test', 'Demo venue', new Date(2026, 2, 12).getTime(), '2a - Demo']);
  assert.deepEqual(ctx.calls, [[list, 'GET', undefined]]);
});

test('Dove 表格识别表头、加粗和纯文字，缺号时只读本站标签链接', async () => {
  const sample = (label, href) => block('in_progress', table([
    [`<h3><a href="${href}">${label}</a></h3>`, 'EX-41', 'th'],
    ['<strong>Paper Title</strong>', 'Demo table'], ['Journal', 'Demo journal', 'th'],
    ['Submitted on', '2026-02-04'], ['Submission Status', '1f'],
  ]));
  for (const [label, href, id] of [
    ...['Manuscript ID', 'Manuscript Number', 'Submission ID', 'Paper ID'].map((l) => [l, '?id=42', 'EX-41']),
    ['Reference', '/view?submission_id=43', '43'], ['Reference', list + '?manuscript_id=EX-44', 'EX-44'],
    ['Reference', '?id=45', '45'],
  ]) {
    const ctx = context(board(1, sample(label, href)));
    const { items: [it] } = await dove.run(ctx);
    assert.deepEqual([it.manuscriptId, it.title, it.venue, it.submittedAt, it.status],
      [id, 'Demo table', 'Demo journal', new Date(2026, 1, 4).getTime(), '1f']);
    assert.equal(ctx.calls.length, 1);
  }
});

test('Dove 左列 h2 链接可作标题，明确的 Title 优先，字段名不能作标题', async () => {
  const sample = (linked, extra = []) => context(board(1, block('peer_review', table([
    [`<h2><a href="?submission_id=731">${linked}</a></h2>`, 'Demo journal or author'],
    ['<h2>Current Status</h2>', '2a'], ...extra,
  ]))));
  const linked = 'Private synthetic heading for a sample';
  const { items: [item] } = await dove.run(sample(linked));
  assert.equal(item.manuscriptId, '731');
  assert.equal(item.title, linked);
  const explicit = await dove.run(sample(linked, [['<h2>Title</h2>', 'Explicit demo']]));
  assert.equal(explicit.items[0].title, 'Explicit demo');
  for (const label of ['Manuscript No.:', 'Journal Name', 'Date of Submission', 'Submission Status', 'Authors'])
    await assert.rejects(dove.run(sample(label)), /title/);
});

test('Dove 链接标题、短文本及长文本均不进入本地诊断和报告', async () => {
  const page = board(1, block('peer_review', table([
    ['<h2><a href="/view">Hidden synthetic heading</a></h2>', 'Private journal'],
    ['<h2>Hidden short</h2>', 'Private author'],
    ['<h2>Hidden long heading in first column</h2>', 'Private value'],
    ['<h2><a href="/info">Journal</a></h2>', 'Private journal'],
    ['<h2>Status</h2>', 'Private status'],
    ['<h2>Title: Hidden inline</h2>', 'Private value'],
  ])));
  const ctx = context(page);
  await assert.rejects(dove.run(ctx), /manuscriptId/);
  assert.deepEqual(ctx.state.failure.labels, ['[link]', '[text]', '[text]', '[link]', 'Status', '[text]']);
  chrome.runtime = { getManifest: () => ({ version: '1' }) };
  chrome.storage = { local: { get: async () => ({ 'state:dove': ctx.state }) } };
  const state = { adapters: [dove], items: {}, settings: {}, platforms: { dove: { status: 'parse-error' } } };
  const report = await buildReport(state, [pageSummary(doc(page), list)]);
  assert.deepEqual(report.platforms.dove.failure.labels, ctx.state.failure.labels);
  assert.doesNotMatch(JSON.stringify([ctx.state.failure, report]), /Private|Hidden/);
  // 旧诊断可能仍有原文，构建报告时也要拦截。
  ctx.state.failure.labels = ['Hidden synthetic heading', 'Journal Name'];
  assert.deepEqual((await buildReport(state)).platforms.dove.failure.labels, ['[text]', 'Journal Name']);
});

test('Dove 表格缺字段时不拿标签当标题，诊断只留脱敏的左列，最多 12 个、各 40 字符', async () => {
  const html = table([
    ['<h2><a href="//www.dovepress.com.invalid/?id=123">Reference 123</a></h2>', 'PrivateID'],
    ['<h2>Unknown Title</h2>', 'PrivateTitle'],
    ['<h2>Contact fake123@example.invalid</h2>', '<a href="?submission_id=99">PrivatePerson</a>'],
    ['<h2>' + 'Long label '.repeat(6) + '</h2>', 'PrivateValue'],
    ...Array(8).fill(['<h2>Extra</h2>', 'PrivateExtra']), ['<h2>Overflow</h2>', 'PrivateLast'],
  ]);
  const ctx = context(board(1, block('peer_review', html)));
  await assert.rejects(dove.run(ctx), /title, manuscriptId/);
  const { labels, outline } = ctx.state.failure;
  assert.match(outline, /table/);
  assert.deepEqual(labels.slice(0, 4), ['[link]', '[text]', '[text]', '[text]']);
  assert.equal(labels.length, 12);
  assert.ok(labels.every((label) => label.length <= 40));
  chrome.runtime = { getManifest: () => ({ version: '1' }) };
  chrome.storage = { local: { get: async () => ({ 'state:dove': ctx.state }) } };
  const report = await buildReport({ adapters: [dove], items: {}, settings: {}, platforms: { dove: { status: 'parse-error' } } });
  assert.deepEqual(report.platforms.dove.failure.labels, labels);
  assert.doesNotMatch(JSON.stringify([ctx.state.failure, report.platforms.dove.failure], (k, v) => k === 'at' ? undefined : v),
    /Private|Overflow|fake|invalid|123|submission_id/);
});

test('Dove 跳回 login_required.php 或列表出现登录表单都触发一次续登', async () => {
  for (const ctx of [context('', expired), context('<form name="login"></form>' + empty)]) {
    let windows = 0;
    ctx.signIn = async (opts) => {
      windows++;
      assert.equal(opts.url, login);
      assert.equal(opts.credId, 'dove');
      assert.equal(opts.maxAttempts, 1);
      assert.equal(opts.ready({ page: { kind: 'signed-in', url: 'https://other.invalid/' } }), false);
      assert.equal(opts.ready({ page: { kind: 'signed-in', url: list } }), true);
      assert.throws(() => opts.ready({ page: { kind: 'rejected' }, attempts: 1 }), { code: 'auth-rejected' });
      assert.throws(() => opts.ready({ page: { kind: 'rejected' }, attempts: 0 }), { code: 'parse-error' });
      return null;
    };
    await assert.rejects(dove.run(ctx), { code: 'need-human', message: /请登录一次/ });
    assert.equal(windows, 1);
  }
});

test('Dove 两列稿件表按 Sub ID 区分两篇，排除历史链接，读取投稿日和带编号状态', async () => {
  const guide = '<p><a href="/guide">Guide to submission status indicators</a></p>';
  const summary = (id, status) => table([
    ['<h2><a href="?id=900">Manuscript:</a></h2>', 'Example ' + id],
    ['<h2>Journal:</h2>', 'Demo Journal'],
    ['<h2>Sub ID:</h2>', id + '<a href="/history">Click here for submission history</a>'],
    ['<h2>Submit Date:</h2>', '12/Nov/2030'],
    ['<h2>Status:</h2>', status],
    ['<h2>Status Last Updated:</h2>', '18/Nov/2030'],
    ['<h2>Actions:</h2>', ''],
  ]);
  const first = summary('100001', '1E - AWAITING EVALUATION');
  const second = summary('100002', '2A - PEER REVIEW');
  for (const wrap of [html => block('in_progress', html), html => '<div>' + html + '</div>',
    html => html === first ? block('in_progress', html) : '<div>' + html + '</div>']) {
    const ctx = context(board(2, guide + wrap(first) + wrap(second)));
    const { items } = await dove.run(ctx);
    assert.deepEqual(items.map(it => [it.manuscriptId, it.title, it.status, stageOf(it.status, it.section, it.platform)]), [
      ['100001', 'Example 100001', '1E - AWAITING EVALUATION', 'editor'],
      ['100002', 'Example 100002', '2A - PEER REVIEW', 'reviewing'],
    ]);
    assert.ok(items.every(it => it.venue === 'Demo Journal' && it.submittedAt === new Date(2030, 10, 12).getTime()));
    assert.deepEqual(ctx.calls, [[list, 'GET', undefined]]);
    for (const html of [wrap(first), wrap(first) + wrap(first)])
      await assert.rejects(dove.run(context(board(2, guide + html))), /列表不完整/);
  }
});

test('Dove 左列通用 id 重复时优先取右列本站详情稿号，仍拒绝重复详情稿号', async () => {
  const summary = id => block('peer_review', table([
    ['<h2><a href="?id=900">Manuscript:</a></h2>', 'Example ' + id],
    ['Details', '<a href="submission_at_a_glance.php?submission_id=' + id + '">View</a>'],
    ['Status', '2A - PEER REVIEW'],
  ]));
  const ctx = context(board(2, summary('101') + summary('102')));
  assert.deepEqual((await dove.run(ctx)).items.map(it => it.manuscriptId), ['101', '102']);
  assert.deepEqual(ctx.calls, [[list, 'GET', undefined]]);
  await assert.rejects(dove.run(context(board(2, summary('101') + summary('101')))), /列表不完整/);
});

test('Dove 的 Sub ID 链接是字段名，不能在缺题名时冒充标题', async () => {
  const ctx = context(board(1, table([
    ['<h2><a href="?id=900">Sub ID:</a></h2>', '101'],
    ['Status', '2A - PEER REVIEW'],
  ])));
  await assert.rejects(dove.run(ctx), /字段 title/);
  assert.equal(ctx.state.failure.structure.headingLink, 'field');
});

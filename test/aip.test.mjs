// AIP 适配器 run() 在各种站点结果组合下的返回值和状态（模拟 fetch 与 chrome，页面虚构，结构照真实的 jap.peerx-press.org）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { stageOf } from '../lib/normalize.js';
import { parseHTML } from 'linkedom';
import { EXTRACTORS, pxpPage } from '../lib/extract.js';
import { mockWorkerTab, response } from './helpers/fake.mjs';
import { request } from '../lib/http.js';
import { needHuman } from '../lib/errors.js';
import { onWorkerPage, getWorker } from '../lib/worker.js';

const { aipItem, default: aip, migrateEjp, pxpHome, readSite } = await import('../adapters/aip.js');

const page = (body) => `<html><head><title>Journal</title><base href="/"></head><body>${body}</body></html>`;
const LOGIN = page('<form><input name="login"><input type="password" name="password"></form>');
const LOGOUT = '<a href="/cgi-bin/main.plex?form_type=logout">Log Out</a>';
const HOME = page(`${LOGOUT}<a href="cgi-bin/main.plex?form_type=view_ms&ms_id=1&ms_rev_no=0">#X</a>`);
const DETAIL = page(`${LOGOUT}<table><tr><th>Manuscript #</th><td>JAP26-AR-00001</td></tr><tr><th>Current Stage</th><td>Under Review</td></tr><tr><th>Title</th><td>T</td></tr></table>`);

/** pages：网站 → { home, detail, status }。 */
function setup(pages, sites, { alive = () => true } = {}) {
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    const p = pages[u.hostname];
    const body = ['view_ms', 'status_details'].includes(u.searchParams.get('form_type')) ? p.detail : p.home;
    return response(url, p.status || 200, body);
  };
  let state = { connected: true, sites, expired: [] };
  const ctx = {
    request,
    alive,
    log: () => {},
    getCred: async () => null,
    getState: async () => state,
    updateState: async (fn) => (state = fn(state)),
    extract: async (name, html, url) => EXTRACTORS[name](parseHTML(html).document, url),
  };
  return { ctx, state: () => state };
}

const A = 'jap.peerx-press.org';
const B_ = 'apl.peerx-press.org';
const S = 'simax.siam.org';
const PNAS = 'www.pnascentral.org';

// 合成 PNAS 详情：25 行字段和另一张 4 行历史表，日期故意乱序。
const historyTable = `<table><tbody><tr><th>Status</th><th>Date</th></tr>
  <tr><td>Submitted</td><td>2026-02-01</td></tr><tr><td>In Review</td><td>2026-02-05</td></tr>
  <tr><td>Received</td><td>2026-02-02</td></tr><tr><td>With Editor</td><td>2026-02-04</td></tr></tbody></table>`;
function pnasDetail(fields, history = historyTable) {
  const rows = [
    ['Manuscript&nbsp; # ：', '<a>EX-1234</a>'], ['Title:', 'Synthetic Study'],
    ['Corresponding Author', '<a>Jane Doe</a><a>jane@example.org</a>'],
    ['Journal', '<a>Demo</a><form><input></form>'], ['Submission &nbsp;Date:', '2026-02-01'], ...fields,
  ];
  while (rows.length < 25) rows.push(['Article Type', 'Research']);
  return page(`${LOGOUT}<section><b><span><i>Details</i></span></b><table><tbody>
    ${rows.map(([key, value = '']) => `<tr><th>${key}</th><td>${value}</td></tr>`).join('')}
    </tbody></table>${history}</section>`);
}
const pnasPage = (html, form = 'status_details') =>
  EXTRACTORS.pxpPage(parseHTML(html).document, pxpHome(PNAS).replace('=home', '=' + form));

test('PNAS 详情：字段容忍冒号、全角冒号和空白，Current Stage 优先于其他状态和历史', () => {
  const html = pnasDetail([['Current Status', 'Accepted'], ['<a> Current&nbsp; Stage:</a>', 'In Production <b>Days in Folder: 1</b>']]);
  assert.deepEqual(pnasPage(html).detail, { id: 'EX-1234', title: 'Synthetic Study', journal: 'Demo',
    submitted: '2026-02-01', revision: null, status: 'In Production', draft: false });
});

test('PNAS 详情：按 Current Status、Manuscript Status、Status 的顺序读取键值行', () => {
  const fields = [['Status', 'Received'], ['Manuscript Status', 'With Editor'], ['Current Status', 'Accepted']];
  while (fields.length) {
    assert.equal(pnasPage(pnasDetail(fields)).detail?.status, fields.at(-1)[1]);
    fields.pop();
  }
});

test('PNAS 详情：只有历史时按日期取最新，支持反向列序，无可用日期时取末行', () => {
  assert.equal(pnasPage(pnasDetail([])).detail?.status, 'In Review');
  const reversed = '<table><tr><th>Start Date</th><th>Stage</th></tr><tr><td>05-Feb-2026 16:35:00</td><td>Accepted</td></tr>' +
    '<tr><td>05-Feb-2026 09:00:00</td><td>In Review</td></tr></table>';
  assert.equal(pnasPage(pnasDetail([], reversed), 'view_ms').detail?.status, 'Accepted');
  assert.equal(pnasPage(pnasDetail([], historyTable.replaceAll(/2026-02-0\d/g, '?'))).detail?.status, 'With Editor');
});

test('PNAS 详情：不把作者、含 Status 的无关字段、多列表或其他角色的历史当稿件状态', () => {
  for (const table of ['', historyTable.replace('Status', 'Corresponding Author'), historyTable.replace('Date', 'Editor'),
    historyTable.replace('Date</th>', 'Date</th><th>Action</th>')]) {
    assert.equal(pnasPage(pnasDetail([['Payment Status', 'Paid']], table)).detail, null);
  }
  for (const form of ['home', 'ndt_folder']) assert.equal(pnasPage(pnasDetail([]), form).detail, null);
  const mixed = page(`<div id="author-contents"></div><div id="reviewer-contents">${historyTable}</div>`);
  assert.equal(pnasPage(mixed).detail, null);
});

test('PNAS 详情：缺少状态仍报错，失败记录和同一行日志只带脱敏表头，最多 40 项', async () => {
  const home = HOME.replace('view_ms', 'status_details');
  const detail = pnasDetail([['Current&nbsp; Step ：', 'Secret'], ['Jane Doe'], ['Synthetic Study'], ['jane@example.org'],
    ['EX-1234'], ['Title: Secret'], ['Current Stage of the Manuscript Review'], ['Title'.repeat(9)],
    ...Array(30).fill(['Article Type', 'Research'])], '');
  const { ctx, state } = setup({ [PNAS]: { home, detail } }, { [PNAS]: {} });
  const logs = [];
  ctx.log = (msg) => logs.push(msg);
  await assert.rejects(readSite(ctx, PNAS), { code: 'parse-error' });
  const { at, ...failure } = state().sites[PNAS].failure;
  assert.equal(failure.reason, 'missing-detail-status');
  assert.match(failure.outline, /section/);
  assert.equal(failure.labels.length, 40);
  assert.deepEqual(failure.labels.slice(0, 13), ['Manuscript #', 'Title', 'Corresponding Author', 'Journal',
    'Submission Date', 'Current Step', ...Array(7).fill('[text]')]);
  assert.ok(logs.some((line) => /reason=missing-detail-status .*labels=.*Current Step/.test(line)));
  assert.doesNotMatch(JSON.stringify([failure, logs]), /Jane|example|1234|Secret|Synthetic|Demo|Research|2026-02/i);
});

const GSA = 'geology.msubmit.net';
const liveLink = '/cgi-bin/main.plex?form_type=view_ms&j_id=7&ms_id=42&ms_rev_no=0&ms_id_key=demo';
const liveHome = page(`<div class="outer-container">
  <nav id="nav-primary"><a href="/cgi-bin/main.plex?form_type=display_rev_instructions">Reviewer Instructions</a></nav>
  <div class="contentContainer">
    <table role="presentation"><tbody><tr class="dt_heading_row"><td><span class="TITLE">Live Manuscripts</span></td></tr></tbody></table>
    <table class="folder_table sortable" role="presentation">
      <thead><tr class="folder_row_header"><th role="button">Tracking #</th><th role="button">Title</th></tr></thead>
      <tbody><tr class="folder_row_even ms-type-article"><td><a href="${liveLink}">X00042</a></td><td>Synthetic study</td></tr></tbody>
      <tfoot></tfoot>
    </table>
  </div></div>`);

test('eJP：主页无退出链接时只认 Live Manuscripts 表内的同站稿件', () => {
  const home = liveHome
    .replace('</nav>', '<a href="/cgi-bin/main.plex?form_type=view_ms&ms_id=99">Review</a></nav>')
    .replace('<tfoot>', '<tfoot><tr><td><a href="/cgi-bin/main.plex?form_type=reviewer">Review Manuscripts</a></td></tr>');
  const p = EXTRACTORS.pxpPage(parseHTML(home).document, pxpHome(GSA));
  assert.equal(p.author, true);
  assert.equal(p.signedIn, false);
  assert.deepEqual(p.folders, []);
  assert.deepEqual(p.manuscripts, [{ msId: '42', url: `https://${GSA}${liveLink}` }]);
});

test('eJP：Your Manuscripts 和 Open Submissions 标题下的稿件表也属于作者区', () => {
  for (const heading of ['Your Manuscripts', 'Open Submissions']) {
    const home = liveHome.replace('Live Manuscripts', heading);
    const p = EXTRACTORS.pxpPage(parseHTML(home).document, pxpHome(GSA));
    assert.equal(p.author, true, heading);
    assert.deepEqual(p.manuscripts, [{ msId: '42', url: `https://${GSA}${liveLink}` }], heading);
  }
});

test('eJP：从 Live Manuscripts 两列主页直接打开详情读取 Current Stage', async () => {
  const { ctx } = setup({ [GSA]: { home: liveHome, detail: DETAIL.replace('JAP26-AR-00001', 'X00042') } }, { [GSA]: {} });
  const calls = [];
  const result = await readSite(ctx, GSA, (url) => {
    calls.push(url);
    return ctx.request(url);
  });
  assert.deepEqual(calls, [pxpHome(GSA), `https://${GSA}${liveLink}`]);
  assert.deepEqual(result.items.map((i) => [i.manuscriptId, i.status]), [['X00042', 'Under Review']]);
});

test('eJP：Live Manuscripts 换成 Reviewer 标题时即使有退出链接也不采集稿件', () => {
  const home = liveHome.replace('Live Manuscripts', 'Reviewer').replace('</nav>', LOGOUT + '</nav>');
  const p = EXTRACTORS.pxpPage(parseHTML(home).document, pxpHome(GSA));
  assert.equal(p.author, false);
  assert.deepEqual(p.manuscripts, []);
});

test('eJP：Live Manuscripts 不能替代角色、登录和有效详情链接检查', async () => {
  for (const home of [
    liveHome.replace('Live Manuscripts', 'Reviewer Tasks'),
    liveHome.replace('class="contentContainer"', 'id="editor-contents"'),
    liveHome.replace('Live Manuscripts', 'Other Manuscripts'),
    liveHome.replace('folder_table', 'other_table'),
    liveHome.replace('view_ms', 'review_ms'),
    liveHome.replace(liveLink, 'https://other.example' + liveLink),
    liveHome.replace('ms_id=42', 'ms_id='),
  ]) {
    const { ctx, state } = setup({ [GSA]: { home } }, { [GSA]: {} });
    await assert.rejects(readSite(ctx, GSA), { code: 'parse-error' });
    assert.equal(state().sites[GSA].failure.reason, 'no-author-or-sign-in');
  }
  const home = liveHome.replace('<body>', '<body><input type="password">');
  const { ctx } = setup({ [GSA]: { home } }, { [GSA]: {} });
  assert.equal(await readSite(ctx, GSA), null);
});

const POF = 'pof.peerx-press.org';
const desktopTask = (label, form) => `<tr class="ndt_task"><td></td><td>
  <a class="ndt_task_link" href="/cgi-bin/main.plex?form_type=${form}">${label}</a></td></tr>`;
const desktopHome = page(`<div id="ejp-desktop-container"><table class="desktop-table">
  <tbody class="desktop-section" role="author">
    <tr class="dt_heading_row"><td colspan="2"><span class="TITLE">Author Tasks</span></td></tr>
    ${desktopTask('Submit Manuscript', 'submit_ms')}
    ${desktopTask('Live Manuscripts (1)', 'ndt_folder&stage=live')}
    ${desktopTask('Completed Manuscripts (0)', 'ndt_folder&stage=done')}
  </tbody>
  <tbody class="desktop-section" role="reviewer"><tr><td><span class="TITLE">Reviewer Tasks</span></td></tr>
    ${desktopTask('Live Manuscripts (4)', 'ndt_folder&stage=review')}</tbody>
  <tbody class="desktop-section" role="general">${desktopTask('Completed Manuscripts (2)', 'ndt_folder&stage=other')}</tbody>
</table></div>`);
const desktopList = page(`<table class="folder_table"><thead><tr><th>Tracking #</th><th>Title</th></tr></thead>
  <tbody><tr><td><a href="/cgi-bin/main.plex?form_type=view_ms&ms_id=1">EX-001</a></td><td>Example</td></tr></tbody></table>`);

test('eJP desktop：只跟作者区有计数的稿件任务，排除操作、跨站和普通链接', () => {
  const home = desktopHome.replace('(0)', '(3)').replace('</tbody>', `
    ${desktopTask('More Manuscripts', 'other_list')}
    ${desktopTask('Withdraw Manuscripts (2)', 'withdraw_ms')}
    ${desktopTask('Live Manuscripts (2)', 'ndt_folder').replace('/cgi-bin', 'https://other.example/cgi-bin')}
    <tr><td><a href="/cgi-bin/main.plex?form_type=help">Live Manuscripts (2)</a></td></tr></tbody>`);
  const p = EXTRACTORS.pxpPage(parseHTML(home).document, pxpHome(GSA));
  assert.equal(p.author, true);
  const folder = `https://${GSA}/cgi-bin/main.plex?form_type=ndt_folder&stage=`;
  assert.deepEqual(p.folderCount, { [folder + 'live']: 1, [folder + 'done']: 3 });
});

test('eJP desktop：标题变动仍按作者角色进入列表和详情，跳过零篇文件夹', async () => {
  const { ctx } = setup({}, { [GSA]: {} });
  const calls = [];
  const pages = { home: desktopHome.replace('Author Tasks', 'Author Tasks (1)'), ndt_folder: desktopList, view_ms: DETAIL };
  const result = await readSite(ctx, GSA, async (url) => {
    const params = new URL(url).searchParams;
    const form = params.get('form_type');
    calls.push(params.get('stage') || form);
    return { url, ok: true, text: pages[form] };
  });
  assert.deepEqual(calls, ['home', 'live', 'view_ms']);
  assert.deepEqual(result.items.map((i) => i.status), ['Under Review']);
});

test('eJP desktop：审稿区的作者标题不能覆盖角色，登录页不跟任务链接', () => {
  const parse = (html) => EXTRACTORS.pxpPage(parseHTML(html).document, pxpHome(POF));
  const p = parse(desktopHome.replace('role="author"', 'role="reviewer"'));
  assert.equal(p.author, false);
  assert.deepEqual(p.folders, []);
  const login = parse(desktopHome.replace('<body>', '<body><input type="password">'));
  assert.equal(login.login, true);
  assert.deepEqual(login.folders, []);
});

test('eJP desktop：未识别的非空列表保留列表骨架和脱敏字段，不报零篇', async () => {
  const { ctx, state } = setup({}, { [GSA]: {} });
  for (const logout of ['', LOGOUT]) {
    const list = page(`${logout}<table><tr><th>Current Step</th><th>Private Name</th></tr><tr><td>EX-001</td></tr></table>`);
    await assert.rejects(readSite(ctx, GSA, async (url) => ({ url, ok: true, text: url === pxpHome(GSA) ? desktopHome : list })), { code: 'parse-error' });
    const failure = state().sites[GSA].failure;
    assert.equal(failure.form, 'ndt_folder');
    assert.equal(failure.reason, logout ? 'listed-but-empty' : 'no-submission-markers');
    assert.deepEqual(failure.labels, ['Current Step', '[text]']);
    assert.match(failure.outline, /table[\s\S]*th/);
    assert.doesNotMatch(JSON.stringify(failure), /Private|EX-001/);
  }
});

test('eJP 站名：迁移已存的工作页标题和稿号，保留正常刊名及查询状态', () => {
  const sites = { [A]: { journal: 'Draft --WORKON--', count: 2 }, [POF]: { journal: 'XYZ28-AR-QA2030-12345' },
    [S]: { journal: 'M123456' }, [GSA]: { journal: 'Earth-Science Reviews' } };
  assert.equal(migrateEjp({}, {}, { sites }), true);
  assert.deepEqual(sites[A], { journal: A, count: 2 });
  assert.deepEqual([sites[POF].journal, sites[S].journal, sites[GSA].journal], [POF, S, 'Earth-Science Reviews']);
  assert.equal(migrateEjp({}, {}, { sites }), false);
});

test('eJP 站名：首页的工作页标题不能覆盖正确刊名，成功查询可修正旧站名和本轮日志', async () => {
  const pages = { [A]: { home: page(LOGOUT).replace('Journal', 'EX-12345 --WORKON--') },
    [POF]: { home: page(LOGOUT).replace('Journal', 'Example Physics') } };
  const { ctx, state } = setup(pages, { [A]: { journal: 'Example Journal' }, [POF]: { journal: 'EX-12345' } });
  const logs = [];
  ctx.log = (msg) => logs.push(msg);
  await aip.run(ctx);
  assert.deepEqual([state().sites[A].journal, state().sites[POF].journal], ['Example Journal', 'Example Physics']);
  assert.doesNotMatch(logs.join(' '), /WORKON|EX-12345/);
});

const taskRows = (role, count) => `<tr><td colspan="2"><font>${role} Tasks</font></td></tr>
  <tr><td></td><td><font><a href="cgi-bin/main.plex?form_type=dt_folder&folder=${role}">Live Manuscripts (${count})</a></font></td></tr>`;
const mixedHome = page(`${LOGOUT}<table><tbody><tr><td><div><table>
  <tbody>${taskRows('Reviewer', 3)}</tbody>
  <tbody>${taskRows('Author', 1)}</tbody>
  <tbody>${taskRows('Editor', 2)}</tbody>
</table></div></td></tr></tbody></table>`);

test('AIP：同表三个 tbody 中只读 font 标题对应的作者文件夹和计数', () => {
  const p = EXTRACTORS.pxpPage(parseHTML(mixedHome).document, pxpHome(POF));
  const folder = `https://${POF}/cgi-bin/main.plex?form_type=dt_folder&folder=Author`;
  assert.deepEqual({ author: p.author, signedIn: p.signedIn }, { author: true, signedIn: true });
  assert.deepEqual(p.folders, [folder]);
  assert.deepEqual(p.folderCount, { [folder]: 1 });
});

test('AIP：同表三个 tbody 只请求作者文件夹和对应稿件', async () => {
  const { ctx } = setup({}, { [POF]: {} });
  const calls = [];
  const result = await readSite(ctx, POF, async (url) => {
    const params = new URL(url).searchParams;
    const form = params.get('form_type');
    calls.push(params.get('folder') || form);
    return { url, status: 200, ok: true, text: { home: mixedHome, dt_folder: HOME, view_ms: DETAIL }[form] };
  });
  assert.deepEqual(calls, ['home', 'Author', 'view_ms']);
  assert.deepEqual(result.items.map((i) => i.manuscriptId), ['JAP26-AR-00001']);
});

test('AIP：作者 tbody 直接列稿件时只读该分区，审稿区的标识优先于文字', () => {
  const grid = (role, id) => `<tbody><tr><th colspan="2">${role} Tasks</th></tr>
    <tr><th>Manuscript #</th><th>Current Stage</th></tr><tr><td>${id}</td><td>Under Review</td></tr></tbody>`;
  const html = page(`<table>${grid('Author', 'A-1')}${grid('Reviewer', 'R-1')}</table>`);
  const parse = (body) => EXTRACTORS.pxpPage(parseHTML(body).document, pxpHome(POF));
  assert.deepEqual(parse(html).rows.map((r) => r.id), ['A-1']);
  assert.equal(parse(html.replace('<tbody>', '<tbody id="reviewer-contents">')).author, false);
});

test('AIP：同一 tbody 混有作者和审稿任务时拒绝读取，失败日志只列固定角色标题', async () => {
  const home = page(`${LOGOUT}<table>
    <tbody>${taskRows('Author', 1)}${taskRows('Reviewer', 3)}</tbody>
    <tbody>${taskRows('Editor', 2)}<tr><td>Referee Tasks: Private Title</td></tr></tbody>
  </table>`);
  const { ctx, state } = setup({ [POF]: { home } }, { [POF]: {} });
  const logs = [];
  ctx.log = (msg) => logs.push(msg);
  await assert.rejects(readSite(ctx, POF), { code: 'parse-error' });
  assert.equal(state().sites[POF].failure.reason, 'no-author-or-sign-in');
  assert.match(logs[0], /reason=no-author-or-sign-in roles=Author Tasks,Reviewer Tasks,Editor Tasks$/);
  assert.doesNotMatch(logs.join(' '), /Private|Referee|Manuscripts|folder=/);
});

test('同一轮查询各刊独立记状态，单行复查只触及该行，保留其他期刊的失败', async () => {
  const pages = { [A]: { home: HOME, detail: DETAIL }, [S]: { home: page('<main>Closed</main>') }, [PNAS]: { home: LOGIN } };
  const { ctx, state } = setup(pages, { [A]: { journal: 'JAP' }, [S]: { journal: 'SIMAX' }, [PNAS]: { journal: 'PNAS', okAt: 1 } });
  await aip.run(ctx);
  assert.equal(state().sites[A].check.status, 'ok');
  assert.equal(state().sites[S].check.status, 'parse-error');
  assert.equal(state().sites[PNAS].check.status, 'need-human');
  const failure = state().sites[S].check;
  ctx.ejpSites = new Set([PNAS]);
  pages[PNAS].home = page('<div id="author-contents"></div>');
  assert.deepEqual((await aip.run(ctx)).items, []);
  assert.equal(state().sites[PNAS].check.status, 'ok');
  assert.deepEqual(state().expired, []);
  assert.deepEqual(state().sites[S].check, failure);
});

test('AIP：只打开过登录页的期刊不提示过期，也不算查询成功', async () => {
  const { ctx, state } = setup({ [A]: { home: LOGIN } }, { [A]: { journal: 'JAP' } });
  await assert.rejects(aip.run(ctx), (e) => e.code === 'need-human' && /请登录一次你投稿的/.test(e.message));
  assert.deepEqual(state().expired, []);
  assert.equal(state().sites[A].okAt, undefined);
});

test('AIP：一本正常、一本登录过期 → 正常的照常更新，过期的记进 expired，不算警告', async () => {
  const { ctx, state } = setup({ [A]: { home: HOME, detail: DETAIL }, [B_]: { home: LOGIN } }, { [A]: { journal: 'JAP' }, [B_]: { journal: 'APL', okAt: 1 } });
  const r = await aip.run(ctx);
  assert.deepEqual(r.items.map((i) => i.key), ['aip:JAP26-AR-00001']);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(state().expired, [B_]);
  assert.ok(state().sites[A].okAt > 1);
});

test('AIP：全部过期 → 需要登录；出错的期刊保留上次的过期标记', async () => {
  const { ctx, state } = setup({ [A]: { home: LOGIN }, [B_]: { home: '', status: 503 } }, { [A]: { journal: 'JAP', okAt: 1 }, [B_]: { journal: 'APL', okAt: 1 } });
  state().expired = [B_];
  await assert.rejects(aip.run(ctx), (e) => e.code === 'error' && /APL/.test(e.message)); // 有出错的：报出错
  assert.deepEqual(state().expired.sort(), [B_, A].sort());
});

test('AIP：页面认不出来 → 保留「改版」类型', async () => {
  const { ctx } = setup({ [A]: { home: page('<p>maintenance</p>') } }, { [A]: { journal: 'JAP', okAt: 1 } });
  await assert.rejects(aip.run(ctx), (e) => e.code === 'parse-error' && /JAP/.test(e.message));
});

test('eJournalPress：不同期刊各记最近一次失败的页面和判断，不存文字、属性或会话参数', async () => {
  const site = 'demo.msubmit.net';
  const hidden = '<button id="Jane" name="jane@example.org"><jane-doe>Secret title under review</jane-doe></button>';
  const pages = {
    [site]: { home: page(hidden + Array.from({ length: 900 }, (_, i) => `<div class="c${i}"><b>Jane</b></div>`).join('')) },
    [A]: { home: page('<main>Closed</main>') },
  };
  const { ctx, state } = setup(pages, { [site]: { journal: 'Demo' }, [A]: { journal: 'JAP' } });
  const logs = [];
  ctx.log = (msg) => logs.push(msg);
  await assert.rejects(aip.run(ctx), { code: 'parse-error', message: /^Demo：没有认出作者稿件␞Demo: Could not read author submissions$/ });
  const first = state().sites[site].failure;
  assert.equal(first.form, 'home');
  assert.equal(first.reason, 'no-author-or-sign-in');
  assert.match(first.outline, /^body\n  button/);
  assert.ok(first.outline.length <= 8000);
  assert.doesNotMatch(JSON.stringify(first), /Jane|Secret|example|review|c123/i);
  pages[site] = { home: HOME, detail: page(LOGOUT + '<section>' + hidden + '</section>') };
  await assert.rejects(aip.run(ctx), { code: 'parse-error' });
  const last = state().sites[site].failure;
  assert.equal(last.form, 'view_ms');
  assert.equal(last.reason, 'missing-detail-status');
  assert.match(last.outline, /section/);
  assert.match(state().sites[A].failure.outline, /main/);
  assert.match(logs.join(' '), /form_type=view_ms .*reason=missing-detail-status/);
  assert.doesNotMatch(JSON.stringify([state(), logs]), /Jane|Secret|example|review|c123|ms_id|form_type=logout|请在作者页/i);
});

test('AIP：查询中途作废（断开）→ 不再请求，也不改状态', async () => {
  let calls = 0;
  const { ctx, state } = setup({ [A]: { home: HOME, detail: DETAIL } }, { [A]: { journal: 'JAP', okAt: 1 } }, { alive: () => calls++ < 1 });
  const before = state();
  assert.deepEqual(await aip.run(ctx), { items: [] });
  assert.equal(state(), before);
});

test('AIP：已连接但还没有期刊时不查询', async () => {
  assert.equal(await aip.enabled({ getState: async () => ({ connected: true, sites: {} }) }), false);
  assert.equal(await aip.enabled({ getState: async () => ({ connected: true, sites: { [A]: {} } }) }), true);
});

test('AIP：登录过期、有账号 → 在标签页里登录后重读这本期刊', async () => {
  const pages = { [A]: { home: LOGIN, detail: DETAIL } };
  const { ctx, state } = setup(pages, { [A]: { journal: 'JAP', okAt: 1 } });
  let opts = null;
  ctx.getCred = async () => ({ username: 'u' });
  ctx.signIn = async (o) => {
    opts = o;
    pages[A].home = HOME; // 标签页里登录成功
    return o.check();
  };
  const r = await aip.run(ctx);
  assert.equal(opts.credId, `aip:${A}`); // 这本期刊的账号，没有时 vault 回退到默认的 aip
  assert.ok(opts.ready({ page: { kind: 'other' } }, { url: `https://${A}/cgi-bin/main.plex` }));
  assert.ok(!opts.ready({ page: { kind: 'login' } }, { url: `https://${A}/cgi-bin/main.plex` }));
  assert.deepEqual(r.items.map((i) => i.key), ['aip:JAP26-AR-00001']);
  assert.deepEqual(state().expired, []);
});

test('AIP：一本期刊密码被拒 → 照查其他期刊，下一轮不再拿这个密码试它；刚加入、有账号的期刊也自动登录', async () => {
  const pages = { [A]: { home: LOGIN }, [B_]: { home: LOGIN, detail: DETAIL } };
  const { ctx, state } = setup(pages, { [A]: { journal: 'JAP', okAt: 1 }, [B_]: { journal: 'APL', okAt: 1 } });
  const tried = [];
  ctx.getCred = async (id) => ({ id, username: 'u', savedAt: 1 });
  ctx.signIn = async (o) => {
    tried.push(o.label);
    if (o.url.includes(A)) throw Object.assign(new Error('rejected'), { code: 'auth-rejected' });
    pages[B_].home = HOME; // APL 用它自己的账号登上了
    return true;
  };
  const r = await aip.run(ctx);
  assert.equal(r.items.length, 1);
  assert.equal(r.warnings.length, 1);
  assert.ok(state().rejected[A]);
  assert.equal(state().sites[A].check.status, 'auth-rejected');
  assert.equal(state().sites[B_].check.status, 'ok');
  await aip.run(ctx);
  assert.equal(tried.filter((x) => x === 'JAP').length, 1); // 换密码之前不再试
  const fresh = setup({ [A]: { home: LOGIN } }, { [A]: { journal: 'JAP' } });
  fresh.ctx.getCred = ctx.getCred;
  fresh.ctx.signIn = ctx.signIn;
  await assert.rejects(aip.run(fresh.ctx), (e) => e.code === 'auth-rejected');
  assert.equal(tried.length, 3);
});

test('SIAM：和 AIP 一起查；没允许访问的期刊只提示，不影响别的期刊', async () => {
  const S = 'simax.siam.org';
  const { ctx } = setup({ [A]: { home: HOME, detail: DETAIL }, [S]: { home: HOME, detail: DETAIL.replace('JAP26-AR-00001', 'M200046') } }, { [A]: { journal: 'JAP' }, [S]: { journal: 'SIMAX' } });
  assert.deepEqual((await aip.run(ctx)).items.map((i) => i.key).sort(), ['aip:JAP26-AR-00001', 'aip:M200046']);
  const contains = chrome.permissions.contains;
  chrome.permissions.contains = async ({ origins }) => !origins[0].includes('siam');
  try {
    const r = await aip.run(ctx);
    assert.deepEqual(r.items.map((i) => i.key), ['aip:JAP26-AR-00001']);
    assert.match(r.warnings[0], /simax\.siam\.org/);
  } finally {
    chrome.permissions.contains = contains;
  }
});

const CF = '<html><head><title>Just a moment...</title></head><body><script>window._cf_chl_opt={}</script></body></html>';

function waitingForSiam(pages, sites) {
  const { ctx, state } = setup({ [S]: { home: LOGIN }, ...pages }, { [S]: { journal: 'SIMAX', okAt: 1 }, ...sites });
  const opened = [];
  ctx.getCred = async () => ({ username: 'u' });
  ctx.signIn = async ({ site }) => {
    opened.push(site);
    throw needHuman('请完成验证', { tabId: 20 });
  };
  return { ctx, state, opened };
}

test('AIP：SIAM 保留标签页等验证时仍在后台读取 PNAS，返回稿件和验证标签页', async () => {
  const { ctx, state, opened } = waitingForSiam(
    { [PNAS]: { home: HOME, detail: DETAIL.replace('JAP26-AR-00001', 'PNAS-1') } },
    { [PNAS]: { journal: 'PNAS' } },
  );
  const r = await aip.run(ctx);
  assert.deepEqual(r.items.map((i) => i.key), ['aip:www.pnascentral.org:PNAS-1']);
  assert.deepEqual(state().verify, [S]);
  assert.equal(r.attention.code, 'need-human');
  assert.equal(r.attention.tabId, 20);
  assert.match(r.warnings[0], /SIMAX/);
  assert.deepEqual(opened, [S]);
});

test('AIP：SIAM 保留标签页后，后续登录页和人机验证页分别记为过期和待验证，不再打开标签页也不算成功', async (t) => {
  const { ctx, state, opened } = waitingForSiam(
    { [PNAS]: { home: LOGIN }, [A]: { home: CF, status: 403 } },
    { [PNAS]: { journal: 'PNAS', okAt: 1 }, [A]: { journal: 'JAP' } },
  );
  mockWorkerTab(t, 10, {
    onCreate: ({ url }) => {
      opened.push(new URL(url).hostname);
      throw new Error('不该打开验证标签页');
    },
  });
  await assert.rejects(aip.run(ctx), (e) => e.code === 'need-human' && e.tabId === 20);
  assert.deepEqual(state().expired, [PNAS]);
  assert.deepEqual(state().verify, [S, A]);
  assert.deepEqual(opened, [S]);
});

test('SIAM：后台请求返回人机验证页 → 在后台标签页里过验证后逐页打开读稿件', async (t) => {
  const S = 'simax.siam.org';
  const { ctx, state } = setup({ [A]: { home: HOME, detail: DETAIL }, [S]: { home: CF, status: 403 } }, { [A]: { journal: 'JAP' }, [S]: { journal: 'SIMAX', okAt: 1 } });
  ctx.platform = 'aip';
  // 标签页：先是人机验证的中转页（between），过了验证跳回主页；之后每次打开新页面，页面脚本报告并交回 HTML
  let url = `https://${S}/cgi-bin/main.plex?form_type=home&__cf_chl_rt_tk=x`;
  const closed = [];
  mockWorkerTab(t, 10, {
    onCreate: ({ active }) => {
      assert.equal(active, false);
      setTimeout(() => onWorkerPage(10, { kind: 'between', url }), 1);
      setTimeout(() => {
        url = `https://${S}/cgi-bin/main.plex?form_type=home`;
        onWorkerPage(10, { kind: 'other', url });
      }, 5);
    },
    remove: async (id) => closed.push(id),
    get: async () => ({ status: 'complete', url }),
    update: async (_tab, o) => {
      url = o.url;
      setTimeout(() => onWorkerPage(10, { kind: 'other', url }), 1);
    },
    sendMessage: async (_tab, msg) => {
      assert.equal(msg.type, 'tracker:html');
      const detail = new URL(url).searchParams.get('form_type') === 'view_ms';
      return { url, html: detail ? DETAIL.replace('JAP26-AR-00001', 'M200046') : HOME };
    },
  });
  const r = await aip.run(ctx);
  assert.deepEqual(r.items.map((i) => i.key).sort(), ['aip:JAP26-AR-00001', 'aip:M200046']);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(closed, [10]);
  assert.deepEqual(state().verify, []);
  assert.ok(state().sites[S].okAt > 1);
});

test('SIAM：登录过期、没有能用的密码（被拒过）→ 不填表，借浏览器里的 ORCID 登录后重读', async () => {
  const S = 'simax.siam.org';
  const pages = { [S]: { home: LOGIN, detail: DETAIL } };
  const { ctx, state } = setup(pages, { [S]: { journal: 'SIMAX', okAt: 1 } });
  ctx.getCred = async (id) => (id === `aip:${S}` ? { id, savedAt: 5, username: 'u', password: 'p' } : null);
  state().rejected = { [S]: `aip:${S}@5` };
  let opts = null;
  ctx.signIn = async (o) => {
    opts = o;
    pages[S].home = HOME; // ORCID 还登着：跳回期刊，已登录
    return o.check();
  };
  const r = await aip.run(ctx);
  assert.equal(opts.credId, null);
  assert.equal(opts.url, `https://${S}/cgi-bin/main.plex?form_type=sso_site_redirect&site_nm=orcid`);
  assert.deepEqual(r.items.map((i) => i.key), ['aip:JAP26-AR-00001']);
  assert.deepEqual(state().expired, []);
});

test('SIAM：没有期刊密码、有 ORCID 账号 → 用 ORCID 账号登录（不用你在 SIAM 上用过 ORCID 的记号）', async () => {
  const S = 'simax.siam.org';
  const pages = { [S]: { home: LOGIN, detail: DETAIL } };
  const { ctx } = setup(pages, { [S]: { journal: 'SIMAX', okAt: 1 } });
  ctx.getCred = async (id) => (id === 'orcid' ? { id, savedAt: 7, username: 'me@x.org', password: 'p' } : null);
  let opts = null;
  ctx.signIn = async (o) => {
    opts = o;
    pages[S].home = HOME;
    return o.check();
  };
  await aip.run(ctx);
  assert.equal(opts.credId, 'orcid');
  assert.equal(opts.orcid, `aip:${S}`);
  assert.equal(opts.url, `https://${S}/cgi-bin/main.plex?form_type=sso_site_redirect&site_nm=orcid`);
});

test('SIAM：ORCID 密码被拒过、还没更新 → 只借现成的 ORCID 登录，不再填表', async () => {
  const S = 'simax.siam.org';
  const { ctx, state } = setup({ [S]: { home: LOGIN } }, { [S]: { journal: 'SIMAX', okAt: 1 } });
  ctx.getCred = async (id) => (id === 'orcid' ? { id, savedAt: 7, username: 'me@x.org', password: 'p' } : null);
  state().rejected = 'orcid@7'; // 测试里所有状态共用一份：这里当作 state:orcid
  let opts = null;
  ctx.signIn = async (o) => ((opts = o), null);
  await assert.rejects(aip.run(ctx), (e) => e.code === 'need-human');
  assert.equal(opts.credId, null);
  assert.equal(opts.orcid, `aip:${S}`);
});

test('AIP：没有密码时不去试 ORCID（只在 SIAM 上核实过），按登录过期处理', async () => {
  const { ctx, state } = setup({ [A]: { home: LOGIN } }, { [A]: { journal: 'JAP', okAt: 1 } });
  ctx.signIn = async () => assert.fail('不该打开登录标签页');
  await assert.rejects(aip.run(ctx), (e) => e.code === 'need-human');
  assert.deepEqual(state().expired, [A]);
});

// SIAM 投出的稿件在「Live Manuscripts (1)」文件夹里，文件夹和状态页照 2026-12 用户截图模拟
// 照用户截图：Detailed Status Information，竖排的字段表，Current Stage 是链接，下面还有阶段历史表
const STATUS_DETAILS = page(`${LOGOUT}<h3>Detailed Status Information</h3><table>
  <tr><th>Manuscript #</th><td>M7001</td></tr><tr><th>Current Revision #</th><td>0</td></tr>
  <tr><th>Submission Date</th><td>2026-11-17 10:26:00</td></tr>
  <tr><th><a href="cgi-bin/main.plex?form_type=display_stage_help">Current Stage</a></th><td>In Review</td></tr>
  <tr><th>Title</th><td>Synthetic Title</td></tr><tr><th>Manuscript Type</th><td>Research Article</td></tr></table>
  <table><tr><th>Stage</th><th>Start Date</th></tr><tr><td>In Review</td><td>2026-11-18</td></tr>
  <tr><td>Preliminary Manuscript Data Submitted</td><td>2026-11-17</td></tr></table>`);
function siam(folderBody, { base = '<base href="https://simax.siam.org/">' } = {}) {
  const seen = [];
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    seen.push(u.pathname + u.search);
    const form = u.searchParams.get('form_type');
    const body = form === 'view_ms' ? (u.searchParams.get('ms_id') === '7001' ? DETAIL : page(LOGOUT))
      : form === 'status_details' ? STATUS_DETAILS
      : form === 'ndt_folder' ? `<html><head><title>SIMAX</title>${base}</head><body>${LOGOUT}${folderBody}</body></html>`
      : page(`${LOGOUT}<a href="cgi-bin/main.plex?form_type=submit_ms_splash&j_id=7">Submit Manuscript</a><a href="cgi-bin/main.plex?form_type=ndt_folder&j_id=7&folder_id=1">Live Manuscripts (1)</a>`);
    return response(url, 200, body);
  };
  const logs = [];
  let state = { connected: true, sites: { [S]: { journal: 'SIMAX' } }, expired: [] };
  const ctx = {
    request, alive: () => true, log: (m, level) => logs.push([level, m]), getCred: async () => null,
    getState: async () => state, updateState: async (fn) => (state = fn(state)),
    extract: async (name, html, url) => EXTRACTORS[name](parseHTML(html).document, url),
  };
  globalThis.chrome = { permissions: { contains: async () => true } };
  return { ctx, seen, logs };
}

test('SIAM：「Live Manuscripts」里只有 Check Status（status_details）链接 → 打开它读状态', async () => {
  const { ctx, seen } = siam('<h3>Live Manuscripts</h3><a href="cgi-bin/main.plex?form_type=status_details&j_id=7&ms_id=7001&ms_rev_no=0&ms_id_key=k1">Check Status # M7001 33 days</a>');
  const r = await aip.run(ctx);
  assert.deepEqual(r.items.map((i) => [i.key, i.status]), [['aip:M7001', 'In Review']]);
  assert.ok(seen.some((x) => /form_type=status_details&j_id=7&ms_id=7001&ms_rev_no=0&ms_id_key=k1/.test(x)));
});

test('SIAM：文件夹写着 (1) 却一篇也没认出来 → 报改版并把链接种类写进日志，不算 0 篇', async () => {
  const { ctx, logs } = siam('<div>M7001 In Review <span>Check Status</span></div>');
  await assert.rejects(aip.run(ctx), (e) => e.code === 'parse-error' && /没认出来/.test(e.message));
  const shape = logs.find(([level, m]) => level === 'error' && m.startsWith(S));
  assert.ok(shape && /ndt_folder/.test(shape[1]) && !/M7001/.test(shape[1]), shape?.[1]);
});

test('SIMAX 跨轮保留本人验证标签页，另一本已登录的期刊仍可成功，读成功后清除验证', async (t) => {
  const old = { storage: chrome.storage, tabs: chrome.tabs };
  t.after(() => Object.assign(chrome, old));
  chrome.storage = { session: { get: async () => ({ handed: { 10: { site: S, platform: 'aip' } } }) } };
  chrome.tabs = { get: async () => ({ id: 10, windowId: 20, url: pxpHome(S) }) };
  const pages = { [S]: { home: CF, status: 403 }, [A]: { home: HOME, detail: DETAIL }, [PNAS]: { home: LOGIN } };
  const { ctx, state } = setup(pages, {
    [S]: { okAt: 1, journal: 'SIMAX', check: { tabId: 10, status: 'need-human', message: 'SIMAX：请完成验证' } },
    [A]: {}, [PNAS]: { okAt: 1 },
  });
  ctx.signIn = async () => assert.fail('已有本人验证标签页时不应再次登录');
  ctx.getCred = async () => assert.fail('不读取另一个账号');
  for (const page of [{ home: CF, status: 403 }, { home: LOGIN }]) {
    pages[S] = page;
    const result = await aip.run(ctx);
    assert.equal(result.attention.tabId, 10);
    assert.ok(result.warnings.length);
    assert.deepEqual(result.items.map((i) => i.key), ['aip:JAP26-AR-00001']);
    assert.deepEqual(state().verify, [S]);
    assert.deepEqual(state().expired, [PNAS]);
  }
  pages[S] = { home: HOME, detail: DETAIL.replace('JAP26-AR-00001', 'SIMAX-1') };
  ctx.ejpSites = new Set([S]);
  const result = await aip.run(ctx);
  assert.equal(result.attention, undefined);
  assert.deepEqual(state().verify, []);
  assert.deepEqual(state().expired, [PNAS]);
  assert.equal(state().sites[S].check.tabId, undefined);
});

// 结构照 2026-12 真实的 jap.peerx-press.org 页面（<base> 加相对链接、详情页的 th/td 表格），内容虚构
const pxp = (body) => parseHTML(`<html><head><title>Journal of Applied Physics</title><base href="https://jap.peerx-press.org/"></head><body>${body}</body></html>`).document;
const PXP_URL = 'https://jap.peerx-press.org/cgi-bin/main.plex?form_type=home';

test('AIP：作者主页给出稿件链接和稿件文件夹，不碰投稿、退出等链接', () => {
  const p = pxpPage(pxp(`
    <a href="cgi-bin/main.plex?form_type=submit_ms_check_pending&j_id=13">Submit Manuscript</a>
    <a href="cgi-bin/main.plex?form_type=display_auth_instructions&j_id=13">How to Submit</a>
    <a href="cgi-bin/main.plex?form_type=browse_mss&j_id=13&ms_id_key=k1">Live Manuscripts (1)</a>
    <a href="cgi-bin/main.plex?form_type=view_ms&j_id=13&ms_id=101&ms_rev_no=0&ms_id_key=k2"># JAP26-AR-00001 - A Synthetic Paper</a>
    <a href="cgi-bin/main.plex?form_type=view_ms&j_id=13&ms_id=101&ms_rev_no=0&ms_id_key=k3">again</a>
    <a href="/cgi-bin/main.plex?form_type=logout">Log Out</a>
    <a href="cgi-bin/main.plex?form_type=prod_status">Check Production Status of Accepted Manuscripts</a>
    <a href="cgi-bin/main.plex?form_type=browse_submitted&j_id=13">Submitted Manuscripts (2)</a>
    <a href="cgi-bin/main.plex?form_type=delete_ms&j_id=13">Delete Manuscripts</a>
    <a href="https://evil.example.com/cgi-bin/main.plex?form_type=view_ms&ms_id=999">Other Manuscripts</a>
    <a href="?form_type=view_ms&ms_id=102">relative to base</a>
    <a href="cgi-bin/main.plex?form_type=archive_mss&j_id=13">Archive Manuscripts</a>
    <a href="cgi-bin/main.plex?form_type=ms_actions&ms_id=101">Manuscripts actions</a>
    <a href="cgi-bin/main.plex?form_type=ms_actions&ms_id=">Manuscripts actions (empty id)</a>`), PXP_URL);
  assert.equal(p.login, false);
  assert.equal(p.signedIn, true);
  assert.equal(p.journal, 'Journal of Applied Physics');
  // 别的网站的链接、<base> 指向网站根时不在 main.plex 下的相对链接都不跟
  assert.deepEqual(p.manuscripts, [{ msId: '101', url: 'https://jap.peerx-press.org/cgi-bin/main.plex?form_type=view_ms&j_id=13&ms_id=101&ms_rev_no=0&ms_id_key=k2' }]);
  assert.deepEqual(p.folders, ['https://jap.peerx-press.org/cgi-bin/main.plex?form_type=browse_mss&j_id=13&ms_id_key=k1', 'https://jap.peerx-press.org/cgi-bin/main.plex?form_type=browse_submitted&j_id=13']);
  assert.equal(p.detail, null);
  const login = pxpPage(pxp('<form><input name="login"><input type="password" name="password"></form>'), PXP_URL);
  assert.equal(login.login, true);
  assert.equal(login.signedIn, false);
  // 没有 <base> 时，?form_type=… 相对于当前的 main.plex
  const noBase = pxpPage(parseHTML('<html><body><a href="?form_type=view_ms&ms_id=7">x</a></body></html>').document, PXP_URL);
  assert.deepEqual(noBase.manuscripts.map((m) => m.msId), ['7']);
});

const pxpDetail = (extra = '') => pxp(`<table>
  <tr><th>Manuscript #</th><td>JAP26-AR-00001&nbsp;</td></tr>
  <tr><th>Journal</th><td>Journal of Applied Physics</td></tr>
  <tr><th>Current Revision #</th><td>1</td></tr>
  <tr><th>Submission Date</th><td>04-Dec-2026  23:50:30&nbsp;<strong>Days Since Original Submission: 3</strong></td></tr>
  <tr><th><a href="cgi-bin/main.plex?form_type=status_details&ms_id=101">Current Stage</a></th><td>Under Review &nbsp;<b><font>Days in Folder: 2</font></b></td></tr>
  <tr><th>Title</th><td><b>Days</b> of <b>k</b>-space</td></tr></table>${extra}`);

test('AIP：稿件详情页 → 稿件，草稿不追踪', () => {
  const d = pxpPage(pxpDetail(), PXP_URL).detail;
  assert.deepEqual(d, { id: 'JAP26-AR-00001', title: 'Days of k-space', journal: 'Journal of Applied Physics', status: 'Under Review', submitted: '04-Dec-2026 23:50:30', revision: '1', draft: false });
  const it = aipItem(d, 'jap.peerx-press.org', 'Journal of Applied Physics');
  assert.equal(it.key, 'aip:JAP26-AR-00001');
  assert.equal(it.venue, 'Journal of Applied Physics');
  assert.equal(new Date(it.submittedAt).getDate(), 4);
  assert.equal(it.url, PXP_URL);
  assert.equal(stageOf(it.status), 'reviewing');
  const draft = pxpPage(pxpDetail('<a href="cgi-bin/main.plex?form_type=continue_halted_submission&ms_id=101">Continue Partial Submission</a>'), PXP_URL).detail;
  assert.equal(draft.draft, true);
  assert.equal(aipItem(draft, 'jap.peerx-press.org'), null);
  // 不是草稿却没有稿件号：报改版，不静默丢掉
  assert.throws(() => aipItem({ ...d, id: null }, 'jap.peerx-press.org'), (e) => e.code === 'parse-error');
  // 列头表（<th>Title</th><th>…</th>）不算字段
  const withHeader = pxpPage(pxp(`<table><tr><th>Title</th><th>Status</th></tr></table>${pxpDetail().body.innerHTML}`), PXP_URL).detail;
  assert.equal(withHeader.title, 'Days of k-space');
});

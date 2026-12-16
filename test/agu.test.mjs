// 公开 GEMS 入口，登录后页面按同系统的 AIP 样本和 eJP 作者指南模拟，不含真实投稿数据。
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import './fake.mjs';
import web from '../adapters/web.js';
import { AGU_HOME, AGU_ORIGIN, readAgu } from '../lib/agu.js';
import { EXTRACTORS } from '../lib/extract.js';

const site = 'advances-submit.agu.org';
const page = (body) => `<html><head><base href="/"><title>AGU Advances</title></head><body>${body}</body></html>`;
const link = (form, text) => `<a href="cgi-bin/main.plex?form_type=${form}">${text}</a>`;
const author = (html) => page(`<div id="author-contents">${html}</div>`);
const folder = link('dt_folder&folder=live', 'Live Manuscripts (1)');
const view = link('view_ms&ms_id=123', 'Check Status');
const grid = (id) => `<table><tr><th>Manuscript #</th><th>Current Stage</th></tr>
  <tr><td>${id}</td><td>Under Review</td></tr></table>`;
const detail = (stage) => page(`<table>
  <tr><th>Manuscript #</th><td>2026AV000001</td></tr>
  <tr><th>Current Stage</th><td>${stage}<b>Days in Folder: 3</b></td></tr>
  <tr><th>Title</th><td>Synthetic Example</td></tr>
  <tr><th>Submission Date</th><td>01-Dec-2026</td></tr></table>`);
const parse = (html, url = AGU_HOME) => EXTRACTORS.aguPage(parseHTML(html).document, url);

function setup(pages) {
  const calls = [];
  let state = { pages: { [site]: { site, journal: 'AGU Advances', url: AGU_HOME, more: [AGU_HOME + '&old=1'], count: 3, lastOkAt: 1 } } };
  const ctx = {
    alive: () => true,
    log: () => {},
    getState: async () => state,
    updateState: async (fn) => (state = fn(state)),
    request: async (url) => {
      calls.push(url);
      const text = pages[new URL(url).searchParams.get('form_type')];
      assert.ok(text, url);
      return { url, text, ok: true, status: 200 };
    },
    extract: async (name, html, url) => EXTRACTORS[name](parseHTML(html).document, url),
  };
  return { ctx, calls, state: () => state.pages[site] };
}

test('GEMS 混合工作台只读作者区，不跟操作、空目录、跨站和其他角色链接', () => {
  const p = parse(page(`<div id="reviewer-contents"><h2>Reviewer Tasks</h2>${grid('R-1')}${link('view_ms&ms_id=99', 'Review')}</div>
    <div id="author-contents">${folder}${view}${grid('A-1')}
    ${link('dt_folder&folder=empty', 'Live Manuscripts (0)')}${link('dt_folder&folder=draft', 'Partial Manuscripts (1)')}
    ${link('withdraw_ms', 'Manuscripts')}${link('view_ms&ms_id=2&form_type=delete', 'Check Status')}
    <a href="https://other.example/cgi-bin/main.plex?form_type=view_ms&ms_id=3">Check Status</a></div>`));
  assert.deepEqual(p.manuscripts.map((m) => m.msId), ['123']);
  assert.deepEqual(p.folders, [AGU_ORIGIN + '/cgi-bin/main.plex?form_type=dt_folder&folder=live']);
  assert.deepEqual(p.rows.map((r) => r.id), ['A-1']);
});

test('GEMS 后台从固定主页进入作者文件夹，详情去重并忽略动态天数', async () => {
  const { ctx, calls, state } = setup({ home: author(folder + view), dt_folder: page(view), view_ms: detail('Under Review') });
  const result = await web.run(ctx);
  assert.deepEqual(result.warnings, []);
  assert.equal(calls.length, 3);
  assert.equal(calls[0], AGU_HOME);
  assert.equal(state().count, 1);
  const [it] = result.items;
  assert.equal(it.key, 'web:advances-submit.agu.org:2026AV000001');
  assert.equal(it.title, 'Synthetic Example');
  assert.equal(it.status, 'Under Review');
  assert.equal(it.submittedAt, new Date(2026, 11, 1).getTime());
  assert.equal(it.url, AGU_HOME);
});

test('GEMS 详情登录过期不覆盖已有计数和成功时间', async () => {
  const { ctx, state } = setup({ home: author(view), view_ms: page('<input type="password">') });
  assert.equal((await web.run(ctx)).checked, false);
  assert.equal(state().status, 'expired');
  assert.equal(state().lastOkAt, 1);
  assert.equal(state().count, 3);
});

test('GEMS 编辑工作台、结构不明、空文件夹都不能当成成功查询', async () => {
  for (const home of [page('<h1>Editor Tasks</h1>' + view), page(view), author(folder)]) {
    const { ctx } = setup({ home, dt_folder: page('maintenance') });
    await assert.rejects(readAgu(ctx), /GEMS/);
  }
});

test('GEMS 过滤未投出的草稿，保留作者区横向表格里的正式稿', async () => {
  const { ctx } = setup({ home: author(view + grid('A-2')), view_ms: detail('Preliminary') + link('continue_halted_submission', 'Continue Partial Submission') });
  assert.deepEqual((await readAgu(ctx)).rows.map((r) => r.id), ['A-2']);
});

test('GEMS 中途断开后不再打开详情', async () => {
  const { ctx, calls } = setup({ home: author(view) });
  ctx.alive = () => !calls.length;
  await assert.rejects(readAgu(ctx), /cancelled/);
  assert.deepEqual(calls, [AGU_HOME]);
});

test('GEMS 按 Author Tasks 表头识别独立分区，不采集混杂角色的表格或误跳转的审稿页', () => {
  const task = (label, body) => `<tr><th>${label}</th><td>${body}</td></tr>`;
  const mine = task('Author Tasks', folder);
  const other = task('Reviewer Tasks', view);
  assert.equal(parse(page(`<table>${mine}</table><table>${other}</table>`)).folders.length, 1);
  assert.equal(parse(page(`<table>${mine}${other}</table>`)).author, false);
  const redirected = parse(page(`<div id="reviewer-contents">${view}</div>`), AGU_HOME.replace('home', 'dt_folder'));
  assert.deepEqual(redirected.manuscripts, []);
});

test('GEMS 详情页同时有审稿区时只读作者区的稿件', () => {
  const box = (id, stage) => `<table><tr><th>Manuscript #</th><td>${id}</td></tr><tr><th>Current Stage</th><td>${stage}</td></tr></table>`;
  const p = parse(page(`<div id="reviewer-contents">${box('R-1', 'Under Review')}</div><div id="author-contents">${box('A-1', 'With Editor')}</div>`), AGU_HOME.replace('home', 'view_ms&ms_id=1'));
  assert.equal(p.detail.id, 'A-1');
  assert.equal(p.detail.status, 'With Editor');
});

test('GEMS 文件夹跳到 h4 标题的审稿页不导入', () => {
  const p = parse(page(`<h4>Reviewer Tasks</h4>${grid('R-1')}`), AGU_HOME.replace('home', 'dt_folder'));
  assert.deepEqual(p.rows, []);
});

test('GEMS 请求被同站跳到别的页面时不当作原页面', async () => {
  const { ctx } = setup({ home: author(view), view_ms: detail('Under Review') });
  const request = ctx.request;
  ctx.request = async (url) => ({ ...(await request(url)), url: url.includes('view_ms') ? AGU_HOME.replace('home', 'editor_home') : url });
  await assert.rejects(readAgu(ctx), /GEMS/);
});

test('GEMS 旧版作者分区本身就是稿件表格时照常读出', () => {
  const p = parse(page(`<table><tr><th colspan="2">Author Tasks</th></tr><tr><th>Manuscript #</th><th>Current Stage</th></tr><tr><td>2026AV000009</td><td>Under Review</td></tr></table>`));
  assert.equal(p.author, true);
  assert.deepEqual(p.rows.map((r) => r.id), ['2026AV000009']);
});

test('GEMS 空文件夹跳过，详情页没有的字段保留表格里的', async () => {
  const row = `<table><tr><th>Manuscript #</th><th>Title</th><th>Current Stage</th></tr><tr><td>2026AV000001</td><td>From Grid</td><td>Under Review</td></tr></table>`;
  const bare = page(`<table><tr><th>Manuscript #</th><td>2026AV000001</td></tr><tr><th>Current Stage</th><td>Accepted</td></tr></table>`);
  const { ctx } = setup({ home: author(folder + view + row), dt_folder: page(''), view_ms: bare });
  const [r] = (await readAgu(ctx)).rows;
  assert.equal(r.status, 'Accepted');
  assert.equal(r.title, 'From Grid');
});

test('GEMS 403 页面带登录框按登录过期处理', async () => {
  const { ctx } = setup({ home: page('<input type="password">') });
  const request = ctx.request;
  ctx.request = async (url) => ({ ...(await request(url)), ok: false, status: 403 });
  assert.equal((await readAgu(ctx)).login, true);
});

test('GEMS 详情页是 Reviewer Dashboard 时不导入，即使有作者导航', () => {
  const p = parse(page(`<div id="author-contents">nav</div><h1>Reviewer Dashboard</h1><table><tr><th>Manuscript #</th><td>R-1</td></tr><tr><th>Current Stage</th><td>Accepted</td></tr></table>`), AGU_HOME.replace('home', 'view_ms&ms_id=1'));
  assert.equal(p.detail, null);
});

test('GEMS 详情跳到另一篇稿件、空正文的文件夹都不出错导入', async () => {
  const { ctx } = setup({ home: author(view), view_ms: detail('Under Review') });
  const request = ctx.request;
  ctx.request = async (url) => ({ ...(await request(url)), url: url.replace('ms_id=123', 'ms_id=222') });
  await assert.rejects(readAgu(ctx), /GEMS/);
  const empty = setup({ home: author(folder + grid('A-1')), dt_folder: ' ' });
  const request2 = empty.ctx.request;
  empty.ctx.request = async (url) => ({ ...(await request2(url)), text: url.includes('dt_folder') ? '' : (await request2(url)).text });
  const r = await readAgu(empty.ctx);
  assert.deepEqual(r.rows.map((x) => x.id), ['A-1']);
  assert.equal(r.truncated, true);
});

test('GEMS 详情确认是草稿时去掉表格里的同一篇，别篇的继续投稿链接不算', async () => {
  const draftDetail = detail('Preliminary') + link('continue_halted_submission&ms_id=123', 'Continue');
  const { ctx } = setup({ home: author(view + grid('2026AV000001')), view_ms: draftDetail });
  await assert.rejects(readAgu(ctx), /GEMS/); // 只剩草稿，一篇都没有
  const other = parse(detail('Under Review') + link('continue_halted_submission&ms_id=456', 'Continue'), AGU_HOME.replace('home', 'view_ms&ms_id=123'));
  assert.equal(other.draft, false);
  assert.equal(other.detail.status, 'Under Review');
});

test('GEMS 多张表格逐项合并，空字段不覆盖', async () => {
  const full = `<table><tr><th>Manuscript #</th><th>Title</th><th>Current Stage</th></tr><tr><td>2026AV000001</td><td>From Home</td><td>Under Review</td></tr></table>`;
  const { ctx } = setup({ home: author(folder + full), dt_folder: page(grid('2026AV000001')) });
  const [r] = (await readAgu(ctx)).rows;
  assert.equal(r.title, 'From Home');
});

test('GEMS 后台刷新把旧记录的地址换成固定首页', async () => {
  const { ctx, state } = setup({ home: author(grid('A-1')) });
  await web.run(ctx);
  assert.equal(state().url, AGU_HOME);
  assert.deepEqual(state().more, []);
});

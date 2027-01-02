// 本机样本只放 test/fixtures.local。PaperPlaza 和 TCCT 总是先跑合成页面，有样本再额外核对。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseHTML } from 'linkedom';
import { s1Page, ppPage, tcctAuthor, tcctConfids, pxpPage } from '../lib/extract.js';

const DIR = new URL('./fixtures.local/', import.meta.url);
const has = (f) => fs.existsSync(new URL(f, DIR));
const load = (f) => parseHTML(fs.readFileSync(new URL(f, DIR), 'utf8')).document;
function samples(...files) {
  const missing = files.filter(file => !has(file));
  return { skip: missing.length ? '缺少本机样本：' + missing.join('、') : false };
}
// 样本里的真实稿件号、日期、标题只放在本地的 expect.json，不进仓库
const E = has('expect.json') ? JSON.parse(fs.readFileSync(new URL('expect.json', DIR), 'utf8')) : {};
const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

test('ScholarOne T-ASE 看板读出在审稿件、编辑角色和决定队列', samples('scholarone-t-ase-dashboard.html', 'expect.json'), () => {
  const p = s1Page(load('scholarone-t-ase-dashboard.html'), 'https://mc.manuscriptcentral.com/t-ase');
  assert.equal(p.kind, 'dashboard');
  assert.ok(p.roleId);
  assert.equal(p.journal, 'IEEE Transactions on Automation Science and Engineering');
  const r = p.rows.find((x) => x.id === E.tase_id);
  assert.ok(r, JSON.stringify(p.rows));
  assert.equal(r.status, 'Under Review');
  assert.match(r.title, new RegExp(`${esc(E.tase_title_end)}$`));
  assert.deepEqual(r.people.map((x) => x.role), ['ED', 'EIC', 'EA']);
  assert.equal(r.submitted, E.tase_submitted);
  assert.ok(p.queues.some((q) => /Decisions/.test(q.name)), JSON.stringify(p.queues));
});

test('ScholarOne TII 看板从录用状态提取决定日期', samples('scholarone-tii-dashboard.html', 'expect.json'), () => {
  const p = s1Page(load('scholarone-tii-dashboard.html'), 'https://mc.manuscriptcentral.com/tii');
  assert.equal(p.kind, 'dashboard');
  const r = p.rows.find((x) => x.id === E.tii_id);
  assert.match(r.status, new RegExp(`^Accept \\(${esc(E.tii_decision)}\\)`));
  assert.equal(r.decisioned, E.tii_decision);
  assert.ok(p.rows.length >= 5);
});

test('ScholarOne 登录页保留表单字段和本刊提交地址', samples('scholarone-login.html'), () => {
  const p = s1Page(load('scholarone-login.html'), 'https://mc.manuscriptcentral.com/t-ase');
  assert.equal(p.kind, 'login');
  assert.match(p.loginAction, /^xik_/);
  assert.equal(p.homePage, 'HOME');
  const names = p.pairs.map(([k]) => k);
  for (const k of ['USERID', 'PASSWORD', 'NEXT_PAGE', 'XIK_TAGACT']) assert.ok(names.includes(k), k);
  assert.equal(p.action, 'https://mc.manuscriptcentral.com/t-ase');
});

const synthetic = body => parseHTML('<html><body>' + body + '</body></html>').document;
const withLocal = (doc, file) => has(file) ? [doc, load(file)] : [doc];
const journal = 'https://ifac-sms.org/journals/automatica/scripts/login.pl';
const conference = 'https://ifac-sms.org/conferences/scripts/start.pl';

test('PaperPlaza 工作区读出稿号、状态、收稿日期和标题', () => {
  const doc = synthetic(`<table><tr><th>Submission number</th><th>Status</th><th>Title</th><th>First received</th></tr>
    <tr><td>DEMO-7</td><td>Under Review</td><td>Demo paper</td><td value="2026-01-02">Jan 2</td></tr></table>`);
  const { rows } = ppPage(doc, journal);
  assert.deepEqual(rows.map(r => [r.id, r.status, r.received, r.title]), [['DEMO-7', 'Under Review', '2026-01-02', 'Demo paper']]);
  if (!has('paperplaza-workspace-http.html') || !has('expect.json')) return;
  const p = ppPage(load('paperplaza-workspace-http.html'), journal);
  assert.deepEqual(p.rows.map((r) => [r.id, r.status, r.received]), [E.pp_row]);
  assert.match(p.rows[0].title, new RegExp(`^${esc(E.pp_title_start)}`));
});

test('PaperPlaza 期刊首页与会议登录页的命令格式不同', () => {
  const home = synthetic(`<button onclick="command('AccessAuthorspace')">Author</button>`);
  const login = synthetic(`<form action="login.pl"><input name="LoginId"><input type="password"></form>
    <script>Command.value = commandValue + '.x'</script>`);
  for (const doc of withLocal(home, 'paperplaza-automatica-home.html')) {
    const p = ppPage(doc, journal);
    assert.equal(p.commandSuffix, '');
    assert.ok(p.commands.includes('AccessAuthorspace'));
  }
  for (const doc of withLocal(login, 'paperplaza-login.html')) {
    const p = ppPage(doc, conference);
    assert.equal(p.commandSuffix, '.x');
    assert.ok(p.hasPassword);
    assert.equal(p.action, 'https://ifac-sms.org/conferences/scripts/login.pl');
    assert.ok(p.pairs.some(([k]) => k === 'LoginId'));
  }
});

test('TCCT 作者工作区识别会议并读出稿号、状态和标题', () => {
  const url = 'https://cms.amss.ac.cn/author.php?confid=171';
  const doc = synthetic(`<div class="bkHeader"><b>DEMO 2027</b></div><h3>示例会议</h3>
    <table><tr><th>投稿编号</th><th>基本信息</th><th>当前状态</th></tr>
    <tr><td>12</td><td>题目：示例论文 作者：甲</td><td>审稿中</td></tr></table>`);
  const demo = tcctAuthor(doc, url);
  assert.deepEqual([demo.loggedIn, demo.confShort, demo.confName], [true, 'DEMO 2027', '示例会议']);
  assert.deepEqual(demo.rows.map(r => [r.id, r.status, r.title]), [['12', '审稿中', '示例论文']]);
  if (!has('tcct-author.raw') || !has('expect.json')) return;
  const p = tcctAuthor(load('tcct-author.raw'), url);
  assert.equal(p.loggedIn, true);
  assert.equal(p.confShort, 'CCDC 2027');
  assert.match(p.confName, /中国控制与决策会议/);
  assert.deepEqual(p.rows.map((r) => [r.id, r.status]).sort(), E.tcct_rows);
  assert.match(p.rows.find((r) => r.id === E.tcct_title_id).title, new RegExp(`^${esc(E.tcct_title_start)}`));
});

test('TCCT 从会议列表提取多个会议编号并包含目标会议', () => {
  const doc = synthetic([3, 171, 3, 'bad'].map(id => `<a href="author.php?confid=${id}">会议</a>`).join(''));
  assert.deepEqual(tcctConfids(doc), [171, 3]);
  if (!has('tcct-default.html')) return;
  const ids = tcctConfids(load('tcct-default.html'));
  assert.ok(ids.includes(171) && ids.length > 5);
});

// AIP（jap.peerx-press.org）：2026-12 真实账号的主页、草稿详情页、登录页
const AIP_HOME = 'https://jap.peerx-press.org/cgi-bin/main.plex?form_type=home';

test('AIP 主页仅有草稿时读出详情链接和刊名', samples('aip/home-draft.html'), () => {
  const p = pxpPage(load('aip/home-draft.html'), AIP_HOME);
  assert.equal(p.login, false);
  assert.equal(p.signedIn, true);
  assert.equal(p.journal, 'Journal of Applied Physics');
  assert.equal(p.manuscripts.length, 1);
  assert.match(p.manuscripts[0].url, /^https:\/\/jap\.peerx-press\.org\/cgi-bin\/main\.plex\?form_type=view_ms&/);
  assert.deepEqual(p.folders, []);
});

test('AIP 详情页识别草稿、刊名、日期和登录态', samples('aip/view-ms-draft.html'), () => {
  const { detail: d, signedIn } = pxpPage(load('aip/view-ms-draft.html'), AIP_HOME);
  assert.equal(d.status, 'Preliminary Manuscript Data Submitted');
  assert.equal(d.journal, 'Journal of Applied Physics');
  assert.match(d.submitted, /^\d{2}-[A-Z][a-z]{2}-\d{4} \d{2}:\d{2}:\d{2}$/);
  assert.equal(d.draft, true);
  assert.equal(signedIn, true);
});

test('AIP 登录页标为未登录', samples('aip/login.html'), () => {
  const p = pxpPage(load('aip/login.html'), AIP_HOME);
  assert.equal(p.login, true);
  assert.equal(p.signedIn, false);
});

// SIAM（simax.siam.org）：2026-12 真实账号的空主页、草稿主页、草稿详情页、登录页，和 AIP 同一套 eJournalPress
const SIAM_HOME = 'https://simax.siam.org/cgi-bin/main.plex?form_type=home';

test('SIAM 主页区分空列表和单条草稿链接', samples('siam/home-empty.html', 'siam/home-draft.html'), () => {
  assert.deepEqual(pxpPage(load('siam/home-empty.html'), SIAM_HOME).manuscripts, []);
  const p = pxpPage(load('siam/home-draft.html'), SIAM_HOME);
  assert.equal(p.signedIn, true);
  assert.equal(p.login, false);
  assert.equal(p.journal, 'SIAM Journal on Matrix Analysis and Applications');
  assert.equal(p.manuscripts.length, 1);
  assert.match(p.manuscripts[0].url, /^https:\/\/simax\.siam\.org\/cgi-bin\/main\.plex\?form_type=view_ms&/);
});

test('SIAM 详情页识别草稿和日期，登录页标为未登录', samples('siam/view-ms-draft.html', 'siam/login.html'), async () => {
  const { parseDate } = await import('../lib/normalize.js');
  const d = pxpPage(load('siam/view-ms-draft.html'), SIAM_HOME).detail;
  assert.match(d.id, /^M\d+$/);
  assert.equal(d.status, 'Preliminary Manuscript Data Submitted');
  assert.equal(d.draft, true);
  assert.ok(parseDate(d.submitted) > Date.UTC(2026, 0, 1), d.submitted);
  const login = pxpPage(load('siam/login.html'), SIAM_HOME);
  assert.equal(login.login, true);
  assert.equal(login.signedIn, false);
});

// Wiley：2026-12 真实账号的 cards 接口（一份草稿）
test('Wiley cards：草稿不追踪', samples('wiley/cards-draft.json'), async () => {
  const { wileyItems } = await import('../adapters/wiley.js');
  const j = JSON.parse(fs.readFileSync(new URL('wiley/cards-draft.json', DIR), 'utf8'));
  assert.equal(j.content.length, 1);
  assert.deepEqual(wileyItems(j), []);
});

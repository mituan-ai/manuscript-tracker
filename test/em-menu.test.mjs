import test from 'node:test';
import assert from 'node:assert/strict';
import { publisherOfPage } from '../lib/hosts.js';
import { parseHTML } from 'linkedom';
import { mockWorkerTab } from './helpers/fake.mjs';
import web from '../adapters/web.js';
import { EXTRACTORS } from '../lib/extract.js';
import { siteOf, scanPage } from '../lib/scan.js';
import { problems } from '../lib/view.js';
import { loc, pair } from '../lib/i18n.js';

const root = 'https://www.editorialmanager.com/DemoJ/';
const menu = 'AuthorMainMenu.aspx';
const shell = '<input type="hidden" name="menu_author" value="AuthorMainMenu.aspx"><iframe id="content"></iframe>';
const folders = (active, decided) => '<h1>Author Main Menu</h1>' +
  `<a href="active.asp">Submissions Being Processed (${active})</a>` +
  `<a href="decided.asp">Submissions with a Decision</a><span class="count">(${decided})</span>`;
const list = (status) => '<table><tr><th>Manuscript ID</th><th>Status</th></tr>' +
  (status ? `<tr><td>DJ-12</td><td>${status}</td></tr>` : '') + '</table>';

function fixture(t, { url = root + 'Default.aspx', more = [], expired = false, html, settings }) {
  t.mock.method(globalThis, 'setTimeout', (fn) => setImmediate(fn));
  const site = siteOf(url);
  let state = { pages: { [site]: { site, url, journal: 'Demo', more } } };
  const events = [];
  const ctx = {
    settings, alive: () => true,
    log() {}, getState: async () => state, updateState: async (fn) => { state = fn(state); },
    extract: async (name, body, url) => EXTRACTORS[name](parseHTML('<html><body>' + body + '</body></html>').document, url),
    request: async (url) => {
      const path = url.startsWith(root) ? url.slice(root.length) : url;
      if (url.endsWith('/login.asp')) return { ok: true, url, text: '<input id="hdnUseIdentityLogin" value="True">' };
      events.push(path);
      if (expired) return { ok: true, url, text: '<input type="password">' };
      const text = html[path] ?? (/^default2?\.aspx/i.test(path) ? shell : undefined);
      if (text == null) throw new Error('HTTP 410');
      return { ok: true, url, ...(typeof text === 'string' ? { text } : text) };
    },
    getCred: async () => null,
    signIn: async () => { events.push('renew'); expired = false; return true; },
  };
  return async () => {
    events.length = 0;
    const result = await web.run(ctx);
    return { ...result, events: [...events], page: state.pages[site] };
  };
}

test('经典 EM 只读两个审稿列表，按表头取在审日期和异步邀请，审稿行不算投稿', async t => {
  const current = 'reviewer_current.asp', invitations = root + 'Reviewer_NewInvitations.aspx';
  const site = siteOf(root), stored = { settings: { reviews: true } };
  chrome.storage = { local: { get: async () => stored, set: async patch => Object.assign(stored, patch) } };
  const html = {
    [menu]: '<h1>Reviewer Main Menu</h1>' + list('Submitted'),
    [current]: `<table id="datatable"><thead><tr><th>Date<br>Review<br>Due</th><th>Action</th><th>Manuscript<br>Number</th></tr></thead>
      <tbody><tr><td>Jan 17, 2027</td><td><button>Submit</button></td><td>DJ-26-1111R1</td></tr></tbody></table>`,
  };
  const run = fixture(t, { html, settings: stored.settings });
  const opened = [], closed = [];
  let url = invitations, reads = 0, empty = false;
  mockWorkerTab(t, 47, { onCreate: opts => opened.push(opts), get: async () => ({ url, status: 'complete' }), remove: async id => closed.push(id) });
  const grid = `<div class="fg-fixed-data"><table><thead><tr><th>Action</th></tr></thead></table></div>
    <div class="fg-nonfixed-data"><table class="fg-cols-table"><thead><tr><th>Article Title</th><th>Manuscript Number</th></tr></thead></table>
    <table class="fg-rows-table"><tbody><tr><td>Private title</td><td>DJ-26-2222R2</td></tr></tbody></table></div>`;
  chrome.scripting = { executeScript: async ({ func, args }) => {
    const { document } = parseHTML('<html><body><div id="PnlGridSection"><div class="loading"></div>' +
      '<div class="fg-empty-bar"></div>' + (empty ? '' : grid) + '</div></body></html>');
    document.URL = url;
    document.querySelector('.loading').getClientRects = () => ++reads === 1 ? [{}] : [];
    document.querySelector('.fg-empty-bar').getClientRects = () => reads === 1 || empty ? [{}] : [];
    return [{ result: func(...args, document) }];
  } };
  t.after(() => { delete chrome.scripting; delete chrome.storage; });
  const result = await run();
  assert.deepEqual(result.events, [menu, current]);
  assert.deepEqual([result.items, result.warnings, result.page.status, result.page.count], [[], [], 'review-only', undefined]);
  assert.equal(result.page.lastOkAt, undefined);
  assert.equal(result.skipped, true);
  assert.deepEqual(opened, [{ windowId: 1, url: invitations, active: false }]);
  assert.deepEqual([reads, closed], [2, [47]]);
  const previous = stored.reviews[site];
  assert.deepEqual(previous.tasks, [
    { id: 'DJ-26-1111R1', journal: 'Demo', invited: false, revision: true, due: +new Date(2027, 0, 17), url: root + current },
    { id: 'DJ-26-2222R2', journal: 'Demo', invited: true, revision: true, due: null, url: invitations },
  ]);
  html[menu] = folders(0, 0);
  html[current] = 'There are no documents currently assigned to you for review.';
  url = root + 'login.asp';
  assert.deepEqual((await run()).warnings, []);
  assert.deepEqual(closed, [47, 47]);
  assert.deepEqual(stored.reviews[site], previous);
  html[current] = '<form><input type=password></form>';
  assert.equal((await run()).page.status, 'ok');
  assert.deepEqual(stored.reviews[site], previous);
  html[current] = 'There are no documents currently assigned to you for review.';
  url = invitations;
  empty = true;
  await run();
  assert.deepEqual(stored.reviews[site].tasks, []);
  stored.settings.reviews = false;
  assert.deepEqual((await run()).events, [menu]);
});

test('经典 EM 作者菜单要求登录时仍可用同刊审稿会话，两个队列读完才确认', async t => {
  const stored = { settings: { reviews: true } };
  chrome.storage = { local: { get: async () => stored, set: async patch => Object.assign(stored, patch) } };
  mockWorkerTab(t, 49, { get: async () => ({ url: root + 'Reviewer_NewInvitations.aspx', status: 'complete' }) });
  chrome.scripting = { executeScript: async () => [{ result: [] }] };
  t.after(() => { delete chrome.scripting; delete chrome.storage; });
  const current = 'reviewer_current.asp';
  const html = { [menu]: '<input type=password>', [current]: 'There are no documents currently assigned to you for review.' };
  const run = fixture(t, { settings: stored.settings, html });
  const result = await run();
  assert.deepEqual(result.events, [menu, current]);
  assert.equal(result.page.status, 'review-only');
  assert.equal(result.page.count, undefined);
  assert.deepEqual(stored.reviews[siteOf(root)].tasks, []);
  const empty = html[current];
  html[current] = '<input type=password>';
  assert.deepEqual((await run()).events, [menu, current], '纯审稿账号过期不尝试作者续登');
  html[current] = empty;
  html[menu] = folders(1, 0);
  html['active.asp'] = list('Submitted');
  const author = await run();
  assert.equal(author.page.count, 1);
  html[menu] = '<input type=password>';
  chrome.scripting.executeScript = async () => [{ result: [{ id: 'INV-2' }] }];
  const mixed = await run();
  assert.equal(mixed.checked, false);
  assert.equal(mixed.page.status, 'expired');
  assert.match(mixed.page.message, /作者/);
  assert.deepEqual([mixed.page.count, mixed.page.lastOkAt], [1, author.page.lastOkAt]);
  assert.deepEqual(stored.reviews[siteOf(root)].tasks.map(r => r.id), ['INV-2']);
  html[menu] = folders(0, 0);
  const restored = await run();
  assert.deepEqual([restored.page.status, restored.page.message, restored.page.count], ['ok', null, 0]);
});

test('EM 审稿身份被作者菜单拒绝时提示切回 Author，保留计数和时间且不续登', async t => {
  const stored = { settings: { reviews: true } };
  chrome.storage = { local: { get: async () => stored, set: async patch => Object.assign(stored, patch) } };
  const invitations = root + 'Reviewer_NewInvitations.aspx';
  mockWorkerTab(t, 50, { get: async () => ({ url: invitations, status: 'complete' }) });
  chrome.scripting = { executeScript: async () => [{ result: [{ id: 'INV-3' }] }] };
  t.after(() => { delete chrome.scripting; delete chrome.storage; });
  const current = 'reviewer_current.asp';
  const html = { [menu]: folders(1, 0), 'active.asp': list('Submitted'),
    [current]: 'There are no documents currently assigned to you for review.' };
  const run = fixture(t, { settings: stored.settings, html });
  const author = await run();
  assert.equal(author.page.count, 1);
  delete stored.reviews;
  // 拒绝页也可能留有菜单数字，不能据此判断作者零篇。
  html[menu] = { url: root + 'Error.aspx?id=3', text: folders(0, 0) };
  const { page, checked, events } = await run();
  assert.deepEqual(events, [menu, current]);
  assert.deepEqual(stored.reviews[page.site].tasks.map(r => r.id), ['INV-3']);
  assert.deepEqual([checked, page.count, page.lastOkAt], [false, 1, author.page.lastOkAt]);
  const [zh, en] = pair(page.message);
  assert.match(zh, /审稿人.*切回 Author.*继续查询/);
  assert.match(en, /Reviewer.*Author.*resume/i);
  const [issue] = problems({ adapters: [web], platforms: {}, running: [], web: [page] });
  assert.equal(issue.detail, loc(page.message));
  assert.doesNotMatch(issue.title, /过期|expired/i);

  stored.settings.reviews = false;
  html[menu] = 'Security Warning: You must be logged in as an <b>author</b> to access the requested page.';
  const denied = await run();
  assert.deepEqual(denied.events, [menu]);
  assert.deepEqual([denied.page.message, denied.page.count, denied.page.lastOkAt], [page.message, 1, author.page.lastOkAt]);
  html[menu] = { url: root + 'Error.aspx?id=30', text: '<input type=password>' };
  assert.deepEqual((await run()).events, [menu, 'renew', menu]);
  html[menu] = folders(0, 0);
  const restored = await run();
  assert.deepEqual([restored.page.status, restored.page.message, restored.page.count], ['ok', null, 0]);
});

test('EM 邀请页跳到同刊外壳后等待邀请框架，忽略外壳和其他期刊的表格', async t => {
  const shellUrl = root + 'Default.aspx', invitations = root + 'Reviewer_NewInvitations.aspx';
  const stored = { settings: { reviews: true } }, targets = [];
  chrome.storage = { local: { get: async () => stored, set: async patch => Object.assign(stored, patch) } };
  mockWorkerTab(t, 48, { get: async () => ({ url: shellUrl, status: 'complete' }) });
  chrome.scripting = { executeScript: async ({ target, func, args }) => {
    targets.push(target);
    const frame = (url, id) => {
      const { document } = parseHTML(`<html><body><div class="fg-fixed-data">
        <table><thead><tr><th>Manuscript Number</th></tr></thead></table>
        <table class="fg-rows-table"><tbody><tr><td>${id}</td></tr></tbody></table></div></body></html>`);
      document.URL = url;
      return { result: func(...args, document) };
    };
    const frames = [frame(shellUrl, 'SHELL'), frame(invitations.replace('/DemoJ/', '/Other/'), 'OTHER')];
    if (targets.length === 2) frames.push(frame(invitations, 'DJ-26-1234'));
    return frames;
  } };
  t.after(() => { delete chrome.scripting; delete chrome.storage; });
  const run = fixture(t, { settings: stored.settings, html: {
    [menu]: folders(0, 0), 'reviewer_current.asp': 'There are no documents currently assigned to you for review.',
  } });
  await run();
  assert.deepEqual(targets, Array(2).fill({ tabId: 48, allFrames: true }));
  assert.deepEqual(stored.reviews[siteOf(root)].tasks.map(r => [r.id, r.url]), [['DJ-26-1234', invitations]]);
});

test('无 src 的经典 EM 外壳改从同刊作者菜单读取，保留刊代码大小写和原稿件链接', async (t) => {
  const url = root + 'Default.aspx?pg=home';
  const run = fixture(t, { url, html: { [menu]: folders(1, 0), 'active.asp': list('Under Review') } });
  const { items, events } = await run();
  assert.deepEqual(items.map((it) => [it.key, it.url]), [['web:editorialmanager.com/demoj:DJ-12', url]]);
  assert.deepEqual(events, [menu, 'active.asp']);
});

test('稿件从处理中转到已有决定后，按当轮菜单进入新文件夹', async (t) => {
  const html = { [menu]: folders(1, 0), 'active.asp': list('Under Review') };
  const run = fixture(t, { more: [root + 'active.asp'], html });
  const first = await run();
  assert.equal(first.items[0].status, 'Under Review');
  Object.assign(html, { [menu]: folders(0, 1), 'active.asp': list(), 'decided.asp': list('Accepted') });
  const next = await run();
  assert.equal(next.items[0]?.status, 'Accepted');
  assert.equal(next.items[0].key, first.items[0].key);
  assert.deepEqual(next.events, [menu, 'decided.asp']);
});

test('default2.aspx 对应的作者菜单全为零时算成功且不开登录窗口', async (t) => {
  const run = fixture(t, { url: root + 'default2.aspx', html: { [menu]: folders(0, 0) } });
  const { page, checked, events } = await run();
  assert.deepEqual([page.status, page.count, checked, events], ['ok', 0, true, [menu]]);
});

test('会话过期只续登一次，随后重读作者菜单和当前文件夹', async (t) => {
  const run = fixture(t, { expired: true, html: { [menu]: folders(0, 1), 'decided.asp': list('Rejected') } });
  const { page, items, events } = await run();
  assert.deepEqual([page.status, items[0]?.status], ['ok', 'Rejected']);
  assert.deepEqual(events, [menu, 'renew', menu, 'decided.asp']);
});

test('已存的旧文件夹失效也不影响可读菜单，不请求旧地址', async (t) => {
  const run = fixture(t, { more: [root + 'old.asp'], html: { [menu]: folders(1, 0), 'active.asp': list('Submitted') } });
  const { page, events, warnings } = await run();
  assert.deepEqual([page.status, page.count, warnings], ['ok', 1, []]);
  assert.deepEqual(events, [menu, 'active.asp']);
});

test('菜单有稿件但当前文件夹无法识别时，不重复登录或误报为零', async (t) => {
  const run = fixture(t, { url: root + menu, html: { [menu]: folders(1, 0), 'active.asp': '<h1>Unavailable</h1>' } });
  const { page, events, checked } = await run();
  assert.deepEqual([page.status, checked, events], ['error', false, [menu, 'active.asp']]);
});

test('作者菜单请求返回审稿人或编辑工作台时不收稿、不续登', async (t) => {
  for (const role of ['Reviewer', 'Editor']) {
    const run = fixture(t, { html: { [menu]: `<h1>${role} Main Menu</h1>` + list('Submitted') } });
    const { items, checked, events } = await run();
    assert.deepEqual([items, checked, events], [[], false, [menu]]);
  }
});

test('非 EM 网站仍读原地址和已存的其他列表', async (t) => {
  const url = 'https://journal.invalid/DemoJ/Default.aspx';
  const other = 'https://journal.invalid/DemoJ/other';
  const run = fixture(t, { url, more: [other], html: { [url]: shell, [other]: list('Submitted') } });
  const { items, page, events } = await run();
  assert.deepEqual([items[0]?.status, page.status, events], ['Submitted', 'ok', [url, other]]);
});

const doc = (body) => parseHTML(`<!doctype html><html><body>${body}</body></html>`).document;

test('Editorial Manager：外层页面跟进 iframe，菜单数字在旁边的 span 里，0 篇的文件夹不跟', () => {
  const outer = scanPage(doc('<iframe src="AuthorMainMenu.aspx?fromLogin=true&isOrcid=false"></iframe>'), 'https://www.editorialmanager.com/xyz/default2.aspx');
  assert.deepEqual(outer.frames, ['https://www.editorialmanager.com/xyz/AuthorMainMenu.aspx']);
  const menu = scanPage(
    doc(`<div><span>Submissions Being Processed</span><span class="count"> &nbsp;(0)</span></div>
      <div><a href="auth_compSubmissions.asp?currentPage=1">Submissions with a Decision</a><span class="count"> &nbsp;(2)</span></div>
      <div><a href="auth_incomplete.asp">Incomplete Submissions</a><span class="count"> (1)</span></div>`),
    'https://www.editorialmanager.com/xyz/AuthorMainMenu.aspx',
  );
  assert.equal(menu.menu, true);
  assert.deepEqual(menu.folders.map((f) => [f.name, f.count]), [['Submissions with a Decision', 2]]);
  const empty = scanPage(doc('<div><span>Submissions Being Processed</span><span class="count">(0)</span></div><div><span>Submissions with a Decision</span><span class="count">(0)</span></div>'), 'https://www.editorialmanager.com/xyz/AuthorMainMenu.aspx');
  assert.equal(empty.menu, true); // 没有稿件也不是「登录过期」
  assert.equal(empty.folders.length, 0);
});

test('Editorial Manager：文件夹页的稿件表', () => {
  const page = scanPage(
    doc(`<table id="datatable"><thead><tr><th>Action</th><th>Manuscript Number</th><th>Title</th><th>Authorship</th><th>Initial Date Submitted</th><th>Status Date</th><th>Current Status</th><th>Date Final Disposition Set</th><th>Final Disposition</th></tr></thead>
      <tbody><tr><td>Action Links</td><td>XYZ-D-26-00001</td><td>A Synthetic Title For Testing</td><td>Corresponding</td><td>Jul 26 2026</td><td>Aug 04 2026</td><td>Completed - Reject</td><td>Aug 04 2026</td><td>Reject</td></tr></tbody></table>`),
    'https://www.editorialmanager.com/xyz/auth_compSubmissions.asp?currentPage=1',
  );
  assert.equal(page.rows.length, 1);
  assert.equal(page.rows[0].id, 'XYZ-D-26-00001');
  assert.equal(page.rows[0].status, 'Completed - Reject');
});

test('Editorial Manager 页面识别出版社：只认出版社自己的网站，认不准就不猜', () => {
  assert.equal(publisherOfPage('<a href="https://www.elsevier.com/legal">Terms</a>'), 'elsevier');
  assert.equal(publisherOfPage('<img src="https://media.springernature.com/logo.png">'), 'springer-nature');
  assert.equal(publisherOfPage('<a href="https://www.biomedcentral.com/">BMC</a>'), 'springer-nature');
  assert.equal(publisherOfPage('<a href="https://www.ariessys.com/">Aries</a> <p>Elsevier</p>'), null); // 只是文字、Aries 链接
  assert.equal(publisherOfPage('<a href="https://www.elsevier.com/">x</a><a href="https://link.springer.com/">y</a>'), null);
  assert.equal(publisherOfPage('<a href="https://notelsevier.com.evil.org/">x</a>'), null);
  assert.equal(publisherOfPage('<a href="https://elsevier.com.evil.org/">x</a>'), null);
  assert.equal(publisherOfPage('<a href="https://www.nature.com-proxy.edu/">x</a>'), null);
  assert.equal(publisherOfPage('<a href="https://www.elsevier.com">x</a>'), 'elsevier');
  assert.equal(publisherOfPage(''), null);
});

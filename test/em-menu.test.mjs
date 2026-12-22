import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import './fake.mjs';
import web from '../adapters/web.js';
import { EXTRACTORS } from '../lib/extract.js';
import { siteOf } from '../lib/scan.js';

const root = 'https://www.editorialmanager.com/DemoJ/';
const menu = 'AuthorMainMenu.aspx';
const shell = '<input type="hidden" name="menu_author" value="AuthorMainMenu.aspx"><iframe id="content"></iframe>';
const folders = (active, decided) => '<h1>Author Main Menu</h1>' +
  `<a href="active.asp">Submissions Being Processed (${active})</a>` +
  `<a href="decided.asp">Submissions with a Decision</a><span class="count">(${decided})</span>`;
const list = (status) => '<table><tr><th>Manuscript ID</th><th>Status</th></tr>' +
  (status ? `<tr><td>DJ-12</td><td>${status}</td></tr>` : '') + '</table>';

function fixture(t, { url = root + 'Default.aspx', more = [], expired = false, html }) {
  t.mock.method(globalThis, 'setTimeout', (fn) => setImmediate(fn));
  const site = siteOf(url);
  let state = { pages: { [site]: { site, url, journal: 'Demo', more } } };
  const events = [];
  const ctx = {
    log() {}, getState: async () => state, updateState: async (fn) => { state = fn(state); },
    extract: async (name, body, url) => EXTRACTORS[name](parseHTML('<html><body>' + body + '</body></html>').document, url),
    request: async (url) => {
      const path = url.startsWith(root) ? url.slice(root.length) : url;
      if (url.endsWith('/login.asp')) return { ok: true, url, text: '<input id="hdnUseIdentityLogin" value="True">' };
      events.push(path);
      if (expired) return { ok: true, url, text: '<input type="password">' };
      const text = html[path] ?? (/^default2?\.aspx/i.test(path) ? shell : undefined);
      if (text == null) throw new Error('HTTP 410');
      return { ok: true, url, text };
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

// 用虚构页面验证三种读取路径共用的成功判定，不登录真实平台。
import test from 'node:test';
import assert from 'node:assert/strict';
import { s1SiteOf, parseS1Site, s1Url, s1Pattern, S1_SITE } from '../lib/hosts.js';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import { loginOwner } from '../lib/accounts.js';
import { applyResults } from '../lib/store.js';
import { s1Page } from '../lib/extract.js';
import { mockWorkerTab } from './helpers/fake.mjs';
import { ROTATION } from '../lib/rotation.js';
import { onWorkerPage } from '../lib/worker.js';
import scholarone, * as adapter from '../adapters/scholarone.js';

// 本文件只测当前会话的读取、续登和归属，多账号切换由 rotation.test.mjs 覆盖。
test.beforeEach((t) => {
  chrome.tabs = { query: async () => [] };
  const previous = ROTATION.scholarone;
  ROTATION.scholarone = false;
  t.after(() => { ROTATION.scholarone = previous; });
});

const dashboard = '<table id="authorDashboardQueue"><tr><td data-label="id">EX-1</td></tr></table>';

function siteContext({ manual = [], discovered = ['demo'], tokens = {}, account = false } = {}) {
  const state = { tokens }, logs = [], forms = [];
  return {
    settings: { scholaroneSites: manual }, logs, forms, state,
    getState: async (id) => id === 'rex' ? { sites: discovered } : state,
    updateState: async (fn) => Object.assign(state, fn(state)),
    getCred: async (id) => account ? { id, savedAt: 1, username: 'test', password: 'fake' } : null,
    alive: () => true, log: (msg, level) => logs.push({ msg, level }),
    extract: (_, html, url) => s1Page(parseHTML('<html><body>' + html + '</body></html>').document, url),
    async request(url, { form }) {
      forms.push(form);
      return { url, text: this.respond?.(form) ?? dashboard };
    },
  };
}

const login = (action = '/demo', error = '') => `<form action="${action}"><input name="USERID"><input type="password" name="PASSWORD">
  <script>var loginAction = 'xik_test'; var homePage = 'HOME';</script><div class="alert-error">${error}</div></form>`;

const authorMenu = `<form><input name="PAGE_NAME" value="AUTHOR_VIEW_MANUSCRIPTS">
  <input name="XIK_CUR_USER_ID" value="demo"><input name="XIK_CUR_ROLE_ID" value="r"></form>
  <a href="javascript:setDataAndNextPage('XIK_CUR_ROLE_ID','r','AUTHOR_VIEW_MANUSCRIPTS')">作者</a>`;
const queueLink = (n, name) => `<a href="javascript:setDataAndNextPage('MS_LIST_TO_DISPLAY','${n}','AUTHOR_VIEW_MANUSCRIPTS')">${name}</a>`;
const navigation = (queues = '') => authorMenu + '<div id="navigationDIV">' + queues +
  queueLink(7, '最近 5 封电子邮件') + queueLink(8, '开始新投稿') + '</div>';

test('ScholarOne 首屏跳过 draft 占位行，保留空状态的真实稿号', async () => {
  const ctx = siteContext({ tokens: { demo: { pairs: [], roleId: 'r' } } });
  ctx.respond = () => dashboard.replace('<tr>', '<tr><td data-label="id">draft</td><td data-label="status"></td><td data-label="submitted"></td></tr><tr>');
  const { items } = await scholarone.run(ctx);
  assert.deepEqual(items.map((it) => it.manuscriptId), ['EX-1']);
});

test('ScholarOne 中文看板只打开已提交和需要修改的稿件队列，跳过邮件和开始新投稿', async (t) => {
  t.mock.method(globalThis, 'setTimeout', (fn) => setImmediate(fn));
  const ctx = siteContext({ tokens: { demo: { pairs: [], roleId: 'r' } } });
  ctx.respond = (form) => {
    const queue = form.get('MS_LIST_TO_DISPLAY');
    if (!queue) return navigation(queueLink(1, '已提交的稿件') + queueLink(2, '需要修改的稿件')) + '<table id="authorDashboardQueue"></table>';
    return ['1', '2'].includes(queue) ? dashboard.replace('EX-1', 'EX-' + queue) : authorMenu;
  };
  const { items, warnings } = await scholarone.run(ctx);
  assert.deepEqual(ctx.forms.map((form) => form.get('MS_LIST_TO_DISPLAY')), [null, '1', '2']);
  assert.deepEqual(items.map((it) => it.manuscriptId), ['EX-1', 'EX-2']);
  assert.deepEqual(warnings, []);
  assert.ok(!ctx.logs.some((l) => l.level === 'error'));
});

test('ScholarOne 中文作者看板只有邮件和开始新投稿才可按空看板处理', () => {
  const { extract } = siteContext();
  const empty = extract('s1Page', navigation());
  assert.equal(empty.kind, 'dashboard');
  assert.deepEqual(empty.rows, []);
  assert.equal(extract('s1Page', navigation(queueLink(1, '已提交的稿件'))).kind, 'menu');
});

test('站点大小写混用只查询一次，升级保留最新令牌和门户缓存', async () => {
  const token = (at) => ({ at, pairs: [['PAGE_TOKEN', String(at)]], roleId: 'r' });
  const ctx = siteContext({ manual: ['Demo'], discovered: ['DEMO'], tokens: { DEMO: token(2), demo: token(1) } });
  ctx.credIds = async () => ['scholarone:DeMo'];
  assert.deepEqual(await adapter.scholaroneSites(ctx), ['demo']);
  const rex = { sites: ['DEMO'], siteNames: { DEMO: 'Example' }, siteOf: { J: { site: 'DEMO' } } };
  adapter.migrateS1({}, {}, {}, ctx.state, rex);
  assert.deepEqual(rex, { sites: ['demo'], siteNames: { demo: 'Example' }, siteOf: { J: { site: 'demo' } } });
  const result = await scholarone.run(ctx);
  assert.deepEqual(result.items.map((i) => i.key), ['scholarone:demo:EX-1']);
  assert.equal(ctx.forms.length, 1);
  assert.equal(ctx.forms[0].get('PAGE_TOKEN'), '2');
});

test('R2 Sage 从首页取登录页名，普通站、缺失和其他页面只请求 LOGIN', async (t) => {
  t.mock.method(globalThis, 'setTimeout', (fn) => setImmediate(fn));
  for (const [boot, expected] of [
    ['<input name="PAGE_NAME" value="SAGE_LOGIN">', 'SAGE_LOGIN'],
    ["<script>var AKA_PAGE_NAME='SAGE_LOGIN';</script>", 'SAGE_LOGIN'],
    ['<input name="PAGE_NAME" value="LOGIN">', 'LOGIN'],
    ['<input name="PAGE_NAME" value="OTHER_LOGIN">', 'LOGIN'],
    ['<input name="PAGE_NAME" value="HOME">', 'LOGIN'], ['', 'LOGIN'],
  ]) {
    const ctx = siteContext({ account: true });
    ctx.respond = (form) => !form ? '<form>' + boot + '</form>' : form.has('PASSWORD') ? dashboard : login();
    const r = await scholarone.run(ctx);
    assert.equal(ctx.forms[1].get('NEXT_PAGE'), expected);
    assert.equal(ctx.forms[2].get('NEXT_PAGE'), 'HOME');
    assert.equal(ctx.forms[2].get('PASSWORD'), 'fake');
    assert.equal(r.items[0].manuscriptId, 'EX-1');
  }
});

test('R2 Sage 不能把密码交给别的期刊，错密只停本刊', async (t) => {
  t.mock.method(globalThis, 'setTimeout', (fn) => setImmediate(fn));
  for (const wrongSite of [true, false]) {
    const ctx = siteContext({ account: true });
    ctx.respond = (form) => !form ? '<form><input name="PAGE_NAME" value="SAGE_LOGIN"></form>'
      : form.has('PASSWORD') ? login('/demo', 'Rejected') : login(wrongSite ? '/another' : '/demo');
    await assert.rejects(scholarone.run(ctx), wrongSite ? /拒绝/ : { code: 'auth-rejected' });
    assert.equal(ctx.forms[1].get('NEXT_PAGE'), 'SAGE_LOGIN');
    assert.equal(ctx.forms.length, wrongSite ? 2 : 3);
    assert.equal(ctx.state.rejected?.demo, wrongSite ? undefined : 'scholarone:demo@1');
  }
});

test('R2 自动发现且无账号令牌的期刊不报错，后来取得令牌即查询', async () => {
  const token = { pairs: [['X', '1']], roleId: 'r' };
  const ctx = siteContext({ tokens: { other: token } });
  const result = await scholarone.run(ctx);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.items.map((i) => i.site), ['other']);
  assert.ok(!ctx.logs.some((l) => l.level === 'error'));
  ctx.state.tokens = {};
  assert.equal(await scholarone.enabled(ctx), false);
  assert.deepEqual((await scholarone.run(ctx)).warnings || [], []);
  ctx.state.tokens.demo = token;
  assert.equal(await scholarone.enabled(ctx), true);
  assert.equal((await scholarone.run(ctx)).items[0].site, 'demo');
  ctx.respond = () => login();
  await assert.rejects(scholarone.run(ctx), { code: 'need-credential' });
  await assert.rejects(scholarone.run(siteContext({ manual: ['demo'] })), { code: 'need-credential' });
});

test('单刊账号不依赖 IEEE 发现，mc 访问受限时不请求，获准后读取作者中心', async (t) => {
  const ctx = siteContext({ discovered: [] });
  ctx.credIds = async () => ['scholarone:ttrb'];
  assert.equal(await scholarone.enabled(ctx), true);
  ctx.state.tokens.ttrb = { pairs: [['X', '1']], roleId: 'r' };
  let allowed = false;
  t.mock.method(chrome.permissions, 'contains', async ({ origins }) => {
    assert.deepEqual(origins, ['https://mc.manuscriptcentral.com/*']);
    return allowed;
  });
  const denied = await scholarone.run(ctx);
  assert.equal(denied.checked, false);
  assert.match(String(denied.warnings[0]), /mc\.manuscriptcentral\.com/);
  assert.equal(ctx.forms.length, 0);
  allowed = true;
  assert.deepEqual((await scholarone.run(ctx)).items.map((i) => i.site), ['ttrb']);
});

for (const interrupted of [false, true]) test(interrupted ? 'ScholarOne 后台标签页加载时另开审稿页，不提交登录' :
  'Sage 后台被拦截时，后台标签页在登录页填表，读到看板后关闭', async (t) => {
  chrome.runtime = { getManifest: () => ({ content_scripts: [] }) };
  t.after(() => { delete chrome.runtime; });
  const { onContentMessage } = await import('../lib/page-messages.js');
  const ctx = siteContext({ account: true });
  ctx.request = async () => { throw Object.assign(new Error('test'), { code: 'blocked' }); };
  const script = readFileSync(new URL('../content/login.js', import.meta.url), 'utf8');
  const events = [];
  t.mock.method(globalThis, 'setTimeout', (fn) => setImmediate(fn));
  mockWorkerTab(t, 31, {
    query: async () => !events.length ? [] : interrupted ? [{ id: 31 }, { id: 32 }] : [{ id: 31 }],
    onCreate: ({ active }) => events.push(active),
    remove: async () => events.push('close'),
    async get(id) {
      const html = events.length === 1 ? login() + '<input name="PAGE_NAME" value="SAGE_LOGIN"><button id="logInButton"></button>' : dashboard;
      const { document, Event } = parseHTML('<html><body>' + html + '</body></html>');
      for (const el of document.querySelectorAll('*')) el.getClientRects = () => [{}];
      document.addEventListener('click', () => events.push(document.querySelector('[name=PASSWORD]').value));
      const runtime = { id: 'demo', onMessage: { addListener() {} }, async sendMessage(m) {
        if (m.type === 'tracker:hello') return { role: 'worker', ...await ctx.getCred('scholarone:demo') };
        if (m.type === 'tracker:page') onWorkerPage(id, m.page);
        if (m.type === 'tracker:attempt') return onContentMessage(m, { tab: { id }, url: s1Url('demo') });
      } };
      const window = {};
      window.top = window;
      runInNewContext(script, { chrome: { runtime }, window, document, location: new URL('https://mc.manuscriptcentral.com/demo'), URL, Event, setTimeout: (fn) => fn() });
      await new Promise(setImmediate);
      return {};
    },
  });
  const result = await scholarone.run(ctx);
  assert.deepEqual(events, interrupted ? [false, 'close'] : [false, 'fake', 'close']);
  if (interrupted) assert.equal(result.skipped, true);
  else assert.equal(result.items[0].manuscriptId, 'EX-1');
});

test('ScholarOne 选择后台窗口时用户打开审稿页，不再打开登录页', async t => {
  t.mock.method(globalThis, 'setTimeout', fn => setImmediate(fn));
  const ctx = siteContext({ account: true });
  ctx.request = async () => { throw Object.assign(new Error('test'), { code: 'blocked' }); };
  const tabs = [];
  mockWorkerTab(t, 12, { query: async () => tabs, get: async () => null });
  const created = t.mock.method(chrome.tabs, 'create');
  chrome.windows.getLastFocused = async () => {
    tabs.push({ id: 8, url: s1Url('demo') });
    return { id: 1, type: 'normal' };
  };
  const result = await scholarone.run(ctx);
  assert.equal(created.mock.callCount(), 0);
  assert.equal(result.skipped, true);
});

test('ScholarOne 标签页读到稿件，另一期刊缺账号，保留成功项并提示部分失败', async (t) => {
  mockWorkerTab(t, 10, {
    query: async () => [],
    onCreate: ({ url }) => setTimeout(() => onWorkerPage(10, { kind: 'dashboard', url, html: '' }), 1),
    get: async () => ({}),
  });
  const ctx = {
    settings: { scholaroneSites: ['a', 'b'] }, getState: async () => ({}),
    getCred: async (id) => id === 'scholarone:a' ? { id, savedAt: 1 } : null,
    alive: () => true, log: () => {}, updateState: async (fn) => fn({}),
    request: async () => { throw Object.assign(new Error('test'), { code: 'blocked' }); },
    extract: async () => ({ kind: 'dashboard', journal: 'Example', queues: [], rows: [{ id: 'A-123', status: 'Under Review' }] }),
  };
  const result = await scholarone.run(ctx);
  assert.deepEqual(result.items.map((it) => it.manuscriptId), ['A-123']);
  assert.equal(result.warnings.length, 1);
});

test('ScholarOne 后台审稿页超过十分钟，同服各刊不续登，关闭后恢复登录', async t => {
  t.mock.method(globalThis, 'setTimeout', fn => setImmediate(fn));
  const tabs = [{ id: 1, active: false, lastAccessed: Date.now() - 24 * 60000, url: s1Url('other') + '/review' }];
  chrome.tabs.query = async ({ url }) => tabs.filter(tab => url === 'https://*.manuscriptcentral.com/*' || tab.url.startsWith(url.slice(0, -1)));
  const ctx = siteContext({ account: true });
  ctx.respond = form => form ? dashboard : login();
  const result = await scholarone.run(ctx);
  assert.deepEqual(ctx.forms.map(form => form?.get('NEXT_PAGE') || 'GET'), []);
  assert.equal(result.skipped, true);
  tabs.pop();
  assert.equal((await scholarone.run(ctx)).items[0].manuscriptId, 'EX-1');
  assert.deepEqual(ctx.forms.map(form => form?.get('NEXT_PAGE') || 'GET'), ['GET', 'HOME']);
});

test('ScholarOne 同服页面无法识别时推迟令牌查询和续登，其他服务器仍可查', async () => {
  chrome.tabs.query = async ({ url }) => url === s1Pattern('a') ? [{ id: 1, active: true, url: s1Url('a') }] : [];
  const token = { pairs: [], roleId: 'r' };
  const ctx = siteContext({ manual: ['a', 'b', 'mc03/c'], tokens: { a: token, 'mc03/c': token } });
  const result = await scholarone.run(ctx);
  assert.deepEqual(result.items.map(it => it.site), ['mc03/c']);
  assert.equal(ctx.forms.length, 1);
  assert.equal(result.retryLater, true);
  assert.deepEqual(result.deferred, [{ site: 'a', scope: 'check' }, { site: 'b', scope: 'check' }]);
  assert.equal(result.warnings.length, 0);
});

test('ScholarOne 打开登录页后用户开始审稿，不再提交密码', async t => {
  t.mock.method(globalThis, 'setTimeout', fn => setImmediate(fn));
  const ctx = siteContext({ account: true });
  chrome.tabs.query = async () => ctx.forms.length ? [{ id: 2, url: s1Url('demo') }] : [];
  ctx.respond = form => form ? dashboard : login();
  const result = await scholarone.run(ctx);
  assert.deepEqual(ctx.forms.map(form => form?.get('NEXT_PAGE') || 'GET'), ['GET']);
  assert.equal(result.skipped, true);
});

const sessionDashboard = (id) => '<form><input name="XIK_CUR_USER_ID" value="' + id + '"></form>' + dashboard;

test('ScholarOne 借会话没有确认登录名，即使有编号和保存账号也不写归属', async () => {
  const ctx = siteContext({ tokens: { demo: { pairs: [['XIK_CUR_USER_ID', 'session-a']], roleId: 'r' } }, account: true });
  for (const id of ['session-a', 'session-b', '']) {
    ctx.respond = () => sessionDashboard(id);
    assert.equal((await scholarone.run(ctx)).items[0].owner, undefined);
  }
});

test('ScholarOne 只在同一会话沿用令牌里的登录名，换会话或编号缺失时不猜', async () => {
  const login = await loginOwner('scholarone', 'test');
  for (const [before, after] of [['a', 'a'], ['a', 'b'], ['', '']]) {
    const ctx = siteContext({ tokens: { demo: { pairs: [['XIK_CUR_USER_ID', before]], roleId: 'r', login } } });
    ctx.respond = () => sessionDashboard(after);
    assert.deepEqual((await scholarone.run(ctx)).items[0].owner, before && before === after ? login : undefined);
  }
});

for (const id of ['scholarone', 'scholarone:demo']) {
  test(id + ' 同一用户名重新登录两次，会话编号变化仍只有同一个归属', async (t) => {
    t.mock.method(globalThis, 'setTimeout', (fn) => setImmediate(fn));
    const mem = {};
    chrome.storage = { local: { get: async () => structuredClone(mem), set: async (patch) => Object.assign(mem, structuredClone(patch)) } };
    t.after(() => { delete chrome.storage; });
    const owners = [];
    for (const session of ['session-a', 'session-b', '']) {
      const ctx = siteContext({ account: true });
      ctx.getCred = async () => ({ id, savedAt: 1, username: 'test', password: 'fake' });
      ctx.respond = (form) => !form ? '<form></form>' : form.has('PASSWORD') ? sessionDashboard(session) : login();
      const { items } = await scholarone.run(ctx);
      owners.push(items[0].owner);
      await applyResults(items, { firstRun: true });
    }
    const expected = await loginOwner(id, 'test');
    assert.equal(mem.items['scholarone:demo:EX-1'].owners.length, 1);
    assert.deepEqual(mem.items['scholarone:demo:EX-1'].owners, [expected]);
    assert.deepEqual(owners, [expected, expected, expected]);
    assert.deepEqual(mem.accountLinks || {}, {});
  });
}

test('ScholarOne：侧栏的 Start New Submission、Legacy Instructions 不当稿件队列读', () => {
  const link = (n, name) => `<a href="javascript:setDataAndNextPage('MS_LIST_TO_DISPLAY',${n},'AUTHOR_VIEW_MANUSCRIPTS');">${name}</a>`;
  const html = `<html><body><form><input name="MS_LIST_TO_DISPLAY" value="1"></form>${link(1, 'Submitted Manuscripts')}${link(4, 'Manuscripts with Decisions')}${link(9, 'Start New Submission')}${link(12, 'Legacy Instructions')}</body></html>`;
  const p = s1Page(parseHTML(html).document, 'https://mc03.manuscriptcentral.com/ieee-jas');
  assert.deepEqual(p.queues.map((q) => [q.name, q.skip]), [['Manuscripts with Decisions', false], ['Start New Submission', true], ['Legacy Instructions', true]]);
});

test('ScholarOne 站点：mc 上只写路径，其他服务器带服务器名', () => {
  assert.equal(s1SiteOf('https://mc.manuscriptcentral.com/tii'), 'tii');
  assert.equal(s1SiteOf('https://mc03.manuscriptcentral.com/ieee-jas'), 'mc03/ieee-jas');
  assert.equal(s1SiteOf('https://mc04.manuscriptcentral.com/DUP-JAS?PARAMS=x'), 'mc04/dup-jas');
  assert.equal(s1SiteOf('https://mc03.manuscriptcentral.com/'), null);
  // 新版登录、重设密码页面在 /site/<期刊>/ 下，不能把 site 当成期刊
  assert.equal(s1SiteOf('https://mc03.manuscriptcentral.com/site/ieee-jas/auth/reset-password'), 'mc03/ieee-jas');
  assert.equal(s1SiteOf('https://mc.manuscriptcentral.com/site/t-ase/auth/login'), 't-ase');
  assert.equal(s1SiteOf('https://mc.manuscriptcentral.com/site/'), null);
  assert.equal(s1SiteOf('https://evil.example.com/tii'), null);
  assert.equal(s1Url('tii'), 'https://mc.manuscriptcentral.com/tii');
  assert.equal(s1Url('mc03/ieee-jas'), 'https://mc03.manuscriptcentral.com/ieee-jas');
  assert.equal(s1Pattern('mc03/ieee-jas'), 'https://mc03.manuscriptcentral.com/*');
  assert.equal(s1Pattern('tii'), 'https://mc.manuscriptcentral.com/*');
  assert.ok(S1_SITE.test('mc03/ieee-jas') && S1_SITE.test('t-ase') && !S1_SITE.test('../x'));
});

test('账号页填的站点：路径、整段网址、服务器/路径都能认', () => {
  assert.equal(parseS1Site(' TII '), 'tii');
  assert.equal(parseS1Site('https://mc03.manuscriptcentral.com/ieee-jas'), 'mc03/ieee-jas');
  assert.equal(parseS1Site('mc03.manuscriptcentral.com/ieee-jas'), 'mc03/ieee-jas');
  assert.equal(parseS1Site('mc03/ieee-jas'), 'mc03/ieee-jas');
  assert.equal(parseS1Site('mc/tii'), 'tii');
  assert.equal(parseS1Site('not a site!'), null);
  assert.equal(parseS1Site(''), null);
});

test('ScholarOne 站点名：有长度上限，不接受对象的保留名', () => {
  assert.equal(parseS1Site('__proto__'), null);
  assert.equal(parseS1Site('constructor'), null);
  assert.equal(parseS1Site('a'.repeat(65)), null);
  assert.equal(parseS1Site(`mc${'1'.repeat(5)}/x`), null);
  assert.equal(parseS1Site('mc04/abc'), 'mc04/abc');
});

test('P1-6 工作标签页最终跳至异刊作者中心时拒收，关闭工作标签', async t => {
  const ctx = siteContext({ account: true });
  const seen = [];
  ctx.request = async (url, { form }) => {
    seen.push([url, form?.get('NEXT_PAGE')]);
    throw Object.assign(new Error('blocked'), { code: 'blocked' });
  };
  t.mock.method(globalThis, 'setTimeout', fn => setImmediate(fn));
  mockWorkerTab(t, 34, {
    query: async () => [], onCreate: () => seen.push('open'),
    get: async id => {
      onWorkerPage(id, { kind: 'dashboard', html: dashboard, url: s1Url('other') });
      return { url: s1Url('other') };
    },
    remove: async () => seen.push('close'),
  });
  await assert.rejects(scholarone.run(ctx), { code: 'parse-error' });
  assert.deepEqual(seen, [[s1Url('demo'), undefined], 'open', 'close']);
  assert.deepEqual(ctx.state.tokens, {});
});

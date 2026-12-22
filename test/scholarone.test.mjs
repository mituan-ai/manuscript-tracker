// 用虚构页面验证三种读取路径共用的成功判定，不登录真实平台。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import { s1Page } from '../lib/extract.js';
import './fake.mjs';
import { onWorkerAttempt, onWorkerPage } from '../lib/worker.js';
import scholarone from '../adapters/scholarone.js';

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

test('Sage 后台被拦截时，最小化窗口在登录页填表，读到看板后关闭', async (t) => {
  const ctx = siteContext({ account: true });
  ctx.request = async () => { throw Object.assign(new Error('test'), { code: 'blocked' }); };
  const script = readFileSync(new URL('../content/login.js', import.meta.url), 'utf8');
  const events = [];
  t.mock.method(globalThis, 'setTimeout', (fn) => setImmediate(fn));
  chrome.windows = {
    create: async ({ state }) => { events.push(state); return { id: 30, tabs: [{ id: 31 }] }; },
    remove: async () => events.push('close'),
  };
  chrome.tabs = { async get(id) {
    const html = events.length === 1 ? login() + '<input name="PAGE_NAME" value="SAGE_LOGIN"><button id="logInButton"></button>' : dashboard;
    const { document, Event } = parseHTML('<html><body>' + html + '</body></html>');
    for (const el of document.querySelectorAll('*')) el.getClientRects = () => [{}];
    document.addEventListener('click', () => events.push(document.querySelector('[name=PASSWORD]').value));
    const runtime = { id: 'demo', onMessage: { addListener() {} }, async sendMessage(m) {
      if (m.type === 'tracker:hello') return { role: 'worker', ...await ctx.getCred('scholarone:demo') };
      if (m.type === 'tracker:page') onWorkerPage(id, m.page);
      if (m.type === 'tracker:attempt') return { ok: onWorkerAttempt(id, m) };
    } };
    const window = {};
    window.top = window;
    runInNewContext(script, { chrome: { runtime }, window, document, location: new URL('https://mc.manuscriptcentral.com/demo'), URL, Event, setTimeout: (fn) => fn() });
    await new Promise(setImmediate);
    return {};
  } };
  t.after(() => { delete chrome.windows; delete chrome.tabs; });
  assert.equal((await scholarone.run(ctx)).items[0].manuscriptId, 'EX-1');
  assert.deepEqual(events, ['minimized', 'fake', 'close']);
});

test('ScholarOne 窗口读到稿件，另一期刊缺账号，保留成功项并提示部分失败', async () => {
  chrome.windows = {
    create: async ({ url }) => {
      setTimeout(() => onWorkerPage(10, { kind: 'dashboard', url, html: '' }), 1);
      return { id: 20, tabs: [{ id: 10 }] };
    },
    remove: async () => {},
  };
  chrome.tabs = { get: async () => ({}) };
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

// 你正在用 ScholarOne：有令牌的期刊照查，要登录的期刊不打开登录页（会把你登出），稍后再查
test('ScholarOne 使用中：用令牌查询，不登录', async () => {
  chrome.tabs = { query: async () => [{ id: 1, lastAccessed: Date.now() }] };
  chrome.windows = { getLastFocused: async () => null };
  const urls = [];
  const ctx = {
    settings: { scholaroneSites: ['a', 'b'], pauseWhenActiveMinutes: 10 },
    getState: async () => ({ tokens: { a: { pairs: [['X', '1']], roleId: 'r' } } }),
    getCred: async (id) => ({ id, savedAt: 1 }),
    alive: () => true, log: () => {}, updateState: async (fn) => fn({}),
    request: async (url, opts) => { urls.push(new URLSearchParams(opts?.form).get('NEXT_PAGE')); return { text: '', url }; },
    extract: async () => ({ kind: 'dashboard', journal: 'A', queues: [], rows: [{ id: 'A-1', status: 'Under Review' }], pairs: [], roleId: 'r' }),
  };
  const result = await scholarone.run(ctx);
  assert.deepEqual(result.items.map((it) => it.manuscriptId), ['A-1']);
  assert.ok(!urls.includes('LOGIN'));
  assert.equal(result.retryLater, true);
  assert.equal(result.warnings.length, 1);

  // 所有期刊都要登录：整轮稍后再查
  ctx.getState = async () => ({});
  urls.length = 0;
  assert.equal((await scholarone.run(ctx)).skipped, true);
  assert.deepEqual(urls, []);
});

test('归属取本刊 XIK_CUR_USER_ID，换会话不按默认账号猜测', async () => {
  const ctx = siteContext({ tokens: { demo: { pairs: [['X', '1']], roleId: 'r' } }, account: true });
  const read = async (id) => {
    ctx.respond = () => '<form><input name="XIK_CUR_USER_ID" value="' + id + '"></form>' + dashboard;
    return (await scholarone.run(ctx)).items[0].owner;
  };
  const first = await read('Actor-A');
  assert.match(first.accountId, /^[0-9a-f]{64}$/);
  assert.equal(first.shortName, undefined);
  assert.equal((await read('actor-a')).accountId, first.accountId);
  assert.notEqual((await read('actor-b')).accountId, first.accountId);
  assert.equal(await read(''), undefined);
});

test('归属缺编号只用本次登录账号，有编号时同时关联用户名', async (t) => {
  t.mock.method(globalThis, 'setTimeout', (fn) => setImmediate(fn));
  for (const id of ['', 'Actor-A']) {
    const ctx = siteContext({ account: true });
    ctx.respond = (form) => !form ? '<form></form>' : form.has('PASSWORD')
      ? '<form><input name="XIK_CUR_USER_ID" value="' + id + '"></form>' + dashboard : login();
    const { owner } = (await scholarone.run(ctx)).items[0];
    assert.equal(owner.shortName, 'test');
    assert.match(owner.accountId, /^[0-9a-f]{64}$/);
    assert.equal(!!owner.loginId, !!id);
  }
});

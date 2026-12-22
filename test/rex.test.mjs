// IEEE Author Portal 的虚构看板。分别检查接口、适配器和面板三个环节的数量。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import './fake.mjs';
import rex from '../adapters/rex.js';
import { getWorker, onWorkerPage, signInWindow } from '../lib/worker.js';
import { snapshot } from '../lib/store.js';
import { resolveItems } from '../lib/normalize.js';
import { pair } from '../lib/i18n.js';
import { NATIVE_HOSTS } from '../lib/scan.js';
import { pagePlatform } from '../lib/report.js';

test('IEEE Publishing Portal 仅在正式 HTTPS 站点归到 ReX', () => {
  const host = 'publishingportal.ieee.org';
  assert.ok(NATIVE_HOSTS.test(host));
  assert.ok(!NATIVE_HOSTS.test(host + '.evil.test'));
  assert.equal(pagePlatform('https://' + host + '/app/dashboard'), 'rex');
  assert.equal(pagePlatform('https://' + host + '.evil.test/app/dashboard'), 'web');
  assert.equal(pagePlatform('http://' + host + '/app/dashboard'), 'web');
});

const card = (ref, state = 'Rejected', data = {}) => ({
  journal: { id: 'j1', productCode: 'DEMO', name: 'Demo Journal' },
  actualStage: { data: { editorialReferenceCode: ref, state, eeoSystem: 'S1M', ...data } },
});
const four = [1, 2, 3, 4].map((n) => card('DEMO-' + n));

const loginScript = readFileSync(new URL('../content/login.js', import.meta.url), 'utf8');
const ieee = 'https://services10.ieee.org/login';
const form = '<input name="pf.username"><input name="pf.pass" type="password"><button type="submit">Sign in</button>';

// 使用真实的窗口轮询和登录脚本，只替换浏览器 API、网络和等待时间。
function expiredSession(t, pages, account = null) {
  const events = [];
  t.mock.method(globalThis, 'setTimeout', (fn) => setImmediate(fn));
  chrome.windows = {
    async create(opts) {
      assert.deepEqual(opts, { url: rex.openUrl, state: 'minimized', focused: false, type: 'normal' });
      events.push('open');
      return { id: 10, tabs: [{ id: 11 }] };
    },
    async remove(id) { assert.equal(id, 10); events.push('close'); },
  };
  chrome.tabs = { async get(id) {
    const page = pages.shift();
    if (!page) { events.push('extra poll'); return null; }
    const { url, html = '', delayed = false } = page;
    events.push(url);
    const { document, Event } = parseHTML('<html><body><form>' + html + '</form></body></html>');
    let visible = !delayed;
    for (const el of document.querySelectorAll('*')) el.getClientRects = () => visible ? [{}] : [];
    document.addEventListener('click', () => events.push('click'));
    const runtime = { id: 'demo', onMessage: { addListener() {} }, async sendMessage(msg) {
      if (msg.type === 'tracker:hello') return { role: 'worker', ...(url === ieee ? account : null) };
      if (msg.type === 'tracker:page') onWorkerPage(id, msg.page);
      if (msg.type === 'tracker:attempt') events.push('attempt');
      return { ok: true };
    } };
    const window = {};
    window.top = window;
    runInNewContext(loginScript, { chrome: { runtime }, window, document, location: new URL(url), URL, Event,
      setTimeout(fn) { visible = true; fn(); } });
    await new Promise(setImmediate);
    return { url, status: 'complete' };
  } };
  t.after(() => { delete chrome.windows; delete chrome.tabs; assert.equal(getWorker(11), undefined); });
  const ctx = {
    platform: 'rex', getCred: async (id) => id === 'ieee' ? account : null,
    getState: async () => ({}), setState() {}, log() {},
    async request() {
      events.push('search');
      if (events.length === 1) return { status: 401 };
      return { status: 200, contentType: 'application/json', text: JSON.stringify({ hits: four }) };
    },
    signIn(opts) {
      assert.equal(opts.credId, 'ieee');
      return signInWindow(ctx, opts);
    },
  };
  return { events, ctx };
}

test('ReX 无账号时等统一登录跳回 ReX 域再查稿件，只开一次窗口', async (t) => {
  const back = new URL('/api/dashboard/2/submissions/_search', rex.openUrl).href;
  const { ctx, events } = expiredSession(t, [{ url: ieee }, { url: back }]);
  assert.equal((await rex.run(ctx)).items.length, 4);
  assert.deepEqual(events, ['search', 'open', ieee, back, 'search', 'close']);
});

test('ReX 无账号时识别稍后显示的 IEEE 登录表单，首次轮询即关窗并提示登录', async (t) => {
  const { ctx, events } = expiredSession(t, [{ url: ieee, html: form, delayed: true }]);
  await assert.rejects(rex.run(ctx), { code: 'need-credential', message: /请登录一次 IEEE/ });
  assert.deepEqual(events, ['search', 'open', ieee, 'close']);
});

test('ReX 无账号遇到带验证码的登录表单或注册页时按未登录关窗', async (t) => {
  for (const html of [form + '<input name="captcha">', '<a class="ca-signin-link" href="#">Sign In</a><iframe src="https://www.google.com/recaptcha/api2/anchor"></iframe>']) {
    const { ctx, events } = expiredSession(t, [{ url: ieee, html }]);
    await assert.rejects(rex.run(ctx), { code: 'need-credential', message: /请登录一次 IEEE/ });
    assert.deepEqual(events, ['search', 'open', ieee, 'close']);
  }
});

test('ReX 无账号遇到单独的人机验证页时留窗', async (t) => {
  const { ctx, events } = expiredSession(t, [{ url: ieee, html: '<input name="captcha">' }]);
  await assert.rejects(rex.run(ctx), { code: 'need-human', keep: true, windowId: 10 });
  assert.deepEqual(events, ['search', 'open', ieee]);
});

test('ReX 有账号时仍自动提交 IEEE 登录表单后查稿件', async (t) => {
  const { ctx, events } = expiredSession(t, [{ url: ieee, html: form }, { url: rex.openUrl }], { username: 'demo', password: 'test' });
  assert.equal((await rex.run(ctx)).items.length, 4);
  assert.deepEqual(events, ['search', 'open', ieee, 'attempt', 'click', rex.openUrl, 'search', 'close']);
});

async function run(pages, known = []) {
  const logs = [], requests = [], journals = [];
  let state;
  const result = await rex.run({
    async request(url) {
      const { pathname, searchParams } = new URL(url);
      let data;
      if (pathname.endsWith('/_search')) {
        requests.push(searchParams);
        data = pages[Number(searchParams.get('page'))];
        if (!data) throw new Error('unavailable');
      } else {
        journals.push(pathname);
        data = { siteName: 'demo' };
      }
      return { status: 200, contentType: 'application/json', text: JSON.stringify(data) };
    },
    known: async () => known,
    getState: async () => ({}),
    setState: async (patch) => { state = patch; },
    log: (msg, level) => logs.push({ msg, level }),
  });
  for (const params of requests) assert.deepEqual(params.getAll('role'), ['all']);
  const visible = resolveItems(Object.fromEntries(snapshot(result.items).items.map((i) => [i.key, i])));
  return { ...result, visible, state, requests, journals, logs, summary: pair(logs.at(-1).msg)[0] };
}

test('ReX 一次查询所有作者身份，返回 4/4 时记录总数', async () => {
  const r = await run([{ total: 4, hits: four }]);
  assert.equal(r.requests.length, 1);
  assert.equal(r.visible.length, 4);
  assert.equal(r.items[0].key, 'rex:DEMO-1');
  assert.match(r.summary, /role=all.*4.*4 篇，在审 0 篇/);
  assert.deepEqual(r.warnings, []);
});

test('ReX 返回 6/6，未分配编辑部稿号的在审和拒稿仍显示，非 S1M 在审不触发站点查询', async () => {
  const active = { ...card(null, 'In Review', { workflowState: 'Under Review', eeoSystem: 'OTHER' }), code: 'APP-55' };
  const decided = card('', 'Rejected', { id: 106 });
  const r = await run([{ total: 6, hits: [...four, active, decided] }]);
  assert.equal(r.visible.length, 6);
  assert.equal(r.visible.filter((i) => i.stage === 'rejected').length, 5);
  assert.equal(r.visible.find((i) => i.stage === 'reviewing').manuscriptId, 'APP-55');
  assert.equal(r.items.at(-1).manuscriptId, '106');
  assert.match(r.summary, /6 篇，在审 1 篇/);
  assert.deepEqual(r.journals, []);
  assert.deepEqual(r.warnings, []);
  active.actualStage.data.editorialReferenceCode = 'DEMO-5';
  const updated = await run([{ total: 1, hits: [active] }], r.items);
  assert.equal(updated.items[0].key, r.items[4].key);
  assert.equal(updated.items[0].manuscriptId, 'DEMO-5');
});

test('ReX 使用顶层 id 和归档编号，只取当前状态，排除有编号的草稿', async () => {
  const hits = [
    { ...card(null, 'Under Review'), id: 'sub-1' },
    { ...card(null), archivalStages: [{ data: { id: 'old-2', state: 'Under Review' } }] },
    { ...card(null, 'Draft', { id: 'draft' }), code: 'D-1' },
    card('D-2', 'Awaiting Submission'),
    card(null, 'Draft', { workflowState: 'In Progress', dateSubmitted: '2026-01-01', id: 'draft2' }),
  ];
  const r = await run([{ total: hits.length, hits }]);
  assert.deepEqual(r.items.map((it) => it.manuscriptId), ['sub-1', 'old-2']);
  assert.equal(r.items[1].status, 'Rejected');
  assert.match(r.summary, /2 篇，在审 1 篇/);
  assert.deepEqual(r.state.sites, ['demo']);
  assert.deepEqual(r.warnings, []);
});

test('ReX 缺标识或无法确认已提交时告警，日志不带题目、人名和编号', async () => {
  const hits = [
    card(null, 'Under Review', { name: 'Secret title', submittedBy: 'Secret author', substate: 'In Review' }),
    { code: 'Secret-code' },
    card(null, 'In Progress', { id: 'Secret-id', substate: { name: 'Secret name' } }),
  ];
  const r = await run([{ total: hits.length, hits }]);
  assert.equal(r.items.length, 0);
  assert.ok(r.warnings.length);
  const warn = r.logs.filter((l) => l.level === 'warn').map((l) => l.msg).join(' ');
  for (const pattern of [/role=all skipped/, /actualStage/, /substate/, /S1M/, /DEMO/]) assert.match(warn, pattern);
  assert.doesNotMatch(JSON.stringify([r.logs, r.warnings]), /Secret/);
});

test('ReX 首次只返回 4/6，短页仍继续翻页，支持嵌套 total 和重叠页', async () => {
  for (const first of [{ total: 6, hits: four }, { total: { value: 6 }, hits: four }, { hits: { total: { value: 6 }, hits: four } }]) {
    const r = await run([first, { hits: [four[3], card('DEMO-5', 'Under Review')] }, { hits: [card('DEMO-6')] }]);
    assert.deepEqual(r.requests.map((p) => p.get('page')), ['0', '1', '2']);
    assert.equal(r.visible.length, 6);
    assert.match(r.summary, /6 篇，在审 1 篇/);
    assert.deepEqual(r.warnings, []);
  }
});

test('ReX 后续请求失败、空页或重复页均保留已有结果并告警', async () => {
  for (const next of [undefined, { hits: [] }, { hits: four }]) {
    const r = await run([{ total: 6, hits: four }, next]);
    assert.equal(r.requests.length, 2);
    assert.equal(r.items.length, 4);
    assert.match(r.warnings[0], /接口 total=6，取到 4/);
    assert.ok(r.logs.some((l) => l.level === 'warn' && /接口 total=6，取到 4/.test(l.msg)));
  }
});

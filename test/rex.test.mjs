// IEEE Author Portal 的虚构看板。分别检查接口、适配器和面板三个环节的数量。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import { mockWorkerTab } from './helpers/fake.mjs';
import rex from '../adapters/rex.js';
import { getWorker, onWorkerPage, signInTab } from '../lib/worker.js';
import { snapshot, applyResults, setManualEnd } from '../lib/store.js';
import { newItems, mergeItemOwners } from '../lib/backup.js';
import { showInPopup, canNotify } from '../lib/view.js';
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

// 使用真实的标签页轮询和登录脚本，只替换浏览器 API、网络和等待时间。
function expiredSession(t, pages, account = null) {
  const events = [];
  t.mock.method(globalThis, 'setTimeout', (fn) => setImmediate(fn));
  mockWorkerTab(t, 11, {
    onCreate(opts) {
      assert.deepEqual(opts, { windowId: 1, url: rex.openUrl, active: false });
      events.push('open');
    },
    async remove(id) { assert.equal(id, 11); events.push('close'); },
    async get(id) {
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
    },
  });
  t.after(() => assert.equal(getWorker(11), undefined));
  const ctx = {
    platform: 'rex', getCred: async (id) => id === 'ieee' ? account : null,
    getState: async () => ({}), setState() {}, log() {},
    async request(url) {
      if (new URL(url).pathname === '/api/rex/v2/user') return { status: 401 };
      events.push('search');
      if (events.length === 1) return { status: 401 };
      return { status: 200, contentType: 'application/json', text: JSON.stringify({ hits: four }) };
    },
    signIn(opts) {
      assert.equal(opts.credId, 'ieee');
      return signInTab(ctx, opts);
    },
  };
  return { events, ctx };
}

test('ReX 无账号时等统一登录跳回 ReX 域再查稿件，只开一次标签页', async (t) => {
  const back = new URL('/api/dashboard/2/submissions/_search', rex.openUrl).href;
  const { ctx, events } = expiredSession(t, [{ url: ieee }, { url: back }]);
  assert.equal((await rex.run(ctx)).items.length, 4);
  assert.deepEqual(events, ['search', 'open', ieee, back, 'search', 'close']);
});

test('ReX 无账号时识别稍后显示的 IEEE 登录表单，首次轮询即关闭标签页并提示登录', async (t) => {
  const { ctx, events } = expiredSession(t, [{ url: ieee, html: form, delayed: true }]);
  await assert.rejects(rex.run(ctx), { code: 'need-credential', message: /请登录一次 IEEE/ });
  assert.deepEqual(events, ['search', 'open', ieee, 'close']);
});

test('ReX 无账号遇到带验证码的登录表单或注册页时按未登录关闭标签页', async (t) => {
  for (const html of [form + '<input name="captcha">', '<a class="ca-signin-link" href="#">Sign In</a><iframe src="https://www.google.com/recaptcha/api2/anchor"></iframe>']) {
    const { ctx, events } = expiredSession(t, [{ url: ieee, html }]);
    await assert.rejects(rex.run(ctx), { code: 'need-credential', message: /请登录一次 IEEE/ });
    assert.deepEqual(events, ['search', 'open', ieee, 'close']);
  }
});

test('ReX 无账号遇到单独的人机验证页时保留标签页', async (t) => {
  const { ctx, events } = expiredSession(t, [{ url: ieee, html: '<input name="captcha">' }]);
  await assert.rejects(rex.run(ctx), { code: 'need-human', keep: true, tabId: 11 });
  assert.deepEqual(events, ['search', 'open', ieee]);
});

test('ReX 有账号时仍自动提交 IEEE 登录表单后查稿件', async (t) => {
  const { ctx, events } = expiredSession(t, [{ url: ieee, html: form }, { url: rex.openUrl }], { username: 'demo', password: 'test' });
  assert.equal((await rex.run(ctx)).items.length, 4);
  assert.deepEqual(events, ['search', 'open', ieee, 'attempt', 'click', rex.openUrl, 'search', 'close']);
});

async function run(pages, known = [], users = [], { siteName = 'DEMO', siteOf } = {}) {
  const logs = [], requests = [], journals = [];
  let state;
  const result = await rex.run({
    async request(url) {
      const { pathname, searchParams } = new URL(url);
      let data;
      if (pathname === '/api/rex/v2/user') {
        const userId = users.shift();
        data = { userId, email: userId && 'reader@example.invalid', name: 'private-name' };
      } else if (pathname.endsWith('/_search')) {
        requests.push(searchParams);
        data = pages[Number(searchParams.get('page'))];
        if (!data) throw new Error('unavailable');
      } else {
        journals.push(pathname);
        data = { siteName };
      }
      return { status: 200, contentType: 'application/json', text: JSON.stringify(data) };
    },
    known: async () => known,
    getState: async () => ({ siteOf }),
    setState: async (patch) => { state = patch; },
    log: (msg, level) => logs.push({ msg, level }),
  });
  for (const params of requests) assert.deepEqual(params.getAll('role'), ['all']);
  const visible = resolveItems(Object.fromEntries(snapshot(result.items).items.map((i) => [i.key, i])));
  return { ...result, visible, state, requests, journals, logs, summary: pair(logs.at(-1).msg)[0] };
}

test('ReX 门户返回中转页时保留稿件，不将 broker 发现为期刊', async () => {
  const result = await run([{ hits: [card('EX-1', 'Under Review')] }], [], [], { siteName: 'Broker' });
  assert.equal(result.items.length, 1);
  assert.equal(result.journals.length, 1);
  assert.deepEqual(result.state.sites, []);
  assert.deepEqual(result.state.siteOf, {});
  assert.deepEqual(result.state.siteNames, {});
});

test('ReX 读取旧中转映射时重新发现真实期刊', async () => {
  const siteOf = { j1: { site: 'broker' } };
  const result = await run([{ hits: [card('EX-1', 'Under Review')] }], [], [], { siteOf });
  assert.deepEqual(result.state.sites, ['demo']);
  assert.equal(result.state.siteOf.j1.site, 'demo');
});

function accountStore(t) {
  const mem = { items: {} };
  chrome.storage = { local: {
    get: async (keys) => structuredClone(Object.fromEntries([keys].flat().filter((k) => k in mem).map((k) => [k, mem[k]]))),
    set: async (patch) => Object.assign(mem, structuredClone(patch)),
  } };
  t.after(() => { delete chrome.storage; });
  const query = async (user, hits, total = hits.length, after = user, next) => {
    const r = await run([{ total, hits }, next], Object.values(mem.items), [user, after]);
    const changes = await applyResults(snapshot(r.items), { ...r, firstRun: false });
    assert.doesNotMatch(JSON.stringify([mem, r]), /private-|private@/);
    return changes;
  };
  return { mem, query, visible: () => resolveItems(mem.items) };
}

const activeCard = (ref) => card(ref, 'Under Review', { dateSubmitted: new Date().toISOString(), name: 'Example manuscript ' + ref });

test('R2 ReX 切换 11 + 4 篇均可见，切换不重复通知，保留未读、历史和手动选择', async (t) => {
  const { mem, query, visible } = accountStore(t);
  const a = Array.from({ length: 11 }, (_, i) => activeCard('A-' + i));
  const b = Array.from({ length: 4 }, (_, i) => activeCard('B-' + i));
  await query('private-a', a);
  const key = 'rex:A-0';
  mem.items[key].unlinked = ['EX-42'];
  assert.ok(await setManualEnd({ key, status: 'Under Review', stage: 'expired' }));
  const before = structuredClone(mem.items[key]);
  await query('private-b', b);
  assert.equal(visible().length, 15);
  assert.equal(Object.keys(mem.items).length, 15);
  assert.equal(visible().filter(showInPopup).length, 14);
  assert.equal(visible().filter((it) => it.unseen && canNotify(it)).length, 14);
  assert.equal(mem.items[key].owners[0].shortName, 'reader');
  assert.match(mem.items[key].owners[0].accountId, /^[a-f0-9]{64}$/);
  mem.items = newItems({}, mem.items, new Set(['rex']));
  assert.equal(visible().length, 15);
  assert.deepEqual(await query('private-a', a), []);
  assert.equal(visible().length, 15);
  for (const field of ['history', 'unlinked', 'manualEnd', 'firstSeenAt', 'owners'])
    assert.deepEqual(mem.items[key][field], before[field]);
});

test('R2 ReX 合著者都拥有共同稿件，换回时即使它不在当次结果里也保留', async (t) => {
  const { mem, query, visible } = accountStore(t);
  const shared = activeCard('AB');
  await query('private-a', [shared, activeCard('A')]);
  await query('private-b', [shared, activeCard('B')]);
  assert.deepEqual(visible().map((it) => it.manuscriptId), ['AB', 'A', 'B']);
  await query('private-a', [activeCard('A')]);
  assert.deepEqual(visible().map((it) => it.manuscriptId), ['AB', 'A', 'B']);
  assert.equal(mem.items['rex:AB'].owners.length, 2);
});

test('ReX 跨账号合并备份显示两边的稿件，只合并合法的归属标记', () => {
  const a = 'a'.repeat(64), b = 'b'.repeat(64);
  const row = (key, ...rexOwners) => ({ key, platform: 'rex', status: 'Submitted', rexOwners });
  const local = { 'rex:A': row('rex:A', a), 'rex:AB': row('rex:AB', a) };
  const backup = { 'rex:B': row('rex:B', b), 'rex:AB': row('rex:AB', b, 'invalid'), 'rex:A': { ...row('rex:A', a), rexHidden: true } };
  const add = newItems(local, backup, new Set(['rex']));
  mergeItemOwners(local, backup);
  assert.deepEqual(local['rex:AB'].owners.map((o) => o.accountId), [a, b]);
  assert.deepEqual(resolveItems({ ...local, ...add }).map((it) => it.key), ['rex:A', 'rex:AB', 'rex:B']);
});

test('ReX 换号时 34 条里含 1 篇草稿，显示 B 的 33 篇正式稿和 A 的 1 篇', async (t) => {
  const { mem, query, visible } = accountStore(t);
  await query('a', [card('A')]);
  const accountA = mem.items['rex:A'].owners[0].accountId;
  const papers = Array.from({ length: 33 }, (_, i) => card('B-' + i));
  await query('b', [...papers, card('draft', 'Draft')]);
  assert.equal(visible().length, 34);
  assert.notEqual(mem.items['rex:B-0'].owners[0].accountId, accountA);
  assert.ok(!mem.items['rex:A'].rexHidden);
  assert.ok(!mem.items['rex:draft']);
  assert.ok(visible().every((it) => it.owners.length === 1));
});

test('ReX 换号时 B 有缺字段行，显示全部可读稿件，按稳定的用户编号记录归属', async (t) => {
  const { mem, query, visible } = accountStore(t);
  await query('a', [card('A'), card('AB')]);
  const accountA = mem.items['rex:A'].owners[0].accountId;
  await query('b', [card('B-1'), {}, card('AB'), card('B-2')]);
  assert.deepEqual(visible().map((it) => it.manuscriptId), ['A', 'AB', 'B-1', 'B-2']);
  const accountB = mem.items['rex:B-1'].owners[0].accountId;
  assert.deepEqual(mem.items['rex:AB'].owners.map((o) => o.accountId), [accountA, accountB]);
  assert.equal(mem.items['rex:B-2'].owners[0].accountId, accountB);
});

test('ReX 换号时不完整查询也保留未读到的 B 旧稿', async (t) => {
  const { mem, query, visible } = accountStore(t);
  await query('b', [card('B-1'), card('B-2')]);
  const accountB = mem.items['rex:B-1'].owners[0];
  await query('a', [card('A')]);
  assert.deepEqual(visible().map((it) => it.manuscriptId), ['B-1', 'B-2', 'A']);
  assert.deepEqual(await query('b', [card('B-1'), card('B-1')]), []);
  assert.deepEqual(visible().map((it) => it.manuscriptId), ['B-1', 'B-2', 'A']);
  assert.deepEqual(mem.items['rex:B-1'].owners, [accountB]);
});

test('R2 ReX 无标记旧稿始终可见，换号中的查询不猜归属', async (t) => {
  const { mem, query, visible } = accountStore(t);
  const old = card('old'), fresh = card('fresh');
  await query(undefined, [old]);
  await query('a', [old], 1, 'b');
  assert.equal(mem.items['rex:old'].owners, undefined);
  const hasOld = () => visible().some((it) => it.manuscriptId === 'old');
  for (const args of [
    [undefined, [fresh]], ['a', []], ['a', [fresh], null], ['a', [fresh], 2], ['a', [fresh, {}]],
    ['a', [card('D', 'Draft')]], ['a', [fresh], 1, 'b'], ['a', [fresh, fresh]],
    ['a', [fresh], { value: 1, relation: 'gte' }], ['a', [fresh], 2, 'a', { total: 3, hits: [card('last')] }],
  ]) {
    await query(...args);
    assert.ok(hasOld(), JSON.stringify(args));
  }
  await query('a', [fresh]);
  await query('b', []);
  assert.deepEqual(visible().map((it) => it.manuscriptId), ['old', 'fresh', 'last']);
  for (const args of [['b', [old], 2], [undefined, [old]]]) {
    assert.equal(hasOld(), true);
    await query(...args);
    assert.deepEqual(visible().map((it) => it.manuscriptId), ['old', 'fresh', 'last']);
    assert.equal(mem.items['rex:old'].owners.length, 1);
    await query('a', [fresh]);
  }
  assert.deepEqual(await query('b', [old]), []);
  assert.equal(hasOld(), true);
});

test('R2 其他账号的 ReX 稿件仍参与 ScholarOne 去重、补标题和修订关联', async (t) => {
  const { mem, query, visible } = accountStore(t);
  await query('a', [activeCard('J-1'), activeCard('J-1.R1')]);
  mem.items['rex:J-1'].unlinked = ['EX-42'];
  await query('b', [card('J-2')]);
  const s1 = { platform: 'scholarone', key: 'scholarone:demo:J-1', manuscriptId: 'J-1', venue: 'Demo Journal', status: 'Major Revision', submittedAt: Date.now() };
  const changes = await applyResults([s1], { firstRun: false });
  assert.equal(changes.length, 0);
  const it = visible().find((x) => x.key === s1.key);
  assert.equal(it.title, 'Example manuscript J-1');
  assert.deepEqual(it.unlinked, ['EX-42']);
  assert.equal(it.supersededBy, 'rex:J-1.R1');
  assert.ok(!await setManualEnd({ key: it.key, status: it.status, stage: 'expired' }));
  assert.equal(mem.items['rex:J-1'].manualEnd, undefined);
});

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
  assert.deepEqual(r.state.siteNames, { demo: 'Demo Journal' });
  assert.equal(r.state.siteOf.j1.site, 'demo');
  assert.deepEqual(r.warnings, []);
});

test('ReX 待验证归属的导入稿不算已投稿，完成提交后正常显示', async () => {
  const hits = [
    card('DEMO-1', 'Import Unverified'),
    card('DEMO-2', 'Rejected', { workflowState: 'Import Unverified', dateSubmitted: '2026-01-01' }),
  ];
  const pending = await run([{ hits }]);
  assert.deepEqual(pending.items, []);
  assert.deepEqual(pending.journals, []);
  assert.deepEqual(pending.warnings, []);
  assert.match(pending.summary, /drafts=2/);
  const submitted = await run([{ hits: [card('DEMO-1', 'Import Unverified', { workflowState: 'Submitted' })] }]);
  assert.equal(submitted.visible[0].stage, 'submitted');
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

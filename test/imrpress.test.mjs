import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import { response } from './helpers/fake.mjs';
import imr from '../adapters/imrpress.js';
import { connectionOrigins, platformOrigins, queryOrigins } from '../lib/hosts.js';
import { credentialOriginOk, trackedRequest } from '../lib/http.js';
import { EXTRACTORS } from '../lib/extract.js';
import { newItems } from '../lib/backup.js';
import { stageOf } from '../lib/normalize.js';
import { pagePlatform } from '../lib/report.js';
import { NATIVE_HOSTS } from '../lib/scan.js';

const base = 'https://submit.imrpress.com', login = 'grant/login', count = 'manuData/getNum';
const list = 'manuData/selectPage', co = 'coAuthor/selectPage', journals = 'journal/getSelect';
const cred = { username: 'author@example.invalid', password: 'offline', savedAt: 42 };
const zero = { Incomplete_Submission: '0', Under_Processing: '0', Accepted: '0', Rejected: '0' };
const page = (...list) => ({ list, total: list.length });
const row = (n, manuStatus = 'PEER_REVIEW', status = 'Reviewing') => ({
  manuscriptNo: 'XYZ' + n, articleTitle: '<b>Plants</b> &amp; H<sub>2</sub>O', status, manuStatus, statusDate: '02/03/2026',
});
const ok = data => ({ code: '200', data });
const denied = code => ({ code, data: null });

function mock(t) {
  const session = {}, calls = [], data = {
    [login]: { token: 'saved-token' }, [count]: { ...zero }, [journals]: [{ value: 'Xyz', name: 'Synthetic Journal' }],
    Under_Processing: page(), Accepted: page(), Rejected: page(), [co]: page(),
  };
  const ctx = { getCred: async () => null, request: trackedRequest([]),
    extract: (name, html) => EXTRACTORS[name](parseHTML(html).document) };
  const site = { origin: base, href: imr.openUrl, token: 'unit-token' };
  chrome.storage = { session: { get: async () => session, set: async patch => Object.assign(session, patch), remove: async k => delete session[k] } };
  chrome.tabs = { query: async opts => { assert.deepEqual(opts, { url: base + '/*' }); return [{ id: 4, url: imr.openUrl }]; } };
  chrome.scripting = { executeScript: async ({ target, func, args, world }) => {
    assert.equal(target.tabId, 4);
    assert.notEqual(world, 'MAIN');
    return [{ result: runInNewContext('(' + func + ')(...args)', { args, location: site, localStorage: {
      getItem: key => { assert.equal(key, 'manuscript-web-token-key'); return site.token; },
    } }) }];
  } };
  t.after(() => { delete chrome.tabs; delete chrome.storage; delete chrome.scripting; });
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    const path = url.slice((base + '/api/').length);
    assert.equal(url, base + '/api/' + path);
    assert.notEqual(path, 'manuData/submit');
    assert.ok([login, count, list, co, journals].includes(path), path);
    assert.equal(opts.method, path === journals ? 'GET' : 'POST');
    assert.equal(opts.redirect, 'error');
    assert.equal(opts.credentials, 'omit');
    const { Authorization, 'X-Timestamp': stamp, 'X-Nonce': nonce, 'X-Sign': sign } = opts.headers;
    assert.match(Authorization, /^Bearer .+/);
    assert.match(stamp, /^\d{13}$/);
    assert.ok(nonce && !calls.some(call => call.nonce === nonce));
    assert.equal(sign, createHash('sha256').update('propub' + stamp + nonce + Authorization.slice(7)).digest('hex'));
    const body = opts.body && JSON.parse(opts.body);
    if (path !== login) assert.ok(!opts.body?.includes(cred.password));
    const key = path === list ? body.statusGroup : path;
    calls.push({ path, key, body, nonce, sign, Authorization });
    const reply = data[key];
    assert.ok(reply, key);
    const result = typeof reply === 'function' ? reply(body) : ok(reply);
    return response(url, result.http || 200, JSON.stringify(result), 'application/json');
  });
  return { data, session, ctx, site, calls, run: () => imr.run(ctx) };
}

test('IMR Press 仅按站授权，识别投稿页，凭证仅发往登录接口', () => {
  for (const origins of [connectionOrigins, platformOrigins, queryOrigins]) assert.deepEqual(origins(imr.id), [base + '/*']);
  assert.ok(!JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url))).host_permissions.includes(base + '/*'));
  assert.ok(NATIVE_HOSTS.test('submit.imrpress.com'));
  assert.equal(pagePlatform(imr.openUrl), imr.id);
  assert.ok(credentialOriginOk(imr.id, base + '/api/grant/login'));
  for (const url of [base + '/login', base + '/api/manuData/submit', base + '/api/grant/login?next=1', base + '.invalid/api/grant/login'])
    assert.equal(credentialOriginOk(imr.id, url), false);
});

test('IMR Press 固定签名、逐请求更换 nonce，三个分组及合著明确为空才报零，绝不请求 submit', async t => {
  const { run, calls, session } = mock(t);
  t.mock.method(Date, 'now', () => 1700000000123);
  t.mock.method(crypto, 'randomUUID', crypto.randomUUID.bind(crypto)).mock.mockImplementationOnce(() => 'abcdabcd-1234-4567-8abc-123456789abc');
  assert.deepEqual(await run(), { items: [] });
  assert.equal(calls[0].sign, '674f4ccf4e6f8d94bd2dc6c01d4992a547c3e6dc13eef77f100a7849f7e32460');
  assert.deepEqual(calls.map(c => c.key), [count, 'Under_Processing', 'Accepted', 'Rejected', co]);
  assert.deepEqual(calls.at(-1).body, { page: 1, size: 20, selectWord: '' });
  assert.deepEqual(session, { imrpressToken: { token: 'unit-token' } });
});

test('IMR Press 按稿号和刊代码读各组、合著、HTML 标题及日月年，跳过草稿，备份保留流程枚举', async t => {
  const { data, run } = mock(t);
  data[count] = { Incomplete_Submission: '1', Under_Processing: '1', Accepted: '1', Rejected: '1' };
  data.Under_Processing = page(row(1));
  data.Accepted = page(row(2, 'ACCEPTED', 'Accepted'));
  data.Rejected = page(row(3, 'WITHDRAW', 'Withdraw'));
  data[co] = page({ ...row(4), manuStatus: undefined, status: 'Pending Major Revision', submitDate: '25/12/2025' },
    { ...row(5, 'UNCOMMITTED'), articleTitle: null }, row(6, '', 'Uncommitted'), row(1));
  const { items } = await run();
  assert.deepEqual(items.map(i => i.key), ['imrpress:XYZ1', 'imrpress:XYZ2', 'imrpress:XYZ3', 'imrpress:XYZ4']);
  assert.deepEqual(items.map(i => stageOf(i.status, i.section, i.platform)), ['reviewing', 'accepted', 'withdrawn', 'revision']);
  assert.equal(items[0].url, imr.openUrl + '?manuNo=XYZ1');
  assert.equal(items[0].title, 'Plants & H2O');
  assert.equal(items[0].venue, 'Synthetic Journal');
  assert.equal(items[0].updatedAt, new Date(2026, 2, 2).getTime());
  assert.equal(items[0].submittedAt, null);
  assert.equal(items[3].submittedAt, new Date(2025, 11, 25).getTime());
  assert.equal(newItems({}, { [items[0].key]: items[0] }, new Set([imr.id]))[items[0].key].section, 'PEER_REVIEW');
});

test('IMR Press 21 种流程枚举优先，合著按显示文字归类，决定完成不猜结果', () => {
  const cases = {
    submitted: ['SUBMITTED', 'RESUBMISSION'], editor: ['ASSIGNED', 'INIT_DECISION_DONE', 'PENDING_APC_CONFIRM',
      'PENDING_PRE_CHECK', 'REVIEW_PRE_CHECK', 'PASS_PRE_CHECK'], reviewing: ['PEER_REVIEW', 'REVISED_REVIEW'],
    deciding: ['PENDING_FIRST_DECISION', 'FIRST_DECISION_DONE', 'PENDING_FINAL_DECISION', 'FINAL_DECISION_DONE'],
    revision: ['REVISION_REQUESTED', 'PENDING_MINOR_REVISION', 'PENDING_MAJOR_REVISION', 'REJECT_RESUBMIT'],
    accepted: ['ACCEPTED'], rejected: ['REJECT'], withdrawn: ['WITHDRAW'],
  };
  for (const [stage, codes] of Object.entries(cases))
    for (const code of codes) assert.equal(stageOf('Other', code, imr.id), stage, code);
  for (const [status, stage] of [['Pre-Check Done', 'editor'], ['Revised version review', 'reviewing'],
    ['Pending First Decision', 'deciding'], ['Pending Revision', 'revision'], ['Other', 'unknown']])
    assert.equal(stageOf(status, undefined, imr.id), stage);
});

test('IMR Press 作者与合著从第 1 页逐页读取，中断、缺行、重复页或总数变化均不返回半份', async t => {
  const { data, calls, run } = mock(t);
  const rows = Array.from({ length: 20 }, (_, i) => row(i));
  data[count].Under_Processing = '21';
  data.Under_Processing = ({ page }) => ok({ list: page === 1 ? rows : [row(20)], total: 21 });
  data[co] = ({ page }) => ok({ list: page === 1 ? rows : [row(21)], total: 21 });
  assert.equal((await run()).items.length, 22);
  assert.deepEqual(calls.filter(c => c.key === 'Under_Processing' || c.key === co).map(c => c.body.page), [1, 2, 1, 2]);
  for (const last of [[], [row(1)], [row(21), row(22)]]) {
    data[co] = ({ page }) => ok({ list: page === 1 ? rows : last, total: page === 1 ? 21 : 20 + last.length });
    await assert.rejects(run(), { code: 'parse-error' });
  }
  data.Under_Processing = ({ page }) => { if (page === 2) throw new Error('offline'); return ok({ list: rows, total: 21 }); };
  await assert.rejects(run(), /offline/);
});

test('IMR Press 缺计数、计数不符、列表残缺、重复稿号、缺刊名和签名错误均拒收', async t => {
  const { data, run } = mock(t);
  for (const missing of [undefined, '', null, 'x', []]) {
    data[count].Rejected = missing;
    await assert.rejects(run(), { code: 'parse-error' });
  }
  data[count].Rejected = '0';
  for (const broken of [{}, { total: 0 }, { list: [] }, { total: null, list: [] }, page(row(1))]) {
    data.Accepted = broken;
    await assert.rejects(run(), { code: 'parse-error' });
  }
  data[count].Accepted = '1';
  data[count].Under_Processing = '1';
  data.Under_Processing = page(row(1));
  await assert.rejects(run(), { code: 'parse-error' });
  for (const field of [{ manuscriptNo: '' }, { status: '' }, { articleTitle: null }, { manuscriptNo: 'OTHER1' }]) {
    data.Under_Processing = page({ ...row(2), ...field });
    await assert.rejects(run(), { code: 'parse-error' });
  }
  data[count] = () => ({ http: 400, code: 'S00005', msg: 'Invalid signature.' });
  await assert.rejects(run(), { code: 'parse-error' });
});

test('IMR Press 无网页令牌、页面已跳站和两种 401 均提示登录', async t => {
  const { site, data, calls, run } = mock(t);
  site.token = null;
  await assert.rejects(run(), { code: 'need-human' });
  site.token = 'unit-token';
  site.origin = 'https://example.invalid';
  await assert.rejects(run(), { code: 'need-human' });
  assert.equal(calls.length, 0);
  site.origin = base;
  for (const code of ['A11015', 'A11017']) {
    data[co] = () => ({ http: 401, ...denied(code) });
    await assert.rejects(run(), { code: 'need-human' });
  }
});

test('IMR Press 未打开网页时按账号保存时间复用令牌，过期整轮重读，只续登一次', async t => {
  const { ctx, session, calls, data, run } = mock(t);
  ctx.getCred = async () => cred;
  chrome.tabs.query = async () => [];
  await run();
  assert.deepEqual(calls[0].body, { email: cred.username, password: cred.password, code: '' });
  assert.deepEqual(session.imrpressToken, { token: 'saved-token', savedAt: 42 });
  assert.ok(calls.slice(1).every(c => c.Authorization === 'Bearer saved-token'));
  await run();
  assert.equal(calls.filter(c => c.key === login).length, 1);
  let expired = true;
  data[co] = () => { if (!expired) return ok(page()); expired = false; return { http: 401, ...denied('A11015') }; };
  data[login] = { token: 'new-token' };
  assert.deepEqual(await run(), { items: [] });
  assert.equal(calls.filter(c => c.key === count).length, 4);
  assert.equal(session.imrpressToken.token, 'new-token');
  ctx.getCred = async () => ({ ...cred, savedAt: 43 });
  data[count] = () => ({ http: 401, ...denied('A11017') });
  await assert.rejects(run(), { code: 'need-human' });
  assert.equal(calls.filter(c => c.key === login).length, 3);
  assert.notEqual(session.imrpressToken?.token, 'new-token');
});

test('IMR Press 明确密码错误才停用账号，登录签名错误或缺令牌不误判', async t => {
  const { data, ctx, run, calls } = mock(t);
  ctx.getCred = async () => cred;
  chrome.tabs.query = async () => [];
  data[login] = () => ({ http: 400, code: 'synthetic', msg: 'Incorrect email or password.' });
  await assert.rejects(run(), { code: 'auth-rejected' });
  data[login] = () => ({ http: 400, code: 'S00005', msg: 'Invalid signature.' });
  await assert.rejects(run(), { code: 'parse-error' });
  data[login] = {};
  await assert.rejects(run(), { code: 'parse-error' });
  assert.deepEqual(calls.map(c => c.key), [login, login, login]);
});

const local = new URL('./fixtures.local/adapt-imrpress/', import.meta.url);
const files = ['empty-getNum', 'draft-getNum', 'empty-selectPage-processing', 'draft-selectPage-processing',
  'empty-selectPage-accepted', 'empty-selectPage-rejected', 'empty-coAuthor-selectPage', 'draft-coAuthor-selectPage', 'draft-selectPage-incomplete'];
const missing = files.filter(f => !existsSync(new URL(f + '.json', local)));
test('IMR Press 本地空账号及只有草稿的分组和合著响应均为零篇正式稿', {
  skip: missing.length ? '缺少本机样本：' + missing.map(f => f + '.json').join('、') : false,
}, async t => {
  const read = name => JSON.parse(readFileSync(new URL(name + '.json', local))).data;
  const { data, run } = mock(t);
  for (const kind of ['empty', 'draft']) {
    data[count] = read(kind + '-getNum');
    data.Under_Processing = read(kind + '-selectPage-processing');
    data.Accepted = read('empty-selectPage-accepted');
    data.Rejected = read('empty-selectPage-rejected');
    data[co] = read(kind + '-coAuthor-selectPage');
    assert.deepEqual(await run(), { items: [] });
  }
  // 单独把真实草稿行送入行解析，验证空标题不会当作损坏的正式稿。
  data[co] = read('draft-selectPage-incomplete');
  assert.deepEqual(await run(), { items: [] });
});

test('IMR Press 单页切换只捕获登录表单，出现错误提示就丢弃暂存', async () => {
  const { document } = parseHTML(`<html><body><form class="el-form"><input placeholder="Email">
    <input type="password" placeholder="Password"><button class="el-button--primary">Login</button></form></body></html>`);
  const location = new URL(imr.openUrl), window = {}, messages = [], timers = [];
  window.top = window;
  document.querySelector('input[type=password]').getClientRects = () => [{}];
  const runtime = { id: 'demo', onMessage: { addListener() {} }, sendMessage: async msg => {
    messages.push(msg);
    return { role: 'normal', capture: true };
  } };
  runInNewContext(readFileSync(new URL('../content/login.js', import.meta.url), 'utf8'), {
    window, document, location, URL, chrome: { runtime }, addEventListener() {}, setTimeout: fn => timers.push(fn),
  });
  await new Promise(setImmediate);
  document.querySelector('[placeholder=Email]').value = cred.username;
  document.querySelector('input[type=password]').value = cred.password;
  location.pathname = '/register';
  document.querySelector('button').click();
  assert.equal(messages.length, 1);
  location.pathname = '/login';
  document.querySelector('button').click();
  document.body.insertAdjacentHTML('beforeend', '<div class="el-message--error">Failed</div>');
  timers[0]();
  assert.deepEqual(messages.map(m => m.type), ['tracker:hello', 'tracker:capture', 'tracker:loginError']);
  assert.deepEqual([messages[1].platform, messages[1].username, messages[1].password], [imr.id, cred.username, cred.password]);
});

test('IMR Press 缓存被挤下线 A11016，页面仍开着就清缓存并提示登录', async t => {
  const { ctx, site, session, data, calls, run } = mock(t);
  ctx.getCred = async () => cred;
  site.token = null;
  session.imrpressToken = { token: 'old-token', savedAt: cred.savedAt };
  data[count] = () => ({ http: 401, ...denied('A11016') });
  await assert.rejects(run(), { code: 'need-human' });
  assert.deepEqual(calls.map(c => c.path), [count]);
  assert.ok(!session.imrpressToken);
});

test('IMR Press 网页登录优先于旧缓存和已保存账号，关页后仍共享令牌', async t => {
  const { ctx, session, calls, run } = mock(t);
  ctx.getCred = async () => cred;
  session.imrpressToken = { token: 'old-token', savedAt: cred.savedAt };
  await run();
  assert.equal(session.imrpressToken.token, 'unit-token');
  chrome.tabs.query = async () => [];
  await run();
  assert.equal(calls.length, 10);
  assert.ok(calls.every(c => c.Authorization === 'Bearer unit-token'));
});

test('IMR Press 无页面且缓存被挤掉，清掉 A11016 后只登录一次', async t => {
  const { ctx, session, calls, data, run } = mock(t);
  ctx.getCred = async () => cred;
  chrome.tabs.query = async () => [];
  session.imrpressToken = { token: 'old-token', savedAt: cred.savedAt };
  data[count] = () => calls.length === 1 ? { http: 401, ...denied('A11016') } : ok(zero);
  assert.deepEqual(await run(), { items: [] });
  assert.deepEqual(calls.map(c => c.key), [count, login, count, 'Under_Processing', 'Accepted', 'Rejected', co]);
  assert.equal(session.imrpressToken.token, 'saved-token');
});

test('IMR Press 登录页、休眠页或查询中刚打开的网页均阻止后台续登', async t => {
  const { ctx, site, session, calls, data, run } = mock(t);
  ctx.getCred = async () => cred;
  site.token = null;
  for (const attrs of [{}, { discarded: true }, { frozen: true }]) {
    chrome.tabs.query = async () => [{ id: 4, url: base + '/login', ...attrs }];
    await assert.rejects(run(), { code: 'need-human' });
  }
  assert.equal(calls.length, 0);
  session.imrpressToken = { token: 'stale', savedAt: cred.savedAt };
  chrome.tabs.query = async () => calls.length ? [{ id: 4, url: base + '/login' }] : [];
  data[count] = () => ({ http: 401, ...denied('A11015') });
  await assert.rejects(run(), { code: 'need-human' });
  assert.deepEqual(calls.map(c => c.path), [count]);
});

test('IMR Press 网页旧令牌失效时保留并复用有效缓存，不重登', async t => {
  const { session, data, calls, run } = mock(t);
  session.imrpressToken = { token: 'valid-cache' };
  data[count] = () => calls.length === 1 ? { http: 401, ...denied('A11016') } : ok(zero);
  assert.deepEqual(await run(), { items: [] });
  assert.equal(calls[0].Authorization, 'Bearer unit-token');
  assert.ok(calls.slice(1).every(c => c.Authorization === 'Bearer valid-cache'));
  assert.equal(session.imrpressToken.token, 'valid-cache');
});

test('IMR Press 旧查询迟到的成功或 401 都不覆盖网页刚换的令牌', async t => {
  const { session, data, run } = mock(t);
  for (const res of [ok(zero), { http: 401, ...denied('A11016') }]) {
    session.imrpressToken = { token: 'old' };
    data[count] = () => {
      session.imrpressToken = { token: 'new' };
      data[count] = zero;
      return res;
    };
    await run();
    assert.equal(session.imrpressToken.token, 'new');
  }
});

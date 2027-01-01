import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/fake.mjs';
import { parseHTML } from 'linkedom';
import { s1Page } from '../lib/extract.js';
import { B, pair } from '../lib/i18n.js';
import { loginOwner, rexOwner } from '../lib/accounts.js';
import { cleanVault, mergeVault, restoreAccounts } from '../lib/backup.js';
import { credentialSummary } from '../lib/vault.js';
import { applyResults, snapshot } from '../lib/store.js';
import { rotate, ROTATION, withCookies } from '../lib/rotation.js';
import rex from '../adapters/rex.js';
import web from '../adapters/web.js';
import scholarone, { scholaroneReadStatus } from '../adapters/scholarone.js';

const a = { username: 'demo-one', password: 'offline-a', savedAt: 1 };
const b = { username: 'demo-two', password: 'offline-b', savedAt: 2 };

test('旧库与多账号备份按登录名合并，单独拦截移除的账号，摘要不带密码', async () => {
  for (const id of ['ieee', 'scholarone', 'scholarone:demo', 'em:demo', 'emsubmit']) {
    const local = { creds: { [id]: a } };
    const incoming = cleanVault({ creds: { [id]: { ...b, others: [{ ...a, username: 'DEMO-ONE' }, {}] } } });
    const { vault } = mergeVault(local, incoming);
    const c = (await credentialSummary(vault)).creds[id];
    assert.equal(c.others?.length, 1, id);
    assert.doesNotMatch(JSON.stringify(c), /offline/);
    const owner = await loginOwner(id, a.username);
    const removedAccounts = { [owner.accountId]: { id, keys: [] } };
    assert.deepEqual((await restoreAccounts({}, { removedAccounts }, vault.creds, {})).removedAccounts, {});
    await restoreAccounts({ removedAccounts }, {}, {}, incoming.creds);
    assert.equal(incoming.creds[id].username, b.username);
    assert.ok(!incoming.creds[id].others);
  }
});

function fixture(t, id = 'ieee') {
  // 只在 ScholarOne 轮换用例开启。
  const previous = { ...ROTATION };
  ROTATION.scholarone = false;
  t.after(() => Object.assign(ROTATION, previous));
  const mem = {}, logs = [], reads = [];
  let jar = [];
  const local = {
    get: async () => structuredClone(mem),
    set: async (patch) => Object.assign(mem, structuredClone(patch)),
    remove: async (key) => { delete mem[key]; },
  };
  chrome.storage = { local, session: local };
  chrome.tabs = { query: async () => [] };
  const scholar = id.startsWith('scholarone');
  const cookie = (domain, value) => ({ name: id === 'ieee' ? 'session' : scholar ? 'SESSION' : 'EMSessionID', domain, hostOnly: true,
    path: id.startsWith('em') ? '/Demo/' : '/', secure: id === 'ieee',
    httpOnly: true, sameSite: 'lax', storeId: '0', session: true, value });
  const host = id === 'ieee' ? 'ieee.submission.researchexchange.com' :
    scholar ? 'mc.manuscriptcentral.com' : 'www.editorialmanager.com';
  const login = (user) => jar.push(cookie(host, user));
  const current = () => jar.find((c) => c.domain === host)?.value;
  login(a.username);
  const original = structuredClone(jar);
  chrome.cookies = {
    getAll: async ({ domain }) => structuredClone(jar.filter((c) => c.secure && c.domain.endsWith('.' + domain))),
    get: async ({ url, name, partitionKey }) => {
      const u = new URL(url);
      assert.equal(u.protocol, 'https:');
      assert.deepEqual(partitionKey, {});
      return structuredClone(jar.find((c) => c.name === name && u.pathname.startsWith(c.path) &&
        (c.hostOnly ? u.hostname === c.domain : u.hostname.endsWith(c.domain))) || null);
    },
    set: async ({ url, domain, ...args }) => {
      const d = domain || new URL(url).hostname;
      jar = jar.filter((c) => c.domain !== d || c.name !== args.name);
      if (args.expirationDate === 1) return null;
      const c = { ...args, domain: d, hostOnly: !domain, session: !args.expirationDate };
      jar.push(c);
      return c;
    },
  };
  const ctx = {
    log: (...args) => logs.push(args), alive: () => true, settings: {},
    getCreds: async () => [a, b].map((cred) => ({ ...cred, id })),
    getCred: async () => ({ ...a, id }), getState: async () => mem,
    setState: local.set, updateState: async (fn) => local.set(fn(mem)),
    signIn: async (opts) => {
      assert.equal(current(), undefined);
      login(opts.credential.username);
      return opts.check({ attempts: 1 });
    },
    request: async (url) => {
      const user = current();
      const self = url.endsWith('/user');
      reads.push([self ? 'self' : 'read', user]);
      const hit = (id) => ({ actualStage: { data: { editorialReferenceCode: id, state: 'Submitted' } } });
      return { url, status: 200, contentType: 'application/json', text: JSON.stringify(
        self ? { userId: user, username: user } : { hits: [hit(user), hit('SHARED')] }) };
    },
  };
  t.mock.method(globalThis, 'setTimeout', (fn) => setImmediate(fn));
  return { ctx, mem, reads, logs, login, current, restored: () => assert.deepEqual(jar, original) };
}

function enable(platform) {
  assert.equal(ROTATION[platform], false);
  ROTATION[platform] = true;
}

test('多个手填账号都没有成功登录记录时不擅自选择一个登录', async (t) => {
  const { ctx } = fixture(t);
  ctx.request = async () => ({ status: 401 });
  let opened = false;
  ctx.signIn = async () => { opened = true; return null; };
  await assert.rejects(rex.run(ctx), { code: 'need-credential' });
  assert.equal(opened, false);
});

function expiredRex(ctx) {
  const selected = [];
  let user;
  ctx.request = async (url) => !user ? { status: 401 } : {
    status: 200, url, contentType: 'application/json', text: JSON.stringify(url.endsWith('/user')
      ? { userId: 'id-' + user, username: user } : { hits: [] }),
  };
  ctx.signIn = async (opts) => {
    user = opts.credential.username;
    selected.push(user);
    return opts.check({ attempts: 1 });
  };
  return selected;
}

test('关闭轮换仍续登 ReX，原账号从本人编号找到，空看板也能确认，下次不被新填账号顶替', async (t) => {
  const { ctx, mem } = fixture(t);
  const owner = await rexOwner('id-' + b.username, await loginOwner('ieee', b.username));
  mem.accountLinks = { [owner.accountId]: owner };
  mem.rexAccount = owner.accountId;
  mem.rotationStopped = true;
  ctx.getCreds = async () => [{ ...a, id: 'ieee', source: 'captured', savedAt: 9 }, { ...b, id: 'ieee' }];
  const selected = expiredRex(ctx);
  await rex.run(ctx);
  assert.deepEqual(selected, [b.username]);
  delete mem.rexAccount;
  const again = expiredRex(ctx);
  await rex.run(ctx);
  assert.deepEqual(again, [b.username]);
});

for (const skip of ['removed', 'rejected', 'unknown']) test('关闭轮换回退到最近确认成功的登录，跳过 ' + skip, async (t) => {
  const { ctx, mem } = fixture(t);
  const owner = await loginOwner('ieee', a.username);
  if (skip !== 'unknown') mem.rexAccount = owner.accountId;
  if (skip === 'removed') mem.removedAccounts = { [owner.accountId]: { id: 'ieee' } };
  ctx.getCreds = async () => [
    { ...a, id: 'ieee', savedAt: 20, rejected: skip === 'rejected', source: skip === 'unknown' ? 'manual' : 'captured' },
    { ...b, id: 'ieee', source: 'captured' },
  ];
  const selected = expiredRex(ctx);
  await rex.run(ctx);
  assert.deepEqual(selected, [b.username]);
});

for (const blocked of [false, true]) test('关闭轮换仍续登 ScholarOne，优先原令牌账号，跳过本刊错密 ' + blocked, async (t) => {
  const { ctx, mem } = fixture(t, 'scholarone:demo');
  const user = await loginOwner('scholarone', b.username);
  mem.tokens = { demo: { pairs: [['XIK_CUR_USER_ID', 'expired']], roleId: 'r', login: user } };
  if (blocked) mem.rotationRejected = { ['demo:' + user.accountId]: b.savedAt };
  ctx.getCreds = async () => [{ ...a, id: 'scholarone:demo', source: 'captured' }, { ...b, id: 'scholarone' }];
  ctx.extract = async (_, page) => page;
  const submits = [];
  ctx.request = async (url, { form }) => {
    if (!form?.has('PASSWORD')) return { text: { kind: 'login', action: url, loginAction: 'submit', pairs: [] } };
    submits.push([form.get('USERID'), form.get('PASSWORD')]);
    return { text: { kind: 'dashboard', roleId: 'r', pairs: [['XIK_CUR_USER_ID', 'new']], queues: [], rows: [{ id: 'S' }] } };
  };
  const result = await scholarone.run(ctx);
  const expected = blocked ? a : b;
  assert.deepEqual(submits, [[expected.username, expected.password]]);
  assert.equal(result.items[0].owner.shortName, expected.username);
});

for (const [id, identity] of [['em:demo', false], ['em:demo', true], ['emsubmit', true]])
test('经典 EM 不提供轮换，仍续登并保留归属，在清掉失效会话前认出原账号 ' + id + ' identity=' + identity, async (t) => {
  const { ctx, mem } = fixture(t, id);
  const getCreds = ctx.getCreds;
  ctx.getCreds = key => key === id ? getCreds(key) : [];
  const site = 'editorialmanager.com/demo';
  const owner = await loginOwner(id, b.username);
  mem['emLogin:' + site] = owner;
  mem.pages = { [site]: { site, url: 'https://www.editorialmanager.com/demo/default.aspx', journal: 'demo' } };
  let signed = false;
  ctx.request = async (url) => ({ url, ok: true });
  ctx.extract = async (kind) => kind === 'emIdentity' ? identity : {
    login: !signed, menu: signed, tables: 0, folders: [], frames: [], rows: signed ? [{ id: 'E', status: 'Submitted' }] : [],
  };
  const selected = [];
  ctx.signIn = async (opts) => {
    assert.equal(mem['emLogin:' + site], undefined);
    assert.equal(opts.credId, id);
    selected.push(opts.credential.username);
    signed = true;
    return opts.check({ attempts: 1 });
  };
  const result = await web.run(ctx);
  assert.deepEqual(selected, [b.username]);
  assert.deepEqual(result.items[0].owner, owner);
  delete mem['emLogin:' + site];
  signed = false;
  await web.run(ctx);
  assert.deepEqual(selected, [b.username, b.username]);
  assert.equal('em' in ROTATION, false);
});

test('同批合著稿只提醒一次、归属两人，已移除账号先返回也不能遮住另一人的稿件', async (t) => {
  const { mem } = fixture(t);
  const owners = await Promise.all([a, b].map((c) => loginOwner('ieee', c.username)));
  const rows = owners.map((owner) => ({ key: 'rex:S', platform: 'rex', status: 'Submitted', submittedAt: Date.now(), owner }));
  assert.equal((await applyResults(snapshot(rows), { firstRun: false })).length, 1);
  assert.deepEqual(mem.items['rex:S'].owners, owners);
  mem.items = {};
  mem.removedAccounts = { [owners[0].accountId]: { id: 'ieee' } };
  await applyResults(snapshot(rows), { firstRun: false });
  assert.deepEqual(mem.items['rex:S'].owners, [owners[1]]);
});

test('ReX 没有轮换开关，只读当前登录，保留未查账号的稿件', async (t) => {
  const { ctx, mem, reads, restored } = fixture(t);
  const other = { key: 'rex:old', platform: 'rex', status: 'Submitted', owners: [await loginOwner('ieee', b.username)] };
  mem.items = { [other.key]: other };
  await applyResults(snapshot((await rex.run(ctx)).items), { firstRun: false });
  assert.deepEqual(mem.items[other.key], other);
  assert.deepEqual(reads.filter(([x]) => x === 'read'), [['read', a.username]]);
  assert.equal('rex' in ROTATION, false);
  restored();
});

test('各主机按名补取，和已枚举的父域 Cookie 去重，恢复属性不符时禁止复核', async (t) => {
  fixture(t, 'scholarone:demo');
  const hosts = ['mc.manuscriptcentral.com', 'mc03.manuscriptcentral.com'];
  const shared = { url: 'https://' + hosts[0] + '/', domain: '.manuscriptcentral.com', path: '/',
    name: 'AWSALB', value: 'shared', secure: true, httpOnly: true, sameSite: 'lax', storeId: '0' };
  await chrome.cookies.set(shared);
  const get = t.mock.method(chrome.cookies, 'get');
  const set = chrome.cookies.set;
  const writes = t.mock.method(chrome.cookies, 'set', (args) => set(
    args.name === 'SESSION' && !args.expirationDate ? { ...args, httpOnly: false } : args));
  let verified = false;
  await assert.rejects(withCookies(hosts, async () => {}, async () => (verified = true)), { restoreFailed: true });
  assert.equal(verified, false);
  for (const host of hosts) for (const name of ['SESSION', 'AWSALB'])
    assert.ok(get.mock.calls.some(({ arguments: [q] }) => q.url === 'https://' + host + '/' && q.name === name));
  // 首次还原和失败后的重试各写一次。
  assert.equal(writes.mock.calls.filter(({ arguments: [q] }) => q.name === shared.name && !q.expirationDate).length, 2);
});

const rotationInfo = (logs) => logs.filter(([, level]) => level === 'info').map(([msg]) => pair(msg)[0]);

async function rotationFixture(t) {
  const id = 'scholarone:demo';
  const f = fixture(t, id);
  enable('scholarone');
  const owner = await loginOwner(id, a.username);
  const run = (verify = true) => rotate(f.ctx, {
    id, site: 'demo', owner, hosts: ['mc.manuscriptcentral.com'], warnings: [],
    read: async (cred) => { f.login(cred.username); f.reads.push(cred.username); return []; },
    verify: async () => verify,
  });
  return { ...f, run };
}

test('ScholarOne 开着站点或已移除不轮换，复核失败时恢复并停止轮换', async (t) => {
  const { ctx, mem, logs, reads, restored, run } = await rotationFixture(t);
  chrome.tabs.query = async () => [{ id: 7 }];
  await run();
  assert.deepEqual(ctx.deferred, [{ site: 'demo', scope: 'rotation' }]);
  assert.deepEqual(rotationInfo(logs), ['demo：网站页面已打开，跳过轮换']);
  chrome.tabs.query = async () => [];
  mem.removedAccounts = { [(await loginOwner('scholarone:demo', b.username)).accountId]: {} };
  await run();
  assert.deepEqual(reads, []);
  mem.removedAccounts = {};
  await run(false);
  assert.equal(mem.rotationStopped, true);
  assert.match(logs.find(([, level]) => level === 'error')[0], /demo.*Session mismatch/);
  await run();
  assert.deepEqual(reads, [b.username]);
  restored();
});

test('ScholarOne 作者中心打开时仅查原账号，不轮换或写 Cookie', async t => {
  const { ctx, mem, restored } = fixture(t, 'scholarone:demo');
  enable('scholarone');
  chrome.tabs.query = async () => [{ id: 7, status: 'complete', url: 'https://mc.manuscriptcentral.com/demo' }];
  chrome.tabs.sendMessage = async () => ({ session: 'original' });
  const writes = t.mock.method(chrome.cookies, 'set');
  const token = { roleId: 'author', pairs: [['XIK_CUR_USER_ID', 'original']] };
  mem.tokens = { demo: token };
  ctx.request = async () => ({ text: { ...token, kind: 'dashboard', rows: [{ id: 'OWN' }], queues: [] } });
  ctx.extract = async (_, page) => page;
  const result = await scholarone.run(ctx);
  assert.deepEqual(result.items?.map(it => it.manuscriptId), ['OWN']);
  assert.deepEqual(result.deferred, [{ site: 'demo', scope: 'rotation' }]);
  assert.equal(writes.mock.callCount(), 0);
  restored();
});

test('ScholarOne 轮换读取快照时用户打开页面，不清 Cookie', async t => {
  const { ctx, reads, restored, run } = await rotationFixture(t);
  const snapshots = t.mock.method(chrome.cookies, 'getAll');
  const writes = t.mock.method(chrome.cookies, 'set');
  chrome.tabs.query = async () => snapshots.mock.callCount() ? [{ id: 8 }] : [];
  await run();
  assert.equal(writes.mock.callCount(), 0);
  assert.deepEqual(reads, []);
  assert.deepEqual(ctx.deferred, [{ site: 'demo', scope: 'rotation' }]);
  restored();
});

test('临时 Cookie 清除异常时仍尽力清理并恢复，停止轮换且记录错误', async (t) => {
  const { run, mem, restored, logs } = await rotationFixture(t);
  const set = chrome.cookies.set;
  let failed = false;
  chrome.cookies.set = async (args) => {
    if (!failed && args.expirationDate === 1 && args.value === b.username) {
      failed = true;
      throw Error('private');
    }
    return set(args);
  };
  await run();
  assert.ok(failed);
  assert.ok(mem.rotationStopped);
  assert.match(logs.find(([, level]) => level === 'error')[0], /demo.*Cookie restore failed/);
  assert.doesNotMatch(JSON.stringify(logs), /private/);
  restored();
});

for (const interrupted of [false, true]) test(interrupted ? 'ScholarOne 还原后用户打开页面，不复核、不重复改写 Cookie' :
  'ScholarOne 先用原令牌，切换到单刊账号，恢复后仍使用原会话与原登录名', async (t) => {
  const id = 'scholarone:demo';
  const { ctx, mem, login, current, restored } = fixture(t, id);
  enable('scholarone');
  const owner = await loginOwner('scholarone', a.username);
  const writes = t.mock.method(chrome.cookies, 'set');
  chrome.tabs.query = async () => interrupted && writes.mock.callCount() >= 3 ? [{ id: 8 }] : [];
  const requests = [];
  const pairs = () => [['XIK_CUR_USER_ID', 'session-' + current()]];
  mem.tokens = { demo: { login: owner, pairs: pairs(), roleId: 'role' } };
  ctx.getCreds = async () => [{ ...b, id }, { ...a, id: 'scholarone' }];
  ctx.request = async (url, { form }) => {
    requests.push(form?.get('NEXT_PAGE') || 'GET');
    if (!form) return { text: { kind: 'login', action: url, loginAction: 'submit', pairs: [] } };
    if (form.has('USERID')) {
      assert.equal(current(), undefined);
      login(form.get('USERID'));
    }
    return { text: { kind: 'dashboard', roleId: 'role', pairs: pairs(), queues: [], rows: [{ id: current() }] } };
  };
  ctx.extract = async (_, page) => page;
  const result = await scholarone.run(ctx);
  if (interrupted) {
    assert.deepEqual(requests, ['AUTHOR_VIEW_MANUSCRIPTS', 'GET', 'HOME']);
    assert.equal(writes.mock.callCount(), 3, '清掉原会话、清掉临时会话、还原原会话');
    assert.equal(result.retryLater, true);
    assert.deepEqual(result.deferred, [{ site: 'demo', scope: 'rotation' }]);
    assert.ok(!mem.rotationStopped);
  } else assert.deepEqual(result.items.map((it) => it.owner.shortName), [a.username, b.username]);
  restored();
  assert.deepEqual(mem.tokens.demo.login, owner);
  assert.deepEqual(mem.tokens.demo.pairs, pairs());
});

async function emFixture(t, id = 'em:demo') {
  const f = fixture(t, id);
  const { ctx, mem, current, reads } = f;
  const site = 'editorialmanager.com/demo';
  const owner = await loginOwner(id, a.username);
  mem['emLogin:' + site] = owner;
  mem.pages = { [site]: { site, url: 'https://www.editorialmanager.com/Demo/default.aspx', journal: 'demo', emIdentity: id === 'emsubmit' } };
  ctx.request = async (url) => {
    if (url.endsWith('login.asp')) return { ok: true, url };
    reads.push(current());
    return { url, text: current() };
  };
  ctx.extract = async (name, text) => name === 'emIdentity' ? id === 'emsubmit' : {
    login: text === 'expired', menu: true, tables: 1, folders: [], frames: [],
    rows: [text, 'SHARED'].map((id) => ({ id, status: 'Submitted' })),
  };
  return { ...f, site, owner };
}

for (const id of ['em:demo', 'emsubmit']) test('经典 EM 只读当前账号，保留原会话归属 ' + id, async (t) => {
  const { ctx, mem, site, owner, reads, restored } = await emFixture(t, id);
  const result = await web.run(ctx);
  assert.deepEqual(result.items.map((it) => it.owner.shortName), [a.username, a.username]);
  await applyResults(snapshot(result.items), { firstRun: false });
  assert.deepEqual(mem.items['web:' + site + ':SHARED'].owners, [owner]);
  assert.deepEqual(reads, [a.username]);
  assert.deepEqual(mem['emLogin:' + site], owner);
  restored();
});

const authorLink = `<a href="javascript:setDataAndNextPage('XIK_CUR_ROLE_ID','author','AUTHOR_VIEW_MANUSCRIPTS')">Author</a>`;
const authorForm = (session, role) => `<form><input name="XIK_CUR_USER_ID" value="${session}">
  <input name="XIK_CUR_ROLE_ID" value="${role}"></form>${authorLink}`;
const emptyDashboard = `<script>var AKA_PAGE_NAME='AUTHOR_VIEW_MANUSCRIPTS';</script>${authorForm('second', 'author')}
  <div id="navigationDIV"><a href="javascript:showInstructions()">Legacy Instructions</a>
  <a href="javascript:setDataAndNextPage('MS_LIST_TO_DISPLAY',17,'AUTHOR_VIEW_MANUSCRIPTS')">5 Most Recent E-mails</a></div>`;

async function alternateScholar(t, page, rejected = false) {
  const f = fixture(t, 'scholarone:demo');
  const { ctx, mem, login, current } = f;
  enable('scholarone');
  const owner = await loginOwner('scholarone:demo', a.username);
  mem.tokens = { demo: { login: owner, pairs: [['XIK_CUR_USER_ID', 'first']], roleId: 'author' } };
  const loginForm = `<form><input name="USERID"><input type="password"><script>var loginAction = 'submit';</script></form>`;
  const seen = [];
  ctx.request = async (url, { form }) => {
    if (!form) return { url, text: loginForm };
    if (form.has('USERID')) {
      if (rejected) return { url, text: loginForm + '<div class="alert-error">Rejected DEMO-TWO offline-b</div>' };
      login(form.get('USERID'));
      return { url, text: `<script>var AKA_PAGE_NAME='HOME';</script>${authorForm('second', 'home')}` };
    }
    seen.push([current(), form.get('NEXT_PAGE'), form.get('XIK_CUR_ROLE_ID')]);
    return { url, text: current() === b.username ? page :
      authorForm('first', 'author') + '<table id="authorDashboardQueue"><tr><td data-label="id">EX-1</td></tr></table>' };
  };
  ctx.extract = (_, html, url) => s1Page(parseHTML('<html><body>' + html + '</body></html>').document, url);
  return { ...f, seen, result: await scholarone.run(ctx) };
}

test('ScholarOne 轮换从首页进入空作者看板，只列说明和邮件时成功读取零篇', async (t) => {
  const { seen, result, restored, logs } = await alternateScholar(t, emptyDashboard);
  assert.deepEqual(rotationInfo(logs), ['demo：另一个账号 0 篇']);
  assert.doesNotMatch(JSON.stringify(logs), /demo-one|demo-two|offline-/i);
  assert.deepEqual(seen, [a, b, a].map((c) => [c.username, 'AUTHOR_VIEW_MANUSCRIPTS', 'author']));
  assert.deepEqual(result.items.map((it) => it.manuscriptId), ['EX-1']);
  assert.deepEqual(result.warnings, []);
  restored();
});

test('ScholarOne 空看板记住本刊和凭据版本，不能把轮换账号当成原登录', async (t) => {
  const { mem } = await alternateScholar(t, emptyDashboard);
  const { accountId } = await loginOwner('scholarone:demo', b.username);
  assert.equal(mem.rotationRead?.['demo:' + accountId], b.savedAt);
  assert.ok(!mem.confirmedLogins[accountId]);
  const cred = { id: 'scholarone:demo', accountId, savedAt: b.savedAt };
  assert.equal(scholaroneReadStatus(mem, ['demo'], cred), 'ok');
  assert.equal(scholaroneReadStatus(mem, ['demo'], { ...cred, savedAt: b.savedAt + 1 }), undefined);
});

test('ScholarOne 默认账号部分拒绝、其他站点尚未读取时不能当成全部被拒', () => {
  const cred = { id: 'scholarone', accountId: 'a'.repeat(64), savedAt: 7 };
  const st = { rejected: { first: 'scholarone@7' }, rotationRejected: { ['second:' + cred.accountId]: 7 } };
  assert.equal(scholaroneReadStatus(st, [], cred), undefined);
  assert.equal(scholaroneReadStatus(st, ['first', 'second', 'pending'], cred), undefined);
  assert.equal(scholaroneReadStatus(st, ['first', 'second'], cred), 'rejected');
  assert.equal(scholaroneReadStatus(st, ['first', 'second'], { ...cred, savedAt: 8 }), undefined);
});

const rotationWarning = B('另一个账号未能读取', 'Could not check another account');
test('ScholarOne 有稿件队列但缺表时不能当作零篇，日志给出站点和解析原因，警告不变', async (t) => {
  const html = '<title>DEMO-TWO offline-b</title>' + emptyDashboard.replace('Legacy Instructions', 'Submitted Manuscripts');
  const { logs, result, restored } = await alternateScholar(t, html);
  assert.deepEqual(result.warnings, [rotationWarning]);
  const [zh, en] = pair(logs.find(([, level]) => level === 'warn')[0]);
  assert.match(zh, /demo.*parse-error：没有打开作者看板/);
  assert.match(en, /demo.*parse-error: The author dashboard did not open/);
  assert.doesNotMatch(JSON.stringify(logs), /demo-two|offline-b/i);
  restored();
});

test('ScholarOne 拒绝临时登录只记日志并跳过，不显示警告或回显凭据', async (t) => {
  const { ctx, logs, result } = await alternateScholar(t, '', true);
  assert.deepEqual(result.warnings, []);
  assert.match(logs.find(([, level]) => level === 'warn')[0], /demo.*auth-rejected.*拒绝/);
  assert.deepEqual(rotationInfo(logs), []);
  const writes = t.mock.method(chrome.cookies, 'set');
  assert.deepEqual((await scholarone.run(ctx)).warnings, []);
  assert.deepEqual(rotationInfo(logs), ['demo：另一个账号此前登录被拒，跳过']);
  assert.equal(writes.mock.callCount(), 0);
  assert.doesNotMatch(JSON.stringify(logs), /demo-two|offline-b/i);
});

test('ScholarOne 轮换的网络和解析失败逐刊记日志，相同警告只显示一次', async (t) => {
  const { ctx, logs, restored } = fixture(t, 'scholarone');
  enable('scholarone');
  const owner = await loginOwner('scholarone', a.username);
  const warnings = [];
  for (const [site, code] of [['demo-a', 'network'], ['demo-b', 'parse-error'], ['demo-c', 'network']]) {
    await rotate(ctx, {
      site, id: 'scholarone:' + site, hosts: ['mc.manuscriptcentral.com'], owner, warnings,
      read: async () => { throw Object.assign(new Error('offline'), { code }); },
      verify: async () => true,
    });
    restored();
  }
  assert.deepEqual(logs.filter(([, level]) => level === 'warn').map(([message]) => pair(message)[0]),
    ['demo-a：network：offline', 'demo-b：parse-error：offline', 'demo-c：network：offline']);
  assert.deepEqual(warnings, [rotationWarning]);
});

test('作者会话没有密码时，仍轮换唯一已保存的不同账号，复核时不顶替原身份', async t => {
  const f = fixture(t, 'scholarone:demo');
  const { ctx, mem, current, login, restored } = f;
  enable('scholarone');
  ctx.settings.captureLogins = true;
  ctx.getCreds = async () => [{ ...b, id: 'scholarone:demo' }];
  mem.tokens = { demo: { pairs: [['XIK_CUR_USER_ID', 'one']], roleId: 'author' } };
  const seen = [];
  ctx.request = async (url, { form }) => {
    if (!form) return { url, text: '<form><input name="USERID"><input type="password"><script>var loginAction = \'submit\';</script></form>' };
    if (form.has('USERID')) login(form.get('USERID'));
    const second = current() === b.username;
    seen.push(current());
    return { url, text: authorForm(second ? 'two' : 'one', 'author') +
      `<script>initializePendoMetadata({visitor:{person_id:${second ? 202 : 101}}})</script>
      <table id="authorDashboardQueue"><tr><td data-label="id">${second ? 'PAST' : 'NEW'}</td></tr></table>` };
  };
  ctx.extract = (_, html, url) => s1Page(parseHTML('<html><body>' + html + '</body></html>').document, url);
  const result = await scholarone.run(ctx);
  assert.deepEqual(seen, [a.username, b.username, a.username]);
  assert.deepEqual(result.items.map(r => r.manuscriptId), ['NEW', 'PAST']);
  assert.equal(Object.keys(mem.authors.demo).length, 2);
  assert.equal(mem.tokens.demo.accountId, result.items[0].owner.accountId);
  assert.equal(mem.tokens.demo.login, undefined);
  assert.equal(result.items[1].owner.loginId, (await loginOwner('scholarone:demo', b.username)).accountId);
  restored();
});

test('P1-2 临时读取期间其他服务器打开并写新 Cookie，恢复过程不能改写它', async t => {
  const { current, login } = fixture(t, 'scholarone:demo');
  const writes = t.mock.method(chrome.cookies, 'set');
  let opened = false;
  chrome.tabs.query = async () => opened ? [{ id: 7, url: 'https://mc03.manuscriptcentral.com/other' }] : [];
  await withCookies(['mc.manuscriptcentral.com'], async () => {
    opened = true;
    login('new-user');
  }, async () => false).catch(() => {});
  assert.deepEqual(writes.mock.calls.map(c => [c.arguments[0].value, c.arguments[0].expirationDate]), [[a.username, 1]]);
  assert.equal(current(), 'new-user');
});

test('P1-2 出现用户页面后不再清理临时登录或写回原值，保留父域 Cookie', async t => {
  const { current, login } = fixture(t, 'scholarone:demo');
  const writes = t.mock.method(chrome.cookies, 'set');
  let opened = false;
  chrome.tabs.query = async () => opened ? [{ id: 9, url: 'https://mc03.manuscriptcentral.com/other' }] : [];
  await withCookies(['mc.manuscriptcentral.com'], async () => {
    login('temporary');
    opened = true;
    await chrome.cookies.set({ url: 'https://mc.manuscriptcentral.com/', domain: '.manuscriptcentral.com',
      path: '/', name: 'route', value: 'user-route', secure: true, storeId: '0' });
  }, async () => true).catch(() => {});
  assert.deepEqual(writes.mock.calls.map(c => [c.arguments[0].value, c.arguments[0].expirationDate]),
    [[a.username, 1], ['user-route', undefined]]);
  assert.equal(current(), 'temporary');
});

const mc = 'https://mc.manuscriptcentral.com/';
const demo = mc + 'demo';
const fields = (url, form) => [url, ...['NEXT_PAGE', 'XIK_CUR_USER_ID', 'USERID'].map(k => form?.get(k))];
const loginPage = url => ({ kind: 'login', action: url, loginAction: 'submit', pairs: [] });
const panel = (session, cred) => ({ kind: 'dashboard', roleId: 'role', pairs: [['XIK_CUR_USER_ID', session]],
  visitor: { person: cred === a ? '111' : '222', userId: cred.username }, queues: [], rows: [{ id: session + '-PAPER' }] });
const firstRead = [demo, 'AUTHOR_VIEW_MANUSCRIPTS', 'A', null];
const getPage = url => [url, undefined, undefined, undefined];

for (const timing of ['same', 'other', 'created-closed', 'updated-closed', 'signout', 'blocked', 'worker'])
test('复审 ' + (['blocked', 'worker'].includes(timing) ? 'P1-2' : 'P1-1') + ' 轮换期间用户开页 ' + timing, async t => {
  const { ctx, mem, login, current } = fixture(t, 'scholarone:demo');
  enable('scholarone');
  const writes = t.mock.method(chrome.cookies, 'set');
  chrome.runtime = { getManifest: () => ({ content_scripts: [] }) };
  t.after(() => { delete chrome.runtime; });
  const { onContentMessage } = await import('../lib/page-messages.js');
  const { getWorker } = await import('../lib/worker.js');
  const calls = [], created = [], sent = [], tabs = [], user = { id: 7, url: timing === 'same' ? mc + 'other' : 'https://mc03.manuscriptcentral.com/other' };
  const listeners = new Set();
  const event = () => ({ addListener: f => listeners.add(f), removeListener: f => listeners.delete(f) });
  chrome.tabs.onCreated = event();
  chrome.tabs.onUpdated = event();
  chrome.tabs.query = async ({ url }) => tabs.filter(tab => url.includes('*.') || tab.url.startsWith(url.slice(0, -1)));
  chrome.windows = { getLastFocused: async () => ({ id: 1, type: 'normal' }) };
  t.after(() => { delete chrome.windows; });
  chrome.tabs.create = async ({ url }) => { created.push(url); return { id: 12 }; };
  chrome.tabs.update = async () => {};
  chrome.tabs.remove = async () => {};
  chrome.tabs.get = async id => {
    if (timing === 'worker') tabs.push(user);
    const sender = { tab: { id }, url: demo, frameId: 0 };
    const hello = await onContentMessage({ type: 'tracker:hello', platform: 'scholarone', loginForm: true }, sender);
    const attempt = await onContentMessage({ type: 'tracker:attempt' }, sender);
    sent.push([!!hello.username, attempt.ok]);
    getWorker(id).error ||= Object.assign(Error('stop'), { code: 'site-open' });
    return sender.tab;
  };
  mem.tokens = { demo: { ...panel('A', a), login: await loginOwner('scholarone:demo', a.username) } };
  ctx.extract = async (_, page) => page;
  ctx.request = async (url, { form }) => {
    calls.push(fields(url, form));
    if (!form) {
      if (timing === 'blocked') tabs.push(user);
      if (['blocked', 'worker'].includes(timing)) throw Object.assign(Error('blocked'), { code: 'blocked' });
      return { text: loginPage(url) };
    }
    if (!form.has('USERID')) return { text: panel('A', a) };
    if (timing.endsWith('closed')) {
      for (const f of listeners) timing.startsWith('created') ? f(user) : f(user.id, { url: user.url }, user);
      login('new-user');
    } else {
      tabs.push(user);
      if (timing !== 'signout') login(b.username);
    }
    return { text: panel('B', b) };
  };
  const result = await scholarone.run(ctx);
  const fallback = ['blocked', 'worker'].includes(timing);
  assert.deepEqual(calls, [firstRead, getPage(demo), ...(fallback ? [] : [[demo, 'HOME', null, b.username]])]);
  assert.equal(created.length, timing === 'worker' ? 1 : 0);
  assert.deepEqual(sent, timing === 'worker' ? [[false, false]] : []);
  assert.deepEqual(writes.mock.calls.map(c => [c.arguments[0].value, c.arguments[0].expirationDate]), [[a.username, 1]]);
  assert.equal(current(), timing.endsWith('closed') ? 'new-user' : fallback || timing === 'signout' ? undefined : b.username);
  assert.equal(mem.rotationStopped, true);
  assert.match(JSON.stringify(result.warnings), /mc\.manuscriptcentral\.com.*确认/);
  assert.equal(listeners.size, 0);
});

for (const home of [false, true]) test('复审 P1-4 批量续登已查完的期刊也必须校验返回身份，经过 HOME ' + home, async t => {
  const { ctx, mem } = fixture(t, 'scholarone:demo');
  const writes = t.mock.method(chrome.cookies, 'set');
  const calls = [], next = mc + 'next';
  ctx.settings.captureLogins = true;
  ctx.s1Sites = ['demo', 'next'];
  ctx.getCreds = async id => [{ ...a, id }];
  mem.tokens = { demo: { ...panel('A', a), login: await loginOwner('scholarone:demo', a.username) } };
  ctx.extract = async (_, page) => page;
  ctx.request = async (url, { form }) => {
    calls.push(fields(url, form));
    if (!form) return { text: loginPage(url) };
    if (url === next) return { text: panel('N', a) };
    const wrong = panel('B', b);
    if (home && form.has('USERID')) return { text: { ...wrong, kind: 'menu', visitor: undefined } };
    return { text: form.get('XIK_CUR_USER_ID') === 'A' ? panel('A', a) : wrong };
  };
  await scholarone.run(ctx);
  const after = mem.tokens.demo.pairs;
  ctx.s1Sites = ['demo'];
  const result = await scholarone.run(ctx);
  assert.deepEqual(calls, [firstRead, getPage(next), getPage(demo), [next, 'HOME', null, a.username], [demo, 'HOME', null, a.username],
    ...(home ? [[demo, 'AUTHOR_VIEW_MANUSCRIPTS', 'B', null]] : []), firstRead]);
  assert.deepEqual(after, panel('A', a).pairs);
  assert.deepEqual(result.items.map(it => it.manuscriptId), ['A-PAPER']);
  assert.equal(Object.keys(mem.authors.demo).length, 1);
  assert.equal(writes.mock.callCount(), 0);
});

test('复审 P1-2 仅补轮换时原令牌失效，续登前仍需全服空闲', async t => {
  const { ctx, mem } = fixture(t, 'scholarone:demo');
  const writes = t.mock.method(chrome.cookies, 'set');
  const calls = [];
  ctx.retryDeferred = [{ site: 'demo', scope: 'rotation' }];
  ctx.s1Sites = ['demo'];
  mem.tokens = { demo: { ...panel('A', a), login: await loginOwner('scholarone:demo', a.username) } };
  ctx.extract = async (_, page) => page;
  ctx.request = async (url, { form }) => {
    calls.push(fields(url, form));
    return { text: loginPage(url) };
  };
  let after = 0;
  chrome.tabs.query = async ({ url }) => calls.length && ++after > 1 && url.includes('*.')
    ? [{ id: 7, url: 'https://mc03.manuscriptcentral.com/other' }] : [];
  const result = await scholarone.run(ctx).catch(e => e);
  assert.deepEqual(calls, [firstRead]);
  assert.deepEqual(result.deferred, ctx.retryDeferred);
  assert.equal(writes.mock.callCount(), 0);
});

for (const late of [false, true]) test('三审 P2-1 新用户页迟到不误停轮换，复核时上报 ' + late, async t => {
  const { ctx, mem, login, restored } = fixture(t, 'scholarone:demo');
  enable('scholarone');
  const writes = t.mock.method(chrome.cookies, 'set'), calls = [];
  mem.tokens = { demo: { ...panel('A', a), login: await loginOwner('scholarone:demo', a.username) } };
  const report = () => { mem.tokens.demo = { ...mem.tokens.demo, at: 345, observedAt: ctx.s1Started + 10 }; };
  ctx.extract = async (_, page) => page;
  ctx.request = async (url, { form }) => {
    calls.push(fields(url, form));
    if (!form) return { text: loginPage(url) };
    if (form.has('USERID')) {
      login(b.username);
      return { text: panel('B', b) };
    }
    if (late && calls.length === 4) report();
    return { text: panel('A', a) };
  };
  // 首屏已入库，同刊手动上报已完成，查询标签时用户页已关闭。
  ctx.log = () => { if (!late && calls.length === 1) report(); };
  const result = await scholarone.run(ctx);
  assert.deepEqual(calls, late ? [firstRead, getPage(demo), [demo, 'HOME', null, b.username], firstRead] : [firstRead]);
  assert.deepEqual(writes.mock.calls.map(c => [c.arguments[0].value, c.arguments[0].expirationDate]),
    late ? [[a.username, 1], [b.username, 1], [a.username, undefined]] : []);
  restored();
  assert.ok(!mem.rotationStopped);
  assert.equal(mem.tokens.demo.at, 345);
  assert.deepEqual(result.deferred, [{ site: 'demo', scope: 'rotation' }]);
  assert.deepEqual(result.warnings, []);
});

test('三审 P3-2 中断保留受影响期刊，区别于 Cookie 恢复失败', async t => {
  const { ctx, mem, run } = await rotationFixture(t);
  let interrupted = false;
  chrome.tabs.query = async () => interrupted ? [{ id: 9, url: demo }] : [];
  const owner = await loginOwner('scholarone:demo', a.username);
  await rotate(ctx, { site: 'demo', hosts: ['mc.manuscriptcentral.com'], id: 'scholarone:demo', owner, warnings: [],
    read: async () => { interrupted = true; return []; }, verify: async () => true });
  assert.equal(mem.rotationStopped, true);
  assert.deepEqual(mem.rotationStop, { site: 'demo', interrupted: true });
  interrupted = false;
  await run();
  assert.ok(mem.rotationStopped);
});

test('三审 P2-1 写回后收到另一会话的迟到上报，不拿它复核原账号', async t => {
  const { ctx, mem, login, restored } = fixture(t, 'scholarone:demo');
  enable('scholarone');
  const calls = [];
  mem.tokens = { demo: { ...panel('A', a), login: await loginOwner('scholarone:demo', a.username) } };
  const set = chrome.cookies.set;
  const writes = t.mock.method(chrome.cookies, 'set', async c => {
    const result = await set(c);
    if (!c.expirationDate) mem.tokens.demo = { ...panel('C', a), observedAt: ctx.s1Started + 1 };
    return result;
  });
  ctx.extract = async (_, page) => page;
  ctx.request = async (url, { form }) => {
    calls.push(fields(url, form));
    if (!form) return { text: loginPage(url) };
    if (form.has('USERID')) { login(b.username); return { text: panel('B', b) }; }
    return { text: panel(form.get('XIK_CUR_USER_ID'), a) };
  };
  const result = await scholarone.run(ctx);
  assert.deepEqual(calls, [firstRead, getPage(demo), [demo, 'HOME', null, b.username]]);
  assert.deepEqual(writes.mock.calls.map(c => [c.arguments[0].value, c.arguments[0].expirationDate]),
    [[a.username, 1], [b.username, 1], [a.username, undefined]]);
  restored();
  assert.ok(!mem.rotationStopped);
  assert.deepEqual(mem.tokens.demo.pairs, panel('C', a).pairs);
  assert.deepEqual(result.deferred, [{ site: 'demo', scope: 'rotation' }]);
});

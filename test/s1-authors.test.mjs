import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import { events, mockLoginStorage, send, stored } from './helpers/background.mjs';
import { dashboard, profile } from './helpers/ieee-pages.mjs';
import { s1Page } from '../adapters/extract-scholarone.js';
import { s1Url } from '../lib/hosts.js';
import { trackS1Tab } from '../lib/checks.js';
import { credentialSummary } from '../lib/vault.js';

const script = readFileSync(new URL('../content/login.js', import.meta.url), 'utf8');
const site = 'delta-soc', url = s1Url(site);
const state = () => stored['state:scholarone'];
const accounts = () => state()?.authors?.[site] || {};
function setup(t) {
  mockLoginStorage(t);
  chrome.runtime.sendMessage = async m => m.name === 's1Page'
    ? { ok: true, data: s1Page(parseHTML(m.html).document, m.url) } : {};
  const unexpected = [], writes = t.mock.fn();
  chrome.cookies = { set: writes };
  t.mock.method(globalThis, 'fetch', (target, { body } = {}) => {
    unexpected.push([target, body?.get('NEXT_PAGE'), body?.get('XIK_CUR_USER_ID')]);
    throw Error('Unexpected network access');
  });
  t.after(() => {
    assert.deepEqual(unexpected, []);
    assert.equal(writes.mock.callCount(), 0);
  });
}
function page({ session = 'initial', user, email = profile, recovered = true } = {}) {
  return dashboard(site, '3', { recovered, email }).replace('value="session"', 'value="' + session + '"')
    .replace('country:""', user ? 'userId:"' + user + '"' : 'country:""');
}
const message = (msg, target = url) => new Promise(resolve =>
  events.message(msg, { tab: { id: 7, url: target }, url: target, frameId: 0 }, resolve));

async function visit(html, target = url) {
  const { document } = parseHTML(html);
  const window = {};
  document.forms = [...document.querySelectorAll('form')];
  for (const form of document.forms) form.elements = form.querySelectorAll('input');
  const replies = [];
  const runtime = { id: 'test', onMessage: { addListener() {} }, sendMessage(msg) {
    const reply = message(msg, target);
    replies.push(reply);
    return reply;
  } };
  window.top = window;
  runInNewContext(script, { chrome: { runtime }, window, document, location: new URL(target), URL });
  await replies[0];
  await new Promise(setImmediate);
  return Promise.all(replies);
}

for (const [method, suffix] of [['重置链接', '?URL_MASK=offline'], ['ORCID', '?code=offline'], ['Web of Science', '?sso=offline'], ['门户', '?s1m_id=offline']]) {
  test('ScholarOne ' + method + ' 回到作者中心，无密码也能登记，重复访问不重复建号', async t => {
    setup(t);
    await visit(page(), url + suffix);
    await visit(page());
    assert.equal(Object.keys(accounts()).length, 1);
    const token = state().tokens[site];
    assert.ok(accounts()[token.accountId]);
    assert.ok(!token.login);
    assert.deepEqual((await credentialSummary()).creds, {});
    assert.doesNotMatch(JSON.stringify(stored), /research@example|URL_MASK|initializePendoMetadata/);
  });
}

test('密码登录和重置链接共用作者账号表，同邮箱不同登录名分开，改名后不沿用旧密码', async t => {
  setup(t);
  await message({ type: 'tracker:capture', platform: 'scholarone', username: 'first', password: 'offline' });
  await visit(page({ user: 'first' }));
  const first = state().tokens[site].login.accountId;
  assert.equal(accounts()[first].loginId, first);
  await visit(page({ user: 'second', session: 'two' }));
  const second = state().tokens[site].accountId;
  assert.notEqual(first, second);
  assert.equal(Object.keys(accounts()).length, 2);
  await visit(page({ user: 'second', session: 'three' }));
  assert.equal(state().tokens[site].accountId, second);
  await visit(page({ user: 'changed', session: 'three' }));
  assert.notEqual(state().tokens[site].accountId, first);
  assert.ok(!state().tokens[site].login);
  assert.doesNotMatch(JSON.stringify(stored), /second|changed|offline/);
});

test('未启用记住登录、已暂停、非作者页、跨会话快照均不登记', async t => {
  setup(t);
  stored.settings = { captureLogins: false };
  await visit(page());
  stored.settings = { pausedChecks: ['scholarone:' + site] };
  await visit(page());
  stored.settings = {};
  await visit(page().replaceAll('AUTHOR_VIEW_MANUSCRIPTS', 'REVIEWER_VIEW_MANUSCRIPTS'));
  await message({ type: 'tracker:s1tokens', kind: 'dashboard', roleId: 'role',
    pairs: [['XIK_CUR_USER_ID', 'another']], snapshot: page() });
  assert.deepEqual(accounts(), {});
});

test('同刊 person_id 在改名、换邮箱、换会话后沿用，另一个同邮箱账号独立登记', async t => {
  setup(t);
  const author = (id, session, user, email) => page({ session, user, email }).replace('visitor: {', 'visitor: {person_id:' + id + ',');
  await visit(author(321456789, 'one', 'original'));
  const first = state().tokens[site].accountId;
  await visit(author(987654321, 'two', 'another'));
  assert.notEqual(state().tokens[site].accountId, first);
  await visit(author(321456789, 'three', 'renamed', 'renewed@example.org'));
  assert.equal(Object.keys(accounts()).length, 2);
  assert.equal(state().tokens[site].accountId, first);
  assert.doesNotMatch(JSON.stringify(stored), /321456789|987654321|renewed@example|original|renamed/);
});

test('作者页直接接收当前队列，不等待后台、不把缺少的队列判空，移除后页面不能写回', async t => {
  setup(t);
  const html = page().replace('visitor: {', 'visitor: {person_id:123456,');
  await visit(html);
  const id = state().tokens[site].accountId;
  const item = Object.values(stored.items)[0];
  assert.equal(item.platform, 'scholarone');
  assert.equal(item.status, 'Awaiting Admin Processing');
  assert.equal(item.owners[0].accountId, id);
  assert.equal(accounts()[id].complete, false);
  assert.equal(stored.platforms?.scholarone?.lastOkAt, undefined);
  await visit(html);
  assert.equal(stored.items[item.key].history.length, 1);
  const account = (await send('state')).s1Sessions[site][0];
  assert.equal(account.count, 1);
  assert.equal(account.exclusive, 1);
  assert.ok((await send('deleteCred', { id: 'scholarone:' + site, accountId: id, savedAt: account.savedAt })).ok);
  await tracker.enqueue('web');
  await visit(html.replace('value="initial"', 'value="returning"'));
  assert.ok(!stored.items[item.key]);
  assert.deepEqual(accounts(), {});
});

test('两个作者中心的稿件各有归属，空状态和草稿不覆盖已读队列', async t => {
  setup(t);
  await visit(page({ user: 'one' }));
  const key = Object.keys(stored.items)[0];
  const first = state().tokens[site].accountId;
  await visit(page({ user: 'two', session: 'other', recovered: false }));
  assert.equal(Object.keys(stored.items).length, 4);
  assert.equal(accounts()[first].expired, true);
  assert.equal(accounts()[state().tokens[site].accountId].complete, true);
  await visit(page({ user: 'one' }).replace('Awaiting Admin Processing', ''));
  await visit(page({ user: 'one' }).replace('Submitted Manuscripts', 'Drafts').replace('Awaiting Admin Processing', 'Draft'));
  assert.equal(stored.items[key].status, 'Awaiting Admin Processing');
  assert.equal(stored.items[key].owners.length, 1);
});

test('无密码会话失效后只提示该账号重登，已取到的准确状态不会消失', async t => {
  setup(t);
  const html = page().replace('visitor: {', 'visitor: {person_id:123456,');
  await visit(html);
  const id = state().tokens[site].accountId;
  const calls = [];
  globalThis.fetch.mock.mockImplementation(async (target, { body }) => {
    calls.push(body?.get('NEXT_PAGE'));
    return new Response('<form><input name="USERID"><input type="password"></form>');
  });
  await tracker.runPlatform('scholarone');
  assert.deepEqual(calls, ['AUTHOR_VIEW_MANUSCRIPTS']);
  const row = (await send('state')).s1Sessions[site][0];
  assert.equal(row.accountId, id);
  assert.equal(row.expired, true);
  assert.equal(Object.values(stored.items)[0].status, 'Awaiting Admin Processing');
  await visit(html.replace('value="initial"', 'value="new-session"'));
  assert.equal(accounts()[id].expired, false);
  assert.equal(Object.keys(accounts()).length, 1);
});

test('翻页身份漂移时丢弃异账号队列，不把该轮标为完整', async t => {
  setup(t);
  const html = page().replace('visitor: {', 'visitor: {person_id:123456,');
  await visit(html);
  const id = state().tokens[site].accountId;
  globalThis.fetch.mock.mockImplementation(async (target, { body }) => new Response(
    body.has('MS_LIST_TO_DISPLAY') ? page({ recovered: false }).replace('visitor: {', 'visitor: {person_id:987654,') : html));
  await tracker.runPlatform('scholarone');
  assert.equal(accounts()[id].complete, false);
  assert.equal(Object.keys(stored.items).length, 1);
  assert.ok(!Object.keys(stored.items).some(k => k.includes('OLD-')));
  assert.equal(stored.platforms.scholarone.status, 'partial');
});

test('打开作者页后立即离开也会定向补读其他队列，保留该账号归属', async t => {
  setup(t);
  await trackS1Tab(7, { url }, { id: 7, url });
  const html = page().replace('visitor: {', 'visitor: {person_id:123456,');
  await visit(html);
  const id = state().tokens[site].accountId;
  const calls = [];
  globalThis.fetch.mock.mockImplementation(async (target, { body }) => {
    calls.push([target, body.get('MS_LIST_TO_DISPLAY')]);
    return new Response(body.has('MS_LIST_TO_DISPLAY')
      ? dashboard(site, '4', { recovered: true, email: profile }).replace('value="session"', 'value="initial"')
        .replace('visitor: {', 'visitor: {person_id:123456,') : html);
  });
  await trackS1Tab(7, {});
  assert.deepEqual(calls, [[url, null], [url, '4']]);
  assert.equal(accounts()[id].complete, true);
  assert.equal(Object.keys(stored.items).length, 4);
  assert.ok(Object.values(stored.items).every(it => it.owners[0].accountId === id));
});

test('同一站内编号后续密码登录时复用同一账号，删除后无密码回跳不能恢复', async t => {
  setup(t);
  const html = page().replace('visitor: {', 'visitor: {person_id:123456,');
  await visit(html);
  const id = state().tokens[site].accountId;
  await message({ type: 'tracker:capture', platform: 'scholarone', username: 'local-user', password: 'offline' });
  await visit(html.replace('value="initial"', 'value="next"'));
  const view = await send('state');
  const saved = Object.values(view.creds.creds)[0];
  assert.equal(accounts()[id].loginId, saved.accountId);
  assert.equal(Object.keys(accounts()).length, 1);
  assert.equal(saved.count, 1);
  assert.deepEqual(view.s1Sessions, {});
  assert.ok((await send('deleteCred', { id: Object.keys(view.creds.creds)[0], accountId: saved.accountId })).ok);
  await tracker.enqueue('web');
  await visit(html);
  assert.equal(Object.keys(stored.items).length, 0);
  assert.deepEqual((await send('state')).s1Sessions, {});
});

test('无密码账号优先显示 User ID，其次资料邮箱，无可用字段才显示序号，明文不进稿件或备份', async t => {
  setup(t);
  const { collectBackup } = await import('../lib/restore.js');
  const { buildReport } = await import('../lib/report.js');
  const label = 'submission@example.org_new';
  const one = page({ user: label }).replace('visitor: {', 'visitor: {person_id:123456,');
  await visit(one);
  let view = await send('state');
  assert.equal(view.s1Sessions[site][0].username, label);
  assert.equal(Object.values(view.items)[0].accountLabel, undefined);
  // 同一站内编号后续页面只提供邮箱，仍保留已确认的可见登录名。
  await visit(page().replace('visitor: {', 'visitor: {person_id:123456,'));
  await visit(page({ session: 'two', recovered: false }).replace('visitor: {', 'visitor: {person_id:234567,'));
  view = await send('state');
  assert.deepEqual(view.s1Sessions[site].map(c => c.username), [label, profile]);
  for (const it of Object.values(view.items))
    assert.equal(it.accountLabel, it.manuscriptId.startsWith('OLD-') ? profile : label);
  assert.doesNotMatch(JSON.stringify([stored, await collectBackup(), await buildReport(view)]), /submission@example|research@example/);
  await visit(page({ session: 'two', recovered: false }).replace(/visitor: \{[^}]+\}/,
    'visitor: {person_id:234567,id:"opaque",email:"updated@example.org"}'));
  assert.equal((await send('state')).s1Sessions[site][1].username, 'updated@example.org');
  await visit(page({ session: 'three' }).replace(/visitor: \{[^}]+\}/, 'visitor: {person_id:345678}'));
  const last = (await send('state')).s1Sessions[site][2];
  assert.match(last.username, /^(作者账号|Author account) 3$/);
});

const actor = (n, user, session = 'A', queue = '3') =>
  dashboard(site, queue, { recovered: true, email: profile }).replace('value="session"', 'value="' + session + '"')
    .replace('visitor: {', 'visitor: {person_id:' + n + ',' + (user ? 'userId:"' + user + '",' : ''));
const capture = username => message({ type: 'tracker:capture', platform: 'scholarone', username, password: 'offline' });
const loginForm = `<form action="${url}"><input name="USERID"><input name="PASSWORD" type="password"><script>var loginAction='LOGIN';</script></form>`;
const paper = () => Object.values(stored.items || {})[0];
function requests(reply) {
  const calls = [];
  globalThis.fetch.mock.mockImplementation(async (target, { body }) => {
    calls.push([target, body?.get('XIK_CUR_USER_ID'), body?.get('MS_LIST_TO_DISPLAY'), body?.get('USERID')]);
    const html = await reply(body, calls.length);
    return html instanceof Response ? html : Object.defineProperty(new Response(html), 'url', { value: target });
  });
  return calls;
}

test('P1-1 首屏返回前同刊切换到 B，不能继续用 A 翻页或改写 B', async t => {
  setup(t);
  await visit(actor(101, 'alpha'));
  chrome.tabs.query = async () => [{ id: 7, url, status: 'complete' }];
  let current = 'A';
  chrome.tabs.sendMessage = async (_, m) => m.matchSession ? { session: current } : true;
  const calls = requests(async (_, i) => {
    if (i === 1) {
      current = 'B';
      await visit(actor(102, 'beta', current));
    }
    return actor(101, 'alpha', 'A', i === 1 ? '3' : '4');
  });
  await tracker.runPlatform('scholarone');
  assert.deepEqual(calls, [[url, 'A', null, null]]);
  assert.equal(state().tokens[site].pairs.find(([k]) => k === 'XIK_CUR_USER_ID')[1], 'B');
  assert.equal(Object.keys(stored.items).length, 1);
});

test('P1-1 被移除的 B 打开同刊，不能继续发 A 的请求', async t => {
  setup(t);
  await visit(actor(102, 'beta', 'B'));
  const id = state().tokens[site].accountId;
  stored.removedAccounts = { [id]: { id: 'scholarone:' + site, keys: [] } };
  await visit(actor(101, 'alpha'));
  await visit(actor(102, 'beta', 'B'));
  chrome.tabs.query = async () => [{ id: 7, url, status: 'complete' }];
  chrome.tabs.sendMessage = async (_, m) => m.matchSession ? { session: 'B' } : true;
  const calls = requests(() => loginForm);
  await tracker.runPlatform('scholarone');
  assert.deepEqual(calls, []);
});

for (const failed of [true, false]) test('P1-3 失败或改走其他登录流程不能将 A 的密码绑给 B ' + failed, async t => {
  setup(t);
  await capture('alpha');
  if (failed) await message({ type: 'tracker:hello', platform: 'scholarone', loginForm: true });
  await visit(actor(102, 'beta', 'B'), url + (failed ? '?code=offline' : ''));
  assert.deepEqual((await credentialSummary()).creds, {});
  assert.ok(!state().tokens[site].login);
  assert.ok(!accounts()[paper().owners[0].accountId].loginId);
});

for (const backend of [false, true]) test('P1-4 同一 person 改名后旧凭据不能再控制稿件 ' + backend, async t => {
  setup(t);
  await capture('alpha');
  await visit(actor(101, 'alpha'));
  const id = state().tokens[site].accountId;
  if (backend) {
    const calls = requests(body => actor(101, 'renamed', 'A', body.get('MS_LIST_TO_DISPLAY') || '3'));
    await tracker.runPlatform('scholarone');
    assert.deepEqual(calls.slice(0, 2), [[url, 'A', null, null], [url, 'A', '4', null]]);
  } else await visit(actor(101, 'renamed'));
  const view = await send('state');
  const [key, cred] = Object.entries(view.creds.creds)[0];
  assert.equal(cred.count, 0);
  assert.equal(view.s1Sessions[site][0].count, backend ? 4 : 1);
  assert.equal(view.s1Sessions[site][0].accountId, id);
  assert.ok(!stored.accountLinks?.[id] && !paper().owners[0].loginId && !state().tokens[site].login);
  const retry = requests(() => loginForm);
  await send('deleteCred', { id: key, accountId: cred.accountId, savedAt: cred.savedAt });
  await tracker.enqueue('web');
  assert.deepEqual(retry, [[url, 'A', null, null]]);
  assert.deepEqual(paper().owners, [{ accountId: id }]);
});

test('P1-5 升级后旧登录摘要拦住同一作者的无密码回跳，允许其他已证实的合著者', async t => {
  setup(t);
  const { migrate } = await import('../lib/restore.js');
  const { loginOwner } = await import('../lib/accounts.js');
  const { accountId } = await loginOwner('scholarone:' + site, 'alpha');
  stored.removedAccounts = { [accountId]: { id: 'scholarone:' + site, keys: ['scholarone:delta-soc:DELTA-SOC-99-001'] } };
  await migrate();
  await visit(actor(101, 'alpha'));
  assert.ok(!paper());
  await visit(actor(102, 'beta', 'B'));
  assert.equal(paper().owners.length, 1);
  assert.equal(paper().owners[0].accountId, state().tokens[site].accountId);
});

test('P1-5 删除无密码 person 后密码登录也不能悄悄保存凭据', async t => {
  setup(t);
  const html = actor(101, 'alpha');
  await visit(html);
  const id = state().tokens[site].accountId;
  await send('deleteCred', { id: 'scholarone:' + site, accountId: id, savedAt: accounts()[id].at });
  await tracker.enqueue('web');
  await capture('alpha');
  await visit(actor(101, 'alpha', 'B'));
  assert.deepEqual((await credentialSummary()).creds, {});
  assert.ok(!paper());
});

test('P1-5 没有 visitor 时移除账号后不能为同一会话生成新归属', async t => {
  setup(t);
  const html = page().replace('initializePendoMetadata', 'disabled');
  await visit(html);
  const id = state().tokens[site].accountId;
  await send('deleteCred', { id: 'scholarone:' + site, accountId: id, savedAt: accounts()[id].at });
  await tracker.enqueue('web');
  await visit(html);
  assert.deepEqual(accounts(), {});
  assert.ok(!paper());
});

test('P1-6 请求本刊却返回异刊看板，不写入异刊记录、作者或刊名', async t => {
  setup(t);
  await visit(actor(101, 'alpha'));
  const original = structuredClone(state());
  const other = dashboard('alpha', '3').replace('visitor: {', 'visitor: {person_id:102,');
  const calls = requests(() => Object.defineProperty(new Response(other), 'url', { value: s1Url('alpha') }));
  await tracker.runPlatform('scholarone');
  assert.deepEqual(calls, [[url, 'A', null, null]]);
  assert.deepEqual(state().names, original.names);
  assert.deepEqual(structuredClone(state().tokens), original.tokens);
  assert.deepEqual(accounts(), original.authors[site]);
  assert.equal(Object.keys(stored.items).length, 1);
});

test('P1-7 关闭记住登录仍要核验每页的 person_id', async t => {
  setup(t);
  await capture('alpha');
  await visit(actor(101, 'alpha'));
  stored.settings = { captureLogins: false };
  const calls = requests((_, i) => i === 1 ? actor(101, 'alpha') : actor(102, 'beta', 'A', '4'));
  await tracker.runPlatform('scholarone');
  assert.deepEqual(calls, [[url, 'A', null, null], [url, 'A', '4', null]]);
  assert.equal(Object.keys(stored.items).length, 1);
  assert.equal(paper().owners.length, 1);
});

test('P1-8 普通续登拒绝的回显不进入日志、通知、推送和诊断', async t => {
  setup(t);
  const { setCredential } = await import('../lib/vault.js');
  const { buildReport } = await import('../lib/report.js');
  await setCredential('scholarone:' + site, 'PrivateLogin', 'offline');
  stored.settings = { push: { on: true, key: 'SCTtest' } };
  const notes = [], pushes = [], calls = [];
  chrome.notifications.create = async (_, n) => notes.push(n);
  globalThis.fetch.mock.mockImplementation(async (target, { body }) => {
    if (target !== url) { pushes.push(body.toString()); return Response.json({ code: 0 }); }
    calls.push(body?.get('USERID'));
    const html = loginForm + (body ? '<div class="alert-error">PrivateLogin secret@example.net</div>' : '');
    return Object.defineProperty(new Response(html), 'url', { value: url });
  });
  await tracker.runPlatform('scholarone');
  assert.deepEqual(calls, [undefined, 'PrivateLogin']);
  assert.ok(notes.length && pushes.length);
  const report = await buildReport(await send('state'));
  for (const value of [stored.logs, stored.platforms, notes, pushes, report])
    assert.doesNotMatch(JSON.stringify(value), /PrivateLogin|secret(?:@|%40)example/i);
});

test('P2-9 临时归属升级为 person 后只有一位所有者，删除能移除全部独有稿件', async t => {
  setup(t);
  await visit(page({ session: 'A', recovered: false }));
  await visit(actor(101, 'alpha', 'A', '4'));
  const id = state().tokens[site].accountId;
  for (const it of Object.values(stored.items)) assert.deepEqual(it.owners, [{ accountId: id }]);
  assert.equal((await send('state')).s1Sessions[site][0].exclusive, 3);
  await send('deleteCred', { id: 'scholarone:' + site, accountId: id, savedAt: accounts()[id].at });
  await tracker.enqueue('web');
  assert.equal(Object.keys(stored.items).length, 0);
});

test('P2-9 无 visitor 补查剩余队列沿用当前已识别的会话归属', async t => {
  setup(t);
  const html = q => actor(101, 'alpha', 'A', q).replace('initializePendoMetadata', 'disabled');
  await visit(html('3'));
  const id = state().tokens[site].accountId;
  const calls = requests(body => html(body.get('MS_LIST_TO_DISPLAY') || '3'));
  await tracker.runPlatform('scholarone');
  assert.deepEqual(calls, [[url, 'A', null, null], [url, 'A', '4', null]]);
  assert.equal(Object.keys(stored.items).length, 4);
  for (const it of Object.values(stored.items)) assert.deepEqual(it.owners, [{ accountId: id }]);
});

test('P2-10 翻页过期保留未读完的队列并在关页后补查一次', async t => {
  setup(t);
  await trackS1Tab(7, { url }, { id: 7, url });
  await visit(actor(101, 'alpha'));
  const id = state().tokens[site].accountId;
  const calls = requests((body, i) => i === 2 ? loginForm : actor(101, 'alpha', 'A', body.get('MS_LIST_TO_DISPLAY') || '3'));
  await tracker.runPlatform('scholarone');
  const expired = accounts()[id].expired;
  await trackS1Tab(7, {});
  assert.equal(expired, true);
  assert.deepEqual(calls, Array(2).fill([[url, 'A', null, null], [url, 'A', '4', null]]).flat());
  assert.equal(accounts()[id].complete, true);
  assert.equal(Object.keys(stored.items).length, 4);
});

test('P2-11 较晚送到的旧作者页不能改写当前状态、历史或通知', async t => {
  setup(t);
  const notes = [];
  chrome.notifications.create = async (_, n) => notes.push(n);
  await visit(actor(101, 'alpha').replace('Awaiting Admin Processing', 'Awaiting Decision'));
  await visit(actor(101, 'alpha'));
  assert.deepEqual([paper().status, paper().history.length, notes.length], ['Awaiting Decision', 1, 0]);
});

test('P2-12 只有脚本给出 AKA_PAGE_NAME 的空作者中心也能直接登记', async t => {
  setup(t);
  const html = dashboard('bravo', '16').replace('visitor: {', 'visitor: {person_id:101,')
    .replace('<input name="PAGE_NAME" value="AUTHOR_VIEW_MANUSCRIPTS">', "<script>var AKA_PAGE_NAME = 'AUTHOR_VIEW_MANUSCRIPTS';</script>");
  assert.equal(s1Page(parseHTML(html).document, url).kind, 'dashboard');
  await visit(html);
  assert.ok(accounts()[state().tokens[site].accountId]);
  assert.deepEqual(Object.values(stored.items || {}), []);
});

test('P1-8 多账号状态通知标题不能披露 ScholarOne 登录名', async t => {
  setup(t);
  const { notifyChanges } = await import('../lib/notifications.js');
  const notes = [];
  chrome.notifications.create = async (_, n) => notes.push(n);
  await capture('PrivateLogin');
  await visit(actor(101, 'PrivateLogin'));
  const first = paper();
  await capture('PrivateTwo');
  await visit(actor(102, 'PrivateTwo', 'B', '4'));
  await notifyChanges([{ type: 'status', item: first, from: 'Submitted' }], () => true);
  assert.equal(notes.length, 1);
  assert.doesNotMatch(JSON.stringify(notes), /PrivateLogin|PrivateTwo/);
});

test('P1-5 旧移除记录只有登录名摘要时，身份不明的新会话不能写回同稿', async t => {
  setup(t);
  const { loginOwner } = await import('../lib/accounts.js');
  const { accountId } = await loginOwner('scholarone:' + site, 'legacy');
  stored.removedAccounts = { [accountId]: { id: 'scholarone:' + site, keys: ['scholarone:delta-soc:DELTA-SOC-99-001'] } };
  await visit(page().replace('initializePendoMetadata', 'disabled'));
  assert.ok(!paper());
});

test('P1-1 同刊标签不能证明自己属于当前会话时不发请求', async t => {
  setup(t);
  await visit(actor(101, 'alpha'));
  chrome.tabs.query = async () => [{ id: 7, url, status: 'complete' }];
  chrome.tabs.sendMessage = async () => true; // 旧版内容脚本只能确认角色。
  const calls = requests(() => loginForm);
  await tracker.runPlatform('scholarone');
  assert.deepEqual(calls, []);
});

test('P1-3 已绑定的登录不能被缺少 User ID 的另一 person 继承', async t => {
  setup(t);
  await capture('alpha');
  await visit(actor(101, 'alpha'));
  const first = state().tokens[site].accountId;
  await capture('alpha');
  await visit(actor(102, undefined, 'B', '4'));
  const second = state().tokens[site].accountId;
  assert.notEqual(first, second);
  assert.ok(!accounts()[second].loginId);
  const view = await send('state');
  assert.equal(Object.values(view.creds.creds)[0].count, 1);
  assert.equal(view.s1Sessions[site][0].count, 3);
});

test('P1-4 已绑定密码的稿件只持有稳定编号，登录归属只查账号对应表', async t => {
  setup(t);
  await capture('alpha');
  await visit(actor(101, 'alpha'));
  const token = state().tokens[site];
  assert.deepEqual(paper().owners, [{ accountId: token.accountId }]);
  assert.equal(stored.accountLinks[token.accountId].loginId, token.login.accountId);
});

async function removeFirst() {
  const view = await send('state');
  const [id, entry] = Object.entries(view.creds.creds)[0] || ['scholarone:' + site, view.s1Sessions[site][0]];
  assert.ok((await send('deleteCred', { id, accountId: entry.accountId, savedAt: entry.savedAt })).ok);
  await tracker.enqueue('web');
}
async function restore(data, fresh = false) {
  const { restoreBackup } = await import('../lib/restore.js');
  if (fresh) for (const key of Object.keys(stored)) delete stored[key];
  await restoreBackup(data, () => true);
}
async function backup() {
  return structuredClone(await (await import('../lib/restore.js')).collectBackup());
}

test('复审 P1-3 同服另一刊已移除，仍须保护用户刚打开的页面', async t => {
  setup(t);
  const other = s1Url('alpha'), html = dashboard('alpha', '3').replace('visitor: {', 'visitor: {person_id:222,');
  await visit(html, other);
  const id = state().tokens.alpha.accountId;
  stored.removedAccounts = { [id]: { id: 'scholarone:alpha', keys: [] } };
  delete state().tokens.alpha;
  await visit(actor(101, 'alpha'));
  await visit(html, other);
  chrome.tabs.query = async () => [{ id: 7, url }, { id: 8, url: other }];
  chrome.tabs.sendMessage = async (_, m) => m.matchSession ? { session: 'A' } : true;
  const calls = requests(() => loginForm);
  await tracker.runPlatform('scholarone');
  assert.deepEqual([state().lastUserSite.mc, calls], ['alpha', []]);
  assert.ok(!state().tokens.alpha);
});

test('复审 P1-5 HOME(A) 后跳到没有 User ID 的作者页 B，暂存登录不能跨会话', async t => {
  setup(t);
  await capture('alpha');
  await visit(`<a href="javascript:go('XIK_CUR_ROLE_ID','role','AUTHOR_VIEW_MANUSCRIPTS')">Author</a>
    <form><input name="PAGE_NAME" value="HOME"><input name="XIK_CUR_USER_ID" value="A"></form>`);
  assert.ok(state().tokens[site]);
  await visit(actor(222, undefined, 'B', '4'));
  assert.deepEqual((await credentialSummary()).creds, {});
  assert.ok(!state().tokens[site].login);
  assert.equal((await send('state')).s1Sessions[site][0].count, 3);
});

for (const captureLogins of [true, false]) test('复审 P1-5 首屏缺资料，队列 4 首次明确返回另一登录 ' + captureLogins, async t => {
  setup(t);
  await capture('alpha');
  const first = actor(101, 'alpha').replace('initializePendoMetadata', 'disabled');
  await visit(first);
  stored.settings = { captureLogins };
  const calls = requests((_, n) => n === 1 ? first : actor(222, 'beta', 'A', '4'));
  await tracker.runPlatform('scholarone');
  assert.deepEqual(calls, [[url, 'A', null, null], [url, 'A', '4', null]]);
  assert.equal(Object.values((await send('state')).creds.creds)[0].count, 1);
  assert.equal(Object.keys(stored.items).length, 1);
});

for (const fresh of [true, false]) test('复审 P1-6 备份只恢复当前有效的登录映射，空设备 ' + fresh, async t => {
  setup(t);
  await capture('alpha');
  await visit(actor(101, 'alpha'));
  const data = await backup(), next = actor(101, fresh ? 'alpha' : 'renamed', 'B');
  if (!fresh) await visit(next);
  await restore(data, fresh);
  if (!fresh) assert.ok(!stored.accountLinks[state().tokens[site].accountId]);
  await visit(next);
  const view = await send('state');
  assert.equal(Object.values(view.creds.creds)[0].count, fresh ? 1 : 0);
  assert.equal(view.s1Sessions[site]?.length || 0, fresh ? 0 : 1);
  if (!fresh) {
    const retry = requests(() => loginForm);
    await removeFirst();
    assert.deepEqual(retry, [[url, 'B', null, null]]);
    assert.deepEqual(paper().owners, [{ accountId: state().tokens[site].accountId }]);
  }
});

for (const password of [true, false]) test('复审 P1-7 已移除的 person 换会话只回显 User ID，带表单 ' + password, async t => {
  setup(t);
  await visit(actor(101, 'alpha'));
  await removeFirst();
  if (password) await capture('alpha');
  await visit(page({ user: 'alpha', session: 'B' }));
  assert.deepEqual([(await credentialSummary()).creds, accounts(), !!paper()], [{}, {}, false]);
});

test('复审 P1-7 移除密码账号后换设备，同 person 改名不复活', async t => {
  setup(t);
  await capture('alpha');
  await visit(actor(101, 'alpha'));
  await removeFirst();
  await restore(await backup(), true);
  await visit(actor(101, 'renamed', 'B'));
  assert.deepEqual([!!paper(), accounts()], [false, {}]);
});

for (const person of [true, false]) test('复审 P2-8 User ID 在新会话升级为登录，返回 person ' + person, async t => {
  setup(t);
  await visit(page({ user: 'alpha', session: 'A' }));
  await capture('alpha');
  await visit(person ? actor(101, 'alpha', 'B') : page({ user: 'alpha', session: 'B' }));
  const before = [Object.keys(accounts()).length, paper().owners];
  const id = state().tokens[site].accountId;
  await removeFirst();
  assert.deepEqual([...before, !!paper()], [1, [{ accountId: id }], false]);
});

test('复审 P2-9 旧状态不写回，另一位共同作者的归属仍保留', async t => {
  setup(t);
  await visit(actor(101, 'alpha').replace('Awaiting Admin Processing', 'Awaiting Decision'));
  await visit(actor(222, 'beta', 'B'));
  const second = state().tokens[site].accountId;
  const counts = (await send('state')).s1Sessions[site].map(r => r.count);
  const retry = requests(() => loginForm);
  await removeFirst();
  assert.deepEqual(retry, [[url, 'B', null, null]]);
  assert.deepEqual([counts, paper()?.owners, paper()?.status, paper()?.history.length],
    [[1, 1], [{ accountId: second }], 'Awaiting Decision', 1]);
});

test('复审 P2-9 旧会话迟到不能撤销同一 person 的新密码、令牌和名称', async t => {
  setup(t);
  await visit(actor(101, 'alpha'));
  await capture('beta');
  await visit(actor(101, 'beta', 'B'));
  const original = structuredClone(state().tokens[site]);
  await visit(actor(101, 'alpha'));
  const view = await send('state');
  assert.deepEqual([Object.values(view.creds.creds)[0].count, view.s1Sessions, structuredClone(state().tokens[site])], [1, {}, original]);
});

test('复审 P2-10 首次完整后第二次翻页过期，关页重新补查一次', async t => {
  setup(t);
  await trackS1Tab(7, { url }, { id: 7, url });
  await visit(actor(101, 'alpha'));
  const id = state().tokens[site].accountId;
  const calls = requests((body, i) => i === 4 ? loginForm : actor(101, 'alpha', 'A', body.get('MS_LIST_TO_DISPLAY') || '3'));
  await tracker.runPlatform('scholarone');
  assert.equal(accounts()[id].complete, true);
  await tracker.runPlatform('scholarone');
  assert.equal(accounts()[id].expired, true);
  await trackS1Tab(7, {});
  assert.deepEqual(calls, Array(3).fill([[url, 'A', null, null], [url, 'A', '4', null]]).flat());
  assert.equal(accounts()[id].complete, true);
});

test('复审 P2-10 过期标记不当作新用户页，同轮续登可提交新会话', async t => {
  setup(t);
  await capture('alpha');
  await visit(actor(101, 'alpha'));
  const id = state().tokens[site].accountId;
  const calls = requests((body, n) => n <= 2 ? loginForm : actor(101, 'alpha', 'B', body.get('MS_LIST_TO_DISPLAY') || '3'));
  await tracker.runPlatform('scholarone');
  assert.deepEqual(calls, [[url, 'A', null, null], [url, undefined, undefined, undefined], [url, null, null, 'alpha'], [url, 'B', '4', null]]);
  assert.equal(accounts()[id].complete, true);
  assert.equal(state().tokens[site].pairs.find(([k]) => k === 'XIK_CUR_USER_ID')[1], 'B');
});

test('复审 P1-5 身份不全的 HOME 不足以跨页面继承登录', async t => {
  setup(t);
  await capture('alpha');
  await visit(`<a href="javascript:go('XIK_CUR_ROLE_ID','role','AUTHOR_VIEW_MANUSCRIPTS')">Author</a>
    <form><input name="PAGE_NAME" value="HOME"><input name="PAGE_TOKEN" value="page"></form>`);
  await visit(actor(222, undefined, 'B', '4'));
  assert.deepEqual((await credentialSummary()).creds, {});
  assert.ok(!state().tokens[site].login);
});

test('作者页没有 visitor 或题名时仍确认同次表单登录，只在后台读取时收稿', async t => {
  setup(t);
  const html = actor(101, 'alpha').replace('initializePendoMetadata', 'disabled').replace(/<td data-label="title">[^<]*<\/td>/g, '');
  await capture('alpha');
  await visit(html);
  assert.equal(Object.values((await credentialSummary()).creds)[0]?.username, 'alpha');
  assert.ok(!paper());
  assert.deepEqual(accounts(), {});
  await visit(html);
  const calls = requests((body, n) => n === 1 ? html : loginForm);
  await tracker.runPlatform('scholarone');
  assert.deepEqual(calls, [[url, 'A', null, null], [url, 'A', '4', null]]);
  assert.equal(paper().owners[0].shortName, 'alpha');
});

test('首屏只有资料邮箱且已切换，独立识别新作者，不承接原登录或写回另一队列', async t => {
  setup(t);
  await capture('alpha');
  await visit(page({ session: 'A', recovered: false }));
  const old = state().tokens[site].accountId;
  const calls = requests((body, n) => page({ session: 'A', recovered: n === 1, email: n === 1 ? 'new@example.org' : profile }));
  await tracker.runPlatform('scholarone');
  assert.deepEqual(calls, [[url, 'A', null, null], [url, 'A', '4', null]]);
  const fresh = state().tokens[site];
  assert.notEqual(fresh.accountId, old);
  assert.ok(!fresh.login && !accounts()[fresh.accountId].loginId);
  assert.deepEqual(stored.items['scholarone:delta-soc:DELTA-SOC-99-001'].owners, [{ accountId: fresh.accountId }]);
  assert.ok(Object.values(stored.items).filter(it => it.manuscriptId.startsWith('OLD-')).every(it =>
    it.owners.length === 1 && it.owners[0].accountId === old));
});

for (const interrupted of [true, false]) test('三审 P3-2 账号页持续提示，仅本刊已核验的用户页解除中断 ' + interrupted, async t => {
  setup(t);
  const { deferredHtml } = await import('../ui/common.js');
  const { setLang } = await import('../lib/i18n.js');
  await visit(actor(101, 'alpha'));
  Object.assign(state(), { rotationStopped: true, rotationStop: { site, interrupted } });
  stored.platforms = { scholarone: { status: 'ok', deferred: [{ site, scope: 'rotation' }] } };
  const render = async sites => deferredHtml(await send('state'), sites);
  setLang('zh');
  assert.match(await render([site]), /账号轮换已暂停/);
  assert.doesNotMatch(await render([site]), /关闭所有/);
  assert.equal(await render(['alpha']), '');
  setLang('en');
  assert.match(await render(), /Account rotation paused/i);
  await visit(dashboard('alpha', '3'), s1Url('alpha'));
  assert.ok(state().rotationStopped);
  await message({ type: 'tracker:s1tokens', roleId: 'role', pairs: [['XIK_CUR_USER_ID', 'A']] });
  assert.ok(state().rotationStopped);
  await visit(actor(222, 'second', 'B'), url + '?code=offline');
  assert.equal(!!state().rotationStopped, !interrupted);
  if (interrupted) {
    assert.ok(!state().rotationStop);
    assert.doesNotMatch(await render([site]), /Account rotation paused/i);
  }
});

test('三审 P3-3 已暂存的登录在作者页到达之前被移除，没有 User ID 也不能重新绑定', async t => {
  setup(t);
  const { setCredential } = await import('../lib/vault.js');
  const id = 'scholarone:' + site;
  await setCredential(id, 'alpha', 'offline');
  const { accountId } = (await credentialSummary()).creds[id];
  await capture('alpha');
  assert.ok((await chrome.storage.session.get('capture:7'))['capture:7']?.password);
  await removeFirst();
  await visit(actor(101, undefined));
  assert.equal((await chrome.storage.session.get('capture:7'))['capture:7'], undefined);
  assert.ok(stored.removedAccounts[accountId]);
  assert.deepEqual((await credentialSummary()).creds, {});
  assert.ok(!state().confirmedLogins?.[accountId]);
  assert.ok(!state().tokens?.[site]);
  assert.deepEqual(accounts(), {});
  assert.ok(!paper());
});

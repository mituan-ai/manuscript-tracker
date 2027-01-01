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
  t.mock.method(globalThis, 'fetch', () => { throw Error('Unexpected network access'); });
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

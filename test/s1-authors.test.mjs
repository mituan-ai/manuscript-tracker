import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import { events, mockLoginStorage, stored } from './helpers/background.mjs';
import { dashboard, profile } from './helpers/ieee-pages.mjs';
import { s1Page } from '../adapters/extract-scholarone.js';
import { s1Url } from '../lib/hosts.js';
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

import test from 'node:test';
import assert from 'node:assert/strict';
import { events, stored, tabRemoved } from './helpers/background.mjs';
import { problems } from '../lib/view.js';
import { setLang } from '../lib/i18n.js';
import { s1Url } from '../lib/hosts.js';

function setup(t, sites) {
  setLang('zh');
  t.mock.method(console, 'log', () => {});
  stored.settings = { scholaroneSites: sites, interval: 720, lang: 'zh' };
  const token = { pairs: [], roleId: 'r' };
  stored['state:scholarone'] = { tokens: Object.fromEntries(sites.map(site => [site, token])) };
  const tabs = [{ id: 9, url: s1Url('a'), status: 'complete', active: false }];
  const removed = [], requests = [], notes = [];
  chrome.tabs.query = async ({ url }) => tabs.filter(tab => tab.url.startsWith(url.slice(0, -1)));
  chrome.tabs.get = async id => tabs.find(tab => tab.id === id);
  chrome.tabs.remove = async id => removed.push(id);
  chrome.notifications.create = key => notes.push(key);
  t.mock.method(globalThis, 'fetch', async url => { requests.push(url); return new Response('ok'); });
  chrome.runtime.sendMessage = async () => ({ ok: true, data: { ...token, kind: 'dashboard', queues: [], rows: [] } });
  const issues = () => problems({ ...stored, adapters: [{ id: 'scholarone' }], running: [] });
  const check = async (scheduled = true) => {
    await tracker.runPlatform('scholarone', { scheduled });
    return stored.platforms.scholarone;
  };
  return { tabs, removed, requests, notes, issues, check };
}

async function pending(t, sites) {
  const f = setup(t, sites);
  const { url } = f.tabs[0];
  const address = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url)))).join('.');
  const session = { handed: { 9: { platform: 'scholarone', site: 'a', origin: new URL(url).origin, address } } };
  chrome.storage.session = { get: async () => structuredClone(session), set: async patch => Object.assign(session, patch), remove() {} };
  stored.platforms = { scholarone: { status: 'need-human', tabId: 9, message: 'ScholarOne a：请在登录标签页完成验证', lastRunAt: 1 } };
  return { ...f, session };
}

for (const [name, mixed, active] of [['单服', false, false], ['另一服成功', true, false], ['另一服成功且验证页在前台', true, true]]) {
  test('ScholarOne ' + name + '，保留交接和验证提示，不提示关闭验证页', async t => {
    const { tabs, session, removed, requests, notes, check, issues } = await pending(t, mixed ? ['a', 'b', 'mc03/c'] : ['a']);
    tabs[0].active = active;
    const p = await check();
    assert.deepEqual(requests, mixed ? [s1Url('mc03/c')] : []);
    assert.deepEqual(removed, []);
    assert.equal(session.handed[9]?.site, 'a');
    assert.equal(p.tabId, 9);
    assert.deepEqual(issues().map(i => [i.tabId, i.detail]), [[9, 'ScholarOne a：请在登录标签页完成验证']]);
    assert.deepEqual(notes, []);
    tabs.pop();
    await Promise.all(tabRemoved.map(fn => fn(9, { isWindowClosing: false })));
    assert.equal(stored.platforms.scholarone.tabId, null);
    assert.deepEqual(session.handed, {});
    assert.ok(!issues().some(i => i.tabId));
  });
}

test('ScholarOne 只有交接页回到原刊作者中心才结束验证，保留用户页面', async t => {
  const { tabs, session, removed, issues } = await pending(t, ['a', 'b']);
  const visit = async (id, site) => {
    const url = s1Url(site);
    if (id === 9) tabs[0].url = url;
    const result = await new Promise(resolve => events.message({ type: 'tracker:s1tokens', roleId: 'r', pairs: [['PAGE_TOKEN', 't']] },
      { tab: { id }, url }, resolve));
    assert.ok(result.ok);
  };
  await visit(8, 'a');
  await visit(9, 'b');
  assert.equal(session.handed[9].site, 'a');
  await visit(9, 'a');
  assert.deepEqual(session.handed, {});
  assert.equal(stored.platforms.scholarone.tabId, null);
  assert.deepEqual(issues(), []);
  assert.deepEqual(removed, []);
});

test('ScholarOne 另一服未授权时保留具体主机和授权入口，不把推迟记作失败', async t => {
  const { check, issues, requests, notes } = setup(t, ['a', 'mc03/c']);
  chrome.permissions.contains = async ({ origins }) => !origins[0].includes('mc03.');
  const p = await check();
  assert.equal(p.status, 'error');
  assert.ok(!p.lastOkAt);
  assert.ok(p.retryAt > Date.now());
  const warning = issues().find(i => i.level === 'warn');
  assert.match(warning.detail, /mc03\.manuscriptcentral\.com.*允许/);
  assert.doesNotMatch(warning.detail, /关闭/);
  assert.deepEqual(requests, []);
  assert.deepEqual(notes, []);
});

test('ScholarOne 首次和手动刷新均按服提示推迟，保留成功时间，恢复后清除', async t => {
  const { tabs, requests, notes, check, issues } = setup(t, ['a', 'b', 'mc03/c']);
  tabs.push({ id: 10, url: s1Url('mc03/c') });
  const initial = await check();
  assert.deepEqual(initial.deferred, [
    { site: 'a', scope: 'check' }, { site: 'b', scope: 'check' }, { site: 'mc03/c', scope: 'check' },
  ]);
  stored.platforms.scholarone = { status: 'ok', lastOkAt: 1, count: 4 };
  const manual = await check(false);
  assert.deepEqual(manual.deferred, initial.deferred);
  assert.equal(manual.lastOkAt, 1);
  assert.equal(manual.count, 4);
  assert.deepEqual(issues(), []);
  assert.deepEqual(requests, []);
  tabs.length = 0;
  const resumed = await check(false);
  assert.deepEqual(resumed.deferred, []);
  assert.equal(resumed.retryAt, null);
  assert.equal(requests.length, 3);
  assert.deepEqual(notes, []);
});

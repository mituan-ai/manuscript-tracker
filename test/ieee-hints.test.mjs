import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { mockLoginStorage, send, stored } from './helpers/background.mjs';
import { contact, dashboard, journals, pages, portal, ref } from './helpers/ieee-pages.mjs';
import { s1Page } from '../adapters/extract-scholarone.js';
import { s1Url } from '../lib/hosts.js';
import { resolveItems } from '../lib/normalize.js';
import { buildReport } from '../lib/report.js';
import { collectBackup } from '../lib/restore.js';
import { ieeeHintHtml } from '../ui/common.js';

function fixture(t) {
  mockLoginStorage(t);
  t.mock.method(globalThis, 'setTimeout', fn => setImmediate(fn));
  const names = Object.fromEntries(journals.map(([site, name]) => [site, name]));
  stored['state:rex'] = { noSession: false, siteOf: { 'delta-soc': { site: 'delta', name: names['delta-soc'] } } };
  stored['state:scholarone'] = { names, tokens: Object.fromEntries(journals.map(([site]) =>
    [site, { roleId: 'role', pairs: [['XIK_CUR_USER_ID', 'session']] }])) };
  const f = { hits: journals.map(portal), tabs: [], calls: [], mode: '', notices: [] };
  chrome.notifications.create = async (_, notice) => f.notices.push(notice);
  chrome.tabs.query = async () => f.tabs;
  chrome.runtime.sendMessage = async m => m.name === 's1Page'
    ? { ok: true, data: s1Page(parseHTML(m.html).document, m.url) } : {};
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (url.endsWith('/api/rex/v2/user')) return Response.json({ userId: 'me', email: contact });
    if (url.includes('/submissions/_search?')) return Response.json({ hits: f.hits });
    const site = new URL(url).pathname.slice(1);
    const queue = opts.body.get('MS_LIST_TO_DISPLAY');
    f.calls.push([site, queue]);
    const fail = f.mode === 'login' || (f.mode === 'incomplete' && queue);
    let html = fail ? '<form><input name="USERID"><input type="password"></form>' :
      dashboard(site, queue, { recovered: f.mode === 'found' && ['bravo', 'delta-soc'].includes(site),
        email: f.mode === 'same' ? contact : undefined });
    // 同一个作者改邮箱，站内编号保持不变。
    html = html.replace('visitor: {', 'visitor: {person_id:17352,');
    if (f.mode === 'incomplete') html = html.replace('</ul>', '<li><a href="javascript:go(\'MS_LIST_TO_DISPLAY\',7,\'AUTHOR_VIEW_MANUSCRIPTS\')">Submitted Manuscripts</a></li></ul>');
    if (f.mode === 'short') html = html.replace('<span>3</span>', '<span>5</span>');
    if (f.mode === 'unknown') html = html.replace('initializePendoMetadata', 'other');
    return Object.defineProperty(new Response(html), 'url', { value: url });
  });
  f.check = async () => {
    await tracker.enqueue('scholarone');
    return (await send('state')).ieeeHints;
  };
  return f;
}

test('七份作者中心响应按刊核对投稿联系人，只有缺稿且邮箱不同的两刊提示，补齐自动撤下', async t => {
  const f = fixture(t);
  await tracker.enqueue('rex');
  assert.equal(stored['state:rex'].siteOf['delta-soc'].site, 'delta-soc');
  const hints = await f.check();
  assert.deepEqual(f.calls, pages.map(([s, q], i) => [s, pages[i - 1]?.[0] === s ? q : null]));
  assert.deepEqual(Object.keys(hints).sort(), ['bravo', 'delta-soc'].map(s => 'rex:' + ref(s)));
  const hint = hints['rex:' + ref('bravo')];
  assert.deepEqual(hint, { site: 'bravo', submitted: contact });
  assert.ok(ieeeHintHtml(hint, true).includes(s1Url('bravo')));
  assert.doesNotMatch(JSON.stringify(stored), /author@example|research@example/);
  const report = await buildReport(await send('state'));
  assert.doesNotMatch(JSON.stringify([report, await collectBackup(), f.notices]), /author@example|research@example/);
  f.mode = 'short';
  assert.deepEqual(Object.keys(await f.check()), ['rex:' + ref('bravo')]);
  f.mode = 'found';
  assert.deepEqual(await f.check(), {});
  assert.ok(resolveItems(stored.items).every(i => i.platform !== 'rex'));
  assert.doesNotMatch(JSON.stringify(stored), /author@example|research@example/);
});

test('多账号中任何一个资料邮箱匹配就不提示，刊名不一致时也不提示', async t => {
  const f = fixture(t);
  await tracker.enqueue('rex');
  await f.check();
  const { s1Profiles } = await chrome.storage.session.get('s1Profiles');
  s1Profiles.bravo.emails.push(contact);
  await chrome.storage.session.set({ s1Profiles });
  assert.deepEqual(Object.keys((await send('state')).ieeeHints), ['rex:' + ref('delta-soc')]);
  s1Profiles['delta-soc'].venue = 'anotherjournal';
  await chrome.storage.session.set({ s1Profiles });
  assert.deepEqual((await send('state')).ieeeHints, {});
});

test('延后、登录失败、未读全队列、同邮箱或资料未知时不保留旧提示', async t => {
  const f = fixture(t);
  await tracker.enqueue('rex');
  for (const mode of ['deferred', 'login', 'incomplete', 'same', 'unknown']) {
    f.mode = '';
    f.tabs = [];
    assert.equal(Object.keys(await f.check()).length, 2);
    if (mode === 'deferred') f.tabs = [{ id: 73, url: s1Url('other') }];
    f.mode = mode;
    assert.deepEqual(await f.check(), {}, mode);
  }
});

test('门户合著、代投、联系人不明、系统不同以及暂停的站点不提示', async t => {
  const f = fixture(t);
  await tracker.enqueue('rex');
  await f.check();
  stored.settings = { pausedChecks: ['scholarone:bravo'] };
  assert.deepEqual(Object.keys((await send('state')).ieeeHints), ['rex:' + ref('delta-soc')]);
  stored.settings = {};
  for (const other of [{ submittedBy: { id: 'someone', proxy: false } }, { submittedBy: { id: 'me', proxy: true } },
    { submissionContact: [] }, { eeoSystem: 'OTHER' }]) {
    f.hits = journals.map(portal);
    for (const h of f.hits) Object.assign(h.actualStage.data, other);
    await tracker.enqueue('rex');
    assert.deepEqual((await send('state')).ieeeHints, {});
  }
});

test('同刊有过期、部分读取或本轮未查的账号时撤回邮箱提示', async t => {
  const f = fixture(t);
  await tracker.enqueue('rex');
  assert.equal(Object.keys(await f.check()).length, 2);
  const authors = stored['state:scholarone'].authors.bravo;
  const [id] = Object.keys(authors);
  for (const row of [{ expired: true }, { complete: false }]) {
    const saved = { ...authors[id] };
    Object.assign(authors[id], row);
    assert.deepEqual(Object.keys((await send('state')).ieeeHints), ['rex:' + ref('delta-soc')]);
    authors[id] = saved;
  }
  authors.unread = { complete: true };
  assert.deepEqual(Object.keys((await send('state')).ieeeHints), ['rex:' + ref('delta-soc')]);
});

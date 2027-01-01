// 同一网址可切换不同角色。用实际页面脚本回答后台探测，网络及浏览器接口只用内存桩。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import { events, mockLoginStorage, send, stored } from './helpers/background.mjs';
import { s1Url } from '../lib/hosts.js';
import { s1Page } from '../lib/extract.js';
import { setLang } from '../lib/i18n.js';
import { migrate } from '../lib/restore.js';
import { deferredHtml } from '../ui/common.js';

const script = readFileSync(new URL('../content/login.js', import.meta.url), 'utf8');
const url = s1Url('ttrb');
const link = `<a href="javascript:go('AUTHOR_VIEW_MANUSCRIPTS','XIK_CUR_ROLE_ID','role')">Author</a>`;
const author = `<form><input name="XIK_CUR_USER_ID" value="demo">${link}
  <table id="authorDashboardQueue"><tr><td data-label="id">NEW-1</td></tr></table></form>`;
const reviewer = link + '<input name="CURRENT_PAGE" value="REVIEWER_VIEW_MANUSCRIPTS"><table id="reviewerDashboardQueue"></table>';
const login = '<input name="USERID"><input type="password">';
const queue = `<a href="javascript:setDataAndNextPage('MS_LIST_TO_DISPLAY',1,'AUTHOR_VIEW_MANUSCRIPTS')">Submitted</a>`;
const reviewLink = `<a href="javascript:go('REVIEWER_VIEW_MANUSCRIPTS','XIK_CUR_ROLE_ID','reviewer')">Review</a>`;

function pages(t, ...html) {
  t.mock.method(console, 'log', () => {});
  const tabs = html.map((body, id) => {
    const { document } = parseHTML('<html><body>' + body + '</body></html>');
    for (const el of document.querySelectorAll('input')) el.getClientRects = () => [{}];
    document.forms = [...document.querySelectorAll('form')];
    for (const form of document.forms) form.elements = form.querySelectorAll('input');
    const tab = { id: id + 1, url, status: 'complete', document };
    const runtime = {
      id: 'test', onMessage: { addListener(fn) { tab.listener = fn; } },
      async sendMessage(msg) {
        if (msg.type === 'tracker:hello') return { role: 'normal' };
        if (msg.type === 'tracker:s1tokens') tab.tokens = msg;
      },
    };
    const window = {};
    window.top = window;
    runInNewContext(script, { chrome: { runtime }, window, document, location: new URL(url), URL });
    return tab;
  });
  chrome.tabs.query = async q => q.url === 'https://*.manuscriptcentral.com/*' || url.startsWith(q.url.slice(0, -1)) ? tabs : [];
  chrome.tabs.sendMessage = async (id, msg, options) => {
    assert.equal(options.frameId, 0);
    let reply;
    tabs.find(tab => tab.id === id).listener(msg, { id: 'test' }, value => { reply = value; });
    return reply;
  };
  chrome.runtime.sendMessage = async m => m.name === 's1Page' && { ok: true, data: s1Page(parseHTML(m.html).document, url) };
  stored['state:scholarone'] = { tokens: { ttrb: { pairs: [['XIK_CUR_USER_ID', 'demo']], roleId: 'role' } } };
  const calls = [];
  const f = { tabs, calls, respond: () => author };
  t.mock.method(globalThis, 'fetch', async (target, { body }) => {
    calls.push([target, body?.get('NEXT_PAGE'), body?.get('MS_LIST_TO_DISPLAY')]);
    return new Response('<html><body>' + f.respond(body) + '</body></html>');
  });
  const delay = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => delay(fn, ms === 600 ? 0 : ms, ...args));
  return f;
}

test('ScholarOne 打开作者中心后发现新刊，保存账号即读到首篇稿件', async t => {
  mockLoginStorage(t);
  const { tabs, calls } = pages(t, author);
  delete stored['state:scholarone'];
  await new Promise(setImmediate);
  const [{ tokens }] = tabs;
  assert.equal(tokens.roleId, 'role');
  const result = await new Promise(resolve => events.message(tokens, { tab: { id: 1 }, url }, resolve));
  assert.ok(result.ok);
  assert.ok((await send('saveCred', { id: 'scholarone:ttrb', username: 'demo', password: 'offline' })).ok);
  await tracker.enqueue('web');
  assert.equal(stored.platforms.scholarone.status, 'ok');
  assert.ok(stored.items['scholarone:ttrb:NEW-1']);
  assert.deepEqual(calls, [[url, 'AUTHOR_VIEW_MANUSCRIPTS', null]]);
});

const list = `<form><input name="XIK_CUR_USER_ID" value="demo">
  <input name="CURRENT_PAGE" value="AUTHOR_VIEW_MANUSCRIPTS">
  <table id="authorDashboardQueue"><thead><tr><th>Status</th><th>ID</th><th>Title</th><th>Created</th><th>Submitted</th></tr></thead>
  <tbody><tr><td><table><tr><td><span class="pagecontents">Under Review</span></td></tr></table></td>
    <td>DEMO-42</td><td>Example paper <a>View</a></td><td></td><td>01-Jan-2026</td></tr>
    <tr><td colspan="5">No results</td></tr></tbody></table></form>`;

test('ScholarOne 队列链接排在角色入口前仍能取得作者令牌', async t => {
  const { tabs } = pages(t, queue + author);
  await new Promise(setImmediate);
  assert.equal(tabs[0].tokens?.roleId, 'role');
});

test('ScholarOne 作者表无单元格标签时按表头读稿，排除表头和嵌套行', async t => {
  const f = pages(t, list);
  f.respond = () => list;
  await tracker.runPlatform('scholarone');
  assert.deepEqual(Object.keys(stored.items || {}), ['scholarone:ttrb:DEMO-42']);
  const item = stored.items['scholarone:ttrb:DEMO-42'];
  assert.equal(item.title, 'Example paper');
  assert.equal(item.status, 'Under Review');
  assert.deepEqual(f.calls, [[url, 'AUTHOR_VIEW_MANUSCRIPTS', null]]);
});

test('ScholarOne 无令牌时不从打开的列表建立首次成功记录，关页读全不发新稿通知', async t => {
  const f = pages(t, list);
  const notes = [];
  chrome.notifications.create = (_, n) => notes.push(n.message);
  stored.settings = { scholaroneSites: ['ttrb'] };
  delete stored['state:scholarone'];
  await tracker.runPlatform('scholarone');
  const p = stored.platforms.scholarone;
  assert.equal(p.status, 'skipped');
  assert.ok(!p.lastOkAt);
  assert.deepEqual(p.deferred, [{ site: 'ttrb', scope: 'check' }]);
  setLang('zh');
  assert.match(deferredHtml(stored), /关闭 mc 上的 ScholarOne 页面后会自动重试/);
  assert.deepEqual(stored.items || {}, {});
  assert.deepEqual(f.calls, []);
  f.tabs.pop();
  stored['state:scholarone'] = { tokens: { ttrb: { pairs: [['PAGE_TOKEN', 't']], roleId: 'role' } } };
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  f.respond = body => body.has('MS_LIST_TO_DISPLAY')
    ? list.replace('DEMO-42', 'MS-73').replace('Example paper', 'Other paper').replace('01-Jan-2026', yesterday) : list + queue;
  await tracker.runPlatform('scholarone');
  assert.equal(stored.platforms.scholarone.count, 2);
  assert.deepEqual(notes, []);
});

test('ScholarOne 令牌失效时旧标签不能回退状态或重复通知', async t => {
  const f = pages(t, list);
  stored['state:scholarone'].tokens.ttrb.pairs = [['XIK_CUR_USER_ID', 'demo']];
  const notes = [];
  chrome.notifications.create = (_, n) => notes.push(n.message);
  const latest = list.replace('Under Review', 'Awaiting Decision');
  for (const page of [latest, login, latest]) {
    f.respond = () => page;
    await tracker.runPlatform('scholarone');
    assert.equal(stored.items['scholarone:ttrb:DEMO-42'].status, 'Awaiting Decision');
  }
  assert.deepEqual(notes, []);
  assert.equal(stored.items['scholarone:ttrb:DEMO-42'].history.length, 1);
});

const submitTokens = (data, tab = { id: 1, url }) => new Promise(resolve =>
  events.message({ type: 'tracker:s1tokens', ...data }, { tab: { id: tab.id }, url: tab.url }, resolve));
const input = (name, value) => `<input name="${name}" value="${value}">`;
const fields = [['PAGE_TOKEN', 'page'], ['XIK_CUR_USER_ID', 'session'], ['XIK_CNFID', 'journal'],
  ['CURRENT_PAGE', 'AUTHOR_VIEW_MANUSCRIPTS'], ['PAGE_LOADED_FLAG', 'Y'], ['NATURAL_TIMEOUT', '60']];
const form = pairs => '<form>' + pairs.map(([k, v]) => input(k, v)).join('') + '</form>';
const privateFields = [['DRAFT_FIELD', 'private'], ['XIK_DOCUMENT_TASK_ID', 'private'], ['XIK_TAGACT', 'private']];

test('ScholarOne 同服旧令牌排在新登录前也不发送，本刊作者中心开着能读全五篇', async t => {
  const pairs = [...fields, ['XIK_CUR_ROLE_ID', 'role'], ['CURRENT_PAGE', 'AUTHOR_VIEW_MANUSCRIPTS'],
    ['XIK_CUR_USER_ID', 'session'], ['MS_LIST_TO_DISPLAY', '3']];
  const dash = ids => '<script>var PAGE_NAME="AUTHOR_VIEW_MANUSCRIPTS";</script>' +
    form(pairs) + queue + link + reviewLink + '<table id="authorDashboardQueue">' +
    ids.map(id => `<tr><td data-label="id">EX-${id}</td><td data-label="title">Paper ${id}</td></tr>`).join('') + '</table>';
  const f = pages(t, dash([1]));
  stored.settings = { scholaroneSites: ['old', 'ttrb', 'denied'] };
  stored['state:scholarone'] = { tokens: { old: { pairs: [['PAGE_TOKEN', 'old']], roleId: 'a', at: 1 } } };
  await new Promise(setImmediate);
  assert.ok((await submitTokens(f.tabs[0].tokens)).ok);
  const token = stored['state:scholarone'].tokens.ttrb;
  assert.equal(token.pairs.filter(([key]) => key === 'CURRENT_PAGE').length, 2);
  assert.equal(token.pairs.filter(([key]) => key === 'XIK_CUR_USER_ID').length, 2);
  // 同服旧令牌一旦发出，后面正确的令牌也只能拿到登录前的跳转页。
  let alive = true;
  f.respond = body => {
    if (body.get('PAGE_TOKEN') === 'old') alive = false;
    if (!alive) return `<form>Minimum requirements</form><script>setNextPage('LOGIN')</script>`;
    return body.has('MS_LIST_TO_DISPLAY') ? dash([2, 3, 4, 5]) : dash([1]);
  };
  await tracker.enqueue('scholarone', { reason: '手动' });
  const p = stored.platforms.scholarone;
  t.diagnostic(JSON.stringify({ calls: f.calls, status: p.status, count: p.count, deferred: p.deferred }));
  assert.deepEqual(f.calls, [[url, 'AUTHOR_VIEW_MANUSCRIPTS', null], [url, 'AUTHOR_VIEW_MANUSCRIPTS', '1']]);
  assert.equal(alive, true);
  assert.equal(p.status, 'partial');
  assert.equal(p.count, 5);
  assert.deepEqual(Object.keys(stored.items), [1, 2, 3, 4, 5].map(id => 'scholarone:ttrb:EX-' + id));
  assert.deepEqual(p.deferred, [{ site: 'old', scope: 'check' }, { site: 'denied', scope: 'check' }]);
  assert.ok(p.retryAt > Date.now());
});

test('ScholarOne 同服两刊作者页仅查最近采集的刊，关闭新页也不复用旧会话', async t => {
  const f = pages(t, author, author);
  const [old, fresh] = f.tabs;
  fresh.url = s1Url('fresh');
  await new Promise(setImmediate);
  assert.ok((await submitTokens(old.tokens, old)).ok);
  assert.ok((await submitTokens(fresh.tokens, fresh)).ok);
  // 另一台服务器随后采集了令牌，不影响本服的最近采集记录。
  const remote = s1Url('mc03/remote');
  assert.ok((await submitTokens(fresh.tokens, { id: 3, url: remote })).ok);
  // 后台写入的时间不代表用户最近进入的期刊。
  stored['state:scholarone'].tokens.ttrb.at = Date.now() + 100;
  await tracker.runPlatform('scholarone');
  assert.deepEqual(f.calls.splice(0), [[fresh.url, 'AUTHOR_VIEW_MANUSCRIPTS', null], [remote, 'AUTHOR_VIEW_MANUSCRIPTS', null]]);
  assert.deepEqual(stored.platforms.scholarone.deferred, [{ site: 'ttrb', scope: 'check' }]);
  f.tabs.pop();
  await tracker.runPlatform('scholarone');
  assert.deepEqual(f.calls.splice(0).map(([target]) => target), [remote]);
  assert.deepEqual(stored.platforms.scholarone.deferred.map(d => d.site), ['ttrb', 'fresh']);
  f.tabs.pop();
  await tracker.runPlatform('scholarone');
  assert.deepEqual(f.calls.map(([target]) => target), [url, fresh.url, remote]);
});

test('ScholarOne 查询中用户切到同服另一刊，旧刊不再请求后续队列', async t => {
  const f = pages(t, author);
  await new Promise(setImmediate);
  assert.ok((await submitTokens(f.tabs[0].tokens)).ok);
  f.respond = () => {
    f.tabs[0].url = s1Url('other');
    return author + queue;
  };
  await tracker.runPlatform('scholarone');
  assert.deepEqual(f.calls, [[url, 'AUTHOR_VIEW_MANUSCRIPTS', null]]);
  assert.deepEqual(stored.platforms.scholarone.deferred, [{ site: 'ttrb', scope: 'check' }]);
});

for (const [name, marker] of [
  ['投稿', ['CURRENT_PAGE', 'SUBMIT_MANUSCRIPT']], ['修稿', ['PAGE_NAME', 'REVISE_MANUSCRIPT']],
  ['审稿', ['CURRENT_PAGE', 'REVIEWER_VIEW_MANUSCRIPTS']], ['角色冲突', ['XIK_CUR_ROLE_ID', 'other']],
]) test('ScholarOne ' + name + '页不采集令牌，后台拒绝旧脚本上报，关页后只用原令牌', async t => {
  const pairs = [...fields, marker, ...privateFields];
  const f = pages(t, queue + link + form(pairs));
  stored['state:scholarone'].tokens.ttrb.pairs = [['PAGE_TOKEN', 'original']];
  await new Promise(setImmediate);
  const reply = await submitTokens({ roleId: 'role', pairs });
  const saved = stored['state:scholarone'].tokens.ttrb.pairs;
  const sent = !!f.tabs[0].tokens;
  await tracker.runPlatform('scholarone');
  assert.deepEqual(f.calls, []);
  f.tabs.pop();
  let posted;
  f.respond = body => { posted = body; return author; };
  await tracker.runPlatform('scholarone');
  assert.deepEqual({ sent, accepted: reply.ok, saved, posted: posted.get('PAGE_TOKEN'), draft: posted.has('DRAFT_FIELD') },
    { sent: false, accepted: false, saved: [['PAGE_TOKEN', 'original']], posted: 'original', draft: false });
});

test('ScholarOne 页面脚本标明修稿或首页角色匹配审稿入口时不采集', async t => {
  const pairs = [['PAGE_TOKEN', 'page']];
  const f = pages(t,
    link + form(pairs) + "<script>var AKA_PAGE_NAME='REVISE_MANUSCRIPT';</script>",
    link + reviewLink + form([...pairs, ['CURRENT_PAGE', 'HOME'], ['XIK_CUR_ROLE_ID', 'reviewer']]));
  await new Promise(setImmediate);
  assert.ok(f.tabs.every(tab => !tab.tokens));
  assert.equal((await submitTokens({ roleId: 'role', pairs, pageName: 'REVISE_MANUSCRIPT' })).ok, false);
  assert.equal((await submitTokens({ roleId: 'role', reviewerRoleId: 'reviewer', pageName: 'HOME',
    pairs: [...pairs, ['XIK_CUR_ROLE_ID', 'reviewer']] })).ok, false);
});

test('ScholarOne 首页菜单可发现作者入口，只保留导航和会话字段', async t => {
  const menu = [['CURRENT_PAGE', 'HOME'], ['PAGE_TOKEN', 'page'], ['XIK_CUR_USER_ID', 'session']];
  const f = pages(t, link + reviewLink + form([...menu, ['XIK_CUR_ROLE_ID', 'home'], ...privateFields]));
  delete stored['state:scholarone'];
  await new Promise(setImmediate);
  const msg = f.tabs[0].tokens;
  assert.equal(msg?.roleId, 'role');
  assert.doesNotMatch(JSON.stringify(msg), /private/);
  assert.ok((await submitTokens(msg)).ok);
  assert.deepEqual(structuredClone(stored['state:scholarone'].tokens.ttrb.pairs), menu);
  await tracker.runPlatform('scholarone');
  assert.deepEqual(f.calls, []);
  f.tabs.pop();
  await tracker.runPlatform('scholarone');
  assert.ok(stored.items['scholarone:ttrb:NEW-1']);
});

test('ScholarOne 作者令牌在后台接收、后续队列和再次写入时均过滤表单字段', async t => {
  const f = pages(t);
  const pairs = [...fields, ['XIK_CUR_ROLE_ID', 'role'], ...privateFields];
  assert.ok((await submitTokens({ roleId: 'role', pairs })).ok);
  const saved = stored['state:scholarone'].tokens.ttrb.pairs;
  const posted = [];
  f.respond = body => {
    posted.push(body);
    return link + form(pairs) + list.slice(list.indexOf('<table')) + (body.has('MS_LIST_TO_DISPLAY') ? '' : queue);
  };
  await tracker.runPlatform('scholarone');
  assert.equal(posted.length, 2);
  for (const body of posted) {
    assert.doesNotMatch(String(body), /private|DRAFT_FIELD|XIK_DOCUMENT_TASK_ID/);
    assert.equal(body.get('XIK_CUR_ROLE_ID'), 'role');
    for (const [k, v] of fields) assert.equal(body.get(k), v);
  }
  assert.deepEqual(saved, fields);
  assert.deepEqual(stored['state:scholarone'].tokens.ttrb.pairs, fields);
});

test('ScholarOne 旧令牌复用和升级迁移均剔除多余字段', async t => {
  const f = pages(t);
  const token = stored['state:scholarone'].tokens.ttrb;
  token.pairs = [...fields, ...privateFields];
  let posted;
  f.respond = body => { posted = body; return list; };
  await tracker.runPlatform('scholarone');
  stored['state:scholarone'].tokens.old = { roleId: 'role', pairs: [['CURRENT_PAGE', 'SUBMIT_MANUSCRIPT'], ...privateFields] };
  await migrate();
  assert.equal(stored['state:scholarone'].tokens.old.pairs, undefined);
  assert.doesNotMatch(String(posted), /private|DRAFT_FIELD|XIK_DOCUMENT_TASK_ID/);
  assert.equal(posted.get('PAGE_TOKEN'), 'page');
  assert.deepEqual(stored['state:scholarone'].tokens.ttrb.pairs, fields);
});

test('ScholarOne 仅有审稿入口且当前角色匹配时，同服两刊零请求', async t => {
  const f = pages(t, list.replace(input('CURRENT_PAGE', 'AUTHOR_VIEW_MANUSCRIPTS'), input('XIK_CUR_ROLE_ID', 'reviewer')) + reviewLink);
  stored['state:scholarone'].tokens.other = { pairs: [], roleId: 'second' };
  await tracker.runPlatform('scholarone');
  assert.deepEqual(f.calls, []);
  assert.deepEqual(stored.platforms.scholarone.deferred.map(x => x.site), ['ttrb', 'other']);
});

test('ScholarOne 同服只有作者中心时读取作者看板和队列，审稿推迟且保留缓存', async t => {
  const f = pages(t, author, author);
  stored.settings = { reviews: true };
  stored.reviews = { ttrb: { tasks: [{ id: 'OLD' }] } };
  f.respond = form => reviewLink + (form.has('MS_LIST_TO_DISPLAY') ? author.replace('NEW-1', 'NEW-2') : author + queue);
  await tracker.runPlatform('scholarone');
  assert.deepEqual(f.calls, [[url, 'AUTHOR_VIEW_MANUSCRIPTS', null], [url, 'AUTHOR_VIEW_MANUSCRIPTS', '1']]);
  assert.deepEqual(Object.keys(stored.items), ['scholarone:ttrb:NEW-1', 'scholarone:ttrb:NEW-2']);
  assert.deepEqual(stored.reviews.ttrb.tasks, [{ id: 'OLD' }]);
  const p = stored.platforms.scholarone;
  assert.equal(p.status, 'ok');
  assert.deepEqual(p.deferred, [{ site: 'ttrb', scope: 'reviews' }]);
  assert.ok(p.retryAt > Date.now());
  setLang('zh');
  assert.match(deferredHtml(stored), /关闭 mc 上的 ScholarOne 页面后会自动重查审稿任务/);
  setLang('en');
  assert.match(deferredHtml(stored), /Close the ScholarOne tabs on mc to resume review checks/);
  await tracker.enqueue('scholarone', { scheduled: true, retryOnly: true });
  assert.equal(f.calls.length, 2, '页面未关时不为补查审稿而重复读取作者看板');
});

for (const [name, ...html] of [
  ['审稿页', reviewer], ['作者页和审稿页', author, reviewer], ['登录页', login],
  ['投稿或修改稿流程页', link + '<input name="CURRENT_PAGE" value="SUBMIT_MANUSCRIPT">'],
  ['只有作者入口的未知页面', link], ['作者表和审稿标记并存', author + reviewer],
  ['作者表与当前角色不符', author + '<input name="XIK_CUR_ROLE_ID" value="reviewer">'],
]) test('ScholarOne 同服存在' + name + '时整服推迟', async t => {
  const { calls } = pages(t, ...html);
  stored['state:scholarone'].tokens.other = { pairs: [], roleId: 'other' };
  await tracker.runPlatform('scholarone');
  assert.deepEqual(calls, []);
  assert.equal(stored.platforms.scholarone.status, 'skipped');
  assert.deepEqual(stored.platforms.scholarone.deferred, [{ site: 'ttrb', scope: 'check' }, { site: 'other', scope: 'check' }]);
});

test('ScholarOne 作者页未关时令牌失效也不续登', async t => {
  const f = pages(t, author);
  f.respond = () => login;
  await tracker.runPlatform('scholarone');
  assert.deepEqual(f.calls, [[url, 'AUTHOR_VIEW_MANUSCRIPTS', null]]);
  assert.equal(stored.platforms.scholarone.status, 'skipped');
});

test('ScholarOne 同一页从作者切到审稿后不再读下一队列', async t => {
  const f = pages(t, author);
  f.respond = () => {
    f.tabs[0].document.body.innerHTML = reviewer;
    return author + queue;
  };
  await tracker.runPlatform('scholarone');
  assert.deepEqual(f.calls, [[url, 'AUTHOR_VIEW_MANUSCRIPTS', null]]);
  assert.equal(stored.platforms.scholarone.status, 'skipped');
});

test('ScholarOne 空作者中心有明确的作者角色标记时照常读取', async t => {
  const { calls } = pages(t, link + form([['XIK_CUR_USER_ID', 'demo'], ['CURRENT_PAGE', 'AUTHOR_VIEW_MANUSCRIPTS']]));
  await tracker.runPlatform('scholarone');
  assert.deepEqual(calls, [[url, 'AUTHOR_VIEW_MANUSCRIPTS', null]]);
});

test('ScholarOne 作者页正在跳转或无法确认当前角色时推迟', async t => {
  const { tabs, calls } = pages(t, author);
  tabs[0].pendingUrl = url;
  await tracker.runPlatform('scholarone');
  delete tabs[0].pendingUrl;
  chrome.tabs.sendMessage = async () => { throw new Error('No receiver'); };
  await tracker.runPlatform('scholarone');
  assert.deepEqual(calls, []);
  assert.equal(stored.platforms.scholarone.status, 'skipped');
});

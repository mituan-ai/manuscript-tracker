// 验证审稿队列解析、开关隔离与任务更新。
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { EM_CLASSIC } from '../lib/em-login.js';
import { s1Page } from '../lib/extract.js';
import { buildReport, pageSummary, submissionUrl } from '../lib/report.js';
import { cleanSettings, openBackup } from '../lib/backup.js';
import { toMarkdown } from '../ui/common.js';
import { reviewRows } from '../lib/view.js';
import { scanPage } from '../lib/scan.js';
import { events, stored, scripts, send, popup } from './helpers/background.mjs';

const reviewPage = (queue, rows = '<tr><td data-label="NoResults" colspan="5">There are no submissions in this queue</td></tr>') =>
  `<form><input name="XIK_CUR_USER_ID" value="session"><input name="XIK_CUR_ROLE_ID" value="reviewer">
  <input name="CURRENT_PAGE" value="REVIEWER_VIEW_MANUSCRIPTS"><input name="XIK_TAGACT" value="accept">
  <input name="XIK_DOCUMENT_TASK_ID" value="private"><input name="INVITATION_RESPONSE_SENT" value="Y">
  <input name="MS_LIST_TO_DISPLAY_FOR_REVIEWER" value="${queue}"><input name="PAGE_TOKEN" value="next">
  <table id="reviewerDashboardQueue"><thead><tr><th>Action</th><th>Due Date</th><th>Type</th><th>ID/Title</th><th>Status</th></tr></thead>
  <tbody id="queueTableTBody">${rows}</tbody></table></form>`;
const reviewRow = (id, due, type = '') => `<tr><td><a href="/private-review">Private action</a></td><td data-label="Due Date">${due}</td>
  <td>${type}</td><td data-label="ID/Title"><b>${id}</b><br>Secret title</td><td></td></tr>`;
const doc = (html) => parseHTML('<html><body>' + html + '</body></html>').document;

const author = `<a class="brand">Journal</a><a href="javascript:setDataAndNextPage('XIK_CUR_ROLE_ID','author','AUTHOR_VIEW_MANUSCRIPTS')">Author</a>
    <a href="javascript:setDataAndNextPage('XIK_CUR_ROLE_ID', 'reviewer', 'REVIEWER_VIEW_MANUSCRIPTS');">Review</a>
    <form><input name="XIK_CUR_USER_ID" value="session"><input name="PAGE_TOKEN" value="author-page">
    <table id="authorDashboardQueue"><tr><td data-label="id">OWN-1</td></tr></table></form>`;

test('ScholarOne 审稿队列只认明确的空行，按稿号或类型识别再审，跳过无法确认的行', () => {
  assert.deepEqual(s1Page(doc(reviewPage(0))).review.tasks, []);
  assert.ok(!s1Page(doc(reviewPage(0, ''))).review);
  assert.deepEqual(s1Page(doc(reviewPage(0, reviewRow('ABC-456', '12/11/2026')))).review, { queue: '0', tasks: [], skipped: true });
  const { tasks, skipped } = s1Page(doc(reviewPage(0, reviewRow('ABC-123', '03-Mar-2027', 'Major Revision') +
    reviewRow('Title', '04-Mar-2027') + reviewRow('ABC-456', 'unknown')))).review;
  assert.ok(skipped);
  assert.deepEqual(tasks, [{ id: 'ABC-123', revision: true, due: +new Date(2027, 2, 3), invited: false }]);
});

test('ScholarOne 定时查询遇到审稿页不切换角色，保留缓存并安排重试，关闭后恢复', async t => {
  stored.settings = { reviews: true, scholaroneSites: ['demo'] };
  stored['state:scholarone'] = { tokens: { demo: { pairs: [], roleId: 'author' } } };
  stored.reviews = { demo: { tasks: [{ id: 'OLD' }] } };
  const tab = { id: 5, active: false, url: 'https://mc.manuscriptcentral.com/site/demo/review' };
  let open = true, interrupt = false;
  chrome.tabs.query = async ({ url }) => open && tab.url.startsWith(url.slice(0, -1)) ? [tab] : [];
  t.mock.method(console, 'log', () => {});
  t.mock.method(chrome.runtime, 'sendMessage', async m => ({ ok: true, data: s1Page(doc(m.html), m.url) }));
  t.mock.method(globalThis, 'setTimeout', fn => setImmediate(fn));
  const roles = [];
  t.mock.method(globalThis, 'fetch', async (_, { body }) => {
    roles.push(body.get('XIK_CUR_ROLE_ID'));
    const q = body.get('MS_LIST_TO_DISPLAY_FOR_REVIEWER');
    if (interrupt) open = true;
    return new Response(q ? reviewPage(q) : author);
  });
  const check = () => tracker.runPlatform('scholarone', { scheduled: true });
  await check();
  assert.deepEqual(roles, []);
  assert.equal(stored.platforms.scholarone.status, 'skipped');
  assert.ok(stored.platforms.scholarone.retryAt > Date.now());
  open = false;
  interrupt = true;
  await check();
  assert.deepEqual(roles.splice(0), ['author']);
  assert.deepEqual(stored.platforms.scholarone.deferred, [{ site: 'demo', scope: 'reviews' }]);
  assert.ok(stored.platforms.scholarone.retryAt > Date.now());
  assert.deepEqual(Object.keys(stored.items || {}), ['scholarone:demo:OWN-1']);
  assert.deepEqual(stored.reviews.demo.tasks, [{ id: 'OLD' }]);
  open = interrupt = false;
  await check();
  assert.deepEqual(roles, ['author', 'reviewer', 'reviewer']);
  assert.deepEqual(stored.reviews.demo.tasks, []);
  assert.equal(stored.platforms.scholarone.retryAt, null);
});

test('ScholarOne 审稿开关隔离请求、令牌、存储与外发，审稿失败不影响下一轮作者查询', async (t) => {
  const url = 'https://mc.manuscriptcentral.com/demo';
  const save = async (patch) => assert.ok((await send('saveSettings', { patch })).ok);
  const state = () => stored['state:scholarone'];
  stored['state:scholarone'] = { tokens: { demo: { pairs: [], roleId: 'author' } } };
  const score = reviewPage(0, reviewRow('EX-26-1234.R1', '05-Mar-2027'));
  let invitations = reviewPage(2, reviewRow('EX-26-1235', ''));
  let duringReview;
  const requests = [], notices = [];
  chrome.notifications.create = (...args) => notices.push(args);
  t.mock.method(chrome.runtime, 'sendMessage', async (m) => ({ ok: true, data: s1Page(doc(m.html), m.url) }));
  t.mock.method(globalThis, 'setTimeout', (fn) => setImmediate(fn));
  const fetch = t.mock.method(globalThis, 'fetch', async (target, { body }) => {
    const q = body.get('MS_LIST_TO_DISPLAY_FOR_REVIEWER');
    requests.push([target, body.get('NEXT_PAGE'), body.get('XIK_CUR_ROLE_ID'), q, body.get('XIK_TAGACT'), body.get('PAGE_TOKEN')]);
    if (q === '0' && duringReview) await save(duringReview);
    if (q === '2' && invitations instanceof Error) throw invitations;
    return new Response(q === '0' ? score : q === '2' ? invitations : author);
  });
  const check = () => tracker.runPlatform('scholarone');
  await check();
  assert.deepEqual(requests.splice(0), [[url, 'AUTHOR_VIEW_MANUSCRIPTS', 'author', null, '', null]]);
  assert.equal(stored.reviews, undefined);
  await save({ reviews: true, scholaroneSites: ['demo'], push: { on: true, key: 'SCTtest' }, phones: { bark: { on: true, key: 'test' } } });
  await check();
  const expected = [[url, 'AUTHOR_VIEW_MANUSCRIPTS', 'author', null, '', 'author-page'],
    [url, 'REVIEWER_VIEW_MANUSCRIPTS', 'reviewer', '0', '', 'author-page'],
    [url, 'REVIEWER_VIEW_MANUSCRIPTS', 'reviewer', '2', '', 'next']];
  assert.deepEqual(requests.splice(0), expected);
  assert.equal(state().tokens.demo.roleId, 'author');
  assert.deepEqual(stored.reviews.demo.tasks, [
    { id: 'EX-26-1234.R1', journal: 'Journal', url, revision: true, due: +new Date(2027, 2, 5), invited: false },
    { id: 'EX-26-1235', journal: 'Journal', url, revision: false, due: null, invited: true },
  ]);
  const manual = await new Promise(resolve => events.message({ type: 'tracker:s1tokens', roleId: 'author',
    pairs: s1Page(doc(score)).pairs }, { tab: { id: 6 }, url }, resolve));
  assert.deepEqual(manual, { ok: false });
  invitations = '<title>EX-26-1235</title><form></form>';
  await check();
  assert.deepEqual(requests, expected);
  assert.equal(stored.platforms.scholarone.status, 'ok');
  assert.equal(stored.platforms.scholarone.count, 1);
  assert.deepEqual(notices, []);
  assert.equal(fetch.mock.callCount(), 7, '只有三轮作者请求和两轮审稿列表，无微信或手机推送');
  for (const call of fetch.mock.calls) assert.doesNotMatch(String(call.arguments[1].body), /DOCUMENT_TASK|INVITATION_RESPONSE|accept/);
  assert.equal(stored.logs.filter((l) => l.level === 'warn' && l.msg.includes('demo')).length, 1);
  invitations = new Error('EX-26-1235');
  await check();
  assert.equal(stored.platforms.scholarone.status, 'ok');
  assert.equal(stored.logs.filter((l) => l.level === 'warn').length, 2);
  assert.equal(stored.reviews.demo.tasks.length, 2, '读失败保留上次完整列表');
  assert.deepEqual(Object.keys(stored.items), ['scholarone:demo:OWN-1']);
  const report = await buildReport({ ...stored, adapters: [{ id: 'scholarone' }] }, [pageSummary(doc(score), url)]);
  const backup = await openBackup((await send('exportBackup', { password: 'test-only' })).text, 'test-only');
  assert.equal(cleanSettings(backup.settings).reviews, true);
  assert.equal(report.settings.reviews, true);
  assert.match(report.pages[0].outline, /tbody\s+tr\s+td\s+a\s+td/);
  assert.doesNotMatch(JSON.stringify([stored.logs, report, backup, toMarkdown(stored.items)]), /EX-26|Secret title|Private action|private-review/);
  invitations = reviewPage(2);
  duringReview = { scholaroneSites: [] };
  await check();
  assert.ok(!stored.reviews?.demo, '中途删除手填站点后不写回');
  await save({ scholaroneSites: ['demo'] });
  duringReview = null;
  await check();
  assert.equal(stored.reviews.demo.tasks.length, 1);
  duringReview = { reviews: false };
  await check();
  assert.ok(!('reviews' in stored), '中途关闭后不写回');
});

test('ScholarOne 审稿日期或稿号无法确认时保留上轮完整列表，两个队列明确为空才清空', async t => {
  stored.settings = { reviews: true, scholaroneSites: ['demo'] };
  stored['state:scholarone'] = { tokens: { demo: { pairs: [], roleId: 'author' } } };
  const queues = { 0: reviewPage(0, reviewRow('ABC-123', '05-Mar-2027')), 2: reviewPage(2) };
  t.mock.method(console, 'log', () => {});
  t.mock.method(chrome.runtime, 'sendMessage', async m => ({ ok: true, data: s1Page(doc(m.html), m.url) }));
  t.mock.method(globalThis, 'setTimeout', fn => setImmediate(fn));
  t.mock.method(globalThis, 'fetch', async (_, { body }) =>
    new Response(queues[body.get('MS_LIST_TO_DISPLAY_FOR_REVIEWER')] || author));
  const check = () => tracker.runPlatform('scholarone');
  await check();
  const previous = structuredClone(stored.reviews.demo);
  assert.deepEqual(previous.tasks.map(task => task.id), ['ABC-123']);
  const badDate = reviewRow('ABC-456', '12/11/2026');
  for (const [assigned, invited] of [[badDate], [reviewRow('ABC-789', '06-Mar-2027') + badDate], [undefined, reviewRow('Title', '')]]) {
    queues[0] = reviewPage(0, assigned);
    queues[2] = reviewPage(2, invited);
    await check();
    assert.deepEqual(stored.reviews.demo, previous);
    assert.equal(stored.platforms.scholarone.status, 'ok');
    assert.equal(stored.platforms.scholarone.reviewChecks.demo, false);
  }
  const warnings = stored.logs.filter(l => l.level === 'warn');
  assert.equal(warnings.length, 3);
  for (const warning of warnings) assert.match(warning.msg, /demo.*部分审稿任务无法识别/);
  assert.doesNotMatch(JSON.stringify(warnings), /ABC-|Secret title/);
  queues[0] = reviewPage(0);
  queues[2] = reviewPage(2);
  await check();
  assert.deepEqual(stored.reviews.demo.tasks, []);
});

test('Reviewer Hub 只读授权源的两队列，翻页、保留旧结果、按稿号合并，移除时只清该站', async t => {
  t.mock.method(console, 'log', () => {}); // 断言仍检查 stored.logs，不向 node:test 的子进程通信流写日志
  const site = 'reviewerhub.elsevier.com', hub = 'https://' + site, root = EM_CLASSIC + '/demo/';
  const em = 'editorialmanager.com/demo';
  chrome.permissions.remove = async () => true;
  let allowed = false, failure = 0, empty = false;
  t.mock.method(chrome.permissions, 'contains', async ({ origins }) => allowed && origins.length === 1 && origins[0] === hub + '/*');
  stored.settings = { reviews: true, push: { on: true, key: 'SCTtest' }, phones: { bark: { on: true, key: 'test' } } };
  const due = +new Date(2027, 2, 10);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init.method, init.credentials, init.redirect]);
    const q = new URL(url).searchParams, invited = q.get('status') === 'Invited', offset = +q.get('offset');
    if (!invited && failure) return new Response('', { status: failure });
    if (empty) return Response.json({ reviewCount: 0, reviews: [] });
    const reviews = Array.from({ length: offset ? 1 : 10 }, (_, i) => ({
      journal: { title: 'Example journal', acronym: 'ABC' }, revision: invited ? 0 : 1,
      manuscript: { number: invited ? '123-' + (i + offset) : 'DEMO-26-' + (i + offset) + 'R1', title: 'Private title',
        emAssignmentsUrl: root + 'reviewer_current.asp', emInvitationsUrl: root + 'Reviewer_NewInvitations.aspx' },
      ...(!invited && { dueDate: due }),
    }));
    if (!offset) {
      reviews[1].manuscript.emInvitationsUrl = 'https://example.invalid/invite';
      delete reviews[1].manuscript.emAssignmentsUrl;
      if (invited) {
        delete reviews[2].manuscript.number;
        reviews[2].id = 7654321;
        delete reviews[3].manuscript.number;
      }
    }
    return Response.json({ reviewCount: 11, reviews });
  });
  assert.ok((await popup('webAdd', { url: hub + '/private/path?token=x', journal: 'Elsevier Reviewer Hub', review: true })).ok);
  assert.equal(stored['state:web'].pages[site].url, hub + '/');
  await tracker.runPlatform('web');
  assert.equal(calls.length, 0);
  allowed = true;
  await events.added({ origins: [hub + '/*'] });
  await new Promise(setImmediate);
  assert.ok(!scripts.has('web-capture'));
  const expected = ['Invited&order=Descending&sort=startDate', 'InProgress&order=Ascending&sort=dueDate'].flatMap(status =>
    [0, 10].map(offset => [hub + '/api/v1/sessionUser/reviews?limit=10&offset=' + offset + '&status=' + status, 'GET', 'include', 'manual']));
  assert.deepEqual(calls, expected, '无推送或其他请求');
  const previous = stored.reviews[site];
  assert.equal(stored.platforms.web.reviewChecks[site], true);
  assert.equal(previous.tasks.length, 21);
  assert.equal(previous.tasks[1].url, hub + '/reviewer/reviews/invitations');
  assert.equal(previous.tasks[11].url, hub + '/reviewer/reviews/in-progress');
  assert.deepEqual(previous.tasks.slice(2, 4).map(t => t.id), ['7654321', '123-4']);
  assert.deepEqual(previous.tasks[0], { id: '123-0', journal: 'Example journal', acronym: 'ABC', revision: false,
    due: null, invited: true, url: root + 'Reviewer_NewInvitations.aspx' });
  assert.deepEqual(previous.tasks.at(-1), { id: 'DEMO-26-10R1', journal: 'Example journal', acronym: 'ABC', revision: true,
    due, invited: false, url: root + 'reviewer_current.asp' });
  stored.reviews[em] = { at: previous.at - 1, tasks: [{ ...previous.tasks[11], invited: true }] };
  const rows = reviewRows(stored.reviews);
  assert.equal(rows.length, 21);
  assert.deepEqual([rows[0].abbr, rows[0].invited, rows.at(-1).abbr], ['DEMO', false, 'ABC']);
  for (failure of [401, 302]) {
    await tracker.runPlatform('web');
    assert.deepEqual(stored.reviews[site], previous);
    assert.ok(!['error', 'partial'].includes(stored.platforms.web.status));
  }
  const html = doc('<h2>Private title</h2><table><tr><th>Manuscript Number</th><th>Status</th></tr>' +
    '<tr><td>DEMO-26-10R1</td><td><a href="/private-action">Under Review</a></td></tr></table>');
  const pages = [hub + '/DEMO-26-10R1', root + 'reviewer_current.asp', root + 'Reviewer_NewInvitations.aspx'].map(url => {
    assert.ok(scanPage(html, url).notAuthor);
    assert.equal(submissionUrl(url), new URL(url).origin + '/');
    return pageSummary(html, url);
  });
  const report = await buildReport({ ...stored, adapters: [{ id: 'web' }] }, pages);
  const backup = await openBackup((await popup('exportBackup', { password: 'test-only' })).text, 'test-only');
  assert.doesNotMatch(JSON.stringify([stored.logs, report, backup, toMarkdown(stored.items || {})]), /DEMO-26|123-0|Private title|private-action|private\/path/);
  failure = 0;
  empty = true;
  await tracker.runPlatform('web');
  assert.deepEqual(stored.reviews[site].tasks, []);
  assert.ok((await popup('webRemove', { site })).ok);
  assert.deepEqual(Object.keys(stored.reviews), [em]);
  assert.ok((await popup('saveSettings', { patch: { reviews: false } })).ok);
  assert.ok(!('reviews' in stored));
});

for (const [issue, repeat, firstCount] of [['重复返回首屏 10 行', true, 20], ['翻页时总数从 21 变成 20', false, 21]]) {
  test('Reviewer Hub ' + issue + '，报告读取失败并保留上轮审稿任务', async t => {
    const site = 'reviewerhub.elsevier.com', url = 'https://' + site + '/';
    const previous = { at: 1, tasks: [{ id: 'PREV-1', journal: 'Demo', invited: true, url }] };
    stored.settings = { reviews: true };
    stored.reviews = { [site]: structuredClone(previous) };
    stored['state:web'] = { pages: { [site]: { site, url, journal: 'Reviewer Hub', status: 'ok', lastOkAt: 1 } } };
    const offsets = [];
    let retry = false;
    t.mock.method(console, 'log', () => {});
    t.mock.method(globalThis, 'fetch', async target => {
      const q = new URL(target).searchParams;
      if (q.get('status') === 'Invited') return Response.json({ reviewCount: 0, reviews: [] });
      const offset = Number(q.get('offset'));
      offsets.push(offset);
      const second = offset === 10 && (retry || !repeat);
      const reviews = Array.from({ length: 10 }, (_, i) => ({
        id: i < 5 ? i + (second ? 10 : 0) : undefined,
        manuscript: { number: 'MS-' + i }, journal: { title: second ? 'Beta' : 'Alpha' }, dueDate: +new Date(2027, 2, 5),
      }));
      return Response.json({ reviewCount: retry || offset ? 20 : firstCount, reviews });
    });
    await tracker.runPlatform('web');
    assert.deepEqual(offsets, [0, 10]);
    assert.equal(stored.reviews[site].tasks.length, 1);
    assert.deepEqual(stored.reviews[site], previous);
    const page = stored['state:web'].pages[site];
    assert.equal(page.status, 'error');
    assert.equal(stored.platforms.web.status, 'error');
    assert.equal(page.lastOkAt, 1);
    assert.match(page.message, /审稿/);
    assert.doesNotMatch(JSON.stringify(stored.logs), /PREV-1|MS-\d/);
    retry = true;
    await tracker.runPlatform('web');
    assert.equal(stored['state:web'].pages[site].status, 'ok');
    assert.equal(reviewRows(stored.reviews).length, 20, '不同刊各 10 条同号任务，两页都保留');
  });
}

for (const status of [401, 302]) test('Reviewer Hub 单站 ' + status + ' 保留审稿缓存，按原周期重查', async t => {
  const now = Date.UTC(2026, 0, 1);
  t.mock.timers.enable({ apis: ['Date'], now });
  t.mock.method(console, 'log', () => {});
  const site = 'reviewerhub.elsevier.com', url = 'https://' + site + '/';
  stored.settings = { reviews: true, interval: 720 };
  stored.platforms = { web: { status: 'ok', lastOkAt: 1 } };
  stored.reviews = { [site]: { at: 1, tasks: [{ id: 'OLD' }] } };
  stored['state:web'].pages = { [site]: { site, url, journal: 'Reviewer Hub', status: 'ok' } };
  const requests = t.mock.method(globalThis, 'fetch', async () => new Response('PRIVATE-REVIEW', { status }));
  await tracker.runPlatform('web');
  const p = stored.platforms.web;
  assert.deepEqual([p.status, p.retryAt, p.lastRunAt, p.lastOkAt], ['skipped', null, now, 1]);
  assert.equal(stored['state:web'].pages[site].status, status === 401 ? 'expired' : 'ok');
  assert.equal(stored.reviews[site].tasks[0].id, 'OLD');
  assert.equal(p.reviewChecks[site], false);
  assert.doesNotMatch(JSON.stringify(stored), /PRIVATE-REVIEW/);
  for (const [minutes, calls] of [[16, 1], [800, 2]]) {
    t.mock.timers.setTime(now + minutes * 60000);
    await tracker.runDue();
    await tracker.enqueue('rex', { scheduled: true });
    assert.equal(requests.mock.callCount(), calls);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { response } from './helpers/fake.mjs';
import { request } from '../lib/http.js';
import { pair } from '../lib/i18n.js';
import { isJournalX, scanPage, siteOf } from '../lib/scan.js';
import { parseDate, resolveItems, stageOf } from '../lib/normalize.js';
import web from '../adapters/web.js';

const host = 'alphaauthor.example.org';
const base = 'https://' + host;
const home = '/userInfo/common/userMain';
const author = '/userInfo/author/';
const menu = '<p class="head_p">示例学报</p><li onclick="menuSwitch(\'userInfo/author/handlingManus\')">正处理稿件</li>';
const scan = (url, html = menu) => scanPage(parseHTML('<html><body>' + html + '</body></html>').document, url);

test('JournalX3 详情页须有作者菜单，只记工作桌面，不把稿件参数带入连接', () => {
  const path = author + 'manuscriptDetailsView?statusflag=blank&returnbackType=blank&entrance=handlingManuList&manuId=6&version=1&handlingManu=true';
  const detail = '<input type="hidden" id="manuId" value="6"><b>稿件状态:</b><span>编辑部初审中</span>';
  const result = scan(base + path, menu + detail);
  assert.equal(result.journalX, base + home);
  assert.ok(isJournalX(result.journalX));
  assert.equal(result.journal, '示例学报');
  assert.equal(result.menu, true);
  assert.deepEqual(result.rows, []);
  assert.ok(!scan('https://other.example' + path, detail).journalX);
  assert.ok(!scan(base + path.replace('/author/', '/reviewer/'), menu + detail).journalX);
});

test('JournalX3 云版和自建站识别工作桌面和七个作者文件夹，不凭域名、路径或经典版连接', () => {
  for (const origin of [base, 'https://betaauthor.manuscriptcloud.com']) {
    const folders = ['drafts', 'newManus', 'newManuDismisseds', 'newManuRejects', 'manuscriptRejectEdits', 'manuscriptPublishs', 'handlingManus'];
    for (const path of [home, ...folders.map((name) => author + name)]) {
      const result = scan(origin + path + '?version=1');
      assert.equal(result.journalX, origin + home);
      assert.equal(result.journal, '示例学报');
      assert.deepEqual(result.rows, []);
    }
    assert.ok(!scan(origin + home, '<h1>工作桌面</h1>').journalX);
    assert.ok(!scan(origin + '/Journalx_demo/').journalX);
    assert.ok(!scan(origin + '/userInfo/reviewer/handlingManus').journalX);
  }
});

test('JournalX3 子路径的工作桌面、作者列表和详情页共用本刊桌面和站点键', () => {
  for (const prefix of ['/webm', '/Portal_2/jx-3']) {
    for (const path of [home, author + 'handlingManus', author + 'manuscriptDetailsView']) {
      const url = base + prefix + path + '?manuId=6&version=1#top';
      const { journalX } = scan(url);
      assert.equal(journalX, base + prefix + home);
      assert.ok(isJournalX(journalX));
      assert.equal(siteOf(url), host + prefix);
      assert.equal(siteOf(journalX), host + prefix);
    }
  }
  assert.equal(siteOf(base + home), host);
  assert.equal(siteOf('https://www.' + host + home), host);
});

test('JournalX3 子路径仍须是 HTTPS、普通目录、已知作者页且有作者菜单', () => {
  for (const url of ['http://' + host + '/webm' + home, base + '//webm' + home, base + '/webm//x' + home,
    base + '/web%2Fm' + home, base + '/webm;sid=x' + home, base + '/webm' + home + '/other',
    base + '/webm/userInfo/reviewer/handlingManus', base + '/webm' + author + 'other']) {
    assert.ok(!scan(url).journalX, url);
    assert.ok(!isJournalX(url), url);
    assert.equal(siteOf(url), host);
  }
  assert.ok(!scan(base + '/webm' + home, '<h1>工作桌面</h1>').journalX);
});

const paper = (manuId, extra) => ({ manuId, manuNumber: 'T-' + manuId, titleCnDisplay: '样稿' + manuId,
  titleEnDisplay: 'Paper ' + manuId, submissionTime: '2026-08-01', phaseName: '外审', ...extra });
const json = (url, rows, total = rows.length) => response(url, 200, JSON.stringify({ rows, total, code: 200 }), 'application/json');
const desktop = '/userInfo/common/userIndexAuthorManuList';
const current = { thisJournal: true, journalId: 'here', acceptedCount: 0, rejectionCOunt: 0, processingCompletedTotal: 0 };
async function run(t, reply, sites = [host], index = url => json(url, [current])) {
  const pages = Object.fromEntries(sites.map((site) => [site, { site, url: 'https://' + site + home, journal: '示例学报' }]));
  let state = { pages };
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    const path = new URL(url).pathname.split(author).at(-1);
    calls.push([opts.method, url, opts.body?.toString(), opts.credentials]);
    if (path.endsWith(desktop)) {
      if (opts.method !== 'POST') {
        const message = '系统异常,未知错误';
        return response(url, 200, JSON.stringify({ code: 0, data: { message }, message, status: 500 }), 'application/json');
      }
      return index(url, opts.body);
    }
    return reply(url, path, opts.method);
  });
  const result = await web.run({ request, extract: (_, html, url) => scan(url, html), getState: async () => state, updateState: async (fn) => { state = fn(state); }, log() {} });
  return { ...result, pages: state.pages, calls };
}

test('JournalX3 子路径详情页没有内联菜单事件时，凭登录名和作者撤稿框连接并读取文件夹', async (t) => {
  const url = base + '/webm' + author + 'manuscriptDetailsView?statusflag=demo&manuId=37&version=2';
  const header = '<header><p class="head_p">示例学报</p><span id="userFullName">Demo</span></header>';
  const detail = '<aside class="sidebar"><ul class="tubiao-a"><li></li></ul></aside><main>' +
    '<input type="hidden" id="manuId"><div id="authorWithdrawDialog"><input type="hidden" id="authorWithdrawManuId"></div></main>';
  const scanResult = scan(url, header + detail);
  assert.equal(scanResult.journalX, base + '/webm' + home);
  assert.equal(scanResult.journal, '示例学报');
  assert.equal(scanResult.login, false);
  assert.ok(!scan(url, header).journalX);
  assert.ok(!scan(url, header.replace('Demo', '') + detail).journalX);
  assert.ok(!scan(url.replace('/author/', '/reviewer/'), header + detail).journalX);
  assert.ok(!scan(base + '/webm' + home, header + detail).journalX);

  const site = siteOf(scanResult.journalX);
  const { calls, items } = await run(t, (url, path) => json(url, path === 'handlingManuList' ? [paper(8)] : []), [site]);
  assert.equal(calls.length, 9);
  assert.ok(calls.every(([, url]) => url.startsWith(base + '/webm/userInfo/')));
  assert.ok(calls.every(([method, url]) => method === (url.includes(desktop) ? 'POST' : 'GET')));
  assert.equal(calls.filter(([, url]) => url.startsWith(base + '/webm' + author)).length, 8);
  assert.equal(items[0].key, 'web:' + host + '/webm:8');
});

test('JournalX3 同域不同目录各查八个列表，详情链接和同编号稿件键保留各自目录', async (t) => {
  const sites = [host, host + '/webm', host + '/Portal_2/jx-3'];
  const { items, calls } = await run(t, (url, path) => json(url, path === 'handlingManuList' ? [paper(6)] : []), sites);
  for (const site of sites) {
    const folder = 'https://' + site + author;
    assert.equal(calls.filter(([, url]) => url.startsWith(folder)).length, 8, site);
    const item = items.find((it) => it.site === site);
    assert.equal(item.key, 'web:' + site + ':6');
    assert.equal(item.url.split('?')[0], folder + 'manuscriptDetailsView');
  }
});

test('JournalX3 跳回本目录的登录页，即使没有 HTML 类型也记过期并丢弃半次结果', async (t) => {
  const site = host + '/webm';
  const { items, pages, calls } = await run(t, (url, path) => path === 'newManuRejectList' ? json(url, [paper(6)])
    : response(base + '/webm/login?callback=/webm/sso/loginCb/kx', 200, '', 'text/plain'), [site]);
  assert.equal(calls.filter(([, url]) => url.includes(author)).length, 2);
  assert.equal(pages[site].status, 'expired');
  assert.deepEqual(items, []);
});

test('JournalX3 八个列表按文件夹或正处理阶段归类，未编号稿只用内部编号，跨文件夹保留当前状态', async (t) => {
  const lists = {
    newManuList: [paper(1, { manuNumber: null, titleCnDisplay: null })],
    newManuDismissedList: [paper(2)],
    newManuRejectList: [paper(3)],
    manuscriptModifyRejectEditList: [paper(4, { submissionTime: null, submitTime: '2026-09-15' })],
    manuscriptModifiedRejectEditList: [paper(5), paper(6), paper(4)],
    manuscriptModifyPublishList: [paper(7)],
    manuscriptModifiedPublishList: [paper(8)],
    handlingManuList: [paper(6), paper(9, { phaseName: '分派中' }), paper(10, { phaseName: '已录用' }), paper(4), paper(7)],
  };
  const { items, pages } = await run(t, (url, path) => json(url, lists[path]));
  assert.equal(pages[host].count, 10);
  const byTitle = resolveItems(Object.fromEntries(items.map((it) => [it.key, it])));
  const stages = Object.fromEntries(byTitle.map((it) => [it.title, it.stage]));
  assert.deepEqual(stages, { 'Paper 1': 'submitted', 样稿2: 'revision', 样稿3: 'rejected', 样稿4: 'revision',
    样稿5: 'submitted', 样稿6: 'reviewing', 样稿7: 'accepted', 样稿8: 'accepted', 样稿9: 'unknown', 样稿10: 'accepted' });
  assert.equal(items.find((it) => it.title === '样稿4').submittedAt, parseDate('2026-08-01'));
  assert.equal(stageOf('已经修改', null, 'web'), 'unknown');
  const first = items.find((it) => it.title === 'Paper 1');
  assert.equal(first.manuscriptId, '');
  assert.ok(first.key.endsWith(':1'));
  const current = items.find((it) => it.manuscriptId === 'T-6');
  assert.equal(current.status, '外审');
  assert.equal(current.venue, '示例学报');
  assert.equal(current.submittedAt, parseDate('2026-08-01'));
  assert.equal(current.url, base + author + 'manuscriptDetailsView?statusflag=blank&returnbackType=blank&entrance=handlingManuList&manuId=6&handlingManu=true');
});

test('JournalX3 桌面只接受 POST 表单，八个常规列表仍用 GET，全空才报零篇', async t => {
  const { pages, checked, calls, warnings } = await run(t, url => json(url, []));
  assert.equal(pages[host].status, 'ok');
  assert.equal(checked, true);
  assert.equal(pages[host].count, 0);
  assert.deepEqual(warnings, []);
  const [[method, url, body, credentials], ...lists] = calls;
  assert.equal(method, 'POST');
  assert.equal(url.split('?')[0], base + desktop);
  assert.match(new URL(url).search, /^\?version=\d+$/);
  assert.equal(body, 'order=asc&offset=0&limit=4');
  assert.equal(credentials, 'include');
  const params = 'order=asc&offset=0&limit=10';
  const urls = ['handlingManuList', 'manuscriptModifyRejectEditList', 'manuscriptModifiedRejectEditList',
    'manuscriptModifyPublishList', 'manuscriptModifiedPublishList', 'newManuRejectList'].map((name) => name + '?' + params);
  urls.push('newManuList?sort=submission_time&' + params, 'newManuDismissedList?sort=dismissed_time&' + params);
  const expected = urls.map(url => base + author + url);
  assert.deepEqual(lists.sort(), expected.map(url => ['GET', url, undefined, 'include']).sort());
});

test('JournalX3 中途返回登录 HTML 记过期，丢弃本刊半次结果，不影响另一个子域', async (t) => {
  const other = 'betaauthor.manuscriptcloud.com';
  let count = 0;
  const { items, pages } = await run(t, (url, path) => {
    if (siteOf(url) === host && ++count === 2) return response(base + '/login?callback=test', 200, '<title>作者登录</title>');
    return json(url, siteOf(url) === host || path === 'handlingManuList' ? [paper(12)] : []);
  }, [host, other]);
  assert.equal(pages[host].status, 'expired');
  assert.equal(pages[other].status, 'ok');
  assert.deepEqual(items.map((it) => it.site), [other]);
});

test('JournalX3 翻页按实际行数前进，两刊同编号互不覆盖', async (t) => {
  const { items, calls } = await run(t, (url, path) => path === 'handlingManuList'
    ? json(url, [paper(url.includes('offset=0') ? 1 : 2)], 2) : json(url, []), [host, 'beta.example.org']);
  assert.equal(calls.filter(([, u]) => u.endsWith('&offset=1&limit=10')).length, 2);
  assert.equal(new Set(items.map((it) => it.key)).size, 4);
});

test('JournalX3 列表缺行或结构不符不得报零篇', async (t) => {
  const { pages, checked } = await run(t, (url) => json(url, [], 1));
  assert.equal(checked, false);
  assert.equal(pages[host].status, 'error');
});

test('JournalX3 同一文件夹重复返回前一页或中途缩减总数，不能按读全处理', async t => {
  for (const last of [[paper(1)], [paper(2)]]) {
    const { pages, checked, items } = await run(t, (url, path) => path !== 'handlingManuList' ? json(url, [])
      : url.includes('offset=0') ? json(url, [paper(1)], last[0].manuId === 1 ? 2 : 3) : json(url, last, 2));
    assert.equal(checked, false);
    assert.equal(pages[host].status, 'error');
    assert.deepEqual(items, []);
  }
});

test('JournalX3 常规列表拒绝扩展 POST（403 Origin not allowed）时仍能读出新投和驳回稿件', async (t) => {
  const lists = { newManuList: [paper(1)], newManuDismissedList: [paper(2)] };
  const { items, pages } = await run(t, (url, path, method) => (method === 'POST'
    ? response(url, 403, JSON.stringify({ status: 0, message: 'Origin not allowed' }), 'application/json')
    : json(url, lists[path] ?? [])));
  assert.equal(pages[host].status, 'ok');
  assert.deepEqual(items.map((it) => it.title).sort(), ['样稿1', '样稿2']);
});

// 桌面上的 13、14 来自 JournalX3 样本。目标页和表名刻意用示例名，由导航响应和页面脚本提供。
const navigate = (url, returnUrl) =>
  response(url, 200, JSON.stringify({ status: 1, data: { returnUrl } }), 'application/json');
const oneAccepted = { ...current, acceptedCount: 1, processingCompletedTotal: 1 };
const table = name => `<script>$('#example').bootstrapTable({
  url : GlobalVar.contextPath + '/userInfo/author/${name}?version=' + new Date().valueOf()
});</script>`;

test('JournalX3 处理完成只查本刊，录用和退稿跨页去重并保留在审稿', async t => {
  const site = host + '/webm';
  const index = (url, form) => form.get('offset') === '0'
    ? json(url, [{ ...current, thisJournal: false, journalId: 'other', acceptedCount: 1 }], 2)
    : json(url, [{ ...current, acceptedCount: 2, rejectionCOunt: 1, processingCompletedTotal: 3 }], 2);
  const { items, pages, calls } = await run(t, (url, path) => {
    if (path.endsWith('/common/toAnotherjournal')) return navigate(url, author + 'demo' + new URL(url).searchParams.get('type'));
    if (path === 'demo13') return response(url, 200, table('firstList'));
    if (path === 'demo14') return response(url, 200, table('secondList'));
    if (path === 'firstList') return json(url, [url.includes('offset=0') ? paper(2) : paper(3, { manuNumber: null, submissionTime: null })], 2);
    if (path === 'secondList') return json(url, [paper(4)]);
    if (path === 'handlingManuList') return json(url, [paper(1, { phaseName: '已送专家评审' }), paper(3)]);
    if (path === 'manuscriptModifiedRejectEditList') return json(url, [paper(3), paper(4)]);
    return json(url, []);
  }, [site], index);
  assert.equal(pages[site].count, 4);
  const resolved = resolveItems(Object.fromEntries(items.map(it => [it.key, it])));
  assert.deepEqual(resolved.map(it => [it.manuscriptId, it.status, it.stage]).sort(), [
    ['T-1', '已送专家评审', 'reviewing'], ['T-2', '已录用', 'accepted'],
    ['T-3', '已录用', 'accepted'], ['T-4', '退稿', 'rejected'],
  ]);
  assert.equal(items.find(it => it.manuscriptId === 'T-3').submittedAt, parseDate('2026-08-01'));
  assert.ok(calls.every(([, url]) => url.startsWith(base + '/webm/userInfo/')));
  assert.ok(calls.every(([method, url]) => method === (url.includes(desktop) ? 'POST' : 'GET')));
  assert.deepEqual(calls.filter(([, url]) => url.includes(desktop)).map(([, , body]) => body),
    ['order=asc&offset=0&limit=4', 'order=asc&offset=1&limit=4']);
  const jumps = calls.filter(([, url]) => url.includes('/toAnotherjournal?')).map(([, url]) => new URL(url).searchParams);
  assert.deepEqual(jumps.map(q => [q.get('type'), q.get('journalId')]), [['13', 'here'], ['14', 'here']]);
});

function checkWarning(warnings) {
  assert.equal(warnings.length, 1);
  const [zh, en] = pair(warnings[0]);
  assert.match(zh, /^示例学报：.*已录用.*退稿/);
  assert.match(en, /^示例学报: .*accepted.*rejected/i);
}

test('JournalX3 桌面或补查接口返回 200 HTML 时保留常规稿件并警告，常规列表返回 HTML 仍记过期', async t => {
  const homePage = url => response(url, 200, '<title>首页</title>');
  for (const failure of ['desktop', 'navigation', 'page', 'doneList']) {
    const regular = new Set();
    const { pages, items, supplementalWarnings: warnings } = await run(t, (url, path) => {
      if (path.endsWith('/common/toAnotherjournal')) return failure === 'navigation' ? homePage(url) : navigate(url, author + 'demo');
      if (path === 'demo') return failure === 'page' ? homePage(url) : response(url, 200, table('doneList'));
      if (path === 'doneList') return homePage(url);
      regular.add(path);
      return json(url, path === 'handlingManuList' ? [paper(1)] : []);
    }, [host], failure === 'desktop' ? homePage : url => json(url, [oneAccepted]));
    assert.equal(pages[host].status, 'ok');
    assert.equal(regular.size, 8);
    assert.deepEqual(items.map(it => [it.manuscriptId, it.status]), [['T-1', '外审']]);
    checkWarning(warnings);
  }
  const expired = await run(t, homePage);
  assert.equal(expired.pages[host].status, 'expired');
  assert.deepEqual(expired.warnings, []);
});

test('JournalX3 桌面 404 或结构异常仍查完八个常规文件夹，只给本刊一条双语警告', async t => {
  for (const index of [
    url => response(url, 404, '<h1>Not Found</h1>'),
    url => json(url, [{ ...current, thisJournal: false }]),
    url => json(url, [{ ...current, acceptedCount: undefined }]),
  ]) {
    const { pages, items, calls, supplementalWarnings: warnings, checked } = await run(t, (url, path) =>
      json(url, path === 'handlingManuList' ? [paper(1)] : []), [host], index);
    assert.equal(calls.filter(([, url]) => url.includes(author)).length, 8);
    assert.equal(checked, true);
    assert.equal(pages[host].status, 'ok');
    assert.equal(pages[host].count, 1);
    assert.deepEqual(items.map(it => [it.manuscriptId, it.status]), [['T-1', '外审']]);
    checkWarning(warnings);
  }
});

test('JournalX3 桌面或处理完成列表计数不符只警告，保留常规稿件', async t => {
  for (const row of [
    { ...oneAccepted, processingCompletedTotal: 2 },
    { ...oneAccepted, acceptedCount: 2, processingCompletedTotal: 2 },
    { ...current, rejectionCOunt: 2, processingCompletedTotal: 2 },
    { ...oneAccepted, rejectionCOunt: 2, processingCompletedTotal: 3 },
  ]) {
    const { pages, items, supplementalWarnings: warnings, checked } = await run(t, (url, path) => {
      if (path.endsWith('/common/toAnotherjournal')) return navigate(url, author + 'demo' + new URL(url).searchParams.get('type'));
      if (path === 'demo13' || path === 'demo14') return response(url, 200, table(path + 'List'));
      if (path === 'demo13List' || path === 'demo14List') return json(url, [paper(2)]);
      return json(url, path === 'newManuList' ? [paper(1)] : []);
    }, [host], url => json(url, [row]));
    assert.equal(pages[host].status, 'ok');
    assert.equal(checked, true);
    assert.equal(pages[host].count, 1);
    assert.deepEqual(items.map(it => [it.manuscriptId, it.status]), [['T-1', '新投稿件']]);
    checkWarning(warnings);
  }
});

test('JournalX3 处理完成缺本刊、跨站跳转、无法辨认列表或篇数不符都不能报零篇', async t => {
  for (const [row, target, html] of [
    [{ ...oneAccepted, thisJournal: false }], [{ ...oneAccepted, acceptedCount: 0 }],
    [oneAccepted, 'https://other.example/userInfo/author/demo'], [oneAccepted, '/userInfo/reviewer/demo'],
    [oneAccepted, author + 'demo', '<div>error</div>'], [oneAccepted, author + 'demo', table('oneList') + table('twoList')],
    [oneAccepted, author + 'demo', table('oneList')],
  ]) {
    const { pages, items, checked, calls, supplementalWarnings: warnings } = await run(t, (url, path) => {
      if (path.endsWith('/common/toAnotherjournal')) return navigate(url, target);
      if (path === 'demo') return response(url, 200, html);
      return json(url, []);
    }, [host], url => json(url, [row]));
    assert.equal(pages[host].status, 'error');
    assert.equal(checked, false);
    assert.equal(pages[host].count, undefined);
    checkWarning(warnings);
    assert.deepEqual(items, []);
    assert.ok(calls.every(([, url]) => url.startsWith(base + '/userInfo/') && !url.includes('/reviewer/')));
  }
});

test('JournalX3 桌面返回 401 或处理完成页面跳回登录时记过期，不发缺稿警告', async t => {
  const expired = await run(t, url => json(url, [paper(1)]), [host], url => response(url, 401));
  assert.equal(expired.pages[host].status, 'expired');
  assert.deepEqual(expired.warnings, []);
  assert.equal(expired.calls.length, 1);
  const { pages, items, warnings } = await run(t, (url, path) => {
    if (path.endsWith('/common/toAnotherjournal')) return navigate(url, author + 'demo');
    if (path === 'demo') return response(base + '/login?callback=demo', 200, '<title>登录</title>');
    return json(url, []);
  }, [host], url => json(url, [oneAccepted]));
  assert.deepEqual(warnings, []);
  assert.equal(pages[host].status, 'expired');
  assert.deepEqual(items, []);
});

test('JournalX3 处理完成不能把常规在审列表误认成录用列表', async t => {
  const { pages, items, supplementalWarnings: warnings } = await run(t, (url, path) => {
    if (path.endsWith('/common/toAnotherjournal')) return navigate(url, author + 'handlingManus');
    if (path === 'handlingManus') return response(url, 200, table('handlingManuList'));
    return json(url, path === 'handlingManuList' ? [paper(1)] : []);
  }, [host], url => json(url, [oneAccepted]));
  assert.equal(pages[host].status, 'ok');
  assert.deepEqual(items.map(it => it.status), ['外审']);
  checkWarning(warnings);
});

test('JournalX3 处理完成与待校样重复时仍显示校样待办', async t => {
  const { pages, items } = await run(t, (url, path) => {
    if (path.endsWith('/common/toAnotherjournal')) return navigate(url, author + 'demo');
    if (path === 'demo') return response(url, 200, table('doneList'));
    return json(url, ['doneList', 'manuscriptModifyPublishList'].includes(path) ? [paper(1)] : []);
  }, [host], url => json(url, [oneAccepted]));
  assert.equal(pages[host].count, 1);
  assert.equal(items[0].status, '需要校样');
  assert.equal(resolveItems({ [items[0].key]: items[0] })[0].stage, 'accepted');
});

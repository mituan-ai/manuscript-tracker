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
const decisions = ['acceptedgManuList', 'rejectionManuList'];
async function run(t, reply, sites = [host]) {
  const pages = Object.fromEntries(sites.map((site) => [site, { site, url: 'https://' + site + home, journal: '示例学报' }]));
  let state = { pages };
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    const path = new URL(url).pathname.split(author).at(-1);
    calls.push([opts.method, url, opts.body?.toString(), opts.credentials]);
    return reply(url, path, opts.method);
  });
  const result = await web.run({ request, known: async () => [], extract: (_, html, url) => scan(url, html), getState: async () => state, updateState: async (fn) => { state = fn(state); }, log() {} });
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
  assert.equal(calls.length, 10);
  assert.ok(calls.every(([method, url]) => method === 'GET' && url.startsWith(base + '/webm' + author)));
  assert.equal(items[0].key, 'web:' + host + '/webm:8');
});

test('JournalX3 同域不同目录各查十个列表，详情链接和同编号稿件键保留各自目录', async (t) => {
  const sites = [host, host + '/webm', host + '/Portal_2/jx-3'];
  const { items, calls } = await run(t, (url, path) => json(url, path === 'handlingManuList' ? [paper(6)] : []), sites);
  for (const site of sites) {
    const folder = 'https://' + site + author;
    assert.equal(calls.filter(([, url]) => url.startsWith(folder)).length, 10, site);
    const item = items.find((it) => it.site === site);
    assert.equal(item.key, 'web:' + site + ':6');
    assert.equal(item.url.split('?')[0], folder + 'manuscriptDetailsView');
  }
});

test('JournalX3 跳回本目录的登录页，即使没有 HTML 类型也记过期并丢弃半次结果', async (t) => {
  const site = host + '/webm';
  const { items, pages, calls } = await run(t, (url, path) => path === 'acceptedgManuList' ? json(url, [paper(6)])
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
  const { items, pages } = await run(t, (url, path) => json(url, lists[path] ?? []));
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

test('JournalX3 直接 GET 十个作者列表，全空才报零篇', async t => {
  const { pages, checked, calls, warnings, supplementalWarnings } = await run(t, url => json(url, []));
  assert.equal(pages[host].status, 'ok');
  assert.equal(checked, true);
  assert.equal(pages[host].count, 0);
  assert.deepEqual(warnings, []);
  assert.deepEqual(supplementalWarnings, []);
  const params = 'order=asc&offset=0&limit=10';
  const urls = [...decisions, 'handlingManuList', 'manuscriptModifyRejectEditList', 'manuscriptModifiedRejectEditList',
    'manuscriptModifyPublishList', 'manuscriptModifiedPublishList', 'newManuRejectList'].map((name) => name + '?' + params);
  urls.push('newManuList?sort=submission_time&' + params, 'newManuDismissedList?sort=dismissed_time&' + params);
  const expected = urls.map(url => base + author + url);
  assert.deepEqual(calls.sort(), expected.map(url => ['GET', url, undefined, 'include']).sort());
});

test('JournalX3 中途返回登录 HTML 记过期，丢弃本刊半次结果，不影响另一个子域', async (t) => {
  const other = 'betaauthor.manuscriptcloud.com';
  let count = 0;
  const { items, pages } = await run(t, (url, path) => {
    if (siteOf(url) === host && ++count === 2) return response(base + '/login?callback=test', 200, '<title>作者登录</title>');
    return json(url, path === 'handlingManuList' ? [paper(12)] : []);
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

test('JournalX3 直接读取已录用和退稿，跨页去重并保留在审稿', async t => {
  const site = host + '/webm';
  const { items, pages, calls } = await run(t, (url, path) => {
    if (path === 'acceptedgManuList') return json(url, [url.includes('offset=0') ? paper(2) : paper(3, { manuNumber: null, submissionTime: null })], 2);
    if (path === 'rejectionManuList') return json(url, [paper(4)]);
    if (path === 'handlingManuList') return json(url, [paper(1, { phaseName: '已送专家评审' }), paper(3)]);
    if (path === 'manuscriptModifiedRejectEditList') return json(url, [paper(3), paper(4)]);
    return json(url, []);
  }, [site]);
  assert.equal(pages[site].count, 4);
  const resolved = resolveItems(Object.fromEntries(items.map(it => [it.key, it])));
  assert.deepEqual(resolved.map(it => [it.manuscriptId, it.status, it.stage]).sort(), [
    ['T-1', '已送专家评审', 'reviewing'], ['T-2', '已录用', 'accepted'],
    ['T-3', '已录用', 'accepted'], ['T-4', '退稿', 'rejected'],
  ]);
  assert.equal(items.find(it => it.manuscriptId === 'T-3').submittedAt, parseDate('2026-08-01'));
  assert.ok(calls.every(([method, url]) => method === 'GET' && url.startsWith(base + '/webm' + author)));
  assert.ok(calls.some(([, url]) => url.endsWith('acceptedgManuList?order=asc&offset=1&limit=10')));
});

function checkWarning(warnings) {
  assert.equal(warnings.length, 1);
  const [zh, en] = pair(warnings[0]);
  assert.match(zh, /^示例学报：.*已录用.*退稿/);
  assert.match(en, /^示例学报: .*accepted.*rejected/i);
}

test('JournalX3 补查返回 HTML、404、异常结构或缺行仍读完八个常规列表，只发一条按刊警告', async t => {
  for (const failed of decisions) {
    for (const error of [
      url => response(url, 200, '<title>首页</title>'),
      url => response(url, 404),
      url => response(url, 200, '{"code":200}', 'application/json'),
      url => json(url, [], 1),
    ]) {
      const regular = new Set();
      const { pages, items, warnings, supplementalWarnings } = await run(t, (url, path) => {
        if (path === failed) return error(url);
        if (!decisions.includes(path)) regular.add(path);
        return json(url, path === 'handlingManuList' ? [paper(1)] : []);
      });
      assert.equal(pages[host].status, 'ok');
      assert.equal(regular.size, 8);
      assert.deepEqual(items.map(it => [it.manuscriptId, it.status]), [['T-1', '外审']]);
      assert.deepEqual(warnings, []);
      checkWarning(supplementalWarnings);
    }
  }
});

test('JournalX3 补查失败且常规表全空不能报成功零篇', async t => {
  const { pages, items, checked, warnings, supplementalWarnings } = await run(t, (url, path) =>
    path === 'rejectionManuList' ? response(url, 404) : json(url, []));
  assert.equal(pages[host].status, 'error');
  assert.equal(checked, false);
  assert.equal(pages[host].count, undefined);
  assert.deepEqual(warnings, []);
  checkWarning(supplementalWarnings);
  assert.deepEqual(items, []);
});

test('JournalX3 补查 401 或常规列表返回 HTML 仍记过期', async t => {
  for (const [failed, status] of [['acceptedgManuList', 401], ['rejectionManuList', 401], ['handlingManuList', 200]]) {
    const { pages, items, warnings, supplementalWarnings } = await run(t, (url, path) =>
      path === failed ? response(url, status, '<title>登录</title>') : json(url, []));
    assert.equal(pages[host].status, 'expired');
    assert.deepEqual(warnings, []);
    assert.deepEqual(supplementalWarnings, []);
    assert.deepEqual(items, []);
  }
});

test('JournalX3 处理完成与待校样重复时仍显示校样待办', async t => {
  const { pages, items } = await run(t, (url, path) =>
    json(url, ['acceptedgManuList', 'manuscriptModifyPublishList'].includes(path) ? [paper(1)] : []));
  assert.equal(pages[host].count, 1);
  assert.equal(items[0].status, '需要校样');
  assert.equal(resolveItems({ [items[0].key]: items[0] })[0].stage, 'accepted');
});

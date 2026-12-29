import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import edas from '../adapters/edas.js';
import { connectionOrigins, platformOrigins, queryOrigins, sessionSiteOf } from '../lib/hosts.js';
import { credentialOriginOk, trackedRequest } from '../lib/http.js';
import { CRED_ID } from '../lib/vault.js';
import { EXTRACTORS } from '../lib/extract.js';
import { stageOf } from '../lib/normalize.js';
import { NATIVE_HOSTS } from '../lib/scan.js';
import { buildReport, pagePlatform, pageSummary } from '../lib/report.js';

const base = 'https://edas.info';
const list = base + '/listConferencesAuthor.php';
const all = list + '?past=1&p=745';
const heading = 'Conferences, journals, and grants containing my submissions';
const page = (body, user = '745') => `<html><head><title>${heading} EDAS (${user} - hidden@example.invalid): </title></head>
  <body><div id="header"><table><tr><td><a href="logout.php">Log out</a></td></tr></table></div>
  <div id="main"><h3>${heading}</h3>${body}</div></body></html>`;
const current = page('<p>Current events only. <a href="/listConferencesAuthor.php?past=1&amp;p=745">all papers</a></p>');
const empty = page('<p>All papers and proposals are shown. <a href="?past=0">Current events only</a></p>');
const table = `<table><thead><tr><th>Paper status</th><th>Deadline</th><th>Conference / Journal</th>
  <th>Paper title</th><th>Last updated</th><th>Submitted on</th><th>Paper #</th></tr></thead>
  <tbody><tr><td>active</td><td>2026-01-16</td><td>Example 2026</td><td>Synthetic paper</td>
  <td>2026-02-04</td><td>2026-01-03</td><td>#936</td></tr></tbody></table>`;
const linked = `<table><tr><th>Journal</th><th>Title</th><th>Status</th><th>Date</th></tr>
  <tr><td>Example Journal</td><td><a href="showPaper.php?c=2&amp;m=872&amp;token=secret">Linked title</a></td>
  <td>published</td><td>2026-11-05</td></tr></table>`;
const unknown = '<table><tr><th>Name</th><th>Stage code</th></tr><tr><td>Hidden</td><td>4</td></tr></table>';
const extract = (name, html, url) => EXTRACTORS[name](parseHTML(html).document, url);
const run = (html, first = current) => edas.run({ extract, request: async url => ({
  status: 200, text: url === list ? first : html,
}) });

globalThis.chrome = { permissions: { contains: async () => true } };

test('EDAS 只认本站 HTTPS，连接和查询共用一项可选权限，不能保存或提交密码', async t => {
  for (const url of [base + '/', base + '/login.php', list, all, base + '/showPaper.php?m=42']) {
    assert.equal(sessionSiteOf(url), 'edas');
    assert.equal(pagePlatform(url), 'edas');
    assert.ok(!credentialOriginOk('edas', url));
  }
  for (const url of ['http://edas.info/', base + ':4433/', base + '.invalid/', 'https://user@edas.info/'])
    assert.equal(sessionSiteOf(url), null);
  assert.ok(NATIVE_HOSTS.test('edas.info'));
  assert.ok(!CRED_ID.test('edas'));
  for (const origins of [connectionOrigins, platformOrigins, queryOrigins]) assert.deepEqual(origins('edas'), [base + '/*']);
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url)));
  assert.ok(!manifest.host_permissions.some(s => s.includes('edas.info')) && manifest.optional_host_permissions.includes('https://*/*'));
  t.mock.method(chrome.permissions, 'contains', async () => false);
  await assert.rejects(edas.run({ request: assert.fail }), { code: 'need-credential' });
});

test('EDAS 先取当前用户编号再带会话 GET 全部稿件，空页的导航表不算稿件表', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init.method, init.credentials, init.redirect]);
    return new Response(url === list ? current : empty);
  });
  assert.deepEqual(await edas.run({ request: trackedRequest([]), extract }), { items: [] });
  assert.deepEqual(calls, [list, all].map(url => [url, 'GET', 'include', 'error']));
});

test('EDAS 登录表单、标题、脚本跳转和 401 均提示手动登录，两次请求中途过期也不算空', async () => {
  for (const html of ['<form id="login-form"></form>', '<title>EDAS login </title>',
    `<script src="js/redirect.js"></script><script>redirect('https://edas.info/login.php?rurl=x&error=No+cookie+set.', 0)</script>`]) {
    await assert.rejects(run(empty, html), { code: 'need-human', message: /人机验证/ });
    await assert.rejects(run(html), { code: 'need-human' });
  }
  await assert.rejects(edas.run({ request: async () => ({ status: 401 }) }), { code: 'need-human' });
});

test('EDAS 首页、会话切换、只返回当前会议、未知页面或表头、缺字段均不能报零篇', async () => {
  const home = empty.replaceAll(heading, 'EDAS home');
  await assert.rejects(run(empty, home), { code: 'parse-error' });
  for (const html of ['', home, current, empty.replace('745', '746'), page('<p>Service unavailable</p>'),
    empty.replace('</p>', '</p><a href="showPaper.php?m=619">Unknown layout</a>'),
    page(unknown), page(table.replace('active', '')), page(linked.replace('showPaper.php', '//other.invalid/showPaper.php'))])
    await assert.rejects(run(html), { code: 'parse-error' });
});

test('EDAS 依表头识别不同列序，详情链接可补稿号，去掉无关参数，截止日不当投稿日期', async () => {
  const { items, warnings } = await run(page(table + linked));
  assert.equal(warnings, undefined);
  assert.deepEqual(items, [
    { key: 'edas:936', platform: 'edas', manuscriptId: '936', title: 'Synthetic paper', venue: 'Example 2026', status: 'active',
      url: base + '/showPaper.php?m=936', submittedAt: +new Date(2026, 0, 3), updatedAt: +new Date(2026, 1, 4) },
    { key: 'edas:872', platform: 'edas', manuscriptId: '872', title: 'Linked title', venue: 'Example Journal', status: 'published',
      url: base + '/showPaper.php?m=872', submittedAt: null, updatedAt: null },
  ]);
});

test('EDAS 部分表格或行读不出仍保留可读稿件并给出警告', async () => {
  for (const extra of [unknown, linked.replace('Linked title', '')]) {
    const result = await run(page(table + extra));
    assert.deepEqual(result.items.map(x => x.manuscriptId), ['936']);
    assert.match(result.warnings[0], /未能读取/);
  }
});

test('EDAS 的 active 只按已投稿处理，录用、拒稿、撤回和发表沿用通用规则', () => {
  for (const [status, stage] of Object.entries({ Active: 'submitted', accepted: 'accepted', rejected: 'rejected',
    withdrawn: 'withdrawn', published: 'accepted', inactive: 'unknown' }))
    assert.equal(stageOf(status, null, 'edas'), stage);
  assert.equal(stageOf('active', null, 'web'), 'unknown');
});

test('EDAS 列表诊断保留列名、行和详情链接位置，隐藏稿号、姓名、标题和链接参数', async () => {
  const html = page(table + linked + '<table><tr><td>Authors</td><td>Stage code</td></tr>' +
    '<tr id="Private"><td><button>Jane Doe</button></td><th>Review process</th></tr></table>');
  const summary = pageSummary(parseHTML(html).document, all);
  chrome.runtime = { getManifest: () => ({ version: 'test' }) };
  chrome.storage = { local: { get: async () => ({}) } };
  const report = await buildReport({ settings: {}, adapters: [], items: {}, platforms: {} }, [summary]);
  const [entry] = report.pages;
  assert.equal(entry.platform, 'edas');
  assert.match(entry.outline, /th "Paper status"[\s\S]*th "Conference \/ Journal"/);
  assert.match(entry.outline, /tr\s+td\s+td\s+a\[href=showPaper.php\]/);
  assert.match(entry.outline, /th "Submitted on"/);
  assert.match(entry.outline, /td "Stage code"/);
  assert.doesNotMatch(JSON.stringify(entry), /745|936|872|hidden|example|Synthetic|Linked|Jane|Private|secret|token|Review process/i);
});

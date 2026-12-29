import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { response } from './helpers/fake.mjs';
import web from '../adapters/web.js';
import { EXTRACTORS } from '../lib/extract.js';
import { ivyspringJournal } from '../lib/hosts.js';
import { request } from '../lib/http.js';
import { resolveItems, stageOf } from '../lib/normalize.js';

const site = 'medsci.org';
const statusUrl = (site) => 'https://www.' + site + '/ms/status';
const login = '<form><input name="password"><div class="image_string"></div></form>';
const account = '<h1>My account</h1><p>Welcome!</p><a href="/ms/userlogout">Logout</a>';
const detail = (id, status) => `<h2>Manuscript ID ${id}</h2><table>
  <tr><td>Article type</td><td>Research</td></tr>
  <tr><td>Title:</td><td>Offline <i>study</i> &amp; results ${id}</td></tr>
  <tr><td>Authors</td><td>Example Author</td></tr></table>
  <b>Status:</b><div>${id} (${status})<br>Received on 2025-3-7 from IP 192.0.2.1</div>`;

async function refresh(t, replies) {
  const calls = [];
  const pages = Object.fromEntries(Object.keys(replies).map((site) => [site, { site, url: statusUrl(site) }]));
  let state = { pages };
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls.push([url, opts.method, opts.credentials]);
    const [body, target = url] = replies[new URL(url).hostname.slice(4)];
    return response(target, 200, '<html><body>' + body + '</body></html>');
  });
  const result = await web.run({
    request, log() {}, getState: async () => state, updateState: async (fn) => { state = fn(state); },
    extract: (name, html, url) => EXTRACTORS[name](parseHTML(html).document, url),
  });
  return { ...result, pages: state.pages, calls };
}

test('Ivyspring 状态页和账号页返回登录表单均算过期，不报零篇', async (t) => {
  const { pages, items, checked } = await refresh(t, {
    [site]: [login], 'ijbs.com': [login, 'https://www.ijbs.com/ms/userlogin'],
  });
  assert.deepEqual([items, checked], [[], false]);
  for (const page of Object.values(pages)) assert.deepEqual([page.status, page.count], ['expired', undefined]);
});

test('Ivyspring 仅连接指定站点和路径，未授权的期刊不发请求', async (t) => {
  for (const url of ['http://www.thno.org/ms/status', 'https://www.thno.org/ms/revision',
    'https://www.thno.org.example/ms/status', 'https://www.thno.org:8080/ms/status'])
    assert.equal(ivyspringJournal(url), null);
  t.mock.method(chrome.permissions, 'contains', async ({ origins }) => origins[0] === 'https://www.thno.org/*');
  const { calls, pages } = await refresh(t, { [site]: [login], 'thno.org': [detail('900003t', 'valid')] });
  assert.deepEqual(calls, [[statusUrl('thno.org'), 'GET', 'include']]);
  assert.equal(pages[site].status, 'no-permission');
  assert.equal(pages['thno.org'].status, 'ok');
});

test('Ivyspring 仅同站跳到已登录的 My account 才算零篇', async (t) => {
  const { pages, checked } = await refresh(t, {
    [site]: [account, 'https://www.medsci.org/ms/userlogin'],
    'ijbs.com': [account, 'https://www.medsci.org/ms/userlogin'],
    'thno.org': ['<h1>My account</h1>', 'https://www.thno.org/ms/userlogin'],
  });
  assert.deepEqual([checked, pages[site].status, pages[site].count], [true, 'ok', 0]);
  assert.equal(pages['ijbs.com'].status, 'error');
  assert.equal(pages['thno.org'].status, 'error');
});

test('Ivyspring 四站分别带 Cookie 只读状态页，稿号相同也按刊区分', async (t) => {
  const journals = {
    [site]: 'International Journal of Medical Sciences', 'thno.org': 'Theranostics',
    'ijbs.com': 'International Journal of Biological Sciences', 'jcancer.org': 'Journal of Cancer',
  };
  const sites = Object.keys(journals);
  const { items, calls } = await refresh(t, Object.fromEntries(sites.map((s) => [s, [detail('900001z', 'valid')]])));
  assert.deepEqual(calls, sites.map((s) => [statusUrl(s), 'GET', 'include']));
  assert.deepEqual(items.map((it) => [it.venue, it.url, it.manuscriptId, it.title, it.status, it.submittedAt]),
    sites.map((s) => [journals[s], statusUrl(s), '900001z', 'Offline study & results 900001z', 'valid', new Date(2025, 2, 7).getTime()]));
  assert.equal(new Set(items.map((it) => it.key)).size, 4);
  assert.ok(!/Example Author|192\.0\.2/.test(JSON.stringify(items)));
});

test('Ivyspring 逐块匹配同一稿号，结构不明或稿号不符不报成功', async (t) => {
  const { pages, items } = await refresh(t, {
    [site]: [detail('900002x', 'valid') + detail('900003z', 'pending')],
    'thno.org': [detail('900004t', 'accepted').replace('900004t', '900005q')],
    'ijbs.com': ['<h1>Manuscripts</h1>'],
  });
  assert.equal(pages[site].count, 2);
  assert.equal(pages['thno.org'].status, 'error');
  assert.equal(pages['ijbs.com'].status, 'error');
  assert.deepEqual(resolveItems(Object.fromEntries(items.map((it) => [it.key, it]))).map((it) => [it.manuscriptId, it.stage]),
    [['900002x', 'submitted'], ['900003z', 'unknown']]);
});

test('Ivyspring 只把明确的状态词归到统一阶段，valid 不影响其他网站', () => {
  const cases = { valid: 'submitted', 'Under review': 'reviewing', 'Revision requested': 'revision',
    Accepted: 'accepted', Rejected: 'rejected', Withdrawn: 'withdrawn', 'Pending acceptance': 'unknown', invalid: 'unknown' };
  for (const [status, stage] of Object.entries(cases)) assert.equal(stageOf(status, null, 'ivyspring'), stage, status);
  assert.equal(stageOf('valid', null, 'web'), 'unknown');
});

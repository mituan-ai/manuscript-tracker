// 用户限制 auth.mdpi.com 的访问权限时，稿件页跳到登录站可能导致 fetch 失败。
// 只有这种失败、而且稿件页确实返回跳转时才算没登录；超时、人机验证、网络抖动都原样报错。
import test from 'node:test';
import assert from 'node:assert/strict';
import { response } from './helpers/fake.mjs';
import { request } from '../lib/http.js';

const { default: mdpi } = await import('../adapters/mdpi.js');
const ctx = { request, log: () => {}, getCred: async () => null, getState: async () => ({}), signIn: async () => null };
const page = (url, status, body = '<html></html>') => response(url, status, body);

/** follow：正常请求（跟随跳转）的结果；manual：不跟随跳转的探测结果。 */
function mock({ follow, manual }) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push(init.redirect || 'follow');
    return (init.redirect === 'manual' ? manual : follow)(url);
  };
  return calls;
}
const fail = () => {
  throw new TypeError('Failed to fetch');
};

test('MDPI：跳去 auth.mdpi.com 登录被拒、稿件页确实是跳转 → 需要登录', async () => {
  mock({ follow: fail, manual: (url) => ({ url, status: 0, type: 'opaqueredirect' }) });
  await assert.rejects(mdpi.run(ctx), (e) => e.code === 'need-human');
});

test('MDPI：网络抖动（探测时不是跳转）→ 原样报错', async () => {
  mock({ follow: fail, manual: (url) => page(url, 200) });
  await assert.rejects(mdpi.run(ctx), (e) => !e.code && e.message === 'Failed to fetch');
});

test('MDPI：离线（探测也失败）→ 原样报错', async () => {
  mock({ follow: fail, manual: fail });
  await assert.rejects(mdpi.run(ctx), (e) => !e.code && e.message === 'Failed to fetch');
});

test('MDPI：人机验证页 → 被拦截，不探测', async () => {
  const calls = mock({ follow: (url) => page(url, 403, '<html>Just a moment… cf_chl_opt</html>'), manual: fail });
  await assert.rejects(mdpi.run(ctx), (e) => e.code === 'blocked');
  assert.deepEqual(calls, ['follow']);
});

test('MDPI：超时 → 原样报错，不探测', async () => {
  const calls = mock({
    follow: () => {
      throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    },
    manual: fail,
  });
  await assert.rejects(mdpi.run(ctx), (e) => !e.code && /25/.test(e.message));
  assert.deepEqual(calls, ['follow']);
});

// 共同作者的稿件页：没有稿件时的写法是 2026-12 实测的；有稿件时没有样本，下面两种排版是按常见写法虚构的
import { parseHTML } from 'linkedom';
import { mdpiCoAuthored } from '../lib/extract.js';
import { mdpiCoItem, mdpiItem } from '../adapters/mdpi.js';
const co = (main) => mdpiCoAuthored(parseHTML(`<html><body><div id="leftcol"><a href="/user/manuscripts/co-authored">Co-Authored Manuscripts</a></div><div id="maincol"><h1>Co-Authored Manuscripts</h1>${main}</div></body></html>`).document, 'https://susy.mdpi.com/user/manuscripts/co-authored');

test('MDPI 共同作者：没有稿件', () => {
  assert.deepEqual(co('There are no co-authored manuscripts. <a href="/user/manuscripts/upload/null/1">Click here to submit your manuscript.</a>'), { empty: true, rows: [], ids: 0 });
});

test('MDPI 共同作者：表格，按表头取列', () => {
  const r = co(`<table><thead><tr><th>Manuscript ID</th><th>Title</th><th>Journal</th><th>Status</th><th>Submission Date</th></tr></thead><tbody>
    <tr><td><a href="/user/manuscripts/review_info/abc123">sensors-3123456</a></td><td>A study of things</td><td>Sensors</td><td>Under review</td><td>3 November 2026</td></tr>
    <tr><td>applsci-3999999</td><td>Another paper</td><td>Applied Sciences</td><td>Pending minor revision</td><td>1 December 2026</td></tr></tbody></table>`);
  assert.equal(r.empty, false);
  assert.deepEqual(r.rows.map((x) => [x.id, x.title, x.journal, x.status, x.submitted]), [
    ['sensors-3123456', 'A study of things', 'Sensors', 'Under review', '3 November 2026'],
    ['applsci-3999999', 'Another paper', 'Applied Sciences', 'Pending minor revision', '1 December 2026'],
  ]);
  assert.equal(r.rows[0].url, 'https://susy.mdpi.com/user/manuscripts/review_info/abc123');
  const it = mdpiCoItem(r.rows[1]);
  assert.equal(it.key, 'mdpi:applsci-3999999');
  assert.equal(it.extra.coAuthor, true);
  assert.equal(it.url, 'https://susy.mdpi.com/user/manuscripts/co-authored');
});

test('MDPI 共同作者：不是表格的卡片排版，期刊名没写时用稿件号前缀', () => {
  const r = co(`<div class="ms"><div><b>jcm-4111111</b></div><div>Effects of X on Y in patients</div><div><span>Status:</span> <span>Under review</span></div></div>
    <div class="ms"><div><b>diagnostics-4222222</b></div><div class="t">A diagnostic method</div><div>Status: Accepted</div></div>`);
  assert.deepEqual(r.rows.map((x) => [x.id, x.title, x.status]), [
    ['jcm-4111111', 'Effects of X on Y in patients', 'Under review'],
    ['diagnostics-4222222', 'A diagnostic method', 'Accepted'],
  ]);
  assert.equal(mdpiCoItem(r.rows[0]).venue, 'JCM');
  assert.equal(mdpiCoItem(r.rows[1]).venue, 'Diagnostics');
});

test('MDPI 共同作者：页面有内容却没认出来 → 交给调用方提示，不当成 0 篇', () => {
  const r = co('<p>Something new that we have never seen.</p>');
  assert.equal(r.empty, false);
  assert.equal(r.rows.length, 0);
  assert.equal(mdpiCoItem({ id: 'x-12345', status: 's', url: 'https://evil.example/' }).url, 'https://susy.mdpi.com/user/manuscripts/co-authored');
});

test('MDPI 共同作者：认错不如认不出——字段要带冒号，脚本和下拉框不算，同一块里两个稿件号不猜', () => {
  const r = co(`<script>var x = "bundle-20261201";</script>
    <div class="card"><div><strong>ID:</strong> jcm-4111112</div><div>Journal of Clinical Medicine</div><div><strong>Status:</strong> Under review</div><div>Effects of <em>E. coli</em> on CO<sub>2</sub> uptake</div></div>
    <div class="card"><div>sensors-4333333 (transferred from applsci-4444444)</div><div>Status: Accepted</div></div>
    <div class="card"><div>energies-4555555</div><div>Status monitoring of power grids with sensors</div></div>
    <label>Status</label><select><option>All</option><option>nutrients-4666666</option></select>`);
  assert.deepEqual(r.rows.map((x) => [x.id, x.status, x.journal, x.title]), [['jcm-4111112', 'Under review', null, 'Effects of E. coli on CO 2 uptake']]);
  assert.equal(r.ids, 4); // jcm、sensors、applsci、energies；脚本和下拉框里的不算
});

test('MDPI 共同作者：表格表头不在第一行、列名有干扰、合并单元格的行不猜', () => {
  const r = co(`<table><tr><td colspan="4">My co-authored manuscripts</td></tr>
    <tr><th>Manuscript</th><th>Submitting Author</th><th>Status Date</th><th>Status</th></tr>
    <tr><td><a href="https://evil.example/user/manuscripts/review_info/x">ijms-4777777</a> <a href="/user/manuscripts/review_info/aa11">View</a></td><td>Alice</td><td>2026-11-01</td><td>Under review</td></tr>
    <tr><td colspan="4">ijms-4888888 details</td></tr></table>`);
  assert.deepEqual(r.rows.map((x) => [x.id, x.status, x.submitted, x.url]), [['ijms-4777777', 'Under review', null, 'https://susy.mdpi.com/user/manuscripts/review_info/aa11']]);
  assert.equal(r.ids, 2);
});

test('MDPI 共同作者：有下一页、页面结构对不上', () => {
  assert.equal(co('<div>Status: Under review</div><div>jcm-4999999</div><a href="?page=2">2</a>').more, true);
  const none = mdpiCoAuthored(parseHTML('<html><body><main>There are no co-authored manuscripts.</main></body></html>').document, 'https://susy.mdpi.com/user/manuscripts/co-authored');
  assert.equal(none.unknown, true);
  assert.equal(none.empty, false);
});

// 整个查询：自己的稿件查到后，共同作者页出错只给提示，自己的稿件照样返回
import { EXTRACTORS } from '../lib/extract.js';
import { pair } from '../lib/i18n.js';
const json = (url, body) => page(url, 200, JSON.stringify(body));
function site(coPage) {
  globalThis.fetch = async (url) => {
    if (url.endsWith('/user/my_manuscripts/status')) return page(url, 200, "<script>susy_csrf_token: 'c'</script>");
    if (url.includes('get_api_jwt')) return json(url, { token: 't' });
    if (url.includes('/restapi/my_manuscript/list')) return json(url, { success: true, data: { count: url.includes('under_processing') ? 1 : 0, results: url.includes('under_processing') ? [{ ms_id: 'jcm-1000001', title: 'Mine', journal: 'JCM', status: 'Under review' }] : [] } });
    if (url.endsWith('/user/manuscripts/co-authored')) return coPage(url);
    throw new Error(`unexpected ${url}`);
  };
}
const runCtx = { request, log: () => {}, extract: async (name, html, url) => EXTRACTORS[name](parseHTML(html).document, url) };

test('MDPI 令牌和稿件接口的坏响应分别提示，401 仍提示重新登录', async () => {
  site(assert.fail);
  const normal = globalThis.fetch;
  for (const [path, status, code, message] of [
    ['get_api_jwt', 200, 'parse-error', /没有返回接口令牌/],
    ['get_api_jwt', 401, 'need-human', /登录一次 MDPI/],
    ['under_processing', 200, 'parse-error', /列表格式不对/],
    ['under_processing', 401, 'need-human', /登录一次 MDPI/],
  ]) {
    globalThis.fetch = async url => url.includes(path) ? page(url, status, '<html>') : normal(url);
    await assert.rejects(mdpi.run(runCtx), { code, message });
  }
});

test('MDPI 主列表按实际稿件数翻页，接口少给、重复或漏掉稿号不算读全', async t => {
  t.mock.method(globalThis, 'setTimeout', fn => setImmediate(fn));
  let tail;
  const first = { ms_id: 'jcm-1000001', title: 'First', status: 'Under review' };
  const second = { ...first, ms_id: 'jcm-1000002', title: 'Second' };
  site(url => page(url, 200, '<div id="maincol">There are no co-authored manuscripts.</div>'));
  const other = globalThis.fetch;
  globalThis.fetch = async url => url.includes('under_processing')
    ? json(url, { success: true, data: { count: '2', results: url.includes('current_page=1&') ? [first] : tail } })
    : other(url);
  tail = [second];
  assert.deepEqual((await mdpi.run(runCtx)).items.map(it => it.title), ['First', 'Second']);
  for (tail of [[], [first], [{}]]) await assert.rejects(mdpi.run(runCtx), { code: 'parse-error' });
});

test('MDPI 查询：共同作者页被拦截 → 自己的稿件照常，中英文提示都完整', async () => {
  site((url) => page(url, 403, 'Access Denied'));
  const r = await mdpi.run(runCtx);
  assert.deepEqual(r.items.map((x) => x.key), ['mdpi:jcm-1000001']);
  const [zh, en] = pair(r.warnings[0]);
  assert.match(zh, /^共同作者的稿件暂时没查到：MDPI 拦截了查询/);
  assert.match(en, /^Co-authored manuscripts could not be checked: MDPI blocked/);
});

test('MDPI 查询：共同作者的稿件并进来，和自己的重复时以自己的为准', async () => {
  site((url) => page(url, 200, `<div id="maincol"><table><tr><th>ID</th><th>Status</th></tr><tr><td>jcm-1000001</td><td>X</td></tr><tr><td>sensors-2000002</td><td>Under review</td></tr></table></div>`));
  const r = await mdpi.run(runCtx);
  assert.deepEqual(r.items.map((x) => [x.key, x.status, !!x.extra.coAuthor]), [['mdpi:jcm-1000001', 'Under review', false], ['mdpi:sensors-2000002', 'Under review', true]]);
  assert.deepEqual(r.warnings, []);
});

test('MDPI：没登录、有账号但没允许访问 auth.mdpi.com → 提示允许访问，不开窗口', async () => {
  mock({ follow: fail, manual: (url) => ({ url, status: 0, type: 'opaqueredirect' }) });
  const saved = globalThis.chrome;
  globalThis.chrome = { permissions: { contains: async ({ origins }) => !origins.includes('https://auth.mdpi.com/*') } };
  let opened = false;
  try {
    await assert.rejects(mdpi.run({ ...ctx, getCred: async () => ({ username: 'a' }), signIn: async () => (opened = true) }), (e) => e.code === 'need-credential' && /auth\.mdpi\.com/.test(e.message));
  } finally {
    globalThis.chrome = saved;
  }
  assert.equal(opened, false);
});

test('MDPI：允许访问 auth.mdpi.com 后，没登录的稿件页停在登录页 → 自动登录', async () => {
  mock({ follow: (url) => page(url.includes('susy') ? 'https://auth.mdpi.com/login' : url, 200), manual: fail });
  let opts = null;
  await assert.rejects(mdpi.run({ ...ctx, signIn: async (o) => ((opts = o), null) }), (e) => e.code === 'need-human');
  assert.equal(opts.credId, 'mdpi');
  assert.ok(opts.atLogin({ status: 'complete' })); // 没有 auth.mdpi.com 的权限时读不到那里的网址
  assert.ok(!opts.atLogin({ status: 'loading' }));
  assert.ok(!opts.atLogin({ status: 'complete', url: 'https://susy.mdpi.com/user/my_manuscripts/status' }));
  assert.ok(!opts.ready(null, { url: 'https://susy.mdpi.com/user/login_callback?code=x' }));
  assert.ok(opts.ready(null, { url: 'https://susy.mdpi.com/user/my_manuscripts/status' }));
});

test('MDPI：列表接口的一条 → 稿件（虚构数据）', () => {
  const it = mdpiItem({ ms_id: 'sensors-1234567', title: 'A Synthetic Paper', journal: 'Sensors', submission_date: '2026-10-02 08:15:00', status: 'Under review', view_url: 'https://susy.mdpi.com/user/manuscripts/review_info/abc' });
  assert.equal(it.key, 'mdpi:sensors-1234567');
  assert.equal(it.venue, 'Sensors');
  assert.equal(it.status, 'Under review');
  assert.equal(new Date(it.submittedAt).getFullYear(), 2026);
  assert.equal(it.url, 'https://susy.mdpi.com/user/manuscripts/review_info/abc');
  assert.equal(mdpiItem({ ms_id: 'x-1', view_url: 'https://evil.example.com/' }).url, 'https://susy.mdpi.com/user/my_manuscripts/status');
  assert.equal(mdpiItem({}), null);
});

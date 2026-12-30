// Springer Nature Snapp：解析器和适配器。空列表页、登录跳转是 2026-12 真实核实的行为；详情页照用户截图的结构虚构。
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { snappPage } from '../lib/extract.js';
import { stageOf } from '../lib/normalize.js';
import { response } from './helpers/fake.mjs';
import { request } from '../lib/http.js';
import { authRejected } from '../lib/errors.js';
import { problems } from '../lib/view.js';
import { pair, setLang } from '../lib/i18n.js';

const { default: snapp } = await import('../adapters/snapp.js');

const ORIGIN = 'https://submission.springernature.com';
const ID = '9551d682-bd1d-4d6a-b3fe-dec63a5c90f1';
const page = (body) => `<html><head><title>Snapp</title></head><body>${body}</body></html>`;
const EMPTY = page('<div class="u-container u-container-card c-submissions-list"><h2>No records found.</h2><p>If you have submitted any articles to us via any other submissions system…</p></div>');
const LIST = page(`<div class="c-submissions-list"><article><h3><a href="/submission-details/${ID}">A synthetic paper</a></h3><a href="https://example.com/submission-details/${ID.replace('9', '8')}">elsewhere</a></article></div>`);
const DETAIL = page(`
  <section><div><span>Current status</span><span>Last update: 01 December 2026</span></div>
    <h2>Your revised submission is in peer review</h2>
    <div><h3>News about your peer review process</h3><ul><li>The editor has invited 2 reviewer(s)</li></ul></div></section>
  <aside><div><h3>Progress so far</h3><a href="#">Show history</a></div>
    <ol><li>Submission received</li><li>Technical check</li><li>Editorial assignment</li><li>With editor</li><li aria-current="step">Peer review</li></ol>
    <h3>Your submission</h3><dl><dt>Title</dt><dd>A Synthetic Paper on <b>Days</b> of Health</dd><dt>Type</dt><dd>Research</dd><dt>Journal</dt><dd>BMC Public Health</dd></dl></aside>`);

const doc = (html) => parseHTML(html).document;

test('Snapp：空列表、有稿件的列表、详情页', () => {
  const empty = snappPage(doc(EMPTY), `${ORIGIN}/your-submissions`);
  assert.deepEqual({ list: empty.list, empty: empty.empty, details: empty.details, login: empty.login }, { list: true, empty: true, details: [], login: false });
  const list = snappPage(doc(LIST), `${ORIGIN}/your-submissions`);
  assert.deepEqual(list.details, [{ id: ID, url: `${ORIGIN}/submission-details/${ID}` }]); // 别的网站的链接不算
  assert.equal(list.empty, false);
  const d = snappPage(doc(DETAIL), `${ORIGIN}/submission-details/${ID}`).detail;
  assert.deepEqual(d, { id: ID, status: 'Your revised submission is in peer review', step: 'Peer review', updated: '01 December 2026', title: 'A Synthetic Paper on Days of Health', type: 'Research', journal: 'BMC Public Health', manuscriptId: null });
  assert.equal(stageOf(d.status), 'reviewing');
  assert.equal(snappPage(doc(page('<form><input type="email"></form>')), 'https://idp-personal-authenticator.springernature.com/gateway?x=1').login, true);
});

/** routes：网址路径 → [最终网址, 状态码, 页面]。 */
function mock(routes) {
  globalThis.fetch = async (url) => {
    const [final, status, body] = routes[new URL(url).pathname];
    return response(final, status, body);
  };
}
const ctx = { request, log: () => {}, alive: () => true, known: async () => [], getCred: async () => null, getState: async () => ({}), extract: async (_n, html, url) => snappPage(doc(html), url), signIn: async () => null };

const DASHBOARD = 'https://link.springernature.com/home/submissions';
const DOWN = `<html><head><title>Application Unavailable | Springer Nature</title></head>
  <body><h1>HTTP 404 Application Unavailable</h1>
  <p>This Springer Nature <strong>application</strong> is currently
    unavailable. Please try again later.</p></body></html>`;

test('Snapp：投稿列表和统一后台的停机页与 503 同样提示自动重试，保留实际状态码', async () => {
  for (const status of [503, 404]) {
    mock({
      '/your-submissions': [ORIGIN + '/your-submissions', status, DOWN],
      '/home/submissions': [DASHBOARD, status, DOWN],
    });
    const unavailable = (host) => (e) => {
      assert.equal(e.code, undefined);
      assert.deepEqual(pair(e.message), [
        `${host} 暂时不可用（HTTP ${status}），稍后自动重试`,
        `${host} is temporarily unavailable (HTTP ${status}); it will be retried automatically`,
      ]);
      return true;
    };
    // 两侧都失败时适配器只抛第一侧的错误，单独验证统一后台请求。
    await assert.rejects(snapp.run(ctx), unavailable('submission.springernature.com'));
    await assert.rejects(request(DASHBOARD), unavailable('link.springernature.com'));
  }
});

for (const status of [404, 503]) for (const native of [true, false]) {
  const url = ORIGIN + '/your-submissions';
  const host = new URL(native ? url : DASHBOARD).hostname;
  test(`Snapp：仅 ${host} 停机（${status}），另一侧为空时只提示重试`, async () => {
    mock({
      '/your-submissions': native ? [url, status, DOWN] : [url, 200, EMPTY],
      '/home/submissions': native ? [DASHBOARD, 200, page('<div class="rp-c-research-content-empty-state--submissions"></div>')] : [DASHBOARD, status, DOWN],
    });
    const { items, warnings } = await snapp.run({ ...ctx, known: async () => [{ status: 'Revise' }] });
    assert.deepEqual(items, []);
    assert.deepEqual(warnings.map(pair), [[
      `${host} 暂时不可用（HTTP ${status}），稍后自动重试`,
      `${host} is temporarily unavailable (HTTP ${status}); it will be retried automatically`,
    ]]);
  });
}

test('Snapp：404 正文只有短句或停机整句只出现在脚本中，仍按普通 404 处理', async () => {
  const url = ORIGIN + '/your-submissions';
  for (const text of ['Application is currently unavailable', 'Not found<script>const msg = "This Springer Nature application is currently unavailable"</script>']) {
    mock({ '/your-submissions': [url, 404, page(text)] });
    assert.equal((await request(url)).status, 404);
  }
});

test('Snapp：普通 404 即使有停机页标题仍报改版，其他站点和 200 不按停机处理', async () => {
  const url = ORIGIN + '/your-submissions';
  const missing = DOWN.replace(/<body>[\s\S]*<\/body>/, '<body>Page not found</body>');
  mock({ '/your-submissions': [url, 404, missing], '/home/submissions': [DASHBOARD, 404, missing] });
  await assert.rejects(snapp.run(ctx), (e) => {
    assert.equal(e.code, 'parse-error');
    assert.equal(pair(e.message)[0], 'Springer Nature 返回了意外的页面（HTTP 404）');
    return true;
  });
  mock({ '/other': ['https://example.org/other', 404, DOWN], '/your-submissions': [url, 200, DOWN] });
  assert.equal((await request('https://example.org/other')).status, 404);
  assert.equal((await request(url)).status, 200);
});

test('Snapp：先尝试窗口续登，首次连接失败且没保存账号时直接引导到账号页', async () => {
  mock({ '/your-submissions': ['https://idp-personal-authenticator.springernature.com/gateway?response_type=code', 200, page('<input type="email">')] });
  let opts = null;
  await assert.rejects(snapp.run({ ...ctx, signIn: async (o) => ((opts = o), null) }), (e) => {
    assert.equal(e.code, 'need-credential');
    assert.deepEqual([e.title, e.level], ['message', 'action']);
    const state = { adapters: [snapp], running: [], granted: { snapp: true }, platforms: { snapp: { status: e.code, message: e.message } } };
    setLang('zh');
    const [p] = problems(state);
    assert.deepEqual([p.level, p.family, p.fix, p.title, p.detail], ['action', 'springer-nature', 'account', '请保存 Springer Nature 账号', undefined]);
    setLang('en');
    assert.equal(problems(state)[0].title, 'Save your Springer Nature account');
    state.platforms.snapp.lastOkAt = 1;
    assert.equal(problems(state)[0].level, 'quiet');
    state.items = { demo: { platform: 'snapp', status: 'You have an editor assessing your submission' } };
    assert.equal(problems(state)[0].level, 'action');
    return true;
  });
  assert.equal(opts.credId, 'snapp');
  assert.ok(opts.ready(null, { url: `${ORIGIN}/your-submissions` }));
  assert.ok(!opts.ready(null, { url: 'https://idp-personal-authenticator.springernature.com/gateway' }));
  // 窗口回到列表页后再读一次
  const items = (await snapp.run({ ...ctx, signIn: async () => { mock({ '/your-submissions': [`${ORIGIN}/your-submissions`, 200, EMPTY] }); return { list: true, empty: true, details: [] }; } })).items;
  assert.deepEqual(items, []);
});

test('Snapp：已保存账号时保留密码被拒和需要人工登录的提示', async () => {
  mock({ '/your-submissions': ['https://idp-personal-authenticator.springernature.com/gateway', 200, page('<input type="email">')] });
  const saved = { ...ctx, getCred: async (id) => id === 'snapp' ? { username: 'demo' } : null };
  await assert.rejects(snapp.run(saved), { code: 'need-human' });
  await assert.rejects(snapp.run({ ...saved, signIn: async () => { throw authRejected(); } }), { code: 'auth-rejected' });
});

test('Snapp：没有稿件 → 0 篇；有稿件 → 读详情页', async () => {
  mock({ '/your-submissions': [`${ORIGIN}/your-submissions`, 200, EMPTY] });
  assert.deepEqual((await snapp.run(ctx)).items, []);
  mock({ '/your-submissions': [`${ORIGIN}/your-submissions`, 200, LIST], [`/submission-details/${ID}`]: [`${ORIGIN}/submission-details/${ID}`, 200, DETAIL] });
  const [it] = (await snapp.run(ctx)).items;
  assert.equal(it.key, `snapp:${ID}`);
  assert.equal(it.venue, 'BMC Public Health');
  assert.equal(it.url, `${ORIGIN}/submission-details/${ID}`);
});

test('Snapp：详情重定向到同站另一稿时不混入另一稿，保留匹配的稿件', async () => {
  const other = ID.replace('9', '7');
  const path = '/submission-details/' + ID;
  const list = LIST.replace('</article>', `<a href="/submission-details/${other}">Second</a></article>`);
  mock({
    '/your-submissions': [ORIGIN + '/your-submissions', 200, list],
    [path]: [ORIGIN + '/submission-details/' + ID.toUpperCase(), 200, DETAIL],
    ['/submission-details/' + other]: [ORIGIN + path, 200, DETAIL],
    '/home/submissions': ['https://link.springernature.com/home/submissions', 200, page('<div class="rp-c-research-content-empty-state--submissions"></div>')],
  });
  const { items, warnings } = await snapp.run(ctx);
  assert.deepEqual(items.map(it => it.key), ['snapp:' + ID]);
  assert.equal(warnings.length, 1);
});

test('Snapp：列表页认不出来（既不是空列表也没有稿件链接）→ 报改版，不当成 0 篇', async () => {
  mock({ '/your-submissions': [`${ORIGIN}/your-submissions`, 200, page('<div class="c-submissions-list"><div class="card">something new</div></div>')] });
  await assert.rejects(snapp.run(ctx), (e) => e.code === 'parse-error');
  mock({ '/your-submissions': [`${ORIGIN}/your-submissions`, 200, LIST], [`/submission-details/${ID}`]: [`${ORIGIN}/submission-details/${ID}`, 200, page('<h1>Something else</h1>')] });
  await assert.rejects(snapp.run(ctx), (e) => e.code === 'parse-error');
});

// 2026-12 用户报告：自动登录用的是记住的账号，列表是「No records found」，却报「0 篇」查询成功，旧状态一直挂着没人发现
test('Snapp：列表空了、之前查到的稿件还没结束 → 提示可能登录了另一个账号，不当成静默的 0 篇', async () => {
  mock({ '/your-submissions': [`${ORIGIN}/your-submissions`, 200, EMPTY],
    '/home/submissions': ['https://link.springernature.com/home/submissions', 200, page('<div class="rp-c-research-content-empty-state--submissions"></div>')] });
  const open = { key: `snapp:${ID}`, platform: 'snapp', status: 'Editorial assignment - in progress' };
  const res = await snapp.run({ ...ctx, known: async () => [open] });
  assert.deepEqual(res.items, []);
  assert.equal(res.warnings.length, 1);
  assert.match(res.warnings[0], /账号/);
  // 已经结束的稿件（接收、拒稿）从列表里消失不算异常
  const done = await snapp.run({ ...ctx, known: async () => [{ ...open, status: 'Rejected' }] });
  assert.deepEqual(done.warnings, []);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import insticc, { insticcSignedIn } from '../adapters/insticc.js';
import { EXTRACTORS } from '../lib/extract.js';
import { connectionOrigins, platformOrigins, queryOrigins, sessionSiteOf } from '../lib/hosts.js';
import { credentialOriginOk, trackedRequest } from '../lib/http.js';
import { buildReport, pageSummary } from '../lib/report.js';
import { NATIVE_HOSTS } from '../lib/scan.js';

const base = 'https://www.insticc.org';
const home = base + '/Primoris/person/author/AuthorsHome.aspx';
const login = base + '/Primoris/Default.aspx/';
const api = base + '/primoris/api/login';
const user = { Email: 'test@example.invalid', Roles: ['person'], Token: 'private-token' };
const signed = JSON.stringify(JSON.stringify(user));
const name = 'ctl00$LoginArea$Login1$';
const form = `<form id="aspnetForm" action="./" method="post">
  <input type="hidden" name="__VIEWSTATE" value="+/="><input type="hidden" name="__PREVIOUSPAGE" value="prev">
  <input type="hidden" name="__EVENTTARGET" value=""><input type="hidden" name="__VIEWSTATEGENERATOR" value="ABC">
  <input name="${name}UserName"><input type="password" name="${name}Password"><input type="image" name="${name}ImageButton1">
  <button name="create">Submit Paper</button></form>`;
const page = (body, label = '') => `<html><body><span id="ctl00_Main_HomeAuthor_Label1">${label}</span>
  <div id="ctl00_Main_HomeAuthor_PanelPapers">${body}</div></body></html>`;
const empty = page('', 'You have no Papers submitted!');
const table = `<table><tr><th>Status</th><th>Paper Title</th><th>Authors</th><th>Paper ID</th><th>Conference</th></tr>
  <tr id="private"><td>Under Review</td><td><a href="/papers/557">Review of inventions</a></td>
  <td>Jane Doe</td><td>557</td><td>Example</td></tr></table>`;
const extract = (name, html, url) => EXTRACTORS[name](parseHTML(html).document, url);
globalThis.chrome = { permissions: { contains: async () => true } };

function context(html, state = {}) {
  return {
    request: async url => ({ status: 200, url, text: url === api ? signed : html }),
    extract, getState: async () => state, getCred: async () => null, setState: patch => Object.assign(state, patch),
  };
}

test('INSTICC 连接和查询只申请 www 主机，凭据限于 Primoris 登录页', () => {
  for (const origins of [connectionOrigins, platformOrigins, queryOrigins])
    assert.deepEqual(origins('insticc'), [base + '/*']);
  assert.ok(NATIVE_HOSTS.test('www.insticc.org'));
  assert.equal(sessionSiteOf(home), 'insticc');
  assert.equal(sessionSiteOf('https://ww2.insticc.org/primoris/api'), null);
  assert.ok(credentialOriginOk('insticc', login));
  assert.ok(credentialOriginOk('insticc', login.slice(0, -1) + '?ReturnUrl=x'));
  for (const url of [home, api, login + 'other', base + '/primoris2/SubmitPaper', login.replace('www.', 'ww2.')])
    assert.ok(!credentialOriginOk('insticc', url));
});

test('INSTICC 双重编码会话核对邮箱，401 未登录，异常响应不等于过期', async () => {
  const check = (text, status = 200, username) => insticcSignedIn(async () => ({ text, status }), username);
  assert.ok(await check(signed, 200, user.Email.toUpperCase()));
  assert.ok(!await check(signed, 200, 'other@example.invalid'));
  assert.ok(!await check('', 401));
  for (const body of ['private-token', JSON.stringify(user), '"{}"'])
    await assert.rejects(check(body), { code: 'parse-error' });
});

test('INSTICC 仅作者页明确空列表才返回 0 篇，登录框、401 和登录跳转都需登录', async () => {
  assert.deepEqual(await insticc.run(context(empty)), { items: [] });
  for (const html of [page(''), '<html><body>You have no Papers submitted!</body></html>', page('<div>Missing</div>', 'You have no Papers submitted!')])
    await assert.rejects(insticc.run(context(html)), { code: 'parse-error' });
  await assert.rejects(insticc.run(context(form + empty)), { code: 'need-human' });
  for (const [url, status] of [[api, 401], [home, 401], [home, 0]]) {
    const ctx = context(empty), request = ctx.request;
    ctx.request = target => target === url ? { status } : request(target);
    await assert.rejects(insticc.run(ctx), { code: 'need-human' });
  }
});

test('INSTICC 续登只回发登录表单和图片坐标，核验后单独读作者页，绝不请求投稿接口', async t => {
  const calls = [];
  let posted = false;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init.method, init.redirect]);
    if (url === api) return posted ? new Response(signed) : new Response(null, { status: 401 });
    if (url === home) return new Response(empty);
    assert.equal(url, login);
    if (init.method === 'GET') return new Response(form);
    assert.deepEqual(Object.fromEntries(init.body), {
      __VIEWSTATE: '+/=', __PREVIOUSPAGE: 'prev', __EVENTTARGET: '', __VIEWSTATEGENERATOR: 'ABC',
      [name + 'UserName']: user.Email, [name + 'Password']: 'fake&+',
      [name + 'ImageButton1.x']: '10', [name + 'ImageButton1.y']: '10',
    });
    posted = true;
    return new Response(null, { status: 302 });
  });
  const ctx = { ...context(), request: trackedRequest([]), getCred: async () => ({ username: user.Email, password: 'fake&+' }) };
  assert.deepEqual(await insticc.run(ctx), { items: [] });
  assert.deepEqual(calls, [[api, 'GET', 'error'], [login, 'GET', 'error'], [login, 'POST', 'manual'],
    [api, 'GET', 'error'], [home, 'GET', 'manual']]);
});

test('INSTICC 续登后作者页首访 302，复核会话有效才重取一次，401 仍需登录', async () => {
  for (const valid of [true, false]) {
    const ctx = context();
    ctx.getCred = async () => ({ username: user.Email, password: 'fake' });
    const calls = [];
    // 登录回发和首访跳到 Default.aspx?c=1 的 302 在浏览器中均为手动重定向，状态为 0。
    const responses = [
      { status: 401 }, { status: 200, text: form }, { status: 0 }, { status: 200, text: signed },
      { status: 0 }, valid ? { status: 200, text: signed } : { status: 401 }, { status: 200, text: empty },
    ];
    ctx.request = async (url, opts) => {
      calls.push(url);
      if (url === home) assert.deepEqual(opts, { redirect: 'manual' });
      return responses.shift();
    };
    if (valid) assert.deepEqual(await insticc.run(ctx), { items: [] });
    else await assert.rejects(insticc.run(ctx), { code: 'need-human' });
    assert.deepEqual(calls, [api, login, login, api, home, api, ...(valid ? [home] : [])]);
  }
});

test('INSTICC 登录回发后仍是 401 时只尝试一次，不读作者列表', async () => {
  const ctx = context();
  ctx.getCred = async () => ({ username: 'demo', password: 'fake' });
  let attempts = 0;
  ctx.request = async (url, opts) => {
    if (url === api) return { status: 401 };
    assert.equal(url, login);
    if (opts.form) assert.equal(++attempts, 1);
    return { status: 200, text: form };
  };
  await assert.rejects(insticc.run(ctx), { code: 'need-human' });
  assert.equal(attempts, 1);
});

test('INSTICC 表单指向投稿或缺登录控件时不发密码', async () => {
  for (const html of [form.replace('./', '/primoris2/papers'), form.replace('ImageButton1', 'SubmitPaper'), form.replace('__VIEWSTATE', 'other'),
    form.replace('name="__EVENTTARGET" value=""', 'name="__EVENTTARGET" value="SubmitPaper"')]) {
    const ctx = context(html);
    ctx.getCred = async () => ({ username: 'demo', password: 'fake' });
    ctx.request = async (url, opts) => {
      assert.ok(!opts.form);
      return url === api ? { status: 401 } : { status: 200, text: html };
    };
    await assert.rejects(insticc.run(ctx), { code: 'parse-error' });
  }
});

test('INSTICC 按推断表头读取，混入未知行时整页失败，反馈只留安全表头、列数和状态', async () => {
  const state = {};
  const html = page(table.replace('Paper ID', 'Jane Doe') + table.replace('Under Review', 'Under Review by Jane Doe'));
  await assert.rejects(insticc.run(context(html, state)), { code: 'parse-error' });
  chrome.runtime = { getManifest: () => ({ version: 'test' }) };
  chrome.storage = { local: { get: async () => ({ 'state:insticc': state }) } };
  const report = await buildReport({ settings: {}, items: {}, adapters: [insticc], platforms: { insticc: { status: 'parse-error' } } },
    [pageSummary(parseHTML(html).document, home)]);
  for (const entry of [report.pages[0], report.platforms.insticc.failure]) {
    assert.match(entry.outline, /tr columns=5/);
    assert.match(entry.outline, /th "Paper Title"/);
    assert.match(entry.outline, /td "Under Review"/);
    assert.doesNotMatch(JSON.stringify(entry), /Jane|Doe|557|private|inventions|example/i);
  }
  const changed = '<html><body>' + table + '</body></html>';
  await assert.rejects(insticc.run(context(changed, state)), { code: 'parse-error' });
  assert.match(state.failure.outline, /td "Under Review"/);
  assert.doesNotMatch(state.failure.outline, /Jane|Doe|557|private|inventions|example/i);
  const { items } = await insticc.run(context(page(table), state));
  assert.equal(state.failure, null);
  assert.equal(items.length, 1);
  assert.deepEqual([items[0].key, items[0].title, items[0].status, items[0].venue, items[0].url],
    ['insticc:557', 'Review of inventions', 'Under Review', 'Example', home]);
});

const samples = new URL('./fixtures.local/insticc/', import.meta.url);
const files = ['login-default.html', 'authors-home-empty.html'].map(file => new URL(file, samples));
const missing = files.filter(file => !existsSync(file)).map(file => file.pathname.split('/').pop());
test('INSTICC 本机脱敏样本识别登录表单和空列表', { skip: missing.length ? '缺少本机样本：' + missing.join('、') : false }, async () => {
  assert.ok(extract('insticcForm', readFileSync(files[0], 'utf8'), login));
  assert.deepEqual(await insticc.run(context(readFileSync(files[1], 'utf8'))), { items: [] });
});

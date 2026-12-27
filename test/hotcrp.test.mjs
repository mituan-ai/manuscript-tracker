import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import './fake.mjs';
import web from '../adapters/web.js';
import { EXTRACTORS } from '../lib/extract.js';
import { stageOf } from '../lib/normalize.js';
import { CRED_ID } from '../lib/vault.js';
import { cleanVault } from '../lib/backup.js';

const site = 'conf.example/t/Alpha/';
const home = 'https://' + site;
const api = home + 'api/papers?t=a&q=';
const page = { url: home, site, journal: 'Example' };
const header = '<script>hotcrp.onload.time(0,0)</script><div id="h-site" class="header-site-home"><h1><a href="/t/Alpha/">Example</a></h1></div>';
const login = header + '<form id="f-signin" method="post" action="signin"><input type="hidden" name="post" value="dummy"><input name="email"><input type="password" name="password"></form>';
const extract = (name, html, url) => EXTRACTORS[name](parseHTML('<html><body>' + html + '</body></html>').document, url);
const reply = (data) => ({ url: api, ok: true, text: JSON.stringify(data) });
const expired = { url: api, status: 401, ok: false };
async function run(request, cred, prev = page) {
  let state = { pages: { [site]: prev } };
  const result = await web.run({ request, getState: () => state, updateState: (fn) => { state = fn(state); },
    getCred: (id) => { assert.equal(id, 'hotcrp:' + site); return cred; }, extract, log() {} });
  return { ...result, saved: state.pages[site] };
}

test('HotCRP 首页、内页和独立域名按会议根目录添加，拒绝跨站链接和无脚本特征的页面', () => {
  const scan = (html, url = home) => extract('webPage', html, url);
  const inner = header.replace('site-home', 'site-page').replace('/t/Alpha/', '../');
  assert.equal(scan(header).journal, 'Example');
  assert.equal(scan(inner, home + 'paper/8?edit=1').hotcrp, home);
  assert.equal(scan(header.replace('/t/Alpha/', '/'), 'https://example.hotcrp.com/').hotcrp, 'https://example.hotcrp.com/');
  assert.equal(scan(header.replace('hotcrp.onload', 'other')).hotcrp, undefined);
  assert.equal(scan(header.replace('/t/Alpha/', 'https://other.example/')).hotcrp, undefined);
  assert.equal(scan(header, home.replace('Alpha', 'Beta')).hotcrp, undefined);
  assert.ok(CRED_ID.test('hotcrp:' + site));
  assert.ok(!CRED_ID.test('hotcrp:' + site + '../'));
});

test('HotCRP 只取作者，跳过草稿，按状态枚举归类，缺少投稿日期时留空', async () => {
  const papers = ['submitted', 'accept', 'desk_reject', 'reject', 'withdrawn', 'draft'].map((status, i) =>
    ({ pid: i + 1, status, title: 'Example ' + i, modified_at: 1700000100 }));
  papers[1].decision = 'Spotlight';
  papers[1].submitted_at = 1700000000;
  papers.push({ pid: 7, draft: true, status: 'No submission' });
  const { items, saved } = await run((url) => { assert.equal(url, api); return reply({ ok: true, papers }); });
  assert.equal(saved.count, 5);
  assert.deepEqual(items.map((it) => stageOf(it.status)), ['submitted', 'accepted', 'rejected', 'rejected', 'withdrawn']);
  assert.equal(items[0].url, home + 'paper/1');
  assert.equal(items[0].submittedAt, null);
  assert.equal(items[1].submittedAt, 1700000000000);
  assert.equal(items[1].updatedAt, 1700000100000);
});

test('HotCRP 仅成功空数组算零篇，401 过期，异常响应和跨实例重定向报错', async () => {
  const empty = reply({ ok: true, papers: [] });
  assert.equal((await run(() => empty)).saved.count, 0);
  assert.equal((await run(() => expired)).saved.status, 'expired');
  for (const r of [reply({ ok: false, papers: [] }), reply({ ok: true }), reply({ ok: true, papers: [{}] }),
    { ...empty, text: '<html>' }, { ...empty, url: api.replace('Alpha', 'Beta') }]) {
    const { checked, saved } = await run(() => r);
    assert.equal(checked, false);
    assert.equal(saved.status, 'error');
    assert.equal(saved.count, undefined);
  }
});

test('HotCRP 本地表单保留隐藏字段，禁跟随重定向，重读作者列表确认登录，失败不重复提交', async () => {
  const cred = { username: 'author@example.org', password: 'dummy', savedAt: 1 };
  const calls = [];
  const request = (url, opts) => {
    calls.push([url, opts]);
    return url === home ? { ok: true, url, text: login } : expired;
  };
  const { saved } = await run(request, cred);
  assert.equal(saved.status, 'expired');
  assert.deepEqual(calls.map(([url]) => url), [api, home, home + 'signin', api]);
  assert.equal(calls[2][1].redirect, 'manual');
  assert.deepEqual(Object.fromEntries(calls[2][1].form), { post: 'dummy', email: cred.username, password: cred.password });
  await run(request, cred, saved);
  assert.equal(calls.length, 5);
  const success = await run((url, opts) => calls.length === 8 ? reply({ ok: true, papers: [] }) : request(url, opts), { ...cred, savedAt: 2 }, saved);
  assert.equal(success.saved.status, 'ok');
});

test('HotCRP 联合登录、验证码、跨会议及跨域表单不提交密码', () => {
  for (const html of [header + '<a href="https://oauth.example/">Sign in</a>', login.replace('</form>', '<div class="h-captcha"></div></form>'),
    login.replace('action="signin"', 'action="../Beta/signin"'), login.replace('action="signin"', 'action="https://oauth.example/signin"')])
    assert.equal(extract('hotcrpForm', html, home), null);
});

test('HotCRP 同域两个会议的同名账号分别恢复，续登只取各自密码', async () => {
  const other = site.replace('Alpha', 'Beta');
  const account = (password) => ({ username: 'author@example.org', password, savedAt: 1 });
  const { creds } = cleanVault({ creds: { ['hotcrp:' + site]: account('first'), ['hotcrp:' + other]: account('second') } });
  const pages = { [site]: page, [other]: { site: other, url: 'https://' + other, journal: 'Beta' } };
  const posts = [];
  await web.run({
    getState: () => ({ pages }), updateState() {}, getCred: (id) => creds[id], extract, log() {},
    request(url, opts) {
      if (opts?.form) posts.push([url, opts.form.get('password')]);
      if (url.endsWith('/')) return { ok: true, url, text: login.replace('/t/Alpha/', new URL(url).pathname) };
      return expired;
    },
  });
  assert.deepEqual(posts, [[home + 'signin', 'first'], ['https://' + other + 'signin', 'second']]);
});

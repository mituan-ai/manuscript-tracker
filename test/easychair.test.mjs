import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import './fake.mjs';
import easychair from '../adapters/easychair.js';
import { EXTRACTORS } from '../lib/extract.js';
import { connectionOrigins, sessionSiteOf, platformOrigins, queryOrigins } from '../lib/hosts.js';
import { credentialOriginOk } from '../lib/http.js';
import { stageOf } from '../lib/normalize.js';
import { cleanVault } from '../lib/backup.js';

const origin = 'https://easychair.org';
const home = origin + '/my/conferences';
const welcome = origin + '/my/welcome';
const login = origin + '/account/signin';
const board = origin + '/conferences/overview?a=demo';
const detail = origin + '/conferences/submission?a=demo&submission=123';
const empty = '<div id="content"><p>There seems to be no EasyChair conferences you have been involved.</p></div>';
const link = (role, id = 'demo') => '<a href="/conferences/overview?a=' + id + '">' + role + '</a>';
const list = '<table><tr><td>' + link('Demo') + '</td><td>Author</td></tr><tr><td>' + link('PC member', 'other') + '</td></tr></table>';
const role = '<table><tr><td class="rolecell">DEMO2030 (author)</td></tr></table>';
const view = '<a href="/conferences/submission?a=demo&amp;submission=123">View</a>';
const overview = (body, extra = '') => role + '<div id="content"><table class="ct_table"><thead><tr><th>#</th><th>Authors</th><th>Title</th><th>Track</th><th>View</th>' +
  extra + '</tr></thead><tbody>' + body + '</tbody></table></div>';
const row = (n, status = '') => '<tr class="green"><td>' + n + '</td><td>Demo</td><td>Example ' + n + '</td><td>Poster</td><td>' + view + '</td>' + status + '</tr>';
const extract = (name, html, url) => EXTRACTORS[name](parseHTML('<html><body>' + html + '</body></html>').document, url);
const parse = (html, url = board) => extract('easychairPage', html, url);

function context(pages) {
  const state = { connected: true };
  const calls = [], logs = [];
  return {
    calls, logs, state, extract,
    getState: async () => state, setState: async (patch) => Object.assign(state, patch),
    log: (s) => logs.push(s),
    request: async (url) => {
      calls.push(url);
      assert.ok(Object.hasOwn(pages, url), '意外请求 ' + url);
      const page = pages[url];
      return { url, status: 200, ...(typeof page === 'string' ? { text: page } : page) };
    },
  };
}

test('EasyChair 只申请本站可选权限，账号只给 HTTPS 登录入口', async (t) => {
  for (const fn of [connectionOrigins, platformOrigins, queryOrigins]) assert.deepEqual(fn('easychair'), [origin + '/*']);
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url)));
  assert.ok(!manifest.host_permissions.some((s) => s.includes('easychair')));
  for (const url of [login, home, board, detail]) assert.equal(sessionSiteOf(url), 'easychair');
  for (const url of [login.replace('https:', 'http:'), login.replace('.org', '.org.evil.test'), login.replace('.org', '.org:444')]) {
    assert.equal(sessionSiteOf(url), null);
    assert.ok(!credentialOriginOk('easychair', url));
  }
  assert.ok(credentialOriginOk('easychair', login + '?next=demo'));
  assert.ok(credentialOriginOk('easychair', login + '_timeout'));
  for (const url of [home, board, login + '-other']) assert.ok(!credentialOriginOk('easychair', url));
  const cred = { username: 'demo@example.invalid', password: 'offline' };
  assert.equal(cleanVault({ creds: { easychair: cred } }).creds.easychair.username, cred.username);
  t.mock.method(chrome.permissions, 'contains', async () => false);
  const ctx = context({});
  await assert.rejects(easychair.run(ctx), { code: 'need-credential' });
  assert.deepEqual(ctx.calls, []);
});

test('EasyChair 明示无会议、只有审稿角色、作者空表和只有草稿', async () => {
  for (const html of [empty, link('Reviewer'), link('PC member') + link('Chair', 'x')]) {
    assert.deepEqual(await easychair.run(context({ [home]: html })), { items: [] });
  }
  assert.deepEqual(parse(overview('')).rows, []);
  const drafts = overview('<tr><td></td><td></td><td></td><td></td><td></td><td>Draft</td></tr>', '<th>Status</th>');
  assert.deepEqual(parse(drafts), { kind: 'overview', venue: 'DEMO2030', rows: [], drafts: 1 });
});

test('EasyChair 多重角色按链接区分，作者链接去重，不能借相邻审稿链接进入', () => {
  const html = '<p>' + link('Chair', 'chair') + link('Author') + link('Author') + link('Reviewer', 'r') + '</p>';
  assert.deepEqual(parse(html, home), { kind: 'conferences', ids: ['demo'], other: 2 });
  assert.equal(parse(link('Demo'), home).field, 'role');
  assert.equal(parse('<a href="https://example.invalid/conferences/overview?a=1">Author</a>', home).field, 'a');
  assert.equal(parse(overview(row(1)).replace('(author)', '(reviewer)')).kind, 'role');
  assert.equal(parse(overview(row(1)).replace(role, '')).field, 'rolecell');
});

test('EasyChair 会议列表跳到 /my/welcome，逐会读取 author，忽略同一行的 submissions 链接', async () => {
  const html = `
    <header><span class="rolecell">My account</span><a href="/my/preprints">Preprints</a>
      <a href="/account/signout">Sign out</a></header>
    <nav><a href="/my/conferences">Conferences</a></nav>
    <div id="content" class="content"><div class="subcontent"><div><div class="ct_tbl">
      <table id="ec:table12345" class="ct_table">
        <thead><tr><th>Conference</th><th>Role</th></tr></thead>
        <tbody>
          <tr class="cyan"><td>ALPHA2030</td><td><div class="roleLink">${link('author', 'alpha')}</div></td></tr>
          <tr class="cyan"><td>DEMO 2030</td><td>
            <div class="roleLink"><a href="/conferences/submissions?a=pc">Program committee member for the main track</a></div>
            <div class="roleLink">${link('author')}</div>
          </td></tr>
        </tbody>
      </table>
    </div></div></div></div>`;
  const alpha = origin + '/conferences/overview?a=alpha';
  const ctx = context({
    [home]: { url: welcome, text: html },
    [alpha]: overview(row(1, '<td>Accept</td>'), '<th>Decision</th>').replace('DEMO2030', 'ALPHA2030').replace('a=demo', 'a=alpha'),
    [board]: overview(row(2)),
    [detail]: '<dl><dt>Decision</dt><dd>Reject</dd></dl>',
  });
  const { items } = await easychair.run(ctx);
  assert.deepEqual(ctx.calls, [home, alpha, board, detail]);
  assert.match(ctx.logs[0], /conferences total=2 author=2 skipped=0/);
  assert.deepEqual(items.map((it) => [it.manuscriptId, it.status]), [['ALPHA2030#1', 'Accept'], ['DEMO2030#2', 'Reject']]);
});

test('EasyChair 会议列表拒绝其他路径、跨源和带凭据的欢迎页，概览和详情不接受欢迎页', async () => {
  for (const url of [origin + '/my/preprints', 'https://example.invalid/my/welcome',
    'https://user@easychair.org/my/welcome', 'https://:pass@easychair.org/my/welcome']) {
    const ctx = context({ [home]: { url, text: empty } });
    await assert.rejects(easychair.run(ctx), { code: 'parse-error', message: /未认出 EasyChair 页面 conferences/ });
    assert.equal(ctx.state.failure.reason, 'unknown');
  }
  const html = overview(row(1));
  const redirected = context({ [home]: list, [board]: { url: welcome + '?a=demo', text: html } });
  await assert.rejects(easychair.run(redirected), { code: 'parse-error', message: /未认出 EasyChair 页面 overview/ });
  const ctx = context({ [home]: list, [board]: html,
    [detail]: { url: welcome + '?a=demo&submission=123', text: '<dl><dt>Status</dt><dd>Submitted</dd></dl>' } });
  await assert.rejects(easychair.run(ctx), { code: 'parse-error', message: /未认出 EasyChair 页面 submission/ });
});

test('EasyChair 仅取作者稿，沿用通用决定规则，绿色行和 Poster 组别不算录用', async () => {
  const html = overview(row(1, '<td>Accept</td>') + row(2, '<td>Rejected</td>') + row(3, '<td>Draft</td>') + row(4, '<td></td>'), '<th>Decision</th>');
  const ctx = context({ [home]: list, [board]: html, [detail]: '<table><tr><td>Title</td><td>Accept or reject?</td></tr></table>' });
  const { items } = await easychair.run(ctx);
  assert.deepEqual(ctx.calls, [home, board, detail]);
  assert.deepEqual(items.map((it) => it.manuscriptId), ['DEMO2030#1', 'DEMO2030#2', 'DEMO2030#4']);
  assert.deepEqual(items.map((it) => stageOf(it.status)), ['accepted', 'rejected', 'submitted']);
  assert.equal(items[2].title, 'Example 4');
  assert.equal(items[2].url, detail);
  assert.match(ctx.logs.join(' '), /nonAuthor=1.*total=4 author=3 drafts=1 skipped=1/);
});

test('EasyChair 按 #66 表头找到单篇链接，决定只看具名字段', () => {
  const data = parse(overview(row(42)));
  assert.equal(data.rows[0].submission, '123');
  assert.equal(data.rows[0].status, '');
  assert.equal(parse('<dl><dt>Decision:</dt><dd>Reject</dd></dl>', detail).status, 'Reject');
  assert.equal(parse('<dl><dt>Status</dt><dd>Draft</dd></dl>', detail).draft, true);
  assert.equal(parse('<p>Accepted</p>', detail).kind, 'unknown');
  assert.equal(parse(overview(row(42).replace('a=demo', 'a=other'))).field, 'submission');
});

test('EasyChair 读不到、遇到验证和超限都不报零篇', async () => {
  for (const page of ['', { status: 404 }, { status: 500 }]) await assert.rejects(easychair.run(context({ [home]: page })), /HTTP/);
  const verify = context({ [home]: '<div class="g-recaptcha"></div>' });
  await assert.rejects(easychair.run(verify), { code: 'need-human', message: /人机验证/ });
  assert.deepEqual(verify.calls, [home]);
  const many = context({ [home]: Array.from({ length: 21 }, (_, i) => link('Author', i)).join('') });
  await assert.rejects(easychair.run(many), /过多/);
  assert.deepEqual(many.calls, [home]);
});

test('EasyChair 会议结构不明、稿件缺字段，保存只有标签的诊断，恢复后清除', async () => {
  const pages = { [home]: '<main class="private"><p>Secret</p></main>' };
  const ctx = context(pages);
  await assert.rejects(easychair.run(ctx), { code: 'parse-error', message: /未认出/ });
  assert.match(ctx.state.failure.outline, /main/);
  assert.doesNotMatch(JSON.stringify(ctx.state.failure), /private|secret/i);
  pages[home] = list;
  pages[board] = overview(row(1).replace('Example 1', ''));
  await assert.rejects(easychair.run(ctx), { code: 'parse-error', message: /缺少字段 Title/ });
  assert.equal(ctx.state.failure.page, 'overview');
  // 时间戳可能含 123，只检查时间以外的字段。
  const { at, ...saved } = ctx.state.failure;
  assert.doesNotMatch(JSON.stringify(saved), /demo|submission|123/i);
  pages[home] = empty;
  await easychair.run(ctx);
  assert.equal(ctx.state.failure, null);
});

test('EasyChair 登录页、401 和同网址登录表单仅尝试续登一次，区分错密、超时、缺表单', async () => {
  for (const response of [{ url: login }, { url: login + '_timeout' }, { status: 401 }, '<form><input name="password"></form>']) {
    const ctx = context({ [home]: response });
    let windows = 0;
    ctx.signIn = async (opts) => {
      windows++;
      assert.equal(opts.url, login);
      assert.equal(opts.maxAttempts, 1);
      assert.match(opts.timeoutError().message, /超时/);
      assert.throws(() => opts.ready({ attempts: 1, page: { kind: 'rejected' } }), { code: 'auth-rejected' });
      assert.throws(() => opts.ready({ page: { kind: 'missing-form' } }), /缺少字段/);
      assert.ok(!opts.ready({ page: { kind: 'login' } }));
      assert.ok(opts.ready({ page: { kind: 'signed-in' } }));
      return null;
    };
    await assert.rejects(easychair.run(ctx), { code: 'need-human', message: /请登录一次 EasyChair/ });
    assert.equal(windows, 1);
  }
});

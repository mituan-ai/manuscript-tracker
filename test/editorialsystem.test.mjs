import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import './helpers/fake.mjs';
import adapter from '../adapters/editorialsystem.js';
import { EXTRACTORS } from '../lib/extract.js';
import { connectionOrigins, platformOrigins, queryOrigins, sessionSiteOf } from '../lib/hosts.js';
import { credentialOriginOk } from '../lib/http.js';
import { stageOf } from '../lib/normalize.js';
import { cleanVault } from '../lib/backup.js';
import { NATIVE_HOSTS } from '../lib/scan.js';

const id = 'editorialsystem';
const origin = 'https://www.editorialsystem.com';
const home = origin + '/demo/';
const sent = home + 'author/sent/';
const login = '<form method="post" id="loginForm" action="/demo/"><input name="email"><input name="password" type="password"></form>';
const signed = '<a href="/demo/logout/">Logout</a>';
const row = (status, label = 'Submitted') => '<div class="row no-gutters es-row"><div class="row"><div class="listArticleSignature">XX-200-2026-01</div>' +
  '<a href="/demo/article/888/view/">Private title</a><div><span class="bold"><span>' + status + '</span></span>' +
  '<div>' + label + '</div><div>2026-04-23</div></div></div></div>';
const list = (body, count = 1) => signed + '<div id="esMainContentId"><div class="pageTitle">Manuscripts submitted to editors <span>(' + count + ')</span></div>' + body + '</div>';
const extract = (name, html, url) => EXTRACTORS[name](parseHTML('<html><body>' + html + '</body></html>').document, url);
const page = (html, url = sent) => extract('editorialSystemPage', html, url);

test('Editorial System 仅在指定的 HTTPS 主机连接，登录必须是期刊首页', () => {
  assert.equal(sessionSiteOf(sent), id);
  for (const origins of [connectionOrigins, platformOrigins, queryOrigins]) assert.deepEqual(origins(id), [origin + '/*']);
  assert.ok(NATIVE_HOSTS.test(new URL(origin).hostname));
  assert.ok(cleanVault({ creds: { [id]: { username: 'demo', password: 'offline' } } }).creds[id]);
  assert.ok(credentialOriginOk(id, home));
  assert.ok(!credentialOriginOk(id, sent));
  for (const url of [home.replace('https:', 'http:'), home.replace('//', '//fake@'), home.replace('.com', '.com:8443'),
    home.replace('.com', '.com.invalid'), origin + '/editor/demo/', home + 'reviewer/sent/', home + 'register/', home + 'author/drafts/']) {
    assert.equal(sessionSiteOf(url), null, url);
    assert.ok(!credentialOriginOk(id, url), url);
  }
});

test('Editorial System 只认完整的状态，不把否定句和审稿邀请当成录用', () => {
  for (const [status, expected] of Object.entries({
    'Sent to editors (in reviewing process)': 'reviewing', 'SENT TO EDITORS': 'submitted',
    'Awaiting for decision': 'deciding', 'Requires revision': 'revision', Accepted: 'accepted', Rejected: 'rejected',
    'Not accepted': 'unknown', 'Accepted invitation': 'unknown', 'Revision required?': 'unknown',
  })) assert.equal(stageOf(status, undefined, id), expected, status);
});

test('Editorial System 按作者列表读稿号、标题、状态和日期，退修日不是投稿日', () => {
  const result = page(list(row('Sent to editors')));
  assert.equal(result.kind, 'list');
  assert.deepEqual(result.rows, [{ manuscriptId: 'XX-200-2026-01', title: 'Private title', status: 'Sent to editors',
    submittedAt: new Date(2026, 3, 23).getTime(), url: home + 'article/888/view/' }]);
  const revision = page(list(row('Requires revision', 'Sent to revise')), sent + '?onlyAwaiting=true').rows[0];
  assert.equal(revision.updatedAt, new Date(2026, 3, 23).getTime());
  assert.ok(!revision.submittedAt);
  assert.deepEqual(page(list('', 0)).rows, []);
  assert.equal(page(login, home).kind, 'login');
  assert.equal(page('<div class="g-recaptcha"></div>' + login, home).kind, 'verification');
  assert.equal(page(list(row('Accepted')), home + 'reviewer/sent/').kind, 'unknown');
});

test('Editorial System 缺字段、跨刊链接或结构变化不能算空列表，诊断只留标签', () => {
  const html = list(row('Accepted'));
  for (const value of ['XX-200-2026-01', 'Private title', 'Accepted', '2026-04-23', '/demo/article/888/view/']) {
    const bad = page(html.replace(value, value.startsWith('/') ? '/other/article/888/view/' : ''));
    assert.equal(bad.kind, 'fields');
    assert.ok(bad.missing.length);
    assert.match(bad.outline, /div/);
    assert.doesNotMatch(bad.outline, /Private|Accepted|Submitted|2026|888|class|href/);
  }
  assert.equal(page(list('')).kind, 'unknown');
  assert.equal(page('<main/>').kind, 'unknown');
});

function context(sites, responses) {
  let state = { sites, connected: true };
  const calls = [];
  return {
    calls, extract, signIn: assert.fail,
    getState: async () => state, setState: async (patch) => Object.assign(state, patch),
    updateState: async (fn) => { state = fn(state); },
    request: async (url) => {
      calls.push(url);
      assert.ok(Object.hasOwn(responses, url), url);
      return { status: 200, url, text: responses[url] };
    },
  };
}

const titles = {
  sent: 'Manuscripts submitted to editors', final: 'Manuscripts with final decisions',
  coauthored: 'Manuscripts you have co-authored', withdrawn: 'Withdrawn manuscripts',
};
const board = home + 'dashboard/';
const queue = (title, count, href) => '<div class="queue">' + (href ? '<a href="' + href + '">' + title + '</a>' : title) +
  ' <span class="iBlock">(' + count + ')</span></div>';
const dashboard = (counts, links = {}) => signed + '<div id="esMainContentId">' +
  queue('Unsubmitted manuscripts', counts.drafts || 0, links.drafts) +
  Object.entries(titles).map(([key, title]) => queue(title, counts[key] || 0, links[key])).join('') + '</div>';

test('Editorial System 已登录的作者空列表没有 (0)，陌生标题和未登录页不能算空', () => {
  for (const [key, title] of Object.entries(titles)) {
    const url = home + 'author/' + key + '/';
    const empty = '<div id="esMainContentId"><div class="pageTitle">' + title +
      '</div><div class="list-pad-h"><div> </div></div></div>';
    assert.equal(page(signed + empty, url).kind, 'list');
    assert.deepEqual(page(signed + empty, url).rows, []);
    assert.equal(page(empty, url).kind, 'unknown');
    assert.equal(page(signed + empty.replace(title, 'Messages'), url).kind, 'unknown');
  }
});

test('Editorial System 只认实测的四个作者列表路径', () => {
  for (const path of Object.keys(titles)) assert.equal(sessionSiteOf(home + 'author/' + path + '/'), id, path);
  for (const path of ['awaiting', 'revision', 'revisions', 'revised', 'decision', 'decisions', 'finished', 'accepted', 'rejected',
    'archive', 'archived', 'coauthor', 'unsubmitted', 'drafts', 'decided'])
    assert.equal(sessionSiteOf(home + 'author/' + path + '/'), null, path);
});

test('Editorial System 看板全零且没有链接时只查一次，草稿和零篇栏目有链接也不读', async () => {
  for (const html of [dashboard({}), dashboard({ drafts: 2 }, { drafts: sent, final: '/demo/author/final/' })]) {
    const ctx = context({ demo: {} }, { [board]: html });
    assert.deepEqual(await adapter.run(ctx), { items: [] });
    assert.deepEqual(ctx.calls, [board]);
  }
  assert.equal(page(signed, board).kind, 'unknown');
  assert.equal(page(dashboard({ sent: '?' }), board).kind, 'unknown');
});

test('Editorial System 按栏目优先用链接，无链接用本刊实测路径，分页不跨栏目，两刊同号不覆盖', async () => {
  const second = origin + '/other/';
  const next = sent + '?page=2';
  const responses = {
    [board]: dashboard({ sent: 2, final: 1, coauthored: 1, withdrawn: 1 }, { sent: sent + '?page=1' }) +
      '<a href="/demo/author/sent/?onlyAwaiting=true">Other</a>',
    [sent + '?page=1']: list(row('Sent to editors') + '<a href="?page=2">Next</a><a href="/demo/author/final/?page=2">Other</a>', 2),
    [next]: list(row('Reviewing process').replace('XX-', 'ZZ-') + '<a href="?page=1">Prev</a>', 2),
    [second + 'dashboard/']: dashboard({ sent: 1 }).replace('/demo/', '/other/'),
    [second + 'author/sent/']: list(row('Rejected')).replaceAll('/demo/', '/other/'),
  };
  for (const path of ['final', 'coauthored', 'withdrawn'])
    responses[home + 'author/' + path + '/'] = list(row('Accepted').replace('XX-', path + '-')).replace(titles.sent, titles[path]);
  const ctx = context({ demo: {}, other: {} }, responses);
  assert.ok(await adapter.enabled(ctx));
  const { items } = await adapter.run(ctx);
  assert.deepEqual(ctx.calls.sort(), Object.keys(responses).sort());
  assert.equal(items.length, 6);
  assert.ok(items.some((it) => it.key === 'editorialsystem:demo:XX-200-2026-01'));
  assert.ok(items.some((it) => it.key === 'editorialsystem:other:XX-200-2026-01'));
  assert.equal((await ctx.getState()).sites.other.journal, 'OTHER');
});

test('Editorial System 每栏按稿号核对看板计数，少读、多读和重复分页都报不完整', async () => {
  const first = row('Accepted');
  const second = row('Rejected').replace('XX-', 'ZZ-');
  for (const [count, body, extra] of [[2, list(first)], [1, list(first + second, 2)], [1, list('', 0)], [1, list(first, 2)],
    [2, list(first + '<a href="?page=2">Next</a>', 2), { [sent + '?page=2']: list(first, 2) }]]) {
    const ctx = context({ demo: {} }, { [board]: dashboard({ sent: count }), [sent]: body, ...extra });
    await assert.rejects(adapter.run(ctx), { code: 'parse-error', message: /列表不完整/ });
  }
});

test('Editorial System 作者链接限定同刊同栏目，官网首页不触发登录，带 request 的登录页仍能认出', async () => {
  const noise = ['/demo/author/drafts/', '/demo/author/new/', '/demo/author/sent/?delete=1', '/demo/reviewer/sent/',
    '/editor/demo/', '/other/author/sent/', 'https://foreign.invalid/demo/author/sent/', '/demo/author/final/'];
  const ctx = context({ demo: {} }, {
    [board]: dashboard({ sent: 1 }) + noise.map((href) => '<a href="' + href + '">Link</a>').join(''),
    [sent]: list(row('Accepted')),
  });
  assert.equal((await adapter.run(ctx)).items.length, 1);
  assert.deepEqual(ctx.calls, [board, sent]);
  ctx.request = async () => ({ status: 200, url: origin + '/', text: '<main>Home</main>' });
  await assert.rejects(adapter.run(ctx), { code: 'parse-error' });
  assert.equal(page(login, home + '?request=/demo/dashboard/').kind, 'login');
});

test('Editorial System 缺字段上报标签，不泄漏属性、标题或稿号', async () => {
  const ctx = context({ demo: {} }, { [board]: dashboard({ sent: 1 }), [sent]: list(row('')) });
  await assert.rejects(adapter.run(ctx), { code: 'parse-error', message: /status/ });
  const { at, ...failure } = (await ctx.getState()).failure;
  assert.equal(failure.reason, 'fields');
  assert.doesNotMatch(JSON.stringify(failure), /Private|XX-200|Submitted|href|888/);
});

test('Editorial System 续登只接受本刊，重读列表确认登录，拒绝密码后停止逐刊尝试', async () => {
  const ctx = context({ demo: {} }, { [board]: login });
  ctx.signIn = async opts => {
    assert.deepEqual([opts.credId, opts.site, opts.url, opts.maxAttempts], [id, 'demo', home, 1]);
    const signedIn = url => opts.ready({ page: { kind: 'signed-in', url } });
    assert.equal(signedIn(board.replace('demo', 'other')), false);
    assert.equal(signedIn(board), true);
    assert.throws(() => opts.ready({ page: { kind: 'rejected' }, attempts: 1 }), { code: 'auth-rejected' });
    assert.throws(() => opts.ready({ page: { kind: 'missing-form' } }), { code: 'parse-error' });
    ctx.request = async () => ({ status: 200, text: dashboard({}), url: board });
    return opts.check({ tabId: 1 });
  };
  assert.deepEqual(await adapter.run(ctx), { items: [] });
  const rejected = context({ demo: {}, other: {} }, { [board]: login });
  rejected.signIn = async opts => opts.ready({ page: { kind: 'rejected' }, attempts: 1 });
  await assert.rejects(adapter.run(rejected), { code: 'auth-rejected' });
  assert.deepEqual(rejected.calls, [board]);
});

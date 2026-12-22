import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import './fake.mjs';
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

test('Editorial System 两刊同号不覆盖，只读本刊已投、退修、修回、已结束、共同作者和分页', async () => {
  const links = ['sent/?onlyAwaiting=true', 'revised/', 'finished/', 'coauthored/'];
  const board = signed + [...links.map((link) => '/demo/author/' + link), '/demo/author/drafts/', '/demo/author/new/',
    '/demo/author/sent/?delete=1', '/demo/reviewer/sent/', '/editor/demo/', '/other/author/sent/', 'https://foreign.invalid/demo/author/sent/']
    .map((href) => '<a href="' + href + '">Link</a>').join('');
  const second = origin + '/other/';
  const responses = {
    [home + 'dashboard/']: board,
    [sent]: list(row('Sent to editors') + '<a href="?page=2">Next</a>', 2),
    [sent + '?page=2']: list(row('Reviewing process').replace('XX-', 'ZZ-'), 2),
    [second + 'dashboard/']: signed.replace('/demo/', '/other/'),
    [second + 'author/sent/']: list(row('Rejected')).replaceAll('/demo/', '/other/'),
  };
  for (const link of links) responses[home + 'author/' + link] = list('', 0);
  const ctx = context({ demo: {}, other: {} }, responses);
  assert.ok(await adapter.enabled(ctx));
  const { items } = await adapter.run(ctx);
  assert.deepEqual(ctx.calls.sort(), Object.keys(responses).sort());
  assert.deepEqual(items.map((it) => it.key), ['editorialsystem:demo:XX-200-2026-01', 'editorialsystem:demo:ZZ-200-2026-01', 'editorialsystem:other:XX-200-2026-01']);
  assert.deepEqual((await ctx.getState()).sites.other.journal, 'OTHER');
});

test('Editorial System 缺字段上报标签，不泄漏属性、标题或稿号', async () => {
  const ctx = context({ demo: {} }, { [home + 'dashboard/']: signed, [sent]: list(row('')) });
  await assert.rejects(adapter.run(ctx), { code: 'parse-error', message: /status/ });
  const failure = (await ctx.getState()).failure;
  assert.equal(failure.reason, 'fields');
  assert.doesNotMatch(JSON.stringify(failure), /Private|XX-200|Submitted|href|888/);
});

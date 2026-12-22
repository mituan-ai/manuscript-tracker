import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import './fake.mjs';
import inderscience from '../adapters/inderscience.js';
import { EXTRACTORS } from '../lib/extract.js';
import { platformOrigins, connectionOrigins, queryOrigins, sessionSiteOf } from '../lib/hosts.js';
import { credentialOriginOk } from '../lib/http.js';
import { stageOf } from '../lib/normalize.js';
import { cleanVault } from '../lib/backup.js';
import { NATIVE_HOSTS } from '../lib/scan.js';

const host = 'https://www.indersciencesubmissions.com';
const list = host + '/track/index.php?mode=c';
const login = '<form method="post"><input name="txtUsername"><input type="password" name="txtPassword"><input type="submit" name="cmdSubmit" value="Log in"></form>';
const signed = '<p class="login">Logged in as: sample <a href="/session/index.php?action=logout">Log out</a></p>';
const headers = '<tr><td>Submission ID</td><td>Submission Title</td><td>Submission Date</td><td>Action</td><td>Status</td></tr>';
const table = (rows, head = headers) => signed + '<p id="breadcrumbtrail">Home › Your Submissions</p><table><tr><td>' +
  '<table id="myTable1"><thead>' + head + '</thead><tbody>' + rows + '</tbody></table>' +
  '<b>STATUS GUIDE</b><ul><li>Incomplete</li></ul></td></tr></table><div hidden>' + login + '</div>';
const row = (id, status, action = '', date = '05-Feb-2026') => '<tr><td>' + id + '</td><td>Example title</td><td>' + date +
  '</td><td>' + action + '</td><td><span><b>' + status + ' </b></span></td></tr>';
const empty = table('<tr><td colspan="5">You have no submitted articles. <a>Submit a new article</a></td></tr>', '<tr><td colspan="5">&nbsp;</td></tr>');
const context = (html, url = list, status = 200) => {
  const state = { connected: true };
  const logs = [];
  return {
    state, logs, getState: async () => state, setState: async (patch) => Object.assign(state, patch),
    log: (msg) => logs.push(msg), signIn: assert.fail,
    request: async (u) => { assert.equal(u, list); return { text: html, url, status }; },
    extract: async (name, text, u) => EXTRACTORS[name](parseHTML('<html><body>' + text + '</body></html>').document, u),
  };
};

test('Inderscience 只读取作者已投稿列表，跳过草稿和审稿任务，日志只含计数', async () => {
  const ctx = context(table(row('DEMO-101', 'Final Review') + row('DEMO-102', 'Incomplete') +
    row('DEMO-103', 'Under review', 'Review Manuscript') + row('DEMO-104', '', 'Continue Submission')));
  assert.deepEqual((await inderscience.run(ctx)).items, [{
    key: 'inderscience:DEMO-101', platform: 'inderscience', venue: 'DEMO', manuscriptId: 'DEMO-101',
    title: 'Example title', status: 'Final Review', submittedAt: new Date(2026, 1, 5).getTime(), url: list,
  }]);
  assert.deepEqual(ctx.logs, ['Inderscience total=4 author=1 drafts=2 reviewer=1 missing=0 skipped=3']);
  assert.deepEqual(await inderscience.run(context(table(row('', 'Incomplete')))), { items: [] });
  await assert.rejects(inderscience.run(context(empty, list.replace('mode=c', 'mode=d'))), { code: 'parse-error' });
  await assert.rejects(inderscience.run(context(empty.replace('Your Submissions', 'Reviewer Tasks'))), { code: 'parse-error' });
});

test('Inderscience 明确空页才报零，缺字段和陌生结构只记页面骨架，登录页、拦截和读取失败分别处理', async () => {
  assert.deepEqual(await inderscience.run(context(empty)), { items: [] });
  for (const html of [table(''), '<main>Private</main>', table(row('DEMO-201', '')), table(row('', 'Accepted')), table(row('DEMO-201', 'Rejected').replace('Example title', ''))]) {
    const ctx = context(html);
    await assert.rejects(inderscience.run(ctx), { code: 'parse-error', message: /未认出|缺少字段/ });
    assert.match(ctx.state.failure.outline, /body/);
    assert.doesNotMatch(JSON.stringify([ctx.logs, ctx.state.failure]), /Private|sample|DEMO|Example|Accepted|Rejected|txtPassword/);
  }
  await assert.rejects(inderscience.run(context('')), /未能读取/);
  await assert.rejects(inderscience.run(context(empty, list, 404)), /HTTP 404/);
  for (const [html, http] of [['<iframe src="/_Incapsula_Resource?demo"></iframe>', 200], ['Incapsula incident ID', 403], ['Access Denied by Imperva', 503]])
    await assert.rejects(inderscience.run(context(html, list, http)), { code: 'need-human', message: /人机验证/ });
});

test('Inderscience 只有缺日期时补读本站详情，不访问其他动作和外站链接', async () => {
  const detail = host + '/track/index.php?action=view&intSubmissionId=305';
  const link = (href) => '<a href="' + href + '">View</a>';
  const ctx = context(table(row('DEMO-305', 'Accepted', link(detail + '&token=private'), '') + row('DEMO-306', 'Screening', link(detail.replace('305', '306')))));
  const requests = [];
  const read = ctx.request;
  ctx.request = async (url) => {
    requests.push(url);
    return url === list ? read(url) : { url, status: 200, text: '<table><tr><td>Submission Date:</td><td>24-Jan-2026</td></tr></table>' };
  };
  const { items } = await inderscience.run(ctx);
  assert.equal(items[0].submittedAt, new Date(2026, 0, 24).getTime());
  assert.equal(items[0].url, detail);
  assert.deepEqual(requests, [list, detail]);
  for (const href of [detail.replace('view', 'delete'), detail.replace('.com', '.com.invalid')])
    await assert.rejects(inderscience.run(context(table(row('DEMO-305', 'Accepted', link(href), '')))), /submittedAt/);
});

test('Inderscience 会话失效只尝试一次，错密、超时和无账号分别提示', async () => {
  for (const ctx of [context(login), context('', list, 401)]) {
    let windows = 0;
    ctx.signIn = async (opts) => {
      windows++;
      assert.equal(opts.url, host + '/index.php');
      assert.equal(opts.credId, 'inderscience');
      assert.equal(opts.maxAttempts, 1);
      assert.equal(await opts.ready({ page: { kind: 'login' } }), false);
      assert.equal(await opts.ready({ page: { kind: 'signed-in' } }), true);
      await assert.rejects(opts.ready({ attempts: 1, page: { kind: 'rejected' } }), { code: 'auth-rejected' });
      assert.match(opts.timeoutError().message, /超时/);
      return null;
    };
    await assert.rejects(inderscience.run(ctx), { code: 'need-human', message: /请登录一次 Inderscience/ });
    assert.equal(windows, 1);
  }
});

test('Inderscience 只请求本站可选权限，账号限本站登录入口', async (t) => {
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url)));
  assert.ok(!manifest.host_permissions.some((x) => x.includes('inderscience')));
  for (const origins of [platformOrigins, connectionOrigins, queryOrigins]) assert.deepEqual(origins('inderscience'), [host + '/*']);
  for (const url of [host + '/', host + '/session/index.php', list]) assert.equal(sessionSiteOf(url), 'inderscience');
  assert.ok(NATIVE_HOSTS.test(new URL(list).hostname));
  assert.ok(credentialOriginOk('inderscience', host + '/'));
  assert.ok(!credentialOriginOk('inderscience', list));
  for (const url of [host.replace('https:', 'http:') + '/', host + '.invalid/', host + ':8844/']) {
    assert.ok(!credentialOriginOk('inderscience', url));
    assert.equal(sessionSiteOf(url), null);
  }
  assert.ok(cleanVault({ creds: { inderscience: { username: 'sample', password: 'offline' } } }).creds.inderscience);
  t.mock.method(chrome.permissions, 'contains', async () => false);
  await assert.rejects(inderscience.run({ request: assert.fail, signIn: assert.fail }), { code: 'need-credential' });
});

test('Inderscience 状态说明中 Incomplete 为草稿，其余 22 项逐一归类', () => {
  const stages = {
    submitted: ['Screening'], withdrawn: ['Removed'], revision: ['Query with Author', 'Author Revising'],
    reviewing: ['Under review', 'Re-Review waiting', 'Re-Reviewing'], deciding: ['Final Review'], rejected: ['Rejected'],
    accepted: ['Accepted', 'Quality Assurance', 'QA completed for AFV', 'Admitted into Production', 'Assigned to Typesetter',
      'Typesetter to Author for First Proof', 'Author to Typesetter for Amends', 'Typesetter to Author for Final Proof',
      'Author to Typesetter - Proof Approved', 'Entering Publication Schedule', 'Authorised for publishing',
      'Complete for Publication', 'Article is available online'],
  };
  for (const [stage, statuses] of Object.entries(stages)) {
    for (const s of statuses) {
      assert.equal(stageOf(s, undefined, 'inderscience'), stage, s);
      assert.equal(stageOf(s), s === 'Removed' ? 'unknown' : stage, s);
    }
  }
  assert.equal(stageOf(' REMOVED ', undefined, 'inderscience'), 'withdrawn');
});

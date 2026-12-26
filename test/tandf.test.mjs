import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import { mockWorkerTab } from './fake.mjs';
import tandf, { readDashboard } from '../adapters/tandf.js';
import { connectionOrigins, orcidKeyOf, orcidReturnOf, platformOrigins, sessionSiteOf, tandfLogin, UNSUPPORTED_SITES } from '../lib/hosts.js';
import { signInTab } from '../lib/worker.js';
import { credentialOriginOk } from '../lib/http.js';
import { NATIVE_HOSTS } from '../lib/scan.js';
import { stageOf } from '../lib/normalize.js';
import { cleanVault } from '../lib/backup.js';

const dashboard = 'https://rp.tandfonline.com/dashboard/';
const login = 'https://accounts.taylorfrancis.com/identity/#/login?client_id=demo&redirect_uri=' +
  encodeURIComponent('http://new-api.taylorfrancis.com/user-auth/callback/demo');
const orcid = 'https://orcid.org/signin?redirect_uri=' + encodeURIComponent('https://api.taylorfrancis.com/v2/auth/user/auth/orcid/callback');
const account = { username: 'test@example.org', password: 'test-only' };

// 按用户提供的看板结构构造，稿号、标题、期刊都是虚构的。调整字段顺序，混入无关字段。
const card = (id, status) => `<li><div><app-submission><div><div class="submission card">
  <div><label>SUBMISSION</label> <span>${id}</span></div>
  <div><label>TITLE</label><div> Example <b>paper</b> </div></div>
  <div><label>CHARGES</label><span>None</span></div>
  <div><label>STATUS</label><span>${status}</span></div>
  <div><label>JOURNAL</label><span>Demo Journal</span></div>
</div></div></app-submission></div></li>`;
const read = (html) => readDashboard(0, parseHTML(`<app-submission-list>${html}</app-submission-list>`).document);

test('T&F 每秒只检查一次，截止前渲染的稿件卡片仍能读取', async () => {
  const { document } = parseHTML('<app-submission-list></app-submission-list>');
  let now = 0;
  const page = await runInNewContext('(' + readDashboard + ')()', {
    document, Date: { now: () => now },
    setTimeout(fn, ms) {
      now += Math.max(1000, ms);
      if (now >= 19900) document.querySelector('app-submission-list').innerHTML = card('DEMO-27', 'In Review');
      fn();
    },
  });
  assert.equal(page.rows[0].manuscriptId, 'DEMO-27');
  assert.equal(now, 20000);
});

test('T&F 按卡片标签读取所有稿件，阶段沿用通用判定', async () => {
  const statuses = ['With Journal Administrator', 'Rejected', 'Unclassified'];
  const page = await read('<ul>' + statuses.map((status, i) => card('DEMO-' + i, status)).join('') + '</ul>');
  assert.equal(page.kind, 'ready');
  assert.deepEqual(page.rows, statuses.map((status, i) => ({
    manuscriptId: 'DEMO-' + i, title: 'Example paper', venue: 'Demo Journal', status,
  })));
  assert.deepEqual(page.rows.map((r) => stageOf(r.status)), ['submitted', 'rejected', 'unknown']);
});

// #24、#25 的摘要和展开详情是兄弟节点。用虚构的稿件字段保留两种页面结构。
const portalCard = (id, status, charges, details = '') => `<ul class="submission-list">
  <li><div class="submission-list-item"><app-submission><div id="submission-0">
    <div class="submission card collapsed">
      <div class="submission-detail-container"><div class="submission-detail">
        <div class="detail submission-id"><label>SUBMISSION</label><span>${id}</span></div>
        <div class="detail title"><label>TITLE</label><div class="info ellipsis-info">Demo paper</div></div>
        <div class="detail journal"><label>JOURNAL</label><div class="info ellipsis-info">Demo Journal</div></div>
        <div class="detail status"><label>STATUS</label><span class="info">${status}</span></div>
        <div class="detail payment"><label class="payment-status">CHARGES</label><span>${charges}</span></div>
      </div></div>
    </div>
    ${details}
  </div></app-submission></div></li>
</ul>`;

test('T&F 展开卡片时读取摘要，阶段列表里的历史状态和后续阶段不干扰结果', async () => {
  const details = `<div class="submission card expandView"><app-submission-details>
    <ul class="submission-cycle">
      <li class="submission-stage"><app-stage-details><ul class="step-progress">
        <li class="step-progress-item completed-status"><div class="status">Manuscript Submitted</div></li>
        <li class="step-progress-item current-status"><div class="status">With Journal Administrator</div></li>
      </ul></app-stage-details></li>
      <li class="submission-stage"><app-stage-details><ul class="step-progress heading">
        <li class="step-progress-item title"><div class="stage-title">PEER REVIEW</div></li>
      </ul></app-stage-details></li>
    </ul>
  </app-submission-details></div>`;
  const page = await read(portalCard('100000001', 'With Journal Administrator', '', details));
  assert.deepEqual(page.rows, [{
    manuscriptId: '100000001', title: 'Demo paper', venue: 'Demo Journal', status: 'With Journal Administrator',
  }]);
});

test('T&F 带 ?submissionId 的看板可识别，报价已接受不影响稿件的审稿状态', async () => {
  const url = dashboard + '?submissionId=100000002';
  const { document } = parseHTML(`<app-submission-list>${portalCard('100000002', 'Out for Review', 'Quote Accepted')}</app-submission-list>`);
  document.location = new URL(url);
  assert.equal(sessionSiteOf(url), 'tandf');
  const { items } = await tandf.run({
    getCred: async () => account,
    signIn: async (opts) => {
      assert.equal(opts.ready({}, { url }), true);
      return readDashboard(0, document);
    },
  });
  assert.deepEqual(items, [{
    key: 'tandf:100000002', platform: 'tandf', url: dashboard,
    manuscriptId: '100000002', title: 'Demo paper', venue: 'Demo Journal', status: 'Out for Review',
  }]);
  assert.equal(stageOf(items[0].status), 'reviewing');
});

test('T&F 空列表标题和提示之间没有空格时仍能读出零篇', async () => {
  const note = '<h2>Submit a Manuscript</h2><p>You currently have no submissions.<br>Start a new submission.</p>';
  const html = `<section class="submission-list-wrap"><div>
    <div class="empty-submissions-list"><div class="note">${note}</div></div>
  </div></section>`;
  assert.deepEqual(await read(html), { kind: 'empty', rows: [] });
  assert.deepEqual(await read(note), { kind: 'empty', rows: [] });
  assert.deepEqual(await read('<div class="empty-submissions-list"></div>'), { kind: 'empty', rows: [] });
});

test('T&F 只有明确的空列表才返回零篇，未渲染、加载失败、部分卡片缺字段分别报告', async () => {
  assert.deepEqual(await read('<p>You currently have no submissions.</p>'), { kind: 'empty', rows: [] });
  assert.deepEqual(await read('<ul></ul>'), { kind: 'timeout' });
  assert.deepEqual(await read('<div class="submission-loading-failed"></div>'), { kind: 'failed' });
  assert.deepEqual(await read(card('DEMO-1', 'Rejected') + card('DEMO-2', '')), { kind: 'fields', missing: ['STATUS'] });
  assert.equal((await readDashboard(0, parseHTML(card('DEMO-3', 'Rejected')).document)).kind, 'timeout');
});

test('T&F 连接只申请两个可选网站，缺权限不打开标签页', async (t) => {
  assert.equal(sessionSiteOf(dashboard), 'tandf');
  assert.equal(sessionSiteOf('http://rp.tandfonline.com/'), null);
  assert.ok(NATIVE_HOSTS.test('rp.tandfonline.com'));
  assert.ok(!UNSUPPORTED_SITES.some((s) => s.host.test('rp.tandfonline.com')));
  const origins = ['https://rp.tandfonline.com/*', 'https://accounts.taylorfrancis.com/*'];
  assert.deepEqual(platformOrigins('tandf'), origins);
  assert.deepEqual(connectionOrigins('tandf'), origins);
  assert.deepEqual(connectionOrigins('mdpi'), ['https://susy.mdpi.com/*']);
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url)));
  assert.ok(origins.every((o) => !manifest.host_permissions.includes(o)));
  assert.ok(manifest.optional_host_permissions.includes('https://*/*'));
  t.mock.method(chrome.permissions, 'contains', async (request) => {
    assert.deepEqual(request.origins, origins);
    return false;
  });
  await assert.rejects(tandf.run({}), { code: 'need-credential' });
});

test('T&F 账号可恢复，仅在投稿门户的统一登录页填表，ORCID 另核对回跳地址', () => {
  assert.equal(cleanVault({ creds: { tandf: account } }).creds.tandf.username, account.username);
  assert.equal(sessionSiteOf(login), 'tandf');
  assert.ok(tandfLogin(login));
  assert.ok(credentialOriginOk('tandf', login));
  for (const url of [dashboard, orcid, login.replace('https:', 'http:'), login.replace('new-api.', 'other.'), login.replace('/login?', '/register?')]) {
    assert.ok(!credentialOriginOk('tandf', url));
    assert.equal(orcidKeyOf('tandf', url), null);
  }
  assert.ok(!credentialOriginOk('orcid', login));
  assert.equal(orcidKeyOf('tandf', login), 'tandf');
  assert.equal(orcidReturnOf(orcid), 'tandf');
  assert.equal(orcidReturnOf(orcid.replace('api.', 'other.')), null);
});

test('T&F 看板跳转时等待，连续看到登录页只记一次日志', async (t) => {
  t.mock.method(globalThis, 'setTimeout', (fn) => fn());
  const tabs = [dashboard, login, login, login, dashboard];
  mockWorkerTab(t, 7, { get: async () => ({ status: 'complete', url: tabs.shift() }) });
  let reads = 0;
  chrome.scripting = { executeScript: async () => reads++ ? [{ result: { kind: 'empty', rows: [] } }] : [] };
  t.after(() => { delete chrome.scripting; });
  const logs = [];
  const ctx = { log: (s) => logs.push(s), getCred: async () => account, signIn: (opts) => signInTab(ctx, opts) };
  assert.deepEqual(await tandf.run(ctx), { items: [] });
  assert.equal(reads, 2);
  assert.equal(logs.filter((s) => s.includes('登录页')).length, 1);
});

test('T&F 区分未登录、登录页、等卡片超时和字段缺失，优先本站账号，其次用过的 ORCID', async () => {
  const ctx = {
    log() {}, getCred: async () => account, getState: async () => ({ usedBy: { tandf: 1 } }),
    signIn: async (opts) => {
      assert.equal(opts.credId, 'tandf');
      assert.match(opts.loginMessage, /登录页/);
      assert.equal(opts.ready({}, { url: login }), false);
      assert.equal(opts.atLogin({ url: login }), true);
      assert.equal(opts.ready({}, { url: dashboard }), true);
      return null;
    },
  };
  await assert.rejects(tandf.run(ctx), { code: 'need-human', message: /未登录/ });
  ctx.getCred = async (id) => id === 'orcid' ? account : null;
  ctx.signIn = async (opts) => {
    assert.equal(opts.credId, 'orcid');
    assert.equal(opts.orcid, 'tandf');
    return opts.check({ tabId: 7 });
  };
  try {
    for (const [result, message] of [[{ kind: 'timeout' }, /等待稿件卡片超时/], [{ kind: 'fields', missing: ['STATUS'] }, /缺少字段.*STATUS/]]) {
      chrome.scripting = { executeScript: async () => [{ result }] };
      await assert.rejects(tandf.run(ctx), { code: 'parse-error', message });
    }
  } finally {
    delete chrome.scripting;
  }
});

const loginScript = readFileSync(new URL('../content/login.js', import.meta.url), 'utf8');
const form = '<form><input id="inputEmail"><input type="password" id="inputPassword"><button id="loginBtn"></button><button id="orcidBtn"></button></form>';
async function simulate(url, html, info) {
  const { document, Event } = parseHTML('<html><body>' + html + '</body></html>');
  const window = {};
  window.top = window;
  const messages = [], clicks = [];
  for (const el of document.querySelectorAll('*')) el.getClientRects = () => [{}];
  document.addEventListener('click', (e) => clicks.push(e.target.id));
  const runtime = {
    id: 'demo', onMessage: { addListener() {} },
    sendMessage: async (msg) => {
      messages.push(msg);
      return msg.type === 'tracker:hello' ? info : { ok: true };
    },
  };
  runInNewContext(loginScript, {
    chrome: { runtime }, window, document, location: new URL(url), URL, Event,
    sessionStorage: { getItem: (k) => k === 'tracker-orcid-filled' ? '1' : null, setItem() {} },
    addEventListener() {}, setTimeout: (fn, ms) => { if (ms === 400) fn(); },
  });
  await new Promise(setImmediate);
  return { document, messages, clicks };
}

test('T&F 手动登录提交账号，工作标签页自动填邮箱密码并提交', async () => {
  const manual = await simulate(login, form, { role: 'normal', capture: true });
  manual.document.querySelector('#inputEmail').value = account.username;
  manual.document.querySelector('#inputPassword').value = account.password;
  manual.document.querySelector('#loginBtn').click();
  const captured = manual.messages.find((m) => m.type === 'tracker:capture');
  assert.equal(captured.platform, 'tandf');
  assert.equal(captured.username, account.username);
  assert.equal(captured.password, account.password);
  const auto = await simulate(login, form, { role: 'worker', platform: 'tandf', ...account });
  assert.deepEqual(auto.clicks, ['loginBtn']);
  assert.equal(auto.document.querySelector('#inputEmail').value, account.username);
  assert.equal(auto.document.querySelector('#inputPassword').value, account.password);
});

test('T&F 可自动点 ORCID 登录、在 ORCID 填表，但即使刚填过也不点授权', async () => {
  const worker = { role: 'worker', platform: 'tandf', via: 'orcid' };
  assert.deepEqual((await simulate(login, form, worker)).clicks, ['orcidBtn']);
  const signin = await simulate(orcid, '<input id="username-input"><input type="password" id="password"><button id="signin-button"></button>', { ...worker, ...account });
  assert.deepEqual(signin.clicks, ['signin-button']);
  assert.equal(signin.document.querySelector('#password').value, account.password);
  const consent = await simulate(orcid.replace('/signin', '/oauth/authorize'), '<button id="authorize-button"></button>', worker);
  assert.deepEqual(consent.clicks, []);
  assert.ok(consent.messages.some((m) => m.page?.kind === 'consent'));
});

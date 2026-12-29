import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import './helpers/fake.mjs';
import { EXTRACTORS } from '../lib/extract.js';
import { isJournalX, siteOf } from '../lib/scan.js';
import { parseDate, resolveItems } from '../lib/normalize.js';
import { CRED_ID } from '../lib/vault.js';
import web from '../adapters/web.js';

const site = 'journals.example/Journalx_Ab';
const base = 'https://' + site;
const home = base + '/author/Author.action';
const login = base + '/authorLogOn.action';
const folder = (name) => base + '/author/Author!' + name + '.action';
const lowerInstall = (s) => s.replaceAll('Journalx_Ab', 'journalx_demo');
const cred = { id: 'journalx:' + site, username: 'reader', password: 'offline', savedAt: 10 };
const menu = (...names) => '<span class="txt_km">示例刊</span><a href="/Journalx_Ab/Logout.action">退出</a>' +
  '<strong>需要您进行操作的稿件</strong><strong>您可以进行操作的稿件</strong><strong>只需要您查看的稿件</strong>' +
  names.map((name) => '<a class="astyle" href="' + new URL(folder(name)).pathname + '">分组</a> (<font>1</font>)').join('');
const list = (rows, labels = ['文题', '编号', '当前状态', '投稿日期']) =>
  '<table class="guide_bottom"><tr><td>工作桌面 ( <font>' + rows.length + '篇</font> )</td></tr></table>' +
  (rows.length ? '<table><tr bgcolor="#B3B8EA"><td>' + labels.join('</td><td>') + '</td></tr>' +
    rows.map((r) => '<tr><td>' + r.join('</td><td>') + '</td></tr>').join('') + '</table>' : '');
const doc = (html) => parseHTML('<html><body>' + html + '</body></html>').document;
const extract = (name, html, url) => EXTRACTORS[name](doc(html), url);

async function run(reply, credential) {
  let state = { pages: { [site]: { site, url: home, journal: '示例刊' } } };
  const calls = [], logins = [], ids = [];
  const result = await web.run({
    extract, log() {}, getState: async () => state, updateState: async (fn) => { state = fn(state); },
    request: async (url) => {
      calls.push(url);
      const body = reply(url, logins.length);
      return { ok: true, status: 200, url, ...(typeof body === 'string' ? { text: body } : body) };
    },
    getCred: async (id) => { ids.push(id); return credential; },
    signIn: async (opts) => { logins.push(opts); return opts.check(); },
  });
  return { ...result, page: state.pages[site], calls, logins, ids };
}

test('经典版仅凭 HTTPS 作者桌面的三栏连接，同一域名按刊区分账号', () => {
  const found = extract('webPage', menu(), home + '?session_id=sample');
  assert.equal(found.journalX, home);
  assert.equal(found.journal, '示例刊');
  assert.equal(siteOf(home), site);
  assert.notEqual(siteOf(home.replace('_Ab', '_Other')), site);
  assert.ok(CRED_ID.test(cred.id));
  for (const id of [cred.id + '/extra', 'journalx:journals.example', 'journalx:evil@' + site]) assert.ok(!CRED_ID.test(id));
  assert.ok(!extract('webPage', '作者中心', home).journalX);
  for (const url of [home.replace('https:', 'http:'), home.replace('/author/', '/editor/'), login])
    assert.ok(!extract('webPage', menu(), url).journalX);
});

test('经典版小写 journalx_ 保留安装目录，作者桌面、文件夹和账号都按刊识别', () => {
  const url = lowerInstall(home);
  assert.equal(siteOf(url), lowerInstall(site));
  assert.ok(isJournalX(url));
  assert.ok(CRED_ID.test(lowerInstall(cred.id)));
  const found = extract('webPage', lowerInstall(menu('revise')), url);
  assert.equal(found.journalX, url);
  assert.deepEqual(found.folders, [lowerInstall(folder('revise'))]);
  for (const prefix of ['JOURNALX_', 'other_']) {
    assert.ok(!isJournalX(url.replace('journalx_', prefix)));
    assert.ok(!CRED_ID.test(lowerInstall(cred.id).replace('journalx_', prefix)));
  }
});

test('经典版跳过草稿和零计数，只查本刊非空文件夹，依据表头、文件夹和状态说明归类', async () => {
  const groups = ['revise', 'reviseUnFinish', 'reviseFinish', 'proof', 'proofFinish', 'proofUnFinish', 'accepted', 'reject', 'disallow', 'webmanureject'];
  const names = ['submited', 'disposing', ...groups];
  const extra = '<a class="astyle" href="' + folder('accepted').replace('_Ab', '_Other') + '">别刊</a>(<font>1</font>)';
  const { items, page, calls } = await run((url) => {
    if (url === home) return menu('incompletion', ...names) + extra;
    if (url === folder('submited')) return list([['短题']], ['标题']);
    if (url === folder('disposing')) return list(['收稿', '初审', '外审', '复审', '分派中', ''].map((s, i) => ['标题' + i, 'A-' + i, s, '2026-11-30']));
    const name = groups.find((n) => folder(n) === url);
    return list([['A-' + name, name]], ['稿号', '文题']);
  });
  assert.deepEqual(calls, [home, ...names.map(folder)]);
  assert.equal(page.count, 17);
  const stages = Object.fromEntries(resolveItems(Object.fromEntries(items.map((it) => [it.key, it]))).map((it) => [it.title, it.stage]));
  assert.deepEqual(stages, { 短题: 'submitted', 标题0: 'submitted', 标题1: 'editor', 标题2: 'reviewing', 标题3: 'reviewing', 标题4: 'unknown', 标题5: 'submitted',
    revise: 'revision', reviseUnFinish: 'revision', reviseFinish: 'revision', proof: 'accepted', proofFinish: 'accepted',
    proofUnFinish: 'accepted', accepted: 'accepted', reject: 'rejected', disallow: 'rejected', webmanureject: 'rejected' });
  assert.equal(items.find((it) => it.manuscriptId === 'A-0').submittedAt, parseDate('2026-11-30'));
});

test('经典版三栏全空、仅草稿、列表明确 0 篇才返回空结果', async () => {
  for (const html of [menu(), menu('incompletion'), menu('submited').replace('>1<', '>0<'), menu('disposing')]) {
    const { page, calls } = await run((url) => url === home ? html : list([]));
    assert.equal(page.status, 'ok');
    assert.equal(page.count, 0);
    assert.deepEqual(calls, html.includes('disposing') ? [home, folder('disposing')] : [home]);
  }
  for (const html of ['未知页面', list([['未知']], ['姓名']), list([]).replace('0篇', '1篇')]) {
    const { page, checked } = await run((url) => url === home ? menu('disposing') : html);
    assert.equal(page.status, 'error');
    assert.equal(checked, false);
  }
});

test('经典版文件夹中途过期丢弃半批，按刊开窗一次，从首页重查', async () => {
  const { page, calls, logins, ids, items } = await run((url, retry) => {
    if (url === home) return retry ? menu('accepted') : menu('disposing', 'accepted');
    if (url === folder('disposing')) return list([['半批', 'A-0', '外审']]);
    return retry ? list([['重读', 'A-1']]) : { url: base + '/Login.action;jsessionid=demo', text: '' };
  }, cred);
  assert.deepEqual(ids, [cred.id]);
  assert.equal(logins.length, 1);
  assert.equal(logins[0].url, login);
  assert.equal(logins[0].credId, cred.id);
  assert.equal(logins[0].maxAttempts, 1);
  const worker = { page: { kind: 'author' } };
  assert.ok(!logins[0].ready({}, { url: home }));
  assert.ok(!logins[0].ready(worker, { url: home.replace('_Ab', '_Other') }));
  assert.ok(logins[0].ready(worker, { url: home }));
  assert.deepEqual(calls, [home, folder('disposing'), folder('accepted'), home, folder('accepted')]);
  assert.equal(page.status, 'ok');
  assert.deepEqual(items.map((it) => it.title), ['重读']);
});

test('经典版无账号、密码被拒、重试仍过期、原地址出现登录表单都不报零篇', async () => {
  for (const saved of [undefined, { ...cred, rejected: true }, cred]) {
    for (const expired of [{ url: login, text: '' }, { url: base + '/Login.action', text: '' }, '<form id="login_form"><input type="password"></form>']) {
      const { checked, page, logins, calls } = await run(() => expired, saved);
      assert.equal(page.status, 'expired');
      assert.equal(page.count, undefined);
      assert.equal(checked, false);
      assert.equal(logins.length, saved === cred ? 1 : 0);
      assert.equal(calls.length, logins.length + 1);
    }
  }
});

test('经典版未授予本刊权限时不访问桌面、读取账号或开窗', async (t) => {
  const permission = t.mock.method(chrome.permissions, 'contains', async () => false);
  const { page, calls, logins, ids } = await run(() => '', cred);
  assert.equal(page.status, 'no-permission');
  assert.deepEqual(permission.mock.calls[0].arguments, [{ origins: ['https://journals.example/*'] }]);
  assert.deepEqual([...calls, ...ids, ...logins], []);
});

const form = '<input id="username"><input type="password" id="2"><input id="user_name"><input type="password" id="password">' +
  '<form id="login_form" method="post" action="j_acegi_security_check"><input name="j_username"><input name="j_password"></form>' +
  '<input id="role_id" value="author"><input type="button" onclick="login()">';
const script = readFileSync(new URL('../content/login.js', import.meta.url), 'utf8');
async function simulate(html, role, url = login, loading = false) {
  const document = doc(html), window = new EventTarget(), messages = [], clicks = [];
  window.top = window;
  document.readyState = loading ? 'interactive' : 'complete';
  for (const el of document.querySelectorAll('input')) el.getClientRects = () => [{}];
  const $ = (sel) => document.querySelector(sel);
  document.addEventListener('click', (e) => clicks.push([e.target.getAttribute('onclick'), $('#user_name').value, $('#password').value]));
  const runtime = { id: 'example', onMessage: { addListener() {} }, sendMessage: async (msg) => {
    messages.push(msg);
    return msg.type === 'tracker:hello' ? { role, capture: true, ...cred } : { ok: true };
  } };
  runInNewContext(script, { window, document, URL, Event: document.defaultView.Event, location: new URL(url), chrome: { runtime },
    setTimeout: (fn, ms) => {
      if (ms !== 400) return;
      if (loading && document.readyState === 'complete') $('#user_name').value = $('#password').value = '';
      fn();
    } });
  await new Promise(setImmediate);
  if (loading) {
    assert.deepEqual([$('#user_name').value, $('#password').value, clicks.length], ['', '', 0]);
    document.readyState = 'complete';
    window.dispatchEvent(new Event('load'));
    await new Promise(setImmediate);
  }
  return { $, messages, clicks };
}

test('经典版小写 journalx_ 的作者登录页能识别并点原按钮，登录路径仍区分大小写', async () => {
  const url = lowerInstall(login);
  const { messages, clicks } = await simulate(form, 'worker', url);
  assert.equal(messages[0]?.platform, 'journalx');
  assert.deepEqual(clicks, [['login()', cred.username, cred.password]]);
  assert.deepEqual((await simulate(form, 'worker', url.replace('authorLogOn', 'authorlogon'))).clicks, []);
});

test('经典版等 load 后才填表，点击前两框被清空时重填并只提交一次', async () => {
  const { clicks } = await simulate(form, 'worker', login, true);
  assert.deepEqual(clicks, [['login()', cred.username, cred.password]]);
});

test('经典版仅填真实输入框并点原按钮，手动登录能记账号，跨刊表单不填', async () => {
  const auto = await simulate(form, 'worker');
  assert.deepEqual(auto.clicks, [['login()', cred.username, cred.password]]);
  for (const sel of ['#username', '[id="2"]', '[name=j_username]', '[name=j_password]']) assert.equal(auto.$(sel).value, '');
  const { $, messages } = await simulate(form, 'normal');
  $('#user_name').value = cred.username;
  $('#password').value = cred.password;
  $('[onclick]').click();
  assert.equal(messages.at(-1).type, 'tracker:capture');
  assert.equal(messages.at(-1).username, cred.username);
  assert.equal(messages.at(-1).password, cred.password);
  for (const action of ['https://other.example/post', '/Journalx_Other/j_acegi_security_check'])
    assert.deepEqual((await simulate(form.replace('j_acegi_security_check', action), 'worker')).clicks, []);
  assert.deepEqual((await simulate(form.replace('value="author"', 'value="reviewer"'), 'worker')).clicks, []);
  assert.equal((await simulate(menu(), 'normal', home)).messages[0].authorPage, true);
  assert.equal((await simulate('作者中心', 'normal', home)).messages[0].authorPage, false);
  assert.equal((await simulate(form, 'normal', base + '/Login.action?login_error=user_psw_error')).messages[0].loginError, true);
});

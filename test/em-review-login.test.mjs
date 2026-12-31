import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { DOMParser, parseHTML } from 'linkedom';
import { events, stored, scripts, popup, alarms, mockLoginStorage } from './helpers/background.mjs';
import { getCredential } from '../lib/vault.js';
import { setLang } from '../lib/i18n.js';

const root = 'https://www.editorialmanager.com/Demo/';
const site = 'editorialmanager.com/demo';
const source = readFileSync(new URL('../content/login.js', import.meta.url), 'utf8');
const form = `<form><input id="hdnUseIdentityLogin" value="False"><input id="username" value="sample">
  <input type="password" id="passwordTextbox" value="offline"><input type="button" name="authorLogin">
  <input type="button" name="reviewerLogin" value="Reviewer Login"></form>`;
const menu = '<h1>Reviewer Main Menu</h1><a href="reviewer_current.asp">Pending Assignments</a>';

async function frame(path, body, top = root + 'Default.aspx') {
  const { document } = parseHTML('<html><body>' + body + '</body></html>');
  const location = new URL(path, root);
  const sender = { tab: { id: 7, url: top }, frameId: 2, url: location.href };
  const messages = [];
  const sendMessage = msg => {
    const reply = new Promise(resolve => events.message(msg, sender, resolve));
    messages.push(reply);
    return reply;
  };
  for (const input of document.querySelectorAll('input')) {
    input.form = input.closest('form');
    if (input.form) input.form.action = location.href;
    if (input.hasAttribute('formaction')) input.formAction = new URL(input.getAttribute('formaction'), location).href;
    input.getClientRects = () => [{}];
  }
  runInNewContext(source, { window: {}, document, location, URL, top: { location: new URL(top) },
    chrome: { runtime: { id: 'test', onMessage: { addListener() {} }, sendMessage } }, setTimeout() {}, addEventListener() {} });
  await Promise.all(messages);
  await new Promise(setImmediate);
  return async () => {
    document.querySelector('[name=reviewerLogin]').click();
    await Promise.all(messages);
  };
}

test('经典 EM 登录页连接后点击 Reviewer Login，仅同刊审稿菜单确认账号并触发查询', async t => {
  const pending = mockLoginStorage(t);
  stored.settings = { reviews: true, captureLogins: true };
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 401 }));
  assert.ok((await popup('webAdd', { url: root, journal: 'Demo', review: true, reviewLogin: true })).ok);
  assert.ok(scripts.get('em-login').allFrames);
  await (await frame('login.asp', form))();
  assert.equal(pending['capture:7']?.credential, 'em:demo');
  assert.equal(fetch.mock.callCount(), 0);
  for (const page of ['<h1>Editor Main Menu</h1>', '<p>Reviewer Main Menu</p>', menu + '<input name="captcha">']) {
    await frame('ReviewerMainMenu.aspx', page);
    assert.equal(await getCredential('em:demo'), null);
  }
  await frame('ReviewerMainMenu.aspx', menu, root.replace('Demo', 'Other'));
  assert.equal(await getCredential('em:demo'), null);
  await frame('ReviewerMainMenu.aspx', menu);
  assert.equal(pending['capture:7'], undefined);
  assert.equal((await getCredential('em:demo')).username, 'sample');
  assert.ok(alarms.has('soon:web'));
  assert.ok(!stored.items || !Object.keys(stored.items).length);
});

test('经典 EM 手动登录按实际审稿按钮核对表单和同刊目的地', async t => {
  const pending = mockLoginStorage(t);
  stored.settings = { reviews: true, captureLogins: true };
  stored['state:web'].pages = { [site]: { site, url: root, journal: 'Demo', emIdentity: false } };
  for (const html of [
    form.replace('name="reviewerLogin"', 'name="reviewerLogin" formaction="/Other/login.asp"'),
    form.replace('name="reviewerLogin"', 'name="reviewerLogin" formaction="https://example.invalid/"'),
    form.replace('<input type="button" name="reviewerLogin"', '</form><form><input type="button" name="reviewerLogin"'),
    form + '<input name="captcha">',
  ]) {
    await (await frame('login.asp', html))();
    assert.equal(pending['capture:7'], undefined);
  }
  await (await frame('login.asp', form.replace('<input type="button" name="authorLogin">', '')))();
  assert.equal(pending['capture:7']?.credential, 'em:demo');
  await frame('ReviewerMainMenu.aspx', menu);
  assert.equal((await getCredential('em:demo')).username, 'sample');
});

test('EM 切回 Author 后收到作者菜单会安排重查', async t => {
  mockLoginStorage(t);
  stored['state:web'].pages = { [site]: { site, url: root, status: 'author-role' } };
  await frame('AuthorMainMenu.aspx', '<h1>Author Main Menu</h1>');
  assert.ok(alarms.has('soon:web'));
});

test('经典 EM 未开启审稿追踪时不因审稿人菜单确认登录', async t => {
  const pending = mockLoginStorage(t);
  stored.settings = { reviews: false, captureLogins: true };
  stored['state:web'].pages = { [site]: { site, url: root, journal: 'Demo', emIdentity: false } };
  await (await frame('login.asp', form))();
  assert.equal(pending['capture:7'], undefined);
  pending['capture:7'] = { platform: 'em', emSite: site, credential: 'em:demo', username: 'sample', password: 'offline', at: Date.now() };
  await frame('ReviewerMainMenu.aspx', menu);
  assert.equal(await getCredential('em:demo'), null);
  assert.ok(!alarms.has('soon:web'));
});

test('小窗在同刊登录框提供审稿连接，授权后给当前框架补注入登录脚本', async () => {
  setLang('zh');
  globalThis.DOMParser = DOMParser;
  globalThis.document = parseHTML(readFileSync(new URL('../ui/popup.html', import.meta.url), 'utf8')).document;
  globalThis.IntersectionObserver = class { disconnect() {} };
  globalThis.matchMedia = () => ({ matches: true });
  const tab = { id: 7, url: root + 'Default.aspx' };
  const requests = [], injections = [], additions = [];
  chrome.tabs.query = async () => [tab];
  chrome.permissions.request = async ({ origins }) => { requests.push(origins); return true; };
  chrome.runtime.sendMessage = async msg => {
    if (msg.type === 'ui:webAdd') { additions.push(msg); return { ok: true }; }
    return { items: {}, adapters: [], platforms: {}, running: [], web: [], creds: { creds: {} }, sessions: {}, settings: { reviews: true } };
  };
  chrome.scripting.executeScript = async ({ func, files, target }) => {
    if (files) return injections.push({ files, target });
    return [tab.url, root + 'login.asp?source=private'].map(href => ({
      result: runInNewContext('(' + func + ')()', { location: new URL(href),
        document: parseHTML('<html><body>' + (href === tab.url ? '' : form) + '</body></html>').document }),
    }));
  };
  await import('../ui/popup.js');
  await new Promise(setImmediate);
  assert.match(document.querySelector('#here').textContent, /DEMO 审稿任务/);
  document.querySelector('#hereSession').click();
  await new Promise(setImmediate);
  assert.deepEqual(requests, [['https://www.editorialmanager.com/*']]);
  assert.deepEqual(additions.map(m => [m.url, m.review, m.reviewLogin]), [[root, true, true]]);
  assert.deepEqual(injections, [{ files: ['content/login.js'], target: { tabId: 7, allFrames: true } }]);
});

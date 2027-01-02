import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import { B, setLang } from '../lib/i18n.js';
import { loadState, state } from '../ui/panel.js';
import { initAccounts, renderAccounts } from '../ui/accounts.js';

const { document, HTMLElement } = parseHTML(readFileSync(new URL('../ui/options.html', import.meta.url), 'utf8'));
globalThis.document = document;
const $ = selector => document.querySelector(selector);
// linkedom 不提供表单控件集合和焦点状态。用面板原有表单，模拟未聚焦的页面。
Object.defineProperty(HTMLElement.prototype, 'elements', {
  get() { return Object.fromEntries([...this.querySelectorAll('[name]')].map(el => [el.name, el])); },
});
const matches = HTMLElement.prototype.matches;
HTMLElement.prototype.matches = function (selector) {
  return selector === ':focus-within' ? false : matches.call(this, selector);
};
HTMLElement.prototype.moveBefore = HTMLElement.prototype.insertBefore;
globalThis.location = new URL('chrome-extension://test/ui/options.html');
globalThis.IntersectionObserver = class { disconnect() {} };
globalThis.chrome = { runtime: { getManifest: () => ({}), sendMessage: async () => ({
  items: {}, adapters: [], platforms: {}, running: [], web: [], discovered: { scholaroneSites: [] },
  creds: { creds: {} }, sessions: {}, granted: {}, settings: { ratePrompted: true },
}) } };
const { initManuscripts, renderManuscripts, showAll } = await import('../ui/manuscripts.js');
initAccounts(() => {});
let refreshes = 0;
initManuscripts(() => { refreshes++; renderManuscripts(); });
test.afterEach(() => {
  clearTimeout($('#toast')?._h);
  $('#toast')?.remove();
});
test.beforeEach(async () => {
  setLang('zh');
  await loadState();
});

test('账号页在点击内申请权限，拒绝或抛错只复查一次必需域', async t => {
  renderAccounts();
  const button = $('[data-session-on="mdpi"]');
  const site = 'https://susy.mdpi.com/*';
  const all = [site, 'https://auth.mdpi.com/*'];
  const calls = [];
  t.after(() => { delete chrome.permissions; });
  t.mock.method(chrome.runtime, 'sendMessage', async msg => {
    calls.push(msg.type);
    return { ok: true, checking: true };
  });
  for (const result of [true, false, 'throw', 'reject']) {
    chrome.permissions = {
      request({ origins }) {
        calls.push(['request', ...origins]);
        if (result === 'throw') throw Error('No gesture');
        if (result === 'reject') return Promise.reject(Error('Denied'));
        return Promise.resolve(result);
      },
      async contains({ origins }) {
        calls.push(['contains', ...origins]);
        return result !== 'reject';
      },
    };
    button.click();
    const synchronous = [...calls];
    await new Promise(setImmediate);
    assert.deepEqual(synchronous[0], ['request', ...all]);
    const expected = [['request', ...all]];
    if (result !== true) expected.push(['contains', site]);
    if (result !== 'reject') expected.push('ui:session');
    assert.deepEqual(calls.splice(0), expected);
  }
});

test('管理 IOP 和 APS 时删除无需访问网站，改姓或新增仍需授权', async t => {
  state.creds.trackCounts = { iop: 2, aps: 2 };
  renderAccounts();
  const calls = [];
  globalThis.confirm = () => { calls.push('确认'); return true; };
  chrome.permissions = {
    request: async () => { calls.push('申请'); return false; },
    contains: async () => false,
  };
  t.after(() => { delete globalThis.confirm; delete chrome.permissions; });
  t.mock.method(chrome.runtime, 'sendMessage', async msg => {
    calls.push([msg.type, msg.kind, msg.text, msg.before, msg.append]);
    return { ok: true, count: msg.text ? 1 : 0 };
  });
  for (const [kind, before] of [['iop', ['JPCM-123456', 'JPCM-234567']], ['aps', ['LL12345 Smith', 'LL23456 Lee']]]) {
    const form = $('form[data-ids="' + kind + '"]');
    form.reset = () => {};
    t.after(() => { delete form.reset; });
    const save = async text => {
      form.dataset.mode = 'edit';
      form.dataset.before = JSON.stringify(before);
      form.elements.links.value = text;
      form.dispatchEvent(new document.defaultView.Event('submit', { bubbles: true }));
      await new Promise(setImmediate);
      return calls.splice(0);
    };
    assert.deepEqual(await save(kind === 'aps' ? 'LL12345 Wang\nLL23456 Lee' : before.join('\n') + '\nJPCM-345678'), ['申请']);
    for (const text of ['', before[0]])
      assert.deepEqual(await save(text), ['确认', ['ui:setIds', kind, text, before, false]]);
  }
});

test('勤云拒绝后台更新后，账号页不承诺点图标能读取稿件', async t => {
  state.web = [{ site: 'journals.example/alpha', host: 'journals.example', journal: 'Demo',
    url: 'https://journals.example/mainx.aspx?jid=alpha&login_flag=author', granted: false }];
  chrome.permissions = { request: async () => false };
  t.after(() => { delete chrome.permissions; });
  for (const lang of ['zh', 'en']) {
    setLang(lang);
    renderAccounts();
    $('.web [data-grant]').click();
    await new Promise(setImmediate);
    assert.equal($('#toast').textContent, lang === 'zh' ? '未允许后台更新' : 'Background updates not allowed');
  }
});

test('经典 EM 的旧统一账号在原出版社卡可更新和移除，按刊表单独立保留', () => {
  state.creds.creds.emsubmit = { username: 'old@example.invalid', accountId: 'old', count: 0 };
  for (const family of ['other-publishers', 'elsevier']) {
    state.web = ['a', 'b'].map(code => ({
      family, host: 'www.editorialmanager.com', journal: code, url: 'https://www.editorialmanager.com/' + code + '/',
      site: 'editorialmanager.com/' + code, granted: true, emIdentity: true,
    }));
    renderAccounts();
    const card = $('.fam[data-family="' + family + '"]');
    const buttons = card.querySelectorAll('[data-delete="emsubmit"]');
    assert.equal(buttons.length, 1);
    const slot = buttons[0].closest('.slot');
    assert.match(slot.textContent, /old@example.invalid/);
    slot.querySelector('[data-edit]').click();
    const form = slot.querySelector('form[data-id="emsubmit"]');
    assert.equal(form.hidden, false);
    assert.equal(form.elements.username.value, 'old@example.invalid');
    assert.equal(form.elements.username.readOnly, true);
    form.dataset.open = '';
    for (const code of ['a', 'b']) assert.ok(card.querySelector('form[data-id="em:' + code + '"]'));
  }
});

test('经典 EM 多个旧统一账号与本刊用户名并存，更新密码锁定所选登录名', () => {
  state.web = [{ host: 'www.editorialmanager.com', site: 'editorialmanager.com/demo', journal: 'Demo',
    url: 'https://www.editorialmanager.com/demo/', granted: true, emIdentity: true }];
  state.creds.creds = {
    emsubmit: { username: 'first', accountId: 'one', count: 1, others: [{ username: 'second', accountId: 'two', count: 0 }] },
    'em:demo': { username: 'local', accountId: 'local', count: 0 },
  };
  renderAccounts();
  const card = $('.fam[data-family="other-publishers"]');
  assert.match(card.querySelector('.web').textContent, /local/);
  assert.equal(card.querySelectorAll('[data-delete="emsubmit"]').length, 2);
  card.querySelector('[data-edit="two"]').click();
  const form = card.querySelector('form[data-id="emsubmit"]');
  assert.equal(form.elements.username.value, 'second');
  assert.equal(form.elements.username.readOnly, true);
  form.dataset.open = '';
});

test('账号页同域 HTTP 站显示协议，HTTPS 仍只显示主机名', () => {
  const host = 'journals.example';
  state.web = ['http:', 'https:'].map(protocol => ({
    host, journal: 'Example', url: protocol + '//' + host + '/journalx_demo/author/Author.action',
    site: (protocol === 'http:' ? 'http://' : '') + host + '/journalx_demo', granted: true,
  }));
  renderAccounts();
  assert.deepEqual([...document.querySelectorAll('.web .small')].map(el => el.textContent), ['http://' + host, host]);
});

function china(granted) {
  state.adapters = [{ id: 'elsevierCN' }];
  state.items.cn = { platform: 'elsevierCN', status: 'Under Review', venue: 'Demo', title: 'Example' };
  state.granted.elsevierCN = granted;
  state.platforms.elsevierCN = { status: 'parse-error', lastRunAt: 1 };
  renderAccounts();
  renderManuscripts();
}

test('Elsevier 中国读取失败时账号卡和稿件横幅都显示读取问题', () => {
  for (const lang of ['zh', 'en']) {
    setLang(lang);
    china(true);
    assert.equal($('#reason-elsevier').textContent, lang === 'zh' ? '读取失败' : 'Read failed');
    assert.equal($('#alerts button').dataset.goto, '#accounts/elsevier');
    assert.match($('#alerts').textContent, /未能读取 Elsevier 中国|Could not read the Elsevier China/);
  }
});

test('Elsevier 中国撤权后清除界面旧警告，仍能查看稿件', () => {
  china(false);
  assert.equal($('#reason-elsevier').textContent, '');
  assert.equal($('#alerts').textContent, '');
  assert.match($('#journals').textContent, /Example/);
});

test('Wiley 缺稿篇数与 Optica 解析失败各自显示原因和跳转，网络故障保留重试提示', () => {
  state.items.a = { platform: 'wiley', status: 'Under Review', venue: 'Demo' };
  state.adapters = [{ id: 'wiley' }, { id: 'optica' }, { id: 'mdpi' }];
  state.platforms = {
    wiley: { status: 'partial', message: B('网站上没找到 2 篇进行中的稿件，已保留上次状态', '2 active submissions were not found on the website. Previous status retained.') },
    optica: { status: 'parse-error' }, mdpi: { status: 'error', message: 'Network error' },
  };
  for (const lang of ['zh', 'en']) {
    setLang(lang);
    renderManuscripts();
    const banner = id => $('#alerts button[data-goto="#accounts/' + id + '"]')?.closest('.banner').textContent;
    assert.match(banner('wiley'), /2 篇进行中|2 active submissions/);
    assert.match(banner('optica'), /没能读出稿件列表|Couldn't read the manuscript list/);
    assert.match(banner('mdpi'), /稍后自动重试|Will retry automatically/);
    assert.equal(document.querySelectorAll('#alerts .banner').length, 3);
  }
});

function expand(key, item) {
  state.items[key] = { platform: 'web', venue: 'Demo', status: 'Under Review', ...item };
  showAll();
  renderManuscripts();
  $('.ms[data-key="' + key + '"]').click();
}

for (const choice of ['accepted', 'undo']) test('手动结束 ' + choice + ' 失败提示并刷新，允许重试', async t => {
  const undo = choice === 'undo';
  if (undo) setLang('en');
  expand(choice, undo ? { manualEnd: { stage: 'accepted', status: 'Under Review', at: 123 } } : {});
  const before = refreshes;
  const messages = [];
  t.mock.method(chrome.runtime, 'sendMessage', async msg => {
    messages.push(msg);
    if (undo) throw new Error('Disconnected');
    return { ok: false };
  });
  const button = $('[data-end="' + choice + '"]');
  button.click();
  await new Promise(setImmediate);
  assert.equal($('#toast')?.textContent, undo ? 'Couldn’t update. Check the latest status.' : '未能更新，请核对最新状态');
  assert.equal(refreshes, before + 1);
  assert.equal(button.disabled, false);
  assert.deepEqual(messages, [{ type: 'ui:manualEnd', key: choice, status: 'Under Review', expectedStage: undo ? 'accepted' : 'reviewing',
    stage: undo ? null : choice, at: undo ? 123 : undefined }]);
});

const first = new Date(2026, 0, 1).getTime();
const second = new Date(2026, 0, 2).getTime();
test('同日投稿和决定都保留，次日首次追踪另列', () => {
  expand('accepted-date', { status: 'Accepted', submittedAt: first, decidedAt: first,
    history: [{ initial: true, status: 'Accepted', at: second }] });
  const timeline = $('.timeline').textContent;
  assert.match(timeline, /01-Jan-2026投稿/);
  assert.match(timeline, /01-Jan-2026作出决定：Accepted/);
  assert.match(timeline, /02-Jan-2026Accepted（开始追踪）/);
});

test('已有决定日期但当前仍在审稿，只列日期，手动结束不充当网站决定', () => {
  setLang('en');
  expand('review-date', { decidedAt: first, manualEnd: { stage: 'accepted', status: 'Under Review', at: second } });
  assert.equal($('.timeline').textContent, '01-Jan-2026Decision date');
});

test('时间线已有当日修改决定时不重复，审稿进度不能代替决定', () => {
  expand('revision-date', { decidedAt: first, history: [{ status: 'Major Revision', siteAt: first, at: second }] });
  assert.equal($('.timeline').textContent, '01-Jan-2026Major Revision');
  delete state.items['revision-date'];
  expand('progress-date', { decidedAt: first, status: 'Reject',
    history: [{ status: 'Under Review', from: 'Under Review', review: '2/1/0', at: first }] });
  assert.match($('.timeline').textContent, /作出决定：Reject/);
  delete state.items['progress-date'];
  expand('science-date', { platform: 'science', decidedAt: first, section: 'To-do list',
    history: [{ status: 'Under Review', from: 'Under Review', section: 'To-do list', at: first }] });
  assert.equal($('.timeline').textContent, '01-Jan-2026审稿中 → 需修改');
});

for (const [id, site, lang] of [['manuscriptmanager', 'demo', 'zh'], ['aip', 'apl.peerx-press.org', 'en']]) {
  test(id + ' 保存按刊账号只提示已保存，仍提交完整账号键', async t => {
    setLang(lang);
    state.sessions[id] = { sites: [[site, 'Demo']], checks: { [site]: { status: 'ok', journal: 'Demo' } } };
    state.granted[id] = true;
    renderAccounts();
    const form = $('.fam[data-family="' + id + '"] form[data-id="' + id + '"]');
    form.querySelector('option[value="' + site + '"]').selected = true;
    form.elements.username.value = 'demo';
    form.elements.password.value = 'offline';
    form.reset = () => {};
    // Node 的 FormData 不接受 DOM 表单，读取 linkedom 表单当前的值。
    t.mock.method(globalThis, 'FormData', function (form) {
      return new Map(Object.entries(form.elements).map(([name, el]) => [name, el.value]));
    });
    chrome.permissions = { contains: async () => true };
    const saved = t.mock.method(chrome.runtime, 'sendMessage', async () => ({ ok: true }));
    form.dispatchEvent(new document.defaultView.Event('submit', { bubbles: true }));
    await new Promise(setImmediate);
    assert.equal(saved.mock.calls[0].arguments[0].id, id + ':' + site);
    assert.equal($('#toast').textContent, lang === 'zh' ? '已保存' : 'Saved');
  });
}

test('按刊账号分隔符跟随面板语言', () => {
  state.creds.creds = { 'manuscriptmanager:demo': { username: 'A' }, 'manuscriptmanager:other': { username: 'B' } };
  for (const lang of ['zh', 'en']) {
    setLang(lang);
    renderAccounts();
    const text = $('[data-session=manuscriptmanager] [data-who]').textContent;
    assert.match(text, lang === 'zh' ? /删除；other/ : /Delete; other/);
  }
});

test('ScholarOne 普通提示按服合并，首次不再引导重复刷新，和权限问题分开显示', () => {
  state.adapters = [{ id: 'scholarone' }];
  state.settings.scholaroneSites = ['a', 'b', 'mc03/c'];
  const p = state.platforms.scholarone = { status: 'skipped', deferred: [{ site: 'a', scope: 'check' }, { site: 'b', scope: 'check' }] };
  const card = $('.fam[data-family=ieee]');
  for (const lang of ['zh', 'en']) {
    setLang(lang);
    renderAccounts();
    renderManuscripts();
    const text = lang === 'zh' ? '关闭 mc 上的 ScholarOne 页面后会自动重试' : 'Close the ScholarOne tabs on mc to resume checks.';
    assert.equal($('#alerts').textContent, text);
    assert.equal($('#alerts .banner'), null);
    assert.equal($('#onboard').hidden, true);
    assert.doesNotMatch($('#journals').textContent, /重试|try again/);
    assert.ok(card.textContent.includes(text));
    assert.equal(card.querySelector('[data-deferred]').closest('.disclosure'), null);
    assert.equal($('#reason-ieee').textContent, '');
  }
  setLang('zh');
  state.discovered.s1Ungranted = ['mc03/c'];
  p.status = 'error';
  p.message = '请允许访问 mc03.manuscriptcentral.com';
  renderAccounts();
  renderManuscripts();
  assert.match($('#alerts .warn').textContent, /mc03\.manuscriptcentral\.com/);
  assert.doesNotMatch($('#alerts .warn').textContent, /关闭/);
  assert.match($('#alerts').textContent, /关闭 mc /);
  assert.ok(card.querySelector('[data-grant-s1="mc03/c"]'));
  p.status = 'ok';
  p.deferred = [];
  renderManuscripts();
  renderAccounts();
  assert.equal($('#alerts').textContent, '');
  assert.doesNotMatch(card.textContent, /关闭 mc /);
});

test('ScholarOne 分清仅审稿、跨服轮换和待验证的页面', () => {
  state.adapters = [{ id: 'scholarone' }];
  state.settings.scholaroneSites = ['a', 'mc03/c'];
  const p = state.platforms.scholarone = { status: 'ok', deferred: [{ site: 'a', scope: 'reviews' }, { site: 'mc03/c', scope: 'rotation' }] };
  renderManuscripts();
  assert.match($('#alerts').textContent, /mc .*审稿/);
  assert.match($('#alerts').textContent, /所有 ScholarOne 页面.*轮换/);
  p.tabId = 9;
  p.verification = { site: 'a', message: '请先验证' };
  renderManuscripts();
  assert.match($('#alerts').textContent, /请先验证/);
  assert.doesNotMatch($('#alerts').textContent, /关闭/);
});

test('JournalX3 补查提示在账号页和稿件横幅各按刊显示一次，恢复后清除', () => {
  const site = 'author.example/webm';
  const page = { site, host: 'author.example', url: 'https://' + site + '/userInfo/common/userMain',
    journal: '示例刊', granted: true, status: 'ok', count: 1, lastOkAt: Date.now() };
  state.adapters = [{ id: 'web' }];
  state.web = [page];
  const render = () => { renderAccounts(); renderManuscripts(); };
  for (const lang of ['zh', 'en']) {
    setLang(lang);
    page.message = B('未能读取已录用和退稿', 'Could not read accepted and rejected manuscripts');
    render();
    const account = $('.fam[data-family="other-sites"]');
    const detail = lang === 'zh' ? '未能读取已录用和退稿' : 'Could not read accepted and rejected manuscripts';
    for (const el of [account, $('#alerts')]) {
      assert.ok(el.textContent.includes('示例刊'));
      assert.equal(el.textContent.split(detail).length, 2);
    }
    assert.equal($('#alerts button').dataset.goto, '#accounts/other-sites');
    page.message = null;
    render();
    assert.ok(!account.textContent.includes(detail));
    assert.equal($('#alerts').textContent, '');
  }
});

test('OJS 账号页只在查到空列表后显示零篇，失败时注明旧计数时间', () => {
  const page = { site: 'demo.example/', host: 'demo.example', journal: 'Demo', granted: true,
    url: 'https://demo.example/submissions', status: 'error' };
  state.adapters = [{ id: 'web' }];
  state.web = [page];
  const row = () => {
    renderAccounts();
    return $('.web[data-site="demo.example/"]').textContent;
  };
  for (const lang of ['zh', 'en']) {
    setLang(lang);
    Object.assign(page, { status: 'error', count: undefined, lastOkAt: undefined });
    assert.doesNotMatch(row(), /0 篇|0 manuscripts/);
    Object.assign(page, { count: 3, lastOkAt: Date.now() - 600000 });
    assert.match(row(), lang === 'zh' ? /10 分钟前查到 3 篇/ : /3 manuscripts 10 min ago/);
    Object.assign(page, { status: 'ok', count: 0 });
    assert.match(row(), lang === 'zh' ? /0 篇/ : /0 manuscripts/);
  }
});

test('JournalX3 未查全不显示虚假的零篇，有旧计数时标明上次查询时间', () => {
  const site = 'author.example';
  const page = { site, host: site, url: 'https://' + site + '/userInfo/common/userMain',
    journal: '示例刊', granted: true, status: 'error', message: B('未能读取已录用和退稿', 'Missing decisions') };
  state.adapters = [{ id: 'web' }];
  state.web = [page];
  renderAccounts();
  const row = () => $('.web[data-site="author.example"]').textContent;
  assert.doesNotMatch(row(), /0 篇/);
  assert.equal($('.fam[data-family="other-sites"]').textContent.split('未能读取已录用和退稿').length, 2);
  page.count = 3;
  page.lastOkAt = Date.now() - 600000;
  renderAccounts();
  assert.match(row(), /10 分钟前查到 3 篇/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { stored, send, events } from './helpers/background.mjs';
import { guard, invalidate } from '../lib/checks.js';
import { notifyChanges, notifyAttention, linkWeChat, cancelWeChatLink } from '../lib/notifications.js';
import { onWebPage } from '../lib/web-sites.js';
import { applyResults, setManualEnd, snapshot } from '../lib/store.js';
import { newItems } from '../lib/backup.js';
import { resolveItems } from '../lib/normalize.js';
import { pair } from '../lib/i18n.js';

const item = { key: 'mdpi:1', platform: 'mdpi', manuscriptId: 'PRIVATE-1', venue: 'Private journal', status: 'Accepted' };
const change = () => notifyChanges([{ item, from: 'Submitted' }], guard('mdpi'));
const attention = () => notifyAttention({ id: 'mdpi' }, { tabId: 7, message: 'Private message' }, guard('mdpi'));
const push = { on: true, key: 'SCTsynthetic' };

function setup(t, settings) {
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'warn', () => {});
  stored.items = { [item.key]: item };
  stored.settings = { notify: false, ...settings };
  const requests = [];
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(new URL(url).host);
    return { ok: true };
  });
  return requests;
}

for (const [lang, platform, expected] of [
  ['zh', 'elsevier', '期刊 M-1 · 审稿进度：接受 2 → 3，完成 1 → 2'],
  ['en', 'elsevierCN', '期刊 M-1 · Review progress: invited 4 → 5+, completed 1 → 2'],
]) {
  test(`审稿人数变化只列变化项，桌面和手机正文一致（${platform}）`, async t => {
    setup(t, { notify: true, push, lang });
    let desktop, mobile;
    chrome.notifications.create = async (_, opts) => { desktop = opts.message; };
    t.mock.method(globalThis, 'fetch', async (_, { body }) => {
      mobile = body.get('desp');
      return { ok: true };
    });
    const refresh = (sent, accepted, done, status = 'Under Review') => applyResults([{
      platform, key: platform + ':1', venue: '期刊', manuscriptId: 'M-1', status,
      extra: { reviewSummary: { ReviewInvitationsSent: sent, ReviewInvitationsAccepted: accepted, ReviewsCompleted: done } },
    }], { firstRun: false });
    await refresh(4, 2, 1);
    const changes = await refresh(...(lang === 'zh' ? [4, 3, 2] : ['5+', 2, 2]));
    await notifyChanges(changes, guard(platform));
    assert.equal(desktop, expected);
    assert.equal(mobile, desktop);
    await notifyChanges(await refresh(6, 3, 3, 'Accepted'), guard(platform));
    assert.equal(desktop, lang === 'zh' ? '期刊 M-1：Under Review → Accepted' : '期刊 M-1: Under Review → Accepted');
  });
}

test('同文字的分栏变化只在阶段变化时提醒，恢复备份后保留历史', async t => {
  setup(t, { notify: true, lang: 'zh' });
  let message;
  chrome.notifications.create = async (_, opts) => { message = opts.message; };
  for (const [platform, status, before, after, expected] of [
    ['spie', 'In review', '100000000', '100000009', '编辑处理 → 审稿中'],
    ['science', 'Under Review', null, 'To-do list', '审稿中 → 需修改'],
  ]) {
    const key = platform + ':1';
    const row = section => ({ key, platform, status, section });
    await applyResults([row(before)], { firstRun: true });
    const expectedStage = resolveItems(stored.items).find(it => it.key === key).stage;
    assert.ok(await setManualEnd({ key, status, stage: 'expired' }));
    const changes = await applyResults([row(after)], { firstRun: false });
    assert.deepEqual(changes.map(c => c.type), ['status'], platform);
    const saved = stored.items[key];
    assert.ok(saved.unseen && saved.manualEnd.invalidated);
    assert.equal(await setManualEnd({ key, status, expectedStage, stage: 'expired' }), false);
    await notifyChanges(changes, guard(platform));
    assert.equal(message, platform + '：' + expected);
    assert.equal(snapshot([row(before), row(after)]).conflicts, 1);
    assert.equal(saved.history.length, 2);
    assert.equal(saved.history[0].section, before ?? undefined);
    assert.equal(saved.history[1].section, after);
    assert.equal(saved.history[1].fromSection, before ?? undefined);
    stored.items = newItems({}, stored.items, new Set([platform]));
    const same = platform === 'spie' ? '100000010' : after;
    assert.deepEqual(await applyResults([row(same)], { firstRun: false }), []);
    assert.deepEqual(stored.items[key].history, saved.history);
    assert.equal(snapshot([row(after), row(same)]).conflicts, 0);
    assert.equal((await applyResults([row(before)], { firstRun: false })).length, 1);
    assert.equal(resolveItems(stored.items)[0].manualEnd, undefined);
  }
});

test('审稿人数缺失时只报可比较的变化，无从比较时保留原提示', async t => {
  setup(t, { notify: true, lang: 'zh' });
  let message;
  chrome.notifications.create = async (_, opts) => { message = opts.message; };
  const row = { ...item, status: 'Under Review' };
  const notify = history => notifyChanges([{ from: row.status, item: { ...row, history } }], guard('mdpi'));
  await notify();
  assert.match(message, /审稿进度有变化（Under Review）/);
  await notify([{ reviewFrom: '4/?/0', review: '?/2/1' }]);
  assert.match(message, /审稿进度：完成 0 → 1$/);
  await notify([{ reviewFrom: '4/?/1', review: '?/2/1' }]);
  assert.match(message, /审稿进度有变化（Under Review）/);
});

for (const notify of [change, attention]) {
  test((notify === change ? '稿件变化' : '登录提醒') + '等待手机权限时作废查询，不再发送', async t => {
    const sent = setup(t, { push });
    let checked = false;
    chrome.permissions.contains = async () => {
      checked = true;
      invalidate('mdpi');
      return true;
    };
    await notify();
    await new Promise(setImmediate);
    assert.ok(checked);
    assert.deepEqual(sent, []);
  });
}

test('权限返回后逐个复核解绑、换地址和仍启用的手机通道', async t => {
  const sent = setup(t, { push, phones: { bark: { on: true, key: 'old' }, ntfy: { on: true, key: 'same' } } });
  const updated = Promise.withResolvers();
  chrome.permissions.contains = async ({ origins }) => {
    if (origins[0].includes('ftqq')) {
      const patch = { push: { on: false, key: '' }, phones: { bark: { on: true, key: 'new' } } };
      await send('saveSettings', { patch });
      updated.resolve();
    }
    await updated.promise;
    return true;
  };
  await change();
  await new Promise(setImmediate);
  assert.deepEqual(sent, ['ntfy.sh']);
  assert.ok(stored.logs.some(l => l.source.includes('安卓') && l.msg.includes('成功')));
  assert.doesNotMatch(JSON.stringify(stored.logs), /通知已关闭|PRIVATE|synthetic|ntfy\.sh/i);
});

test('页面合并稿件后在通知阶段移除站点，沿用原查询的失效判断', async t => {
  const sent = setup(t, { push, notify: true });
  const site = 'journal.example.org', url = 'https://' + site + '/author';
  const key = 'web:' + site + ':A';
  stored['state:web'] = { pages: { [site]: { site, url, journal: 'Demo' } } };
  stored.items = { [key]: { key, site, platform: 'web', manuscriptId: 'A', status: 'Submitted' } };
  chrome.runtime.sendMessage = async () => ({ ok: true, data: { rows: [{ id: 'A', status: 'Accepted' }] } });
  chrome.storage.local.get = async keys => {
    if (keys === 'settings') invalidate('web');
    return stored;
  };
  const desktop = [];
  chrome.notifications.create = async id => desktop.push(id);
  const result = await onWebPage({ html: '' }, { url, tab: { id: 1 } });
  await new Promise(setImmediate);
  assert.equal(stored.items[key].status, 'Accepted');
  assert.deepEqual([desktop.length, sent.length], [0, 0]);
  assert.equal(result.ok, false);
});

test('仅明确不支持 requireInteraction 时去掉该项重试一次，保留通知编号和正文', async t => {
  setup(t, { notify: true });
  const calls = [];
  const unsupported = ["Unexpected property: 'requireInteraction'", 'requireInteraction is not supported', 'Unsupported option: requireInteraction'];
  const other = ['Unexpected property: priority', 'requireInteraction: permission denied', 'network error'];
  for (const error of [...unsupported, ...other]) {
    chrome.notifications.create = (id, opts) => {
      calls.push([id, { ...opts }]);
      if (error.startsWith('Unexpected')) throw Error(error);
      return Promise.reject(Error(error));
    };
    await attention();
    const [id, { requireInteraction, ...rest }] = calls.shift();
    assert.equal(requireInteraction, true);
    assert.deepEqual(calls.splice(0), unsupported.includes(error) ? [[id, rest]] : [], error);
  }
  assert.equal(stored.logs.filter(l => l.level === 'error').length, unsupported.length + other.length);
});

test('登录提醒兼容重试成功只记一次成功，查询作废后不再重试', async t => {
  setup(t, { notify: true });
  let calls = 0;
  chrome.notifications.create = async (id, options) => {
    calls++;
    if (calls === 3) invalidate('mdpi');
    if ('requireInteraction' in options) throw Error('Error processing requireInteraction: Unexpected property');
  };
  await attention();
  assert.equal(calls, 2);
  await attention();
  assert.equal(calls, 3);
  assert.equal(stored.logs.filter(l => l.msg.includes('创建成功')).length, 1);
  assert.equal(stored.logs.filter(l => l.level === 'error').length, 0);
});

test('桌面创建失败不误报成功，不影响手机发送，诊断不含失败原文', async t => {
  const sent = setup(t, { notify: true, push });
  chrome.notifications.create = async () => { throw Error('PRIVATE-1 SCTsynthetic'); };
  await change();
  await attention();
  await new Promise(setImmediate);
  assert.equal(sent.length, 2);
  const errors = stored.logs.filter(l => l.level === 'error');
  assert.equal(errors.length, 2);
  for (const entry of errors) {
    const [zh, en] = pair(entry.msg);
    assert.match(zh, /创建失败/);
    assert.match(en, /creat/i);
  }
  assert.doesNotMatch(JSON.stringify(stored.logs), /PRIVATE|synthetic|notified|创建成功/i);
});

test('桌面按实际创建结果记日志，重复和已结束的变化不计入发送', async t => {
  setup(t, { notify: true });
  const notices = [];
  chrome.notifications.create = async (id, opts) => notices.push([id, opts]);
  await notifyChanges([{ item, from: 'Submitted' }, { item: { ...item, key: 'missing' } }], guard('mdpi'));
  assert.equal(notices.length, 1);
  assert.match(notices[0][0], /:mdpi%3A1$/);
  const logs = stored.logs.map(l => pair(l.msg)[0]).join(' ');
  assert.match(logs, /2 处变化.*1 处重复或已结束/);
  assert.match(logs, /创建成功/);
  assert.doesNotMatch(JSON.stringify(stored.logs), /PRIVATE/i);
});

test('清除通知失败仍打开原稿件，日志不含通知编号和异常原文', async t => {
  setup(t);
  const opened = [];
  chrome.notifications.clear = async id => { throw Error(id); };
  chrome.windows = { getLastFocused: async () => ({ type: 'normal', id: 1 }) };
  chrome.tabs.create = async ({ url }) => opened.push(url);
  await events.clicked('changes:1:PRIVATE-1');
  await new Promise(setImmediate);
  assert.deepEqual(opened, ['chrome-extension://test/ui/options.html#ms=PRIVATE-1']);
  assert.ok(stored.logs.some(l => l.level === 'error' && l.msg.includes('清除失败')));
  assert.doesNotMatch(JSON.stringify(stored.logs), /PRIVATE/);
});

test('微信扫码只关闭原绑定页，保留已切换、前台、导航中、无法确认或已取消的页面', async t => {
  setup(t);
  const url = 'https://sct.ftqq.com/account';
  globalThis.location = new URL(url);
  globalThis.document = parseHTML('<html><body></body></html>').document;
  globalThis.localStorage = { SC2_SAVED: JSON.stringify({ user: { sendkey: push.key } }) };
  t.after(() => { delete globalThis.location; delete globalThis.document; delete globalThis.localStorage; });
  t.mock.method(globalThis, 'setTimeout', fn => setImmediate(fn));
  chrome.storage.session.set = async () => {};
  const closed = [];
  let tab, patch;
  chrome.windows = { getLastFocused: async () => ({ id: 1, type: 'normal' }) };
  chrome.tabs.create = async ({ url }) => {
    if (url.startsWith('chrome-extension:')) {
      Object.assign(tab, patch);
      if (patch.cancel) await cancelWeChatLink();
    }
    return { id: 7 };
  };
  chrome.tabs.get = async () => {
    if (tab.closed) throw Error('closed');
    return { ...tab };
  };
  chrome.tabs.remove = async id => closed.push(id);
  chrome.scripting.executeScript = async ({ func, args = [] }) =>
    [{ result: func(...args), documentId: tab.documentId }];
  for (patch of [{ url: 'https://other.example/' }, { url: url + '/other' }, { active: true },
    { pendingUrl: 'https://other.example/' }, { status: 'loading' }, { url: undefined },
    { documentId: 'other' }, { documentId: undefined }, { closed: true }, { cancel: true }, {}]) {
    tab = { id: 7, url, active: false, status: 'complete', documentId: 'original' };
    await linkWeChat(undefined, () => true);
    assert.equal(stored.settings.push.key, push.key);
    assert.equal(document.getElementById('mituan-wechat-notice'), null);
    assert.deepEqual(closed.splice(0), Object.keys(patch).length ? [] : [7], JSON.stringify(patch));
  }
});

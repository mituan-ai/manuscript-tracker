import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { send } from '../ui/common.js';
import { bindRate } from '../ui/rate.js';
import { getLang, setLang } from '../lib/i18n.js';

test('读状态和追踪列表 10 秒超时，排队 15 秒的保存、删除、连接和恢复仍返回实际结果', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.chrome = { runtime: { sendMessage: ({ type }) => new Promise((resolve) =>
    setTimeout(() => resolve({ ok: true, type }), 15000)) } };
  const reads = ['ui:state', 'ui:getIds'].map((type) => send(type));
  const writes = ['ui:saveCred', 'ui:deleteCred', 'ui:setIds', 'ui:session', 'ui:importBackup', 'ui:clearAll'];
  const results = writes.map((type) => send(type));
  t.mock.timers.tick(10000);
  for (const reply of reads) assert.equal((await reply).ok, false);
  t.mock.timers.tick(5000);
  assert.deepEqual(await Promise.all(results), writes.map((type) => ({ ok: true, type })));
});

test('写入消息失败时把原始异常交给调用方', async () => {
  const error = new Error('offline');
  globalThis.chrome = { runtime: { sendMessage: async () => { throw error; } } };
  await assert.rejects(send('ui:saveCred'), (e) => e === error);
});

test('评分行：仅渲染时记本地日期，点评分和不再提示都保存永久关闭，重新打开也不显示', (t) => {
  const lang = getLang();
  t.after(() => setLang(lang));
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: +new Date(2026, 0, 5, 23, 59, 59) });
  for (const [language, update_url, target, label, dismiss] of [
    ['zh', 'https://clients2.google.com/service/update2/crx', 'a', '去 Chrome 商店好评', '不再提示'],
    ['en', 'https://edge.microsoft.com/extensionwebstorebase/v1/crx', 'button', 'Rate on Edge Add-ons', 'Don’t ask again'],
  ]) {
    setLang(language);
    const state = { items: {}, adapters: [], settings: {}, rate: { firstSuccessAt: Date.now() - 8 * 86400000 }, running: ['rex'] };
    const { document } = parseHTML('<div id="rate" hidden></div>');
    const box = document.querySelector('#rate');
    const messages = [];
    globalThis.chrome = { runtime: { getManifest: () => ({ update_url }), sendMessage: async (m) => { messages.push(m); } } };
    const render = bindRate(box);
    render(state);
    assert.ok(box.hidden && !messages.length);
    state.running = [];
    render(state);
    assert.ok(!box.hidden);
    assert.equal(box.querySelector('a').textContent, label);
    assert.equal(box.querySelectorAll('a')[1].getAttribute('href'), 'https://github.com/mituan-ai/manuscript-tracker');
    assert.equal(box.querySelector('button').textContent, dismiss);
    const day = new Date().toDateString();
    assert.deepEqual(messages, [{ type: 'ui:rateShown', day }]);
    render(state);
    assert.equal(messages.length, 1);
    box.querySelector(target).click();
    assert.ok(box.hidden);
    assert.deepEqual(messages[1], { type: 'ui:saveSettings', patch: { ratePrompted: true } });
    render(state);
    assert.ok(box.hidden, '等待保存时不重新出现');
    const reopened = document.createElement('div');
    bindRate(reopened)({ ...state, settings: messages[1].patch });
    assert.ok(reopened.hidden);
  }
});

test('评分行：第三天临近零点首次显示，后台还没回写也在第四天收起', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: +new Date(2026, 0, 5, 23, 59, 59) });
  const messages = [];
  globalThis.chrome = { runtime: {
    getManifest: () => ({ update_url: 'https://clients2.google.com/service/update2/crx' }),
    sendMessage: async (m) => { messages.push(m); },
  } };
  const { document } = parseHTML('<div id="rate" hidden></div>');
  const box = document.querySelector('#rate');
  const rate = { firstSuccessAt: Date.now() - 8 * 86400000, days: [1, 3].map((d) => new Date(2026, 0, d).toDateString()) };
  bindRate(box)({ items: {}, adapters: [], running: [], settings: {}, rate });
  assert.ok(!box.hidden);
  t.mock.timers.tick(1000);
  assert.ok(box.hidden);
  assert.equal(messages.length, 1);
});

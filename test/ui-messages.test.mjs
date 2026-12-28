import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { send } from '../ui/common.js';
import { mountAsk } from '../ui/rate.js';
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

test('觉得好用：一句话夹两个图标按安装商店链接，放不下整块换行，点图标或 × 都保存收起，已收起的不再显示', (t) => {
  const lang = getLang();
  t.after(() => setLang(lang));
  for (const [language, update_url, store, rate, star, text, pick] of [
    ['zh', 'https://clients2.google.com/service/update2/crx', 'chrome', '去 Chrome 商店好评', 'GitHub 点 Star', '觉得好用？请您支持！', 'store'],
    ['en', 'https://edge.microsoft.com/extensionwebstorebase/v1/crx', 'edge', 'Rate on Edge Add-ons', 'Star on GitHub', 'Like it? Pleasesupport us!', 'x'],
    ['zh', undefined, 'chrome', '去 Chrome 商店好评', 'GitHub 点 Star', '觉得好用？请您支持！', 'github'],
  ]) {
    setLang(language);
    const { document } = parseHTML('<header><div id="ask" hidden></div></header>');
    const box = document.querySelector('#ask');
    const messages = [], opened = [];
    globalThis.chrome = { runtime: { getManifest: () => ({ update_url }), sendMessage: async (m) => { messages.push(m); } },
      tabs: { create: ({ url }) => opened.push(url) } };
    const placed = [];
    const render = mountAsk(box, { inline: (b) => { placed.push(b); return null; }, below: () => assert.fail('读不到位置时不挪') });
    assert.ok(box.hidden, '读到设置前不显示');
    render({});
    assert.ok(!box.hidden);
    assert.equal(box.textContent, text, '文字整句都在，图标不写字');
    assert.deepEqual(placed, [box]);
    const [storeLink, githubLink] = box.querySelectorAll('a.ask-go');
    assert.equal(storeLink.getAttribute('title'), rate);
    assert.equal(storeLink.querySelector('img').getAttribute('src'), `browsers/${store}.svg`);
    assert.equal(storeLink.querySelectorAll('.stars .st').length, 5);
    assert.equal(storeLink.textContent.trim(), '', '图标不写字');
    assert.equal(githubLink.getAttribute('href'), 'https://github.com/mituan-ai/manuscript-tracker');
    assert.equal(githubLink.getAttribute('title'), star);
    const target = { store: storeLink, github: githubLink, x: box.querySelector('.ask-x') }[pick];
    target.click();
    assert.ok(box.hidden);
    assert.deepEqual(messages, [{ type: 'ui:saveSettings', patch: { ratePrompted: true } }]);
    assert.deepEqual(opened, pick === 'x' ? [] : [target.getAttribute('href')]);
    render({});
    assert.ok(box.hidden, '等待保存时不重新出现');
    const again = document.createElement('div');
    again.hidden = true;
    document.querySelector('header').append(again);
    mountAsk(again, { inline: () => assert.fail('已收起不放置'), below: () => {} })({ ratePrompted: true });
    assert.ok(again.hidden);
  }
});

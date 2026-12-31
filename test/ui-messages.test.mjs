import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { send } from '../ui/common.js';
import { openReport } from '../ui/feedback.js';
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

test('申请支持关闭诊断后，自动带入的网址仍隐去暂停稿的短稿号和标题', async t => {
  const { document } = parseHTML('<html><body></body></html>');
  globalThis.document = document;
  t.after(() => { delete globalThis.document; });
  globalThis.chrome = { runtime: { getManifest: () => ({ version: '1' }) }, permissions: { getAll: async () => ({ origins: [], permissions: [] }) }, storage: { local: { get: async () => ({}) } } };
  // linkedom 缺少模态框、默认选中的选项和表单校验。
  const create = document.createElement.bind(document);
  document.createElement = tag => {
    const node = create(tag);
    if (tag === 'dialog') node.showModal = () => {
      const focus = node.querySelector('[name=focus]');
      focus.selectedOptions = [focus.options[0]];
      node.querySelector('[type=email]').validity = { valid: true };
    };
    return node;
  };
  const state = { settings: {}, adapters: [{ id: 'web' }], platforms: {}, items: {},
    removedItems: [{ manuscriptId: 'XY-77', title: 'PausedTitle' }] };
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (_, { body }) => {
    requests.push(JSON.parse(body));
    return Response.json({ id: 'demo' });
  });
  for (const path of ['XY-77', 'PausedTitle']) {
    const url = 'https://example.invalid/ms/' + path;
    await openReport({ state, category: 'support', context: { from: 'popup', url } });
    const dialog = document.querySelector('dialog');
    dialog.querySelector('[type=checkbox]').checked = false;
    await dialog.querySelector('[data-send]').onclick();
    dialog.remove();
  }
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(request.pages, undefined);
    assert.ok(request.siteUrl.startsWith('https://example.invalid/ms/'));
    assert.doesNotMatch(request.siteUrl, /XY-77|PausedTitle/);
  }
});

test('觉得好用：一句话夹两个图标按安装商店链接，点一个只藏一个，两个都点过或点 × 整句收起，状态两页共用', (t) => {
  const lang = getLang();
  t.after(() => setLang(lang));
  for (const [language, update_url, store, rate, star, text] of [
    ['zh', 'https://clients2.google.com/service/update2/crx', 'chrome', '去 Chrome 商店好评', 'GitHub 点 Star', '觉得好用？请您支持！'],
    ['en', 'https://edge.microsoft.com/extensionwebstorebase/v1/crx', 'edge', 'Rate on Edge Add-ons', 'Star on GitHub', 'Like it? Pleasesupport us!'],
    ['zh', undefined, 'chrome', '去 Chrome 商店好评', 'GitHub 点 Star', '觉得好用？请您支持！'],
  ]) {
    setLang(language);
    const { document } = parseHTML('<header><div id="ask" hidden></div></header>');
    const box = document.querySelector('#ask');
    const messages = [], opened = [];
    globalThis.chrome = { runtime: { getManifest: () => ({ update_url }), sendMessage: async (m) => { messages.push(m); } },
      tabs: { create: ({ url }) => opened.push(url) } };
    const placed = [];
    const mount = (el) => mountAsk(el, { inline: (g) => { placed.push(g); return null; }, below: () => assert.fail('读不到位置时不挪') });
    const render = mount(box);
    assert.ok(box.hidden, '读到设置前不显示');
    render({});
    assert.ok(!box.hidden);
    assert.equal(box.textContent, text, '文字整句都在，图标不写字');
    assert.ok(placed.length && placed.every((g) => g !== box && !g.id), '用副本试放，不挪动显示的这块');
    const [storeLink, githubLink] = box.querySelectorAll('a.ask-go');
    assert.equal(storeLink.getAttribute('title'), rate);
    assert.equal(storeLink.querySelector('img').getAttribute('src'), `browsers/${store}.svg`);
    assert.equal(storeLink.querySelectorAll('.stars .st').length, 5);
    assert.equal(githubLink.getAttribute('href'), 'https://github.com/mituan-ai/manuscript-tracker');
    assert.equal(githubLink.getAttribute('title'), star);
    assert.ok(githubLink.querySelector('svg.gh') && githubLink.querySelector('svg.gst') && !githubLink.querySelector('.st'), 'GitHub 用自己的星');
    storeLink.click();
    assert.ok(!box.hidden && storeLink.hidden && !githubLink.hidden, '点商店只藏商店');
    assert.deepEqual(messages, [{ type: 'ui:saveSettings', patch: { ratedStore: true } }]);
    render({});
    assert.ok(storeLink.hidden, '等待保存时不重新出现');
    githubLink.click();
    assert.ok(box.hidden, '两个都点过整句收起');
    assert.deepEqual(messages[1], { type: 'ui:saveSettings', patch: { starredGithub: true } });
    assert.deepEqual(opened, [storeLink.getAttribute('href'), githubLink.getAttribute('href')]);
    for (const [settings, hidden, storeHidden] of [[{ ratedStore: true }, false, true], [{ starredGithub: true }, false, false], [{ ratePrompted: true }, true], [{ ratedStore: true, starredGithub: true }, true]]) {
      const other = document.createElement('div');
      other.hidden = true;
      document.querySelector('header').append(other);
      mount(other)(settings);
      assert.equal(other.hidden, hidden, JSON.stringify(settings));
      if (!hidden) assert.equal(other.querySelector('[data-ask="store"]').hidden, storeHidden);
    }
    const x = document.createElement('div');
    document.querySelector('header').append(x);
    mount(x)({});
    x.querySelector('.ask-x').click();
    assert.ok(x.hidden);
    assert.deepEqual(messages.at(-1), { type: 'ui:saveSettings', patch: { ratePrompted: true } });
  }
});

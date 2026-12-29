import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { mockWorkerTab } from './helpers/fake.mjs';
import oae from '../adapters/oae.js';
import { connectionOrigins, sessionSiteOf } from '../lib/hosts.js';
import { snapshot } from '../lib/store.js';
import { stageOf } from '../lib/normalize.js';
import { NATIVE_HOSTS } from '../lib/scan.js';

const home = 'https://www.oaecenter.com';
const api = 'https://api.oaecenter.com/manuscript/manage';
const script = readFileSync(new URL('../content/oae.js', import.meta.url), 'utf8');
const draft = { id: 1, serial_id: '', status: 'Uncompleted', title: '', submission_at: 0 };
const paper = { id: 2, serial_id: 'ABC-42', status: 'Peer Review', title: 'Example',
  journal: { name: 'Journal A' }, submission_at: 1700000000, updated_at: 1700010000, user: { name: 'private' } };
const page = (list, total = list.length, page = 1) => ({ list, total, page, page_size: 2 });
const main = (list) => ({ code: 200, data: { list } });
const co = (data) => ({ code: 200, data });

// 以合成 XHR 驱动实际的响应监听、工作页翻页和两份列表合并。
function mock(t) {
  t.mock.method(globalThis, 'setTimeout', (fn) => setImmediate(fn));
  let tab, context, responses, closed;
  function load({ url }) {
    const location = new URL(url);
    const co = location.pathname === '/co_authored_manscripts';
    tab = { url, status: 'complete' };
    class XHR {
      open() {}
      addEventListener(event, fn) { this[event] = fn; }
    }
    function send() {
      const data = responses.shift();
      if (data === 'redirect') { tab.url = home + '/index'; return; }
      const xhr = new XHR();
      xhr.open('GET', api + (co ? '/co_authored/index?page=1' : '?tag=TAG_ONE&title=&serial_id='));
      xhr.status = 200;
      xhr.response = JSON.stringify(data);
      xhr.loadend();
    }
    context = { location, URL, XMLHttpRequest: XHR, window: {}, document: {
      querySelector: (s) => s.includes('.btn-next') && { click: send },
    } };
    runInNewContext(script, context);
    send();
  }
  mockWorkerTab(t, 8, { onCreate: load, update: (_, opts) => load(opts), get: async () => tab, remove: async () => { closed = true; } });
  chrome.scripting = { executeScript: async ({ func, args, world }) => {
    assert.equal(world, 'MAIN');
    const result = runInNewContext('(' + func + ')', context)(...args);
    assert.doesNotMatch(JSON.stringify(result), /private/);
    return [{ result: structuredClone(result) }];
  } };
  t.after(() => { delete chrome.scripting; });
  return async (...pages) => {
    responses = pages;
    closed = false;
    try { return await oae.run({}); }
    finally { assert.ok(closed); }
  };
}

test('OAE 只申请作者网站权限，识别官网和列表，不接管其他子域名', () => {
  assert.deepEqual(connectionOrigins('oae'), [home + '/*']);
  assert.equal(sessionSiteOf(home + '/author_manuscript'), 'oae');
  assert.equal(sessionSiteOf('https://oaecenter.com/'), 'oae');
  assert.ok(NATIVE_HOSTS.test('www.oaecenter.com'));
  for (const u of [api, home + ':8000/', home + '.invalid/', 'http://www.oaecenter.com/']) assert.equal(sessionSiteOf(u), null);
});

test('OAE 主列表和合著均翻页，去掉草稿和跨列表重复稿，保留刊名、稿号、日期和详情链接', async (t) => {
  const run = mock(t);
  const other = { ...paper, id: 3, journal: { name: 'Journal B' }, submission_at: 0, updated_at: 0, operated_at: 1700020000 };
  const result = await run(main(page([draft, paper], 3)), main(page([other], 3, 2)),
    co(page([paper, other], 3)), co(page([{ ...paper, id: 4, serial_id: 'ABC-43' }], 3, 2)));
  const { items } = snapshot(result.items);
  assert.deepEqual(items.map((i) => i.key), ['oae:2', 'oae:3', 'oae:4']);
  assert.deepEqual(items[0], { platform: 'oae', key: 'oae:2', manuscriptId: 'ABC-42', title: 'Example',
    venue: 'Journal A', status: 'Peer Review', submittedAt: 1700000000000, updatedAt: 1700010000000,
    url: home + '/author_manuscript_view?mid=2' });
  assert.equal(items[1].venue, 'Journal B');
  assert.equal(items[1].submittedAt, null);
  assert.equal(items[1].updatedAt, 1700020000000);
});

test('OAE 只有空列表或全草稿算零篇，跳转和业务码 401/403 要求登录，500、缺字段、残页和重复行报错', async (t) => {
  const run = mock(t);
  for (const list of [[], [draft]]) assert.deepEqual(await run(main(page(list)), co(page([]))), { items: [] });
  for (const data of ['redirect', { code: 401 }, { code: 403 }]) await assert.rejects(run(data), { code: 'need-human' });
  for (const data of [{ code: 500 }, {}, main({}), main(page([], 1)), main(page([paper, paper])), main(page([{ ...paper, serial_id: '' }]))])
    await assert.rejects(run(data), { code: 'parse-error' });
  await assert.rejects(run(main(page([paper])), { code: 500 }), { code: 'parse-error' });
  await assert.rejects(run(main(page([paper])), { code: 403 }), { code: 'need-human' });
});

test('OAE 只监听工作页的 All 列表，忽略其他页签和站外同名接口', async () => {
  const window = { fetch: async () => Response.json(main(page([draft]))) };
  const original = window.fetch;
  const context = { window, location: new URL(oae.openUrl), URL, XMLHttpRequest: class {} };
  runInNewContext(script, context);
  assert.equal(window.fetch, original);
  context.location.hash = 'tracker-oae';
  runInNewContext(script, context);
  for (const url of [api + '?tag=TAG_SIX', api + '?tag=TAG_ONE&title=abc', api.replace('api.', 'other.') + '?tag=TAG_ONE']) await window.fetch(url);
  assert.equal(window.__trackerOae, undefined);
  await window.fetch(api + '?tag=TAG_ONE');
  await new Promise(setImmediate);
  assert.equal(window.__trackerOae?.rows[0].status, 'Uncompleted');
});

test('OAE 状态按页签归类，合并的拒稿和撤回页签只标已结束', () => {
  for (const [stage, names] of Object.entries({
    unknown: ['All', 'Uncompleted', 'Uncompleted Manuscript'], submitted: ['New Submission'],
    reviewing: ['Under Review', 'Peer Review'], expired: ['Rejected &Withdrawn'],
    accepted: ['Production', 'Published', 'Pending APC Confirmation', 'Payment', 'License to Publish'],
    rejected: ['Rejected'], withdrawn: ['Withdrawn'],
  })) for (const name of names) assert.equal(stageOf(name, null, 'oae'), stage, name);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { mockWorkerTab } from './fake.mjs';
import yiigle, { yiigleSignedIn } from '../adapters/yiigle.js';
import { yiigleJournal, connectionOrigins, sessionSiteOf } from '../lib/hosts.js';
import { NATIVE_HOSTS } from '../lib/scan.js';
import { stageOf } from '../lib/normalize.js';
import { signInTab } from '../lib/worker.js';

const origin = 'https://author.medpress.yiigle.com';
const url = origin + '/myManuscript/demo/a2';
const tab = { id: 6, status: 'complete', url };
const list = (content = [], totalElements = content.length, number = 0, last = true) => ({ content, totalElements, number, last });
const row = { id: 'demo-paper', submittedJournalId: 'abc', submittedJournalName: '示例期刊', titleCn: '<b>样稿</b>', titleEn: 'Demo',
  status: 10, submittedTime: '2026-02-03 12:34:56', modifyTime: 1780000000000 };
const stage = it => stageOf(it.status, it.section, it.platform);

// 单独执行注入函数，模拟页面与接口，不把 ids 传给后台。
function mock(t, respond, { open = true, ids = 'demo', menu = '' } = {}) {
  const calls = [];
  mockWorkerTab(t, 7, { query: async () => open ? [tab] : [], get: async () => tab });
  const fetch = async (path, opts) => {
    const u = new URL(path, url);
    const call = { path: u.pathname, node: Number(u.searchParams.get('nodeType')), page: Number(u.searchParams.get('page')), opts };
    calls.push(call);
    const data = respond(call);
    return data?.http ? { status: data.http, type: data.type } : { ok: true, status: 200, json: async () => structuredClone(data?.error ? { status: data.error } : { status: 0, data }) };
  };
  chrome.scripting = { executeScript: async ({ func, args }) => {
    const result = await runInNewContext('(' + func + ')(...args)', { args, fetch, location: new URL(url), AbortSignal,
      document: { querySelectorAll: () => [{ innerText: menu }] }, sessionStorage: { getItem: k => k === 'ids' && ids } });
    return [{ result: structuredClone(result) }];
  } };
  t.after(() => { delete chrome.scripting; });
  const ctx = { platform: 'yiigle', getState: async () => ({ connected: true, journal: 'demo' }),
    log() {}, request: fn => fn(), signIn: opts => signInTab(ctx, opts) };
  return { calls, run: () => yiigle.run(ctx) };
}

test('中华系列杂志只在作者中心列表连接，仅申请该站访问权限', () => {
  assert.deepEqual(connectionOrigins('yiigle'), [origin + '/*']);
  assert.ok(NATIVE_HOSTS.test(new URL(url).host));
  assert.equal(yiigleJournal(url + '?q=1'), 'demo');
  assert.equal(yiigle.openUrlFor({ journal: 'demo' }), url);
  for (const tag of [1, 2, 3, 4, 5, 7]) assert.equal(sessionSiteOf(url.slice(0, -1) + tag), 'yiigle');
  for (const bad of [origin, url + '/more', url.replace('demo', '..'), url.replace('https:', 'http:'), url.replace('.com', '.com.invalid')])
    assert.equal(sessionSiteOf(bad), null);
});

test('中华系列杂志自动连接先读已提交，后台借会话读取六栏，明确空列表才报零', async t => {
  const { run, calls } = mock(t, () => list(), { open: false });
  assert.equal(await yiigleSignedIn(tab), true);
  assert.deepEqual(await run(), { items: [] });
  assert.deepEqual(calls.map(c => c.node), [2, 0, 2, 3, 4, 5, 7]);
  const { opts, path } = calls[0];
  assert.equal(path, '/we-api/contributing-article/article/list/new');
  assert.deepEqual(structuredClone(opts.headers), { ids: 'demo', 'j-id': 'demo', 'j-ids': '', 'X-Requested-With': 'XMLHttpRequest' });
  assert.equal(opts.redirect, 'manual');
});

test('中华系列杂志翻页、按刊取状态、按 extention 覆盖，跳过草稿和重复参与稿', async t => {
  const { run, calls } = mock(t, ({ path, node, page }) => {
    if (path.endsWith('/status/detail')) return [{ journalId: 'abc', useEditorStatus: true,
      statusDetailList: [{ name: '专家审中', statusDetailList: [{ status: 10 }] }] }, { journalId: 'other' }];
    if (path.endsWith('/editing/status')) return [{ id: 'demo-paper', name: '已退稿' }, { id: 45, name: '终审中' }];
    if (node === 0) return list([{ id: 'draft' }]);
    if (node === 2) return page === 1 ? list([{ ...row, extention: '45' }, { ...row, id: 'b' }], 3, 0, false)
      : list([{ ...row, id: 'c', submittedJournalId: 'other', articleNo: 'TEST-3', titleCn: '', statusName: '已修回' }], 3, 1);
    if (node === 7) return list([row, { ...row, id: 'd' }]);
    return list();
  });
  const { items } = await run();
  assert.deepEqual(items.map(it => it.status), ['终审中', '专家审中', '已修回', '专家审中']);
  assert.deepEqual(items.map(stage), ['deciding', 'reviewing', 'submitted', 'reviewing']);
  assert.equal(items[0].submittedAt, new Date(2026, 1, 3, 12, 34, 56).getTime());
  assert.equal(items[0].updatedAt, row.modifyTime);
  assert.equal(items[0].key, 'yiigle:demo-paper');
  assert.equal(items[0].manuscriptId, '');
  assert.equal(items[0].venue, '示例期刊');
  assert.equal(items[0].title, '样稿');
  assert.equal(items[2].title, 'Demo');
  assert.equal(items[2].manuscriptId, 'TEST-3');
  assert.equal(items[3].url, url.replace('a2', 'a7'));
  assert.deepEqual(calls.filter(c => c.opts.method === 'POST').map(c => JSON.parse(c.opts.body)), [['abc'], ['demo-paper', 'b'], ['other'], ['abc']]);
});

test('中华系列杂志状态接口不可用时保留行状态或页签，未开放的参与栏可跳过', async t => {
  const { run } = mock(t, ({ path, node }) => {
    if (node === 7) return { http: 404 };
    if (path.endsWith('/status/detail')) return { http: 500 };
    if (!node) return list();
    const rows = [{ ...row, id: node }];
    if (node === 2) for (const statusName of ['待初审', '初审中', '已录用']) rows.push({ ...row, id: statusName, statusName });
    return list(rows);
  });
  assert.deepEqual((await run()).items.map(stage), ['editor', 'editor', 'editor', 'accepted', 'revision', 'accepted', 'rejected']);
});

test('中华系列杂志授权跳转、失败、缺字段和漏页均不能当零篇', async t => {
  let data;
  const { run } = mock(t, () => data);
  for (data of [{ http: 307 }, { http: 401 }, { http: 1, type: 'opaqueredirect' }]) {
    assert.equal(await yiigleSignedIn(tab), false);
    await assert.rejects(run, { code: 'need-human' });
  }
  for (data of [{ http: 400 }, { http: 500 }, {}, list([], 1), list([], 1, 0, false), list([{}]), list([{ id: 'a' }])])
    await assert.rejects(run, { code: 'parse-error' });
});

test('中华系列杂志缺少页面会话时不发送接口请求，不自动连接', async t => {
  const { calls } = mock(t, () => list(), { ids: null });
  assert.equal(await yiigleSignedIn(tab), false);
  assert.equal(calls.length, 0);
});

test('中华系列杂志参与栏异常或补状态期间过期不能报成功', async t => {
  let editing = false;
  const { run } = mock(t, ({ path, node }) => {
    if (path.endsWith('/status/detail')) return { http: 307 };
    if (node === 2 && editing) return list([row]);
    return node === 7 ? null : list();
  });
  await assert.rejects(run, { code: 'parse-error' });
  editing = true;
  await assert.rejects(run, { code: 'need-human' });
});

test('中华系列杂志五栏空菜单下参与栏返回业务错误，须有空统计佐证', async t => {
  const menu = '已提交(0)\n待修改(0)\n草稿(0)\n已发表(0)\n已退稿(0)';
  let counts = [];
  const respond = ({ path, node }) => path.endsWith('/nodes') ? counts : node === 7 ? { error: -1 } : list();
  const { run } = mock(t, respond, { menu });
  assert.deepEqual(await run(), { items: [] });
  counts = [{ type: 7, count: 1 }];
  await assert.rejects(run, { code: 'parse-error' });
  counts = [];
  for (const text of ['', menu + '\n我参与的(0)', menu.replace('草稿(0)', '草稿(1)')]) {
    const other = mock(t, respond, { menu: text });
    await assert.rejects(other.run, { code: 'parse-error' });
  }
});

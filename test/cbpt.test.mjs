import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import './helpers/fake.mjs';
import web from '../adapters/web.js';
import { EXTRACTORS } from '../lib/extract.js';
import { stageOf } from '../lib/normalize.js';
import { scanPage } from '../lib/scan.js';
import { authorPage, revision, site, submitted } from './helpers/cbpt-page.mjs';

const doc = (html) => parseHTML('<html><body>' + html + '</body></html>').document;
const entries = [['TEST-1', '外审专家审回'], ['TEST-2', '等待责编处理']];

async function refresh(t, request) {
  t.mock.method(globalThis, 'setTimeout', (fn) => setImmediate(fn));
  let state = { pages: { [site]: { site, url: submitted, journal: '示例学报', more: [submitted + '&old=1'] } } };
  const calls = [], logs = [];
  const result = await web.run({
    getState: async () => state, updateState: async (fn) => { state = fn(state); },
    log: (msg) => logs.push(msg),
    request: async (url) => { calls.push(url); return request(url); },
    extract: async (name, html, url) => EXTRACTORS[name](doc(html), url),
  });
  return { ...result, calls, logs, page: state.pages[site] };
}

test('腾云作者中心只取本刊稿件表，当前列表有稿件也要找待修改稿件', () => {
  const html = authorPage(entries) +
    '<a href="?type=4&v=d&vn=others">我的其他投稿(1)</a><a href="https://other.cbpt.cnki.net/EditorAN/Example.aspx?type=2&v=b&vn=edit">待修改稿件(1)</a>';
  for (const url of [submitted, submitted.replace('demo.', 'another.').replace('EditorE2N', 'EditorAN')]) {
    const p = scanPage(doc(html), url);
    assert.equal(p.tables, 1);
    assert.equal(p.journal, '示例学报');
    assert.deepEqual(p.rows.map((r) => [r.id, r.title, r.submitted, r.status]), entries.map(([id, s]) => [id, '合成研究' + id, '2026/02/03', s]));
    assert.deepEqual(p.folders.map((f) => f.url), [new URL(new URL(revision).search, url).href]);
  }
});

test('腾云未预设名称的作者文件夹既能直接读取，也能从菜单进入', () => {
  const url = new URL('?type=5&v=e&vn=accepted', submitted).href;
  const current = scanPage(doc(authorPage([['TEST-4', '录用']], 0, '已录用稿件')), url);
  assert.deepEqual(current.rows.map((r) => [r.id, r.status]), [['TEST-4', '录用']]);
  const menu = authorPage(entries, 0) + `<a href="${url}">已录用稿件(1)</a>
    <a href="?type=6">其他稿件(1)</a><a href="?type=7">草稿件(1)</a><a href="?type=8">约稿(1)</a>`;
  assert.deepEqual(scanPage(doc(menu), submitted).folders.map((f) => f.url), [url]);
});

test('腾云后台按本轮作者菜单读非空文件夹，保留查询参数', async (t) => {
  const { items, page, calls } = await refresh(t, (url) => ({
    url, text: url === submitted ? authorPage(entries) : authorPage([['TEST-3', '退改']], 1, '待修改稿件'),
  }));
  assert.deepEqual(calls, [submitted, revision]);
  assert.deepEqual([page.status, page.count, items.map((it) => it.manuscriptId)], ['ok', 3, ['TEST-1', 'TEST-2', 'TEST-3']]);
});

test('腾云空稿件箱是零篇，草稿、其他投稿及非列表页不收', async (t) => {
  const { page, checked, calls } = await refresh(t, (url) => ({ url, text: authorPage([], 0) }));
  assert.deepEqual([page.status, page.count, checked, calls], ['ok', 0, true, [submitted]]);
  for (const folder of ['草稿', '我的其他投稿'])
    assert.equal(scanPage(doc(authorPage(entries, 1, folder)), submitted).notAuthor, true);
  assert.equal(scanPage(doc(authorPage(entries)), submitted.split('?')[0]).notAuthor, true);
});

test('腾云登录页也有作者工作中心标题，跳登录或退出页都报过期', async (t) => {
  for (const text of ['<h1>作者工作中心</h1><input type="password">', '<meta http-equiv="refresh" content="1;url=/EditorE2N/Quit.aspx">']) {
    const { items, checked, page, logs } = await refresh(t, () => ({ url: 'https://' + site + '/EditorE2N/index.aspx?t=1', text }));
    assert.deepEqual([items, checked, page.status, page.count], [[], false, 'expired', undefined]);
    assert.match(logs[0], /登录已过期/);
  }
});

test('腾云专家和编辑的相同表头不收，不能只凭路径或表头判定角色', async (t) => {
  for (const role of ['专家工作中心', '编辑工作中心']) {
    const text = authorPage(entries).replace('作者工作中心', role);
    const p = scanPage(doc(text), submitted);
    assert.deepEqual([p.notAuthor, p.rows, p.folders], [true, [], []]);
    const { items, checked, calls } = await refresh(t, (url) => ({ url, text }));
    assert.deepEqual([items, checked, calls], [[], false, [submitted]]);
  }
});

test('腾云退改与退稿分开，单个外审意见返回不代表全部审毕', () => {
  const cases = { 退改: 'revision', 待修改: 'revision', 等待责编处理: 'editor', 外审专家审回: 'reviewing',
    初审: 'editor', 专家评审: 'reviewing', 终审: 'deciding', 退稿: 'rejected', 录用: 'accepted', 处理中: 'unknown',
    退改后退稿: 'rejected', 已退改: 'unknown', 等待责编处理完毕: 'unknown' };
  for (const [s, want] of Object.entries(cases)) assert.equal(stageOf(s), want, s);
});

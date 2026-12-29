import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { response } from './helpers/fake.mjs';
import { EXTRACTORS } from '../lib/extract.js';
import { scanPage } from '../lib/scan.js';
import { request } from '../lib/http.js';
import { platformOrigins } from '../lib/hosts.js';
import { parseDate, stageOf } from '../lib/normalize.js';
import { buildReport, pagePlatform, pageSummary } from '../lib/report.js';
import { cleanVault, mergeVault } from '../lib/backup.js';
import { parseIds, saveTracking, trackingLines } from '../lib/tracking.js';
import { credentialSummary, getTrackIds } from '../lib/vault.js';

// 公开表单和无效编号的错误页来自 ICASSP2027，FOCAPOCPC2027 的提交按钮是 Find Submission。
const url = 'https://cmsworkshops.com/ICASSP2027/Papers/FindPaperStatus.asp';
const resultUrl = url.replace('FindPaperStatus', 'PaperStatus');
const form = `<form action="FindPaperStatus.asp" method="post"><h1>Paper Status</h1>
  <input name="PaperNum"><input type="password" name="AccessCode">
  <input type="hidden" name="Action" value="FindPaper">
  <input type="submit" name="FindPaperNum" value="Find Paper"></form>`;
const wrong = "<p><font>ADODB.Field</font> <font>error '800a0bcd'</font></p><p>Either BOF or EOF is True</p>";
// 成功页是合成 HTML。字段、行序和审稿中取值依据 ICASSP 2020 公开打印件第 1 页，未取得当前成功页 DOM。
// https://www.omicas.co/sites/default/files/2022-07/Anexo%20P4_O2_A5%20Ponencia.pdf#page=1
// ICASSP 2026/2027 的 PaperStatus.asp 无会话返回 500，仍可见 HeaderRow 和横跨三列的 Paper Status。
const result = `<div id="main-content"><h1>Paper Submission Status</h1>
  <p><b>Paper Number:</b> 4321</p><p><b>Paper Title:</b> A synthetic example</p>
  <p>Initial Submission Time Stamp: 9/18/2026 5:06:27 PM</p>
  <p>Revised Submission Time Stamp: 9/21/2026 10:57:20 AM</p>
  <p>Request Paper Withdraw: <a href="withdraw.asp">Click Here</a></p>
  <h2>Status of Submission</h2><table><tr><th>Status</th><th>Item</th><th>Result</th></tr>
  <tr><td>INCOMPLETE</td><td>Copyright Form</td><td>Copyright form not received.</td></tr>
  <tr><td>COMPLETE</td><td>Paper Upload</td><td>Document has been uploaded.</td></tr>
  <tr><td>COMPLETE</td><td>Paper Inspection</td><td>Document passed inspection.</td></tr>
  <tr><td>IN PROGRESS</td><td>Technical Committee Review</td><td>Document is under review.</td></tr>
  <tr><td>PENDING</td><td>Final Paper Upload</td><td>Document inspection pending review results.</td></tr>
  <tr class="HeaderRow"><th colspan="3">Paper Status</th></tr>
  <tr><td>PENDING</td><td colspan="2">The paper status is pending outcome of the paper review.</td></tr></table></div>`;
const doc = (html) => parseHTML('<html><body>' + html + '</body></html>').document;
const extract = (name, html, href) => EXTRACTORS[name](doc(html), href);
const ctx = { request, extract, alive: () => true };
const id = 'ICASSP2027|4321', password = 'synthetic+only&=?';
const entry = { id, password };

// 仅模拟浏览器存储，沿用凭据库的实际加密、解密和串行写入。
const local = {};
chrome.storage = { local: { get: async () => structuredClone(local), set: async (patch) => Object.assign(local, structuredClone(patch)) } };
chrome.runtime = { getManifest: () => ({ version: '1' }) };
let deviceKey;
globalThis.indexedDB = { open() {
  const req = { result: { close() {}, transaction() {
    const tx = { objectStore: () => ({ get: () => ({ result: deviceKey }), put(key) { deviceKey = key; return {}; } }) };
    queueMicrotask(() => tx.oncomplete());
    return tx;
  } } };
  queueMicrotask(() => req.onsuccess());
  return req;
} };

test('cmsworkshops 按会议和稿号去重，网址只取会议，备份合并保留本机密码', async () => {
  const other = 'ICASSP2026|4321';
  assert.deepEqual(parseIds('cmsworkshops', `icassp 2027 4321\n${url} 4321\n${resultUrl} 4321\nICASSP2026 4321`), [id, other]);
  assert.deepEqual(parseIds('cmsworkshops', url.replace('://', '://www.') + ' 4321'), [id]);
  for (const bad of [url.replace('.com', '.com.evil.test'), url.replace('https:', 'http:'), url.replace('FindPaperStatus', 'FindPaper'),
    url.replace('ICASSP2027', 'EMBC2027/../ICASSP2027'), '../ICASSP2027', 'ICASSP2027/Papers', '']) {
    assert.deepEqual(parseIds('cmsworkshops', bad + ' 4321'), [], bad);
  }
  const backup = cleanVault({ track: { cmsworkshops: [entry, { id, password: '' }, { id: '../bad|4321', password }, { id: other, password }] } });
  assert.deepEqual(backup.track.cmsworkshops, [entry, { id: other, password }]);
  const existing = { track: { cmsworkshops: [{ id, password: 'local' }] } };
  const { vault } = mergeVault(existing, backup);
  assert.deepEqual(vault.track.cmsworkshops, [...existing.track.cmsworkshops, { id: other, password }]);
  assert.deepEqual((await credentialSummary(vault)).trackCounts, { cmsworkshops: 2 });
});

test('cmsworkshops 通用识别只取当前结果页的这一篇，技术委员会评审与最终决定分开', () => {
  const scan = scanPage(doc(result), resultUrl);
  assert.equal(scan.cms, 'ICASSP2027');
  assert.deepEqual(scan.rows, [{ id: '4321', title: 'A synthetic example', status: 'Under Review', submitted: '9/18/2026 5:06:27 PM' }]);
  const read = (html) => scanPage(doc(html), url).rows[0]?.status;
  assert.equal(read(result.replace('Technical Committee Review', 'Final Paper Inspection')), 'PENDING');
  assert.equal(read(result.replace('Number:</b> 4321</p>', 'Number:</b>\n  4321<br>')), 'Under Review');
  assert.equal(read(result.replace('PENDING</td><td colspan', 'ACCEPTED</td><td colspan')), 'ACCEPTED');
  assert.equal(read(result.replace('PENDING</td><td colspan', 'Acceptance pending</td><td colspan')), 'Acceptance pending');
  // 通用识别原来就支持横排表头，确保没有被专用解析盖掉。这不是从网站取得的版式。
  const flat = '<table><tr><th>Paper ID</th><th>Status</th></tr><tr><td>4321</td><td>Accepted</td></tr></table>';
  assert.equal(read(flat), 'Accepted');
  assert.equal(read(flat + flat.replace('4321', '4322')), undefined);
  for (const html of [form, wrong, result.replace('Paper Number:', 'Other:'), result.replace('Paper Status', 'Upload Status'),
    result.replace('PENDING</td><td colspan', '</td><td colspan')]) assert.equal(read(html), undefined);
  for (const href of ['https://example.org/Papers/PaperStatus.asp', resultUrl.replace('Papers/', 'Reviewers/')])
    assert.equal(scanPage(doc(result), href).rows.length, 0);
});

test('cmsworkshops 只归类明确取值，不把单项完成、待定和操作链接算成决定', () => {
  for (const [status, stage] of Object.entries({
    PENDING: 'submitted', 'Under Review': 'reviewing', ACCEPTED: 'accepted', Rejected: 'rejected', WITHDRAWN: 'withdrawn',
    'Acceptance pending': 'unknown', 'Request Paper Withdraw': 'unknown', COMPLETE: 'unknown', 'IN PROGRESS': 'unknown',
  })) assert.equal(stageOf(status, null, 'cmsworkshops'), stage, status);
});

test('cmsworkshops 只向本次会议的查询表单提交密码，跳转只读固定结果地址', async (t) => {
  const { checkCms, default: cms } = await import('../adapters/cmsworkshops.js');
  assert.deepEqual(platformOrigins('cmsworkshops'), ['https://cmsworkshops.com/*']);
  t.mock.method(chrome.permissions, 'contains', async () => false);
  await assert.rejects(cms.run(ctx), { code: 'need-credential' });
  const calls = [];
  let page = form;
  t.mock.method(globalThis, 'fetch', async (target, opts) => {
    calls.push({ target, ...opts });
    if (opts.method === 'POST') return response('https://example.org/', 0);
    return response(target, 200, target === resultUrl ? result : page);
  });
  const { items: [it] } = await checkCms(ctx, [entry]);
  assert.deepEqual(calls.map((c) => [c.method, c.target]), [['GET', url], ['POST', url], ['GET', resultUrl]]);
  assert.equal(calls[1].redirect, 'manual');
  assert.equal(calls[2].redirect, 'error');
  assert.deepEqual(Object.fromEntries(calls[1].body), { PaperNum: '4321', AccessCode: password, Action: 'FindPaper', FindPaperNum: 'Find Paper' });
  assert.equal(it.key, 'cmsworkshops:' + id);
  assert.equal(it.manuscriptId, '4321');
  assert.equal(it.url, url);
  assert.equal(it.submittedAt, parseDate('9/18/2026 5:06:27 PM'));
  assert.equal(it.status, 'Under Review');
  assert.equal(pagePlatform(resultUrl), 'cmsworkshops');
  const summary = pageSummary(doc(form.replace('name="AccessCode"', 'name="AccessCode" value="' + password + '"')), url);
  assert.ok(!JSON.stringify([it, summary]).includes(password));
  for (const bad of [form.replace('FindPaperStatus.asp', 'https://example.org/'), form.replace('method="post"', 'method="get"'), form.replace('AccessCode', 'other')]) {
    page = bad;
    await assert.rejects(checkCms(ctx, [entry]), { code: 'parse-error' });
  }
  assert.equal(calls.filter((c) => c.method === 'POST').length, 1);
});

test('cmsworkshops 错号提示核对，单篇失败保留其他稿，稿号错配和缺状态不报零篇', async (t) => {
  const { checkCms } = await import('../adapters/cmsworkshops.js');
  const bad = { id: 'ICASSP2027|9876', password };
  let page = result;
  t.mock.method(globalThis, 'fetch', async (target, opts) => {
    const submission = target.includes('FOCAPOCPC2027');
    if (!opts.body) return response(target, 200, submission ? form.replace('Find Paper', 'Find Submission') : form);
    if (submission) assert.equal(opts.body.get('FindPaperNum'), 'Find Submission');
    return opts.body.get('PaperNum') === '9876' ? response(target, 500, wrong) : response(target, 200, page);
  });
  await assert.rejects(checkCms(ctx, [bad]), { code: 'need-credential' });
  const { items, warnings } = await checkCms(ctx, [bad, entry, { id: 'FOCAPOCPC2027|4321', password }]);
  assert.deepEqual(items.map((it) => it.key), ['cmsworkshops:' + id, 'cmsworkshops:FOCAPOCPC2027|4321']);
  assert.equal(warnings.length, 1);
  assert.ok(!JSON.stringify([items, warnings]).includes(password));
  const report = await buildReport({ adapters: [{ id: 'cmsworkshops' }], settings: {}, items: { [items[0].key]: items[0] },
    platforms: { cmsworkshops: { status: 'partial', message: warnings[0] } } });
  assert.doesNotMatch(report.platforms.cmsworkshops.message, /9876/);
  assert.doesNotMatch(JSON.stringify(report), /synthetic/i);
  for (page of [form, result.replace('4321', '6789'), result.replace('Paper Status', 'Other')])
    await assert.rejects(checkCms(ctx, [entry]), { code: 'parse-error' });
  const wrongConference = async (target, opts) => opts.form
    ? { ok: true, status: 200, url: resultUrl.replace('ICASSP2027', 'ICASSP2026'), text: result }
    : { ok: true, status: 200, url: target, text: form };
  await assert.rejects(checkCms({ ...ctx, request: wrongConference }, [entry]), { code: 'parse-error' });
  await assert.rejects(checkCms({ ...ctx, request: async () => { throw new Error(password); } }, [entry]),
    (e) => e.code === 'error' && !e.message.includes(password));
});

test('cmsworkshops 先授权再加密保存，错号暂停查询，重新添加可改密，撤权后仍能逐篇删除', async (t) => {
  const { default: cms } = await import('../adapters/cmsworkshops.js');
  const kind = cms.id;
  const save = (msg) => saveTracking(kind, msg, { alive: () => true, invalidate: () => {} });
  const add = (text, password) => save({ text, password, append: true });
  let granted = false, posts = 0;
  t.mock.method(chrome.permissions, 'contains', async ({ origins }) => granted && origins.join() === 'https://cmsworkshops.com/*');
  t.mock.method(globalThis, 'fetch', async (target, opts) => {
    if (!opts.body) return response(target, 200, form);
    posts++;
    return opts.body.get('AccessCode') === password ? response(target, 200, result) : response(target, 500, wrong);
  });
  await assert.rejects(add(id, password), { code: 'permission' });
  assert.equal((await add(id, '')).ok, false);
  granted = true;
  await add(url + ' 4321', 'synthetic-wrong');
  for (let i = 0; i < 2; i++) await assert.rejects(cms.run(ctx), { code: 'need-credential' });
  assert.equal(posts, 1);
  assert.equal((await add(id, password)).count, 0);
  await add('ICASSP2026 4321', password);
  const { items } = await cms.run(ctx);
  assert.deepEqual(items.map((it) => it.venue), ['ICASSP 2027', 'ICASSP 2026']);
  local.items = Object.fromEntries(items.map((it) => [it.key, it]));
  const { lines } = await trackingLines(kind);
  assert.deepEqual(lines, ['ICASSP2027 4321', 'ICASSP2026 4321']);
  assert.ok(!JSON.stringify([local, lines]).includes(password));
  granted = false;
  await save({ text: lines[0], before: lines });
  assert.deepEqual(await getTrackIds(kind), [entry]);
  assert.deepEqual(Object.keys(local.items), ['cmsworkshops:' + id]);
  await save({ text: '', before: [lines[0]] });
  assert.equal(await cms.enabled(), false);
  assert.deepEqual(local.items, {});
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { response } from './helpers/fake.mjs';
import { EXTRACTORS } from '../lib/extract.js';
import { request } from '../lib/http.js';
import { platformOrigins } from '../lib/hosts.js';
import { parseDate, stageOf } from '../lib/normalize.js';
import { buildReport, pageSummary } from '../lib/report.js';
import { cleanVault, mergeVault } from '../lib/backup.js';
import { parseIds } from '../lib/tracking.js';

const url = 'https://review.ieice.org/index_e.aspx';
const id = '2026XYZ1234';
const password = 'test+only|&=?';
const entry = { id, password };
const hidden = { __EVENTTARGET: '', __EVENTARGUMENT: '', __VIEWSTATE: '+abc/=', __VIEWSTATEGENERATOR: 'ABC', __EVENTVALIDATION: 'xyz/+', TransInfo: 'state' };
const form = '<form>' + Object.entries(hidden).map(([k, v]) => '<input type=hidden name="' + k + '" value="' + v + '">').join('') +
  '<input name=txtPaperId><input type=password name=txtPaperPass><input type=submit name=btnGo value=CHECK></form>';
const row = (k, v) => '<tr><td><div id=status>' + k + ':</div></td><td><div id=status>' + v + '</div></td></tr>';
const result = '<table id=tblPaperInfo>' + row('Submission Date', '2026/04/03') + row('Paper ID Number', id) +
  row('Paper Title', 'Synthetic example') + row('Current Status', '<span>Under 1st Evaluation</span>') +
  row('Status Date', '2026-04-10') + '</table><table>' + row('Status', 'Review completed') + '</table>';
const wrong = '<div id=errdisp>Error!<br>* Not found - Manuscript ID.</div>' + form;
const doc = (html) => parseHTML('<html><body>' + html + '</body></html>').document;
const extract = (name, html) => EXTRACTORS[name](doc(html));

test('IEICE 只取稿件信息表的标签值，状态日期与投稿日期分开', () => {
  assert.deepEqual(extract('ieicePage', result), {
    manuscriptId: id, title: 'Synthetic example', status: 'Under 1st Evaluation',
    submittedAt: parseDate('2026-04-03'), updatedAt: parseDate('2026-04-10'),
  });
  assert.ok(extract('ieicePage', wrong).rejected);
});

test('IEICE 条件接收须修稿，未知决定不靠关键词猜', () => {
  for (const [status, stage] of Object.entries({
    'Receipt of the manuscript': 'submitted', 'Under 1st Evaluation': 'reviewing', 'Review is underway': 'reviewing', 'Under Review': 'reviewing',
    'The 1st Review Reports have been completed': 'deciding', 'Review completed': 'deciding',
    'Conditional acceptance': 'revision', 'Conditionally accepted': 'revision', Acceptance: 'accepted',
    Rejection: 'rejected', 'Comments from IEICE Editorial Committee': 'unknown', 'Acceptance pending': 'unknown',
  })) assert.equal(stageOf(status, null, 'ieice'), stage, status);
});

test('IEICE 稿号大小写归一，凭据恢复按稿号去重，保留本机密码', () => {
  assert.deepEqual(parseIds('ieice', ' 2026xyz1234 '), [id]);
  assert.deepEqual(parseIds('ieice', 'bad'), []);
  const b = cleanVault({ track: { ieice: [entry, { id, password: '' }, { id: 'bad', password }] } });
  assert.deepEqual(b.track.ieice, [entry]);
  const local = { track: { ieice: [{ id, password: 'local' }] } };
  assert.deepEqual(mergeVault(local, b).vault.track, local.track);
});

test('IEICE 只向固定地址回发表单，错误稿号提示核对，报告和记录没有密码', async (t) => {
  const { checkIeice, default: ieice } = await import('../adapters/ieice.js');
  assert.deepEqual(platformOrigins('ieice'), ['https://review.ieice.org/*']);
  t.mock.method(chrome.permissions, 'contains', async () => false);
  const ctx = { extract, request, alive: () => true };
  await assert.rejects(ieice.run(ctx), { code: 'need-credential' });
  let page = wrong;
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (target, opts) => {
    calls.push({ target, ...opts });
    if (opts.method === 'GET') return response(target, 200, form);
    return response(target, 200, opts.body.get('txtPaperId') === id ? page : wrong);
  });
  await assert.rejects(checkIeice(ctx, [entry]), { code: 'need-credential', message: /稿件号或密码/ });
  assert.deepEqual(calls.map((c) => [c.target, c.method]), [[url, 'GET'], [url, 'POST']]);
  assert.equal(calls[1].redirect, 'error');
  assert.deepEqual(Object.fromEntries(calls[1].body), { ...hidden, txtPaperId: id, txtPaperPass: password, btnGo: 'CHECK' });
  page = result;
  const { items: [it], warnings } = await checkIeice(ctx, [entry, { id: '2026XYZ1111', password }]);
  assert.equal(it.key, 'ieice:' + id);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /2026XYZ1111.*稿件号或密码/);
  chrome.runtime = { getManifest: () => ({ version: '1' }) };
  chrome.storage = { local: { get: async () => ({ logs: [{ source: 'IEICE', msg: warnings[0] }] }) } };
  const report = await buildReport({ adapters: [ieice], items: { [it.key]: it }, settings: {},
    platforms: { ieice: { status: 'partial', message: warnings[0] } } }, [pageSummary(doc(form.replace('type=password', 'type=password value="' + password + '"')), url)]);
  assert.equal(report.manuscripts.length, 1);
  assert.ok(!JSON.stringify([report, it, warnings]).includes(password));
  for (const invalid of [result.replace(id, '2026XYZ0000'), result.replace('Under 1st Evaluation', ''), form]) {
    page = invalid;
    await assert.rejects(checkIeice(ctx, [entry]), { code: 'parse-error' });
  }
  const fail = async () => { throw new Error(password); };
  await assert.rejects(checkIeice({ ...ctx, request: fail }, [entry]), (e) => e.code === 'error' && !e.message.includes(password));
});

test('IEICE 全部失败优先提示核对密码，遇到拦截或取消就停止其余查询', async () => {
  const { checkIeice } = await import('../adapters/ieice.js');
  let calls = 0;
  const request = async (_, opts) => ({ text: ++calls === 1 ? '' : opts ? wrong : form });
  await assert.rejects(checkIeice({ extract, request, alive: () => true }, [entry, entry]), { code: 'need-credential' });
  for (const code of ['blocked', 'cancelled']) {
    calls = 0;
    const error = Object.assign(new Error(code), { code });
    const ctx = { request: async () => { calls++; throw error; }, alive: () => code !== 'cancelled' };
    await assert.rejects(checkIeice(ctx, [entry, entry]), e => e === error);
    assert.equal(calls, 1);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import './helpers/fake.mjs';
import ams, { checkAms, editFlowLink } from '../adapters/ams.js';
import { trackRef } from '../adapters/elsevier.js';
import { EXTRACTORS } from '../lib/extract.js';
import { parseIds } from '../lib/tracking.js';
import { MSTRACK, platformOrigins } from '../lib/hosts.js';
import { parseDate, stageOf } from '../lib/normalize.js';
import { cleanVault, newItems } from '../lib/backup.js';
import { buildReport, pagePlatform, pageSummary, submissionUrl } from '../lib/report.js';

const link = 'https://ams.msp.org/author.php?j=proc&key=privateKey';
const pair = 'customerA|ART-123';
const doc = (body) => parseHTML('<html><body>' + body + '</body></html>').document;
function context(...pages) {
  const calls = [], state = {};
  return {
    calls, state, alive: () => true, setState: (patch) => Object.assign(state, patch),
    extract: (name, html, url) => EXTRACTORS[name](doc(html), url),
    request: async (url, opts) => {
      calls.push({ url, ...opts });
      const page = pages.shift();
      if (page instanceof Error) throw page;
      return { url, ok: true, status: 200, ...page };
    },
  };
}

test('AMS 只收本站的专属链接和成对编号，去重，恢复时同样校验', () => {
  for (const bad of ['http://ams.msp.org/?key=abc', 'https://ams.msp.org.invalid/?key=abc',
    'https://user@ams.msp.org/?key=secret', 'https://ams.msp.org/submit_new.php?j=proc',
    'https://ams.msp.org/login.php?next=abc', 'https://ams.msp.org/?j=mcom', MSTRACK])
    assert.equal(editFlowLink(bad), null);
  assert.equal(editFlowLink(link + '#section'), link);
  assert.deepEqual(parseIds('ams', [link, 'customerA ART-123', pair, link].join('\n')), [link, pair]);
  const restored = cleanVault({ track: { ams: [link, pair, 'https://evil.invalid/?key=bad'] } });
  assert.deepEqual(restored.track.ams, [link, pair]);
});

test('AMS 两站均为可选权限，缺权限不发请求', async (t) => {
  const origins = ['https://ams.msp.org/*', 'https://www.ams.org/*'];
  assert.deepEqual(platformOrigins('ams'), origins);
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url)));
  assert.ok(origins.every((x) => !manifest.host_permissions.includes(x)));
  t.mock.method(chrome.permissions, 'contains', async (req) => {
    assert.deepEqual(req.origins, origins);
    return false;
  });
  const ctx = context();
  await assert.rejects(ams.run(ctx), { code: 'need-credential' });
  assert.equal(ctx.calls.length, 0);
});

test('EditFlow 纵向标签和表格读出稿件，普通记录只用摘要关联链接', async () => {
  const ctx = context({ text: '<dl><dt>Manuscript</dt><dd>M-23</dd><dt>Title:</dt><dd>On examples</dd></dl>' +
    '<p><strong>Journal:</strong> Demo</p><p>Submitted: 2026-01-23</p>' +
    '<table><tr><th>Status</th><td>Awaiting Referee Assignment</td></tr></table>' });
  const { items: [it] } = await checkAms(ctx, [link]);
  assert.equal(ctx.calls[0].url, link);
  assert.equal(it.trackRef, await trackRef(link));
  assert.equal(it.manuscriptId, 'M-23');
  assert.equal(it.title, 'On examples');
  assert.equal(it.venue, 'Demo');
  assert.equal(it.submittedAt, parseDate('2026-01-23'));
  assert.equal(stageOf(it.status), 'editor');
  const restored = newItems({}, { [it.key]: { ...it, url: link } }, new Set(['ams']));
  assert.equal(restored[it.key].trackRef, it.trackRef);
  assert.doesNotMatch(JSON.stringify([it, restored]), /privateKey|ams\.msp\.org/);
});

test('生产进度沿用原表单的方法、地址和按钮，支持表头、决定和日期', async () => {
  const form = '<form method="post" action="lookup"><input name=customer_code><input name=manid>' +
    '<input type=hidden name=ticket value=once><input type=submit name=track value="Track Article"></form>';
  const ctx = context({ text: form }, { text: '<table><tr><th>Article ID</th><th>Title</th><th>Decision</th><th>Decision Date</th></tr>' +
    '<tr><td>ART-123</td><td>Example</td><td>Accepted</td><td>2026-02-12</td></tr></table>' });
  const { items: [it] } = await checkAms(ctx, [pair]);
  assert.equal(ctx.calls[0].url, MSTRACK);
  assert.equal(ctx.calls[1].url, MSTRACK + 'lookup');
  assert.equal(ctx.calls[1].redirect, 'error');
  assert.deepEqual(Object.fromEntries(ctx.calls[1].form), { customer_code: 'customerA', manid: 'ART-123', ticket: 'once', track: 'Track Article' });
  assert.equal(it.status, 'Accepted');
  assert.equal(it.decidedAt, parseDate('2026-02-12'));
  assert.equal(it.manuscriptId, 'ART-123');
  assert.doesNotMatch(JSON.stringify(it), /customerA|once/);
  const get = context({ text: form.replace('post', 'get') }, { text: '<p>Production Status: Proofs</p>' });
  assert.equal((await checkAms(get, [pair])).items[0].status, 'Proofs');
  assert.equal(new URL(get.calls[1].url).searchParams.get('customer_code'), 'customerA');
  const other = context({ text: form.replace('lookup', 'https://example.invalid/') });
  await assert.rejects(checkAms(other, [pair]), { code: 'parse-error' });
  assert.equal(other.calls.length, 1);
});

test('AMS 链接失效、404 和登录页提示重开邮件，部分失败仍返回其余稿件', async () => {
  for (const page of [{ status: 404, ok: false }, { text: '<p>This link has expired</p>' },
    { url: 'https://ams.msp.org/login.php', text: '' }, { text: '<input type=password>' }])
    await assert.rejects(checkAms(context(page), [link]), { code: 'link-expired', message: /重新打开.*邮件/ });
  const ctx = context({ text: 'Invalid link' }, { text: '<p>Status: Under Review</p>' }, new Error(link));
  const result = await checkAms(ctx, [link, link + 'b', link + 'c']);
  assert.equal(result.items.length, 1);
  assert.equal(result.warnings.length, 2);
  assert.doesNotMatch(JSON.stringify(result), /privateKey/);
});

test('AMS 读不出时保留标签骨架，报告、反馈网址和日志都不带路径或参数密钥', async () => {
  const url = 'https://ams.msp.org/author/privatePathKey';
  const html = '<section id="privateKey"><table><tr><th>privatePathKey</th></tr></table><a href="' + link + '">privateKey</a></section>';
  const ctx = context({ text: html });
  await assert.rejects(checkAms(ctx, [url]), { code: 'parse-error' });
  assert.match(ctx.state.failure.outline, /section[\s\S]*table/);
  assert.equal(pagePlatform(url), 'ams');
  assert.equal(pagePlatform(MSTRACK), 'ams');
  assert.equal(submissionUrl(url), 'https://ams.msp.org/');
  chrome.runtime = { getManifest: () => ({ version: '1' }) };
  chrome.storage = { local: { get: async () => ({ 'state:ams': ctx.state, logs: [{ source: 'AMS', msg: link + ' ' + url }] }) } };
  const report = await buildReport({ adapters: [ams], items: {}, settings: {}, platforms: { ams: { status: 'parse-error' } } },
    [pageSummary(doc(html), url), pageSummary(doc(html), MSTRACK + '?customer_code=customerA')]);
  assert.match(report.platforms.ams.failure.outline, /section/);
  assert.doesNotMatch(JSON.stringify([report, ctx.state]), /privatePathKey|privateKey|customerA/);
});

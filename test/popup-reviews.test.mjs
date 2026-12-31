import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import { stored } from './helpers/background.mjs';
import { setLang } from '../lib/i18n.js';

const front = 'myfrontiers.frontiersin.org', mdpi = 'susy.mdpi.com';
const html = readFileSync(new URL('../ui/popup.html', import.meta.url), 'utf8');
const empty = { at: Date.now(), tasks: [] };
const old = { at: Date.now() - 7200000, tasks: [{ id: 'OLD', journal: 'Example', url: 'https://' + front, invited: true }] };

async function popup(t, reviews, { language = 'zh', success = false, broken = false } = {}) {
  setLang(language);
  globalThis.document = parseHTML(html).document;
  globalThis.IntersectionObserver = class { disconnect() {} };
  globalThis.matchMedia = () => ({ matches: true });
  const state = {
    items: {}, adapters: [], running: [], web: [], creds: { creds: {} }, settings: { reviews: true },
    sessions: { frontiers: {}, mdpi: {} },
    platforms: { frontiers: { status: 'ok', reviewChecks: { [front]: success } }, mdpi: { reviewChecks: { [mdpi]: true } } },
  };
  stored.reviews = reviews;
  chrome.runtime.sendMessage = async () => state;
  if (broken) chrome.storage.local.get = async () => { throw new Error('synthetic'); };
  await import('../ui/popup.js?' + encodeURIComponent(t.name));
  await new Promise(setImmediate);
  return document.querySelector('#reviews').textContent.trim().replace(/\s+/g, ' ');
}

test('审稿小窗首次失败和另一来源确认空列表不能合报零篇', async t => {
  assert.equal(await popup(t, { [mdpi]: empty }), '审稿任务未更新');
});
test('审稿小窗保留旧任务并标明失败来源和上次更新时间', async t => {
  const text = await popup(t, { [front]: old, [mdpi]: empty });
  assert.match(text, /审稿任务未更新/);
  assert.match(text, /Frontiers.*上次更新于2 小时前/);
  assert.match(text, /OLD/);
});
test('审稿小窗上次为空但本轮失败也要提醒', async t => {
  assert.equal(await popup(t, { [front]: empty, [mdpi]: empty }, { language: 'en' }), 'Review tasks could not be refreshed');
});
test('审稿小窗全部来源确认空列表才报空', async t => {
  assert.equal(await popup(t, { [front]: empty, [mdpi]: empty }, { success: true }), '暂无审稿任务');
});
test('审稿小窗读取缓存失败显示扩展读取错误', async t => {
  const text = await popup(t, {}, { broken: true });
  assert.match(text, /读取不到扩展数据/);
  assert.doesNotMatch(text, /暂无审稿任务/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseHTML } from 'linkedom';
import { buildReport } from '../lib/report.js';
import { browserHelp, reviewLink, STORE_REVIEW } from '../lib/distribution.js';
import * as overlay from '../scripts/firefox/distribution.js';

test('跨商店安装时评分跟随商店，固定按钮和后台设置跟随浏览器', () => {
  const ua = 'Chrome/150 Edg/150';
  const review = reviewLink('https://clients2.google.com/service/update2/crx', ua);
  assert.equal(review.url, STORE_REVIEW.chrome);
  assert.equal(review.icon, 'browsers/chrome.svg');
  assert.match(review.label[1], /Chrome/);
  assert.equal(browserHelp(ua).settingsUrl, 'edge://settings/system');
  assert.equal(browserHelp(ua).toolbar[0], 'eye');
  assert.equal(browserHelp('Chrome/150').toolbar[0], 'pin');
  assert.equal(browserHelp('Chrome/150').settingsUrl, 'chrome://settings/system');
});

test('官网双语说明浏览器后台查询、ScholarOne 补查和 Elsevier 中国手动更新', () => {
  const { document } = parseHTML(readFileSync(new URL('../site/index.html', import.meta.url), 'utf8'));
  const questions = [...document.querySelectorAll('#faq details')];
  for (const lang of ['zh', 'en']) {
    const answer = topic => questions.find(q => q.querySelector('summary').textContent.includes(topic))
      .querySelector(`p[data-l="${lang}"]`).textContent;
    const browser = answer('一直开着');
    assert.match(browser, lang === 'zh' ? /Edge 和 Chrome.*设置 → 后台查询.*打开设置.*后台运行/ : /Edge and Chrome.*Settings → Background checks.*Open settings.*background apps/);
    assert.match(browser, lang === 'zh' ? /保持 Firefox 运行/ : /keep Firefox running/i);
    const s1 = answer('会影响');
    assert.match(s1, lang === 'zh' ? /关闭或离开.*补查/ : /close or leave/);
    assert.doesNotMatch(s1, /10 分钟|10 minutes/);
    const testing = document.querySelector(`#support .tiers [data-l="${lang}"]`).textContent;
    assert.match(testing, lang === 'zh' ? /Elsevier 中国稿件查询（需手动查询）/ : /Elsevier China manuscript lookup \(manual updates only\)/);
  }
});

// 和打包脚本一样替换发行信息，直接检查序列化后的反馈载荷。
async function firefoxReport(t) {
  const dir = mkdtempSync(join(tmpdir(), 'tracker-report-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = new URL('../', import.meta.url);
  const { files } = JSON.parse(readFileSync(new URL('scripts/firefox/overlay.json', root)));
  cpSync(new URL('package.json', root), join(dir, 'package.json'));
  for (const folder of ['lib', 'adapters']) cpSync(new URL(folder, root), join(dir, folder), { recursive: true });
  cpSync(new URL(files['lib/distribution.js'], root), join(dir, 'lib/distribution.js'));
  return (await import(pathToFileURL(join(dir, 'lib/report.js')))).buildReport;
}

function environment(t, userAgent) {
  t.mock.getter(globalThis, 'navigator', () => ({ userAgent, language: 'en-US' }));
  globalThis.chrome = { runtime: { getManifest: () => ({ version: '1' }) }, storage: { local: { get: async () => ({}) } } };
  t.after(() => { delete globalThis.chrome; });
  return { settings: {}, adapters: [], platforms: {}, items: {} };
}

for (const include of [true, false]) {
  test(`Firefox 反馈只带名称和主版本（${include ? '附诊断' : '不附诊断'}）`, async t => {
    const state = environment(t, 'Mozilla/5.0 (Linux; PrivateDevice) Gecko/20100101 Firefox/140.4');
    const report = await firefoxReport(t);
    const check = async expected => {
      const payload = JSON.stringify(await report(state, [], { include }));
      const data = JSON.parse(payload);
      assert.equal(data.browser, expected);
      assert.equal('logs' in data, include);
      assert.doesNotMatch(payload, /Mozilla|PrivateDevice|Gecko|140\.4|141\.2|private-build/);
    };
    await check('Firefox/140');
    chrome.runtime.getBrowserInfo = async () => ({ name: 'Firefox', version: '141.2.1', buildID: 'private-build' });
    await check('Firefox/141');
    chrome.runtime.getBrowserInfo = async () => { throw Error('unavailable'); };
    await check('Firefox/140');
  });
}

test('Chrome 和 Edge 反馈保留原标识，只取主版本', async t => {
  const state = environment(t, 'Chrome/150.0.1 Edg/149.3');
  assert.equal((await buildReport(state)).browser, 'Edg/149');
  t.mock.getter(globalThis, 'navigator', () => ({ userAgent: 'Chrome/150.0.1' }));
  assert.equal((await buildReport(state)).browser, 'Chrome/150');
});

test('没有 update_url 的商店包与临时安装按安装来源区分', async t => {
  const getSelf = t.mock.fn(async () => ({ installType: 'normal' }));
  globalThis.chrome = { management: { getSelf } };
  t.after(() => { delete globalThis.chrome; });
  assert.equal(await overlay.isDev(false), false);
  assert.equal(await overlay.isDev(true), true);
  assert.equal(getSelf.mock.callCount(), 0);
  assert.equal(await overlay.isDev(), false);
  getSelf.mock.mockImplementation(async () => ({ installType: 'development' }));
  assert.equal(await overlay.isDev(), true);
  assert.equal(overlay.browserHelp().settingsUrl, null);
  assert.ok(overlay.browserHelp().pinInstructions.every(Boolean));
  assert.equal(overlay.reviewLink().url, overlay.STORE_REVIEW[overlay.storeOf()]);
});

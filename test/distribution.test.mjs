import test from 'node:test';
import assert from 'node:assert/strict';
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

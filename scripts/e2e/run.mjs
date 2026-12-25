// npm run e2e -- "return await sw.evaluate(() => chrome.runtime.getManifest().version)"
// npm run deploy && npm run e2e:reload
import { chromium } from 'playwright-core';

const EXT = 'dohmncmimffpejlgnfellofohdnngppm';
const arg = process.argv[2];
if (!arg) {
  console.error('用法：npm run e2e -- "<脚本>"  或  npm run e2e:reload');
  process.exit(2);
}

const browser = await chromium.connectOverCDP('http://127.0.0.1:9222', { noDefaults: true });
const ctx = browser.contexts()[0];
let page;
try {
  if (arg === '--reload') {
    page = await ctx.newPage();
    await page.goto('chrome://extensions/');
    const error = await page.evaluate((id) => chrome.developerPrivate.reload(id, { failQuietly: false }), EXT);
    if (error) throw new Error(error.error);
    // reload 返回时扩展可能还处于临时禁用状态。
    const version = await page.waitForFunction(async (id) => {
      const dev = await chrome.developerPrivate.getExtensionInfo(id);
      return dev.state === 'ENABLED' && dev.version;
    }, EXT);
    console.log(`开发版 mituan-dev 已重新加载（${await version.jsonValue()}）`);
  } else {
    const isWorker = (w) => w.url().startsWith(`chrome-extension://${EXT}/`);
    let sw = ctx.serviceWorkers().find(isWorker);
    if (!sw && /\bsw\b/.test(arg)) {
      // 打开扩展页唤醒空闲的后台。
      page = await ctx.newPage();
      await page.goto(`chrome-extension://${EXT}/ui/options.html#accounts`);
      sw = ctx.serviceWorkers().find(isWorker) || await ctx.waitForEvent('serviceworker', isWorker);
    }
    const fn = new Function('ctx', 'sw', 'EXT', `return (async () => { ${arg} })()`);
    const out = await fn(ctx, sw, EXT);
    if (out !== undefined) console.log(typeof out === 'string' ? out : JSON.stringify(out, null, 1));
  }
} finally {
  await page?.close();
}
// CDP 会让进程保持运行，等输出写完再退出。
process.stdout.write('', () => process.exit());

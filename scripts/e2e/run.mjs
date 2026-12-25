// 在小谜团专用 Windows Chrome 里执行脚本。只用自己开的标签页，不关浏览器。
//   ctx  已加载开发版的 Playwright BrowserContext
//   sw   扩展的 service worker：sw.evaluate(() => tracker.runPlatform('wiley'))，
//        后台页面暴露了 globalThis.tracker（runPlatform、request、extract…），结果读 chrome.storage.local
//   EXT  扩展 ID（由 manifest.json 的 key 决定）
// 用法：npm run e2e -- "return await sw.evaluate(() => chrome.runtime.getManifest().version)"
//       npm run deploy && npm run e2e:reload
import { chromium } from 'playwright-core';

const EXT = 'dohmncmimffpejlgnfellofohdnngppm';
const arg = process.argv[2];
if (!arg) {
  console.error('用法：npm run e2e -- "<脚本>"  或  npm run e2e:reload');
  process.exit(2);
}

async function reload(page) {
  await page.goto('chrome://extensions/');
  await page.evaluate(async (id) => {
    const api = chrome.developerPrivate;
    const dev = await api.getExtensionInfo(id);
    if (dev.location !== 'UNPACKED' || !dev.path.endsWith('\\Extensions\\mituan-dev')) {
      throw new Error('请确认专用 Chrome 已加载 Extensions\\mituan-dev 开发版');
    }
    const error = await api.reload(id, { failQuietly: false });
    if (error) throw new Error(error.error);
  }, EXT);
  // reload 返回时扩展可能还处于临时禁用状态。
  const version = await page.waitForFunction(async (id) => {
    const dev = await chrome.developerPrivate.getExtensionInfo(id);
    return dev.state === 'ENABLED' && dev.version;
  }, EXT, { polling: 100, timeout: 10000 });
  return version.jsonValue();
}

async function run() {
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9222', { noDefaults: true });
  // 新的无痕上下文没有已安装的开发版及其后台。只在已有上下文中新开临时页。
  const ctx = browser.contexts()[0];
  let page;
  try {
    if (arg === '--reload') {
      page = await ctx.newPage();
      return `开发版 mituan-dev 已重新加载（${await reload(page)}）`;
    }
    const isWorker = (w) => w.url().startsWith(`chrome-extension://${EXT}/`);
    let sw = ctx.serviceWorkers().find(isWorker);
    if (!sw && /\bsw\b/.test(arg)) {
      // MV3 的 service worker 空闲后会被停掉，打开扩展页面把它唤醒。
      page = await ctx.newPage();
      await page.goto(`chrome-extension://${EXT}/ui/options.html#accounts`);
      sw = ctx.serviceWorkers().find(isWorker) || await ctx.waitForEvent('serviceworker', { predicate: isWorker, timeout: 10000 });
    }
    const fn = new Function('ctx', 'sw', 'EXT', `return (async () => { ${arg} })()`);
    return await fn(ctx, sw, EXT);
  } finally {
    await page?.close();
    await browser.disconnect?.();
  }
}

// Playwright 没有 disconnect 时 CDP 套接字会持续保活。等输出写完再退出本进程。
try {
  const out = await run();
  if (out === undefined) process.exit(0);
  const text = typeof out === 'string' ? out : JSON.stringify(out, null, 1);
  process.stdout.write(text + '\n', () => process.exit(0));
} catch (error) {
  process.stderr.write((error.stack || error) + '\n', () => process.exit(1));
}

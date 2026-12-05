// 在测试浏览器里执行一段脚本（先 npm run e2e:browser）。脚本里可用：
//   ctx  浏览器上下文（Playwright BrowserContext），ctx.pages() 是打开的标签页
//   sw   扩展的 service worker：sw.evaluate(() => tracker.runPlatform('wiley', { force: true }))，
//        后台页面暴露了 globalThis.tracker（runPlatform、request、extract…），结果读 chrome.storage.local
//   EXT  扩展 ID（由 manifest.json 的 key 决定）
// 用法：npm run e2e -- "return await sw.evaluate(async () => (await chrome.storage.local.get('platforms')).platforms)"
//       npm run e2e -- --reload      重新加载扩展（改完代码后）
import { chromium } from 'playwright-core';

const EXT = 'dohmncmimffpejlgnfellofohdnngppm';
const PORT = process.env.MITUAN_E2E_PORT || 9333;
const arg = process.argv[2];
if (!arg) {
  console.error('用法：npm run e2e -- "<脚本>"  或  npm run e2e -- --reload');
  process.exit(2);
}

const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
const ctx = browser.contexts()[0];
const extPage = async () => {
  const p = ctx.pages().find((x) => x.url().startsWith(`chrome-extension://${EXT}/`)) || (await ctx.newPage());
  if (!p.url().startsWith(`chrome-extension://${EXT}/`)) await p.goto(`chrome-extension://${EXT}/ui/options.html#accounts`);
  return p;
};

try {
  if (arg === '--reload') {
    // 从扩展页面调用 chrome.runtime.reload()：页面随即关闭，不等它返回
    const p = await extPage();
    await p.evaluate(() => setTimeout(() => chrome.runtime.reload(), 100)).catch(() => {});
    await new Promise((r) => setTimeout(r, 3000));
    console.log('扩展已重新加载');
  } else {
    const findSw = () => ctx.serviceWorkers().find((w) => w.url().includes(EXT));
    let sw = findSw();
    if (!sw && /\bsw\b/.test(arg)) {
      // MV3 的 service worker 空闲后会被停掉：打开扩展页面（它会给后台发消息）把它唤醒
      await extPage();
      for (let i = 0; i < 20 && !(sw = findSw()); i++) await new Promise((r) => setTimeout(r, 500));
      if (!sw) throw new Error('扩展的 service worker 没有起来，先运行 npm run e2e:reload');
    }
    const fn = new Function('ctx', 'sw', 'EXT', `return (async () => { ${arg} })()`);
    const out = await fn(ctx, sw, EXT);
    if (out !== undefined) console.log(typeof out === 'string' ? out : JSON.stringify(out, null, 1));
  }
} finally {
  await browser.close(); // 连接方式下只断开 CDP，不关浏览器
}

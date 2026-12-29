import assert from 'node:assert/strict';
import { readDashboard } from '../../../adapters/tandf.js';

// T&F：模拟两个站点的可选权限和看板响应。实际创建工作标签页，借 Playwright 把读取函数送入模拟页。
export async function tandf({ ctx, sw, base, p, send, idle }) {
  const dashboard = 'https://rp.tandfonline.com/dashboard/';
  await ctx.route(dashboard, (route) => route.fulfill({ contentType: 'text/html', body: '<app-submission-list></app-submission-list>' }));
  await p.goto(base + 'popup.html');
  await p.exposeFunction('readMockDashboard', async () => {
    const tab = ctx.pages().find((t) => t.url() === dashboard);
    await tab.evaluate(() => {
      setTimeout(() => {
        document.querySelector('app-submission-list').innerHTML = `<app-submission>
          <label>SUBMISSION</label><span>DEMO-27</span><label>TITLE</label><div>Example paper</div>
          <label>JOURNAL</label><span>Demo Journal</span><label>STATUS</label><span>With Journal Administrator</span>
        </app-submission>`;
      }, 200);
    });
    return tab.evaluate(readDashboard);
  });
  await sw.evaluate((dashboard) => {
    const create = chrome.tabs.create.bind(chrome.tabs);
    const get = chrome.tabs.get.bind(chrome.tabs);
    const execute = chrome.scripting.executeScript.bind(chrome.scripting);
    chrome.tabs.create = async (opts) => {
      const tab = await create(opts);
      if (opts.url === dashboard) {
        globalThis.dashboardTab = tab.id;
        globalThis.dashboardActive = opts.active;
      }
      return tab;
    };
    chrome.tabs.get = async (id) => {
      const tab = await get(id);
      return id === globalThis.dashboardTab ? { ...tab, url: dashboard } : tab;
    };
    chrome.scripting.executeScript = async (opts) => {
      if (opts.target.tabId !== globalThis.dashboardTab) return execute(opts);
      return [{ result: await chrome.runtime.sendMessage({ type: 'mock:' + opts.func.name }) }];
    };
  }, dashboard);
  await p.evaluate(async (url) => {
    chrome.runtime.onMessage.addListener((msg, sender, reply) => {
      if (msg.type !== 'mock:readDashboard') return false;
      globalThis.readMockDashboard().then(reply);
      return true;
    });
    chrome.tabs.query = async () => [{ id: 1, url }];
    chrome.permissions.contains = async () => false;
    globalThis.requests = [];
    chrome.permissions.request = async ({ origins }) => { globalThis.requests.push(origins); return true; };
    await import('./popup.js?mock-tandf');
  }, dashboard);
  await p.click('#hereSession');
  await p.waitForSelector('#here .slim');
  await idle();
  assert.deepEqual(await p.evaluate(() => globalThis.requests), [['https://rp.tandfonline.com/*', 'https://accounts.taylorfrancis.com/*']]);
  const scripts = await sw.evaluate(() => chrome.scripting.getRegisteredContentScripts());
  assert.ok(scripts.some((s) => s.js.includes('content/login.js') && s.matches.includes('https://accounts.taylorfrancis.com/*')));
  assert.equal(await sw.evaluate(() => globalThis.dashboardActive), false);
  const tf = await send('state');
  assert.equal(tf.platforms.tandf.status, 'ok', tf.platforms.tandf.message);
  const paper = tf.items['tandf:DEMO-27'];
  assert.equal(paper.venue, 'Demo Journal');
  assert.equal(paper.title, 'Example paper');
  assert.equal(paper.status, 'With Journal Administrator');
  assert.equal(paper.url, dashboard);
  assert.ok(!ctx.pages().some((tab) => tab.url() === dashboard));
  console.log('✓ T&F 弹窗连接、同时申请两站权限、后台标签页等卡片渲染、保存稿件并关闭标签页');
}

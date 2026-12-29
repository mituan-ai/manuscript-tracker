import assert from 'node:assert/strict';
import { readNotes } from '../../../adapters/openreview.js';

// OpenReview：模拟权限和脚本注入。由工作标签页带会话发请求，接口完全在本地响应。
export async function openReview({ ctx, sw, base, p, send, idle }) {
  const orHome = 'https://openreview.net/';
  const orProfile = '~Demo_Author1';
  const orQueries = [];
  await ctx.route(orHome, (route) => route.fulfill({ contentType: 'text/html', body: '<main>OpenReview</main>' }));
  await ctx.route(/^https:\/\/api2\.openreview\.net\/notes\?/, async (route) => {
    orQueries.push(new URL(route.request().url()).searchParams.get('content.authorids'));
    await route.fulfill({
      headers: { 'Access-Control-Allow-Origin': 'https://openreview.net', 'Access-Control-Allow-Credentials': 'true' },
      json: { notes: [{
        id: 'demo-note', number: 42, invitations: ['Demo.cc/2026/Conference/-/Submission'],
        content: { title: { value: 'Demo submission' }, venue: { value: 'Demo 2026 Poster' } },
        cdate: 1735000000000, tmdate: 1765000000000,
      }] },
    });
  });
  await p.goto(base + 'popup.html');
  await p.exposeFunction('readMockNotes', (args) => ctx.pages().find((tab) => tab.url() === orHome).evaluate(readNotes, args));
  await sw.evaluate(({ orHome, orProfile }) => {
    const create = chrome.tabs.create.bind(chrome.tabs);
    const get = chrome.tabs.get.bind(chrome.tabs);
    const execute = chrome.scripting.executeScript.bind(chrome.scripting);
    const cookie = chrome.cookies.get.bind(chrome.cookies);
    chrome.cookies.get = (opts) => opts.name === 'openreview.user' && opts.url === orHome
      ? Promise.resolve({ value: encodeURIComponent(JSON.stringify({ profile: { id: orProfile } })) }) : cookie(opts);
    chrome.tabs.create = async (opts) => {
      const tab = await create(opts);
      if (opts.url === orHome) {
        globalThis.orTab = tab.id;
        globalThis.orActive = opts.active;
      }
      return tab;
    };
    chrome.tabs.get = async (id) => {
      const tab = await get(id);
      return id === globalThis.orTab ? { ...tab, url: orHome } : tab;
    };
    chrome.scripting.executeScript = async (opts) => {
      if (opts.target.tabId !== globalThis.orTab) return execute(opts);
      return [{ result: await chrome.runtime.sendMessage({ type: 'mock:' + opts.func.name, args: opts.args[0] }) }];
    };
  }, { orHome, orProfile });
  await p.evaluate(async (url) => {
    chrome.runtime.onMessage.addListener((msg, sender, reply) => {
      if (msg.type !== 'mock:readNotes') return false;
      globalThis.readMockNotes(msg.args).then(reply);
      return true;
    });
    chrome.tabs.query = async () => [{ id: 1, url }];
    chrome.permissions.contains = async () => false;
    chrome.scripting.executeScript = async () => [];
    globalThis.requests = [];
    chrome.permissions.request = async ({ origins }) => { globalThis.requests.push(origins); return true; };
    await import('./popup.js?mock-openreview');
  }, orHome);
  await p.click('#hereSession');
  await p.waitForSelector('#here .slim');
  await idle();
  assert.deepEqual(await p.evaluate(() => globalThis.requests), [['https://api2.openreview.net/*', 'https://openreview.net/*']]);
  assert.equal(await sw.evaluate(() => globalThis.orActive), false);
  const orState = await send('state');
  assert.equal(orState.platforms.openreview.status, 'ok', orState.platforms.openreview.message);
  assert.deepEqual(orQueries, [orProfile]);
  assert.equal(orState.items['openreview:demo-note'].manuscriptId, 'Demo 2026 #42');
  assert.equal(orState.items['openreview:demo-note'].status, 'Demo 2026 Poster');
  assert.ok(!ctx.pages().some((tab) => tab.url() === orHome));
  console.log('✓ OpenReview 弹窗一次授权两站、后台标签页按作者查询、保存 1 篇投稿并关闭标签页');
}

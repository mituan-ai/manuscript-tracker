import assert from 'node:assert/strict';

// NESTOR：后台没有会话而标签页已有登录。模拟可选权限和脚本消息，真实走弹窗、标签页、解析和入库。
export async function nestor({ ctx, sw, base, p, send, idle }) {
  const nestor = 'https://nestor.aanda.org';
  const board = nestor + '/demo/dashboard';
  const cards = ['To-do list', 'In progress', 'Finished'].map((name, i) =>
    '<div class="card"><div class="card-header"><h4>' + name + '</h4></div><ul class="list-group"><li>' +
    (i === 1 ? '<a href="/demo/article/51">Example</a><span class="status">Under review</span>' : '<i>No article</i>') + '</li></ul></div>');
  cards[0] = cards[0].replace('<i>No article</i>', '<div class="article-reference"><span>Reference pending</span> — <span>Article in preparation</span></div>');
  await ctx.route(board, (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: cards.join('') }));
  await sw.evaluate(({ board, nestor }) => {
    const create = chrome.tabs.create;
    const get = chrome.tabs.get;
    const send = chrome.tabs.sendMessage.bind(chrome.tabs);
    const fetch = globalThis.fetch;
    globalThis.nestorRequests = [];
    globalThis.fetch = async (url) => {
      if (!url.startsWith(nestor)) return fetch(url);
      globalThis.nestorRequests.push(url);
      return Object.defineProperty(new Response('<form></form>'), 'url', { value: nestor + '/login/demo' });
    };
    chrome.tabs.create = async (opts) => {
      const tab = await create(opts);
      if (opts.url === board) {
        globalThis.nestorTab = tab.id;
        globalThis.nestorActive = opts.active;
      }
      return tab;
    };
    chrome.tabs.get = async (id) => {
      const tab = await get(id);
      return id === globalThis.nestorTab ? { ...tab, url: board } : tab;
    };
    chrome.tabs.sendMessage = (id, msg) => id === globalThis.nestorTab && msg.type === 'tracker:html'
      ? chrome.runtime.sendMessage({ type: 'mock:nestor' }) : send(id, msg);
  }, { board, nestor });
  await p.goto(base + 'popup.html');
  await p.exposeFunction('nestorPage', async () => {
    const tab = ctx.pages().find((t) => t.url() === board);
    return { html: await tab.content(), url: tab.url() };
  });
  await p.evaluate(async (url) => {
    chrome.runtime.onMessage.addListener((msg, sender, reply) => {
      if (msg.type !== 'mock:nestor') return false;
      globalThis.nestorPage().then(reply);
      return true;
    });
    chrome.tabs.query = async () => [{ id: 1, url }];
    chrome.permissions.contains = async () => false;
    globalThis.requests = [];
    chrome.permissions.request = async ({ origins }) => { globalThis.requests.push(origins); return true; };
    chrome.scripting.executeScript = async () => [];
    await import('./popup.js?mock-nestor');
  }, nestor + '/login/demo');
  await p.click('#hereSession');
  await p.waitForSelector('#here .slim');
  await idle();
  assert.deepEqual(await p.evaluate(() => globalThis.requests), [[nestor + '/*']]);
  assert.deepEqual(await sw.evaluate(() => globalThis.nestorRequests), [board]);
  assert.equal(await sw.evaluate(() => globalThis.nestorActive), false);
  const state = await send('state');
  assert.equal(state.platforms.nestor.status, 'ok', state.platforms.nestor.message);
  assert.equal(state.platforms.nestor.count, 1);
  assert.equal(state.items['nestor:demo:51'].status, 'Under review');
  assert.equal(state.items['nestor:demo:51'].url, board);
  assert.ok(!ctx.pages().some((tab) => tab.url() === board));
  assert.ok((await sw.evaluate(() => chrome.scripting.getRegisteredContentScripts())).some((s) => s.js.includes('content/login.js') && s.matches.includes(nestor + '/*')));
  console.log('✓ NESTOR 弹窗一次授权、后台遇登录页、后台标签页读三栏、保存稿件并关闭标签页');
  cards[1] = cards[2].replace('Finished', 'In progress');
  await send('refresh', { id: 'nestor' });
  await idle();
  const draftOnly = (await send('state')).platforms.nestor;
  assert.equal(draftOnly.status, 'ok', draftOnly.message);
  assert.equal(draftOnly.count, 0);
  console.log('✓ NESTOR 草稿和正式稿并存时读出 1 篇，只有草稿时 0 篇，状态均为 ok');
}

import assert from 'node:assert/strict';

// 只在离线副本里预授权。用同一个文档模拟 Vue 路由切换，核实 Chrome 发给后台的页面地址。
export async function elsevierCN(ctx, waitUntil) {
  const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  await waitUntil(() => ctx.pages().some(p => p.url().endsWith('/ui/options.html#welcome')), () => '未打开欢迎页');
  const panel = await ctx.newPage();
  await panel.goto(new URL('ui/options.html#accounts/elsevier', sw.url()).href);
  await panel.setViewportSize({ width: 390, height: 800 });
  const card = panel.locator('.fam[data-family=elsevier]');
  await card.locator('[data-cn-query]').waitFor({ state: 'visible', timeout: 6000 });
  assert.equal(await card.locator('[data-run]').isVisible(), false);
  assert.match(await card.locator('[data-blk="manual:elsevierCN"] [data-who]').innerText(), /手动查询|another search/);
  await waitUntil(() => sw.evaluate(async () =>
    (await chrome.scripting.getRegisteredContentScripts({ ids: ['elsevier-cn'] })).length), () => '未注册中国查询脚本');
  assert.equal(await panel.locator('#mineBox').isVisible(), false);
  const tab = await ctx.newPage();
  const query = 'https://webapps.elsevier.cn/st-wechat/manuscript-query';
  await tab.route(query, route => route.fulfill({ contentType: 'text/html', body: '<main>Query</main>' }));
  await tab.goto(query);
  for (const id of ['DEMO-D-26-00001', 'DEMO-D-26-00002']) {
    await tab.evaluate(id => {
      history.pushState({}, '', 'manuscript-status?id=' + id);
      document.querySelector('main').innerHTML = `
        <div data-cy="details-manuscriptnumber"><div>Manuscript Number</div><div>${id}</div></div>
        <div data-cy="details-journalname"><div>期刊</div><div>Demo Journal</div></div>
        <div data-cy="details-manuscript-status"><div>当前进度</div><div>Under Review</div></div>`;
    }, id);
    await waitUntil(() => sw.evaluate(async id =>
      (await chrome.storage.local.get('items')).items?.['elsevierCN:demojournal:' + id]?.status === 'Under Review', id), () => '未读取 ' + id);
  }
  await panel.locator('#mine [data-family=elsevier]').waitFor({ state: 'visible', timeout: 6000 });
  assert.equal(await card.locator('[data-run]').isVisible(), false);
  for (const key of await sw.evaluate(async () => Object.keys((await chrome.storage.local.get('items')).items)))
    await panel.evaluate(key => chrome.runtime.sendMessage({ type: 'ui:trackItem', key }), key);
  await panel.goto(new URL('ui/options.html#manuscripts', sw.url()).href);
  await panel.locator('#journals .empty').waitFor({ state: 'visible', timeout: 6000 });
  assert.match(await panel.locator('#journals .empty').innerText(), /手动查询|another search/);
  console.log('✓ Elsevier 中国稿件查询在 390px 面板显示手动更新提示，同一查询页连续读取两篇稿件');
}

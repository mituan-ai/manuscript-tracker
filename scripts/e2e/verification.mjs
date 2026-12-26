import assert from 'node:assert/strict';

export async function journalPopup(ctx, sw, url) {
  const popup = await ctx.newPage();
  await popup.goto(new URL('ui/popup.html', sw.url()).href);
  await popup.evaluate(async (url) => {
    chrome.tabs.query = async () => [{ id: 1, url }];
    chrome.permissions.contains = async () => true;
    await import('./popup.js?mock-journal');
  }, url);
  await popup.waitForSelector('#here .slim, #hereSession', { timeout: 4000 });
  const connect = await popup.locator('#hereSession').count();
  await popup.close();
  return connect;
}

// 用真实的页面脚本、工作标签页和报警器。只推进扩展后台时钟，避免等两分钟。
export async function verification({ ctx, sw, send, waitUntil, idle }) {
  const site = 'simax.siam.org';
  const home = 'https://' + site + '/cgi-bin/main.plex?form_type=home';
  const challenge = '<title>Just a moment...</title><form id="challenge-form">Verify you are human</form>';
  const author = '<div id="author-contents"></div>';
  let body = challenge;
  const route = (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body });
  await ctx.route(home + '*', route);
  // 第一次接触本站就是挑战页、空中转页、覆盖在旧作者区上的验证框，均不能自动加刊。
  const first = await ctx.newPage();
  for (body of [challenge, '<p>Redirecting…</p>', author + '<form id="challenge-form"></form>']) {
    await first.goto(home);
    await first.waitForTimeout(200);
    assert.equal((await send('state')).sessions.aip?.checks?.[site], undefined);
  }
  await first.close();
  body = challenge;
  await sw.evaluate(async ({ site, author }) => {
    globalThis.simax = { now: Date.now, fetch, create: chrome.tabs.create.bind(chrome.tabs), notify: chrome.notifications.create, tabs: 0, success: false };
    chrome.tabs.create = (opts) => { simax.tabs++; return simax.create(opts); };
    chrome.notifications.create = async (id) => { simax.notice = id; };
    globalThis.fetch = async (url) => Object.defineProperty(
      simax.success ? new Response(author) : new Response('Just a moment', { status: 403 }), 'url', { value: url });
    await chrome.storage.local.set({ 'state:aip': { connected: true, sites: { [site]: { okAt: 1 } } } });
  }, { site, author });
  const count = () => sw.evaluate(() => simax.tabs);
  const check = async () => (await send('state')).sessions.aip.checks[site];
  const selected = () => sw.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return [tab.windowId, tab.id];
  });
  const initial = await selected();
  await send('refresh', { id: 'aip' });
  await waitUntil(() => ctx.pages().some((t) => t.url() === home), () => '未打开验证标签页');
  const tab = ctx.pages().find((t) => t.url() === home);
  await tab.waitForSelector('#challenge-form');
  await sw.evaluate(() => { Date.now = () => simax.now() + 125000; });
  await idle();
  await sw.evaluate(() => { Date.now = simax.now; });
  const tabId = (await check()).tabId;
  assert.ok(tabId);
  assert.equal(await sw.evaluate(() => simax.notice), 'tab:' + tabId);
  assert.deepEqual(await selected(), initial, '后台查询不能切走当前标签页');
  assert.deepEqual(await sw.evaluate(async (id) => {
    const tab = await chrome.tabs.get(id);
    return [tab.windowId, tab.active, tab.url];
  }, tabId), [initial[0], false, home]);
  await tab.goto(home + '&__cf_chl_rt_tk=test');
  await tab.reload();
  await tab.waitForTimeout(250);
  const soon = () => sw.evaluate(async () => (await chrome.alarms.getAll()).find((a) => a.name.startsWith('soon:aip')));
  assert.equal(await soon(), undefined, '交给本人的挑战页重载不能被当成已登录');
  assert.equal(await journalPopup(ctx, sw, home), 0);
  await send('refresh', { id: 'aip' });
  await idle();
  assert.equal(await count(), 1);
  assert.equal((await check()).tabId, tabId);
  await tab.close();
  await waitUntil(async () => !(await check()).tabId, () => '关闭标签页后仍提示验证');
  // 定时刷新和其他出版社手动刷新合并，不能把 SIMAX 一起带起来。
  await sw.evaluate(async () => {
    await Promise.all([tracker.enqueue('aip', { scheduled: true }), tracker.enqueue('aip', { family: 'pnas' })]);
  });
  assert.equal(await count(), 1);
  // 另一家同属 SIAM 的期刊仍在被拦截。即使过了定时冷却，也不能因本刊恢复而被重试。
  await sw.evaluate(async () => {
    const { 'state:aip': st } = await chrome.storage.local.get('state:aip');
    st.sites['other.siam.org'] = { okAt: 1, check: { status: 'blocked', lastRunAt: Date.now() } };
    await chrome.storage.local.set({ 'state:aip': st });
    await tracker.enqueue('aip', { scheduled: true });
    st.sites['other.siam.org'].check.lastRunAt = 1;
    await chrome.storage.local.set({ 'state:aip': st });
  });
  assert.equal(await count(), 1);
  const regular = await ctx.newPage();
  await regular.goto(home);
  await regular.waitForTimeout(200);
  assert.equal(await soon(), undefined);
  body = author;
  await regular.reload();
  await waitUntil(soon, () => '作者页没有安排重查');
  assert.equal((await soon()).name, 'soon:aip:' + site);
  await sw.evaluate(async () => {
    simax.success = true;
    await chrome.alarms.create('soon:aip:simax.siam.org', { when: Date.now() + 50 });
  });
  await waitUntil(async () => (await check()).status === 'ok', () => '真实登录后没有恢复');
  await idle();
  assert.equal((await check()).status, 'ok');
  assert.equal((await send('state')).sessions.aip.checks['other.siam.org'].lastRunAt, 1);
  await regular.close();
  await sw.evaluate(async () => {
    Date.now = simax.now;
    globalThis.fetch = simax.fetch;
    chrome.tabs.create = simax.create;
    chrome.notifications.create = simax.notify;
    delete globalThis.simax;
    await chrome.storage.local.clear();
  });
  await ctx.unroute(home + '*', route);
  await dashboards({ ctx, sw, send, waitUntil });
  console.log('✓ SIMAX 验证超时、重载、弹窗、手动与定时重查、关闭及作者页恢复');
}

async function dashboards({ ctx, sw, send, waitUntil }) {
  const tab = await ctx.newPage();
  for (const [id, url, ready] of [
    ['mdpi', 'https://susy.mdpi.com/user/my_manuscripts/status', '<a href="/user/logout">Logout</a>'],
    ['snapp', 'https://submission.springernature.com/your-submissions', '<div class="c-submissions-list"></div>'],
    ['wiley', 'https://authors.wiley.com/dashboard', '<main>Dashboard</main>'],
    ['tcct', 'https://cms.amss.ac.cn/author.php', '<table><tr><th>投稿编号</th></tr></table>'],
    ['rex', 'https://ieee.submission.researchexchange.com/submission/dashboard', '<main>Dashboard</main>'],
  ]) {
    let body = '<title>Just a moment...</title><form id="challenge-form"></form>';
    const alarm = () => sw.evaluate((id) => chrome.alarms.get('soon:' + id), id);
    await sw.evaluate(async (id) => {
      await chrome.storage.local.set({ ['state:' + id]: { connected: true }, platforms: { [id]: { status: 'need-human', lastRunAt: Date.now() } } });
      globalThis.originalFetch = globalThis.fetch;
      globalThis.fetch = async () => new Response('Just a moment', { status: 403 });
    }, id);
    await tab.route(url, (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body }));
    if (id === 'wiley') await tab.route('**/api/v1/auth/session', (r) => r.fulfill({ json: { isAuthenticated: body === ready } }));
    await tab.goto(url);
    await tab.waitForTimeout(200);
    assert.equal(await alarm(), undefined, id);
    body = '<main>Redirecting...</main>';
    await tab.reload();
    await tab.waitForTimeout(200);
    assert.equal(await alarm(), undefined, id);
    if (id === 'rex') await sw.evaluate(() => { globalThis.fetch = async () => Response.json({ userId: 'synthetic' }); });
    body = ready;
    await tab.reload();
    await waitUntil(alarm, () => id + ' 已确认会话后未重查');
    await sw.evaluate(async (id) => {
      globalThis.fetch = originalFetch;
      delete globalThis.originalFetch;
      await chrome.alarms.clear('soon:' + id);
      await chrome.storage.local.clear();
    }, id);
  }
  await tab.close();
  console.log('✓ MDPI、Snapp、Wiley、TCCT、ReX 看板需有登录证据，挑战页与空页不触发');
}

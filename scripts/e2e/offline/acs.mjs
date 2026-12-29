import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// 用浏览器实际布局区分隐藏的风险检测和提交后才显示的验证框。只模拟后台消息。
export async function acs({ ctx, sw, base, p, send, waitUntil, idle, root }) {
  const acsLogin = 'https://login.acs.org/u/login?state=offline';
  await ctx.route(acsLogin, (route) => route.fulfill({ contentType: 'text/html', body: `<form>
    <input id="username"><input type="password" id="password">
    <div data-captcha-provider="auth0_v2"><input type="hidden" name="captcha" value="passed"><input name="captcha-code" style="display:none">
      <div id="ulp-auth0-v2-captcha"><iframe style="opacity:0"></iframe></div>
    </div>
    <button name="action" type="submit" value="default" aria-hidden="true" tabindex="-1" id="decoy">Hidden</button>
    <button name="action" type="submit" value="default" id="signin">Sign in</button>
  </form>` }));
  const loginPage = await ctx.newPage();
  await loginPage.goto(acsLogin);
  await loginPage.evaluate(() => {
    globalThis.events = [];
    globalThis.mockChrome = { runtime: { id: 'demo', onMessage: { addListener() {} }, async sendMessage(msg) {
      if (msg.type === 'tracker:hello') return { role: 'worker', platform: 'acs', username: 'demo', password: 'test-only' };
      if (msg.page) events.push(msg.page.kind);
      return { ok: true };
    } } };
    document.querySelector('form').onsubmit = (e) => {
      e.preventDefault();
      // 提交消耗了验证结果，只有透明的 iframe 时仍不应交接。
      document.querySelector('[name=captcha]').value = '';
      events.push(e.submitter.id);
    };
  });
  const loginSource = readFileSync(join(root, 'content/login.js'), 'utf8');
  await loginPage.addScriptTag({ content: `((chrome) => {\n${loginSource}\n})(globalThis.mockChrome)` });
  await loginPage.waitForFunction(() => events.includes('signin'), null, { timeout: 6000 });
  assert.deepEqual(await loginPage.evaluate(() => events), ['login', 'signin']);
  await loginPage.evaluate(() => { document.querySelector('[name=captcha-code]').style.display = 'block'; });
  await loginPage.waitForFunction(() => events.includes('verification'), null, { timeout: 6000 });
  assert.deepEqual(await loginPage.evaluate(() => events), ['login', 'signin', 'verification']);
  await loginPage.close();
  console.log('✓ ACS 跳过诱饵按钮，带隐藏风险标记提交 1 次，验证框显示后交给用户');
  // ACS：模拟弹窗授权，作者看板在离线浏览器中发出两次请求，检查会话号和令牌没有混用。
  const acsDashboard = 'https://publish.acs.org/app/dashboard';
  const acsCalls = [];
  await ctx.route(acsDashboard, (route) => route.fulfill({ contentType: 'text/html', body: `<script>
    document.cookie = 'e-shop=CHRONOSPRODUCTION=test-sid; path=/';
    document.cookie = 'platform_token=expired; path=/';
    document.cookie = 'token_expires_at=1; path=/';
    localStorage.id_token = 'wrong-token';
    setTimeout(() => {
      document.cookie = 'platform_token=fresh-token; path=/';
      document.cookie = 'token_expires_at=' + (Date.now() + 60000) + '; path=/';
    }, 1700);
  </script>` }));
  await ctx.route('https://publish.acs.org/handlers/api/platform/users/me*', async (route) => {
    acsCalls.push([route.request().url(), route.request().headers().authorization]);
    if (route.request().url().endsWith('=pending')) {
      // 首次确认登录时会话还未生效。之后只更新 cookie，不再导航。
      await route.request().frame().evaluate(() => { document.cookie = 'e-shop=CHRONOSPRODUCTION=test-sid; path=/'; });
      return route.fulfill({ status: 401 });
    }
    return route.fulfill({ json: { value: 'demo-user' } });
  });
  const acsApi = 'https://api-platform-prod.chronoshub.io/Core/Author/AuthorDashboard/dashboard/acs/demo-user';
  await ctx.route(acsApi, (route) => {
    const headers = { 'Access-Control-Allow-Origin': 'https://publish.acs.org', 'Access-Control-Allow-Headers': 'authorization' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    acsCalls.push([route.request().url(), route.request().headers().authorization]);
    const card = { manuscriptId: 'ACS-27', title: 'Example paper', journalName: 'Demo Journal', status: 'Under Review' };
    return route.fulfill({ headers, json: { cardCount: 1, swimlanes: [{ key: 'inProcess', count: 1, cards: [card] }] } });
  });
  await p.goto(base + 'popup.html');
  await sw.evaluate((url) => {
    const create = chrome.tabs.create;
    chrome.tabs.create = async (opts) => {
      const tab = await create(opts);
      if (opts.url === url) globalThis.acsActive = opts.active;
      return tab;
    };
  }, acsDashboard);
  await p.evaluate(async (url) => {
    chrome.tabs.query = async () => [{ id: 1, url }];
    chrome.permissions.contains = async () => false;
    globalThis.requests = [];
    chrome.permissions.request = async ({ origins }) => { globalThis.requests.push(origins); return true; };
    await import('./popup.js?mock-acs');
  }, acsDashboard);
  await p.click('#hereSession');
  await p.waitForSelector('#here .slim');
  await idle();
  assert.deepEqual(await p.evaluate(() => globalThis.requests), [['https://publish.acs.org/*', 'https://login.acs.org/*']]);
  assert.equal(await sw.evaluate(() => globalThis.acsActive), false);
  const acsScripts = await sw.evaluate(() => chrome.scripting.getRegisteredContentScripts());
  assert.ok(acsScripts.some((s) => s.js.includes('content/login.js') && s.matches.includes('https://login.acs.org/*')));
  const acs = await send('state');
  assert.equal(acs.platforms.acs.status, 'ok', acs.platforms.acs.message);
  assert.deepEqual(acsCalls, [['https://publish.acs.org/handlers/api/platform/users/me?sessionid=test-sid', undefined], [acsApi, 'Bearer fresh-token']]);
  assert.equal(acs.items['acs:ACS-27'].status, 'Under Review');
  assert.equal(acs.items['acs:ACS-27'].venue, 'Demo Journal');
  assert.doesNotMatch(JSON.stringify(acs), /fresh-token|test-sid|demo-user/);
  assert.ok(!ctx.pages().some((tab) => tab.url() === acsDashboard));
  console.log('✓ ACS 弹窗一次申请两站权限、后台标签页等页面刷新令牌、查用户和看板、保存 1 篇并关闭标签页');
  // 延迟渲染、自动放行和超时兜底都走真实登录脚本、工作标签页、标签页事件和查询队列。
  const callback = 'https://publish.acs.org/app/callback';
  await ctx.route(callback, (route) => route.fulfill({ contentType: 'text/html', body: `<script>
    document.cookie = 'e-shop=CHRONOSPRODUCTION=pending; path=/';
    document.cookie = 'platform_token=fresh-token; path=/';
    document.cookie = 'token_expires_at=' + (Date.now() + 60000) + '; path=/';
    setTimeout(() => history.replaceState({}, '', '/app/dashboard'), 300);
    setTimeout(() => history.replaceState({}, '', '/app/dashboard?ready'), 600);
  </script>` }));
  const loginWithChallenge = (id, mode) => `<form>
    <input id="username"><input type="password" id="password">
    <div data-captcha-provider="auth0_v2">
      ${mode === 'timeout' ? '' : '<input type="hidden" name="captcha">'}
      <div id="${id}" hidden><div><div id="host"></div></div></div>
    </div>
    <button name="action" type="submit">Log In</button>
  </form><script>
    const box = document.querySelector('#${id}');
    const captcha = document.querySelector('[name=captcha]');
    const frame = document.createElement('iframe');
    window.submissions = 0;
    document.querySelector('#password').addEventListener('input', () => setTimeout(() => {
      frame.srcdoc = '<label><input type="checkbox">Verify you are human</label>';
      frame.style.cssText = 'width:387px;height:63px;border:0';
      document.querySelector('#host').attachShadow({ mode: 'closed' }).append(frame);
      box.hidden = false;
      // 自动放行后控件仍显示，登录表单只认 captcha 字段。
      if ('${mode}' === 'auto') setTimeout(() => { captcha.value = 'passed'; }, 1000);
    }, 1500), { once: true });
    document.querySelector('form').onsubmit = (e) => {
      e.preventDefault();
      window.submissions++;
      if (captcha?.value && window.submissions === 1) location.href = '${acsDashboard}';
      else if (frame.contentDocument?.querySelector('input')?.checked) location.href = '${callback}';
    };
  </script>`;
  for (const mode of ['auto', 'manual', 'timeout']) {
    acsCalls.length = 0;
    await ctx.clearCookies();
    const timeout = mode === 'timeout';
    const id = timeout ? 'unknown-widget' : 'ulp-auth0-v2-captcha';
    await ctx.route(acsLogin, (route) => route.fulfill({ contentType: 'text/html', body: loginWithChallenge(id, mode) }), { times: 1 });
    await ctx.route(acsDashboard, (route) => route.fulfill({ contentType: 'text/html', body: `<script>location.replace('${acsLogin}')</script>` }), { times: 1 });
    assert.ok((await send('saveCred', { id: 'acs', username: 'demo', password: 'test-only' })).ok);
    await waitUntil(() => ctx.pages().some((t) => t.url() === acsLogin), () => '未打开 ACS 登录页');
    const tab = ctx.pages().find((t) => t.url() === acsLogin);
    tab.setDefaultTimeout(6000);
    await tab.locator('#' + id).waitFor();
    assert.equal(await tab.locator('#username').inputValue(), 'demo');
    assert.equal(await tab.locator('#password').inputValue(), 'test-only');
    assert.equal(await tab.evaluate(() => window.submissions), timeout ? 1 : 0, '有 captcha 字段时不应提前提交');
    if (mode === 'auto') {
      await idle();
      const result = (await send('state')).platforms.acs;
      assert.equal(result.status, 'ok', result.message);
      assert.equal(result.count, 1);
      assert.equal(acsCalls.filter(([url]) => url === acsApi).length, 1);
      assert.ok(tab.isClosed());
      console.log('✓ ACS 验证框延迟显示，自动放行后提交一次并读出 1 篇');
      continue;
    }
    if (timeout) {
      // 只加速后台的 120 秒截止时间。
      await sw.evaluate(() => { globalThis.now = Date.now; Date.now = () => now() + 121000; });
    }
    await idle(13000);
    if (timeout) await sw.evaluate(() => { Date.now = now; });
    const handed = (await send('state')).platforms.acs;
    assert.equal(handed.status, 'need-human');
    if (timeout) assert.ok(handed.ms >= 120000);
    else {
      assert.ok(handed.ms >= 10000 && handed.ms < 14000, `ACS 验证交接耗时 ${handed.ms} ms`);
      assert.equal(await tab.evaluate(() => window.submissions), 0);
      console.log(`✓ ACS 验证框延迟显示且未放行，${handed.ms} ms 后交接，无提前提交`);
    }
    assert.ok(handed.tabId);
    await send('refresh', { id: 'acs' });
    await idle();
    assert.equal((await send('state')).platforms.acs.tabId, handed.tabId, '手动重查不能替换仍在等验证的 ACS 标签页');
    const active = () => sw.evaluate(async (id) => (await chrome.tabs.get(id)).active, handed.tabId);
    assert.equal(await active(), false);
    await send('focusTab', { tabId: handed.tabId });
    assert.equal(await active(), true);
    await tab.frames()[1].getByRole('checkbox').check();
    await tab.getByText('Log In').click();
    await tab.waitForURL(acsDashboard + '?ready');
    await waitUntil(async () => (await send('state')).platforms.acs.status === 'ok', () => 'ACS 人工登录后未自动恢复');
    await idle();
    assert.equal((await send('state')).platforms.acs.tabId, null);
    assert.equal(await sw.evaluate(() => chrome.alarms.get('soon:acs')), undefined);
    assert.deepEqual(acsCalls.filter(([url]) => url !== acsApi).map(([url]) => new URL(url).searchParams.get('sessionid')),
      ['pending', 'test-sid', 'test-sid']);
    assert.equal(acsCalls.filter(([url]) => url === acsApi).length, 1);
    assert.ok(!tab.isClosed());
    await tab.close();
  }
  console.log('✓ ACS 超时和可见 Turnstile 均保留标签页，人工登录后等待会话生效、自动查一次并保留已打开的标签页');
}

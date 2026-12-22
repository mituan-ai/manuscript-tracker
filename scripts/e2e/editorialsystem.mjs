import assert from 'node:assert/strict';

// 后台每次都遇到过期会话。只在窗口里提供自造的登录表单、看板和作者列表。
export async function editorialSystem({ ctx, sw, base, p, open, send, waitUntil, idle }) {
  const id = 'editorialsystem';
  const origin = 'https://www.editorialsystem.com';
  const home = origin + '/demo/';
  const board = home + 'dashboard/';
  const list = home + 'author/sent/';
  const form = '<form id="loginForm" method="post" action="/demo/"><input name="email"><input name="password" type="password"></form>' +
    '<a href="#" onclick="document.getElementById(\'loginForm\').submit();return false">Sign in</a>';
  const signed = '<a href="/demo/logout/">Logout</a>';
  const rows = signed + '<div class="pageTitle">Manuscripts submitted to editors (1)</div>' +
    '<div class="row es-row"><div class="listArticleSignature">EX-2026-01</div><a href="/demo/article/81/view/">Example</a>' +
    '<div><span class="bold"><span>Sent to editors (in reviewing process)</span></span><div>Submitted</div><div>2026-03-12</div></div></div>';
  await sw.evaluate(({ home, form }) => {
    const fetch = globalThis.fetch;
    const create = chrome.windows.create.bind(chrome.windows);
    globalThis.es = { fetch, create, windows: [] };
    chrome.windows.create = (opts) => {
      if (opts.url === home) es.windows.push(opts.state);
      return create(opts);
    };
    globalThis.fetch = async (url, opts) => url.startsWith(home)
      ? Object.defineProperty(new Response(form), 'url', { value: home }) : fetch(url, opts);
  }, { home, form });
  const attempts = [];
  let mode = 'normal';
  await ctx.route(origin + '/**', (route) => {
    const req = route.request();
    const html = (body) => route.fulfill({ contentType: 'text/html', body });
    if (req.url() === board) return html(signed + '<div id="esMainContentId">' +
      '<div class="queue">Manuscripts submitted to editors <span class="iBlock">(1)</span></div></div>');
    if (req.url() === list) return html(rows);
    if (req.url() !== home) return route.abort();
    if (req.method() === 'POST') {
      const fields = new URLSearchParams(req.postData());
      const ok = fields.get('email') === 'demo@example.invalid' && fields.get('password') === 'offline-only';
      attempts.push(ok);
      return html(ok ? '<script>location.replace("/demo/dashboard/")</script>' : '<p>Incorrect email or password</p>' + form);
    }
    if (mode === 'captcha') return html('<input name="captcha">' + form);
    if (mode === 'foreign') return html(form.replace('action="/demo/"', 'action="https://other.invalid/"'));
    return html(form);
  });
  await p.goto(base + 'popup.html');
  await p.evaluate(async (url) => {
    chrome.tabs.query = async () => [{ id: 1, url }];
    globalThis.requests = [];
    chrome.permissions.request = async ({ origins }) => { requests.push(origins); return true; };
    await import('./popup.js?mock-editorialsystem');
  }, list);
  await p.click('#hereSession');
  await p.waitForSelector('#here .slim');
  await idle(12000);
  assert.deepEqual(await p.evaluate(() => globalThis.requests), [[origin + '/*']]);
  assert.equal((await send('state')).platforms[id].status, 'need-human');
  await open('accounts/' + id);
  await p.waitForSelector('[data-session=editorialsystem] [data-edit]');
  assert.ok((await send('saveCred', { id, username: 'demo@example.invalid', password: 'wrong' })).ok);
  await idle(12000);
  assert.equal((await send('state')).platforms[id].status, 'auth-rejected');
  await send('refresh', { id });
  await idle();
  assert.deepEqual(attempts, [false]);
  const manual = await ctx.newPage();
  await manual.goto(home);
  await manual.fill('[name=email]', 'demo@example.invalid');
  await manual.fill('[name=password]', 'offline-only');
  await manual.click('a');
  await manual.waitForURL(board);
  await waitUntil(async () => (await send('state')).creds.creds[id]?.source === 'captured', () => '手动登录后没有记住账号');
  await manual.close();
  await waitUntil(() => sw.evaluate(() => chrome.alarms.get('soon:editorialsystem')), () => '未安排登录后重查');
  await sw.evaluate(() => chrome.alarms.clear('soon:editorialsystem'));
  for (mode of ['normal', 'foreign', 'captcha']) {
    await send('refresh', { id });
    await idle(12000);
    const state = await send('state');
    const platform = state.platforms[id];
    if (mode === 'normal') {
      assert.equal(platform.status, 'ok', platform.message);
      assert.equal(state.items['editorialsystem:demo:EX-2026-01'].url, home + 'article/81/view/');
    } else if (mode === 'foreign') assert.equal(platform.status, 'parse-error');
    else {
      assert.equal(platform.status, 'need-human');
      assert.ok(platform.windowId);
      const window = ctx.pages().find((tab) => tab.url() === home);
      assert.equal(await window.inputValue('[name=password]'), '');
      await window.close();
    }
  }
  assert.deepEqual(attempts, [false, true, true]);
  assert.deepEqual(await sw.evaluate(() => es.windows), Array(5).fill('minimized'));
  assert.ok((await send('session', { id, connect: false })).ok);
  assert.ok(!(await send('state')).creds.creds[id]);
  await sw.evaluate(() => { globalThis.fetch = es.fetch; chrome.windows.create = es.create; delete globalThis.es; });
  await ctx.unroute(origin + '/**');
  await open('settings');
  console.log('✓ Editorial System 仅授权本站、错密停试、手动记账号、最小化续登、拒绝跨站表单、验证码交本人');
}

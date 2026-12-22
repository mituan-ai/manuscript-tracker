import assert from 'node:assert/strict';

export async function dove({ ctx, sw, base, p, open, send, waitUntil, idle }) {
  const id = 'dove';
  const origin = 'https://www.dovepress.com';
  const login = origin + '/login.php';
  const list = origin + '/script_status.php';
  const expired = origin + '/login_required.php';
  const form = '<form name="login" class="form" action="login.php" method="post"><input type="hidden" name="pa" value="login">' +
    '<input type="text" name="email"><input type="password" name="password"><input type="checkbox" name="rmb_me" value="y">' +
    '<input type="submit" name="submit" value="Login"></form>';
  const signed = '<a href="logout.php">Logout</a>';
  const rows = signed + '<h1>Manuscript Status (1)</h1><div class="html-submission_quick_summary" data-submission_stage="peer_review">' +
    '<h3>Example</h3><p>Status: 2c</p><a class="btn-withdraw_submission" data-submission_id="801" href="script_status.php?pa=withdraw&submission_id=801">Withdraw</a></div>';
  await sw.evaluate(({ login, list, expired, form, rows, origin }) => {
    const fetch = globalThis.fetch;
    const create = chrome.windows.create.bind(chrome.windows);
    globalThis.doveTest = { fetch, create, windows: [], requests: [] };
    chrome.windows.create = (opts) => {
      if (opts.url === login) doveTest.windows.push(opts.state);
      return create(opts);
    };
    globalThis.fetch = async (url, opts) => {
      if (!url.startsWith(origin)) return fetch(url, opts);
      doveTest.requests.push([url, opts.method]);
      if (doveTest.requests.length === 1) return Object.defineProperty(new Response(rows), 'url', { value: list });
      return Object.defineProperty(new Response(form), 'url', { value: expired });
    };
  }, { login, list, expired, form, rows, origin });

  let mode = 'normal';
  let confirmed = false;
  const attempts = [], unexpected = [];
  await ctx.route(origin + '/**', (route) => {
    const req = route.request();
    const html = (body) => route.fulfill({ contentType: 'text/html', body });
    if (req.method() === 'GET' && req.url() === list) return html(confirmed ? rows : '<p>Loading</p>');
    if (req.method() === 'POST' && req.url() === login) {
      const data = new URLSearchParams(req.postData());
      const ok = data.get('email') === 'demo_author' && data.get('password') === 'offline-only';
      attempts.push([data.get('pa'), data.get('submit'), ok]);
      return html(ok ? '<script>location.replace("script_status.php")</script>' : '<p>Incorrect username or password</p>' + form);
    }
    if (req.method() === 'GET' && [login, expired].includes(req.url())) {
      if (mode === 'captcha') return html('<input name="captcha">' + form);
      if (mode === 'foreign') return html(form.replace('action="login.php"', 'action="https://other.invalid/"') +
        '<script>document.addEventListener("input", () => fetch("/leak"))</script>');
      if (mode === 'withdraw') return html(form.replace('name="submit"', 'name="submit" formaction="script_status.php?pa=withdraw"'));
      return html(form);
    }
    if (!req.url().endsWith('/favicon.ico')) unexpected.push(req.url());
    return route.abort();
  });
  await p.goto(base + 'popup.html');
  await p.evaluate(async (url) => {
    chrome.tabs.query = async () => [{ id: 1, url }];
    globalThis.requests = [];
    chrome.permissions.request = async ({ origins }) => { requests.push(origins); return true; };
    await import('./popup.js?mock-dove');
  }, list);
  await p.click('#hereSession');
  await p.waitForSelector('#here .slim');
  await idle(12000);
  assert.deepEqual(await p.evaluate(() => globalThis.requests), [[origin + '/*']]);
  assert.equal((await send('state')).platforms.dove.count, 1);
  await send('refresh', { id });
  await idle(12000);
  assert.equal((await send('state')).platforms.dove.status, 'need-human');
  await open('accounts/dove');
  await p.waitForSelector('[data-session=dove] [data-edit]');
  assert.ok((await send('saveCred', { id, username: 'demo_author', password: 'wrong' })).ok);
  await idle(12000);
  const rejected = (await send('state')).platforms.dove;
  assert.equal(rejected.status, 'auth-rejected', rejected.message);
  await send('refresh', { id });
  await idle();
  assert.deepEqual(attempts, [['login', 'Login', false]]);

  const manual = await ctx.newPage();
  await manual.goto(login);
  await manual.fill('[name=email]', 'demo_author');
  await manual.fill('[name=password]', 'offline-only');
  await manual.click('[name=submit]');
  await manual.waitForURL(list);
  await waitUntil(() => sw.evaluate(async () => Object.values(await chrome.storage.session.get(null))
    .some((v) => v.platform === 'dove')), () => '未暂存手动输入的账号');
  assert.equal((await send('state')).creds.creds.dove.source, 'manual');
  confirmed = true;
  await manual.reload();
  await waitUntil(async () => (await send('state')).creds.creds.dove?.source === 'captured', () => '出现退出入口后未记住账号');
  await manual.close();
  await waitUntil(() => sw.evaluate(() => chrome.alarms.get('soon:dove')), () => '未安排登录后重查');
  await sw.evaluate(() => chrome.alarms.clear('soon:dove'));

  for (mode of ['normal', 'foreign', 'withdraw', 'captcha']) {
    await send('refresh', { id });
    await idle(12000);
    const state = await send('state');
    const platform = state.platforms.dove;
    if (mode === 'normal') {
      assert.equal(platform.status, 'ok', platform.message);
      assert.equal(platform.count, 1);
      assert.equal(state.items['dove:801'].status, '2c');
      assert.equal(state.items['dove:801'].url, list);
    } else if (mode === 'captcha') {
      assert.equal(platform.status, 'need-human');
      assert.ok(platform.windowId);
      const tab = ctx.pages().find((t) => t.url() === login);
      assert.equal(await tab.inputValue('[name=password]'), '');
      await tab.close();
    } else assert.equal(platform.status, 'parse-error', mode + ' ' + platform.message);
  }
  assert.deepEqual(unexpected, []);
  assert.deepEqual(attempts, [['login', 'Login', false], ['login', 'Login', true], ['login', 'Login', true]]);
  assert.deepEqual(await sw.evaluate(() => doveTest.windows), Array(6).fill('minimized'));
  assert.deepEqual(await sw.evaluate(() => doveTest.requests), Array(7).fill([list, 'GET']));
  assert.ok((await send('session', { id, connect: false })).ok);
  assert.ok(!(await send('state')).creds.creds.dove);
  await sw.evaluate(() => { globalThis.fetch = doveTest.fetch; chrome.windows.create = doveTest.create; delete globalThis.doveTest; });
  await ctx.unroute(origin + '/**');
  await open('settings');
  console.log('✓ Dove 单站授权、手动登录确认后记账号、最小化续登、错密停试、拒绝跨站和撤稿表单、验证码交本人，撤稿请求 0 次');
}

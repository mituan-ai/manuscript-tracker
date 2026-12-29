import assert from 'node:assert/strict';

// Science 单页路由不刷新文档。登录表单用 XMLHttpRequest，浏览器实际写入 /scc Cookie。
export async function science({ ctx, sw, base, p, open, send, waitUntil, idle }) {
  const home = 'https://cts.sciencemag.org/scc/';
  const login = home + '#/login';
  const attempts = [];
  await sw.evaluate((home) => {
    const fetch = globalThis.fetch;
    const create = chrome.tabs.create.bind(chrome.tabs);
    globalThis.sci = { tabs: [], profiles: 0, tasks: [], valid: false };
    chrome.tabs.create = (opts) => {
      if (opts.url?.startsWith(home)) sci.tabs.push(opts.active);
      return create(opts);
    };
    globalThis.fetch = async (url, opts) => {
      if (!url.startsWith(home + 'api/')) return fetch(url, opts);
      const token = opts.headers.token;
      if (url.endsWith('/security/user/info')) {
        sci.profiles++;
        if (sci.valid && token === 'manual') return Response.json({ personInfo: { email: 'author@example.invalid' } });
        return new Response('', { status: 401 });
      }
      if (url !== home + 'api/article/tasks/external') return new Response('', { status: 404 });
      sci.tasks.push(token);
      if (token !== 'renewed') return new Response('', { status: 401 });
      return Response.json([
        { role: 'reviewer', manuscriptNumber: 'R-1' },
        { role: 'author', articleStatus: 'Not Submitted', submissionActive: true, manuscriptNumber: 'D-1' },
        { role: 'author', articleStatus: 'Under Review', revisionActive: true, manuscriptNumber: 'A-1',
          articleUUID: 'abc-123', articleTitle: 'Synthetic paper', publicationName: 'Science Robotics' },
      ]);
    };
  }, home);
  await ctx.route(home + '**', (route) => route.fulfill({ contentType: 'text/html', body: `<form>
      <input type="email" name="email"><input type="password" name="password">
      <button type="button">Create an account</button><button type="submit">Sign In</button></form>
      <script>
        document.querySelector('form').onsubmit = function (e) {
          e.preventDefault();
          const xhr = new XMLHttpRequest();
          xhr.open('PUT', '/scc/api/security/login');
          xhr.onload = () => {
            if (xhr.status !== 200) return;
            document.cookie = 'TOKEN=' + xhr.responseText + '; Path=/scc; Secure; SameSite=Lax';
            location.hash = '/home';
          };
          xhr.send(this.elements.email.value === 'author@example.invalid' && this.elements.password.value === 'correct' ? 'ok' : 'bad');
        };
      </script>` }));
  await ctx.route(home + 'api/security/login', (route) => {
    const req = route.request();
    attempts.push([req.method(), req.postData()]);
    if (req.postData() !== 'ok') return route.fulfill({ status: 401, json: { errorCode: 0 } });
    return route.fulfill({ body: attempts.length === 2 ? 'manual' : 'renewed' });
  });
  await p.goto(base + 'popup.html');
  await p.evaluate(async (url) => {
    chrome.tabs.query = async () => [{ id: 1, url }];
    chrome.permissions.contains = async () => false;
    globalThis.requests = [];
    chrome.permissions.request = async ({ origins }) => { globalThis.requests.push(origins); return true; };
    await import('./popup.js?mock-science');
  }, login);
  await p.click('#hereSession');
  await p.waitForSelector('#here .slim');
  await idle(12000);
  assert.deepEqual(await p.evaluate(() => globalThis.requests), [['https://cts.sciencemag.org/*']]);
  const expired = (await send('state')).platforms.science;
  assert.equal(expired.status, 'need-human', expired.message);
  assert.match(expired.message, /请登录一次 Science/);
  assert.ok(!expired.tabId && !ctx.pages().some((t) => t.url().startsWith(home)));
  assert.deepEqual(attempts, []);
  await open('accounts/science');
  await p.waitForSelector('[data-session=science] [data-edit]');
  assert.ok((await send('saveCred', { id: 'science', username: 'author@example.invalid', password: 'wrong' })).ok);
  await idle(12000);
  const rejected = (await send('state')).platforms.science;
  assert.equal(rejected.status, 'auth-rejected', rejected.message);
  await send('refresh', { id: 'science' });
  await idle();
  assert.deepEqual(attempts, [['PUT', 'bad']]);
  const manual = await ctx.newPage();
  await manual.goto(login);
  await manual.fill('[name=email]', 'author@example.invalid');
  await manual.fill('[name=password]', 'correct');
  await manual.click('button[type=submit]');
  await waitUntil(() => sw.evaluate(() => sci.profiles > 0), () => '未核对 Science 当前用户');
  assert.equal((await send('state')).creds.creds.science.source, 'manual');
  await sw.evaluate(() => { sci.valid = true; });
  await manual.evaluate(() => { location.hash = '/articles'; });
  await waitUntil(async () => (await send('state')).creds.creds.science?.source === 'captured', () => '未保存 Science 登录账号');
  await waitUntil(() => sw.evaluate(() => chrome.alarms.get('soon:science')), () => 'Science 登录后未安排重查');
  await manual.close();
  await sw.evaluate(() => chrome.alarms.clear('soon:science'));
  await send('refresh', { id: 'science' });
  await idle(12000);
  const result = await send('state');
  assert.equal(result.platforms.science.status, 'ok', result.platforms.science.message);
  assert.equal(result.platforms.science.count, 1);
  assert.equal(result.items['science:A-1'].status, 'Under Review');
  assert.equal(result.items['science:A-1'].section, 'To-do list');
  assert.deepEqual(attempts, [['PUT', 'bad'], ['PUT', 'ok'], ['PUT', 'ok']]);
  assert.deepEqual(await sw.evaluate(() => sci.tabs), Array(3).fill(false));
  assert.deepEqual(await sw.evaluate(() => sci.tasks), ['manual', 'renewed']);
  assert.ok(!ctx.pages().some((t) => t.url().startsWith(home)));
  // 删除保存的账号会立即重查。保留浏览器会话，确认只多一次列表请求，标签页数不变。
  assert.ok((await send('deleteCred', { id: 'science' })).ok);
  await idle();
  const borrowed = await send('state');
  assert.ok(!borrowed.creds.creds.science);
  assert.equal(borrowed.platforms.science.status, 'ok', borrowed.platforms.science.message);
  assert.equal(borrowed.platforms.science.count, 1);
  assert.deepEqual(await sw.evaluate(() => sci.tasks), ['manual', 'renewed', 'renewed']);
  assert.equal(await sw.evaluate(() => sci.tabs.length), 3);
  console.log('✓ Science 未保存账号、令牌有效，直接读取 1 篇，新增标签页 0 个');
  assert.ok((await send('session', { id: 'science', connect: false })).ok);
  await open('settings');
  console.log('✓ Science 一次授权、无账号时关闭标签页、登录 401 停试、用户接口确认后记账号、列表 401 后台标签页续登，3 条只收 1 篇作者稿');
}

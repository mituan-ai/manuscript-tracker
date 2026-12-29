import assert from 'node:assert/strict';

export async function easyChair({ ctx, sw, base, p, open, send, waitUntil, idle }) {
  const origin = 'https://easychair.org';
  const login = origin + '/account/signin';
  const home = origin + '/my/conferences';
  const form = '<form method="post"><input name="email"><input type="password" name="password"><input type="submit" name="r4nd0m" value="Sign in"></form>';
  const signed = '<a href="/account/signout">Log out</a>';
  const attempts = [];
  const requests = [];
  await sw.evaluate(({ home, login, form }) => {
    const fetch = globalThis.fetch;
    const create = chrome.tabs.create.bind(chrome.tabs);
    globalThis.ecTabs = [];
    chrome.tabs.create = (opts) => {
      if (opts.url === login) ecTabs.push(opts.active);
      return create(opts);
    };
    globalThis.fetch = async (url, opts) => url === home
      ? Object.defineProperty(new Response(form), 'url', { value: login }) : fetch(url, opts);
  }, { home, login, form });
  const html = (route, body) => route.fulfill({ contentType: 'text/html', body });
  await ctx.route(login, (route) => {
    if (route.request().method() !== 'POST') return html(route, form);
    const data = new URLSearchParams(route.request().postData());
    const ok = data.get('email') === 'demo@example.invalid' && data.get('password') === 'offline' && data.has('r4nd0m');
    attempts.push(ok);
    if (!ok) return html(route, '<p>Incorrect username or password.</p>' + form);
    return html(route, attempts.length === 2 ? '<main>Redirecting</main>' : signed);
  });
  await ctx.route(home, (route) => html(route, signed + '<div id="content"><p><a href="/conferences/overview?a=1">Author</a></p><p><a href="/conferences/overview?a=2">PC member</a></p></div>'));
  await ctx.route(origin + '/conferences/**', (route) => {
    const url = new URL(route.request().url());
    requests.push(url.pathname + url.search);
    const header = signed + '<table><tr><td class="rolecell">Demo (author)</td></tr></table>';
    if (url.pathname === '/conferences/submission') return html(route, header + '<table><tr><th>Decision:</th><td>Accept</td></tr></table>');
    return html(route, header + '<table class="ct_table"><thead><tr><th>#</th><th>Authors</th><th>Title</th><th>View</th><th>Status</th></tr></thead>' +
      '<tbody><tr><td>7</td><td>Demo</td><td>Example</td><td><a href="/conferences/submission?a=1&amp;submission=88">View</a></td><td></td></tr>' +
      '<tr><td>8</td><td>Demo</td><td>Example draft</td><td></td><td>Draft</td></tr></tbody></table>');
  });
  await p.goto(base + 'popup.html');
  await p.evaluate(async (url) => {
    chrome.tabs.query = async () => [{ id: 1, url }];
    chrome.permissions.contains = async () => false;
    globalThis.requests = [];
    chrome.permissions.request = async ({ origins }) => { globalThis.requests.push(origins); return true; };
    await import('./popup.js?mock-easychair');
  }, home);
  await p.click('#hereSession');
  await p.waitForSelector('#here .slim');
  await idle(12000);
  assert.deepEqual(await p.evaluate(() => globalThis.requests), [[origin + '/*']]);
  const expired = (await send('state')).platforms.easychair;
  assert.equal(expired.status, 'need-human', expired.message);
  assert.match(expired.message, /请登录一次 EasyChair/);
  assert.ok(!expired.tabId && !ctx.pages().some((tab) => tab.url() === login));
  await open('accounts/easychair');
  await p.waitForSelector('[data-session=easychair] [data-edit]');
  assert.ok((await send('saveCred', { id: 'easychair', username: 'demo@example.invalid', password: 'wrong' })).ok);
  await idle(12000);
  const rejected = (await send('state')).platforms.easychair;
  assert.equal(rejected.status, 'auth-rejected', rejected.message);
  await send('refresh', { id: 'easychair' });
  await idle();
  assert.deepEqual(attempts, [false]);
  const manual = await ctx.newPage();
  await manual.goto(login);
  await manual.fill('[name=email]', 'demo@example.invalid');
  await manual.fill('[name=password]', 'offline');
  await manual.click('input[type=submit]');
  await manual.waitForSelector('main');
  await waitUntil(() => sw.evaluate(async () => Object.values(await chrome.storage.session.get(null)).some((v) => v?.platform === 'easychair')), () => '未暂存 EasyChair 登录');
  assert.equal((await send('state')).creds.creds.easychair.source, 'manual');
  await manual.goto(home);
  await waitUntil(async () => (await send('state')).creds.creds.easychair?.source === 'captured', () => '未确认 EasyChair 登录');
  await manual.close();
  await send('refresh', { id: 'easychair' });
  await idle(15000);
  const result = await send('state');
  assert.equal(result.platforms.easychair.status, 'ok', result.platforms.easychair.message);
  assert.equal(result.platforms.easychair.count, 1);
  assert.equal(result.items['easychair:Demo#7'].status, 'Accept');
  assert.deepEqual(requests, ['/conferences/overview?a=1', '/conferences/submission?a=1&submission=88']);
  assert.deepEqual(attempts, [false, true, true]);
  assert.deepEqual(await sw.evaluate(() => ecTabs), Array(3).fill(false));
  assert.ok(!ctx.pages().some((tab) => tab.url().startsWith(origin)));
  assert.ok((await send('session', { id: 'easychair', connect: false })).ok);
  await open('settings');
  console.log('✓ EasyChair 一次授权、无账号时关闭标签页、错密停试、确认手动登录、后台标签页续登、跳过审稿和草稿、读到 1 篇录用');
}

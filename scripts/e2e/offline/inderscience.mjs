import assert from 'node:assert/strict';

// Inderscience 的后台请求始终没有会话。标签页走原生表单和同源请求，登录后仍有隐藏表单。
export async function inderscience({ ctx, sw, base, p, open, send, waitUntil, idle, inderscienceOrigins }) {
  const home = 'https://www.indersciencesubmissions.com/index.php';
  const bare = 'https://indersciencesubmissions.com/';
  const board = bare + 'track/index.php';
  const list = 'https://www.indersciencesubmissions.com/track/index.php?mode=c';
  const form = `<form method="post" action="/other"><input type="submit" name="cmdSubmit" value="Save &amp; Continue"></form>
      <form method="post" action="/index.php?action=login"><input name="txtUsername"><input name="txtPassword" type="password">
      <input type="submit" name="cmdSubmit" value="Log in"></form>`;
  const signed = '<p class="login">Logged in as: demo_author <a href="/session/index.php?action=logout">Log out</a></p><div hidden>' + form + '</div>';
  const submissions = signed + `<table id="myTable1">
      <tr><td>Submission ID</td><td>Submission Title</td><td>Submission Date</td><td>Action</td><td>Status</td></tr>
      <tr><td>TEST-71</td><td>Paper</td><td>12-Jun-2026</td><td>View</td><td>Author Revising</td></tr>
      <tr><td>TEST-72</td><td>Draft</td><td>13-Jun-2026</td><td>Continue Submission</td><td>Incomplete</td></tr></table>`;
  await sw.evaluate(({ home, list, form }) => {
    const fetch = globalThis.fetch;
    const create = chrome.tabs.create.bind(chrome.tabs);
    globalThis.indTabs = [];
    chrome.tabs.create = (opts) => {
      if (opts.url === home) indTabs.push(opts.active);
      return create(opts);
    };
    globalThis.fetch = async (url, opts) => url === list
      ? Object.defineProperty(new Response(form), 'url', { value: home }) : fetch(url, opts);
  }, { home, list, form });
  const attempts = [];
  let confirmed = false;
  const html = (route, body) => route.fulfill({ contentType: 'text/html', body });
  // 首次停在 www，之后模拟无会话时跳到裸域登录。
  let redirect = false;
  await ctx.route(home, (route) => html(route, redirect ? '<script>location.replace("' + bare + 'index.php")</script>' : form));
  await ctx.route(bare + 'index.php', (route) => html(route, form));
  await ctx.route(bare + 'index.php?action=login', (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      const fields = new URLSearchParams(req.postData());
      const ok = fields.get('txtUsername') === 'demo_author' && fields.get('txtPassword') === 'offline-only';
      attempts.push([fields.get('cmdSubmit'), ok]);
      if (!ok) return html(route, '<p>Incorrect username or password</p>' + form);
    }
    return html(route, '<script>location.replace("/track/index.php")</script>');
  });
  await ctx.route(board, (route) => html(route, confirmed ? signed : '<p>Loading</p>'));
  await ctx.route(board + '?mode=c', (route) => html(route, submissions));
  await p.goto(base + 'popup.html');
  await p.evaluate(async (url) => {
    chrome.tabs.query = async () => [{ id: 1, url }];
    chrome.permissions.contains = async () => false;
    globalThis.requests = [];
    chrome.permissions.request = async ({ origins }) => { requests.push(origins); return true; };
    await import('./popup.js?mock-inderscience');
  }, bare);
  await p.click('#hereSession');
  await p.waitForSelector('#here .slim');
  await idle(12000);
  assert.deepEqual(await p.evaluate(() => globalThis.requests), [inderscienceOrigins]);
  const expired = (await send('state')).platforms.inderscience;
  assert.equal(expired.status, 'need-human', expired.message);
  assert.match(expired.message, /请登录一次 Inderscience/);
  assert.ok(!expired.tabId && !ctx.pages().some((t) => t.url() === home));
  redirect = true;
  await open('accounts/inderscience');
  await p.waitForSelector('[data-session=inderscience] [data-edit]');
  assert.ok((await send('saveCred', { id: 'inderscience', username: 'demo_author', password: 'wrong' })).ok);
  await idle(12000);
  const rejected = (await send('state')).platforms.inderscience;
  assert.equal(rejected.status, 'auth-rejected', rejected.message);
  await send('refresh', { id: 'inderscience' });
  await idle();
  assert.deepEqual(attempts, [['Log in', false]]);
  const manual = await ctx.newPage();
  await manual.goto(bare + 'index.php');
  await manual.fill('[name=txtUsername]', 'demo_author');
  await manual.fill('[name=txtPassword]', 'offline-only');
  await manual.click('[value="Log in"]');
  await manual.waitForURL(board);
  await waitUntil(() => sw.evaluate(async () => Object.values(await chrome.storage.session.get(null))
    .some((v) => v.platform === 'inderscience')), () => '未暂存手动输入的用户名');
  assert.equal((await send('state')).creds.creds.inderscience.source, 'manual');
  confirmed = true;
  await manual.goto(board);
  await waitUntil(async () => (await send('state')).creds.creds.inderscience?.source === 'captured', () => '未通过页面确认手动登录');
  assert.equal((await send('state')).creds.creds.inderscience.username, 'demo_author');
  await manual.close();
  await waitUntil(() => sw.evaluate(() => chrome.alarms.get('soon:inderscience')), () => '未安排登录后重查');
  await sw.evaluate(() => chrome.alarms.clear('soon:inderscience'));
  await send('refresh', { id: 'inderscience' });
  await idle(12000);
  const result = await send('state');
  assert.equal(result.platforms.inderscience.status, 'ok', result.platforms.inderscience.message);
  assert.equal(result.platforms.inderscience.count, 1);
  assert.equal(result.items['inderscience:TEST-71'].status, 'Author Revising');
  assert.equal(result.items['inderscience:TEST-71'].url, list);
  assert.ok(!result.items['inderscience:TEST-72']);
  assert.deepEqual(attempts, [['Log in', false], ['Log in', true], ['Log in', true]]);
  assert.deepEqual(await sw.evaluate(() => indTabs), Array(3).fill(false));
  assert.ok(!ctx.pages().some((t) => t.url() === home || t.url().startsWith(bare)));
  assert.ok((await send('session', { id: 'inderscience', connect: false })).ok);
  await open('settings');
  console.log('✓ Inderscience 仅授权本站、无账号时关闭标签页、错密停试、手动登录确认身份、后台标签页续登、2 行只存 1 篇作者稿');
}

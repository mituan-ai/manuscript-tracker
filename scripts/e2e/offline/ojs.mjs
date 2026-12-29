import assert from 'node:assert/strict';

export async function ojs({ ctx, sw, send, waitUntil, idle }) {
  const site = 'journals.example/alpha';
  const base = 'https://' + site;
  const login = base + '/login';
  const board = base + '/dashboard/mySubmissions';
  const form = '<body class="pkp_page_login pkp_op_index"><form method="post" id="login" action="' + login +
    '/signIn" onsubmit="return false"><input name="username" value="local"><input name="password" type="password" value="offline">' +
    '<input name="csrfToken" value="test"><button>Sign in</button></form></body>';
  const tab = await ctx.newPage();
  await tab.route('https://journals.example/**', (route) => route.fulfill({ contentType: 'text/html',
    body: route.request().url().endsWith('/login') ? form :
      '<body class="pkp_page_dashboard pkp_op_mySubmissions"><script>var pkp = {}; pkp.currentUser = {"id":17,"roles":[65536]};</script></body>' }));
  await sw.evaluate(() => {
    globalThis.beforeOjs = globalThis.fetch;
    globalThis.fetch = async (url) => Object.defineProperty(new Response('{"items":[],"itemsMax":0}'), 'url', { value: url });
  });
  await send('webAdd', { url: board, journal: 'Demo', rows: [], ojs: site });
  await idle();
  const account = async () => (await send('state')).creds.creds['ojs:' + site];
  const pending = () => sw.evaluate(async () => Object.keys(await chrome.storage.session.get(null)).some((k) => k.startsWith('capture:')));
  const submit = async () => {
    await tab.goto(login);
    await tab.click('button');
  };
  await send('saveSettings', { patch: { captureLogins: false } });
  await submit();
  assert.equal(await pending(), false);
  await send('saveSettings', { patch: { captureLogins: true } });
  await submit();
  await waitUntil(pending, () => 'OJS 手动登录未暂存');
  await tab.goto(board.replace('/alpha/', '/beta/'));
  assert.equal(await account(), undefined);
  await tab.goto(board);
  await waitUntil(account, () => 'OJS 本刊看板没有确认手动登录');
  assert.equal((await account()).source, 'captured');
  await tab.close();
  await send('webRemove', { site });
  assert.equal(await account(), undefined);
  // OJS 2 查询式各刊共用 index.php，只有同刊作者页才确认暂存的账号。
  const classic = 'journals.example/index.php/demo';
  const prefix = 'https://journals.example/index.php?journal=demo&page=';
  const meta = '<meta name="generator" content="Open Journal Systems 2.4.3.0">';
  const empty = meta + '<div id="submissions"><table class="listing"><tr class="heading"><td>ID</td><td>MM-DD<br>Submit</td>' +
    '<td>Title</td><td>Status</td></tr><tr><td class="nodata">No Submissions</td></tr></table></div>';
  await sw.evaluate((html) => {
    globalThis.fetch = async (url) => Object.defineProperty(new Response(html), 'url', { value: url });
  }, empty);
  await send('webAdd', { url: prefix + 'author&op=index&path%5B%5D=completed', journal: 'Demo 2', rows: [], ojs: classic });
  await idle();
  const saved = async () => (await send('state')).creds.creds['ojs:' + classic];
  const page = await ctx.newPage();
  await page.route('https://journals.example/**', (route) => route.fulfill({ contentType: 'text/html',
    body: route.request().url() === prefix + 'login' ? meta + '<form method="post" id="signinForm" action="' +
      prefix + 'login&op=signIn" onsubmit="return false"><input name="username" value="demo">' +
      '<input type="password" name="password" value="offline"><button>Sign in</button></form>' : empty }));
  await page.goto(prefix + 'login');
  await page.click('button');
  await waitUntil(pending, () => 'OJS 2 登录未暂存');
  await page.goto(prefix.replace('demo', 'other') + 'author');
  assert.equal(await saved(), undefined);
  await page.goto(prefix + 'author');
  await waitUntil(saved, () => 'OJS 2 本刊作者列表没有确认登录');
  await page.close();
  await send('webRemove', { site: classic });
  assert.equal(await saved(), undefined);
  await sw.evaluate(async () => {
    globalThis.fetch = globalThis.beforeOjs;
    delete globalThis.beforeOjs;
    await chrome.alarms.clear('soon:web');
  });
  console.log('OJS 手动登录、跨刊隔离和移除账号通过');
}

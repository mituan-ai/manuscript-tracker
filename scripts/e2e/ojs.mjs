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
  await sw.evaluate(async () => {
    globalThis.fetch = globalThis.beforeOjs;
    delete globalThis.beforeOjs;
    await chrome.alarms.clear('soon:web');
  });
  console.log('OJS 手动登录、跨刊隔离和移除账号通过');
}

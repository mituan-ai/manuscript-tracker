import assert from 'node:assert/strict';

export async function peerj({ ctx, sw, open, send, waitUntil, idle }) {
  const id = 'peerj', origin = 'https://peerj.com';
  const form = '<form id="pw-login" action="/login_check" method="post"><input type="hidden" name="_csrf_token" value="token">' +
    '<input name="_username"><input type="password" name="_password"><button type="submit" name="_submit">Login</button></form>';
  await sw.evaluate(({ origin, form }) => {
    const fetch = globalThis.fetch;
    globalThis.peerjTest = { fetch, posts: 0, valid: false };
    globalThis.fetch = async (url, opts) => {
      if (!url.startsWith(origin)) return fetch(url, opts);
      const reply = (body, status = 200, final = url) => Object.defineProperty(new Response(body, { status }), 'url', { value: final });
      if (url === origin + '/login/') return reply(form);
      if (url === origin + '/login_check') {
        peerjTest.posts++;
        const fields = opts.body;
        peerjTest.valid = opts.method === 'POST' && opts.redirect === 'manual' && fields.get('_csrf_token') === 'token' &&
          fields.get('_username') === 'demo@example.org' && fields.get('_password') === 'offline';
        return reply('');
      }
      if (url === origin + '/manuscripts/') {
        if (!peerjTest.valid) return reply(form, 200, origin + '/login');
        return reply('<div class="dashboard-item"><span class="label-dashboard"><span class="label">Under review</span></span>' +
          '<div class="dashboard-item-title"><a href="/manuscripts/21/">Example</a></div></div>');
      }
      return reply('', 404);
    };
  }, { origin, form });
  assert.ok((await send('session', { id, connect: true })).ok);
  await idle();
  assert.equal((await send('state')).platforms.peerj.status, 'need-human');
  await open('accounts/peerj');
  await ctx.route(origin + '/**', (route) => route.fulfill({ contentType: 'text/html',
    body: route.request().url() === origin + '/login/' ? form : '<div class="isLoggedIn"></div>' }));
  const tab = await ctx.newPage();
  await tab.goto(origin + '/login/');
  await tab.fill('[name=_username]', 'demo@example.org');
  await tab.fill('[name=_password]', 'offline');
  await tab.click('[name=_submit]');
  await waitUntil(async () => (await send('state')).creds.creds.peerj?.source === 'captured', () => 'PeerJ 登录后未保存账号');
  await tab.close();
  await sw.evaluate(() => chrome.alarms.clear('soon:peerj'));
  await send('refresh', { id });
  await idle();
  const state = await send('state');
  assert.equal(state.platforms.peerj.status, 'ok', state.platforms.peerj.message);
  assert.equal(state.items['peerj:21'].status, 'Under review');
  assert.equal(await sw.evaluate(() => peerjTest.posts), 1);
  assert.ok((await send('session', { id, connect: false })).ok);
  assert.ok(!(await send('state')).creds.creds.peerj);
  await sw.evaluate(() => { globalThis.fetch = peerjTest.fetch; delete globalThis.peerjTest; });
  await ctx.unroute(origin + '/**');
  await open('settings');
  console.log('✓ PeerJ 过期提示、手动登录记账号、续登一次读到 1 篇、断开清除账号');
}

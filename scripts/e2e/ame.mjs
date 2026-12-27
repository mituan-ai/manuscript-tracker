import assert from 'node:assert/strict';

export async function ame({ ctx, sw, send, idle, waitUntil }) {
  const id = 'ame', site = 'https://tlcr.amegroups.org', author = site + '/author';
  const auth = 'https://auth.amegroups.cn';
  const login = auth + '/sign-in?service=' + encodeURIComponent(site + '/login?source=%2Fauthor');
  const list = (row) => '<table class="listing"><tr><th>ID</th><th>Submitted Date</th><th>Title</th><th>Status</th></tr>' + row + '</table>';
  const empty = list('<tr><td class="nodata" colspan="4">No Submissions</td></tr>');
  const active = list('<tr><td class="submission-id">TEST-2026-17</td><td>12-11</td><td>Sample</td><td>Under Review (Step 2/5)</td></tr>');
  await sw.evaluate(({ author, login, active, empty }) => {
    globalThis.ameTest = { fetch, expired: false };
    globalThis.fetch = async (url, opts) => {
      if (!url.startsWith(author)) return ameTest.fetch(url, opts);
      if (ameTest.expired) return Response.redirect(login);
      return Object.defineProperty(new Response(url === author ? active : empty), 'url', { value: url });
    };
  }, { author, login, active, empty });
  const sites = /^https:\/\/(?:tlcr\.amegroups\.org|auth\.amegroups\.cn)\//;
  const posts = [];
  await ctx.route(sites, async (route) => {
    const req = route.request(), url = req.url();
    const html = (body) => route.fulfill({ contentType: 'text/html', body });
    if (url === author) return html(`<script>location.replace("${login}")</script>`);
    if (url === author + '/index/active') return html(active);
    if (url === login) return html(`<form><input class="account" type="text"><input class="password" type="password">
      <div class="row btn_login"><div class="btn_login">Sign in</div></div></form>
      <script>document.querySelector('.btn_login > div').onclick = async () => {
        const body = new URLSearchParams({email:document.querySelector('input.account').value, password:document.querySelector('input.password').value});
        if ((await fetch('/ssoLogin', {method:'POST',body})).ok) location.replace('${author}/index/active');
      }</script>`);
    if (url !== auth + '/ssoLogin' || req.method() !== 'POST') return route.abort();
    const form = new URLSearchParams(req.postData());
    const valid = form.get('email') === 'demo@example.invalid' && form.get('password') === 'ame-offline-only';
    posts.push(valid);
    if (valid) await sw.evaluate(() => { ameTest.expired = false; });
    return route.fulfill({ status: valid ? 200 : 401, json: { status: valid } });
  });
  assert.ok((await send('session', { id, connect: true, url: author })).ok);
  await idle();
  const tab = await ctx.newPage();
  await tab.goto(login);
  await tab.fill('input.account', 'demo@example.invalid');
  await tab.fill('input.password', 'ame-offline-only');
  await tab.click('.btn_login > div');
  await waitUntil(async () => (await send('state')).creds.creds.ame?.source === 'captured', () => 'AME 回到作者列表后未保存账号');
  await tab.close();
  await sw.evaluate(async () => { await chrome.alarms.clear('soon:ame'); ameTest.expired = true; });
  await send('refresh', { id });
  await idle(15000);
  const state = await send('state');
  assert.equal(state.platforms.ame.status, 'ok', state.platforms.ame.message);
  assert.equal(state.items['ame:tlcr:TEST-2026-17'].submittedAt, await sw.evaluate(() => +new Date(2026, 11, 11)));
  assert.deepEqual(posts, [true, true]);
  assert.doesNotMatch(await sw.evaluate(async () => JSON.stringify(await chrome.storage.local.get(null))), /ame-offline-only/);
  assert.ok((await send('session', { id, connect: false })).ok);
  const after = await send('state');
  assert.ok(!after.sessions.ame && !after.creds.creds.ame && !after.items['ame:tlcr:TEST-2026-17']);
  await sw.evaluate(() => { globalThis.fetch = ameTest.fetch; delete globalThis.ameTest; });
  await ctx.unroute(sites);
  console.log('✓ AME 统一登录回到本刊后记账号，过期续登一次，按稿号补年，断开清理');
}

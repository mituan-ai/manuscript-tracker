import assert from 'node:assert/strict';

export async function spie({ ctx, sw, p, open, send, idle }) {
  const id = 'spie', hub = 'https://authorhub.spie.org', oauth = 'https://oauth.spie.org';
  const board = hub + '/dashboard', login = oauth + '/Account/Login', options = login + 'Options';
  const passwordUrl = login + 'WithPassword?returnUrl=%2F';
  const key = 'oidc.user:https://oauth.spie.org:d6a4ff5c-f8c0-490c-8f8c-12017a40c2d4';
  const first = `<form id="LoginForm" method="post"><input type="hidden" id="LoginStage" name="LoginStage" value="UsernameEntry">
    <input id="Username" name="Username"><button id="continue-button" formaction="/Account/LoginOptions">Continue</button></form>`;
  const second = `<form id="LoginForm" method="post" action="/Account/LoginOptions?returnUrl=%2F">
    <input type="hidden" id="LoginStage" name="LoginStage" value="LoginOptions">
    <input type="hidden" id="Username" name="Username" value="demo_author">
    <input name="SelectedLoginMethod" type="radio" value="email" checked>
    <input name="SelectedLoginMethod" type="radio" value="password" id="passwordOption"
      onclick="this.form.action='/Account/LoginWithPassword?returnUrl=%2F'; document.getElementById('Password').hidden=false; document.getElementById('continue-button').textContent='Sign In'">
    <input id="Password" name="Password" type="password" hidden><button id="continue-button">Continue</button></form>`;
  const row = { trackingNumber: 'TEST-1', journalCode: 'TEST', journalTitle: 'Demo', htmlTitle: '<i>Example</i> &amp; test',
    dateSubmitted: '2026-01-02T15:04:05Z', lastActivity: '2026-01-03T08:05:06', submissionStatus: '100000009', pubStatus: 'In review' };
  let signed = false, empty = false;
  const posts = [], calls = [], unexpected = [];
  const sites = /^https:\/\/(?:authorhub|oauth)\.spie\.org\//;
  await ctx.route(sites, (route) => {
    const req = route.request(), url = req.url();
    const html = (body) => route.fulfill({ contentType: 'text/html', body });
    if (url === board) {
      if (!signed) return html(`<script>location.replace("${login}")</script>`);
      return html(`<script>localStorage.setItem("${key}", JSON.stringify({access_token:"offline-token",expires_at:Date.now()/1000+3600,profile:{sub:"123"}}))</script>`);
    }
    if (url === login) return html(first);
    if ((url === options || url === passwordUrl) && req.method() === 'POST') {
      const data = new URLSearchParams(req.postData());
      posts.push([url, data.get('LoginStage'), data.get('Username'), data.get('SelectedLoginMethod'), data.get('Password')]);
      if (url === options) return html(second);
      signed = data.get('SelectedLoginMethod') === 'password' && data.get('Password') === 'offline-only';
      return html(signed ? `<script>location.replace("${board}")</script>` : first.replace('</form>', '<div class="danger">We could not complete your Sign in request.</div></form>'));
    }
    if (url === hub + '/api/GeneralUserSubmission/GetSubmissionsByContact?contactId=123') {
      calls.push([req.method(), req.headers().authorization, req.postData()]);
      return route.fulfill({ json: { status: true, data: empty ? [] : [row, { ...row, trackingNumber: 'TEST-2', dateSubmitted: null, submissionStatus: '166000000', pubStatus: 'Incomplete' }] } });
    }
    if (!url.endsWith('/favicon.ico')) unexpected.push(url);
    return route.abort();
  });
  assert.ok((await send('session', { id, connect: true })).ok);
  await idle(12000);
  assert.equal((await send('state')).platforms.spie.status, 'need-human');
  await open('accounts/spie');
  await p.waitForSelector('[data-session=spie] [data-edit]');
  assert.match(await p.getAttribute('form[data-id=spie] [name=username]', 'placeholder'), /SPIE (用户名|username)/);
  assert.ok((await send('saveCred', { id, username: 'demo_author', password: 'offline-only' })).ok);
  await idle(15000);
  const state = await send('state');
  assert.equal(state.platforms.spie.status, 'ok', state.platforms.spie.message);
  assert.equal(state.platforms.spie.count, 1);
  assert.equal(state.items['spie:TEST-1'].title, 'Example & test');
  assert.equal(state.items['spie:TEST-1'].section, '100000009');
  assert.ok(!state.items['spie:TEST-2']);
  assert.ok(!JSON.stringify(await sw.evaluate(() => chrome.storage.local.get(null))).includes('offline-token'));
  empty = true;
  await send('refresh', { id });
  await idle(12000);
  const result = (await send('state')).platforms.spie;
  assert.equal(result.status, 'ok', result.message);
  assert.equal(result.count, 0);
  assert.deepEqual(posts, [
    [options, 'UsernameEntry', 'demo_author', null, null],
    [passwordUrl, 'LoginOptions', 'demo_author', 'password', 'offline-only'],
  ]);
  assert.deepEqual(calls, Array(2).fill(['POST', 'Bearer offline-token', null]));
  assert.deepEqual(unexpected, []);
  assert.ok((await send('session', { id, connect: false })).ok);
  assert.ok(!(await send('state')).creds.creds.spie);
  await ctx.unroute(sites);
  await open('settings');
  console.log('✓ SPIE 无账号提示过期，续登只选密码，页面内读 1 篇、跳过草稿，空列表 0 篇');
}

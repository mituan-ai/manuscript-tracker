import assert from 'node:assert/strict';

// Frontiers 的密码错误只出现在登录接口响应。临时浏览器实际注入两种脚本，站点和接口均离线。
export async function frontiers({ ctx, sw, base, p, open, send, waitUntil, idle, frontiersOrigins }) {
  const board = 'https://myfrontiers.frontiersin.org/overview';
  const login = 'https://www.frontiersin.org/people/login?returnUrl=demo';
  const home = 'https://www.frontiersin.org/';
  const journal = home + 'journals/demo';
  const endpoint = '/api/onboarding-ui/v1/session/login';
  const attempts = [];
  await sw.evaluate((board) => {
    const fetch = globalThis.fetch;
    const create = chrome.tabs.create.bind(chrome.tabs);
    globalThis.fr = { signedIn: false, tabs: [], calls: [] };
    // 只缩短 Frontiers 重查的等待时间，保留浏览器闹钟和后台调度。
    const schedule = fr.schedule = chrome.alarms.create.bind(chrome.alarms);
    chrome.alarms.create = (name, opts) => {
      if (name !== 'soon:frontiers') return schedule(name, opts);
      fr.retryMinutes = opts.delayInMinutes;
      return schedule(name, { when: Date.now() + 500 });
    };
    chrome.tabs.create = (opts) => {
      if (opts.url === board) fr.tabs.push(opts.active);
      return create(opts);
    };
    globalThis.fetch = async (url, opts) => {
      if (url !== 'https://ebhub-api.frontiersin.org/v2/projects') return fetch(url, opts);
      fr.calls.push([opts.method, opts.credentials]);
      if (!fr.signedIn) return new Response('', { status: 401 });
      return Response.json({ total: 3, items: [
        { assignmentType: 'reviewing', manuscriptId: 1, stage: 'submitted' },
        { assignmentType: 'draftSubmission', id: 2, stage: 'inPreparation' },
        { assignmentType: 'authoring', manuscriptId: 3, title: 'Offline paper', journal: 'Demo', stage: 'inInteractiveReview' },
      ] });
    };
  }, board);
  await ctx.route(board, async (route) => await sw.evaluate(() => fr.signedIn)
    ? route.fulfill({ contentType: 'text/html', body: '<main>Overview</main>' })
    : route.fulfill({ contentType: 'text/html', body: `<script>location.replace('${login}')</script>` }));
  for (const url of [home, journal]) await ctx.route(url, (route) => route.fulfill({ contentType: 'text/html', body: '<main>Frontiers</main>' }));
  await ctx.route(login, (route) => route.fulfill({ contentType: 'text/html', body: `<form>
      <input name="emailAddress" type="email"><input name="password" type="password">
      <label><input type="checkbox">Remember me</label><button id="button-login">Log in with email</button>
      </form><script>
        const submit = window.fetch;
        document.querySelector('form').onsubmit = async function (e) {
          e.preventDefault();
          const ok = this.elements[0].value === 'demo@example.invalid' && this.elements[1].value === 'offline-only';
          const r = await submit('${endpoint}', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ok, remember: this.elements[2].checked }) });
          if (r.ok) location.replace(this.elements[2].checked ? '${board}' : '#pending');
        };
      </script>` }));
  await ctx.route('https://www.frontiersin.org' + endpoint, async (route) => {
    const data = route.request().postDataJSON();
    attempts.push(data);
    if (!data.ok) return route.fulfill({ status: 412, json: { Code: 6 } });
    await sw.evaluate(() => { fr.signedIn = true; });
    return route.fulfill({ json: {} });
  });
  await p.goto(base + 'popup.html');
  await p.evaluate(async () => {
    chrome.tabs.query = async () => [{ id: 1, url: 'https://review.frontiersin.org/review/demo' }];
    chrome.permissions.contains = async () => false;
    globalThis.requests = [];
    chrome.permissions.request = async ({ origins }) => { globalThis.requests.push(origins); return true; };
    await import('./popup.js?mock-frontiers');
  });
  await p.click('#hereSession');
  await p.waitForSelector('#here .slim');
  await idle(12000);
  assert.deepEqual(await p.evaluate(() => globalThis.requests), [frontiersOrigins]);
  const expired = (await send('state')).platforms.frontiers;
  assert.equal(expired.status, 'need-human', expired.message);
  assert.match(expired.message, /请登录一次 Frontiers/);
  assert.ok(!expired.tabId && !ctx.pages().some((t) => t.url() === login));
  assert.deepEqual(attempts, []);
  await open('accounts/frontiers');
  await p.waitForSelector('[data-session=frontiers] [data-edit]');
  assert.ok((await send('saveCred', { id: 'frontiers', username: 'demo@example.invalid', password: 'wrong' })).ok);
  await idle(12000);
  const rejected = (await send('state')).platforms.frontiers;
  assert.equal(rejected.status, 'auth-rejected', rejected.message);
  await send('refresh', { id: 'frontiers' });
  await idle();
  assert.deepEqual(attempts, [{ ok: false, remember: true }]);
  const pending = (id) => sw.evaluate(async (id) => Object.entries(await chrome.storage.session.get(null))
    .some(([k, v]) => k.startsWith('capture:') && v.platform === id), id);
  const calls = () => sw.evaluate(() => fr.calls.length);
  const beforeLogin = await calls();
  const manual = await ctx.newPage();
  await manual.goto(login);
  await manual.fill('[name=emailAddress]', 'demo@example.invalid');
  await manual.fill('[name=password]', 'offline-only');
  await manual.click('#button-login');
  // 接口已能读取，但仍在登录页，账号只能暂存。之后模拟实测的首页落点。
  await manual.waitForURL(login + '#pending', { timeout: 6000 });
  await waitUntil(() => pending('frontiers'), () => '未暂存手动提交的 Frontiers 账号');
  assert.equal((await send('state')).creds.creds.frontiers.source, 'manual');
  assert.equal(await calls(), beforeLogin);
  await manual.goto(home);
  await waitUntil(async () => (await send('state')).creds.creds.frontiers?.source === 'captured', () => '未记住手动登录的 Frontiers 账号');
  await waitUntil(async () => (await send('state')).platforms.frontiers.status === 'ok', () => '回到首页后未自动重查 Frontiers', 12000);
  assert.equal(await sw.evaluate(() => fr.retryMinutes), 1);
  assert.ok(await calls() >= beforeLogin + 2); // 确认会话，随后重查
  assert.equal((await send('state')).platforms.frontiers.count, 1);
  await manual.close();
  console.log('✓ Frontiers 留在登录页只暂存，回到官网首页后保存账号，定时重查从 auth-rejected 恢复为 ok');
  await sw.evaluate(() => { chrome.alarms.create = fr.schedule; fr.signedIn = false; });
  await send('refresh', { id: 'frontiers' });
  await idle(12000);
  const result = await send('state');
  assert.equal(result.platforms.frontiers.status, 'ok', result.platforms.frontiers.message);
  assert.equal(result.platforms.frontiers.count, 1);
  assert.equal(result.items['frontiers:3'].status, 'inInteractiveReview');
  assert.ok(!result.items['frontiers:1'] && !result.items['frontiers:2']);
  assert.deepEqual(attempts, [{ ok: false, remember: true }, { ok: true, remember: false }, { ok: true, remember: true }]);
  assert.deepEqual(await sw.evaluate(() => fr.tabs), Array(3).fill(false));
  assert.ok(await sw.evaluate(() => fr.calls.every(([method, credentials]) => method === 'GET' && credentials === 'include')));
  assert.ok(!ctx.pages().some((t) => t.url() === board || t.url() === login));
  // ORCID 在同一标签页直接回到官网，不能靠落点判定成功。
  const orcid = 'https://orcid.org/signin?client_id=APP-4DPEW6SVSNQHKC8G&redirect_uri=https://identityprovider.frontiersin.org/demo';
  await ctx.route(orcid, (route) => route.fulfill({ contentType: 'text/html', body:
    '<input id="username-input"><input type="password" id="password"><button id="signin-button">Sign in</button>' }));
  const tab = await ctx.newPage();
  await tab.goto(orcid);
  await waitUntil(async () => (await send('state')).orcid.used.includes('frontiers'), () => '未识别 Frontiers 的 ORCID 登录');
  await tab.fill('#username-input', 'demo@example.invalid');
  await tab.fill('#password', 'offline-only');
  await tab.click('#signin-button');
  await waitUntil(() => pending('orcid'), () => '未暂存 ORCID 账号');
  const beforeReturn = await calls();
  await sw.evaluate(() => { fr.signedIn = false; });
  await tab.goto(home);
  await waitUntil(async () => await calls() > beforeReturn, () => '未在首页核实 ORCID 登录');
  assert.ok(!(await send('state')).creds.creds.orcid);
  assert.ok(await pending('orcid'));
  await sw.evaluate(() => { fr.signedIn = true; });
  await tab.goto(journal);
  await waitUntil(async () => (await send('state')).creds.creds.orcid?.source === 'captured', () => '未在官网期刊页确认 ORCID 登录');
  await tab.close();
  await send('deleteCred', { id: 'orcid' });
  console.log('✓ Frontiers ORCID 回到首页但接口返回 401 时不保存，转到期刊页且接口成功后保存');
  assert.ok((await send('session', { id: 'frontiers', connect: false })).ok);
  await open('settings');
  console.log('✓ Frontiers 一次授权三站、无账号时关闭标签页、412 Code 6 停试、手动记账号、401 后台标签页续登、3 条只保存 1 篇作者稿件');
}

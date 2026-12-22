import assert from 'node:assert/strict';

// 一次性浏览器的网络已禁用。窗口、框架、消息来源、账号库和页面注入走正式路径。
export async function classicEm({ ctx, sw, p, open, send, waitUntil, idle }) {
  const origin = 'https://www.editorialmanager.com/';
  const login = origin + 'local/login.asp';
  const board = origin + 'local/AuthorMainMenu.aspx';
  const row = '[data-site="editorialmanager.com/local"].web';
  const menu = '<h1>Author Main Menu</h1><a href="list">Submissions Being Processed (1)</a>';
  const form = '<form method="post" onsubmit="return false"><input id="hdnUseIdentityLogin" type="hidden" value="False">' +
    '<input id="username"><input type="password" id="passwordTextbox"><button type="button" id="loginButton">Login</button>' +
    '<input type="button" name="authorLogin" value="Author Login"></form>';
  await sw.evaluate(({ origin, form, menu }) => {
    const old = globalThis.fetch;
    globalThis.classic = { windows: [], old, active: false };
    globalThis.fetch = async (url, opts) => {
      if (!url.startsWith(origin)) return old(url, opts);
      const text = url.endsWith('login.asp') ? form.replace('False', url.includes('/shared/') ? 'True' : 'False') :
        !classic.active ? form : url.endsWith('/AuthorMainMenu.aspx') ? menu :
        url.endsWith('/list') ? '<table><tr><th>Manuscript ID</th><th>Status</th></tr><tr><td>E-5</td><td>Submitted</td></tr></table>' :
        '<iframe id="content"></iframe>';
      return Object.defineProperty(new Response(text), 'url', { value: url });
    };
    classic.create = chrome.windows.create.bind(chrome.windows);
    chrome.windows.create = (opts) => {
      classic.windows.push(opts.state);
      return classic.create(opts);
    };
  }, { origin, form, menu });
  let mode = 'manual';
  const attempts = [];
  const routePage = async (route) => {
    const url = new URL(route.request().url());
    const respond = (body) => route.fulfill({ contentType: 'text/html', body });
    if (url.pathname.endsWith('AuthorMainMenu.aspx')) {
      await sw.evaluate(() => { classic.active = true; });
      return respond(menu);
    }
    if (url.pathname.endsWith('login.asp') && !url.search)
      return respond('<iframe name="content" src="login.asp?frame"></iframe>');
    return respond(form + (mode === 'captcha' ? '<input name="captcha">' : '') +
      '<script>document.querySelector("[name=authorLogin]").onclick = () => {' +
      'if (username.value !== "private-user" || passwordTextbox.value !== "private-pass") return;' +
      (mode === 'manual' ? '' : 'window.top.postMessage("author","*");') +
      (mode === 'wrong' ? 'document.body.insertAdjacentHTML("beforeend","<div class=error>Incorrect password private-user</div>");'
        : mode === 'success' ? 'top.location.href = "' + board + '";' : '') + '}</script>');
  };
  await ctx.addInitScript(() => addEventListener('message', (e) => { if (e.data === 'author') console.log('classic-author'); }));
  ctx.on('console', (m) => { if (m.text() === 'classic-author') attempts.push(mode); });
  await ctx.route(origin + '**', routePage);
  await send('webAdd', { url: origin + 'local/Default.aspx', journal: 'Local', family: 'other-publishers', rows: [] });
  const tab = await ctx.newPage();
  const manual = async (url) => {
    await tab.goto(url);
    const frame = tab.frameLocator('iframe');
    await frame.locator('#username').fill('private-user');
    await frame.locator('#passwordTextbox').fill('private-pass');
    await frame.locator('[name=authorLogin]').click();
  };
  const pending = () => sw.evaluate(async () => Object.keys(await chrome.storage.session.get(null)).some((k) => k.startsWith('capture:')));
  const account = async () => (await send('state')).creds.creds['em:local'];
  await manual(login.replace('/local/', '/other/'));
  assert.equal(await pending(), false);
  await send('saveSettings', { patch: { captureLogins: false } });
  await manual(login);
  assert.equal(await pending(), false);
  await send('saveSettings', { patch: { captureLogins: true } });
  await manual(login);
  await waitUntil(pending, () => '经典 EM 已添加期刊在框架里登录未暂存');
  await tab.goto(origin + 'local/RequiredRegistrationQuestions.aspx?profile');
  assert.equal(await account(), undefined);
  await tab.goto(board);
  await waitUntil(account, () => '作者菜单没有确认经典 EM 手动登录');
  assert.equal((await account()).source, 'captured');
  await tab.close();
  const refresh = async (next) => {
    mode = next;
    await sw.evaluate(() => { classic.active = false; });
    await send('refresh', { id: 'web' });
    await idle(13000);
  };
  await refresh('success');
  assert.equal((await send('state')).items['web:editorialmanager.com/local:E-5']?.status, 'Submitted');
  await refresh('captcha');
  await refresh('wrong');
  await refresh('wrong');
  assert.deepEqual(attempts, ['success', 'wrong']);
  assert.deepEqual(await sw.evaluate(() => classic.windows), Array(3).fill('minimized'));
  assert.doesNotMatch(JSON.stringify(await sw.evaluate(() => chrome.storage.local.get(null))), /private-pass|private-user/);
  assert.ok(!ctx.pages().some((page) => page.url().startsWith(origin)));
  await open('accounts/other-publishers');
  await p.click(row + ' [data-edit]');
  const edit = p.locator('form[data-id="em:local"]');
  await edit.locator('[name=username]').fill('private-user');
  await edit.locator('[name=password]').fill('private-pass');
  mode = 'success';
  await edit.locator('[type=submit]').click();
  await waitUntil(async () => (await account())?.source === 'manual', () => '账号页未更新按刊密码');
  await idle(13000);
  assert.deepEqual(attempts, ['success', 'wrong', 'success']);
  await send('webRemove', { site: 'editorialmanager.com/local' });
  assert.equal(await account(), undefined);

  // 统一登录时未保存密码也先借登录，确实看到表单就关窗。
  const shared = origin + 'shared/AuthorMainMenu.aspx';
  const id = 'https://id.editorialmanager.com/**';
  let useForm = false;
  await ctx.route(id, (route) => route.fulfill({ contentType: 'text/html', body: useForm
    ? '<form method="post"><input id="username"><input type="password"><button type="submit">Sign in</button></form>' +
      '<script>document.forms[0].onsubmit = function(e) {e.preventDefault(); if(this.elements[0].value === "private-user" && this.elements[1].value === "private-pass") location.href="' + shared + '"}</script>'
    : '<script>location.replace("' + shared + '")</script>' }));
  await send('webAdd', { url: origin + 'shared/default2.aspx', rows: [] });
  await refresh('borrow');
  assert.equal((await send('state')).web[0].status, 'ok');
  useForm = true;
  await refresh('form');
  assert.equal((await send('state')).web[0].status, 'expired');
  assert.ok(!ctx.pages().some((page) => page.url().startsWith('https://id.editorialmanager.com/')));
  await send('saveCred', { id: 'emsubmit', emSite: 'editorialmanager.com/shared', username: 'private-user', password: 'private-pass' });
  await idle(13000);
  const state = await send('state');
  assert.equal(state.web[0].status, 'ok');
  assert.equal(state.sessions.emsubmit, null);
  assert.deepEqual(Object.keys(state.creds.creds), ['emsubmit']);
  await send('webRemove', { site: 'editorialmanager.com/shared' });
  assert.ok((await send('state')).creds.creds.emsubmit);
  await send('deleteCred', { id: 'emsubmit' });
  await idle();
  await ctx.unroute(id);
  await ctx.unroute(origin + '**', routePage);
  await sw.evaluate(async () => {
    globalThis.fetch = classic.old;
    chrome.windows.create = classic.create;
    await chrome.alarms.clear('soon:web');
  });
  await open('settings');
  console.log('✓ 经典 EM 外壳页续登后从作者菜单读稿、框架内记账号、开关、作者登录、验证码、错密停用、更新和移除、借会话及共用账号');
}

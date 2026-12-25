import assert from 'node:assert/strict';

export async function journalXClassic({ ctx, sw, p, base, send, waitUntil, idle }) {
  const origin = 'https://journals.example';
  const site = 'journals.example/Journalx_Test';
  const root = 'https://' + site + '/';
  const home = root + 'author/Author.action';
  const login = root + 'authorLogOn.action';
  const id = 'journalx:' + site;
  const menu = '<span class="txt_km">示例刊</span><a href="/Journalx_Test/Logout.action">退出</a>' +
    '<strong>需要您进行操作的稿件</strong><strong>您可以进行操作的稿件</strong><strong>只需要您查看的稿件</strong>';
  // 合成页只用标记字符串代替站点加密，核对原按钮执行后真正送出的表单字段。
  const form = `<input id="username"><input id="2" type="password"><input id="user_name"><input type="password" id="password">
    <form method="post" id="login_form" action="j_acegi_security_check"><input name="j_username"><input name="j_password"></form>
    <input type="hidden" id="role_id" value="author"><input type="button" onclick="login()" value="登录">
    <script>
    const user = document.getElementById('user_name'), pass = document.getElementById('password');
    window.onload = () => { user.value = pass.value = ''; };
    function login() {
      if (!user.value || !pass.value) return;
      const f = document.getElementById('login_form');
      f.j_username.value = 'page-' + user.value;
      f.j_password.value = 'page-' + pass.value;
      f.submit();
    }</script>`;
  const posts = [];
  await ctx.route(root + '**', async (route) => {
    const req = route.request();
    const html = (body) => route.fulfill({ contentType: 'text/html; charset=utf-8', body });
    if (req.url() === login || req.url().startsWith(root + 'Login.action')) {
      return html(form + (posts.length === 2 ? '<img src="slow.png">' : ''));
    }
    if (req.url() === root + 'slow.png') {
      // 续登时用慢图推迟 load。旧脚本一填密码就放行，让 onload 在点击前清空两框。
      await req.frame().waitForFunction(() => document.getElementById('password')?.value, null, { polling: 20, timeout: 1200 })
        .catch((e) => { if (e.name !== 'TimeoutError') throw e; });
      return route.abort();
    }
    if (req.url() === home) return html(menu);
    if (req.url() === root + 'j_acegi_security_check') {
      posts.push([req.method(), req.postData()]);
      if (posts.length <= 2) return html('等待确认');
      await sw.evaluate(() => { globalThis.jxc.expired = false; });
      return html('<script>location.replace("author/Author.action")</script>');
    }
    return route.abort();
  });
  await sw.evaluate(({ menu, root }) => {
    globalThis.jxc = { fetch: globalThis.fetch, expired: false, calls: [] };
    globalThis.fetch = async (url, opts) => {
      if (!url.startsWith(root)) return jxc.fetch(url, opts);
      jxc.calls.push(url);
      return Object.defineProperty(new Response(jxc.expired ? '' : menu), 'url', { value: jxc.expired ? root + 'Login.action' : url });
    };
  }, { menu, root });
  const tab = await ctx.newPage();
  await tab.goto(home);
  const tabId = await sw.evaluate(async (url) => (await chrome.tabs.query({ url }))[0].id, home);
  await p.goto(base + 'popup.html');
  await p.evaluate(async (tab) => {
    chrome.tabs.query = async () => [tab];
    chrome.permissions.request = async ({ origins }) => { globalThis.requested = origins; return true; };
    await import('./popup.js?journalx-classic');
  }, { id: tabId, url: home });
  await p.waitForSelector('#hereAdd');
  assert.equal(await p.inputValue('#hereJournal'), '示例刊');
  assert.doesNotMatch(await p.innerText('#here'), /验证码|CAPTCHA/);
  await p.click('#hereAdd');
  await p.waitForSelector('#here .slim');
  await idle();
  assert.deepEqual(await p.evaluate(() => globalThis.requested), [origin + '/*']);
  const account = async () => (await send('state')).creds.creds[id];
  const pending = () => sw.evaluate(async (id) => Object.values(await chrome.storage.session.get(null)).some((v) => v.platform === id), id);
  async function submit(password) {
    await tab.goto(login);
    await tab.fill('#user_name', 'reader');
    await tab.fill('#password', password);
    await tab.click('[onclick]');
    await waitUntil(pending, () => '经典版未暂存本刊登录');
  }
  await submit('wrong');
  await tab.goto(root + 'Login.action?login_error=user_psw_error');
  await waitUntil(async () => !await pending(), () => '经典版错密后未清除暂存');
  assert.equal(await account(), undefined);
  await submit('offline');
  assert.equal(await account(), undefined);
  await tab.goto(home);
  await waitUntil(account, () => '作者首页未确认本刊账号');
  assert.equal((await account()).source, 'captured');
  await tab.close();
  await sw.evaluate(async () => {
    await chrome.alarms.clear('soon:web');
    jxc.expired = true;
    jxc.calls = [];
  });
  await send('refresh', { id: 'web' });
  await idle(12000);
  assert.equal((await send('state')).web.find((w) => w.site === site).status, 'ok');
  assert.deepEqual(await sw.evaluate(() => jxc.calls), [home, home]);
  assert.deepEqual(posts, ['wrong', 'offline', 'offline'].map((pwd) => ['POST', 'j_username=page-reader&j_password=page-' + pwd]));
  await send('webRemove', { site });
  assert.equal(await account(), undefined);
  await sw.evaluate(() => { globalThis.fetch = jxc.fetch; delete globalThis.jxc; });
  await ctx.unroute(root + '**');
  console.log('✓ JournalX 经典版作者页连接、手动登录确认、页面生成 POST、过期续登和移除账号');
}

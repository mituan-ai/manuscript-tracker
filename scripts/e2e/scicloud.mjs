import assert from 'node:assert/strict';

export async function sciCloud({ sw, base, p, open, send, waitUntil, idle }) {
  const origin = 'https://www.scicloudcenter.com';
  await sw.evaluate((site) => {
    const fetch = globalThis.fetch, contains = chrome.permissions.contains.bind(chrome.permissions);
    globalThis.sciTest = { fetch, contains, logins: [], directories: 0 };
    chrome.permissions.contains = (q) => q.origins?.includes(site + '/*') ? Promise.resolve(true) : contains(q);
    globalThis.fetch = async (url, opts) => {
      if (!url.startsWith(site + '/')) return fetch(url, opts);
      const code = new URL(url).pathname.split('/')[1];
      const html = (text) => Object.defineProperty(new Response(text), 'url', { value: url });
      if (url === site + '/Portal/main/journals') {
        sciTest.directories++;
        return html(`<table><tr><td>合成学报</td><td><a href="${site}/Demo">入口</a></td></tr></table>`);
      }
      if (url.endsWith('/login/index')) return html(`<form id="loginForm" method="post" action="/${code}/webAuth">
        <input name="name"><input name="password" type="password"></form>`);
      if (url.endsWith('/webAuth')) {
        if (opts.body.get('name') === 'demo@example.invalid' && opts.body.get('password') === 'offline-sci-password')
          sciTest.logins.push(code);
        return Response.redirect(site + '/' + code + '/author/newSubmission');
      }
      if (!sciTest.logins.includes(code)) return Response.redirect(site.replace('https:', 'http:') + '/' + code + '/login/index');
      if (url.endsWith('/authorLeftNavi')) return html(`<ul class="left-menu">
        <li name="newSubmission"><a href="/${code}/author/newSubmission">投稿</a></li>
        <li name="submitted"><a href="/${code}/author/submitted"><span class="label-badge">1</span>已提交的稿件</a></li></ul>`);
      return html(`<table id="dataTable"><tr><th>稿号</th><th>稿件状态</th><th>标题</th></tr>
        <tr><td>${code}-2026-0001</td><td>编辑：未分配<br>● 编务分配稿件</td><td>样本 ${code}</td></tr></table>`);
    };
  }, origin);
  for (const code of ['Demo', 'Test']) {
    await p.goto(base + 'popup.html');
    await p.evaluate(async (url) => {
      chrome.tabs.query = async () => [{ id: 1, url }];
      chrome.permissions.request = async ({ origins }) => { globalThis.grant = origins; return true; };
      await import('./popup.js?mock-scicloud');
    }, origin + '/' + code + '/author/newSubmission');
    await p.click('#hereSession');
    await p.waitForSelector('#here .slim');
    assert.deepEqual(await p.evaluate(() => grant), [origin + '/*']);
    await idle();
    if (code === 'Demo') {
      assert.equal((await send('state')).platforms.scicloud.status, 'need-human');
      await open('accounts/scicloud');
      const slot = p.locator('[data-session=scicloud]');
      await slot.locator('[data-edit]').click();
      await slot.locator('[name=username]').fill('demo@example.invalid');
      await slot.locator('[name=password]').fill('offline-sci-password');
      await slot.locator('[type=submit]').click();
    }
    await waitUntil(async () => (await send('state')).items['scicloud:' + code + ':' + code + '-2026-0001'], () => '未读到 SciCloud 期刊 ' + code);
    await idle();
  }
  assert.deepEqual((await send('state')).sessions.scicloud.journals, ['合成学报', 'Test']);
  assert.equal((await send('state')).items['scicloud:Demo:Demo-2026-0001'].venue, '合成学报');
  assert.equal(await sw.evaluate(() => sciTest.directories), 2);
  assert.deepEqual(await sw.evaluate(() => sciTest.logins), ['Demo', 'Test']);
  assert.doesNotMatch(await sw.evaluate(async () => JSON.stringify(await chrome.storage.local.get(null))), /offline-sci-password/);
  assert.ok((await send('session', { id: 'scicloud', connect: false })).ok);
  const state = await send('state');
  assert.ok(!state.creds.creds.scicloud && !state.sessions.scicloud && !Object.values(state.items).some((it) => it.platform === 'scicloud'));
  await sw.evaluate(() => { globalThis.fetch = sciTest.fetch; chrome.permissions.contains = sciTest.contains; delete globalThis.sciTest; });
  await open('settings');
  console.log('✓ SciCloud 从弹窗逐刊连接、共用加密账号分别续登、断开清理两刊');
}

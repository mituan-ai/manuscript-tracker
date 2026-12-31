import assert from 'node:assert/strict';
import { classicSample, checkClassic } from './samples.mjs';

// 一次性浏览器的网络已禁用。标签页、框架、消息来源、账号库和页面注入走正式路径。
export async function classicEm({ ctx, sw, p, open, send, waitUntil, idle }) {
  const { origin, login, board, menu, form, list, page } = classicSample();
  const row = '[data-site="editorialmanager.com/local"].web';
  await sw.evaluate(({ origin, form, menu, list }) => {
    const old = globalThis.fetch;
    globalThis.classic = { tabs: [], old, active: false };
    globalThis.fetch = async (url, opts) => {
      if (!url.startsWith(origin)) return old(url, opts);
      const text = url.endsWith('login.asp') ? form.replace('False', url.includes('/shared/') ? 'True' : 'False') :
        !classic.active ? form : url.endsWith('/AuthorMainMenu.aspx') ? menu :
        url.endsWith('/list') ? list :
        '<iframe id="content"></iframe>';
      return Object.defineProperty(new Response(text), 'url', { value: url });
    };
    classic.create = chrome.tabs.create.bind(chrome.tabs);
    chrome.tabs.create = (opts) => {
      classic.tabs.push(opts.active);
      return classic.create(opts);
    };
  }, { origin, form, menu, list });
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
    const loginForm = url.pathname.startsWith('/shared/') ? form.replace('False', 'True')
      .replace('<form ', '<form method="post" ').replace('<input id="username">', '<details id="traditionalLoginCollapsible"><summary>Login</summary><input id="username">')
      .replace('</form>', '</details></form>') : form;
    return respond(loginForm + (mode === 'captcha' ? '<input name="captcha">' : '') +
      '<script>document.querySelector("[name=authorLogin]").onclick = () => {' +
      'if (document.querySelector("details:not([open])") || username.value !== "sample@example.invalid" || passwordTextbox.value !== "private-pass") return;' +
      (mode === 'manual' ? '' : 'window.top.postMessage("author","*");') +
      (mode === 'wrong' ? 'document.body.insertAdjacentHTML("beforeend","<div class=error>Incorrect password sample@example.invalid</div>");'
        : mode === 'success' || mode === 'renew' ? 'top.location.href = "' + new URL('AuthorMainMenu.aspx', url).href + '";' : '') + '}</script>');
  };
  await ctx.addInitScript(() => addEventListener('message', (e) => { if (e.data === 'author') console.log('classic-author'); }));
  ctx.on('console', (m) => { if (m.text() === 'classic-author') attempts.push(mode); });
  await ctx.route(origin + '**', routePage);
  const site = 'editorialmanager.com/cell-reports';
  const status = 'Transfer Pending';
  await send('webAdd', { url: origin + 'cell-reports/list', family: 'elsevier', rows: [{ id: 'C-1', status }] });
  const stage = () => p.evaluate(async () => {
    const { resolveItems } = await import('../lib/normalize.js');
    const { items } = await chrome.runtime.sendMessage({ type: 'ui:state' });
    return resolveItems(items).find((it) => it.manuscriptId === 'C-1').stage;
  });
  assert.equal(await stage(), 'rejected');
  assert.equal((await send('manualEnd', { key: 'web:' + site + ':C-1', status, stage: 'expired' })).ok, false);
  await send('setFamily', { site, family: 'springer-nature' });
  assert.equal(await stage(), 'unknown');
  await send('webRemove', { site });
  await send('webAdd', page);
  const tab = await ctx.newPage();
  const manual = async (url) => {
    await tab.goto(url);
    const frame = tab.frameLocator('iframe');
    await frame.locator('#username').fill('sample@example.invalid');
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
  const key = checkClassic((await send('state')).items);
  assert.equal((await send('state')).items[key].owners[0].shortName, 'sample');
  await refresh('captcha');
  await refresh('wrong');
  await refresh('wrong');
  assert.deepEqual(attempts, ['success', 'wrong']);
  assert.deepEqual(await sw.evaluate(() => classic.tabs), Array(3).fill(false));
  assert.doesNotMatch(JSON.stringify(await sw.evaluate(() => chrome.storage.local.get(null))), /private-pass|sample@example.invalid/);
  assert.ok(!ctx.pages().some((page) => page.url().startsWith(origin)));
  await open('accounts/other-publishers');
  await p.click(row + ' [data-edit]');
  const edit = p.locator('form[data-id="em:local"]');
  assert.equal(await edit.locator('[name=username]').inputValue(), 'sample@example.invalid');
  assert.ok(!await edit.locator('[name=username]').isEditable());
  await edit.locator('[name=password]').fill('private-pass');
  mode = 'success';
  await edit.locator('[type=submit]').click();
  await waitUntil(async () => (await account())?.source === 'manual', () => '账号页未更新按刊密码');
  await idle(13000);
  assert.deepEqual(attempts, ['success', 'wrong', 'success']);
  await open('accounts/other-publishers');
  await p.click(row + ' [data-delete]');
  assert.ok(await p.isChecked('#removePapers'));
  assert.match(await p.innerText('#removeAccount'), /1/);
  await p.click('#removeAccount [value=remove]');
  await waitUntil(async () => !await account(), () => '移除后仍有凭据');
  await idle();
  assert.ok(!(await send('state')).items[key]);
  const again = await ctx.newPage();
  mode = 'manual';
  await again.goto(login);
  const frame = again.frameLocator('iframe');
  await frame.locator('#username').fill('sample@example.invalid');
  await frame.locator('#passwordTextbox').fill('private-pass');
  await frame.locator('[name=authorLogin]').click();
  await waitUntil(pending, () => '未识别已移除账号的登录动作');
  assert.doesNotMatch(JSON.stringify(await sw.evaluate(() => chrome.storage.session.get(null))), /private-pass/);
  await again.goto(board);
  await waitUntil(async () => !await pending(), () => '未确认已移除账号的登录');
  await send('refresh', { id: 'web' });
  await idle();
  assert.equal(await account(), undefined);
  assert.ok(!(await send('state')).items[key]);
  await again.close();
  const password = 'demo-offline';
  const backup = await send('exportBackup', { password });
  await sw.evaluate(() => chrome.storage.local.remove('removedAccounts'));
  assert.ok((await send('importBackup', { text: backup.text, password })).ok);
  await idle(13000);
  assert.ok(!(await send('state')).items[key]);
  assert.equal(Object.keys(await sw.evaluate(async () => (await chrome.storage.local.get('removedAccounts')).removedAccounts)).length, 1);
  await send('saveCred', { id: 'em:local', username: 'SAMPLE@example.invalid', password: 'private-pass' });
  await idle();
  assert.equal((await send('state')).items[key].status, 'Submitted');
  await open('accounts/other-publishers');
  await p.click(row + ' [data-delete]');
  await p.uncheck('#removePapers');
  await p.click('#removeAccount [value=remove]');
  await waitUntil(async () => !await account(), () => '未删除账号');
  await idle();
  assert.equal((await send('state')).items[key].status, 'Submitted');
  console.log('✓ 经典 EM 移除后不记密码、不写稿，备份恢复拦截，重新添加解除，可选保留稿件');
  await send('webRemove', { site: 'editorialmanager.com/local' });
  assert.equal(await account(), undefined);

  // 统一登录时未保存密码也先借登录，确实看到表单就关闭标签页。
  const shared = origin + 'shared/AuthorMainMenu.aspx';
  const id = 'https://id.editorialmanager.com/**';
  let useForm = false;
  await ctx.route(id, (route) => route.fulfill({ contentType: 'text/html', body: useForm
    ? '<form method="post"><input id="username"><input type="password"><button type="submit">Sign in</button></form>' +
      '<script>document.forms[0].onsubmit = function(e) {e.preventDefault(); if(this.elements[0].value === "identity@example.invalid" && this.elements[1].value === "updated-pass") location.href="' + shared + '"}</script>'
    : '<script>location.replace("' + shared + '")</script>' }));
  await send('webAdd', { url: origin + 'shared/default2.aspx', rows: [] });
  await refresh('borrow');
  assert.equal((await send('state')).web[0].status, 'ok');
  useForm = true;
  await refresh('form');
  assert.equal((await send('state')).web[0].status, 'expired');
  assert.ok(!ctx.pages().some((page) => page.url().startsWith('https://id.editorialmanager.com/')));
  // 模拟升级前只保存过统一账号，未连接新版投稿。在原卡更新密码后，只有 Identity 表单接受它。
  await p.evaluate(async () => (await import('../lib/vault.js')).setCredential('emsubmit', 'identity@example.invalid', 'old-pass'));
  await open('settings');
  await open('accounts/other-publishers');
  const legacy = p.locator('[data-em-identity="editorialmanager.com/shared"]');
  await legacy.locator('[data-edit]').click();
  assert.equal(await legacy.locator('[name=username]').inputValue(), 'identity@example.invalid');
  await legacy.locator('[name=password]').fill('updated-pass');
  await legacy.locator('[type=submit]').click();
  await waitUntil(async () => (await send('state')).web[0].status === 'ok', () => '旧统一账号没有通过 Identity 续登', 13000);
  await idle();
  const renewedIdentity = await send('state');
  assert.equal(renewedIdentity.sessions.emsubmit, null);
  assert.equal(renewedIdentity.items['web:editorialmanager.com/shared:E-5'].owners[0].shortName, 'identity');
  await legacy.locator('[data-delete="emsubmit"]').click();
  await p.click('#removeAccount [value=remove]');
  await waitUntil(async () => !(await send('state')).creds.creds.emsubmit, () => '未移除旧统一账号');
  await idle();
  await sw.evaluate(() => { classic.active = false; });
  console.log('✓ 经典 EM 在原卡更新旧统一账号后通过 Identity 续登，确认稿件归属并移除账号');
  mode = 'success';
  await send('saveCred', { id: 'em:shared', emSite: 'editorialmanager.com/shared', username: 'sample@example.invalid', password: 'private-pass' });
  await idle(13000);
  const state = await send('state');
  assert.equal(state.web[0].status, 'ok');
  assert.equal(state.items['web:editorialmanager.com/shared:E-5'].owners[0].shortName, 'sample');
  assert.equal(state.sessions.emsubmit, null);
  assert.deepEqual(Object.keys(state.creds.creds), ['em:shared']);
  // 新填账号排第一，但页面只接受上次登录的账号。过期后必须把后者送进真实的登录标签页。
  await send('saveCred', { id: 'em:shared', emSite: 'editorialmanager.com/shared', username: 'other@example.invalid', password: 'other-offline' });
  await idle(13000);
  const added = (await send('state')).creds.creds['em:shared'];
  assert.equal(added.others[0].accountId, state.creds.creds['em:shared'].accountId);
  await refresh('renew');
  const renewed = await send('state');
  assert.deepEqual(attempts.filter(mode => mode === 'renew'), ['renew']);
  assert.equal(renewed.web[0].status, 'ok');
  assert.deepEqual(renewed.items['web:editorialmanager.com/shared:E-5'].owners.map((o) => o.shortName), ['sample']);
  await send('deleteCred', { id: 'em:shared', accountId: added.accountId, savedAt: added.savedAt });
  await idle();
  console.log('✓ 经典 EM 折叠表单按刊保存两个账号，只读当前登录，过期后标签页仍用上次登录的账号');
  await send('webRemove', { site: 'editorialmanager.com/shared' });
  assert.equal((await send('state')).creds.creds['em:shared'], undefined);
  await ctx.unroute(id);
  await ctx.unroute(origin + '**', routePage);
  await sw.evaluate(async () => {
    globalThis.fetch = classic.old;
    chrome.tabs.create = classic.create;
    await chrome.alarms.clear('soon:web');
  });
  await open('settings');
  console.log('✓ 经典 EM 外壳页续登后从作者菜单读稿、框架内记账号、开关、作者登录、验证码、错密停用、更新和移除、借会话及按刊账号');
}

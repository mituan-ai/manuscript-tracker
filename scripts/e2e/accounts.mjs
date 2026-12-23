import assert from 'node:assert/strict';

// ReX 返回稳定编号。ScholarOne 刷新同一会话的作者页要保留已确认的登录名。
export async function manualOwners({ ctx, sw, p, send, waitUntil, idle }) {
  const s1 = 'https://mc.manuscriptcentral.com/demo';
  const ieee = 'https://services10.ieee.org/login';
  const rex = 'https://ieee.submission.researchexchange.com/submission/dashboard';
  const dash = `<form><input name="XIK_CUR_USER_ID" value="user-demo">
    <a href="javascript:go('AUTHOR_VIEW_MANUSCRIPTS','XIK_CUR_ROLE_ID','role')">Author</a>
    <table id="authorDashboardQueue"><tr><td data-label="id">S-5</td><td data-label="status">Submitted</td></tr></table></form>`;
  await sw.evaluate(({ s1, dash }) => {
    globalThis.ownerTest = { fetch: globalThis.fetch, user: 'test-id' };
    globalThis.fetch = async (url, opts) => {
      if (url === s1) return Object.defineProperty(new Response(dash), 'url', { value: url });
      if (url.endsWith('/api/rex/v2/user')) return Response.json({ userId: ownerTest.user });
      if (url.includes('/submissions/_search')) return Response.json({ total: 1,
        hits: [{ actualStage: { data: { editorialReferenceCode: 'R-9', state: 'Submitted' } } }] });
      return ownerTest.fetch(url, opts);
    };
  }, { s1, dash });
  const tab = await ctx.newPage();
  const pending = () => sw.evaluate(async () => Object.keys(await chrome.storage.session.get(null)).some((k) => k.startsWith('capture:')));
  for (const [id, platform, login, board, key] of [
    ['ieee', 'rex', ieee, rex, 'rex:R-9'],
    ['scholarone:demo', 'scholarone', s1 + '?login', s1, 'scholarone:demo:S-5'],
  ]) {
    const form = '<form onsubmit="return false"><input name="USERID" id="username"><input type="password" name="PASSWORD" id="password">' +
      '<button type="submit" id="logInButton">Login</button></form>';
    await tab.route(login, (r) => r.fulfill({ contentType: 'text/html', body: form }));
    await tab.route(board, (r) => r.fulfill({ contentType: 'text/html', body: platform === 'rex' ? '<main>Dashboard</main>' : dash }));
    const enter = async (name = 'sample') => {
      await tab.goto(login);
      await tab.fill('#username', name + '@example.invalid');
      await tab.fill('#password', 'offline-only');
      await tab.click('button');
      await waitUntil(pending, () => '未暂存 ' + id);
      await tab.goto(board);
      await waitUntil(async () => !await pending(), () => '未确认 ' + id);
    };
    await enter();
    await waitUntil(async () => (await send('state')).creds.creds[id], () => '未记住 ' + id);
    if (platform === 'scholarone') {
      const tokenTime = () => sw.evaluate(async () => (await chrome.storage.local.get('state:scholarone'))['state:scholarone']?.tokens?.demo?.at);
      await waitUntil(tokenTime, () => '未读取令牌');
      const before = await tokenTime();
      await tab.reload();
      await waitUntil(async () => await tokenTime() > before, () => '未刷新令牌');
    }
    await send('refresh', { id: platform });
    await idle();
    const state = await send('state');
    assert.equal(state.items[key]?.owners?.[0].shortName, 'sample', id);
    assert.equal(state.creds.creds[id].exclusive, 1);
    if (platform === 'scholarone') {
      const owner = await p.evaluate(async (id) => (await import('../lib/accounts.js')).loginOwner(id, 'sample@example.invalid'), id);
      assert.deepEqual(state.items[key].owners, [owner]);
      const links = await sw.evaluate(async () => (await chrome.storage.local.get('accountLinks')).accountLinks || {});
      assert.ok(!Object.values(links).some((o) => o.loginId === owner.accountId));
    }
    if (platform === 'rex') await sw.evaluate(() => { ownerTest.user = 'second-id'; });
    const stop = () => sw.evaluate(async (key) => {
      const state = (await chrome.storage.local.get(key))[key];
      await chrome.storage.local.set({ [key]: { ...state, rotationStopped: true } });
    }, 'state:' + platform);
    const stopped = () => sw.evaluate(async (key) => (await chrome.storage.local.get(key))[key]?.rotationStopped, 'state:' + platform);
    await stop();
    await enter('second');
    await waitUntil(async () => (await send('state')).creds.creds[id]?.username.startsWith('sec'), () => '未记住第二个账号');
    const both = (await send('state')).creds.creds[id];
    assert.ok(!await stopped(), '手动登录未解除停止轮换');
    assert.equal(both.others?.[0]?.username, state.creds.creds[id].username);
    assert.ok(both.accountId && both.accountId !== both.others[0].accountId);
    if (platform === 'rex') {
      await p.goto(new URL('options.html#accounts/ieee', p.url()).href);
      await p.waitForSelector('[data-delete="ieee"][data-account-id]');
      assert.equal(await p.locator('[data-delete="ieee"]').count(), 2);
      await p.click('[data-delete="ieee"][data-account-id="' + both.accountId + '"]');
      await p.click('#removeAccount [value=remove]');
      await waitUntil(async () => !(await send('state')).creds.creds[id]?.others, () => '未单独移除');
      await p.goto(new URL('options.html#settings', p.url()).href);
      await sw.evaluate(() => { ownerTest.user = 'test-id'; });
    } else {
      await send('deleteCred', { id, savedAt: both.savedAt, accountId: both.accountId });
    }
    await idle();
    assert.equal((await send('state')).creds.creds[id].username, state.creds.creds[id].username);
    await stop();
    await send('saveCred', { id, username: 'sample@example.invalid', password: 'offline-only' });
    await idle();
    assert.ok(!await stopped(), '重新添加未解除停止轮换');
    await send('deleteCred', { id });
    await idle();
    await enter();
    await send('refresh', { id: platform });
    await idle();
    const after = await send('state');
    assert.ok(!after.items[key] && !after.creds.creds[id]);
  }
  await tab.close();
  console.log('✓ IEEE 和 ScholarOne 手动登录第二个账号后保留首个账号，逐个移除');
  // 用真实凭据库移除并重新添加。匿名读取同批出现旧稿和新稿，核对入库与通知候选。
  const results = await p.evaluate(async () => {
    const { setCredential, removeAccount } = await import('../lib/vault.js');
    const { loginOwner } = await import('../lib/accounts.js');
    const { applyResults } = await import('../lib/store.js');
    const out = [];
    for (const [id, platform, site] of [['emsubmit', 'web', 'editorialmanager.com/demo'], ['scholarone:demo', 'scholarone', 'demo']]) {
      const username = 'borrowed@example.invalid';
      const owner = await loginOwner(id, username);
      const row = (manuscriptId) => ({ platform, site, manuscriptId, key: [platform, site, manuscriptId].join(':'),
        status: 'Submitted', submittedAt: Date.now() });
      const old = row('OLD-1'), fresh = row('NEW-2');
      await setCredential(id, username, 'offline');
      await applyResults([{ ...old, owner }], { firstRun: true });
      await removeAccount(id, null, true);
      const changes = await applyResults([old, fresh], { firstRun: false });
      const { items, removedItems } = await chrome.runtime.sendMessage({ type: 'ui:state' });
      await setCredential(id, username, 'offline');
      const restored = await applyResults([old], { firstRun: false });
      out.push([id, !!items[fresh.key], !!items[old.key], removedItems.length,
        changes.map((c) => c.item.manuscriptId), restored.map((c) => c.item.manuscriptId)]);
      await removeAccount(id, null, false);
      await chrome.storage.local.remove('items'); // 两组虚构稿号相同，避免被当成跨来源补录
    }
    return out;
  });
  assert.deepEqual(results, ['emsubmit', 'scholarone:demo'].map((id) => [id, true, false, 0, ['NEW-2'], ['OLD-1']]));
  console.log('✓ 经典 EM 统一登录与 ScholarOne 借会话各写入新稿 1 篇，旧稿 0 篇、0 通知，重新添加后各恢复 1 篇');
  await sw.evaluate(async () => {
    globalThis.fetch = ownerTest.fetch;
    delete globalThis.ownerTest;
    await chrome.alarms.clearAll();
    const { settings } = await chrome.storage.local.get('settings');
    if (settings) await chrome.storage.local.set({ settings: { ...settings, scholaroneSites: settings.scholaroneSites?.filter((s) => s !== 'demo') } });
    await chrome.storage.local.remove(['state:rex', 'state:scholarone', 'platforms', 'accountLinks', 'removedAccounts', 'items']);
  });
  console.log('✓ IEEE 按用户编号、ScholarOne 按登录名识别归属，同会话刷新保留归属，移除后再次登录不记密码、不写稿');
}

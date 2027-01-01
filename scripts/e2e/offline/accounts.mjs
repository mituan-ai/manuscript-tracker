import assert from 'node:assert/strict';
import { dashboard, ref } from '../../../test/helpers/ieee-pages.mjs';

export async function scholarDiscovery({ ctx, sw, p, send, idle, waitUntil }) {
  const url = 'https://mc.manuscriptcentral.com/ttrb';
  const dash = `<form><input name="XIK_CUR_USER_ID" value="demo">
    <a href="javascript:go('AUTHOR_VIEW_MANUSCRIPTS','XIK_CUR_ROLE_ID','role')">Author</a>
    <table id="authorDashboardQueue"><tr><td data-label="id">NEW-1</td></tr></table></form>`;
  const old = await sw.evaluate(async ({ url, dash }) => {
    const data = await chrome.storage.local.get(null);
    globalThis.s1Test = { fetch, contains: chrome.permissions.contains };
    globalThis.fetch = async (target) => {
      if (target !== url) throw new Error('unexpected request');
      return Object.defineProperty(new Response(dash), 'url', { value: url });
    };
    await chrome.storage.local.clear();
    return data;
  }, { url, dash });
  await send('refresh', { id: 'scholarone' });
  await idle();
  assert.equal((await send('state')).platforms.scholarone.status, 'disabled');
  const tab = await ctx.newPage();
  await tab.route(url, (route) => route.fulfill({ contentType: 'text/html', body: dash }));
  await tab.goto(url);
  const alarm = () => sw.evaluate(async () => (await chrome.alarms.get('soon:scholarone'))?.scheduledTime);
  await waitUntil(alarm, () => '首次打开作者中心未安排查询');
  const first = await alarm();
  assert.ok(first <= Date.now() + 61000);
  // 等第二次上报处理完再看闹钟，避免只等到令牌已写入。
  const repeat = await sw.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url });
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => chrome.runtime.sendMessage({ type: 'tracker:s1tokens', roleId: 'role', pairs: [['XIK_CUR_USER_ID', 'demo']] }),
    });
    return result;
  }, url);
  assert.ok(repeat.ok);
  assert.equal(await alarm(), first, '刷新作者中心推迟了新站点的首次查询');
  await sw.evaluate(() => chrome.alarms.clear('soon:scholarone'));
  assert.ok((await send('saveCred', { id: 'scholarone:ttrb', username: 'demo', password: 'offline' })).ok);
  await idle();
  const state = await send('state');
  assert.deepEqual(state.settings.scholaroneSites, ['ttrb']);
  assert.deepEqual(state.discovered.scholaroneSites, ['ttrb']);
  assert.equal(state.platforms.scholarone.status, 'ok', state.platforms.scholarone.message);
  assert.ok(state.items['scholarone:ttrb:NEW-1']);
  await sw.evaluate(() => {
    chrome.permissions.contains = (p) => p.origins?.includes('https://mc.manuscriptcentral.com/*') ? Promise.resolve(false) : s1Test.contains(p);
  });
  assert.deepEqual((await send('state')).discovered.s1Ungranted, ['ttrb']);
  // 同服另一刊有令牌，作者中心开着时不发送。关页后无需等定时闹钟，也不重查已读刊。
  await sw.evaluate(async dash => {
    chrome.permissions.contains = s1Test.contains;
    const key = 'state:scholarone';
    const st = (await chrome.storage.local.get(key))[key];
    st.tokens.other = { roleId: 'role', pairs: [['PAGE_TOKEN', 'other']] };
    await chrome.storage.local.set({ [key]: st });
    s1Test.reads = [];
    globalThis.fetch = async target => {
      s1Test.reads.push(target);
      return Object.defineProperty(new Response(dash.replace('NEW-1', 'NEW-2')), 'url', { value: target });
    };
  }, dash);
  await send('refresh', { id: 'scholarone' });
  await idle();
  assert.deepEqual(await sw.evaluate(() => s1Test.reads), [url]);
  assert.deepEqual((await send('state')).platforms.scholarone.deferred, [{ site: 'other', scope: 'check' }]);
  await tab.close();
  await waitUntil(async () => (await send('state')).items['scholarone:other:NEW-2'], () => '关页后未补查同服另一刊');
  await idle();
  assert.deepEqual(await sw.evaluate(() => s1Test.reads), [url, 'https://mc.manuscriptcentral.com/other']);
  assert.deepEqual((await send('state')).platforms.scholarone.deferred, []);
  console.log('✓ ScholarOne 最后一张用户页关闭后只补查同服延后期刊');
  await sw.evaluate(({ url, dash }) => {
    globalThis.fetch = async (target, opts) => {
      if (target.toLowerCase() !== url) throw new Error('unexpected request');
      s1Test.calls++;
      const body = new URLSearchParams(opts?.body);
      const login = `<form action="/TTRB"><input name="USERID"><input type="password" name="PASSWORD"><script>var loginAction = 'xik_test';</script></form>`;
      const ok = body.get('USERID') === 'demo' && body.get('PASSWORD') === 'offline';
      return Object.defineProperty(new Response(ok ? dash : login), 'url', { value: url });
    };
  }, { url, dash });
  for (const [site, manual] of [['TTRB', 'ttrb'], ['ttrb', 'TTRB']]) {
    await sw.evaluate(() => { s1Test.calls = 0; });
    const owner = await p.evaluate(async ({ site, manual }) => {
      const { updateVault } = await import('../lib/vault.js');
      const { loginOwner } = await import('../lib/accounts.js');
      const id = 'scholarone:' + site;
      await chrome.storage.local.clear();
      await updateVault((v, patch) => {
        v.creds = { [id]: { username: 'demo', password: 'offline', savedAt: 10 } };
        patch.settings = { scholaroneSites: [manual] };
        patch['state:rex'] = { sites: ['ttrb'], siteNames: { ttrb: 'IEEE Example' } };
      });
      return loginOwner(id, 'demo');
    }, { site, manual });
    await send('refresh', { id: 'scholarone' });
    await idle();
    const current = await send('state');
    assert.equal(current.platforms.scholarone.status, 'ok', current.platforms.scholarone.message);
    assert.deepEqual(current.settings.scholaroneSites, ['ttrb']);
    assert.deepEqual(current.discovered.scholaroneSites, ['ttrb']);
    assert.equal(current.creds.creds['scholarone:' + site].accountId, owner.accountId);
    assert.deepEqual(current.items['scholarone:ttrb:NEW-1'].owners, [owner]);
    assert.equal(current.items['scholarone:ttrb:NEW-1'].venue, 'IEEE Example');
    assert.equal(await sw.evaluate(() => s1Test.calls), 2, '仅打开登录页和提交一次表单');
    const ids = await p.evaluate(async () => {
      const { getCredential, setCredential, readVault } = await import('../lib/vault.js');
      await setCredential('scholarone:Ttrb', 'demo', 'updated');
      const cred = await getCredential('scholarone:ttrb');
      return [Object.keys((await readVault()).creds), cred.id, cred.password === 'updated'];
    });
    assert.deepEqual(ids, [['scholarone:' + site], 'scholarone:' + site, true]);
  }
  console.log('✓ ScholarOne 大小写不同的旧凭据和设置只登录一次，保留原账号归属');
  // 通过重置链接进入作者中心，从未填写密码。换了 User ID 和会话后仍是同一个人。
  await sw.evaluate(async () => {
    await chrome.storage.local.clear();
    s1Test.calls = 0;
    globalThis.fetch = async () => { s1Test.calls++; throw Error('Forbidden network'); };
  });
  const site = 'delta-soc', author = await ctx.newPage();
  let epoch = 0;
  await author.route('https://mc.manuscriptcentral.com/delta-soc*', route => {
    const html = dashboard(site, '3', { recovered: true }).replace('visitor: {',
      `visitor: {person_id:427001,userId:"long-author-name@example.org_${epoch}",`).replace('value="session"', `value="current-${epoch}"`);
    return route.fulfill({ contentType: 'text/html', body: html });
  });
  for (const query of ['?URL_MASK=offline', '']) {
    epoch++;
    await author.goto('https://mc.manuscriptcentral.com/delta-soc' + query);
    await waitUntil(() => sw.evaluate(async epoch => {
      const state = await chrome.storage.local.get(['state:scholarone', 'items']);
      return !!Object.keys(state.items || {}).length &&
        state['state:scholarone']?.tokens?.['delta-soc']?.pairs.some(([, v]) => v === 'current-' + epoch);
    }, epoch), () => '无密码作者页没有就地收稿');
  }
  await waitUntil(async () => (await send('state')).s1Sessions?.[site]?.[0]?.username === 'long-author-name@example.org_2',
    () => '改名后未显示新的 User ID');
  const view = await send('state');
  const item = view.items['scholarone:' + site + ':' + ref(site)];
  assert.equal(item.status, 'Awaiting Admin Processing');
  assert.equal(view.s1Sessions[site].length, 1);
  assert.equal(view.s1Sessions[site][0].accountId, item.owners[0].accountId);
  assert.equal(view.s1Sessions[site][0].username, 'long-author-name@example.org_2');
  assert.equal(item.accountLabel, undefined, '单账号稿件不加标注');
  assert.deepEqual(view.creds.creds, {});
  assert.equal(await sw.evaluate(() => s1Test.calls), 0);
  const viewport = p.viewportSize();
  const previous = p.url();
  await p.setViewportSize({ width: 390, height: 700 });
  await p.goto(previous.split('#')[0] + '#accounts/ieee');
  const name = p.locator('.author-session .account-name b').first();
  await name.waitFor();
  assert.equal(await name.textContent(), 'long-author-name@example.org_2');
  assert.ok(await name.evaluate(el => el.clientHeight < 80 && document.documentElement.scrollWidth <= innerWidth));
  if (viewport) await p.setViewportSize(viewport);
  await p.goto(previous);
  // 结束前暂停本刊，避免关页补查与下一组夹具的初始化交叉。
  await sw.evaluate(() => chrome.storage.local.set({ settings: { pausedChecks: ['scholarone:delta-soc'] } }));
  await author.close();
  await idle();
  console.log('✓ ScholarOne 重置链接进入作者中心后改名，未填密码即跟踪同一账号和稿件，未发网络请求');
  await sw.evaluate(async (old) => {
    globalThis.fetch = s1Test.fetch;
    chrome.permissions.contains = s1Test.contains;
    delete globalThis.s1Test;
    await chrome.storage.local.clear();
    await chrome.storage.local.set(old);
  }, old);
  console.log('✓ ScholarOne 新刊刷新不推迟首次查询，保存账号即查，mc 受限时提示授权');
}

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

// 在一次性扩展里从旧版单条凭据开始，投稿接口只返回虚构稿件。
export async function accountUI({ p, sw, send, open, idle, waitUntil }) {
  const before = await sw.evaluate(async () => {
    const old = await chrome.storage.local.get(null);
    globalThis.uiTest = { fetch, create: chrome.notifications.create, titles: [], name: 'alpha' };
    chrome.notifications.create = async (_, opts) => uiTest.titles.push(opts.title);
    globalThis.fetch = async (url) => {
      const name = uiTest.name;
      if (url.endsWith('/api/rex/v2/user')) return Response.json({ userId: name, username: name + '@example.invalid' });
      return Response.json({ total: 1, hits: [{ journal: { name: 'Demo Journal' }, actualStage: { data: {
        editorialReferenceCode: name + '-01', state: 'Submitted', dateSubmitted: Date.now(),
      } } }] });
    };
    await chrome.storage.local.set({ platforms: { rex: { lastOkAt: 1 } } });
    return old;
  });
  await p.evaluate(async () => {
    const { setCredential } = await import('../lib/vault.js');
    await setCredential('ieee', 'alpha@example.invalid', 'offline');
  });
  await send('refresh', { id: 'rex' });
  await idle();
  await open('accounts/ieee');
  const ieee = p.locator('[data-cred=ieee]');
  await ieee.locator('[data-delete]').waitFor();
  assert.equal(await ieee.locator('[data-who] b').innerText(), 'alpha@example.invalid');
  const actions = ieee.locator('[data-acts]');
  assert.equal(await actions.locator('button').count(), 3);
  const pause = actions.locator('button[data-pause="rex"]');
  assert.ok(await pause.isVisible());
  assert.match(await pause.innerText(), /^(暂停自动查询|Pause automatic checks)$/);
  assert.ok(await actions.locator('button[data-delete="ieee"]').isVisible());
  assert.ok(await ieee.locator('[data-edit]').isVisible() && await ieee.locator('form').isHidden());
  assert.match(await ieee.locator('[data-edit]').innerText(), /^(更新密码|Update password)$/);
  await ieee.locator('[data-edit]').click();
  assert.ok(await ieee.locator('[data-add-account]').isHidden());
  const user = ieee.locator('[name=username]');
  assert.equal(await user.inputValue(), 'alpha@example.invalid');
  assert.ok(!await user.isEditable());
  assert.ok(await ieee.locator('[name=password]').evaluate((el) => document.activeElement === el));
  await ieee.locator('[data-cancel]').click();
  await ieee.locator('[data-add-account]').click();
  assert.ok(await user.isEditable());
  assert.equal(await user.inputValue(), '');
  await ieee.locator('[data-cancel]').click();
  const single = await ieee.locator('[data-add-account]').count();
  await open('all');
  await p.waitForSelector('.ms');
  assert.equal(await p.locator('.account-label').count(), 0);
  await sw.evaluate(() => { uiTest.name = 'beta'; });
  await send('refresh', { id: 'rex' });
  await idle();
  const titles = await sw.evaluate(() => uiTest.titles);
  await open('accounts/ieee');
  await ieee.locator('[data-add-account]').press('Enter');
  await ieee.locator('[name=username]').fill('beta@example.invalid');
  await ieee.locator('[name=password]').fill('offline');
  await ieee.locator('[type=submit]').press('Enter');
  await waitUntil(async () => (await send('state')).creds.creds.ieee.others, () => '未添加第二个账号');
  await idle();
  await p.evaluate(async () => {
    const { updateVault } = await import('../lib/vault.js');
    const { loginOwner } = await import('../lib/accounts.js');
    const cred = (name) => ({ username: name + '@example.invalid', password: 'offline', savedAt: 2 });
    const site = 'editorialmanager.com/demo';
    const items = (await chrome.storage.local.get('items')).items;
    const owner = await loginOwner('scholarone:demo', 'gamma@example.invalid');
    const other = await loginOwner('scholarone', 'delta@example.invalid');
    for (const [id, owners] of [['D-1', [owner]], ['D-2', [owner, other]]]) {
      const key = 'scholarone:demo:' + id;
      items[key] = { key, platform: 'scholarone', venue: 'IEEE Demo', site: 'demo', manuscriptId: id, owners, status: 'Submitted' };
    }
    await updateVault((v, patch) => {
      v.creds.scholarone = cred('delta');
      v.creds['scholarone:demo'] = cred('gamma');
      v.creds['em:demo'] = { ...cred('epsilon'), others: [{ ...cred('zeta'), rejected: true }] };
      Object.assign(patch, { items, 'state:web': { pages: { [site]: {
        site, family: 'elsevier', journal: 'Demo', url: 'https://www.editorialmanager.com/demo/default.aspx', emIdentity: false,
      } } } });
    });
  });
  await open('settings');
  await p.reload();
  await open('accounts/ieee');
  await ieee.locator('[data-delete]').first().waitFor();
  const s1 = p.locator('[data-cred=scholarone]');
  const em = p.locator('[data-em-site]');
  const rows = (slot) => slot.locator('.account-row');
  await open('all');
  await p.waitForSelector('.ms[data-key="scholarone:demo:D-1"]');
  const checkPapers = () => p.locator('.journal').evaluateAll((journals) => ({
    cards: journals.map((j) => j.querySelectorAll('.ms').length),
    headers: document.querySelectorAll('.journal header .account-label').length,
    labels: [...document.querySelectorAll('.ms .meta > .account-label:last-child')].map((el) => el.textContent).sort(),
    shared: document.querySelector('[data-key="scholarone:demo:D-2"] .meta').textContent.replaceAll('\u00a0', ' ').trim(),
  }));
  const panel = await checkPapers();
  const expected = { cards: [2, 2], headers: 0,
    labels: ['alpha@example.invalid', 'beta@example.invalid', 'delta@example.invalid / gamma@example.invalid', 'gamma@example.invalid'],
    shared: 'Submitted · delta@example.invalid / gamma@example.invalid' };
  assert.deepEqual({
    single, rows: await Promise.all([ieee, s1, em].map((slot) => rows(slot).count())),
    advanced: await p.locator('.adv [data-site-form], .adv [data-overrides]').count(),
    titles: titles.map((t) => t.split(' · ')[1] || ''),
  }, { single: 1, rows: [2, 2, 2], advanced: 0,
    titles: ['', 'beta'] });
  await p.goto(new URL('popup.html', p.url()).href);
  await p.waitForSelector('a.ms');
  const popup = await checkPapers();
  assert.match(await p.innerText('#summary'), /2 (本期刊|journals)/);
  await open('accounts/ieee');
  await rows(ieee).first().waitFor();
  assert.equal(await rows(em).locator('.pill.bad').count(), 1);
  assert.equal(await rows(ieee).locator('.pill.ok').count(), 2);
  const journal = rows(s1).filter({ hasText: 'gamma@example.invalid' });
  assert.match(await journal.innerText(), /2 (篇|papers)/);
  assert.equal(await journal.locator('[data-delete]').getAttribute('data-delete'), 'scholarone:demo');
  const originalSize = p.viewportSize();
  const layouts = [];
  for (const width of [1440, 390]) {
    await p.setViewportSize({ width, height: 844 });
    layouts.push(await p.locator('.fam.open .account-row').evaluateAll((rows) => {
      const code = document.querySelector('.fam.open .journal-code');
      const left = (el) => el.getBoundingClientRect().left;
      const aligned = (selector) => new Set(rows.map((r) => left(r.querySelector(selector)))).size === 1;
      return {
        code: code.textContent.trim(),
        beside: code.previousElementSibling?.matches('b') && left(code) - code.previousElementSibling.getBoundingClientRect().right <= 8,
        aligned: aligned('.pill') && aligned('.pill + span') && aligned('[data-delete]'),
        fits: rows.length === 4 && rows.every((r) => r.clientWidth === r.scrollWidth &&
          (innerWidth <= 560 ? r.clientHeight >= 34 : r.clientHeight === rows[0].clientHeight) &&
          r.lastElementChild.matches('[data-delete]') && [...r.querySelectorAll('.account-name b, .journal-code, .pill + span, [data-delete]')]
            .every((el) => el.clientWidth > 0 && el.clientWidth === el.scrollWidth && el.clientHeight === el.scrollHeight)),
      };
    }));
  }
  const layout = { code: '· demo', beside: true, aligned: true, fits: true };
  assert.deepEqual({ panel, popup, layouts }, { panel: expected, popup: expected, layouts: [layout, layout] });
  await s1.locator('[data-add-account]').press('Enter');
  await s1.locator('[name=site]').fill('demo');
  await s1.locator('[name=username]').fill('draft');
  await s1.locator('[data-cancel]').press('Enter');
  assert.ok(await s1.locator('form').isHidden());
  assert.ok(await s1.locator('[data-add-account]').evaluate((el) => el === document.activeElement));
  await p.setViewportSize(originalSize);
  await journal.locator('[data-delete]').press('Enter');
  assert.ok(await p.isChecked('#removePapers'));
  assert.match(await p.innerText('#removeAccount'), /1/);
  await p.click('#removeAccount [value=remove]');
  await waitUntil(async () => !(await send('state')).creds.creds['scholarone:demo'], () => '未移除单刊账号');
  await idle();
  const state = await send('state');
  assert.ok(!state.items['scholarone:demo:D-1']);
  assert.deepEqual(state.items['scholarone:demo:D-2'].owners.map((o) => o.shortName), ['delta']);
  await open('settings');
  await sw.evaluate(async (old) => {
    globalThis.fetch = uiTest.fetch;
    chrome.notifications.create = uiTest.create;
    delete globalThis.uiTest;
    await chrome.alarms.clearAll();
    await chrome.storage.local.clear();
    await chrome.storage.local.set(old);
  }, before);
  console.log('✓ 单账号保留原控件，键盘添加与移除单刊账号，多账号稿件在面板和弹窗显示完整邮箱，通知保留短名');
}

// 同一默认账号在四个 IEEE 站点中只注册了一本，轮换读到空看板也算成功。
export async function scholarDots({ p, sw, send, open, idle, waitUntil }) {
  const before = await sw.evaluate(async () => {
    const old = await chrome.storage.local.get(null);
    globalThis.dotTest = { fetch };
    globalThis.fetch = async (url, opts) => {
      const user = opts.body?.get('USERID');
      const accepted = user === 'second' && url.endsWith('/demo-a');
      const text = !opts.body || (user && !accepted)
        ? `<form><input name="USERID"><input type="password"><script>var loginAction = 'submit';</script></form>`
        : `<form><input name="XIK_CUR_USER_ID" value="${accepted ? 'secondary' : 'primary'}"></form>
          <a href="javascript:go('AUTHOR_VIEW_MANUSCRIPTS','XIK_CUR_ROLE_ID','role')">Author</a>
          <table id="authorDashboardQueue"></table>`;
      return Object.defineProperty(new Response(text), 'url', { value: url });
    };
    return old;
  });
  await p.evaluate(async () => {
    const { setCredential } = await import('../lib/vault.js');
    const { loginOwner } = await import('../lib/accounts.js');
    for (const name of ['first', 'second', 'denied']) await setCredential('scholarone', name, 'offline');
    const login = await loginOwner('scholarone', 'first');
    const sites = ['demo-a', 'demo-b', 'demo-c', 'demo-d'];
    const token = { login, pairs: [['XIK_CUR_USER_ID', 'primary']], roleId: 'role' };
    await chrome.storage.local.set({ 'state:rex': { sites }, 'state:scholarone': {
      tokens: Object.fromEntries(sites.map((site) => [site, token])),
    } });
  });
  await send('refresh', { id: 'scholarone' });
  await idle();
  const { platforms, creds } = await send('state');
  const { others: [second, first] } = creds.creds.scholarone;
  const state = await sw.evaluate(async () => (await chrome.storage.local.get('state:scholarone'))['state:scholarone']);
  assert.equal(Object.keys(state.rotationRejected).length, 7);
  assert.ok(state.confirmedLogins[first.accountId] && !state.confirmedLogins[second.accountId], '临时登录不改变续登选择');
  await open('accounts/ieee');
  const rows = p.locator('[data-cred=scholarone] .account-row');
  await rows.nth(2).waitFor();
  const card = p.locator('[data-family=ieee]');
  assert.equal(platforms.scholarone.status, 'ok', platforms.scholarone.message);
  assert.equal(await card.locator('[data-reason], [data-fix], [data-msg]').evaluateAll((els) =>
    els.map((el) => el.textContent.trim()).join('')), '');
  const dots = await rows.locator('.pill').evaluateAll((els) => els.map((el) => el.className));
  await rows.locator('[data-account-id="' + second.accountId + '"]').click();
  const dialog = p.locator('#removeAccount');
  assert.deepEqual({ dots, count: second.count, labels: await dialog.locator('label, input').count(),
    title: await dialog.locator('#removeTitle').count(), buttons: await dialog.locator('button').count() },
  { dots: ['pill bad', 'pill ok', 'pill ok'], count: 0, labels: 0, title: 1, buttons: 2 });
  await dialog.locator('[value=remove]').click();
  await waitUntil(async () => (await send('state')).creds.creds.scholarone.others.length === 1, () => '未移除零篇账号');
  await idle();
  await open('settings');
  await sw.evaluate(async (old) => {
    globalThis.fetch = dotTest.fetch;
    delete globalThis.dotTest;
    await chrome.alarms.clearAll();
    await chrome.storage.local.clear();
    await chrome.storage.local.set(old);
  }, before);
  console.log('✓ ScholarOne 四刊中一刊读到 0 篇、三刊拒绝显示绿点，四刊全拒才红，首次查询状态正常且卡片无警告，零篇确认框只有标题和按钮，移除成功');
}

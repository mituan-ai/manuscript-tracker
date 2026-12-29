import assert from 'node:assert/strict';

export async function ams({ sw, base, p, open, send, waitUntil, idle }) {
  const link = 'https://ams.msp.org/author.php?j=proc&key=testOnlySecret';
  const production = 'https://www.ams.org/mstrack/';
  const origins = ['https://ams.msp.org/*', 'https://www.ams.org/*'];
  await sw.evaluate(({ link, production, origins }) => {
    const contains = chrome.permissions.contains.bind(chrome.permissions);
    const original = globalThis.fetch;
    globalThis.amsMock = { contains, original };
    chrome.permissions.contains = async (p) => p.origins.some((o) => origins.includes(o))
      ? !!(await chrome.storage.session.get('amsAccess')).amsAccess : contains(p);
    globalThis.fetch = async (url, opts) => {
      if (url === link) return new Response('<p>Manuscript: PROC-22</p><p>Status: Awaiting Referee Assignment</p>');
      if (url !== production) return original(url, opts);
      if (!opts.body) return new Response('<form method="post"><input name=customer_code><input name=manid><input type=submit name=track value=Track></form>');
      amsMock.post = Object.fromEntries(opts.body);
      return new Response('<p>Production Status: Author proofreading</p>');
    };
  }, { link, production, origins });
  const popup = async (url) => {
    await p.goto(base + 'popup.html');
    await p.evaluate(async (url) => {
      chrome.tabs.query = async () => [{ id: 1, url }];
      chrome.scripting.executeScript = async () => [{ result: { html: '<p>AMS ID: customerA</p><p>Article ID: ART-123</p><p>Status: Author proofreading</p>' } }];
      globalThis.amsRequests = [];
      chrome.permissions.request = async ({ origins }) => {
        amsRequests.push(origins);
        await chrome.storage.session.set({ amsAccess: true });
        return true;
      };
      await import('./popup.js?mock-ams');
    }, url);
    await p.click('#hereAdd');
    await p.waitForSelector('#here .slim');
    await idle();
    return p.evaluate(() => amsRequests);
  };
  assert.equal((await send('setIds', { kind: 'ams', text: link, append: true })).code, 'permission');
  assert.deepEqual(await popup(link), [origins]);
  assert.deepEqual(await popup(production), []);
  assert.deepEqual(await sw.evaluate(() => amsMock.post), { customer_code: 'customerA', manid: 'ART-123', track: 'Track' });
  const state = await send('state');
  assert.equal(state.platforms.ams.count, 2);
  assert.equal(state.amsRefs.length, 2);
  const backup = await send('exportBackup', { password: 'ams-backup' });
  assert.ok(backup.ok);
  assert.doesNotMatch(JSON.stringify([state, backup.text, await sw.evaluate(() => chrome.storage.local.get(null))]), /testOnlySecret|customerA/);
  await open('accounts/ams');
  await p.click('[data-blk="ids:ams"] [data-ids-edit]');
  const field = p.locator('form[data-ids=ams] textarea');
  assert.equal(await field.inputValue(), link + '\ncustomerA ART-123');
  await field.fill('customerA ART-123');
  p.once('dialog', (d) => d.accept());
  await p.click('form[data-ids=ams] [data-submit]');
  await waitUntil(async () => (await send('state')).amsRefs.length === 1, () => 'AMS 删除未生效');
  await idle();
  assert.deepEqual(Object.values((await send('state')).items).filter((it) => it.platform === 'ams').map((it) => it.manuscriptId), ['ART-123']);
  await sw.evaluate(async () => {
    chrome.permissions.contains = amsMock.contains;
    globalThis.fetch = amsMock.original;
    delete globalThis.amsMock;
    await chrome.storage.session.remove('amsAccess');
  });
  assert.ok((await send('setIds', { kind: 'ams', text: '', before: ['customerA ART-123'] })).ok);
  await idle();
  assert.equal((await send('state')).platforms.ams.status, 'disabled');
  console.log('✓ AMS 首次追踪一次授权两站，邮件链接和生产编号查到 2 篇，密钥不进明文，管理页删除 1 篇后撤权清空');
}

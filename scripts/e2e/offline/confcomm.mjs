import assert from 'node:assert/strict';

// Conferences Community：在 IES 直接保存账号，EDS 从弹窗借用已有会话。
export async function confcomm({ sw, base, p, open, send, idle }) {
  const eds = 'https://confcomm.ieee-eds.org', ies = 'https://confcomm.ieee-ies.org';
  await sw.evaluate(({ eds, ies }) => {
    const contains = chrome.permissions.contains.bind(chrome.permissions);
    const original = globalThis.fetch;
    globalThis.confMock = { contains, original };
    chrome.permissions.contains = (p) => p.origins?.some((o) => [eds + '/*', ies + '/*'].includes(o)) ? Promise.resolve(true) : contains(p);
    globalThis.fetch = async (url, opts) => {
      if (url === eds + '/papers') return Response.json([]);
      if (url === ies + '/auth/login') {
        const { email, password } = JSON.parse(opts.body);
        if (password === 'offline-conf-password') confMock.email = email;
        return Response.redirect(ies + '/app');
      }
      if (url === ies + '/auth/me') return Response.json({ email: confMock.email });
      if (url === ies + '/papers') return confMock.email ? Response.json([
        { id: 1, title: 'Example', transaction: 'TEST-1', event: 'DEMO27', state: 'initial_approved' },
      ]) : Response.json({ statusCode: 403 }, { status: 403 });
      return original(url, opts);
    };
  }, { eds, ies });
  await open('accounts/confcomm');
  await p.evaluate(() => { chrome.permissions.request = async ({ origins }) => { globalThis.grant = origins; return true; }; });
  const slot = p.locator('[data-session=ies]');
  await slot.locator('[data-edit]').click();
  await slot.locator('[name=username]').fill('demo@example.invalid');
  await slot.locator('[name=password]').fill('offline-conf-password');
  await slot.locator('[type=submit]').click();
  await slot.locator('[data-delete=ies]').waitFor();
  await idle();
  assert.deepEqual(await p.evaluate(() => grant), [ies + '/*']);
  assert.equal((await send('state')).items['ies:1'].status, 'Initial approved');
  assert.doesNotMatch(await sw.evaluate(async () => JSON.stringify(await chrome.storage.local.get(null))), /offline-conf-password/);
  await p.goto(base + 'popup.html');
  await p.evaluate(async (url) => {
    chrome.tabs.query = async () => [{ id: 1, url }];
    chrome.permissions.request = async ({ origins }) => { globalThis.grant = origins; return true; };
    await import('./popup.js?mock-eds');
  }, eds + '/app/submissions/current');
  await p.click('#hereSession');
  await p.waitForSelector('#here .slim');
  await idle();
  assert.deepEqual(await p.evaluate(() => grant), [eds + '/*']);
  const { platforms, creds } = await send('state');
  assert.equal(platforms.eds.status, 'ok');
  assert.equal(platforms.eds.count, 0);
  assert.ok(!creds.creds.eds && creds.creds.ies);
  for (const id of ['eds', 'ies']) assert.ok((await send('session', { id, connect: false })).ok);
  await sw.evaluate(() => { chrome.permissions.contains = confMock.contains; globalThis.fetch = confMock.original; delete globalThis.confMock; });
  await open('settings');
  console.log('✓ IEEE IES 保存账号后 403 续登查到 1 篇，EDS 弹窗连接查到 0 篇，分站授权、密码不进明文');
}

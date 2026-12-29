import assert from 'node:assert/strict';
import { journalPopup } from './verification.mjs';

export async function pnas({ ctx, sw, p, open, send, waitUntil, idle, password }) {
  const peer = 'jap.peerx-press.org', pnas = 'www.pnascentral.org';
  const pnasUrl = 'https://' + pnas + '/cgi-bin/main.plex?form_type=home';
  const pnasKey = 'aip:' + pnas + ':P1';
  await open('settings');
  await sw.evaluate(async ({ peer, pnas, pnasKey }) => {
    await chrome.storage.local.clear();
    await chrome.storage.local.set({
      settings: { notify: false },
      'state:scholarone': { families: { demo: 'other-publishers' } },
      'state:aip': { connected: true, sites: {
        [peer]: { journal: 'Peer', okAt: 1 }, [pnas]: { journal: 'PNAS', okAt: 1 },
      } },
      items: {
        'aip:A1': { platform: 'aip', key: 'aip:A1', site: peer, status: 'Submitted' },
        [pnasKey]: { platform: 'aip', key: pnasKey, site: pnas, status: 'Under Review' },
      },
    });
    chrome.permissions.contains = async () => true;
    globalThis.fetch = async (url) => Object.defineProperty(new Response('<div id="author-contents"></div>'), 'url', { value: url });
  }, { peer, pnas, pnasKey });
  await p.evaluate(async ({ peer, pnas }) => {
    const { setCredential, getCredential } = await import('../lib/vault.js');
    await setCredential('aip', 'shared@example.test', 'test');
    if ((await getCredential('aip:' + peer))?.id !== 'aip') throw Error('AIP 未回退到通用账号');
    for (const site of [pnas, 'simax.siam.org', 'spectrum.msubmit.net', 'mts-demo.nature.com', 'demo-submit.agu.org'])
      if (await getCredential('aip:' + site)) throw Error('通用账号泄漏到 ' + site);
    await setCredential('aip:' + pnas, 'pnas@example.test', 'test');
  }, { peer, pnas });
  const both = await send('exportBackup', { password });
  assert.ok(both.ok);
  await open('accounts/pnas');
  const row = p.locator('[data-family=pnas]');
  await row.locator('[data-session-off=aip]').waitFor();
  assert.match(await row.innerText(), /pnas@example\.test/);
  assert.doesNotMatch(await row.innerText(), /shared@example\.test/);
  p.once('dialog', (d) => d.accept());
  await row.locator('[data-session-off=aip]').click();
  await waitUntil(async () => (await send('state')).ejpOff.includes('pnas'), () => '断开 PNAS 未生效');
  const onlyPeer = async () => {
    assert.equal(await journalPopup(ctx, sw, pnasUrl), 1);
    const s = await send('state');
    assert.deepEqual(s.ejpOff, ['pnas']);
    assert.deepEqual(s.sessions.aip.sites.map(([host]) => host), [peer]);
    assert.deepEqual(Object.keys(s.creds.creds), ['aip']);
    assert.deepEqual(Object.keys(s.items), ['aip:A1']);
    assert.equal(s.discovered.s1Families.demo, 'other-publishers');
  };
  await onlyPeer();
  const partial = await send('exportBackup', { password });
  assert.ok(partial.ok);
  await open('settings');
  await sw.evaluate(() => chrome.storage.local.clear());
  for (const backup of [partial, both]) {
    assert.ok((await send('importBackup', { password, text: backup.text })).ok);
    await idle();
    await onlyPeer();
  }
  await open('accounts/pnas');
  await p.evaluate(() => {
    chrome.permissions.contains = async () => false;
    chrome.permissions.request = async ({ origins }) => { globalThis.pnasGrant = origins; return true; };
  });
  await row.locator('[data-session-on=aip]').click();
  await waitUntil(async () => !(await send('state')).ejpOff.includes('pnas'), () => 'PNAS 没有重新连接');
  await idle();
  assert.deepEqual(await p.evaluate(() => globalThis.pnasGrant), ['https://' + pnas + '/*']);
  assert.deepEqual((await send('state')).sessions.aip.sites.map(([host]) => host), [peer, pnas]);
  await sw.evaluate(() => {
    globalThis.journalQueries = [];
    const fetch = globalThis.fetch;
    globalThis.fetch = (url) => {
      globalThis.journalQueries.push(url);
      return fetch(url);
    };
  });
  await row.locator('[data-run]').click();
  await idle();
  assert.deepEqual(await sw.evaluate(() => globalThis.journalQueries), [pnasUrl]);
  console.log('✓ PNAS 单独断开、备份往返、旧备份不重连、按域名授权，保留 AIP 账号、旧键稿件和手选归属');
}

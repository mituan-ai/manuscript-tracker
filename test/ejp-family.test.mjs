import test from 'node:test';
import assert from 'node:assert/strict';
import { EJP_FAMILIES, ejpFamily, ejpCredFamily, ejpOff, connectEjp, disconnectEjp, ejpChecks, ejpHome } from '../lib/ejp.js';
import { ejpSession, familyOfItem, problems } from '../lib/view.js';
import { credentialOriginOk } from '../lib/http.js';

const peer = 'jap.peerx-press.org', pnas = 'www.pnascentral.org', nature = 'mts-demo.nature.com';
const siam = 'simax.siam.org', agu = 'advances-submit.agu.org', asm = 'spectrum.msubmit.net';
const families = [
  [peer, 'aip'], [pnas, 'pnas'], [nature, 'springer-nature'], [siam, 'siam'], [agu, 'agu'],
  [asm, 'asm'], ['geology.msubmit.net', 'gsa'], ['journal.msubmit.net', 'other-publishers'],
  ['notmts.nature.com', 'other-publishers'], ['www.pnascentral.org.example', 'other-publishers'],
  ['jap.peerx-press.org.example', 'other-publishers'],
];

test('eJP：站点、账号和稿件按域名归属；通用账号只发往 Peer X-Press', () => {
  assert.equal(ejpCredFamily('aip'), 'aip');
  assert.ok(credentialOriginOk('aip:jap.peerx-press.org', 'https://jap.peerx-press.org/cgi-bin/main.plex'));
  assert.ok(!credentialOriginOk('aip:jap.peerx-press.org', 'https://apl.peerx-press.org/cgi-bin/main.plex'));
  assert.ok(credentialOriginOk('aip', 'https://apl.peerx-press.org/cgi-bin/main.plex'));
  assert.ok(credentialOriginOk('aip:' + siam, 'https://simax.siam.org/cgi-bin/main.plex'));
  assert.ok(!credentialOriginOk('aip:' + siam, 'https://sicon.siam.org/cgi-bin/main.plex'));
  for (const [site, family] of families) {
    assert.equal(ejpFamily(site), family, site);
    assert.equal(ejpCredFamily('aip:' + site), family, site);
    assert.equal(familyOfItem({ platform: 'aip', site }).id, family, site);
    assert.equal(familyOfItem({ platform: 'aip', url: ejpHome(site) }).id, family, site);
    assert.equal(credentialOriginOk('aip', ejpHome(site)), family === 'aip', site);
  }
});

test('eJP：旧版全局断开只恢复主动连接的行，单独断开移除该行全部域名及旧键稿件', () => {
  for (const st of [{ off: true }, { connected: false }]) {
    assert.deepEqual(ejpOff(st), EJP_FAMILIES);
    const one = connectEjp(st, 'pnas');
    assert.deepEqual(ejpOff(one), EJP_FAMILIES.filter((f) => f !== 'pnas'));
  }
  const second = 'apl.peerx-press.org';
  const sites = { [peer]: {}, [second]: {}, [pnas]: { journal: 'PNAS' }, [siam]: {} };
  const creds = { aip: {}, ['aip:' + peer]: {}, ['aip:' + pnas]: {}, ['aip:' + siam]: {}, ieee: {} };
  const items = {
    'aip:A': { platform: 'aip', site: peer }, 'aip:B': { platform: 'aip', extra: { site: second } },
    'aip:C': { platform: 'aip', site: siam }, ['aip:' + pnas + ':D']: { platform: 'aip', site: pnas },
    'snapp:E': { platform: 'snapp', site: nature },
  };
  const st = { connected: true, sites, expired: [peer, pnas], verify: [second], rejected: { [peer]: 'aip@1', [siam]: 'x' } };
  const next = disconnectEjp(st, 'aip', creds, items);
  assert.deepEqual(Object.keys(next.sites), [pnas, siam]);
  assert.deepEqual(next.expired, [pnas]);
  assert.deepEqual(next.verify, []);
  assert.deepEqual(next.rejected, { [siam]: 'x' });
  assert.deepEqual(Object.keys(creds), ['aip:' + pnas, 'aip:' + siam, 'ieee']);
  assert.deepEqual(Object.keys(items), ['aip:C', 'aip:' + pnas + ':D', 'snapp:E']);
  assert.deepEqual(ejpOff(next), ['aip']);
  assert.ok(next.connected);
  assert.deepEqual(ejpOff(connectEjp(next, 'pnas')), ['aip']);
  assert.deepEqual(ejpOff(connectEjp(next, 'aip')), []);
});

test('eJP：同名期刊按域名隔离过期、拒绝和解析失败，健康刊的在审稿件不抬高别刊的提示级别', () => {
  const sites = Object.fromEntries([peer, pnas, nature, asm, agu].map((host) => [host, { journal: 'Demo', okAt: 10 }]));
  sites[nature].check = { status: 'parse-error', message: 'MTS' };
  const st = { sites, expired: [pnas] };
  const session = { sites: Object.keys(sites).map((site) => [site, 'Demo']), checks: ejpChecks(st, [agu]), rejected: [agu],
    loginPermissions: { [asm]: 'https://asmj.scienceconnect.io/*' } };
  const state = { sessions: { aip: session }, adapters: [{ id: 'aip' }], running: [], platforms: { aip: { status: 'partial' } },
    items: { 'aip:1': { platform: 'aip', venue: 'Demo', site: peer, status: 'Under Review' } },
    creds: { creds: { aip: {}, ['aip:' + agu]: {}, ['aip:' + pnas]: {} } } };
  assert.deepEqual(problems(state).map((p) => [p.family, p.level, p.fix || p.status]), [
    ['pnas', 'quiet', 'open'], ['springer-nature', 'warn', 'parse-error'], ['agu', 'action', 'password'],
  ]);
  assert.equal(problems(state)[0].openUrl, ejpHome(pnas));
  assert.deepEqual(ejpSession(state, 'aip').accounts, ['aip']);
  assert.deepEqual(ejpSession(state, 'agu').accounts, ['aip:' + agu]);
  assert.equal(ejpSession(state, 'agu').loginPermission, undefined);
  assert.equal(ejpSession(state, 'asm').loginPermission, session.loginPermissions[asm]);
  assert.equal(ejpSession(state, 'aip').checks[0].status, 'ok');
  assert.equal(ejpSession(state, 'gsa').connected, false);
});

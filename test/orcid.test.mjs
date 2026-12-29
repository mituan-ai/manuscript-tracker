// ORCID 登录：给哪个平台登录（redirect_uri）、凭证只发往 orcid.org、什么时候走 ORCID。
import './helpers/fake.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { orcidReturnOf, orcidKeyOf } from '../lib/hosts.js';
import { credentialOriginOk } from '../lib/http.js';
import { CRED_ID } from '../lib/vault.js';
import { orcidPlan } from '../lib/orcid.js';

const signin = (redirect) => `https://orcid.org/signin?client_id=APP-X&response_type=code&redirect_uri=${encodeURIComponent(redirect)}`;

test('ORCID：从 redirect_uri 认出在给哪个平台登录（2026-12 实测的地址）', () => {
  assert.equal(orcidReturnOf(signin('https://simax.siam.org/cgi-bin/main.plex')), 'aip:simax.siam.org');
  // 实测 SIAM 跳到登录页时 redirect_uri 只编码了斜杠
  assert.equal(orcidReturnOf('https://orcid.org/signin?client_id=APP-JXX1CVPHKDQQ05O1&redirect_uri=https:%2F%2Fsimax.siam.org%2Fcgi-bin%2Fmain.plex&response_type=code'), 'aip:simax.siam.org');
  assert.equal(orcidReturnOf(signin('https://auth.mdpi.com/orcid/login')), 'mdpi');
  assert.equal(orcidReturnOf(signin('https://idp-external-authenticator.springernature.com/orcid/post-auth')), 'snapp');
  assert.equal(orcidReturnOf(`https://orcid.org/oauth/authorize?redirect_uri=${encodeURIComponent('https://scienceconnect.io/proxy/api/oauth/2/orcid/callback')}&prompt=login`), 'wiley');
});

test('ORCID：不认识的 redirect_uri、不是 orcid.org 的页面都不算', () => {
  assert.equal(orcidReturnOf(signin('https://evil.example/orcid/login')), null);
  assert.equal(orcidReturnOf(signin('https://jap.peerx-press.org/cgi-bin/main.plex')), null); // AIP 没有 ORCID 登录
  assert.equal(orcidReturnOf(signin('https://simax.siam.org/other')), null);
  assert.equal(orcidReturnOf('https://orcid.org/signin'), null);
  assert.equal(orcidReturnOf(`https://sandbox.orcid.org/signin?redirect_uri=${encodeURIComponent('https://auth.mdpi.com/orcid/login')}`), null);
  assert.equal(orcidReturnOf(`http://orcid.org/signin?redirect_uri=${encodeURIComponent('https://auth.mdpi.com/orcid/login')}`), null);
  assert.equal(orcidReturnOf('not a url'), null);
});

test('ORCID 只认已登记的平台和唯一、不带用户信息的回跳地址', () => {
  const callback = 'https://auth.mdpi.com/orcid/login';
  for (const url of [signin(callback) + '&redirect_uri=' + encodeURIComponent('https://other.example/'),
    signin(callback.replace('://', '://demo@')), signin(callback).replace('://', '://demo@')])
    assert.equal(orcidReturnOf(url), null);
  for (const id of ['constructor', '__proto__', 'toString']) assert.equal(orcidKeyOf(id, callback), null);
});

test('ORCID：平台登录页上的记号（SIAM 按期刊，AIP 没有）', () => {
  assert.equal(orcidKeyOf('aip', 'https://simax.siam.org/cgi-bin/main.plex?form_type=home'), 'aip:simax.siam.org');
  assert.equal(orcidKeyOf('aip', 'https://jap.peerx-press.org/cgi-bin/main.plex'), null);
  assert.equal(orcidKeyOf('mdpi', 'https://auth.mdpi.com/login'), 'mdpi');
  assert.equal(orcidKeyOf('scholarone', 'https://mc.manuscriptcentral.com/tii'), null);
});

test('ORCID 账号只发往 https://orcid.org', () => {
  assert.ok(CRED_ID.test('orcid'));
  assert.ok(credentialOriginOk('orcid', 'https://orcid.org/signin?x=1'));
  for (const u of ['http://orcid.org/signin', 'https://sandbox.orcid.org/signin', 'https://orcid.org.evil.com/', 'https://auth.orcid.org/login', 'https://simax.siam.org/cgi-bin/main.plex'])
    assert.ok(!credentialOriginOk('orcid', u), u);
  // 平台自己的账号也不会发到 orcid.org
  assert.ok(!credentialOriginOk('mdpi', 'https://orcid.org/signin'));
  assert.ok(!credentialOriginOk('aip:simax.siam.org', 'https://orcid.org/signin'));
});

const cred = { id: 'orcid', savedAt: 9, username: 'me@x.org', password: 'p' };
const ctxWith = (st, c = cred) => ({ getState: async (id) => (id === 'orcid' ? st : {}), getCred: async (id) => (id === 'orcid' ? c : null) });

test('ORCID：只对你用 ORCID 登录过的平台填 ORCID 账号', async () => {
  assert.equal(await orcidPlan(ctxWith({}), 'mdpi'), null);
  assert.deepEqual(await orcidPlan(ctxWith({ usedBy: { mdpi: 1 } }), 'mdpi'), { credId: 'orcid', orcid: 'mdpi' });
  assert.equal(await orcidPlan(ctxWith({ usedBy: { mdpi: 1 } }, null), 'mdpi'), null); // 没有 ORCID 账号
});

test('ORCID：被拒、要两步验证的账号不再拿来填；更新账号后恢复', async () => {
  const st = { usedBy: { snapp: 1 }, rejected: 'orcid@9' };
  assert.equal(await orcidPlan(ctxWith(st), 'snapp'), null);
  assert.deepEqual(await orcidPlan(ctxWith(st, { ...cred, savedAt: 10 }), 'snapp'), { credId: 'orcid', orcid: 'snapp' });
  assert.equal(await orcidPlan(ctxWith({ usedBy: { snapp: 1 }, twoFactor: 'orcid@9' }), 'snapp'), null);
  // SIAM（always）：不能填时仍借现成的 ORCID 登录
  assert.deepEqual(await orcidPlan(ctxWith(st), 'aip:simax.siam.org', { always: true }), { credId: null, orcid: 'aip:simax.siam.org' });
});

test('ORCID：没允许访问 orcid.org 时不填（页面脚本进不去）', async () => {
  const saved = chrome.permissions.contains;
  chrome.permissions.contains = async () => false;
  try {
    assert.equal(await orcidPlan(ctxWith({ usedBy: { wiley: 1 } }), 'wiley'), null);
  } finally {
    chrome.permissions.contains = saved;
  }
});

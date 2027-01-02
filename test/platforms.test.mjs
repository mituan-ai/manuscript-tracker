// 检查跨站权限、账号归属、通用查询和状态规则。
import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { PERMISSION, SESSION_SITES, connectionOrigins, sessionSiteOf } from '../lib/hosts.js';
import { credentialOriginOk } from '../lib/http.js';
import { NATIVE_HOSTS } from '../lib/scan.js';
import { byId } from '../lib/platforms.js';
import { hideDuplicates } from '../lib/normalize.js';

test('凭证只发往所属平台：ScholarOne 的各服务器、PaperCept 各子站', () => {
  assert.ok(credentialOriginOk('scholarone', 'https://mc.manuscriptcentral.com/tii'));
  assert.ok(credentialOriginOk('scholarone:mc03/ieee-jas', 'https://mc03.manuscriptcentral.com/ieee-jas'));
  // 单个期刊的账号只发往那本期刊所在的服务器、网站
  assert.ok(!credentialOriginOk('scholarone:mc03/ieee-jas', 'https://mc.manuscriptcentral.com/tii'));
  assert.ok(!credentialOriginOk('scholarone:tii', 'https://mc04.manuscriptcentral.com/x'));
  assert.ok(credentialOriginOk('scholarone:tii', 'https://mc.manuscriptcentral.com/tii?NEXT_PAGE=HOME'));
  assert.ok(!credentialOriginOk('scholarone:tii', 'https://mc.manuscriptcentral.com/tmm-ieee')); // 同一台服务器上的别的期刊
  assert.ok(credentialOriginOk('snapp', 'https://idp-personal-authenticator.springernature.com/gateway'));
  assert.ok(!credentialOriginOk('snapp', 'https://submission.springernature.com/your-submissions'));
  assert.ok(!credentialOriginOk('scholarone', 'http://mc03.manuscriptcentral.com/ieee-jas'));
  assert.ok(!credentialOriginOk('scholarone', 'https://mc03.manuscriptcentral.com.evil.com/'));
  assert.ok(credentialOriginOk('css', 'https://css.paperplaza.net/conferences/scripts/login.pl'));
  assert.ok(credentialOriginOk('ras', 'https://ras.papercept.net/conferences/scripts/login.pl'));
  assert.ok(!credentialOriginOk('css', 'https://ras.papercept.net/'));
  assert.ok(!credentialOriginOk('paperplaza', 'https://css.paperplaza.net/'));
});

test('清单保留 HTTPS 按站授权，必需权限和登录脚本覆盖预设站点', () => {
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  assert.ok(manifest.optional_host_permissions.includes('https://*/*'));
  const glob = (pattern) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
  const covered = (url, patterns) => patterns.some((p) => glob(p).test(url));
  for (const o of Object.values(PERMISSION)) assert.ok(covered(o.replace('/*', '/x'), manifest.host_permissions), o);
  const scripts = manifest.content_scripts.flatMap((c) => c.matches);
  for (const u of ['https://mc03.manuscriptcentral.com/ieee-jas', 'https://css.paperplaza.net/conferences/scripts/start.pl', 'https://ras.papercept.net/conferences/scripts/start.pl']) {
    assert.ok(covered(u, scripts), u);
    assert.ok(covered(u, manifest.host_permissions), u);
  }
  for (const h of ['mc03.manuscriptcentral.com', 'css.paperplaza.net', 'ras.papercept.net']) assert.ok(NATIVE_HOSTS.test(h), h);
});

test('会话站点按连接开关和刊代码启用，权限不足时不发请求，免密码站点不登记账号', async t => {
  const calls = [], forbidden = t.mock.fn(assert.fail);
  globalThis.chrome = { permissions: { contains: async ({ origins }) => { calls.push(origins); return false; } } };
  t.after(() => { delete globalThis.chrome; });
  assert.deepEqual(connectionOrigins('mdpi'), ['https://susy.mdpi.com/*']);
  for (const id of Object.keys(SESSION_SITES)) {
    const adapter = byId[id];
    assert.equal(adapter.id, id);
    assert.deepEqual(adapter.credIds, ['edas', 'oae', 'yiigle'].includes(id) ? undefined : [id], id);
    if (id === 'aip') continue; // eJP 逐刊授权，见 aip.test.mjs
    const state = { connected: false };
    const ctx = { getState: async () => state, request: forbidden, signIn: forbidden };
    assert.equal(await adapter.enabled(ctx), false, id);
    state.connected = true;
    state.sites = { 'bad.key': {} };
    assert.equal(await adapter.enabled(ctx), !['ame', 'editorialsystem', 'manuscriptmanager', 'scicloud'].includes(id), id);
    state.sites.demo = {};
    assert.equal(await adapter.enabled(ctx), true, id);
    await assert.rejects(adapter.run(ctx), { code: 'need-credential', message: /请允许访问.*Allow access to/ }, id);
    assert.equal(forbidden.mock.callCount(), 0, id);
    assert.deepEqual(calls.splice(0), [connectionOrigins(id)], id);
  }
});

test('会话站点按登记的主机识别入口，不把错误端口、HTTP 或相似域名认成同一站点', () => {
  for (const [id, host] of Object.entries({
    edas: 'edas.info', insticc: 'www.insticc.org', imrpress: 'submit.imrpress.com', researchsquare: 'www.researchsquare.com', scholastica: 'app.scholasticahq.com', eds: 'confcomm.ieee-eds.org', ies: 'confcomm.ieee-ies.org',
    frontiers: 'review.frontiersin.org', ssph: 'myfrontiers.ssph-journal.org', emsubmit: 'submit.editorialmanager.com',
    oae: 'www.oaecenter.com', spie: 'authorhub.spie.org', easychair: 'easychair.org', peerj: 'peerj.com',
    optica: 'prism.optica.org', dove: 'www.dovepress.com', jci: 'www.the-jci.org', ijs: 'ijs.tspsubmission.com',
    inderscience: 'indersciencesubmissions.com', science: 'cts.sciencemag.org', nestor: 'nestor.aanda.org',
    acs: 'publish.acs.org', openreview: 'openreview.net', tandf: 'rp.tandfonline.com',
  })) {
    assert.equal(sessionSiteOf('https://' + host + '/'), id, host);
    for (const url of ['http://' + host + '/', 'https://' + host + ':444/', 'https://' + host + '.invalid/'])
      assert.equal(sessionSiteOf(url), null, url);
  }
  assert.equal(sessionSiteOf('not a url'), null);
});

test('同一篇稿件只算一次：通用识别让给专门支持的平台，IEEE Author Portal 让给 ScholarOne', () => {
  const items = [
    { key: 'web:a', platform: 'web', manuscriptId: 'JAS-2026-0001' },
    { key: 'scholarone:b', platform: 'scholarone', manuscriptId: 'JAS-2026-0001.R1' },
    { key: 'rex:c', platform: 'rex', manuscriptId: 'JAS-2026-0001' },
    { key: 'web:d', platform: 'web', manuscriptId: '', title: '没有稿件号的行' },
    { key: 'web:e', platform: 'web', manuscriptId: 'X-1' },
    { key: 'web:f', platform: 'web', manuscriptId: 'X-1' }, // 两个通用网站之间不互相隐藏
  ];
  assert.deepEqual(hideDuplicates(items).map((i) => i.key), ['scholarone:b', 'web:d', 'web:e', 'web:f']);
});

test('Wiley 仅识别受支持的主机和看板路径', () => {
  assert.equal(sessionSiteOf('https://authors.wiley.com/dashboard'), 'wiley');
  assert.ok(SESSION_SITES.wiley.pages.test('https://authors.wiley.com/dashboard'));
  assert.ok(SESSION_SITES.wiley.host.test('submission.wiley.com'));
  assert.ok(!SESSION_SITES.wiley.pages.test('https://authors.wiley.com/dashboard/error'));
  assert.ok(NATIVE_HOSTS.test('authors.wiley.com'));
});

test('服务器出错（5xx、限流）是暂时不可用，不是没登录', async () => {
  const { isDown, throwIfDown } = await import('../lib/http.js');
  assert.ok(isDown({ status: 503 }) && isDown({ status: 429 }) && !isDown({ status: 404 }));
  assert.throws(() => throwIfDown({ status: 502 }, 'Wiley'), /Wiley 暂时不可用（HTTP 502）/);
  assert.throws(() => throwIfDown({ status: 502 }), /^Error: 暂时不可用/);
  assert.deepEqual(throwIfDown({ status: 200 }), { status: 200 });
});

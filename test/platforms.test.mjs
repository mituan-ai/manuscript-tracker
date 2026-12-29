// 检查跨站权限、账号归属、通用查询和状态规则。
import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { PERMISSION, SESSION_SITES, connectionOrigins, pxpSite, sessionSiteOf } from '../lib/hosts.js';
import { credentialOriginOk } from '../lib/http.js';
import { NATIVE_HOSTS } from '../lib/scan.js';
import { stageOf, hideDuplicates } from '../lib/normalize.js';

test('凭证只发往所属平台：ScholarOne 的各服务器、PaperCept 各子站', () => {
  assert.ok(credentialOriginOk('scholarone', 'https://mc.manuscriptcentral.com/tii'));
  assert.ok(credentialOriginOk('scholarone:mc03/ieee-jas', 'https://mc03.manuscriptcentral.com/ieee-jas'));
  // 单个期刊的账号只发往那本期刊所在的服务器、网站
  assert.ok(!credentialOriginOk('scholarone:mc03/ieee-jas', 'https://mc.manuscriptcentral.com/tii'));
  assert.ok(!credentialOriginOk('scholarone:tii', 'https://mc04.manuscriptcentral.com/x'));
  assert.ok(credentialOriginOk('scholarone:tii', 'https://mc.manuscriptcentral.com/tii?NEXT_PAGE=HOME'));
  assert.ok(!credentialOriginOk('scholarone:tii', 'https://mc.manuscriptcentral.com/tmm-ieee')); // 同一台服务器上的别的期刊
  assert.ok(credentialOriginOk('aip:jap.peerx-press.org', 'https://jap.peerx-press.org/cgi-bin/main.plex'));
  assert.ok(!credentialOriginOk('aip:jap.peerx-press.org', 'https://apl.peerx-press.org/cgi-bin/main.plex'));
  assert.ok(credentialOriginOk('aip', 'https://apl.peerx-press.org/cgi-bin/main.plex'));
  assert.ok(credentialOriginOk('snapp', 'https://idp-personal-authenticator.springernature.com/gateway'));
  assert.ok(!credentialOriginOk('snapp', 'https://submission.springernature.com/your-submissions'));
  assert.ok(!credentialOriginOk('scholarone', 'http://mc03.manuscriptcentral.com/ieee-jas'));
  assert.ok(!credentialOriginOk('scholarone', 'https://mc03.manuscriptcentral.com.evil.com/'));
  assert.ok(credentialOriginOk('css', 'https://css.paperplaza.net/conferences/scripts/login.pl'));
  assert.ok(credentialOriginOk('ras', 'https://ras.papercept.net/conferences/scripts/login.pl'));
  assert.ok(!credentialOriginOk('css', 'https://ras.papercept.net/'));
  assert.ok(!credentialOriginOk('paperplaza', 'https://css.paperplaza.net/'));
});

test('专门支持的平台都在清单的必需权限里，页面脚本覆盖要自动登录的站点', () => {
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  const glob = (pattern) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
  const covered = (url, patterns) => patterns.some((p) => glob(p).test(url));
  for (const o of Object.values(PERMISSION)) assert.ok(covered(o.replace('/*', '/x'), manifest.host_permissions), o);
  const scripts = manifest.content_scripts.flatMap((c) => c.matches);
  for (const u of ['https://mc03.manuscriptcentral.com/ieee-jas', 'https://css.paperplaza.net/conferences/scripts/start.pl', 'https://ras.papercept.net/conferences/scripts/start.pl']) {
    assert.ok(covered(u, scripts), u);
    assert.ok(covered(u, manifest.host_permissions), u);
  }
  for (const h of ['mc.manuscriptcentral.com', 'mc03.manuscriptcentral.com', 'css.paperplaza.net', 'ras.papercept.net']) assert.ok(NATIVE_HOSTS.test(h), h);
  assert.ok(!NATIVE_HOSTS.test('www.editorialmanager.com'));
});

test('按稿号查询先检查权限，空库不启用，部分请求失败时保留其他稿，拦截时立即停下', async t => {
  const stored = {};
  let granted = false;
  globalThis.chrome = {
    storage: { local: { get: async () => stored, set: async patch => Object.assign(stored, patch) } },
    permissions: { contains: async ({ origins }) => {
      assert.deepEqual(origins, connectionOrigins(id));
      return granted;
    } },
  };
  globalThis.indexedDB = { open() {
    const req = { result: { close() {}, transaction() {
      const tx = { objectStore: () => ({ get: () => ({}), put: () => ({}) }) };
      queueMicrotask(() => tx.oncomplete());
      return tx;
    } } };
    queueMicrotask(() => req.onsuccess());
    return req;
  } };
  t.after(() => { delete globalThis.chrome; delete globalThis.indexedDB; });
  const { updateVault } = await import('../lib/vault.js');
  const track = { aps: ['LX12345|Demo', 'LX12346|Example'], iop: ['JPCM-123456', 'JPCM-123457'] };
  let id;
  for (id of ['ieice', 'cmsworkshops', 'ams', 'aps', 'iop']) {
    const { default: adapter } = await import('../adapters/' + id + '.js');
    assert.equal(await adapter.enabled(), false, id);
    assert.deepEqual(adapter.credIds, []);
    await assert.rejects(adapter.run({ request: assert.fail }), { code: 'need-credential' });
  }
  granted = true;
  await updateVault(() => ({ track, elsevier: ['first', 'second'] }));
  for (id of ['aps', 'iop', 'elsevier']) {
    const { default: adapter } = await import('../adapters/' + id + '.js');
    assert.equal(await adapter.enabled(), true, id);
    let calls = 0;
    const ctx = { alive: () => true, log: () => {}, request: async () => {
      if (++calls === 1) throw new Error('offline');
      return { ok: true, status: 200, text: JSON.stringify({ stage: 2, sub_stage: 2, PubdNumber: 'MS-2', Status: 3 }) };
    }, extract: () => ({ found: true, events: [], status: 'Submitted' }) };
    const { items, warnings } = await adapter.run(ctx);
    assert.deepEqual(warnings, ['offline']);
    assert.deepEqual(items.map(it => it.key), [{ aps: 'aps:LX12346', iop: 'iop:JPCM-123457', elsevier: 'elsevier:MS-2' }[id]]);
    await assert.rejects(adapter.run({ ...ctx, request: async () => { throw Object.assign(new Error(), { code: 'blocked' }); } }), { code: 'blocked' });
  }
});

test('会话站点按连接开关和刊代码启用，权限不足时不发请求，免密码站点不登记账号', async t => {
  const calls = [];
  globalThis.chrome = { permissions: { contains: async ({ origins }) => { calls.push(origins); return false; } } };
  t.after(() => { delete globalThis.chrome; });
  const variants = { eds: 'confcomm', ies: 'confcomm', ssph: 'frontiers' };
  const ids = ['acs', 'ame', 'dove', 'easychair', 'edas', 'editorialsystem', 'eds', 'emsubmit', 'frontiers', 'ies', 'ijs',
    'inderscience', 'jci', 'mdpi', 'nestor', 'oae', 'openreview', 'optica', 'peerj', 'scholastica', 'scicloud', 'science',
    'snapp', 'spie', 'ssph', 'tandf', 'wiley', 'yiigle'];
  for (const id of ids) {
    const module = await import('../adapters/' + (variants[id] || id) + '.js');
    const adapter = module[variants[id] ? id : 'default'];
    assert.equal(adapter.id, id);
    assert.deepEqual(adapter.credIds, ['edas', 'oae', 'yiigle'].includes(id) ? undefined : [id], id);
    const state = { connected: false };
    const ctx = { getState: async () => state, request: assert.fail };
    assert.equal(await adapter.enabled(ctx), false, id);
    state.connected = true;
    state.sites = { 'bad.key': {} };
    assert.equal(await adapter.enabled(ctx), !['ame', 'editorialsystem', 'scicloud'].includes(id), id);
    state.sites.demo = {};
    assert.equal(await adapter.enabled(ctx), true, id);
    await assert.rejects(adapter.run(ctx), { code: 'need-credential', message: /请允许访问.*Allow access to/ }, id);
    assert.deepEqual(calls.splice(0), [connectionOrigins(id)], id);
  }
});

test('会话站点按登记的主机识别入口，不把错误端口、HTTP 或相似域名认成同一站点', () => {
  for (const [id, host] of Object.entries({
    edas: 'edas.info', scholastica: 'app.scholasticahq.com', eds: 'confcomm.ieee-eds.org', ies: 'confcomm.ieee-ies.org',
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

test('MDPI 和 Editorial Manager 的常见状态都能归到统一阶段', () => {
  const want = {
    'Pre-check': 'editor', 'Under pre-check': 'editor', 'Revised version pending check': 'editor', 'Pending review': 'reviewing', 'Under review': 'reviewing',
    'Pending major revisions': 'revision', 'Pending minor revisions': 'revision', 'Pending editor decision': 'deciding', 'Under editor decision': 'deciding',
    'Awaiting English editing': 'accepted', 'Accepted': 'accepted', 'Published': 'accepted', 'Rejected by editor': 'rejected', 'Withdrawn': 'withdrawn',
    'Submitted to Journal': 'submitted', 'With Editor': 'editor', 'Required Reviews Complete': 'deciding', 'Decision in Process': 'deciding',
    'Revise': 'revision', 'Completed - Reject': 'rejected', 'Completed - Accept': 'accepted',
  };
  for (const [s, st] of Object.entries(want)) assert.equal(stageOf(s), st, s);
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
  assert.equal(stageOf('Sent Back to Author'), 'revision');
});

test('AIP 期刊网站：只认 https 的 *.peerx-press.org', () => {
  assert.equal(pxpSite('https://JAP.peerx-press.org/cgi-bin/main.plex'), 'jap.peerx-press.org');
  assert.equal(pxpSite('http://jap.peerx-press.org/'), null);
  assert.equal(pxpSite('https://peerx-press.org.evil.com/'), null);
  assert.equal(pxpSite('not a url'), null);
  assert.equal(sessionSiteOf('https://apl.peerx-press.org/'), 'aip');
  assert.ok(SESSION_SITES.aip.pages.test('https://apl.peerx-press.org/cgi-bin/main.plex?form_type=home'));
  assert.ok(!SESSION_SITES.aip.pages.test('https://apl.peerx-press.org/cgi-bin/main.plex?form_type=logout&ms_id_key=x'));
  assert.ok(SESSION_SITES.wiley.pages.test('https://authors.wiley.com/dashboard'));
  assert.ok(SESSION_SITES.wiley.host.test('submission.wiley.com'));
  assert.ok(!SESSION_SITES.wiley.pages.test('https://authors.wiley.com/dashboard/error'));
  assert.ok(NATIVE_HOSTS.test('jap.peerx-press.org') && NATIVE_HOSTS.test('authors.wiley.com'));
});

test('服务器出错（5xx、限流）是暂时不可用，不是没登录', async () => {
  const { isDown, throwIfDown } = await import('../lib/http.js');
  assert.ok(isDown({ status: 503 }) && isDown({ status: 429 }) && !isDown({ status: 404 }));
  assert.throws(() => throwIfDown({ status: 502 }, 'Wiley'), /Wiley 暂时不可用（HTTP 502）/);
  assert.throws(() => throwIfDown({ status: 502 }), /^Error: 暂时不可用/);
  assert.deepEqual(throwIfDown({ status: 200 }), { status: 200 });
});

test('eJournalPress 期刊网站：AIP 任何页面，SIAM 只认 /cgi-bin/main.plex', () => {
  assert.equal(pxpSite('https://jap.peerx-press.org/'), 'jap.peerx-press.org');
  assert.equal(pxpSite('https://simax.siam.org/cgi-bin/main.plex?form_type=home'), 'simax.siam.org');
  assert.equal(pxpSite('https://epubs.siam.org/journal/simax'), null);
  assert.equal(pxpSite('http://simax.siam.org/cgi-bin/main.plex'), null);
  assert.equal(sessionSiteOf('https://simax.siam.org/cgi-bin/main.plex'), 'aip');
  assert.equal(sessionSiteOf('https://authors.wiley.com/dashboard'), 'wiley');
  assert.equal(sessionSiteOf('https://www.siam.org/'), null);
  // 通用的 aip 账号不发往 SIAM；SIAM 期刊的账号只发往这本期刊
  assert.ok(credentialOriginOk('aip', 'https://jap.peerx-press.org/cgi-bin/main.plex'));
  assert.ok(!credentialOriginOk('aip', 'https://simax.siam.org/cgi-bin/main.plex'));
  assert.ok(credentialOriginOk('aip:simax.siam.org', 'https://simax.siam.org/cgi-bin/main.plex'));
  assert.ok(!credentialOriginOk('aip:simax.siam.org', 'https://sicon.siam.org/cgi-bin/main.plex'));
});

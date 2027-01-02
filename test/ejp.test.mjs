import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import './helpers/fake.mjs';
import { pxpSite, sessionSiteOf, orcidKeyOf, pxpPattern, SESSION_SITES, ejpConnectHost, ejpConnectPermission } from '../lib/hosts.js';
import { NATIVE_HOSTS } from '../lib/scan.js';
import { credentialOriginOk } from '../lib/http.js';
import { cleanVault } from '../lib/backup.js';
import { pxpPage } from '../lib/extract.js';
import aip, { migrateEjp, pxpHome } from '../adapters/aip.js';

const ag = 'demo-submit.agu.org', ms = 'journal.msubmit.net', pnas = 'www.pnascentral.org';
const loginScript = readFileSync(new URL('../content/login.js', import.meta.url), 'utf8');
function loginPlatform(url) {
  const window = {};
  window.top = window;
  const { document } = parseHTML('<html><head></head><body></body></html>');
  let platform;
  const runtime = { id: 'test', onMessage: { addListener() {} }, sendMessage: async (msg) => { platform = msg.platform; } };
  runInNewContext(loginScript, { window, document, URL, location: new URL(url), chrome: { runtime } });
  return platform;
}

test('eJournalPress：登录脚本和网站识别对同一组网址判断一致，非投稿页不注入登录逻辑', () => {
  const good = ['https://JAP.peerx-press.org/cgi-bin/main.plex', 'https://jap.peerx-press.org/', 'https://apl.peerx-press.org/',
    pxpHome('simax.siam.org'), 'https://simax.siam.org/cgi-bin/main.plex', pxpHome(ag), pxpHome(ms), pxpHome('other.siam.org'), pxpHome('demo.journal.example'), 'https://demo.peerx-press.org/',
    pxpHome(pnas), 'https://www.pnascentral.org/cgi-bin/main.plex'];
  const bad = ['http://jap.peerx-press.org/', 'https://peerx-press.org.evil.com/', 'https://epubs.siam.org/journal/simax',
    'http://simax.siam.org/cgi-bin/main.plex', pxpHome('www.siam.org'), 'https://www.siam.org/', 'https://other.siam.org/news',
    'https://www.pnascentral.org/', 'https://www.pnascentral.org/cgi-bin/main.plex.old', pxpHome('www.pnascentral.org.example'),
    pxpHome('www.example.org'), pxpHome('pnascentral.org'), pxpHome(pnas).replace('https:', 'http:'),
    'https://demo-submit.agu.org/', 'https://journal.msubmit.net/cgi-bin/other.plex',
    pxpHome(ag).replace('https:', 'http:'), pxpHome(ms).replace('main.plex', 'main.plex.old'),
    pxpHome('example.org'), pxpHome('demo.msubmit.net:8443'), pxpHome('user@demo.msubmit.net')];
  for (const url of [...good, ...bad]) {
    const expected = good.includes(url);
    assert.equal(pxpSite(url), expected ? new URL(url).hostname : null, url);
    assert.equal(sessionSiteOf(url), expected ? 'aip' : null, url);
    assert.equal(loginPlatform(url) === 'aip', expected, url);
  }
  assert.equal(pxpSite('not a url'), null);
  assert.ok(NATIVE_HOSTS.test('jap.peerx-press.org'));
  assert.ok(SESSION_SITES.aip.pages.test(pxpHome('apl.peerx-press.org')));
  assert.ok(!SESSION_SITES.aip.pages.test('https://apl.peerx-press.org/cgi-bin/main.plex?form_type=logout&ms_id_key=x'));
  assert.ok(SESSION_SITES.aip.pages.test(pxpHome(ms)));
  assert.ok(!SESSION_SITES.aip.pages.test(pxpHome(ag).replace('home', 'logout')));
});

test('CONNECT 只接受单层 HTTPS 登录子域，和 Wiley、IEEE、普通期刊登录分开', () => {
  const host = 'asmj.scienceconnect.io';
  const url = 'https://' + host + '/login';
  for (const valid of [url, url + '?next=1', url + '/join', 'https://journal-2.scienceconnect.io/login/']) {
    assert.equal(ejpConnectHost(valid), new URL(valid).hostname);
    assert.equal(loginPlatform(valid), 'connect');
    assert.ok(!credentialOriginOk('wiley', valid));
    assert.ok(!credentialOriginOk('aip:' + ms, valid)); // 普通标签页和通用凭证发送路径不放行
  }
  for (const invalid of ['http://' + host + '/login', 'https://example@' + host + '/login', 'https://' + host + ':8443/login',
    'https://scienceconnect.io/login', 'https://sub.' + host + '/login', 'https://' + host + '.example/login',
    'https://a-scienceconnect.io/login', 'https://-a.scienceconnect.io/login', 'https://ieee-rex.scienceconnect.io/login',
    'https://wiley.scienceconnect.io/login', url + 'extra', 'https://' + host + '/register']) {
    assert.equal(ejpConnectHost(invalid), null, invalid);
    assert.notEqual(loginPlatform(invalid), 'connect', invalid);
  }
  assert.equal(loginPlatform('https://wiley.scienceconnect.io/login'), 'wiley');
  assert.equal(ejpConnectPermission(ms, host), 'https://' + host + '/*');
  assert.equal(ejpConnectPermission(ms), 'https://*.scienceconnect.io/*');
  assert.equal(ejpConnectPermission(ag, 'evil.example'), null);
});

test('msubmit 本地登录页只认本刊 main.plex 上的 CONNECT 入口', () => {
  const home = pxpHome(ms);
  const sso = home.replace('=home', '=sso_site_redirect&site_nm=connect');
  const page = (href) => pxpPage(parseHTML(`<input type="password"><a href="${href}">Login</a>`).document, home);
  assert.equal(page(sso).connect, true);
  for (const href of [sso.replace(ms, ag), sso.replace('main.plex', 'other.plex'), sso.replace('connect', 'orcid'),
    sso.replace('sso_site_redirect', 'logout'), sso + '&form_type=logout']) assert.equal(page(href).connect, false, href);
});

test('msubmit 无密码仍尝试续登，只接受本刊作者页，授权页交给本人', async () => {
  let state = { sites: { [ms]: { journal: 'Demo', okAt: 1, count: 0 } } };
  const ctx = {
    alive: () => true, log() {}, getState: async () => state, updateState: async (fn) => { state = fn(state); },
    request: async (url) => ({ url, status: 401 }),
    getCred: async (id) => { assert.equal(id, 'aip:' + ms); return null; },
    signIn: async ({ credId, url, ready }) => {
      assert.equal(credId, null);
      assert.equal(url, pxpHome(ms));
      const author = { url: url.replace('=home', '=display_home_dt') };
      const page = { kind: 'other', url: 'https://asmj.scienceconnect.io/login' };
      assert.ok(!ready({ page }, author));
      assert.ok(!ready({ page: { ...page, ...author } }, { url: pxpHome(ag) }));
      assert.ok(ready({ page: { ...page, ...author } }, author));
      assert.throws(() => ready({ page }, { url: page.url + '/join?x=1' }), (e) => e.code === 'need-human' && e.keep);
      return null;
    },
  };
  await assert.rejects(aip.run(ctx), (e) => e.code === 'need-human');
  assert.deepEqual(state.expired, [ms]);
  assert.equal(state.sites[ms].okAt, 1);
  assert.equal(aip.openUrlFor(state), pxpHome(ms));
});

test('PNAS Central：旧通用网站迁到完整域名，只在该刊投稿页使用专属账号', () => {
  const site = 'pnascentral.org';
  const web = { pages: { [site]: { url: pxpHome(pnas) } } };
  const items = { ['web:' + site + ':EX-1']: { platform: 'web', site, manuscriptId: 'EX-1' } };
  const aip = {};
  assert.ok(migrateEjp(items, web, aip));
  assert.deepEqual(web.pages, {});
  assert.deepEqual(Object.keys(aip.sites), [pnas]);
  assert.deepEqual(Object.keys(items), ['aip:' + pnas + ':EX-1']);
  assert.ok(SESSION_SITES.aip.pages.test(pxpHome(pnas)));
  assert.ok(credentialOriginOk('aip:' + pnas, pxpHome(pnas)));
  assert.ok(!credentialOriginOk('aip:' + pnas, 'https://' + pnas + '/'));
  assert.ok(!credentialOriginOk('aip', pxpHome(pnas)));
});

test('eJournalPress：恢复按期刊保存的账号，通用 AIP、其他期刊、ORCID 账号不会串用', () => {
  const cred = { username: 'demo', password: 'test' };
  const { creds } = cleanVault({ creds: { ['aip:' + ag]: cred, ['aip:' + ms]: cred, 'aip:bad/path': cred } });
  assert.deepEqual(Object.keys(creds), ['aip:' + ag, 'aip:' + ms]);
  for (const site of [ag, ms]) {
    assert.ok(credentialOriginOk('aip:' + site, pxpHome(site)));
    assert.ok(!credentialOriginOk('aip', pxpHome(site)));
    assert.ok(!credentialOriginOk('aip:' + site, pxpHome(site === ag ? ms : ag)));
    assert.equal(orcidKeyOf('aip', pxpHome(site)), null);
  }
});

// 依据反馈中的折叠区、展开详情和历史表构造。稿号、标题、日期和链接参数均为虚构。
const detail = `<table class="dump_ms_details"><tr><td><i>Summary</i></td></tr></table>
  <table class="dump_ms_details"><tr><th>Manuscript #</th><td><a href="?form_type=view_ms&ms_id=4">EX-902</a></td></tr>
  <tr><th>Current Revision #</th><td>1</td></tr><tr><th>Other Version</th><td>EX-901</td></tr>
  <tr><th>Submission Date</th><td>2026-03-02 10:20:30</td></tr>
  <tr><th><a href="?form_type=display_stage_help">Current Stage</a></th><td>Under Review</td></tr>
  <tr><th>Title</th><td>Synthetic study</td></tr></table>
  <table class="dump_history_table"><tr><th>Stage</th><th>Start Date</th></tr><tr><td>Submitted</td><td>2026-03-02</td></tr></table>`;

test('AGU 和 msubmit：每刊分别确认权限、会话过期后用各自账号登录，读取同号稿不互相覆盖', async () => {
  const sites = { [ag]: { journal: 'A' }, [ms]: { journal: 'B' } };
  const signed = new Set(), requested = [];
  const ctx = {
    alive: () => true, log() {}, getState: async () => ({ sites }), updateState: async (fn) => fn({ sites }),
    getCred: async (id) => ({ id, savedAt: 1 }),
    signIn: async (opts) => {
      const site = pxpSite(opts.url);
      assert.equal(opts.credId, 'aip:' + site);
      signed.add(site);
      return true;
    },
    request: async (url) => {
      const site = pxpSite(url);
      const home = '<div id="author-contents"><a href="?form_type=status_details&ms_id=4">Check Status</a></div>';
      const text = !signed.has(site) ? '<input type="password">' : url === pxpHome(site) ? home : detail;
      return { text: '<html><head><title>' + sites[site].journal + '</title></head><body>' + text + '</body></html>', ok: true, url };
    },
    extract: async (_, html, url) => pxpPage(parseHTML(html).document, url),
  };
  const contains = chrome.permissions.contains;
  chrome.permissions.contains = async ({ origins }) => { requested.push(...origins); return true; };
  try {
    const result = await aip.run(ctx);
    assert.deepEqual(result.warnings, []);
    assert.deepEqual(requested, [pxpPattern(ag), pxpPattern(ms)]);
    assert.deepEqual([...signed], [ag, ms]);
    assert.deepEqual(result.items.map((i) => [i.key, i.manuscriptId, i.status, i.extra.revision]),
      [ag, ms].map((host) => ['aip:' + host + ':EX-902', 'EX-902', 'Under Review', '1']));
  } finally {
    chrome.permissions.contains = contains;
  }
});

test('eJournalPress：同一刊新旧键共存时保留历史与未读，不迁移普通网页', () => {
  const key = 'aip:' + ag + ':EX-902';
  const items = {
    [key]: { key, platform: 'aip', site: ag, manuscriptId: 'EX-902', status: 'Accepted', history: [{ at: 2 }], unlinked: ['A'] },
    ['web:' + ag + ':EX-902']: { platform: 'web', site: ag, manuscriptId: 'EX-902', status: 'Submitted', history: [{ at: 1 }], unlinked: ['B'], unseen: true },
  };
  const web = { pages: { [ag]: { url: pxpHome(ag) }, 'other.example.org': { url: 'https://other.example.org/list' } } };
  const state = { off: true, connected: false };
  assert.ok(migrateEjp(items, web, state));
  assert.equal(state.connected, false);
  assert.deepEqual(Object.keys(web.pages), ['other.example.org']);
  assert.deepEqual(Object.keys(items), [key]);
  assert.equal(items[key].status, 'Accepted');
  assert.equal(items[key].unseen, true);
  assert.deepEqual(items[key].history, [{ at: 1 }, { at: 2 }]);
  assert.deepEqual(items[key].unlinked.sort(), ['A', 'B']);
});

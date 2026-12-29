// 新接入的平台：ScholarOne 多服务器的站点规则、凭证域名白名单、IOP 阶段表、APS 解析（虚构数据）。
import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { s1SiteOf, parseS1Site, s1Url, s1Pattern, S1_SITE, PERMISSION, UNSUPPORTED_SITES, publisherOfPage, pxpSite, sessionSiteOf } from '../lib/hosts.js';
import { credentialOriginOk } from '../lib/http.js';
import { NATIVE_HOSTS } from '../lib/scan.js';
import { stageOf, hideDuplicates } from '../lib/normalize.js';
import { apsStatus, pxpPage } from '../lib/extract.js';
import { trackStatus } from '../adapters/elsevier.js';
import { IOP_STAGES, iopStatus, parseIopIds } from '../adapters/iop.js';
import { parseApsEntries } from '../adapters/aps.js';

test('ScholarOne 站点：mc 上只写路径，其他服务器带服务器名', () => {
  assert.equal(s1SiteOf('https://mc.manuscriptcentral.com/tii'), 'tii');
  assert.equal(s1SiteOf('https://mc03.manuscriptcentral.com/ieee-jas'), 'mc03/ieee-jas');
  assert.equal(s1SiteOf('https://mc04.manuscriptcentral.com/DUP-JAS?PARAMS=x'), 'mc04/dup-jas');
  assert.equal(s1SiteOf('https://mc03.manuscriptcentral.com/'), null);
  // 新版登录、重设密码页面在 /site/<期刊>/ 下，不能把 site 当成期刊
  assert.equal(s1SiteOf('https://mc03.manuscriptcentral.com/site/ieee-jas/auth/reset-password'), 'mc03/ieee-jas');
  assert.equal(s1SiteOf('https://mc.manuscriptcentral.com/site/t-ase/auth/login'), 't-ase');
  assert.equal(s1SiteOf('https://mc.manuscriptcentral.com/site/'), null);
  assert.equal(s1SiteOf('https://evil.example.com/tii'), null);
  assert.equal(s1Url('tii'), 'https://mc.manuscriptcentral.com/tii');
  assert.equal(s1Url('mc03/ieee-jas'), 'https://mc03.manuscriptcentral.com/ieee-jas');
  assert.equal(s1Pattern('mc03/ieee-jas'), 'https://mc03.manuscriptcentral.com/*');
  assert.equal(s1Pattern('tii'), 'https://mc.manuscriptcentral.com/*');
  assert.ok(S1_SITE.test('mc03/ieee-jas') && S1_SITE.test('t-ase') && !S1_SITE.test('../x'));
});

test('账号页填的站点：路径、整段网址、服务器/路径都能认', () => {
  assert.equal(parseS1Site(' TII '), 'tii');
  assert.equal(parseS1Site('https://mc03.manuscriptcentral.com/ieee-jas'), 'mc03/ieee-jas');
  assert.equal(parseS1Site('mc03.manuscriptcentral.com/ieee-jas'), 'mc03/ieee-jas');
  assert.equal(parseS1Site('mc03/ieee-jas'), 'mc03/ieee-jas');
  assert.equal(parseS1Site('mc/tii'), 'tii');
  assert.equal(parseS1Site('not a site!'), null);
  assert.equal(parseS1Site(''), null);
});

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

test('Elsevier Track：3、4、23 用网站列出的文字，其他状态码统一显示 Review Complete', () => {
  assert.deepEqual([3, 23].map(trackStatus), ['Under Review', 'Under Review']);
  assert.equal(trackStatus(4), 'Required Reviews Complete');
  for (const code of [29, 7, 12, 0]) assert.equal(trackStatus(code), 'Review Complete', String(code));
  for (const code of [4, 29, 7, 12]) assert.equal(stageOf(trackStatus(code), undefined, 'elsevier'), 'deciding');
  assert.equal(trackStatus(), 'Unknown status (?)');
  assert.equal(trackStatus(null), 'Unknown status (?)');
});

test('IOP：稿件号识别、阶段表都能归到统一阶段', () => {
  assert.deepEqual(parseIopIds('JPCM-123456, nano-100200.R1\nhttps://x/?manuscript-id=MLST-100777 JPCM-123456'), ['JPCM-123456', 'NANO-100200', 'MLST-100777']);
  assert.equal(iopStatus({ stage: 0, sub_stage: 0 }), null);
  assert.equal(iopStatus({ stage: 2, sub_stage: 2 }), 'Reviewer agreed to report');
  assert.equal(iopStatus({ stage: 9, sub_stage: 1 }), 'Stage 9.1');
  const want = {
    '1.1': 'editor', '2.1': 'reviewing', '2.2': 'reviewing', '2.3': 'deciding', '3.1': 'revision', '3.2': 'reviewing', '3.3': 'deciding',
    '4.1': 'accepted', '4.2': 'accepted', '5.1': 'accepted', '5.2': 'accepted', '5.3': 'accepted', '5.4': 'accepted', '6.1': 'accepted',
    '7.1': 'rejected', '7.2': 'rejected', '7.3': 'revision', '8.1': 'withdrawn',
  };
  for (const [code, status] of Object.entries(IOP_STAGES)) assert.equal(stageOf(status), want[code], `${code} ${status}`);
});

test('APS：稿件号加作者姓', () => {
  assert.deepEqual(parseApsEntries('LL12345 Smith\nbx10001, van der Waals；XQ20002'), ['LL12345|Smith', 'BX10001|van der Waals']);
  // 备份、恢复时把存好的格式再解析一遍：不能每次多一个「|」；旧版本弄坏的也修好
  assert.deepEqual(parseApsEntries(['LL12345|Smith', 'BX10001|||van der Waals'].join('\n')), ['LL12345|Smith', 'BX10001|van der Waals']);
});

const doc = (body) => parseHTML(`<!doctype html><html><body>${body}</body></html>`).document;

test('APS 结果页：查不到', () => {
  assert.equal(apsStatus(doc('<p>No match found</p><form></form>'), 'u').found, false);
});

test('APS 结果页：刊名可紧跟在标签后的文本里，保留原样的状态和事件', () => {
  for (const [field, journal] of [
    ['<p><strong>Journal:</strong> Physical Review Materials</p>', 'Physical Review Materials'],
    ['<p>Journal: Physical Review Research</p>', 'Physical Review Research'],
    ['<div>Journal:</div><div>PRX Quantum</div>', 'PRX Quantum'],
    ['<span>Journal</span>: <span>Physical Review Accelerators and Beams</span>', 'Physical Review Accelerators and Beams'],
  ]) {
    const p = apsStatus(doc(field + '<dl><dt>Status</dt><dd>Accepted, in production</dd></dl>' +
      '<table><tr><td>2026-12-10</td><td>Accepted</td></tr></table>'), 'u');
    assert.equal(p.journal, journal);
    assert.equal(p.status, 'Accepted, in production');
    assert.deepEqual(p.events, [{ date: '2026-12-10', text: 'Accepted' }]);
  }
});

test('APS 结果页：带日期的事件表（虚构的样式）', () => {
  const p = apsStatus(
    doc(`<dl><dt>Title</dt><dd>A Synthetic Result</dd><dt>Journal</dt><dd>Physical Review Letters</dd></dl>
      <table><tr><th>Date</th><th>Event</th></tr>
      <tr><td>2026-11-20</td><td>Referee report received</td></tr>
      <tr><td>2026-10-02</td><td>Sent to referee</td></tr></table>`),
    'u',
  );
  assert.equal(p.found, true);
  assert.equal(p.title, 'A Synthetic Result');
  assert.equal(p.journal, 'Physical Review Letters');
  assert.deepEqual(p.events.map((e) => e.date), ['2026-11-20', '2026-10-02']);
  assert.equal(p.events[0].text, 'Referee report received');
});

import { scanPage } from '../lib/scan.js';
import { mdpiItem } from '../adapters/mdpi.js';
import { wileyItems } from '../adapters/wiley.js';
import { aipItem } from '../adapters/aip.js';
import { SESSION_SITES, connectionOrigins } from '../lib/hosts.js';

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

test('MDPI：列表接口的一条 → 稿件（虚构数据）', () => {
  const it = mdpiItem({ ms_id: 'sensors-1234567', title: 'A Synthetic Paper', journal: 'Sensors', submission_date: '2026-10-02 08:15:00', status: 'Under review', view_url: 'https://susy.mdpi.com/user/manuscripts/review_info/abc' });
  assert.equal(it.key, 'mdpi:sensors-1234567');
  assert.equal(it.venue, 'Sensors');
  assert.equal(it.status, 'Under review');
  assert.equal(new Date(it.submittedAt).getFullYear(), 2026);
  assert.equal(it.url, 'https://susy.mdpi.com/user/manuscripts/review_info/abc');
  assert.equal(mdpiItem({ ms_id: 'x-1', view_url: 'https://evil.example.com/' }).url, 'https://susy.mdpi.com/user/my_manuscripts/status');
  assert.equal(mdpiItem({}), null);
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

test('Editorial Manager：外层页面跟进 iframe，菜单数字在旁边的 span 里，0 篇的文件夹不跟', () => {
  const outer = scanPage(doc('<iframe src="AuthorMainMenu.aspx?fromLogin=true&isOrcid=false"></iframe>'), 'https://www.editorialmanager.com/xyz/default2.aspx');
  assert.deepEqual(outer.frames, ['https://www.editorialmanager.com/xyz/AuthorMainMenu.aspx']);
  const menu = scanPage(
    doc(`<div><span>Submissions Being Processed</span><span class="count"> &nbsp;(0)</span></div>
      <div><a href="auth_compSubmissions.asp?currentPage=1">Submissions with a Decision</a><span class="count"> &nbsp;(2)</span></div>
      <div><a href="auth_incomplete.asp">Incomplete Submissions</a><span class="count"> (1)</span></div>`),
    'https://www.editorialmanager.com/xyz/AuthorMainMenu.aspx',
  );
  assert.equal(menu.menu, true);
  assert.deepEqual(menu.folders.map((f) => [f.name, f.count]), [['Submissions with a Decision', 2]]);
  const empty = scanPage(doc('<div><span>Submissions Being Processed</span><span class="count">(0)</span></div><div><span>Submissions with a Decision</span><span class="count">(0)</span></div>'), 'https://www.editorialmanager.com/xyz/AuthorMainMenu.aspx');
  assert.equal(empty.menu, true); // 没有稿件也不是「登录过期」
  assert.equal(empty.folders.length, 0);
});

test('Editorial Manager：文件夹页的稿件表', () => {
  const page = scanPage(
    doc(`<table id="datatable"><thead><tr><th>Action</th><th>Manuscript Number</th><th>Title</th><th>Authorship</th><th>Initial Date Submitted</th><th>Status Date</th><th>Current Status</th><th>Date Final Disposition Set</th><th>Final Disposition</th></tr></thead>
      <tbody><tr><td>Action Links</td><td>XYZ-D-26-00001</td><td>A Synthetic Title For Testing</td><td>Corresponding</td><td>Jul 26 2026</td><td>Aug 04 2026</td><td>Completed - Reject</td><td>Aug 04 2026</td><td>Reject</td></tr></tbody></table>`),
    'https://www.editorialmanager.com/xyz/auth_compSubmissions.asp?currentPage=1',
  );
  assert.equal(page.rows.length, 1);
  assert.equal(page.rows[0].id, 'XYZ-D-26-00001');
  assert.equal(page.rows[0].status, 'Completed - Reject');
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

// 结构照 2026-12 真实 cards 接口的返回（草稿那张原样，在审那张按看板截图虚构）
const wileyCard = (o) => ({
  submissionId: 'sub-1', journalId: 'j-advs', manuscriptId: null, sourceSystem: 'rex', modifiedAt: '2026-12-05T04:22:44.142Z',
  title: { format: 'text/markdown', text: 'A Synthetic Paper', variables: [{ name: 'url', type: 'link', value: 'https://submission.wiley.com/submission/submissionBoard/sub-1' }] },
  cardState: { name: 'Draft', status: 'InProgress' },
  metaData: { articleDisplayType: 'Research Article' },
  dates: [{ label: 'Started', dateValue: { text: '{{date}}', variables: [{ name: 'date', type: 'date-time', value: '2026-12-05T04:22:44.142Z' }] } }],
  ...o,
});

test('Wiley：看板卡片 → 稿件，草稿不追踪（虚构数据）', () => {
  const items = wileyItems({
    journalInfoList: [{ journalId: 'j-advs', publicationName: 'Advanced Science' }, { journalId: 'j-lpor', publicationName: 'Laser & Photonics Reviews' }],
    content: [
      wileyCard({}),
      wileyCard({
        submissionId: 'sub-2', journalId: 'j-lpor', manuscriptId: 'lpor.202612345',
        cardState: { name: 'Editor Assignment in Progress', status: 'InProgress' },
        dates: [
          { label: 'Submitted', dateValue: { variables: [{ type: 'date-time', value: '2026-11-20T08:00:00Z' }] } },
          { label: 'Revised', dateValue: { variables: [{ type: 'date-time', value: '2026-12-01T08:00:00Z' }] } },
        ],
      }),
      wileyCard({ submissionId: 'sub-3', manuscriptId: 'advs.1', title: { text: 'x', variables: [{ type: 'link', value: 'https://evil.example.com/' }] }, cardState: { name: 'Submitted', status: 'InProgress' } }),
    ],
  });
  assert.equal(items.length, 2);
  const [lpr, advs] = items;
  assert.equal(lpr.key, 'wiley:sub-2'); // 稿号可能晚出现，键用不变的 submissionId
  assert.equal(lpr.manuscriptId, 'lpor.202612345');
  assert.equal(lpr.venue, 'Laser & Photonics Reviews');
  assert.equal(stageOf(lpr.status), 'editor');
  assert.equal(new Date(lpr.submittedAt).toISOString(), '2026-11-20T08:00:00.000Z');
  assert.equal(lpr.extra.revisedAt, Date.parse('2026-12-01T08:00:00Z'));
  assert.equal(lpr.url, 'https://submission.wiley.com/submission/submissionBoard/sub-1');
  assert.equal(advs.url, 'https://authors.wiley.com/dashboard');
});

test('Wiley 作者帮助里的状态都能归到统一阶段', () => {
  const want = {
    Submitted: 'submitted', 'In Screening': 'submitted', 'Editor Assignment in Progress': 'editor', 'Editor Assigned': 'editor', 'Under Review': 'reviewing',
    'Decision in Progress': 'deciding', 'In Revision': 'revision', Accepted: 'accepted', Rejected: 'rejected', Withdrawn: 'withdrawn', Published: 'accepted',
  };
  for (const [s, st] of Object.entries(want)) assert.equal(stageOf(s), st, s);
});

// 结构照 2026-12 真实的 jap.peerx-press.org 页面（<base> 加相对链接、详情页的 th/td 表格），内容虚构
const pxp = (body) => parseHTML(`<html><head><title>Journal of Applied Physics</title><base href="https://jap.peerx-press.org/"></head><body>${body}</body></html>`).document;
const PXP_URL = 'https://jap.peerx-press.org/cgi-bin/main.plex?form_type=home';

test('AIP：作者主页给出稿件链接和稿件文件夹，不碰投稿、退出等链接', () => {
  const p = pxpPage(pxp(`
    <a href="cgi-bin/main.plex?form_type=submit_ms_check_pending&j_id=13">Submit Manuscript</a>
    <a href="cgi-bin/main.plex?form_type=display_auth_instructions&j_id=13">How to Submit</a>
    <a href="cgi-bin/main.plex?form_type=browse_mss&j_id=13&ms_id_key=k1">Live Manuscripts (1)</a>
    <a href="cgi-bin/main.plex?form_type=view_ms&j_id=13&ms_id=101&ms_rev_no=0&ms_id_key=k2"># JAP26-AR-00001 - A Synthetic Paper</a>
    <a href="cgi-bin/main.plex?form_type=view_ms&j_id=13&ms_id=101&ms_rev_no=0&ms_id_key=k3">again</a>
    <a href="/cgi-bin/main.plex?form_type=logout">Log Out</a>
    <a href="cgi-bin/main.plex?form_type=prod_status">Check Production Status of Accepted Manuscripts</a>
    <a href="cgi-bin/main.plex?form_type=browse_submitted&j_id=13">Submitted Manuscripts (2)</a>
    <a href="cgi-bin/main.plex?form_type=delete_ms&j_id=13">Delete Manuscripts</a>
    <a href="https://evil.example.com/cgi-bin/main.plex?form_type=view_ms&ms_id=999">Other Manuscripts</a>
    <a href="?form_type=view_ms&ms_id=102">relative to base</a>
    <a href="cgi-bin/main.plex?form_type=archive_mss&j_id=13">Archive Manuscripts</a>
    <a href="cgi-bin/main.plex?form_type=ms_actions&ms_id=101">Manuscripts actions</a>
    <a href="cgi-bin/main.plex?form_type=ms_actions&ms_id=">Manuscripts actions (empty id)</a>`), PXP_URL);
  assert.equal(p.login, false);
  assert.equal(p.signedIn, true);
  assert.equal(p.journal, 'Journal of Applied Physics');
  // 别的网站的链接、<base> 指向网站根时不在 main.plex 下的相对链接都不跟
  assert.deepEqual(p.manuscripts, [{ msId: '101', url: 'https://jap.peerx-press.org/cgi-bin/main.plex?form_type=view_ms&j_id=13&ms_id=101&ms_rev_no=0&ms_id_key=k2' }]);
  assert.deepEqual(p.folders, ['https://jap.peerx-press.org/cgi-bin/main.plex?form_type=browse_mss&j_id=13&ms_id_key=k1', 'https://jap.peerx-press.org/cgi-bin/main.plex?form_type=browse_submitted&j_id=13']);
  assert.equal(p.detail, null);
  const login = pxpPage(pxp('<form><input name="login"><input type="password" name="password"></form>'), PXP_URL);
  assert.equal(login.login, true);
  assert.equal(login.signedIn, false);
  // 没有 <base> 时，?form_type=… 相对于当前的 main.plex
  const noBase = pxpPage(parseHTML('<html><body><a href="?form_type=view_ms&ms_id=7">x</a></body></html>').document, PXP_URL);
  assert.deepEqual(noBase.manuscripts.map((m) => m.msId), ['7']);
});

const pxpDetail = (extra = '') => pxp(`<table>
  <tr><th>Manuscript #</th><td>JAP26-AR-00001&nbsp;</td></tr>
  <tr><th>Journal</th><td>Journal of Applied Physics</td></tr>
  <tr><th>Current Revision #</th><td>1</td></tr>
  <tr><th>Submission Date</th><td>04-Dec-2026  23:50:30&nbsp;<strong>Days Since Original Submission: 3</strong></td></tr>
  <tr><th><a href="cgi-bin/main.plex?form_type=status_details&ms_id=101">Current Stage</a></th><td>Under Review &nbsp;<b><font>Days in Folder: 2</font></b></td></tr>
  <tr><th>Title</th><td><b>Days</b> of <b>k</b>-space</td></tr></table>${extra}`);

test('AIP：稿件详情页 → 稿件，草稿不追踪', () => {
  const d = pxpPage(pxpDetail(), PXP_URL).detail;
  assert.deepEqual(d, { id: 'JAP26-AR-00001', title: 'Days of k-space', journal: 'Journal of Applied Physics', status: 'Under Review', submitted: '04-Dec-2026 23:50:30', revision: '1', draft: false });
  const it = aipItem(d, 'jap.peerx-press.org', 'Journal of Applied Physics');
  assert.equal(it.key, 'aip:JAP26-AR-00001');
  assert.equal(it.venue, 'Journal of Applied Physics');
  assert.equal(new Date(it.submittedAt).getDate(), 4);
  assert.equal(it.url, PXP_URL);
  assert.equal(stageOf(it.status), 'reviewing');
  const draft = pxpPage(pxpDetail('<a href="cgi-bin/main.plex?form_type=continue_halted_submission&ms_id=101">Continue Partial Submission</a>'), PXP_URL).detail;
  assert.equal(draft.draft, true);
  assert.equal(aipItem(draft, 'jap.peerx-press.org'), null);
  // 不是草稿却没有稿件号：报改版，不静默丢掉
  assert.throws(() => aipItem({ ...d, id: null }, 'jap.peerx-press.org'), (e) => e.code === 'parse-error');
  // 列头表（<th>Title</th><th>…</th>）不算字段
  const withHeader = pxpPage(pxp(`<table><tr><th>Title</th><th>Status</th></tr></table>${pxpDetail().body.innerHTML}`), PXP_URL).detail;
  assert.equal(withHeader.title, 'Days of k-space');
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

test('ScholarOne 站点名：有长度上限，不接受对象的保留名', () => {
  assert.equal(parseS1Site('__proto__'), null);
  assert.equal(parseS1Site('constructor'), null);
  assert.equal(parseS1Site('a'.repeat(65)), null);
  assert.equal(parseS1Site(`mc${'1'.repeat(5)}/x`), null);
  assert.equal(parseS1Site('mc04/abc'), 'mc04/abc');
});

test('Science 已接入，不再提示暂不支持', () => {
  const host = 'cts.sciencemag.org';
  assert.ok(!UNSUPPORTED_SITES.some((s) => s.host.test(host)));
  assert.ok(NATIVE_HOSTS.test(host));
  assert.equal(sessionSiteOf(`https://${host}/`), 'science');
});

test('Editorial Manager 页面识别出版社：只认出版社自己的网站，认不准就不猜', () => {
  assert.equal(publisherOfPage('<a href="https://www.elsevier.com/legal">Terms</a>'), 'elsevier');
  assert.equal(publisherOfPage('<img src="https://media.springernature.com/logo.png">'), 'springer-nature');
  assert.equal(publisherOfPage('<a href="https://www.biomedcentral.com/">BMC</a>'), 'springer-nature');
  assert.equal(publisherOfPage('<a href="https://www.ariessys.com/">Aries</a> <p>Elsevier</p>'), null); // 只是文字、Aries 链接
  assert.equal(publisherOfPage('<a href="https://www.elsevier.com/">x</a><a href="https://link.springer.com/">y</a>'), null);
  assert.equal(publisherOfPage('<a href="https://notelsevier.com.evil.org/">x</a>'), null);
  assert.equal(publisherOfPage('<a href="https://elsevier.com.evil.org/">x</a>'), null);
  assert.equal(publisherOfPage('<a href="https://www.nature.com-proxy.edu/">x</a>'), null);
  assert.equal(publisherOfPage('<a href="https://www.elsevier.com">x</a>'), 'elsevier');
  assert.equal(publisherOfPage(''), null);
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

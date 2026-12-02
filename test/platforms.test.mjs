// 新接入的平台：ScholarOne 多服务器的站点规则、凭证域名白名单、IOP 阶段表、APS 解析（虚构数据）。
import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { s1SiteOf, parseS1Site, s1Url, s1Pattern, s1NeedsGrant, S1_SITE, PERMISSION } from '../lib/hosts.js';
import { credentialOriginOk } from '../lib/http.js';
import { NATIVE_HOSTS } from '../lib/scan.js';
import { stageOf, hideDuplicates } from '../lib/normalize.js';
import { apsStatus } from '../lib/extract.js';
import { IOP_STAGES, iopStatus, parseIopIds } from '../adapters/iop.js';
import { parseApsEntries } from '../adapters/aps.js';

test('ScholarOne 站点：mc 上只写路径，其他服务器带服务器名', () => {
  assert.equal(s1SiteOf('https://mc.manuscriptcentral.com/tii'), 'tii');
  assert.equal(s1SiteOf('https://mc03.manuscriptcentral.com/ieee-jas'), 'mc03/ieee-jas');
  assert.equal(s1SiteOf('https://mc04.manuscriptcentral.com/DUP-JAS?PARAMS=x'), 'mc04/dup-jas');
  assert.equal(s1SiteOf('https://mc03.manuscriptcentral.com/'), null);
  assert.equal(s1SiteOf('https://evil.example.com/tii'), null);
  assert.equal(s1Url('tii'), 'https://mc.manuscriptcentral.com/tii');
  assert.equal(s1Url('mc03/ieee-jas'), 'https://mc03.manuscriptcentral.com/ieee-jas');
  assert.equal(s1Pattern('mc03/ieee-jas'), 'https://mc03.manuscriptcentral.com/*');
  assert.equal(s1NeedsGrant('tii'), false);
  assert.equal(s1NeedsGrant('mc03/ieee-jas'), true);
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
});

const doc = (body) => parseHTML(`<!doctype html><html><body>${body}</body></html>`).document;

test('APS 结果页：查不到', () => {
  assert.equal(apsStatus(doc('<p>No match found</p><form></form>'), 'u').found, false);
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

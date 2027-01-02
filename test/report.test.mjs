import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { pageSummary, pagesSummary, buildReport, sendReport, scrub, shape, pagePlatform, submissionUrl } from '../lib/report.js';

test('脱敏：去掉邮箱、稿件号、令牌和网址参数值，保留日期、状态码和期刊名', () => {
  const t = scrub('Sensors: jane@uni.edu JPCM-123456.R1 LL12345 on 2026-12-08 HTTP 403 https://mc.manuscriptcentral.com/tii?PARAMS=xik_abc&x=1#a ' + 'a'.repeat(40));
  assert.doesNotMatch(t, /jane|123456|12345\b|xik_abc|aaaaaaaa/);
  assert.match(t, /Sensors: <email> AAAA-999999\.A9 AA99999 on 2026-12-08 HTTP 403 https:\/\/mc\.manuscriptcentral\.com\/tii\?PARAMS&x <token>/);
  assert.equal(shape('TII-25-1234 稿件'), 'AAA-99-9999 字字');
});

test('页面骨架：留结构、表头和状态词，标题、姓名、稿件号只留形状，重复行折叠', () => {
  const rows = Array.from({ length: 8 }, (_, i) => `<tr class="r"><td>LL1234${i}</td><td>A very long manuscript title about secret things ${i}</td><td>Jane Doe</td><td>Under Review</td></tr>`).join('');
  const { document } = parseHTML(`<html><body><script>var token="secret"</script><table id="ms" class="grid"><tr><th>Manuscript ID</th><th>Title</th><th>Status</th></tr>${rows}</table><a href="/detail?id=LL12340&token=zzz">LL12340</a></body></html>`);
  const p = pageSummary(document, 'https://journals.aps.org/list?user=jane@x.org');
  assert.equal(p.url, 'https://journals.aps.org/list?user');
  assert.equal(p.rows, 9);
  assert.match(p.outline, /th "Manuscript ID"/);
  assert.match(p.outline, /td "Under Review"/);
  assert.match(p.outline, /td ~AA99999/);
  assert.match(p.outline, /td ~\(\d+\)/);
  assert.match(p.outline, /td ~Aaaa Aaa/);
  assert.match(p.outline, /… 5 more/);
  assert.match(p.outline, /a\[href=\/detail\?id&token\]/);
  assert.doesNotMatch(p.outline, /secret|Jane|LL1234|zzz|title about/);
});

test('弹窗反馈未入库稿件时隐藏短编号、链接参数及按钮和标签内的姓名与标题', async () => {
  globalThis.chrome = { runtime: { getManifest: () => ({ version: '1' }) }, storage: { local: { get: async () => ({}) } } };
  const url = 'https://app.scholasticahq.com/my-manuscripts/42?token=hidden';
  const { document } = parseHTML('<html><body><button>Alex Example</button><label>Untracked title</label>' +
    '<div role="button"><span>Review by Alex</span></div><label><b>Accepted trial</b></label>' +
    '<legend>Revision for Demo 123456</legend><div role="tab">Revision for Demo 1234567</div>' +
    '<span role="columnheader">Status</span>' +
    '<a href="/manuscripts/84?code=private">Open</a><a href="https://example.org/ms/XY-77">Next</a>' +
    '<a href="javascript:openPaper(86)">More</a><table><tr><th>Manuscript ID</th><td>Under Review</td></tr></table></body></html>');
  const page = pageSummary(document, url);
  const state = { settings: {}, adapters: [], platforms: {}, items: {} };
  const { pages: [entry] } = await buildReport(state, [page], { from: 'popup', url });
  assert.doesNotMatch(JSON.stringify(entry), /Alex|Untracked|Accepted trial|Revision for Demo|\/42|\/84|XY-77|86|hidden|private/);
  assert.equal(entry.platform, 'scholastica');
  assert.equal(entry.url, 'https://app.scholasticahq.com/my-manuscripts/99?token');
  assert.match(entry.outline, /button ~Aaaa Aaaaaaa\s+label ~Aaaaaaaaa aaaaa/);
  assert.match(entry.outline, /div\[role=button\]\s+span ~Aaaaaa aa Aaaa\s+label\s+b ~Aaaaaaaa aaaaa/);
  assert.match(entry.outline, /legend ~Aaaaaaaa aaa Aaaa 999999\s+div\[role=tab\] ~\(25\)/);
  assert.match(entry.outline, /span\[role=columnheader\] "Status"/);
  assert.match(entry.outline, /a\[href=\/manuscripts\/99\?code\]/);
  assert.match(entry.outline, /th "Manuscript ID"\s+td "Under Review"/);
  assert.equal(pageSummary(document, '/my-manuscripts/42').url, '/my-manuscripts/99');
});

test('多个框架共用长度上限', () => {
  const big = '<html><body>' + Array.from({ length: 3000 }, (_, i) => `<div class="c${i}">x</div>`).join('') + '</body></html>';
  const frames = Array.from({ length: 10 }, () => ({ html: big, url: 'https://a.org/' }));
  const pages = pagesSummary(frames, (h) => parseHTML(h).document);
  assert.ok(pages.reduce((n, p) => n + p.outline.length, 0) < 160000);
  assert.ok(pages.length < 10);
});

test('完整报告：平台错误、日志（含调用栈）、稿件状态记录可用于排查，但不含账号和稿件内容', async () => {
  const store = { logs: [
    { at: 1, source: 'MDPI', level: 'info', msg: '开始查询（定时）␞Starting check (定时)' },
    { at: 2, source: 'MDPI', level: 'error', msg: 'Failed (error): jcm-4360823 not found for jane@uni.edu', stack: 'TypeError: x is undefined\n at run (adapters/mdpi.js:42:7)' },
  ] };
  globalThis.chrome = { runtime: { getManifest: () => ({ version: '9.9' }) }, storage: { local: { get: async () => store } }, alarms: { getAll: async () => [{ name: 'tick', scheduledTime: 5, periodInMinutes: 10 }] } };
  const item = { key: 'mdpi:jcm-4360823', platform: 'mdpi', venue: 'JCM', manuscriptId: 'jcm-4360823', title: 'Secret title', people: 'Jane Doe', url: 'https://susy.mdpi.com/x?token=1', status: 'Pending major revision', history: [{ at: 1, status: 'Under review', initial: true }, { at: 2, status: 'Pending major revision', from: 'Under review' }] };
  const { at, ...r } = await buildReport({
    settings: { interval: 60, notify: true, scholaroneSites: ['mc.manuscriptcentral.com/tii'] },
    adapters: [{ id: 'mdpi' }, { id: 'iop' }],
    platforms: { mdpi: { status: 'error', message: 'HTTP 500 for jcm-4360823', lastRunAt: 3 }, iop: { status: 'disabled' } },
    creds: { creds: { mdpi: { username: 'jane@uni.edu', savedAt: 1, source: 'manual' } }, trackCounts: {} },
    items: { [item.key]: { ...item, accountLabel: 'jane@uni.edu' } }, web: [],
  });
  const json = JSON.stringify(r);
  assert.doesNotMatch(json, /4360823|jane|Jane|Secret title|token=1|username|accountLabel/);
  assert.deepEqual(Object.keys(r.platforms), ['mdpi']);
  assert.equal(r.platforms.mdpi.message, 'HTTP 500 for aaa-9999999');
  assert.equal(r.manuscripts[0].idShape, 'aaa-9999999');
  assert.match(r.manuscripts[0].id, /^[0-9a-f]{8}$/);
  assert.equal(r.manuscripts[0].stage, 'revision');
  assert.equal(r.manuscripts[0].history.length, 2);
  assert.match(r.logs[1].stack, /adapters\/mdpi\.js:42/);
  assert.equal(r.connections.accounts.mdpi.source, 'manual');
  assert.equal(r.schedule[0].name, 'tick');
});

test('Wiley 完整诊断保留隐藏卡片的来源系统和粗状态，不带卡片私有字段', async () => {
  globalThis.chrome = { runtime: { getManifest: () => ({ version: '1' }) }, storage: { local: { get: async () => ({}) } } };
  const { wileyItems } = await import('../adapters/wiley.js');
  const venue = 'Synthetic Journal', manuscriptId = 'EX-7', title = 'Confidential study';
  const [w] = wileyItems({
    journalInfoList: [{ journalId: 'j', publicationName: venue }],
    content: [{ journalId: 'j', submissionId: 'private-key', manuscriptId, sourceSystem: 'rex', title: { text: title },
      cardState: { name: 'Submitted', status: 'InProgress' }, metaData: { articleDisplayType: 'private-type' } }],
  });
  const items = {
    w, s: { platform: 'scholarone', venue, manuscriptId, status: 'Major Revision', extra: w.extra },
    bad: { platform: 'wiley', status: 'Submitted', extra: { source: title, coarse: manuscriptId } },
  };
  const state = { settings: {}, adapters: [], platforms: {}, items };
  const { manuscripts } = await buildReport(state);
  const [card, s1] = manuscripts;
  assert.deepEqual([card.sourceSystem, card.cardState], ['rex', { status: 'InProgress' }]);
  assert.equal(card.hidden, true);
  assert.equal(card.status, 'Submitted');
  assert.equal(s1.stage, 'revision');
  assert.doesNotMatch(JSON.stringify(manuscripts), /Confidential|EX-7|private/);
  const limited = await buildReport(state, [], { focus: 'w', include: false });
  for (const row of [s1, limited.manuscripts[0]]) {
    assert.ok(!('sourceSystem' in row) && !('cardState' in row));
  }
});

test('Elsevier 诊断只保留三项审稿人数，含数字字符串和带加号的下限', async () => {
  globalThis.chrome = { runtime: { getManifest: () => ({ version: '1' }) }, storage: { local: { get: async () => ({}) } } };
  const item = (reviewSummary) => ({ platform: 'elsevier', status: 'Under Review', extra: { reviewSummary } });
  const counts = { ReviewsCompleted: 0, ReviewInvitationsAccepted: 2, ReviewInvitationsSent: '2+' };
  const items = {
    a: item({ ...counts, other: '3+' }),
    b: item({ ReviewsCompleted: '0', ReviewInvitationsAccepted: '12+', ReviewInvitationsSent: '2+ private' }),
    c: item({ ReviewsCompleted: 'name@example.org', ReviewInvitationsAccepted: ['2+'], ReviewInvitationsSent: '2++' }),
  };
  const report = await buildReport({ settings: {}, adapters: [], platforms: {}, items });
  assert.deepEqual(report.manuscripts.map((m) => m.review), [counts, { ReviewsCompleted: '0', ReviewInvitationsAccepted: '12+' }, {}]);
});

test('只有查询成功且零篇才标 empty，弹窗页面的表格行数不代表稿件数', async () => {
  globalThis.chrome = { runtime: { getManifest: () => ({ version: '9.9' }) }, storage: { local: { get: async () => ({}) } } };
  const platforms = { scholarone: { status: 'ok', count: 0 }, mdpi: { status: 'ok', count: 2 }, aps: { status: 'error', count: 0 } };
  const state = { settings: {}, items: {}, adapters: Object.keys(platforms).map((id) => ({ id })), platforms };
  const r = await buildReport(state, [{ url: 'https://mc.manuscriptcentral.com/demo', rows: 0 }], { from: 'popup' });
  assert.equal(r.platforms.scholarone.code, 'empty');
  assert.ok(!('code' in r.platforms.mdpi));
  assert.ok(!('code' in r.platforms.aps));
  assert.equal(r.pages[0].platform, 'scholarone');
  assert.ok(!('code' in r.pages[0]));
});

test('平台恢复成功后，旧失败记录不影响当前查询的诊断代码', async () => {
  const failure = { at: 1, outline: 'section' };
  globalThis.chrome = { runtime: { getManifest: () => ({ version: '9.9' }) },
    storage: { local: { get: async () => ({ 'state:science': { failure } }) } } };
  const science = { status: 'ok', count: 2, lastOkAt: 2 };
  const state = { settings: {}, items: {}, adapters: [{ id: 'science' }], platforms: { science } };
  const r = await buildReport(state);
  assert.deepEqual(r.platforms.science.failure, failure);
  assert.ok(!('code' in r.platforms.science));
  science.count = 0;
  assert.equal((await buildReport(state)).platforms.science.code, 'empty');
});

test('反馈页与失败页无关时，完整报告仍带平台诊断，二次脱敏且不带其他私有状态', async () => {
  const outline = 'section\n  Secret title Jane Doe jane@example.org https://example.org/?token=private';
  const failure = { at: 5, form: 'home', actual: 'home', reason: 'no-author-or-sign-in', outline, html: 'private' };
  const stored = {
    'state:aip': { sites: { 'demo.msubmit.net': { failure, connectHost: 'private' }, 'other.msubmit.net': {} } },
    'state:easychair': { failure: { ...failure, page: 'overview' }, unrelated: 'private' },
    'state:science': { failure: { at: 7, outline, html: 'private' }, token: 'private' },
    'state:snapp': { dashboardFailure: { at: 6, count: 14, parsed: 13, missed: 1, outline: '',
      samples: [{ title: true, status: false, outline, target: 'private' }] }, rejected: 'private' },
  };
  globalThis.chrome = { runtime: { getManifest: () => ({ version: '9.9' }) },
    storage: { local: { get: async (keys) => Object.fromEntries(keys.map((k) => [k, stored[k]])) } } };
  const state = {
    settings: {}, adapters: [{ id: 'aip' }, { id: 'snapp' }, { id: 'easychair' }, { id: 'science' }],
    platforms: { aip: { status: 'parse-error' }, snapp: { status: 'partial' }, easychair: { status: 'parse-error' }, science: { status: 'parse-error' } },
    items: { x: { platform: 'snapp', title: 'Secret title', people: [{ name: 'Jane Doe' }], status: 'Under Review' } },
  };
  const r = await buildReport(state);
  for (const id of ['aip', 'snapp', 'easychair', 'science']) assert.equal(r.platforms[id].code, 'unrecognized');
  const [ejp] = r.platforms.aip.failures;
  assert.deepEqual([ejp.site, ejp.form, ejp.reason], ['demo.msubmit.net', 'home', 'no-author-or-sign-in']);
  assert.match(ejp.outline, /section[\s\S]*<email>/);
  const { count, parsed, samples: [sample] } = r.platforms.snapp.dashboardFailure;
  assert.deepEqual([count, parsed, sample.title, sample.status], [14, 13, true, false]);
  assert.equal(sample.outline, ejp.outline);
  assert.deepEqual(r.platforms.easychair.failure, { at: 5, page: 'overview', reason: failure.reason, outline: ejp.outline });
  assert.deepEqual(r.platforms.science.failure, { at: 7, outline: ejp.outline });
  assert.doesNotMatch(JSON.stringify(r), /secret title|jane|private|other\.msubmit/i);
  assert.deepEqual((await buildReport(state, [], { include: false })).platforms, {});
});

test('PNAS 详情：报告再次筛选失败表头，不透传本地记录里的隐私文本', async () => {
  const failure = { form: 'status_details', actual: 'status_details', reason: 'missing-detail-status', outline: 'table',
    labels: ['Current Step', 'Jane Doe', 'jane@example.org', 'EX-1234', 'Synthetic Study', ...Array(40).fill('Title')] };
  const sites = { 'www.pnascentral.org': { failure } };
  globalThis.chrome = { runtime: { getManifest: () => ({ version: '9.9' }) },
    storage: { local: { get: async () => ({ 'state:aip': { sites } }) } } };
  const state = { settings: {}, items: {}, adapters: [{ id: 'aip' }], platforms: { aip: { status: 'parse-error' } } };
  const [entry] = (await buildReport(state)).platforms.aip.failures;
  assert.deepEqual(entry.labels, ['Current Step', ...Array(4).fill('[text]'), ...Array(35).fill('Title')]);
});

test('报告的 HTTP 错误无需解析响应体', async () => {
  globalThis.fetch = async () => new Response('Too large', { status: 413 });
  await assert.rejects(sendReport({}), { status: 413 });
});

test('反馈回执只接受正整数 Issue 号', async () => {
  const receipt = { id: '20261221-abcdef', key: 'fake' };
  for (const issue of [undefined, null, 0, -1, 1.5, '84', true, 84]) {
    globalThis.fetch = async () => Response.json({ ...receipt, issue });
    assert.deepEqual(await sendReport({}), issue === 84 ? { ...receipt, issue } : receipt);
  }
});

test('反馈网站按所在页面识别，申请支持网址不带凭据、查询和片段', () => {
  for (const [host, id] of Object.entries({
    'rp.tandfonline.com': 'tandf', 'advances-submit.agu.org': 'aip', 'demo.msubmit.net': 'aip', 'x.demo.msubmit.net': 'web', 'mc03.manuscriptcentral.com': 'scholarone',
    'track.authorhub.elsevier.com': 'elsevier', 'www.editorialmanager.com': 'web', 'openreview.net': 'openreview', 'easychair.org': 'easychair',
    'authors.wiley.com.example.org': 'web', 'acsparagonplus.acs.org': 'acs', 'css.paperplaza.net': 'css',
  })) assert.equal(pagePlatform('https://' + host + '/dashboard'), id);
  assert.equal(submissionUrl('https://u:p@domain.org/path?secret=1#hash'), 'https://domain.org/path');
  assert.equal(submissionUrl('file:///private'), '');
});

test('反馈指定原稿，区分修订版并只传同刊后续投稿分数，精简报告只留选中稿件四项', async () => {
  const secret = 'Confidential title (mock)';
  const status = 'Under Review';
  const history = Array.from({ length: 22 }, (_, at) => ({ at, status }));
  const it = { title: secret, venue: 'Journal', platform: 'scholarone', history, status, submittedAt: 50 };
  const items = {
    original: { ...it, manuscriptId: 'X-123', status: 'Major Revision', people: [{ name: 'Jane Doe' }] },
    revision: { ...it, manuscriptId: 'X-123.R1', submittedAt: 60 },
    other: { ...it, venue: 'Elsewhere', submittedAt: 70 },
    earlier: { ...it, submittedAt: 10, manualEnd: { stage: 'expired', at: 22, status } },
    noTitle: { ...it, submittedAt: 80, title: '' },
  };
  const logs = [{ msg: secret + ' Jane Doe X-123 a@b.org', source: 'web' }];
  globalThis.chrome = { runtime: { getManifest: () => ({ version: '1.0' }) }, storage: { local: { get: async () => ({ logs }) } } };
  const state = { items, settings: {}, platforms: {}, adapters: [] };
  const pages = [{ url: 'https://mc.manuscriptcentral.com/demo?session=abc123', outline: secret }];
  const r = await buildReport(state, pages, { from: 'popup', shown: { reviewing: 1 }, focus: 'original' });
  const [a, b, c, d] = r.manuscripts;
  assert.equal(r.focus, a.id);
  assert.notEqual(a.id, b.id);
  assert.equal(a.relation, 'revision');
  assert.equal(a.supersededBy, b.id);
  assert.deepEqual(d.manualEnd, { stage: 'expired', at: 22 });
  assert.deepEqual(a.candidates, [{ id: b.id, score: 1 }]);
  assert.equal(a.history.length, 20);
  assert.equal(b.history.length, 6);
  assert.equal(r.here, 'mc.manuscriptcentral.com');
  assert.deepEqual(r.shown, { reviewing: 1 });
  assert.doesNotMatch(JSON.stringify(r), /Confidential|Jane Doe|X-123|a@b|abc123|original/);
  assert.match(c.id, /^[a-f0-9]{8}$/);
  const limited = await buildReport(state, pages, { from: 'item', focus: 'other', include: false });
  assert.equal(limited.focus, c.id);
  assert.deepEqual(limited.manuscripts, [{ id: c.id, platform: 'scholarone', venue: 'Elsewhere', status }]);
  assert.deepEqual(Object.keys(limited).sort(), ['browser','focus','from','manuscripts','os','platforms','schema','uiLang','version']);
});

test('反馈报告对分刊错误和刊名同样脱敏，保留诊断状态，不修改面板数据', async () => {
  globalThis.chrome = { runtime: { getManifest: () => ({ version: '1' }) }, storage: { local: { get: async () => ({}) } } };
  const site = 'demo.msubmit.net', journal = 'Demo Journal · Secret Title';
  const message = 'HTTP 500 for AB-7 jane@example.org https://example.org/?key=private';
  const aip = { journals: [journal], sites: [[site, journal]], expired: [journal], rejected: [],
    checks: { [site]: { journal, site, message, status: 'error', lastRunAt: 7 } } };
  const state = { settings: {}, adapters: [], platforms: {}, sessions: { aip, mdpi: null },
    items: { a: { platform: 'aip', status: 'Submitted', title: 'Secret Title', manuscriptId: 'AB-7' } } };
  const { connections } = await buildReport(state);
  assert.doesNotMatch(JSON.stringify(connections), /Secret Title|AB-7|jane|private/);
  const check = connections.sessions.aip.checks[site];
  assert.match(check.message, /HTTP 500/);
  assert.match(check.journal, /Demo Journal/);
  assert.equal(check.status, 'error');
  assert.equal(aip.checks[site].message, message);
  assert.equal(aip.sites[0][1], journal);
});

test('暂停追踪后反馈仍隐去页面和旧日志中出现的标题与短稿号', async () => {
  const removedItems = [{ title: 'Paused Paper', manuscriptId: 'EX-7' }];
  const logs = [{ source: 'Tracker', msg: 'Paused Paper EX-7' }];
  globalThis.chrome = { runtime: { getManifest: () => ({ version: '1' }) }, storage: { local: { get: async () => ({ logs }) } } };
  const state = { items: {}, removedItems, settings: {}, adapters: [], platforms: {} };
  const report = await buildReport(state, [{ outline: 'Paused%20Paper EX-7' }]);
  assert.doesNotMatch(JSON.stringify(report), /Paused|EX-7/);
  assert.deepEqual(report.manuscripts, []);
});

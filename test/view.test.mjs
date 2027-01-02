import test from 'node:test';
import assert from 'node:assert/strict';
import { abbrOf, journalKey, groupByJournal, prepareItems, changedAt, problems, FILTERS, ENDED_FILTERS, FAMILIES, ACCOUNT_LABEL, accountName, showInPopup, reviewRows, familyOf, familyOfItem, familyById, familyOfPage, familyOfS1, PLATFORM_NAME, FAMILY_CHOICES, makeS1Clues, needsYou, ADD_GROUPS, ADD_GUIDES, storeOf, STORE_REVIEW } from '../lib/view.js';
import { STAGES } from '../lib/normalize.js';
import { getLang, setLang, L, B, loc, pair, mapB, prefixB } from '../lib/i18n.js';
import { journalList, problemHtml } from '../ui/common.js';

const D = 86400000;
const now = Date.now();

test('审稿追踪跨刊按本地截止日排序，今晚到期仍是 0 天，邀请放最后', (t) => {
  const lang = getLang();
  t.after(() => setLang(lang));
  const task = (d, id) => ({ id, due: +new Date(2027, 2, d), invited: false });
  const sites = {
    a: { tasks: [{ invited: true, due: null, id: 'CYB-E-26-1011' }, task(17, 'T-ASE-26-0456'), task(13)] },
    b: { tasks: [task(18), task(14), task(16), task(10, 'TII-26-1234.R1'), task(15)] },
  };
  const rows = () => reviewRows(sites, +new Date(2027, 2, 14, 23, 59));
  setLang('zh');
  assert.deepEqual(rows().map((r) => r.label), ['逾期 4 天', '逾期 1 天', '还剩 0 天', '还剩 1 天', '还剩 2 天', '还剩 3 天', '还剩 4 天', '待回复']);
  assert.deepEqual(rows().filter((r) => r.overdue).map((r) => r.due), [task(10).due, task(13).due]);
  assert.deepEqual(rows().filter((r) => r.soon).map((r) => r.due), [14, 15, 16, 17].map((d) => task(d).due));
  assert.deepEqual(rows().map((r) => r.abbr), ['TII', null, null, null, null, 'T-ASE', null, 'TCYB']);
  setLang('en');
  assert.deepEqual(rows().map((r) => r.label), ['4 days overdue', '1 day overdue', '0 days left', '1 day left', '2 days left', '3 days left', '4 days left', 'Invited']);
});

test('审稿同号按期刊站点区分，只有同刊的经典 EM 和 Reviewer Hub 取最新结果', () => {
  const task = (journal, url) => ({ id: 'MS-2026-001', journal, url, invited: true, due: null });
  const alpha = task('Journal', 'https://mc.manuscriptcentral.com/alpha');
  const beta = task('Journal', 'https://mc.manuscriptcentral.com/beta');
  const em = task('Alpha Journal', 'https://www.editorialmanager.com/alpha/Reviewer_NewInvitations.aspx');
  const hub = task('Alpha', 'https://www.editorialmanager.com/ALPHA/reviewer_current.asp');
  const other = task('Alpha Journal', 'https://www.editorialmanager.com/beta/reviewer_current.asp');
  const sites = {
    alpha: { at: 10, tasks: [alpha] }, beta: { at: 9, tasks: [beta] },
    'editorialmanager.com/alpha': { at: 7, tasks: [em] },
    'reviewerhub.elsevier.com': { at: 8, tasks: [hub, other] },
  };
  const urls = () => reviewRows(sites).map(t => t.url);
  assert.deepEqual(urls(), [alpha.url, beta.url, hub.url, other.url]);
  sites['editorialmanager.com/alpha'].at = 11;
  assert.deepEqual(urls(), [em.url, alpha.url, beta.url, other.url]);
});

test('Reviewer Hub 没有分刊链接时，同号不同刊都保留，同刊全名与经典 EM 唯一对应才合并', () => {
  const url = 'https://reviewerhub.elsevier.com/reviewer/reviews/in-progress';
  const task = journal => ({ id: 'MS-2026-001', journal, url, invited: false, due: now });
  const sites = {
    'reviewerhub.elsevier.com': { at: 5, tasks: [task('Alpha Journal'), task('Beta Journal')] },
    'editorialmanager.com/a': { at: 4, tasks: [{ ...task('Alpha Journal'), url: 'https://www.editorialmanager.com/a/reviewer_current.asp' }] },
  };
  assert.deepEqual(reviewRows(sites).map(t => t.journal), ['Alpha Journal', 'Beta Journal']);
  sites['editorialmanager.com/b'] = { at: 3, tasks: [{ ...task('Alpha Journal'), url: 'https://www.editorialmanager.com/b/reviewer_current.asp' }] };
  assert.equal(reviewRows(sites).length, 4);
});

test('最近变化仅使用最后一次非初始记录的网站日期，缺失时回退到本地变化时间', () => {
  const history = [{ at: 300, siteAt: 200 }, { at: 400, initial: true }];
  assert.equal(changedAt({ history, lastChangedAt: 300 }), 200);
  history.push({ at: 500 });
  assert.equal(changedAt({ history, lastChangedAt: 501 }), 501);
});

test('从稿件号取期刊缩写', () => {
  assert.equal(abbrOf('TII-26-0412'), 'TII');
  assert.equal(abbrOf('T-ASE-2026-0931'), 'T-ASE');
  assert.equal(abbrOf('TMM-2026-01234.R1'), 'TMM');
  assert.equal(abbrOf('MM-2026-01234'), 'TMM');
  assert.equal(abbrOf('CYB-E-2026-01-0123'), 'TCYB');
  assert.equal(abbrOf('JPROCONT-D-26-00123'), 'JPROCONT');
  assert.equal(abbrOf('26-0001'), null);
  assert.equal(abbrOf('0786'), null);
  assert.equal(abbrOf(''), null);
});

test('期刊简称按用户自定、内置刊名、稿号前缀的顺序选取', () => {
  const name = 'Journal of Software: Evolution and Process';
  const group = (venue, custom) => groupByJournal([{ venue, manuscriptId: 'SMR-2026-1234' }], custom)[0];
  assert.equal(group('Engineering Applications of Artificial Intelligence').abbr, 'EAAI');
  assert.equal(group(name).abbr, 'JSEP');
  assert.equal(group('Journal of Software Evolution & Process').abbr, 'JSEP');
  assert.equal(group(name, { [journalKey(name)]: '自定' }).abbr, '自定');
  assert.equal(group('Another Journal').abbr, 'SMR');
});

test('材料期刊内置简称兼容 and、末尾句点和 Tech 全称', () => {
  const abbr = venue => groupByJournal([{ venue }])[0].abbr;
  assert.equal(abbr('Materials Science and Engineering A'), 'MSEA');
  assert.equal(abbr('Materials & Design'), 'MD');
  assert.equal(abbr('Materials and Design'), 'MD');
  assert.equal(abbr('Journal of Materials Processing Tech'), 'JMPT');
  assert.equal(abbr('Journal of Materials Processing Technology'), 'JMPT');
});

test('Metals 的 MDPI 稿件在看板上显示简称 Metals', () => {
  const groups = groupByJournal([{ platform: 'mdpi', venue: 'Metals', manuscriptId: 'metals-1234567' }]);
  assert.match(journalList(groups, () => ''), /<span class="abbr">Metals<\/span>/);
});

test('期刊名归一：大小写、标点、& 与 and', () => {
  assert.equal(
    journalKey('IEEE Transactions on Systems, Man, and Cybernetics: Systems'),
    journalKey('IEEE Transactions on Systems, Man & Cybernetics: Systems'),
  );
  assert.equal(journalKey('Automatica'), journalKey(' automatica '));
});

test('按期刊分组：同一篇稿件在两个渠道只算一次，进行中的期刊排在前面', () => {
  const items = prepareItems({
    'scholarone:tii:TII-26-0412': { platform: 'scholarone', venue: 'IEEE Transactions on Industrial Informatics', manuscriptId: 'TII-26-0412', status: 'Under Review', submittedAt: now - 30 * D },
    'rex:TII-26-0412': { platform: 'rex', venue: 'IEEE Transactions on Industrial Informatics', manuscriptId: 'TII-26-0412', status: 'Under Review', submittedAt: now - 30 * D },
    'rex:TII-25-0001': { platform: 'rex', venue: 'IEEE TRANSACTIONS ON INDUSTRIAL INFORMATICS', manuscriptId: 'TII-25-0001', status: 'Reject', decidedAt: now - 200 * D, submittedAt: now - 300 * D },
    'paperplaza:automatica:25-1': { platform: 'paperplaza', venue: 'Automatica', manuscriptId: '25-1', status: 'Accepted', decidedAt: now - 5 * D, submittedAt: now - 100 * D },
  });
  const groups = groupByJournal(items);
  assert.deepEqual(groups.map((g) => g.name), ['IEEE Transactions on Industrial Informatics', 'Automatica']);
  assert.equal(groups[0].items.length, 2);
  assert.equal(groups[0].abbr, 'TII');
  assert.equal(groups[0].active, 1);
  assert.equal(groups[0].items[0].manuscriptId, 'TII-26-0412'); // 进行中的在前
  assert.equal(groups[1].abbr, null);
});

test('筛选：需修改、已结束', () => {
  const items = prepareItems({
    a: { platform: 'scholarone', venue: 'X', status: 'Major Revision', decidedAt: now - 3 * D },
    b: { platform: 'scholarone', venue: 'X', status: 'Accept', decidedAt: now - 3 * D },
    c: { platform: 'scholarone', venue: 'X', status: 'Reject', decidedAt: now - 90 * D },
    d: { platform: 'scholarone', venue: 'X', status: 'Under Review' },
  });
  const pick = (f) => items.filter(FILTERS[f].test).map((i) => i.key).sort();
  assert.deepEqual(pick('active'), ['a', 'd']);
  assert.deepEqual(pick('revision'), ['a']);
  assert.deepEqual(pick('ended'), ['b', 'c']);
});

test('EM 页面首次追踪 91 天前更新的 Revise，仍进需修改和弹窗，手动结束后移出', () => {
  const row = { platform: 'web', site: 'editorialmanager.com/example', venue: 'Example Journal',
    status: 'Revise', updatedAt: now - 91 * D, firstSeenAt: now, history: [{ initial: true, at: now, status: 'Revise' }] };
  const [it] = prepareItems({ a: row });
  assert.equal(it.stage, 'revision');
  assert.equal(FILTERS.ended.test(it), false);
  assert.equal(FILTERS.active.test(it), true);
  assert.equal(FILTERS.revision.test(it), true);
  assert.equal(showInPopup(it), true);
  const [ended] = prepareItems({ a: { ...row, manualEnd: { stage: 'expired', status: row.status, at: now } } });
  assert.equal(FILTERS.ended.test(ended), true);
  assert.equal(showInPopup(ended), false);
});

test('已结束子筛选只按阶段区分录用和拒稿，撤稿、转投等留在全部', () => {
  assert.deepEqual(Object.keys(FILTERS), ['active', 'revision', 'ended', 'all']);
  const items = prepareItems({
    a: { status: 'English correction done' },
    b: { status: 'To transfer - action needed' },
    c: { status: 'Withdrawn' },
    d: { status: 'Transfer completed - done' },
    e: { status: 'Major Revision', decidedAt: now - 100 * D },
    f: { status: 'Referee accepted' },
    g: { status: 'Resubmitted as new submission' },
  });
  const pick = (key) => items.filter(ENDED_FILTERS[key].test).map((it) => it.key).sort();
  assert.deepEqual(pick('all'), ['a', 'b', 'c', 'd', 'g']);
  assert.deepEqual(pick('accepted'), ['a']);
  assert.deepEqual(pick('rejected'), ['b']);
});

test('弹窗始终显示进行中，结果按未读筛选，排除手动结束和已被取代的稿件', () => {
  const items = prepareItems({
    active: { status: 'Under Review' },
    read: { status: 'Accepted', lastChangedAt: now },
    unread: { status: 'Rejected', lastChangedAt: now - 31 * D, unseen: true },
    manual: { status: 'Submitted', manualEnd: { stage: 'resubmitted', status: 'Submitted', at: now }, unseen: true },
    old: { status: 'Major Revision', supersededBy: 'active', unseen: true },
  });
  assert.deepEqual(items.filter(showInPopup).map((i) => i.key), ['active', 'unread']);
  assert.equal(items.filter(FILTERS.all.test).length, 5);
});

test('问题提示按账号描述，不出现投稿系统内部名称', () => {
  const state = {
    adapters: ['rex', 'scholarone', 'paperplaza', 'tcct', 'elsevier'].map((id) => ({ id })),
    running: ['elsevier'],
    platforms: {
      rex: { status: 'ok' },
      scholarone: { status: 'auth-rejected' },
      paperplaza: { status: 'need-human', tabId: 7 },
      tcct: { status: 'error', message: 'x' },
      elsevier: { status: 'error' },
    },
  };
  setLang('zh');
  const p = problems(state);
  assert.deepEqual(p.map((x) => [x.id, x.level]), [['scholarone', 'action'], ['paperplaza', 'action'], ['tcct', 'warn']]);
  assert.equal(p[0].title, 'ScholarOne 账号的密码被拒绝了');
  assert.equal(p[1].tabId, 7);
  assert.match(problemHtml(p[1], state.adapters), /data-focus-tab="7">打开标签页</);
  for (const x of p) assert.doesNotMatch(x.title, /Author Portal|PaperPlaza CMS/);
  setLang('en');
  const en = problems({ ...state, platforms: { ...state.platforms, tcct: { status: 'error', message: B('超时', 'Timed out') } } });
  assert.equal(en[0].title, 'ScholarOne account: password rejected');
  assert.match(problemHtml(en[1], state.adapters, 'inline'), /data-focus-tab="7">Open tab</);
  assert.equal(en[2].detail, 'Timed out');
  for (const x of en) assert.doesNotMatch(`${x.title} ${x.detail || ''}`, /[\u4e00-\u9fa5]/);
});

test('界面语言：L 立即取当前语言，B 存两种、loc 显示时再取', () => {
  setLang('zh');
  assert.equal(L('中', 'en'), '中');
  const msg = B('账号被拒绝', 'Account rejected');
  assert.equal(loc(msg), '账号被拒绝');
  assert.equal(loc('plain text'), 'plain text');
  assert.equal(loc(null), null);
  assert.deepEqual(pair(msg), ['账号被拒绝', 'Account rejected']);
  assert.deepEqual(pair('同一句'), ['同一句', '同一句']);
  assert.equal(loc(prefixB('tii', msg)), 'tii：账号被拒绝');
  assert.equal(loc(mapB('x', (t, l) => `${l}:${t}`)), 'zh:x');
  // 标签是 getter：换语言后读到的就是新语言
  assert.equal(STAGES.reviewing.label, '审稿中');
  assert.equal(STAGES.expired.label, '已结束');
  assert.equal(familyById('other-publishers').name, '其他出版社');
  assert.equal(familyById('other-sites').name, '其他投稿网站');
  assert.equal(FILTERS.active.label, '进行中');
  assert.deepEqual(Object.values(ENDED_FILTERS).map((f) => f.label), ['全部', '录用', '拒稿']);
  assert.equal(ACCOUNT_LABEL.scholarone, 'ScholarOne 账号');
  setLang('en');
  assert.equal(L('中', 'en'), 'en');
  assert.equal(loc(msg), 'Account rejected');
  assert.equal(loc(prefixB('tii', msg)), 'tii: Account rejected');
  assert.equal(STAGES.reviewing.label, 'In review');
  assert.equal(STAGES.expired.label, 'Ended');
  assert.equal(familyById('other-publishers').name, 'Other publishers');
  assert.equal(familyById('other-sites').name, 'Other sites');
  assert.equal(FILTERS.active.label, 'In progress');
  assert.deepEqual(Object.values(ENDED_FILTERS).map((f) => f.label), ['All', 'Accepted', 'Rejected']);
  assert.equal(ACCOUNT_LABEL.scholarone, 'ScholarOne account');
  assert.deepEqual(Object.keys(ACCOUNT_LABEL), ['scholarone', 'rex', 'paperplaza', 'css', 'ras', 'tcct', 'elsevier', 'elsevierCN', 'emsubmit', 'iop', 'aps', 'ams', 'ieice', 'cmsworkshops', 'mdpi', 'wiley', 'aip', 'snapp', 'tandf', 'acs', 'openreview', 'nestor', 'frontiers', 'ssph', 'easychair', 'eds', 'ies', 'inderscience', 'editorialsystem', 'scicloud', 'yiigle', 'peerj', 'dove', 'optica', 'jci', 'ijs', 'ame', 'science', 'spie', 'oae', 'scholastica', 'manuscriptmanager', 'imrpress', 'researchsquare', 'edas', 'insticc', 'web']);
});

test('需要登录：平台已经说明了原因时，标题只写期刊类型，不重复「登录」', () => {
  setLang('zh');
  const state = { adapters: [{ id: 'mdpi' }, { id: 'tcct' }], running: [], platforms: { mdpi: { status: 'need-human', message: 'MDPI 的登录已过期：在浏览器里打开 susy.mdpi.com 登录一次即可恢复' }, tcct: { status: 'need-human' } } };
  const [mdpi, tcct] = problems(state);
  assert.equal(mdpi.title, 'MDPI 期刊');
  assert.equal(mdpi.fix, 'open');
  assert.equal(tcct.title, 'CCDC、CCC 等会议：需要你登录一次');
});

test('缺账号、要登录：有在审稿件时要你处理（指到账号页）；没有在审的只在卡片里说，不打扰', () => {
  setLang('zh');
  const items = { 'rex:1': { platform: 'rex', status: 'Under Review' }, 'mdpi:1': { platform: 'mdpi', status: 'Accepted' } };
  const state = { adapters: [{ id: 'rex' }, { id: 'mdpi' }], running: [], items, platforms: { rex: { status: 'need-credential', message: B('请登录一次 IEEE', 'x') }, mdpi: { status: 'need-credential' } } };
  const [rex, mdpi] = problems(state);
  assert.deepEqual([rex.level, rex.fix, rex.title, rex.detail], ['action', 'account', 'IEEE 期刊', '请登录一次 IEEE']);
  assert.equal(mdpi.level, 'quiet');
  assert.ok(needsYou('rex', state.platforms.rex, items));
  assert.ok(!needsYou('mdpi', state.platforms.mdpi, items));
  assert.ok(needsYou('mdpi', { status: 'auth-rejected' }, {})); // 密码被拒总要你处理
});

test('添加平台：出版社、会议、中文期刊三组，每个平台和添加步骤格各出现一次，「其他」两张卡不出现', () => {
  const all = Object.values(ADD_GROUPS).flat();
  assert.equal(new Set(all).size, all.length);
  const main = FAMILIES.filter((f) => f.main).map((f) => f.id);
  assert.deepEqual(ADD_GROUPS.publishers.slice(0, main.length), main);
  const families = FAMILIES.map((f) => f.id).filter((id) => !id.startsWith('other-'));
  assert.deepEqual([...all].filter((id) => FAMILIES.some((f) => f.id === id)).sort(), families.sort());
  assert.deepEqual(all.filter((id) => !families.includes(id)).sort(), ['papercept', ...Object.keys(ADD_GUIDES)].sort());
  assert.ok(!all.some((id) => id.startsWith('other-')));
  assert.deepEqual(ADD_GROUPS.chinese, ['scicloud', 'cnki', 'journalx', 'yiigle', 'qinyun']);
  assert.ok(['openreview', 'papercept', 'easychair', 'paperplaza', 'tcct', 'confcomm', 'cmsworkshops', 'edas', 'insticc'].every((id) => ADD_GROUPS.conferences.includes(id)));
  for (const lang of ['zh', 'en']) {
    setLang(lang);
    for (const [id, g] of Object.entries(ADD_GUIDES)) {
      assert.ok(g.name && g.how, id);
      assert.ok(!g.how.includes(g.name), '说明不重复格子上的名字 ' + id);
      assert.match(g.how, /mituan|Author Center|作者中心/, id);
    }
  }
  setLang('zh');
  assert.deepEqual(familyById('tcct').conferences, ['CCC', 'CCDC']);
  assert.equal(familyById('openreview').conferences, undefined);
});

test('Frontiers 卡片标题只显示本站账号，其他卡仍可显示单刊账号或 EM 账号', () => {
  const fam = familyOf('ssph');
  const creds = { ssph: { username: 'ssph@example.invalid' } };
  assert.equal(accountName(fam, creds), '');
  creds.frontiers = { username: 'frontiers@example.invalid' };
  assert.equal(accountName(fam, creds), creds.frontiers.username);
  const journal = 'aip:jap.peerx-press.org';
  assert.equal(accountName(familyOf('aip'), { [journal]: { username: 'jap' } }, [journal]), 'jap');
  assert.equal(accountName(familyOf('emsubmit'), { emsubmit: { username: 'em' } }), 'em');
  assert.equal(accountName(familyOf('wiley'), { 'scholarone:demo': { username: 'demo' } }, [], ['scholarone:demo']), 'demo');
});

test('账号分组：按出版社，网站和 ScholarOne 期刊按归属分卡', () => {
  assert.deepEqual(FAMILIES.filter((f) => f.main).map((f) => f.id),
    ['ieee', 'elsevier', 'springer-nature', 'science', 'frontiers', 'wiley', 'mdpi', 'tandf', 'acs', 'pnas', 'aip', 'aps']);
  assert.deepEqual(FAMILIES.filter((f) => !f.main).map((f) => f.id),
    ['openreview', 'other-publishers', 'iop', 'ams', 'ieice', 'siam', 'agu', 'asm', 'gsa', 'nestor', 'inderscience', 'editorialsystem', 'scicloud', 'yiigle', 'peerj', 'dove', 'optica', 'jci', 'ijs', 'ame', 'spie', 'oae', 'manuscriptmanager', 'scholastica', 'imrpress', 'researchsquare', 'easychair', 'confcomm', 'paperplaza', 'tcct', 'cmsworkshops', 'edas', 'insticc', 'other-sites']);
  for (const [id, family] of Object.entries({ springer: 'springer-nature', snapp: 'springer-nature', papercept: 'ieee',
    css: 'ieee', ras: 'ieee', societies: 'paperplaza', ifac: 'paperplaza', other: 'other-sites', emsubmit: 'elsevier' }))
    assert.equal(familyById(id).id, family);
  assert.equal(familyOfS1('demo', { chosen: { demo: 'tandf' } }).id, 'tandf');
  assert.equal(familyOfItem({ platform: 'ras' }).id, 'ieee');
  assert.equal(familyOfItem({ platform: 'openreview' }).id, 'openreview');
  assert.equal(FAMILIES.flatMap((f) => f.blocks).filter((b) => b === 'papercept').length, 1);
  assert.equal(familyOf('web').id, 'other-sites');
  assert.equal(familyOf('css').id, 'ieee');
  assert.equal(familyOf('aip').id, 'aip');
  // 你添加的网站：选过的为准；没选过的 Editorial Manager 归「其他出版社」，其余归「其他投稿网站」
  const web = [
    { site: 'em-a', url: 'https://www.editorialmanager.com/neucom/', family: 'elsevier' },
    { site: 'em-b', url: 'https://www.editorialmanager.com/jdsj/default2.aspx' },
    { site: 'x', url: 'https://example.org/list' },
  ];
  assert.equal(familyOfItem({ platform: 'web', site: 'em-a' }, { web }).id, 'elsevier');
  assert.equal(familyOfItem({ platform: 'web', site: 'em-b' }, { web }).id, 'other-publishers');
  assert.equal(familyOfItem({ platform: 'web', site: 'x' }, { web }).id, 'other-sites');
  assert.equal(familyOfItem({ platform: 'web', url: '' }).id, 'other-sites');
  const state = { adapters: [{ id: 'web' }], running: [], platforms: {}, web: [{ ...web[1], journal: 'J1', status: 'expired' }, { ...web[2], journal: 'J2', status: 'expired' }] };
  assert.deepEqual(problems(state).map((p) => p.family), ['other-publishers', 'other-sites']);
});

test('ScholarOne 期刊归哪家：选过的为准，IEEE 的认得出，其余归「其他出版社」', () => {
  const items = {
    a: { platform: 'scholarone', site: 'tps', venue: 'Transportation Science' },
    b: { platform: 'scholarone', site: 'tmm', venue: 'IEEE Transactions on Multimedia' },
    c: { platform: 'scholarone', site: 'tie', venue: 'tie' }, // 没抓到期刊名，只有站点名：不算知道期刊名
  };
  // jlt 结稿后不在 Author Portal 的在审列表里了，但以前发现过（siteNames）：仍是 IEEE
  const s1 = makeS1Clues({ rex: { sites: ['tii'], siteNames: { jlt: 'Journal of Lightwave Technology' } }, chosen: { rnc: 'wiley', x: 'mdpi' }, manual: ['tie', 'tps'], items });
  assert.equal(familyOfS1('tii', s1).id, 'ieee');
  assert.equal(familyOfS1('jlt', s1).id, 'ieee');
  assert.equal(familyOfS1('mc03/ieee-jas', s1).id, 'ieee');
  assert.equal(familyOfS1('tmm', s1).id, 'ieee');
  assert.equal(familyOfS1('rnc', s1).id, 'wiley');
  assert.equal(familyOfS1('x', s1).id, 'other-publishers'); // MDPI 卡没有 ScholarOne：不能归过去
  assert.equal(familyOfS1('tps', s1).id, 'other-publishers'); // 期刊名说明不是 IEEE，哪怕是在 IEEE 卡里加的
  assert.equal(familyOfS1('tie', s1).id, 'ieee'); // IEEE 卡里加的、还不知道期刊名
  assert.equal(familyOfS1('tandf-x', s1).id, 'other-publishers'); // 只是打开过作者中心：不点亮 IEEE 卡
  // 登录页、作者中心顶部的期刊名（没有稿件也有）：IEEE 期刊在第一次登录时就认得出
  const named = makeS1Clues({ names: { tpami: 'IEEE Transactions on Pattern Analysis and Machine Intelligence', rnc: 'International Journal of Robust and Nonlinear Control', z: 'z' } });
  assert.equal(familyOfS1('tpami', named).id, 'ieee');
  assert.equal(familyOfS1('rnc', named).id, 'other-publishers');
  assert.equal(familyOfS1('z', { ...named, manual: ['z'] }).id, 'ieee'); // 名字只是站点名：不算知道期刊名
  assert.equal(familyOfItem(items.a, { items, discovered: { ieeeSites: [], s1Families: {} } }).id, 'other-publishers');
});

test('网站、ScholarOne 期刊只能归到有对应接入块的卡；问题提示按网站所在的卡', () => {
  for (const [b, ids] of Object.entries(FAMILY_CHOICES)) for (const id of ids) assert.ok(familyById(id).blocks.includes(b), `${b} → ${id}`);
  assert.ok(!FAMILY_CHOICES.web.includes('wiley'));
  assert.equal(familyOfPage({ url: 'https://www.editorialmanager.com/x/', family: 'wiley' }).id, 'other-publishers');
  const state = {
    adapters: [{ id: 'web' }, { id: 'scholarone' }], running: [], settings: { scholaroneSites: [] },
    platforms: { web: { status: 'partial' }, scholarone: { status: 'auth-rejected' } },
    web: [{ site: 'a', url: 'https://www.editorialmanager.com/a/', family: 'elsevier', journal: 'A', status: 'error', message: '超时' }],
    s1Rejected: ['rnc'], discovered: { s1Families: { rnc: 'wiley' }, scholaroneSites: ['rnc'] },
  };
  assert.deepEqual(problems(state).map((p) => [p.id, p.family]), [['web', 'elsevier'], ['scholarone', 'wiley']]);
  // 别的问题（验证标签页等）不按以前被拒的期刊分卡：期刊分在两张卡时算 IEEE
  const other = { ...state, platforms: { scholarone: { status: 'need-human', message: 'x' } }, discovered: { ...state.discovered, scholaroneSites: ['rnc', 'tii'] }, s1Rejected: ['rnc'] };
  assert.equal(problems(other).find((p) => p.id === 'scholarone').family, 'ieee');
});

test('防遗漏：每个查询平台都有主卡，每个接入块都能找到，旧链接都能跳到现在的卡', () => {
  const adapters = ['rex', 'scholarone', 'paperplaza', 'css', 'ras', 'tcct', 'elsevier', 'emsubmit', 'elsevierCN', 'iop', 'aps', 'ams', 'ieice', 'cmsworkshops', 'mdpi', 'wiley', 'aip', 'snapp', 'tandf', 'acs', 'openreview', 'nestor', 'frontiers', 'ssph', 'easychair', 'eds', 'ies', 'inderscience', 'editorialsystem', 'scicloud', 'yiigle', 'peerj', 'dove', 'optica', 'jci', 'ijs', 'ame', 'science', 'spie', 'oae', 'scholastica', 'manuscriptmanager', 'imrpress', 'researchsquare', 'edas', 'insticc', 'web'];
  for (const a of adapters) assert.ok(FAMILIES.some((f) => f.adapters.includes(a)), a);
  assert.deepEqual(Object.keys(ACCOUNT_LABEL).sort(), [...adapters].sort());
  assert.deepEqual(Object.keys(PLATFORM_NAME).sort(), [...adapters].sort());
  // 每个平台都在某张卡的接入块里能连上（ScholarOne 账号、IEEE 账号、PaperCept 在 IEEE 卡；网站在多张卡里）
  const blocks = FAMILIES.flatMap((f) => f.blocks);
  const reach = { rex: 'cred:ieee', scholarone: 'cred:scholarone', css: 'papercept', ras: 'papercept', paperplaza: 'cred:paperplaza', tcct: 'cred:tcct', elsevier: 'ids:elsevier', elsevierCN: 'manual:elsevierCN', emsubmit: 'session:emsubmit', iop: 'ids:iop', aps: 'ids:aps', ams: 'ids:ams', ieice: 'ids:ieice', cmsworkshops: 'ids:cmsworkshops', mdpi: 'session:mdpi', wiley: 'session:wiley', aip: 'session:aip', snapp: 'session:snapp', tandf: 'session:tandf', acs: 'session:acs', openreview: 'session:openreview', nestor: 'session:nestor', frontiers: 'session:frontiers', ssph: 'session:ssph', easychair: 'session:easychair', eds: 'session:eds', ies: 'session:ies', inderscience: 'session:inderscience', editorialsystem: 'session:editorialsystem', scicloud: 'session:scicloud', yiigle: 'session:yiigle', peerj: 'session:peerj', dove: 'session:dove', optica: 'session:optica', jci: 'session:jci', ijs: 'session:ijs', oae: 'session:oae', ame: 'session:ame', science: 'session:science', spie: 'session:spie', manuscriptmanager: 'session:manuscriptmanager', scholastica: 'session:scholastica', imrpress: 'session:imrpress', researchsquare: 'session:researchsquare', edas: 'session:edas', insticc: 'session:insticc', web: 'web' };
  for (const a of adapters) assert.ok(blocks.includes(reach[a]), a);
  for (const old of ['springer', 'snapp', 'aip', 'iop', 'aps', 'papercept', 'ifac', 'tcct', 'other', ...FAMILIES.map((f) => f.id)]) assert.ok(familyById(old), old);
  assert.equal(familyById('nope'), null);
  // 网站、ScholarOne 期刊无论什么输入都落在某张卡上
  for (const page of [null, {}, { url: 'not a url' }, { family: 'bogus', url: 'https://www.editorialmanager.com/x/' }]) assert.ok(FAMILIES.includes(familyOfPage(page)));
  for (const site of ['', 'x', 'mc04/abc']) assert.ok(FAMILIES.includes(familyOfS1(site, {})));
});

test('AIP 个别期刊登录过期：单独提示怎么恢复；全部过期时只提示一次', () => {
  setLang('zh');
  const site = 'apl.peerx-press.org';
  const expired = { journal: 'Applied Physics Letters', status: 'need-human', expired: true };
  const base = { adapters: [{ id: 'aip' }], running: [], sessions: { aip: { checks: {
    'jap.peerx-press.org': { journal: 'Journal of Applied Physics', status: 'ok' }, [site]: expired,
  } } } };
  const items = { 'aip:2': { platform: 'aip', site, venue: expired.journal, status: 'Under Review' } };
  const [one] = problems({ ...base, platforms: { aip: { status: 'ok' } }, items });
  assert.equal(one.title, 'Applied Physics Letters的登录已过期');
  assert.equal(one.own, true);
  assert.equal(one.level, 'warn'); // 有在审稿件：上横幅
  assert.equal(one.family, 'aip');
  assert.equal(problems({ ...base, platforms: { aip: { status: 'ok' } } })[0].level, 'quiet'); // 没有在审的：只在卡片里说
  const all = problems({ ...base, sessions: { aip: { checks: { [site]: expired } } }, platforms: { aip: { status: 'need-human' } }, items });
  assert.equal(all.length, 1);
  assert.equal(all[0].level, 'action');
});

test('ScholarOne 稿件没有 site 字段时，从键里取站点', () => {
  const items = { a: { key: 'scholarone:tpami-cs:TPAMI-1', platform: 'scholarone', venue: 'IEEE Transactions on Pattern Analysis and Machine Intelligence' }, b: { key: 'scholarone:mc03/ieee-jas:JAS-1', platform: 'scholarone', venue: 'IEEE/CAA Journal of Automatica Sinica' } };
  assert.equal(familyOfItem(items.a, { items }).id, 'ieee');
  assert.equal(familyOfItem(items.b, { items }).id, 'ieee');
});

test('评分入口：商店装的按 update_url 选商店，开发版按浏览器', () => {
  assert.equal(storeOf('https://clients2.google.com/service/update2/crx', 'Mozilla/5.0 Edg/120'), 'chrome');
  assert.equal(storeOf('https://edge.microsoft.com/extensionwebstorebase/v1/crx'), 'edge');
  assert.equal(storeOf(undefined, 'Mozilla/5.0 Chrome/120 Safari/537.36 Edg/120.0'), 'edge');
  assert.equal(storeOf(undefined, 'Mozilla/5.0 Chrome/120 Safari/537.36'), 'chrome');
  assert.match(STORE_REVIEW.chrome, /chromewebstore\.google\.com\/detail\/cgegoafnapldoacegnnapjbhpfnmjijo\/reviews$/);
});

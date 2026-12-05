import test from 'node:test';
import assert from 'node:assert/strict';
import { abbrOf, journalKey, groupByJournal, prepareItems, problems, FILTERS, FAMILIES, ACCOUNT_LABEL, isRecentResult, familyOf, familyOfItem } from '../lib/view.js';
import { STAGES } from '../lib/normalize.js';
import { setLang, L, B, loc, pair, mapB, prefixB } from '../lib/i18n.js';

const D = 86400000;
const now = Date.now();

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
  // 弹窗只显示 30 天内有结果的
  assert.equal(isRecentResult(items.find((i) => i.key === 'b')), true);
  assert.equal(isRecentResult(items.find((i) => i.key === 'c')), false);
});

test('问题提示按账号描述，不出现投稿系统内部名称', () => {
  const state = {
    adapters: ['rex', 'scholarone', 'paperplaza', 'tcct', 'elsevier'].map((id) => ({ id })),
    running: ['elsevier'],
    platforms: {
      rex: { status: 'ok' },
      scholarone: { status: 'auth-rejected' },
      paperplaza: { status: 'need-human', windowId: 7 },
      tcct: { status: 'error', message: 'x' },
      elsevier: { status: 'error' },
    },
  };
  setLang('zh');
  const p = problems(state);
  assert.deepEqual(p.map((x) => [x.id, x.level]), [['scholarone', 'action'], ['paperplaza', 'action'], ['tcct', 'warn']]);
  assert.equal(p[0].title, 'ScholarOne 账号的密码被拒绝了');
  assert.equal(p[1].windowId, 7);
  for (const x of p) assert.doesNotMatch(x.title, /Author Portal|PaperPlaza CMS/);
  setLang('en');
  const en = problems({ ...state, platforms: { ...state.platforms, tcct: { status: 'error', message: B('超时', 'Timed out') } } });
  assert.equal(en[0].title, 'ScholarOne account: password rejected');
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
  assert.equal(FAMILIES[0].name, 'IEEE 期刊');
  assert.equal(FILTERS.active.label, '进行中');
  assert.equal(ACCOUNT_LABEL.scholarone, 'ScholarOne 账号');
  setLang('en');
  assert.equal(L('中', 'en'), 'en');
  assert.equal(loc(msg), 'Account rejected');
  assert.equal(loc(prefixB('tii', msg)), 'tii: Account rejected');
  assert.equal(STAGES.reviewing.label, 'In review');
  assert.equal(FAMILIES[0].name, 'IEEE journals');
  assert.equal(FILTERS.active.label, 'In progress');
  assert.equal(ACCOUNT_LABEL.scholarone, 'ScholarOne account');
  assert.deepEqual(Object.keys(ACCOUNT_LABEL), ['scholarone', 'rex', 'paperplaza', 'css', 'ras', 'tcct', 'elsevier', 'iop', 'aps', 'mdpi', 'wiley', 'aip', 'snapp', 'web']);
});

test('需要登录：平台已经说明了原因时，标题只写期刊类型，不重复「登录」', () => {
  setLang('zh');
  const state = { adapters: [{ id: 'mdpi' }, { id: 'tcct' }], running: [], platforms: { mdpi: { status: 'need-human', message: 'MDPI 的登录已过期：在浏览器里打开 susy.mdpi.com 登录一次即可恢复' }, tcct: { status: 'need-human' } } };
  const [mdpi, tcct] = problems(state);
  assert.equal(mdpi.title, 'MDPI 期刊');
  assert.equal(mdpi.fix, 'open');
  assert.equal(tcct.title, 'CCDC、CCC 等会议：需要你登录一次');
});

test('账号分组：默认顺序，Editorial Manager 上的网站归 Springer', () => {
  assert.deepEqual(FAMILIES.map((f) => f.id), ['ieee', 'elsevier', 'springer', 'snapp', 'mdpi', 'wiley', 'aip', 'iop', 'aps', 'papercept', 'ifac', 'tcct', 'other']);
  assert.equal(familyOf('web').id, 'other');
  assert.equal(familyOf('css').id, 'papercept');
  assert.equal(familyOfItem({ platform: 'web', url: 'https://www.editorialmanager.com/jdsj/default2.aspx' }).id, 'springer');
  assert.equal(familyOfItem({ platform: 'web', url: 'https://mc.manuscriptcentral.com/x' }).id, 'other');
  assert.equal(familyOfItem({ platform: 'web', url: '' }).id, 'other');
  const state = { adapters: [{ id: 'web' }], running: [], platforms: {}, web: [{ journal: 'J1', status: 'expired', url: 'https://www.editorialmanager.com/j1/' }, { journal: 'J2', status: 'expired', url: 'https://example.org/list' }] };
  assert.deepEqual(problems(state).map((p) => p.family), ['springer', 'other']);
});

test('AIP 个别期刊登录过期：单独提示怎么恢复；全部过期时只提示一次', () => {
  setLang('zh');
  const base = { adapters: [{ id: 'aip' }], running: [], sessions: { aip: { journals: ['Journal of Applied Physics', 'Applied Physics Letters'], expired: ['Applied Physics Letters'] } } };
  const [one] = problems({ ...base, platforms: { aip: { status: 'ok' } } });
  assert.equal(one.title, 'Applied Physics Letters的登录已过期');
  assert.equal(one.own, true);
  assert.equal(one.family, 'aip');
  const all = problems({ ...base, platforms: { aip: { status: 'need-human', message: 'AIP 期刊的登录已过期' } } });
  assert.equal(all.length, 1);
  assert.equal(all[0].level, 'action');
});

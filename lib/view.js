// 界面用的稿件视图：按期刊归并、进行中判断、问题提示。
// 投稿系统（ScholarOne、PaperPlaza……）只在后台使用；界面上按期刊和稿件展示，账号按"哪类期刊"组织。

import { STAGES, stageOf, hideDuplicates, markResubmitted } from './normalize.js';
import { L, loc } from './i18n.js';

const DAY = 86400000;

/** 账号分组：用户按"投哪类期刊"理解账号，而不是按投稿系统。 */
// name、covers 是 getter：每次读取时按当前界面语言取。open：「打开投稿网站」用哪个平台的网址。
// web：你在稿件列表页添加的网站按网址分两组，Editorial Manager 上的归 Springer，其余归「其他网站」。
const family = (id, name, covers, adapters, extra = {}) => ({
  id,
  get name() {
    return L(...name);
  },
  get covers() {
    return L(...covers);
  },
  adapters,
  open: adapters[0],
  ...extra,
});

/** Editorial Manager（Springer、PLOS 等）：www.editorialmanager.com/<期刊>/ */
export const isEditorialManager = (url) => {
  try {
    return /(^|\.)editorialmanager\.com$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
};

// 默认顺序：IEEE、Elsevier、Springer（Editorial Manager、Snapp）、MDPI、Wiley、AIP 在前，其余大致按出版体量
export const FAMILIES = [
  family('ieee', ['IEEE 期刊', 'IEEE journals'], ['TPAMI、TII、IEEE/CAA JAS 等在 ScholarOne 或 IEEE Author Portal 投稿的期刊（TAC、RA-L 另有一项）', 'TPAMI, TII, IEEE/CAA JAS and other journals on ScholarOne or IEEE Author Portal (TAC and RA-L have their own entry)'], ['scholarone', 'rex'], { open: 'rex' }),
  family('elsevier', ['Elsevier 期刊', 'Elsevier journals'], ['凭投稿确认邮件里的追踪链接查询，无需登录', 'Tracked through the link in the submission confirmation email; no sign-in needed'], ['elsevier']),
  family('springer', ['Editorial Manager 期刊', 'Editorial Manager journals'], ['Springer、PLOS 等用 Editorial Manager 投稿的期刊，借用浏览器里的登录，每个期刊添加一次', 'Springer, PLOS and other journals on Editorial Manager, using your sign-in in this browser; add each journal once'], ['web'], { web: 'em', open: null }),
  family('snapp', ['Springer Nature 期刊', 'Springer Nature journals'], ['BMC、Nature 系列、Scientific Reports 等在 Snapp 投稿的期刊，借用浏览器里的登录，不用填密码', 'BMC, Nature journals, Scientific Reports and others on Snapp, using your sign-in in this browser; no password needed'], ['snapp']),
  family('mdpi', ['MDPI 期刊', 'MDPI journals'], ['Sensors、Applied Sciences 等，借用浏览器里的 MDPI 登录，不用填密码', 'Sensors, Applied Sciences and more, using your MDPI sign-in in this browser; no password needed'], ['mdpi']),
  family('wiley', ['Wiley 期刊', 'Wiley journals'], ['Advanced Science、Advanced Functional Materials、Laser & Photonics Reviews 等在 Wiley 投稿系统投稿的期刊，借用浏览器里的 Wiley 登录，不用填密码', 'Advanced Science, Advanced Functional Materials, Laser & Photonics Reviews and other journals on the Wiley submission system, using your Wiley sign-in in this browser; no password needed'], ['wiley']),
  family('aip', ['AIP 期刊', 'AIP journals'], ['Journal of Applied Physics、Applied Physics Letters 等 AIP Publishing 期刊，借用浏览器里的登录，不用填密码', 'Journal of Applied Physics, Applied Physics Letters and other AIP Publishing journals, using your sign-in in this browser; no password needed'], ['aip']),
  family('iop', ['IOP 期刊', 'IOP journals'], ['IOP Publishing 旗下期刊，凭稿件号查询，无需登录', 'IOP Publishing journals, tracked by manuscript ID; no sign-in needed'], ['iop']),
  family('aps', ['Physical Review 系列', 'Physical Review journals'], ['PRL、PRX、PRB 等 APS 期刊，凭稿件号和作者姓查询，无需登录', 'PRL, PRX, PRB and other APS journals, tracked by manuscript code and author surname; no sign-in needed'], ['aps']),
  family('papercept', ['TAC、RA-L 与 CDC、ICRA', 'TAC, RA-L, CDC and ICRA'], ['用 PaperCept 投稿的 IEEE 期刊和会议：TAC、TCST、L-CSS、CDC、ACC，以及 RA-L、ICRA、IROS', 'IEEE journals and conferences on PaperCept: TAC, TCST, L-CSS, CDC and ACC, plus RA-L, ICRA and IROS'], ['css', 'ras']),
  family('ifac', ['Automatica 与 IFAC 会议', 'Automatica and IFAC conferences'], ['Automatica、IFAC 世界大会等 IFAC 期刊和会议', 'Automatica, the IFAC World Congress and other IFAC journals and conferences'], ['paperplaza']),
  family('tcct', ['CCDC、CCC 等会议', 'CCDC, CCC and related conferences'], ['中国控制与决策会议、中国控制会议等 TCCT 会议', 'Chinese Control and Decision Conference, Chinese Control Conference and other TCCT conferences'], ['tcct']),
  family('other', ['其他网站', 'Other sites'], ['其他在网页上用表格列出稿件的投稿网站：在稿件列表页点工具栏上的 mituan 图标添加', 'Other submission sites that list your manuscripts in a table: open the list and click the mituan icon in the toolbar'], ['web'], { web: 'other', open: null }),
];

/** 平台所属的分组。你添加的网站（web）整体出问题时算「其他网站」，具体某个网站看 familyOfWeb。 */
export const familyOf = (platform) => FAMILIES.find((f) => f.adapters.includes(platform) && f.web !== 'em') || FAMILIES[0];

/** 你添加的网站（或它的稿件）属于哪一组：按网址分。 */
export const familyOfWeb = (url) => FAMILIES.find((f) => f.id === (isEditorialManager(url) ? 'springer' : 'other'));

/** 稿件属于哪一组。 */
export const familyOfItem = (it) => (it.platform === 'web' ? familyOfWeb(it.url) : familyOf(it.platform));

/** 给稿件补上阶段；同一篇稿件在两个渠道都有时只留一条。 */
export function prepareItems(itemsObj) {
  return hideDuplicates(markResubmitted(Object.entries(itemsObj).map(([key, it]) => ({ ...it, key, stage: stageOf(it.status) }))));
}

/** 进行中：未结束，且不是 90 天前就给了"可重投"决定却一直没动的。 */
export function isActive(it) {
  if (STAGES[it.stage]?.final) return false;
  if (it.stage === 'revision' && it.decidedAt && Date.now() - it.decidedAt > 90 * DAY) return false;
  return true;
}

/** 结束的时间（决定日期或最后一次变化）。 */
export const endedAt = (it) => Math.max(it.decidedAt || 0, it.lastChangedAt || 0, it.updatedAt || 0) || null;

/** 30 天内有了结果（接收、拒稿等）。 */
export const isRecentResult = (it) => !isActive(it) && !!endedAt(it) && Date.now() - endedAt(it) < 30 * DAY;

/** 真正发生变化的时间：观察到变化，或平台给了日期；只是"第一次看到"时返回 null。 */
export function changedAt(it) {
  if ((it.history || []).some((h) => !h.initial)) return it.lastChangedAt || null;
  if (it.lastChangedAt && it.firstSeenAt && it.firstSeenAt - it.lastChangedAt > 3600000) return it.lastChangedAt;
  return null;
}

const activityAt = (it) => changedAt(it) || it.submittedAt || it.firstSeenAt || 0;

/** 期刊名归一：大小写、标点、& 与 and 的差异不算不同期刊。 */
export const journalKey = (venue) =>
  String(venue || '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9一-龥]+/g, '');

// 少数 IEEE 期刊的稿件号前缀和大家常说的缩写不一样
const IEEE_PREFIX = { MM: 'TMM', CYB: 'TCYB', SMCA: 'TSMC', SMC: 'TSMC', SMCC: 'TSMC' };

/** 从稿件号取期刊缩写：TII-26-0412 → TII，T-ASE-2026-0123 → T-ASE，MM-2026-0001 → TMM，JPROCONT-D-26-00123 → JPROCONT。 */
export function abbrOf(id) {
  const m = /^([A-Za-z][A-Za-z-]{1,14}?)-\d/.exec(String(id || '').trim());
  if (!m) return null;
  const p = m[1].toUpperCase().replace(/-[A-Z]$/, ''); // JPROCONT-D、CYB-E 这类后缀不是缩写的一部分
  return IEEE_PREFIX[p] || p;
}

function mostCommon(list) {
  const n = new Map();
  for (const x of list) if (x) n.set(x, (n.get(x) || 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}

/**
 * 按期刊分组。组内：进行中的在前，然后按最近动静排序；
 * 组间：有进行中稿件的期刊在前，然后按最近动静排序。
 */
export function groupByJournal(items) {
  const groups = new Map();
  for (const it of items) {
    const name = (it.venue || '').trim() || L('未注明期刊', 'Unknown journal');
    const k = journalKey(name) || it.key;
    if (!groups.has(k)) groups.set(k, { key: k, name, items: [] });
    groups.get(k).items.push(it);
  }
  const out = [...groups.values()].map((g) => {
    g.items.sort((a, b) => isActive(b) - isActive(a) || activityAt(b) - activityAt(a));
    const abbr = mostCommon(g.items.map((i) => abbrOf(i.manuscriptId)));
    // IEEE 期刊的缩写以 T、J、L 开头（TII、JBHI、LRA）；不像缩写的前缀就不显示，免得误导
    const plausible = abbr && abbr.length <= 10 && (!/^IEEE/i.test(g.name) || /^[TJL]/.test(abbr));
    g.abbr = plausible && !g.name.toUpperCase().includes(abbr) ? abbr : null;
    g.active = g.items.filter(isActive).length;
    g.lastAt = Math.max(...g.items.map(activityAt));
    return g;
  });
  return out.sort((a, b) => (b.active > 0) - (a.active > 0) || b.lastAt - a.lastAt);
}

/** 稿件筛选：进行中 / 需修改 / 已结束 / 全部。 */
const filter = (zh, en, test) => ({
  get label() {
    return L(zh, en);
  },
  test,
});
export const FILTERS = {
  active: filter('进行中', 'In progress', isActive),
  revision: filter('需修改', 'Needs revision', (it) => isActive(it) && it.stage === 'revision'),
  ended: filter('已结束', 'Ended', (it) => !isActive(it)),
  all: filter('全部', 'All', () => true),
};

/**
 * 需要用户知道的问题，按账号分组描述，不出现投稿系统内部的名称。
 * level: action = 要你动手（密码被拒、验证码窗口）；warn = 暂时失败，会自动重试。
 */
export function problems(state) {
  const out = [];
  for (const a of state.adapters) {
    const p = state.platforms[a.id] || {};
    if (state.running.includes(a.id)) continue;
    // 其他投稿网站、AIP 期刊按网站各自登录：个别网站登录过期不算故障，打开一次那个网站就恢复
    const stale =
      a.id === 'web' ? ['springer', 'other'].map((fid) => [fid, (state.web || []).filter((w) => w.status === 'expired' && familyOfWeb(w.url).id === fid).map((w) => w.journal)])
      : a.id === 'aip' && p.status !== 'need-human' ? [['aip', state.sessions?.aip?.expired || []]]
      : [];
    for (const [fid, all] of stale) {
      if (!all.length) continue;
      const names = all.slice(0, 2);
      const title = L(
        `${names.join('、')}${all.length > 2 ? ` 等 ${all.length} 个网站` : ''}的登录已过期`,
        `Sign-in expired on ${names.join(', ')}${all.length > 2 ? ` and ${all.length - 2} more` : ''}`
      );
      const detail = a.id === 'web' ? L('打开一次那个网站的稿件列表页就会恢复更新。', 'Open the manuscript list on that site once to resume updates.') : L('在浏览器里打开那个期刊网站登录一次就会恢复更新。', 'Sign in to that journal site in the browser once to resume updates.');
      out.push({ id: a.id, family: fid, level: 'warn', own: true, title, detail });
    }
    const fam = familyOf(a.id);
    const acct = ACCOUNT_LABEL[a.id] || fam.name;
    const detail = loc(p.message);
    if (p.windowId) out.push({ id: a.id, family: fam.id, level: 'action', title: L(`${fam.name}：登录窗口在等你完成验证`, `${fam.name}: the sign-in window needs your verification`), detail, windowId: p.windowId });
    else if (p.status === 'auth-rejected') out.push({ id: a.id, family: fam.id, level: 'action', title: L(`${acct}的密码被拒绝了`, `${acct}: password rejected`), detail: L('更新密码后会自动重新查询。', 'Update the password and it will be checked again.'), fix: 'account' });
    // 平台给的说明里已经写了原因和做法（例如「MDPI 的登录已过期：在 susy.mdpi.com 登录一次即可恢复」），标题只写是哪一类期刊
    else if (p.status === 'need-human') out.push({ id: a.id, family: fam.id, level: 'action', title: detail ? fam.name : L(`${fam.name}：需要你登录一次`, `${fam.name}: sign in once`), detail, fix: 'open' });
    else if (['blocked', 'parse-error', 'error', 'partial'].includes(p.status))
      out.push({ id: a.id, family: fam.id, level: 'warn', title: L(`${fam.name}有一部分暂时没查到`, `${fam.name}: some manuscripts could not be checked`), detail });
  }
  return out;
}

/** 账号的叫法（用户在哪个网站登录用的账号）。 */
const ACCOUNT_TEXT = {
  scholarone: ['ScholarOne 账号', 'ScholarOne account'],
  rex: ['IEEE 账号', 'IEEE account'],
  paperplaza: ['PaperPlaza 账号', 'PaperPlaza account'],
  css: ['IEEE 控制系统学会 PaperPlaza 账号', 'IEEE CSS PaperPlaza account'],
  ras: ['IEEE 机器人与自动化学会 PaperCept 账号', 'IEEE RAS PaperCept account'],
  tcct: ['TCCT 账号', 'TCCT account'],
  elsevier: ['Elsevier 追踪链接', 'Elsevier tracking links'],
  iop: ['IOP 稿件号', 'IOP manuscript IDs'],
  aps: ['APS 稿件号', 'APS manuscript codes'],
  mdpi: ['MDPI 账号', 'MDPI account'],
  wiley: ['Wiley 账号', 'Wiley account'],
  aip: ['AIP 期刊账号', 'AIP journal account'],
  snapp: ['Springer Nature 账号', 'Springer Nature account'],
  web: ['其他投稿网站', 'Other submission sites'],
};
export const ACCOUNT_LABEL = {};
for (const [k, t] of Object.entries(ACCOUNT_TEXT)) Object.defineProperty(ACCOUNT_LABEL, k, { get: () => L(...t), enumerable: true });

/** 最近一次查询的时间（任一来源）。 */
export const lastCheckedAt = (state) => Math.max(0, ...Object.values(state.platforms || {}).map((p) => p.lastRunAt || 0)) || null;

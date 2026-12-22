// 界面用的稿件视图：按期刊归并、进行中判断、问题提示。
// 投稿系统（ScholarOne、PaperPlaza……）只在后台使用；界面上按期刊和稿件展示，账号按"哪类期刊"组织。

import { ejpFamily, ejpItemSite, ejpHome, ejpCredFamily } from './ejp.js';
import { STAGES, journalKey, abbrOf, resolveItems, revisionSince, s1SiteOfItem, canNotify } from './normalize.js';

export { journalKey, abbrOf, canNotify };
import { L, loc, bilingual } from './i18n.js';

const DAY = 86400000;

/**
 * 账号页按出版社分卡（和官网的「支持范围」一致）：五家主要出版社各一张，其余归「其他出版社」「学会与会议」「其他投稿网站」。
 * 一张卡由几个接入块组成（blocks），接入方式和出版社是多对多的：
 *   cred:<账号>  账号密码（ui/options.js 的 SLOTS）        ids:<种类>   追踪链接或稿件号（ID_SLOTS）
 *   session:<平台> 借用浏览器登录（lib/hosts.js 的 SESSION_SITES）
 *   papercept    IEEE CSS、RAS 两个 PaperCept 账号（只在 IEEE 卡里填，学会与会议卡里用 note 指过去）
 *   s1           归这张卡的 ScholarOne 期刊               web          归这张卡的、你添加的网站
 *   note:<名字>   一句说明
 * adapters：卡片的「查询中」「立即查询」和问题提示看哪些平台；ScholarOne、网站这类跨出版社的平台只算在主卡（IEEE、其他投稿网站）上。
 * name、covers、tips 是 getter：每次读取时按当前界面语言取。
 */
const family = (id, name, covers, adapters, extra = {}) => ({
  id,
  get name() {
    return L(...name);
  },
  get covers() {
    return L(...covers);
  },
  get tips() {
    return (extra.tipList || []).map((t) => L(...t));
  },
  adapters,
  open: adapters[0],
  blocks: [],
  ...extra,
});

/** Editorial Manager（Springer、Elsevier、PLOS 等）：www.editorialmanager.com/<期刊>/ */
export const isEditorialManager = (url) => {
  try {
    return /(^|\.)editorialmanager\.com$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
};

const S1_TIP = ['ScholarOne 上的期刊：打开一次该期刊的作者中心（Author Center）即可加入。', 'Journals on ScholarOne: open the journal\'s Author Center once.'];
const EM_TIP = ['Editorial Manager 上的期刊：在作者主菜单（Author Main Menu）点工具栏的 mituan 图标添加。', 'Journals on Editorial Manager: open the Author Main Menu and click the mituan icon in the toolbar.'];

export const FAMILIES = [
  family('ieee', ['IEEE', 'IEEE'], ['TPAMI、TNNLS、TII、IEEE/CAA JAS、TAC、RA-L 等 IEEE 期刊', 'TPAMI, TNNLS, TII, IEEE/CAA JAS, TAC, RA-L and other IEEE journals'], ['rex', 'scholarone', 'css', 'ras'], {
    logo: 'ieee', main: true, open: 'rex', blocks: ['cred:scholarone', 'cred:ieee', 'papercept', 's1'],
    tipList: [
      ['ScholarOne 上的期刊没查到：打开一次该期刊的作者中心（Author Center）即可。', 'ScholarOne journals missing: open the journal\'s Author Center once.'],
      ['TAC、RA-L 等 PaperCept 上的期刊：填下面的 PaperCept 账号。', 'TAC, RA-L and other journals on PaperCept: add the PaperCept account below.'],
      ['IEEE/CAA JAS 等 mc03、mc04 上的期刊：打开一次作者中心。', 'IEEE/CAA JAS and other journals on mc03 or mc04: open the Author Center once.'],
    ],
  }),
  family('elsevier', ['Elsevier', 'Elsevier'], ['Pattern Recognition、Neural Networks、Applied Energy 等 Elsevier 期刊', 'Pattern Recognition, Neural Networks, Applied Energy and other Elsevier journals'], ['elsevier', 'emsubmit'], {
    logo: 'elsevier', main: true, blocks: ['session:emsubmit', 'ids:elsevier', 'web'],
    tipList: [
      ['旧版 Editorial Manager 的稿件请单独添加。', 'Add earlier Editorial Manager submissions separately.'],
      ['还没有追踪链接：投稿确认邮件通常几小时内到。', 'No tracking link yet: the confirmation email usually arrives within hours.'],
      EM_TIP,
      ['Automatica：在「学会与会议」里填 PaperPlaza 账号。', 'Automatica: add the PaperPlaza account under Societies and conferences.'],
    ],
  }),
  family('springer-nature', ['Springer Nature', 'Springer Nature'], ['BMC、Nature 系列、Scientific Reports 等 Springer Nature 期刊', 'BMC, Nature journals, Scientific Reports and other Springer Nature journals'], ['snapp'], {
    logo: 'springer-nature', main: true, blocks: ['session:snapp', 'session:aip', 'web'],
    tipList: [
      EM_TIP,
    ],
  }),
  family('wiley', ['Wiley', 'Wiley'], ['Advanced Materials、Advanced Science、Laser & Photonics Reviews 等 Wiley 期刊', 'Advanced Materials, Advanced Science, Laser & Photonics Reviews and other Wiley journals'], ['wiley'], {
    logo: 'wiley', main: true, blocks: ['session:wiley', 's1'],
    tipList: [
      S1_TIP,
    ],
  }),
  family('mdpi', ['MDPI', 'MDPI'], ['Sensors、Applied Sciences、Remote Sensing 等全部 MDPI 期刊', 'Sensors, Applied Sciences, Remote Sensing and all other MDPI journals'], ['mdpi'], {
    logo: 'mdpi', main: true, blocks: ['session:mdpi'],
    tipList: [
      ['未提交的草稿不追踪。', 'Unsubmitted drafts are not tracked.'],
    ],
  }),
  ...['PNAS', 'AIP', 'SIAM', 'AGU', 'ASM', 'GSA'].map((name) =>
    family(name.toLowerCase(), [name, name], ['期刊投稿网站', 'Journal submission sites'], name === 'AIP' ? ['aip'] : [], {
      open: null, blocks: ['session:aip'],
    })),
  family('other-publishers', ['其他出版社', 'Other publishers'], ['Science、Frontiers、Inderscience、Taylor & Francis、ACS、A&A NESTOR、AIP、SIAM、AGU、GSA、IOP、APS、AMS，以及在 ScholarOne 或 Editorial Manager 上投稿的 Sage、牛津、剑桥、PLOS 等期刊', 'Science, Frontiers, Inderscience, Taylor & Francis, ACS, A&A NESTOR, AIP, SIAM, AGU, GSA, IOP, APS and AMS, plus journals from Sage, Oxford, Cambridge, PLOS and others on ScholarOne or Editorial Manager'], ['iop', 'aps', 'ams', 'tandf', 'acs', 'nestor', 'frontiers', 'inderscience', 'science'], {
    open: null, blocks: ['session:aip', 'session:tandf', 'session:acs', 'session:nestor', 'session:frontiers', 'session:inderscience', 'session:science', 'ids:iop', 'ids:aps', 'ids:ams', 's1', 'web'],
    tipList: [
      ['AIP：登录一次你投稿的期刊网站（如 jap.peerx-press.org）即可加入。', 'AIP: sign in to your journal site (e.g. jap.peerx-press.org) once.'],
      ['SIAM、AGU、GSA 等：在期刊网站点扩展图标连接。', 'SIAM, AGU, GSA and others: click the extension icon on the journal site to connect.'],
      S1_TIP,
      EM_TIP,
    ],
  }),
  family('societies', ['学会与会议', 'Societies and conferences'], ['CDC、ACC、ICRA、IROS 等 IEEE 会议，Automatica 与 IFAC 会议，CCDC、CCC，以及 OpenReview 会议和期刊、EasyChair 会议', 'IEEE conferences such as CDC, ACC, ICRA and IROS, Automatica and IFAC conferences, CCDC, CCC, OpenReview venues and EasyChair conferences'], ['paperplaza', 'tcct', 'openreview', 'easychair'], {
    open: null, blocks: ['note:papercept', 'cred:paperplaza', 'cred:tcct', 'session:openreview', 'session:easychair'],
  }),
  family('other-sites', ['其他投稿网站', 'Other submission sites'], ['OJS 等用表格列出稿件的网站：在稿件列表页点工具栏上的 mituan 图标添加', 'Sites that list your manuscripts in a table, such as OJS: open the list and click the mituan icon in the toolbar'], ['web'], {
    open: null, blocks: ['web'],
  }),
];

/** 旧版本的卡片 id（通知、书签里的 #accounts/<id>）→ 现在的卡片。 */
const FAMILY_ALIAS = { springer: 'springer-nature', snapp: 'springer-nature', iop: 'other-publishers', aps: 'other-publishers', papercept: 'ieee', ifac: 'societies', tcct: 'societies', other: 'other-sites' };
export const familyById = (id) => FAMILIES.find((f) => f.id === (FAMILY_ALIAS[id] || id)) || null;

/** 网站（web）、ScholarOne 期刊（s1）能归到的卡：有对应接入块的卡，否则归过去就看不到了。 */
export const FAMILY_CHOICES = Object.fromEntries(['web', 's1'].map((b) => [b, FAMILIES.filter((f) => f.blocks.includes(b)).map((f) => f.id)]));
const chosenFamily = (kind, id) => (FAMILY_CHOICES[kind].includes(id) ? familyById(id) : null);

/** 平台的主卡：平台整体出问题时（登录、被拦截）算在这里。ScholarOne 算 IEEE，你添加的网站算「其他投稿网站」。 */
export const familyOf = (platform) => FAMILIES.find((f) => f.adapters.includes(platform)) || familyById('other-sites');

/** 网站（你添加的）归哪张卡：你选过或识别出的出版社；没有的话，Editorial Manager 上的归「其他出版社」，其余归「其他投稿网站」。 */
export const familyOfPage = (page) => chosenFamily('web', page?.family) || familyById(isEditorialManager(page?.url) ? 'other-publishers' : 'other-sites');

/**
 * ScholarOne 期刊归哪张卡：你选过的为准；IEEE Author Portal 发现的、或期刊名、站点名里有 IEEE 的归 IEEE；
 * 查到过期刊名的归「其他出版社」；还不知道期刊名的，你在 IEEE 卡「高级」里加的归 IEEE，其余（打开作者中心记下的）归「其他出版社」。
 * 后台记住登录时也用它判断账号是不是 IEEE 的。
 * s1：{ ieee: IEEE 的站点, chosen: { 站点: 卡片 }, venues: { 站点: 期刊名 }, manual: IEEE 卡里加的站点 }
 */
export function familyOfS1(site, s1 = {}) {
  const chosen = chosenFamily('s1', s1.chosen?.[site]);
  if (chosen) return chosen;
  const venue = s1.venues?.[site] || '';
  if ((s1.ieee || []).includes(site) || /\bIEEE\b/.test(venue) || /ieee/i.test(site)) return familyById('ieee');
  return familyById(!venue && (s1.manual || []).includes(site) ? 'ieee' : 'other-publishers');
}

/**
 * ScholarOne 期刊的归属线索。ieee：Author Portal 现在和以前发现的站点；venues：期刊名，来自稿件，或你登录、打开作者中心时
 * 页面顶部的期刊名（names，没有稿件也有）；没抓到、只有站点名的不算。
 */
export function makeS1Clues({ rex = {}, chosen = {}, manual = [], items = {}, names = {} }) {
  const venues = Object.fromEntries(Object.entries(names).filter(([site, n]) => n && n !== site));
  for (const it of Object.values(items)) {
    const site = s1SiteOfItem(it);
    if (it.platform === 'scholarone' && site && it.venue && it.venue !== site) venues[site] = it.venue;
  }
  return { ieee: [...new Set([...(rex.sites || []), ...Object.keys(rex.siteNames || {})])], chosen, manual, venues };
}

/** 界面状态里的线索（uiState 带着 Author Portal 的站点、你的选择和设置）。 */
export const s1Clues = (state) =>
  makeS1Clues({ rex: { sites: state.discovered?.ieeeSites, siteNames: state.discovered?.siteNames }, chosen: state.discovered?.s1Families || {}, manual: state.settings?.scholaroneSites || [], items: state.items || {}, names: state.discovered?.s1Names || {} });

/** 稿件归哪张卡。PaperCept 的稿件（TAC、RA-L 和 CDC、ICRA 等）都算 IEEE：账号在 IEEE 卡里。 */
export function familyOfItem(it, state = {}) {
  if (it.platform === 'web') return familyOfPage((state.web || []).find((w) => w.site === it.site) || { url: it.url });
  if (it.platform === 'scholarone') return familyOfS1(s1SiteOfItem(it), s1Clues(state));
  if (it.platform === 'aip') return familyById(ejpFamily(ejpItemSite(it)));
  return familyOf(it.platform);
}

export function ejpSession(state, family) {
  const session = state.sessions?.aip;
  const sites = (session?.sites || []).filter(([site]) => ejpFamily(site) === family);
  const accounts = Object.keys(state.creds?.creds || {}).filter((id) => ejpCredFamily(id) === family);
  const checks = sites.map(([site]) => session.checks[site]);
  const connected = !!(sites.length || accounts.length || (family === 'aip' && session?.peerConnected));
  return { sites, accounts, checks, connected,
    journals: checks.filter((p) => p.lastOkAt).map((p) => p.journal),
    rejected: (session?.rejected || []).filter((site) => ejpFamily(site) === family),
    loginPermission: sites.map(([site]) => session.loginPermissions?.[site]).find(Boolean),
  };
}

/** 给稿件补上阶段；同一篇稿件在两个渠道都有时只留一条。 */
export const prepareItems = resolveItems;

/** 进行中：未结束、没被后来的投稿取代，且不是 90 天前就给了"需修改 / 可重投"决定却一直没动的。 */
export function isActive(it) {
  if (it.supersededBy || STAGES[it.stage]?.final) return false;
  const since = it.stage === 'revision' && revisionSince(it);
  if (since && Date.now() - since > 90 * DAY) return false;
  return true;
}

/** 弹窗保留所有进行中的稿件，其他稿件只显示角标计入的未读变化。 */
export const showInPopup = (it) => isActive(it) || (!!it.unseen && canNotify(it));

/** 真正发生变化的时间：观察到变化，或平台给了日期；只是"第一次看到"时返回 null。 */
export function changedAt(it) {
  if ((it.history || []).some((h) => !h.initial)) return it.lastChangedAt || null;
  // 首次见到时平台给的最近日期；只有投稿日期的不算「有变化」（那是投稿，已经写成「已投 N 天」）
  if (it.lastChangedAt && it.lastChangedAt !== it.submittedAt && it.firstSeenAt && it.firstSeenAt - it.lastChangedAt > 3600000) return it.lastChangedAt;
  return null;
}

const activityAt = (it) => changedAt(it) || it.submittedAt || it.firstSeenAt || 0;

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
export const ENDED_FILTERS = {
  all: filter('全部', 'All', FILTERS.ended.test),
  accepted: filter('录用', 'Accepted', (it) => it.stage === 'accepted'),
  rejected: filter('拒稿', 'Rejected', (it) => it.stage === 'rejected'),
};

/** ScholarOne 整体出问题时算在哪张卡：涉及的期刊（密码被拒时是被拒的期刊，其余是全部期刊）都在同一张卡上时算那张，否则算 IEEE（默认账号在那里）。 */
function s1ProblemFamily(state, status) {
  const clues = s1Clues(state);
  const sites = status === 'auth-rejected' && state.s1Rejected?.length ? state.s1Rejected : [...new Set([...(state.discovered?.scholaroneSites || []), ...(state.settings?.scholaroneSites || [])])];
  const fams = new Set(sites.map((x) => familyOfS1(x, clues).id));
  return fams.size === 1 ? familyById([...fams][0]) : familyById('ieee');
}

/**
 * 要不要打扰你（图标「!」、通知、问题列表置顶）：密码被拒、窗口在等你验证，总要；
 * 要登录一次、缺账号或权限的，只在这个平台还有没结束的稿件时才要。没有在审的稿件，登录不登录都不耽误什么，
 * 等你下次投稿登录时自然恢复（例如很久以前用过 IEEE、现在不投了的人，不该一直看到「!」）。
 */
export function needsYou(id, p, items) {
  if (p.windowId || p.status === 'auth-rejected') return true;
  if (p.status !== 'need-human' && p.status !== 'need-credential') return false;
  return prepareItems(items || {}).some((i) => i.platform === id && (!p.site || ejpItemSite(i) === p.site) && isActive(i)); // 和面板的「进行中」同一个算法（去重、重投）
}

/**
 * 需要用户知道的问题，按账号分组描述，不出现投稿系统内部的名称。
 * level: action = 要你动手（密码被拒、验证码窗口、缺账号或权限）；warn = 暂时失败，会自动重试。
 */
export function problems(state) {
  const out = [];
  const activeSites = new Set(prepareItems(state.items || {}).filter(isActive).map((i) => i.site).filter(Boolean));
  const checks = Object.entries(state.sessions?.aip?.checks || {});
  const adapters = state.adapters.flatMap((a) => a.id !== 'aip' ? [a] :
    checks.map(([site, check]) => ({ ...a, site, check: { ...check, site } })));
  for (const a of adapters) {
    const p = a.check || state.platforms[a.id] || {};
    if (a.site ? state.ejpRunning?.includes(ejpFamily(a.site)) : state.running.includes(a.id)) continue;
    // 你添加的网站、AIP 期刊按网站各自登录：个别网站登录过期不算故障，打开一次那个网站就恢复。网站按各自归属的卡分组
    const stale = [];
    if (a.id === 'web') {
      // 网站各自出问题，按所在的卡分组：登录过期的提示打开一次，查询失败的说明原因
      const byFam = {};
      const failed = {};
      for (const w of state.web || []) {
        if (w.status === 'expired') (byFam[familyOfPage(w).id] ||= []).push(w);
        else if (w.status === 'error') (failed[familyOfPage(w).id] ||= []).push(w);
      }
      stale.push(...Object.entries(byFam).map(([fid, ws]) => [fid, ws.map((w) => w.journal), ws.some((w) => activeSites.has(w.site))]));
      for (const [fid, ws] of Object.entries(failed)) {
        const names = ws.slice(0, 2).map((w) => w.journal);
        const title = L(`${names.join('、')}${ws.length > 2 ? ` 等 ${ws.length} 个网站` : ''}暂时没查到`, `${names.join(', ')}${ws.length > 2 ? ` and ${ws.length - 2} more` : ''}: could not be checked`);
        // named：卡片里也要写出是哪个网站（同一张卡里可能有好几种接入方式）
        out.push({ id: a.id, family: fid, level: 'warn', named: true, title, detail: loc(ws[0].message) });
      }
    } else if (a.site && p.status === 'need-human' && p.expired && !p.windowId) {
      const session = state.sessions.aip;
      const family = ejpFamily(a.site);
      const otherOk = checks.some(([site, c]) => ejpFamily(site) === family && c.status === 'ok');
      const active = needsYou(a.id, p, state.items);
      const level = session.connect?.[a.site] ? 'action' : !active ? 'quiet' : otherOk ? 'warn' : 'action';
      out.push({ id: a.id, family, level, own: true, site: a.site, openUrl: ejpHome(a.site),
        title: L(`${p.journal}的登录已过期`, `Sign-in expired on ${p.journal}`),
        detail: L('重新登录该期刊网站', 'Sign in to the journal site again'),
        fix: session.loginPermissions?.[a.site] ? 'account' : 'open' });
      continue;
    }
    for (const [fid, all, active] of stale) {
      if (!all.length) continue;
      const names = all.slice(0, 2);
      const title = L(
        `${names.join('、')}${all.length > 2 ? ` 等 ${all.length} 个网站` : ''}的登录已过期`,
        `Sign-in expired on ${names.join(', ')}${all.length > 2 ? ` and ${all.length - 2} more` : ''}`
      );
      const detail = L('打开一次那个网站的稿件列表页即可。', 'Open the manuscript list on that site once.');
      out.push({ id: a.id, family: fid, level: active ? 'warn' : 'quiet', own: true, title, detail });
    }
    if (a.id === 'web' && !p.windowId && p.status !== 'need-human') continue; // 网站的问题上面已按网站列出
    // 标题写具体是哪类期刊（「AIP 期刊」），不写所在的卡（「其他出版社」）
    const fam = a.site ? familyById(ejpFamily(a.site)) : a.id === 'scholarone' ? s1ProblemFamily(state, p.status) : familyOf(a.id);
    const name = p.journal || PLATFORM_NAME[a.id] || fam.name;
    const acct = p.journal || ACCOUNT_LABEL[a.id] || name;
    const detail = loc(p.message);
    const hint = a.errorHints?.[p.status];
    // 没有在审稿件的登录问题：只在账号页卡片里说，不进横幅（quiet）
    const level = needsYou(a.id, p, state.items) ? 'action' : 'quiet';
    const target = a.site ? { site: a.site, openUrl: ejpHome(a.site), named: true } : {};
    if (p.windowId) {
      const title = hint?.title === 'platform' ? name : L(`${name}：登录窗口在等你完成验证`, `${name}: the sign-in window needs your verification`);
      out.push({ ...target, id: a.id, family: fam.id, level: 'action', title, detail, windowId: p.windowId });
    }
    else if (p.status === 'link-expired') out.push({ ...target, id: a.id, family: fam.id, level: 'action', title: name, detail, fix: 'account' });
    else if (p.status === 'auth-rejected') out.push({ ...target, id: a.id, family: fam.id, level: 'action', title: L(`${acct}的密码被拒绝了`, `${acct}: password rejected`), detail: L('请更新密码。', 'Update the password.'), fix: 'password' });
    // 平台给的说明里已经写了原因和做法（例如「MDPI 的登录已过期：在 susy.mdpi.com 登录一次即可恢复」），标题只写是哪一类期刊
    else if (p.status === 'need-human') out.push({ ...target, id: a.id, family: fam.id, level, title: detail ? name : L(`${name}：需要你登录一次`, `${name}: sign in once`), detail, fix: 'open' });
    // 有访问权限时可直接以错误消息为标题，首次连接采用适配器指定的级别。
    else if (p.status === 'need-credential' && hint?.title === 'message' && state.granted?.[a.id] && detail)
      out.push({ ...target, id: a.id, family: fam.id, level: p.lastOkAt ? level : hint.level || level, named: true, title: detail, fix: 'account' });
    // 缺账号或访问权限
    else if (p.status === 'need-credential') out.push({ ...target, id: a.id, family: fam.id, level, title: detail ? name : L(`${acct}：还没有填写账号`, `${acct}: no account added`), detail, fix: 'account' });
    else if (['blocked', 'parse-error', 'error', 'partial'].includes(p.status))
      out.push({
        ...target, id: a.id,
        family: fam.id,
        level: 'warn',
        status: p.status,
        title: p.status === 'partial' ? L(`${name}有一部分暂时没查到`, `${name}: some manuscripts could not be checked`) : L(`${name}这次没查到`, `${name}: this check failed`),
        // 改版：技术细节只留在日志和诊断信息里，你能做的只有告诉我们
        detail: p.status === 'parse-error' && hint?.detail !== 'message' ? L('没能读出稿件列表。一直这样的话，请打开网站上的稿件列表，点扩展图标发送诊断报告。', "Couldn't read the manuscript list. If this keeps happening, open the manuscript list on the site, click the extension icon and send a diagnostic report.") : detail,
      });
  }
  return out;
}

/** 平台面向用户的叫法：按期刊说，用在问题提示和通知的标题里。 */
const PLATFORM_TEXT = {
  easychair: ['EasyChair 会议', 'EasyChair conferences'],
  openreview: ['OpenReview 稿件', 'OpenReview manuscripts'],
  rex: ['IEEE 期刊', 'IEEE journals'],
  scholarone: ['ScholarOne 期刊', 'ScholarOne journals'],
  css: ['TAC、CDC 等（IEEE CSS）', 'TAC, CDC and more (IEEE CSS)'],
  ras: ['RA-L、ICRA 等（IEEE RAS）', 'RA-L, ICRA and more (IEEE RAS)'],
  paperplaza: ['Automatica 与 IFAC 会议', 'Automatica and IFAC conferences'],
  tcct: ['CCDC、CCC 等会议', 'CCDC, CCC and related conferences'],
  emsubmit: ['Elsevier 新版投稿', 'Elsevier Submit your manuscript'],
  elsevier: ['Elsevier 期刊', 'Elsevier journals'],
  snapp: ['Springer Nature 期刊', 'Springer Nature journals'],
  wiley: ['Wiley 期刊', 'Wiley journals'],
  acs: ['ACS 期刊', 'ACS journals'],
  tandf: ['Taylor & Francis 期刊', 'Taylor & Francis journals'],
  inderscience: ['Inderscience 期刊', 'Inderscience journals'],
  frontiers: ['Frontiers 期刊', 'Frontiers journals'],
  science: ['Science 系列期刊', 'Science journals'],
  nestor: ['A&A NESTOR 期刊', 'A&A NESTOR journals'],
  mdpi: ['MDPI 期刊', 'MDPI journals'],
  aip: ['AIP、SIAM、AGU 等期刊', 'AIP, SIAM, AGU and other journals'],
  iop: ['IOP 期刊', 'IOP journals'],
  ams: ['AMS 期刊', 'AMS journals'],
  aps: ['Physical Review 期刊', 'Physical Review journals'],
  web: ['你添加的投稿网站', 'Sites you added'],
};
export const PLATFORM_NAME = bilingual(PLATFORM_TEXT);

/** 账号的叫法（用户在哪个网站登录用的账号）。 */
const ACCOUNT_TEXT = {
  scholarone: ['ScholarOne 账号', 'ScholarOne account'],
  rex: ['IEEE 账号', 'IEEE account'],
  paperplaza: ['PaperPlaza 账号', 'PaperPlaza account'],
  css: ['IEEE 控制系统学会 PaperCept 账号', 'IEEE CSS PaperCept account'],
  ras: ['IEEE 机器人与自动化学会 PaperCept 账号', 'IEEE RAS PaperCept account'],
  tcct: ['TCCT 账号', 'TCCT account'],
  elsevier: ['Elsevier 追踪链接', 'Elsevier tracking links'],
  emsubmit: ['Elsevier 新版投稿账号', 'Elsevier submission account'],
  iop: ['IOP 稿件号', 'IOP manuscript IDs'],
  aps: ['APS 稿件号', 'APS manuscript codes'],
  ams: ['AMS 链接与编号', 'AMS links and IDs'],
  mdpi: ['MDPI 账号', 'MDPI account'],
  wiley: ['Wiley 账号', 'Wiley account'],
  aip: ['AIP 通用账号', 'AIP shared account'],
  snapp: ['Springer Nature 账号', 'Springer Nature account'],
  tandf: ['Taylor & Francis 账号', 'Taylor & Francis account'],
  acs: ['ACS 账号', 'ACS account'],
  openreview: ['OpenReview 账号', 'OpenReview account'],
  nestor: ['NESTOR 账号', 'NESTOR account'],
  frontiers: ['Frontiers 账号', 'Frontiers account'],
  easychair: ['EasyChair 账号', 'EasyChair account'],
  inderscience: ['Inderscience 账号', 'Inderscience account'],
  science: ['Science 账号', 'Science account'],
  web: ['其他投稿网站', 'Other submission sites'],
};
export const ACCOUNT_LABEL = bilingual(ACCOUNT_TEXT);

/** 最近一次查询的时间（任一来源）。 */
export const lastCheckedAt = (state) => Math.max(0, ...Object.values(state.platforms || {}).map((p) => p.lastRunAt || 0)) || null;

/** 商店里的评分页。 */
export const STORE_REVIEW = {
  edge: 'https://microsoftedge.microsoft.com/addons/detail/hkljgniplahnifceaoaehfkefbcilmpd',
  chrome: 'https://chromewebstore.google.com/detail/cgegoafnapldoacegnnapjbhpfnmjijo/reviews',
};

/**
 * 评分提示：扩展第一次帮你查到状态变化之后，在稿件列表下面提一次，点了评分或「不再显示」就不再出现。
 * 只对商店装的显示（updateUrl 是清单里商店加的 update_url），返回对应商店的评分页，不该显示时返回 null。
 */
export function rateUrl(items, updateUrl, dismissed) {
  if (dismissed || !updateUrl) return null;
  const helped = Object.values(items || {}).some((i) => Array.isArray(i?.history) && i.history.some((h) => h && !h.initial && h.from && h.from !== h.status));
  return helped ? STORE_REVIEW[/microsoft|edge/.test(updateUrl) ? 'edge' : 'chrome'] : null;
}

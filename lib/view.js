// 面板和弹窗共用的投稿分组、审稿任务、账号归属和问题提示。

import { ejpFamily, ejpItemSite, ejpHome, ejpCredFamily } from './ejp.js';
import { isPaused } from './pause.js';
import { classicCode } from './em-login.js';
import { journalX3Desktop } from './journalx.js';
import { REVIEWER_HUB } from './reviews.js';
import { qinyunHint, qinyunPage } from './qinyun.js';
import { STAGES, journalKey, abbrOf, resolveItems, s1SiteOfItem, canNotify } from './normalize.js';

export { journalKey, abbrOf, canNotify };
import { L, loc, bilingual } from './i18n.js';

const DAY = 86400000;

// 接入方式和出版社是多对多的。adapters 只列主归属，跨出版社的期刊另按站点分配。
const family = (id, name, adapters, blocks, extra = {}) => ({
  id, adapters, blocks, open: adapters[0],
  get name() { return Array.isArray(name) ? L(...name) : name; },
  get tips() { return (extra.tipList || []).map((t) => L(...t)); },
  ...extra,
});

const publisher = (id, name, adapters = [id], blocks = ['session:' + id], extra) =>
  family(id, name, adapters, blocks, { main: true, logo: id === 'tandf' ? 'taylor-francis' : id, ...extra });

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

export const elsevierCNHint = () => L('到 Elsevier 中国查询页手动查询后，状态才会更新。', 'Run another search on Elsevier China to update the status.');

export const FAMILIES = [
  publisher('ieee', 'IEEE', ['rex', 'scholarone', 'css', 'ras'], ['cred:scholarone', 'cred:ieee', 'papercept', 's1'], {
    tipList: [
      S1_TIP,
      ['TAC、CDC、ACC 用 IEEE CSS 账号，RA-L、ICRA、IROS 用 IEEE RAS 账号。请在 PaperCept 中填写对应账号。',
        'For TAC, CDC and ACC, add your IEEE CSS account under PaperCept. For RA-L, ICRA and IROS, add your IEEE RAS account.'],
    ],
  }),
  publisher('elsevier', 'Elsevier', ['elsevier', 'emsubmit', 'elsevierCN'], ['session:emsubmit', 'ids:elsevier', 'manual:elsevierCN', 'web'], {
    tipList: [
      EM_TIP,
      ['Automatica 请在「会议」中连接 IFAC PaperPlaza。', 'For Automatica, connect IFAC PaperPlaza under Conferences.'],
    ],
  }),
  publisher('springer-nature', 'Springer Nature', ['snapp'], ['session:snapp', 'session:aip', 'web'], {
    tipList: [
      ['旧版 Nature 投稿系统的稿件，请打开跨刊账户页或在期刊网站点 mituan 图标连接。',
        'For older Nature submissions, open your cross-journal account page or click the mituan icon on the journal site.'], EM_TIP,
    ],
  }),
  publisher('science', 'Science'),
  publisher('frontiers', 'Frontiers', ['frontiers', 'ssph'], ['session:frontiers', 'session:ssph']),
  publisher('wiley', 'Wiley', ['wiley'], ['session:wiley', 's1'], { tipList: [S1_TIP] }),
  publisher('mdpi', 'MDPI'),
  publisher('tandf', 'Taylor & Francis', ['tandf'], ['session:tandf', 's1'], { tipList: [S1_TIP] }),
  publisher('acs', 'ACS'),
  publisher('pnas', 'PNAS', [], ['session:aip']),
  publisher('aip', 'AIP', ['aip'], ['session:aip'], { open: null, tipList: [
    ['每本期刊单独连接。登录你投稿的期刊网站，例如 jap.peerx-press.org。', 'Sign in to each journal site separately, for example jap.peerx-press.org.'],
  ] }),
  publisher('aps', 'APS', ['aps'], ['ids:aps']),

  family('openreview', 'OpenReview', ['openreview'], ['session:openreview']),

  family('other-publishers', ['其他出版社', 'Other publishers'], [], ['s1', 'web', 'session:aip'], {
    tipList: [S1_TIP, EM_TIP],
  }),
  family('iop', 'IOP Publishing', ['iop'], ['ids:iop']),
  family('ams', 'AMS', ['ams'], ['ids:ams']),
  family('ieice', 'IEICE', ['ieice'], ['ids:ieice']),
  ...['SIAM', 'AGU', 'ASM', 'GSA'].map((name) => family(name.toLowerCase(), name, [], ['session:aip'])),
  family('nestor', 'A&A NESTOR', ['nestor'], ['session:nestor']),
  family('inderscience', 'Inderscience', ['inderscience'], ['session:inderscience']),
  family('editorialsystem', 'Editorial System', ['editorialsystem'], ['session:editorialsystem']),
  family('scicloud', ['科学出版社 SciCloud', 'SciCloud'], ['scicloud'], ['session:scicloud']),
  family('yiigle', ['中华系列杂志', 'CMA journals'], ['yiigle'], ['session:yiigle'], {
    tipList: [['每次登录都需要滑块验证。请在网页上登录中华医学会杂志社作者中心，打开「我的稿件」后点扩展图标。',
      'Each sign-in requires a slider check. Sign in to the CMA author center, open My Manuscripts and click the extension icon.']],
  }),
  family('peerj', 'PeerJ', ['peerj'], ['session:peerj']),
  family('dove', 'Dove Medical Press', ['dove'], ['session:dove']),
  family('optica', 'Optica Prism', ['optica'], ['session:optica']),
  family('jci', 'JCI / JCI Insight', ['jci'], ['session:jci']),
  family('ijs', 'Tech Science Press IJS', ['ijs'], ['session:ijs']),
  family('ame', 'AME', ['ame'], ['session:ame']),
  family('spie', 'SPIE AuthorHub', ['spie'], ['session:spie']),
  family('oae', 'OAE Publishing', ['oae'], ['session:oae']),
  family('manuscriptmanager', 'ManuscriptManager', ['manuscriptmanager'], ['session:manuscriptmanager']),
  family('scholastica', 'Scholastica', ['scholastica'], ['session:scholastica']),
  family('imrpress', 'IMR Press', ['imrpress'], ['session:imrpress']),
  family('researchsquare', 'Research Square', ['researchsquare'], ['session:researchsquare']),
  family('easychair', 'EasyChair', ['easychair'], ['session:easychair']),
  family('confcomm', 'IEEE EDS / IES Conferences Community', ['eds', 'ies'], ['session:eds', 'session:ies'], { conferences: ['IEEE EDS', 'IEEE IES'] }),
  family('paperplaza', 'IFAC PaperPlaza', ['paperplaza'], ['cred:paperplaza']),
  family('tcct', 'TCCT', ['tcct'], ['cred:tcct'], { conferences: ['CCC', 'CCDC'] }),
  family('cmsworkshops', 'cmsworkshops', ['cmsworkshops'], ['ids:cmsworkshops'], { open: null }),
  family('edas', 'EDAS', ['edas'], ['session:edas']),
  family('insticc', 'INSTICC Primoris', ['insticc'], ['session:insticc']),
  family('other-sites', ['其他投稿网站', 'Other sites'], ['web'], ['web'], { open: null }),
];

/**
 * 账号页「添加平台」：按类型分三组，组内按用的人多少排。「其他出版社」「其他投稿网站」不在这里，只在「我的平台」里收纳你添加的期刊。
 * papercept 是 IEEE 卡里 PaperCept 账号的快捷格；ADD_GUIDES 里的格子不是平台，点开只说怎么添加，加上后归原来的卡。
 */
export const ADD_GROUPS = {
  publishers: [...FAMILIES.filter((f) => f.main).map((f) => f.id), 'sage', 'oxford', 'cambridge', 'plos', 'cell-press', 'iop', 'optica', 'spie', 'oae',
    'wolters-kluwer', 'the-bmj', 'siam', 'agu', 'ams', 'asm', 'gsa', 'nestor', 'peerj', 'jci', 'ijs', 'ame', 'dove', 'inderscience', 'ieice', 'editorialsystem', 'scholastica', 'manuscriptmanager', 'imrpress', 'researchsquare'],
  conferences: ['openreview', 'papercept', 'confcomm', 'easychair', 'paperplaza', 'tcct', 'cmsworkshops', 'edas', 'insticc'],
  chinese: ['scicloud', 'cnki', 'journalx', 'yiigle', 'qinyun'],
};

const guide = (name, how) => ({ get name() { return Array.isArray(name) ? L(...name) : name; }, get how() { return L(...how); } });
export const S1_HOW = ['登录该刊的 ScholarOne，打开一次作者中心（Author Center）即可加入。', 'Sign in to the journal on ScholarOne and open its Author Center once.'];
export const EM_HOW = ['登录该刊的 Editorial Manager，在作者主菜单（Author Main Menu）点工具栏的 mituan 图标，选「追踪这些稿件」。',
  'Sign in to the journal on Editorial Manager, open the Author Main Menu, click the mituan icon in the toolbar and choose Track these manuscripts.'];
export const ADD_GUIDES = {
  sage: guide('Sage', S1_HOW), oxford: guide('Oxford University Press', S1_HOW), cambridge: guide('Cambridge University Press', S1_HOW),
  'the-bmj': guide('The BMJ', S1_HOW), plos: guide('PLOS', EM_HOW), 'cell-press': guide('Cell Press', EM_HOW), 'wolters-kluwer': guide('Wolters Kluwer', EM_HOW),
  cnki: guide(['知网采编平台', 'CNKI submission system'], ['登录本刊作者工作中心，打开稿件列表，点工具栏的 mituan 图标，选「追踪这些稿件」。',
    'Sign in to the journal\'s author center, open the manuscript list, click the mituan icon in the toolbar and choose Track these manuscripts.']),
  journalx: guide(['玛格泰克', 'Magtech'], ['在网页上登录本刊投稿系统，打开工作桌面或作者文件夹，点工具栏的 mituan 图标，选「追踪这些稿件」。',
    'Sign in to the journal site, open the desktop or an author folder, click the mituan icon in the toolbar and choose Track these manuscripts.']),
  qinyun: guide(['勤云', 'Qinyun'], ['每次登录都要验证码。请在网页上登录，在作者中心或稿件列表点 mituan 图标，选「追踪这些稿件」，允许后台更新。',
    'Each sign-in requires a CAPTCHA. Sign in on the website, click the mituan icon in the author center or manuscript list, choose Track these manuscripts and allow background updates.']),
};

// 旧版通知和书签使用过分组名、平台名和账号名。
const FAMILY_ALIAS = { springer: 'springer-nature', papercept: 'ieee', ifac: 'paperplaza', societies: 'paperplaza', other: 'other-sites' };
export const familyById = (id) => FAMILIES.find((f) => f.id === (FAMILY_ALIAS[id] || id)) ||
  FAMILIES.find((f) => f.adapters.includes(id)) || null;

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

/** 账号卡片标题旁显示的登录名。 */
export function accountName(fam, credentials, ejpAccounts = [], s1Accounts = []) {
  if (fam.id === 'frontiers') return credentials.frontiers?.username || '';
  const ids = fam.id === 'orcid' ? ['orcid'] : [];
  for (const block of fam.blocks) {
    const [kind, key] = block.split(':');
    if (block === 'session:aip') ids.push(...ejpAccounts);
    else if (kind === 'cred' || kind === 'session') ids.push(key);
    else if (kind === 'papercept') ids.push('css', 'ras');
    else if (kind === 's1') ids.push(...s1Accounts);
  }
  return ids.map((id) => credentials[id]?.username).find(Boolean) || '';
}

/** 用网站原文去重、判断重投，再把手动改的标题和刊名用在展示副本上。 */
export function prepareItems(items) {
  return resolveItems(items).map((it) => it.edits
    ? { ...it, title: it.edits.title || it.title, venue: it.edits.venue || it.venue }
    : it);
}

/** 需修改的稿件没有统一期限，只有明确结束或被后续投稿取代才移出进行中。 */
export function isActive(it) {
  return !it.supersededBy && !STAGES[it.stage]?.final;
}

/** 弹窗保留所有进行中的稿件，其他稿件只显示角标计入的未读变化。 */
export const showInPopup = (it) => isActive(it) || (!!it.unseen && canNotify(it));

// Reviewer Hub 汇集多本刊。优先认 EM 分刊链接，缺链接时只用能唯一对应站点的完整刊名。
function reviewTasks(reviews) {
  const hub = new URL(REVIEWER_HUB).hostname;
  const byJournal = new Map();
  const sources = Object.entries(reviews).sort(([, a], [, b]) => b.at - a.at);
  const rows = sources.flatMap(([site, { tasks }]) => tasks.map(task => {
    const code = site === hub && classicCode(task.url);
    const source = code ? 'editorialmanager.com/' + code : site;
    const name = journalKey(task.journal);
    if (name && source.startsWith('editorialmanager.com/')) {
      if (!byJournal.has(name)) byJournal.set(name, source);
      else if (byJournal.get(name) !== source) byJournal.set(name, null);
    }
    return { source, name, task };
  }));
  const seen = new Set();
  return rows.flatMap(({ source, name, task }) => {
    if (source === hub) source = byJournal.has(name) ? byJournal.get(name) : name && 'hub/' + name;
    if (!source || !task.id) return [task];
    const key = source + ':' + task.id;
    if (seen.has(key)) return [];
    seen.add(key);
    return [task];
  });
}

export function reviewRows(reviews = {}, now = Date.now()) {
  const today = new Date(now).setHours(0, 0, 0, 0);
  return reviewTasks(reviews)
    .sort((a, b) => a.invited - b.invited || a.due - b.due)
    .map((task) => {
      const abbr = abbrOf(task.id) || task.acronym || null;
      if (task.invited) return { ...task, abbr, label: L('待回复', 'Invited') };
      const days = Math.round((new Date(task.due).setHours(0, 0, 0, 0) - today) / DAY);
      const unit = Math.abs(days) === 1 ? 'day' : 'days';
      const overdue = days < 0;
      return { ...task, abbr, overdue, soon: !overdue && days <= 3, label: overdue
        ? L(`逾期 ${-days} 天`, `${-days} ${unit} overdue`) : L(`还剩 ${days} 天`, `${days} ${unit} left`) };
    });
}

/** 真正发生变化的时间：观察到变化，或平台给了日期；只是"第一次看到"时返回 null。 */
export function changedAt(it) {
  const last = (it.history || []).findLast((h) => !h.initial);
  if (last) return last.siteAt ?? it.lastChangedAt ?? null;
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

// 人工确认的刊名简称优先于稿号前缀，用户自己的设置仍优先。
const JOURNAL_ABBRS = new Map([
  [journalKey('Engineering Applications of Artificial Intelligence'), 'EAAI'],
  [journalKey('Journal of Software: Evolution and Process'), 'JSEP'],
  [journalKey('Materials Science & Engineering A'), 'MSEA'],
  [journalKey('Materials & Design'), 'MD'],
  [journalKey('Metals'), 'Metals'],
  [journalKey('Journal of Materials Processing Tech.'), 'JMPT'],
  [journalKey('Journal of Materials Processing Technology'), 'JMPT'],
]);

/**
 * 按期刊分组。组内：进行中的在前，然后按最近动静排序；
 * 组间：有进行中稿件的期刊在前，然后按最近动静排序。
 */
export function groupByJournal(items, journalAbbrs = {}) {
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
    const custom = Object.hasOwn(journalAbbrs, g.key) && journalAbbrs[g.key];
    g.abbr = custom || JOURNAL_ABBRS.get(g.key) || (plausible && !g.name.toUpperCase().includes(abbr) ? abbr : null);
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
export function s1ProblemFamily(state, status) {
  const clues = s1Clues(state);
  const sites = status === 'auth-rejected' && state.s1Rejected?.length ? state.s1Rejected : [...new Set([...(state.discovered?.scholaroneSites || []), ...(state.settings?.scholaroneSites || [])])];
  const fams = new Set(sites.map((x) => familyOfS1(x, clues).id));
  return fams.size === 1 ? familyById([...fams][0]) : familyById('ieee');
}

/**
 * 要不要打扰你（图标「!」、通知、问题列表置顶）：密码被拒、标签页在等你验证，总要；
 * 要登录一次、缺账号或权限的，只在这个平台还有没结束的稿件时才要。没有在审的稿件，登录不登录都不耽误什么，
 * 等你下次投稿登录时自然恢复（例如很久以前用过 IEEE、现在不投了的人，不该一直看到「!」）。
 */
export function needsYou(id, p, items) {
  if (p.tabId || p.status === 'auth-rejected') return true;
  if (p.status !== 'need-human' && p.status !== 'need-credential') return false;
  return prepareItems(items || {}).some((i) => i.platform === id && (!p.site || ejpItemSite(i) === p.site) && isActive(i)); // 和面板的「进行中」同一个算法（去重、重投）
}

/**
 * 需要用户知道的问题，按账号分组描述，不出现投稿系统内部的名称。
 * level: action = 要你动手（密码被拒、待验证的标签页、缺账号或权限）；warn = 暂时失败，会自动重试。
 */
export function problems(state) {
  const out = [];
  const activeSites = new Set(prepareItems(state.items || {}).filter(isActive).map((i) => i.site).filter(Boolean));
  const checks = Object.entries(state.sessions?.aip?.checks || {});
  const adapters = state.adapters.flatMap((a) => a.id !== 'aip' ? [a] :
    checks.map(([site, check]) => ({ ...a, site, check: { ...check, site } })));
  for (const a of adapters) {
    if (isPaused(state.settings, a.id, a.site)) continue;
    if (a.id === 'elsevierCN' && !state.granted?.elsevierCN) continue;
    const p = a.check || state.platforms[a.id] || {};
    if (a.site ? state.ejpRunning?.includes(ejpFamily(a.site)) : state.running.includes(a.id)) continue;
    // 你添加的网站、AIP 期刊按网站各自登录：个别网站登录过期不算故障，打开一次那个网站就恢复。网站按各自归属的卡分组
    const stale = {};
    if (a.id === 'web') {
      // 网站各自出问题，按所在的卡分组：登录过期的提示打开一次，查询失败的说明原因
      const failed = {};
      for (const w of state.web || []) {
        if (w.pageOnly || isPaused(state.settings, 'web', w.site)) continue;
        if (w.status === 'author-role') {
          out.push({ id: a.id, family: familyOfPage(w).id, level: activeSites.has(w.site) ? 'warn' : 'quiet',
            named: true, status: w.status, title: w.journal, detail: loc(w.message) });
        } else if (w.message && (w.status === 'ok' || w.status === 'error') && journalX3Desktop(w)) {
          if (w.granted !== false) out.push({ id: a.id, family: familyOfPage(w).id, level: 'warn', named: true,
            status: w.status === 'ok' ? 'partial' : 'error', title: w.journal, detail: loc(w.message) });
        } else if (w.status === 'expired') (stale[familyOfPage(w).id] ||= []).push(w);
        else if (w.status === 'error') (failed[familyOfPage(w).id] ||= []).push(w);
      }
      for (const [fid, ws] of Object.entries(failed)) {
        const names = ws.slice(0, 2).map((w) => w.journal);
        const title = L(`${names.join('、')}${ws.length > 2 ? ` 等 ${ws.length} 个网站` : ''}暂时没查到`, `${names.join(', ')}${ws.length > 2 ? ` and ${ws.length - 2} more` : ''}: could not be checked`);
        // named：卡片里也要写出是哪个网站（同一张卡里可能有好几种接入方式）
        out.push({ id: a.id, family: fid, level: 'warn', named: true, title, detail: loc(ws[0].message) });
      }
    } else if (a.site && p.status === 'need-human' && p.expired && !p.tabId) {
      const session = state.sessions.aip;
      const family = ejpFamily(a.site);
      const otherOk = checks.some(([site, c]) => ejpFamily(site) === family && c.status === 'ok');
      const active = needsYou(a.id, p, state.items);
      const level = session.connect?.[a.site] ? 'action' : !active ? 'quiet' : otherOk ? 'warn' : 'action';
      out.push({ id: a.id, family, level, own: true, status: 'expired', site: a.site, openUrl: ejpHome(a.site),
        title: L(`${p.journal}的登录已过期`, `Sign-in expired on ${p.journal}`),
        detail: L('重新登录该期刊网站', 'Sign in to the journal site again'),
        fix: session.loginPermissions?.[a.site] ? 'account' : 'open' });
      continue;
    }
    for (const [fid, all] of Object.entries(stale)) {
      const active = all.some(w => activeSites.has(w.site));
      const names = all.slice(0, 2).map(w => w.journal);
      const title = L(
        `${names.join('、')}${all.length > 2 ? ` 等 ${all.length} 个网站` : ''}的登录已过期`,
        `Sign-in expired on ${names.join(', ')}${all.length > 2 ? ` and ${all.length - 2} more` : ''}`
      );
      const detail = all.some(w => qinyunPage(w.url)) ? qinyunHint() : L('打开一次那个网站的稿件列表页即可。', 'Open the manuscript list on that site once.');
      out.push({ id: a.id, family: fid, level: active ? 'warn' : 'quiet', own: true, status: 'expired', title, detail });
    }
    if (a.id === 'web' && !p.tabId && p.status !== 'need-human') continue; // 网站的问题上面已按网站列出
    // 标题写具体是哪类期刊（「AIP 期刊」），不写所在的卡（「其他出版社」）
    const fam = a.site ? familyById(ejpFamily(a.site)) : a.id === 'scholarone' ? s1ProblemFamily(state, p.status) : familyOf(a.id);
    const name = p.journal || PLATFORM_NAME[a.id] || fam.name;
    const acct = p.journal || ACCOUNT_LABEL[a.id] || name;
    const detail = loc(p.message);
    const hint = a.errorHints?.[p.status];
    // 没有在审稿件的登录问题：只在账号页卡片里说，不进横幅（quiet）
    const level = needsYou(a.id, p, state.items) ? 'action' : 'quiet';
    const target = a.site ? { site: a.site, openUrl: ejpHome(a.site), named: true } : {};
    if (a.id === 'elsevierCN' && p.status === 'parse-error') {
      out.push({ id: a.id, family: fam.id, level: 'warn', own: true, status: p.status,
        title: L('未能读取 Elsevier 中国查询结果', 'Could not read the Elsevier China result'), detail: elsevierCNHint() });
      continue;
    }
    if (p.tabId) {
      const title = hint?.title === 'platform' ? name : L(`${name}：登录标签页待验证`, `${name}: check the sign-in tab`);
      out.push({ ...target, id: a.id, family: fam.id, level: 'action', title, detail: loc(p.verification?.message) || detail, tabId: p.tabId });
      // ScholarOne 的交接页和另一台服务器的错误可以同时存在。
      if (!p.verification || !['error', 'partial'].includes(p.status)) continue;
    }
    if (a.id === 'scholarone' && p.status === 'partial' && p.deferredOnly) continue;
    if (p.status === 'link-expired') out.push({ ...target, id: a.id, family: fam.id, level: 'action', status: p.status, title: name, detail, fix: 'account' });
    else if (p.status === 'auth-rejected') out.push({ ...target, id: a.id, family: fam.id, level: 'action', title: L(`${acct}的密码被拒绝了`, `${acct}: password rejected`), detail: L('请更新密码。', 'Update the password.'), fix: 'password' });
    // 平台给的说明里已经写了原因和做法（例如「MDPI 的登录已过期：在 susy.mdpi.com 登录一次即可恢复」），标题只写是哪一类期刊
    else if (p.status === 'need-human') out.push({ ...target, id: a.id, family: fam.id, level, title: detail ? name : L(`${name}：需要你登录一次`, `${name}: sign in once`), detail, fix: 'open' });
    // 有访问权限时可直接以错误消息为标题，首次连接采用适配器指定的级别。
    else if (p.status === 'need-credential' && hint?.title === 'message' && state.granted?.[a.id] && detail)
      out.push({ ...target, id: a.id, family: fam.id, level: p.lastOkAt ? level : hint.level || level, named: true, title: detail, fix: 'account' });
    // 缺账号或访问权限
    else if (p.status === 'need-credential') out.push({ ...target, id: a.id, family: fam.id, level, title: detail ? name : L(`${acct}：还没有填写账号`, `${acct}: no account added`), detail, fix: 'account' });
    else if (p.status === 'partial' && p.supplementalOnly)
      out.push({ ...target, id: a.id, family: fam.id, level: 'warn', status: p.status, title: detail });
    else if (['blocked', 'parse-error', 'error', 'partial'].includes(p.status))
      out.push({
        ...target, id: a.id,
        family: fam.id,
        level: 'warn',
        ...(a.id === 'scholarone' && p.status === 'error' && state.discovered?.s1Ungranted?.length && { own: true }),
        status: p.status,
        title: p.status === 'partial' ? L(`${name}有一部分暂时没查到`, `${name}: some manuscripts could not be checked`) : L(`${name}这次没查到`, `${name}: this check failed`),
        // 改版：技术细节只留在日志和诊断信息里，你能做的只有告诉我们
        detail: p.status === 'parse-error' && hint?.detail !== 'message' ? L('没能读出稿件列表。一直这样的话，请打开网站上的稿件列表，点扩展图标发送诊断报告。', "Couldn't read the manuscript list. If this keeps happening, open the manuscript list on the site, click the extension icon and send a diagnostic report.") : detail,
      });
  }
  return out;
}

// 每个平台同时登记提示和通知里的名称、登录或连接时的叫法。两者可能不同。
const account = name => [`${name} 账号`, `${name} account`];
const journals = (name, login = account(name)) => [[`${name} 期刊`, `${name} journals`], login];
const manuscripts = (name, login = account(name)) => [[`${name} 稿件`, `${name} manuscripts`], login];
const conferences = (name, login = account(name)) => [[`${name} 会议`, `${name} conferences`], login];

const cnLookup = ['Elsevier 中国稿件查询', 'Elsevier China manuscript lookup'];
const LABELS = {
  scholarone: journals('ScholarOne'),
  rex: journals('IEEE'),
  paperplaza: [['Automatica 与 IFAC 会议', 'Automatica and IFAC conferences'], account('PaperPlaza')],
  css: [['TAC、CDC 等（IEEE CSS）', 'TAC, CDC and more (IEEE CSS)'], ['IEEE 控制系统学会 PaperCept 账号', 'IEEE CSS PaperCept account']],
  ras: [['RA-L、ICRA 等（IEEE RAS）', 'RA-L, ICRA and more (IEEE RAS)'], ['IEEE 机器人与自动化学会 PaperCept 账号', 'IEEE RAS PaperCept account']],
  tcct: [['CCDC、CCC 等会议', 'CCDC, CCC and related conferences'], account('TCCT')],
  elsevier: journals('Elsevier', ['Elsevier 追踪链接', 'Elsevier tracking links']),
  elsevierCN: [cnLookup, cnLookup],
  emsubmit: [['Elsevier 新版投稿', 'Elsevier Submit your manuscript'], ['Elsevier 新版投稿账号', 'Elsevier submission account']],
  iop: journals('IOP', ['IOP 稿件号', 'IOP manuscript IDs']),
  aps: journals('Physical Review', ['APS 稿件号', 'APS manuscript codes']),
  ams: journals('AMS', ['AMS 链接与编号', 'AMS links and IDs']),
  ieice: journals('IEICE', ['IEICE 稿件号', 'IEICE manuscript IDs']),
  cmsworkshops: conferences('cmsworkshops', ['cmsworkshops 稿件号', 'cmsworkshops paper IDs']),
  mdpi: journals('MDPI'),
  wiley: journals('Wiley'),
  aip: [['AIP、SIAM、AGU 等期刊', 'AIP, SIAM, AGU and other journals'], ['AIP 通用账号', 'AIP shared account']],
  snapp: journals('Springer Nature'),
  tandf: journals('Taylor & Francis'),
  acs: journals('ACS'),
  openreview: manuscripts('OpenReview'),
  nestor: journals('A&A NESTOR', account('NESTOR')),
  frontiers: journals('Frontiers'),
  ssph: journals('SSPH+'),
  easychair: conferences('EasyChair'),
  eds: conferences('IEEE EDS'),
  ies: conferences('IEEE IES'),
  inderscience: journals('Inderscience'),
  editorialsystem: journals('Editorial System'),
  scicloud: journals('SciCloud'),
  yiigle: [['中华系列杂志', 'CMA journals'], ['中华系列杂志账号', 'CMA account']],
  peerj: journals('PeerJ'),
  dove: journals('Dove Medical Press'),
  optica: journals('Optica', account('Optica Prism')),
  jci: manuscripts('JCI / JCI Insight', account('JCI')),
  ijs: journals('Tech Science Press', account('IJS')),
  ame: journals('AME'),
  science: [['Science 系列期刊', 'Science journals'], account('Science')],
  spie: manuscripts('SPIE'),
  oae: manuscripts('OAE'),
  scholastica: manuscripts('Scholastica'),
  manuscriptmanager: journals('ManuscriptManager'),
  imrpress: manuscripts('IMR Press'),
  researchsquare: manuscripts('Research Square'),
  edas: [['EDAS 稿件', 'EDAS submissions'], ['EDAS 网页登录', 'EDAS website sign-in']],
  insticc: conferences('INSTICC Primoris'),
  web: [['你添加的投稿网站', 'Sites you added'], ['其他投稿网站', 'Other submission sites']],
};
function labelColumn(index) {
  const pairs = Object.entries(LABELS).map(([id, labels]) => [id, labels[index]]);
  return bilingual(Object.fromEntries(pairs));
}
export const PLATFORM_NAME = labelColumn(0);
export const ACCOUNT_LABEL = labelColumn(1);

/** 最近一次查询的时间（任一来源）。 */
export const lastCheckedAt = (state) => Math.max(0, ...Object.values(state.platforms || {}).map((p) => p.lastRunAt || 0)) || null;

export { STORE_REVIEW, storeOf } from './distribution.js';

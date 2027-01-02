// 投稿平台的网址规则：ScholarOne 的多台服务器，以及查询前要确认能访问的平台网址。

import { needCredential } from './errors.js';
import { L } from './i18n.js';

// 用户自行添加的 HTTP 网站必须由清单明确允许，activeTab 和备份都不能代替这项能力。
export function backgroundAllowed(url) {
  const protocol = new URL(url).protocol;
  return protocol === 'https:' || (protocol === 'http:' && chrome.runtime.getManifest().optional_host_permissions?.includes('http://*/*') === true);
}

export const pageOnlyHint = () => L('HTTP 网站仅在打开稿件列表并点击扩展图标时更新。', 'For HTTP sites, open the manuscript list and click the extension to update it.');

/** ScholarOne 服务器：mc（IEEE 和大多数期刊）、mc03（IEEE/CAA JAS 等）、mc04（SciELO、Duke UP 等）。各服务器的会话互不影响。 */
export const S1_HOST = /^mc\d*\.manuscriptcentral\.com$/i;

/** 站点标识：mc 上的只写路径（tii），其他服务器带上服务器名（mc03/ieee-jas）。旧版本存的站点都在 mc 上，不用迁移。 */
// broker 是登录中转，site 是新版网址前缀，两者都不能单独作刊名。
export const S1_SITE = /^(mc\d{1,4}\/)?(?!(?:broker|site|__proto__|constructor|prototype)$)[\w-]{1,64}$/i;

// 已存标识和门户返回值只接受站点名，不把任意 URL 当作站点。服务器仍是标识的一部分。
export function s1SiteKey(value) {
  const site = typeof value === 'string' && value.toLowerCase();
  return site && S1_SITE.test(site) ? site : null;
}

export const s1Sites = (list) => Array.isArray(list) ? [...new Set(list.map(s1SiteKey).filter(Boolean))] : [];
export const s1ItemKey = (key) => key.replace(/^scholarone:[^:]+:/, (prefix) => prefix.toLowerCase());

// 门户按期刊编号缓存站点。无效映射要删掉，否则会阻止下次重新发现。
export function s1SiteMap(entries) {
  return Object.fromEntries(Object.entries(entries || {}).flatMap(([id, entry]) => {
    const site = s1SiteKey(entry?.site);
    return site ? [[id, { ...entry, site }]] : [];
  }));
}

export function s1SiteOf(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (!S1_HOST.test(u.hostname)) return null;
  // 新版的登录、重设密码等页面在 /site/<期刊>/… 下
  const seg = u.pathname.toLowerCase().split('/');
  const path = (seg[1] === 'site' ? seg[2] : seg[1]) || '';
  if (!/^[\w-]{1,64}$/.test(path)) return null;
  const server = u.hostname.split('.')[0].toLowerCase();
  return s1SiteKey(server === 'mc' ? path : `${server}/${path}`);
}

function parts(site) {
  const m = /^(mc\d+)\/(.+)$/i.exec(site);
  return m ? { server: m[1].toLowerCase(), path: m[2] } : { server: 'mc', path: site };
}

export const s1Server = (site) => parts(site).server;
const s1Origin = (site) => `https://${s1Server(site)}.manuscriptcentral.com`;
export const s1Url = (site) => `${s1Origin(site)}/${parts(site).path}`;
export const s1Pattern = (site) => `${s1Origin(site)}/*`;

/** 包括 mc 在内，浏览器都可能限制清单中已声明的网站访问。每台服务器只查一次。 */
export async function s1Ungranted(...lists) {
  const sites = [...new Set(lists.flat().filter(Boolean))];
  const denied = new Set();
  for (const origin of new Set(sites.map(s1Pattern))) {
    if (!await chrome.permissions.contains({ origins: [origin] })) denied.add(origin);
  }
  return sites.filter((site) => denied.has(s1Pattern(site)));
}

/** 账号页里填的站点：tii、mc03/ieee-jas，或整段投稿网址。无法识别时返回 null。 */
export function parseS1Site(input) {
  const s = String(input || '').trim();
  if (!s) return null;
  if (/manuscriptcentral\.com/i.test(s)) return s1SiteOf(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  const m = /^(?:(mc\d*)\/)?([\w-]{1,64})\/?$/i.exec(s);
  if (!m) return null;
  const server = (m[1] || 'mc').toLowerCase();
  return s1SiteKey(server === 'mc' ? m[2] : `${server}/${m[2]}`);
}

// 这些平台的网址都在清单的必需权限里，安装时已经允许。查询前仍用它们确认一次：你在浏览器的扩展设置里
// 把网站访问改成「点击时」或「特定网站」后，这里会是未允许，界面据此请你再允许。
export const PERMISSION = {
  css: 'https://css.paperplaza.net/*',
  ras: 'https://ras.papercept.net/*',
  iop: 'https://oh0l6sxf16.execute-api.eu-west-1.amazonaws.com/*',
  aps: 'https://authors.aps.org/*',
  mdpi: 'https://susy.mdpi.com/*',
  wiley: 'https://authors.wiley.com/*',
  aip: 'https://*.peerx-press.org/*',
  snapp: 'https://*.springernature.com/*',
};

// 投稿门户和登录站点分开，连接时一次申请。T&F、ACS、OpenReview 各自的两个域名都使用可选权限。
export const EDITFLOW = 'https://ams.msp.org';
export const MSTRACK = 'https://www.ams.org/mstrack/';
export const CMSWORKSHOPS = 'https://cmsworkshops.com';
// 会议代码也是站点路径的唯一可变部分。网址只取这一段，不沿用查询参数或页面上的链接。
export function cmsConference(input) {
  const path = /^https:\/\/(?:www\.)?cmsworkshops\.com\/([\w-]+)\/Papers\/(?:Find)?PaperStatus\.asp(?:[?#]\S*)?$/i.exec(input);
  const code = path?.[1] || input;
  return /^[a-z0-9][\w-]{0,59} ?\d{4}$/i.test(code) ? code.replace(' ', '').toUpperCase() : null;
}
export const CONFCOMM = { eds: 'https://confcomm.ieee-eds.org', ies: 'https://confcomm.ieee-ies.org' };
// Frontiers 各站使用独立的账号和会话。只授予本站的看板、接口和登录页权限。
export const FRONTIERS = { frontiers: 'frontiersin.org', ssph: 'ssph-journal.org' };
const frontiersOrigins = (sub) => Object.fromEntries(Object.entries(FRONTIERS).map(([id, domain]) => [id, `https://${sub}.${domain}/*`]));
export const EASYCHAIR = 'https://easychair.org';
export const INSTICC = 'https://www.insticc.org';
export const insticcLogin = url => /^https:\/\/www\.insticc\.org\/Primoris\/Default\.aspx\/?(?:[?#]|$)/i.test(url);
export const EDAS = 'https://edas.info';
export const INDERSCIENCE = 'https://www.indersciencesubmissions.com';
export const PEERJ = 'https://peerj.com';
export const peerjLogin = (url) => /^https:\/\/peerj\.com\/login\/?(?:[?#]|$)/.test(url);
export const OPTICA = 'https://prism.optica.org';
export const opticaLogin = (url) => /^https:\/\/prism\.optica\.org\/Account\/Login\/?(?:[?#]|$)/i.test(url);
export const DOVE = 'https://www.dovepress.com';
export const JCI = 'https://www.the-jci.org';
export const JCI_LOGIN = JCI + '/controllers/SessionController.php?action=loginWithJms';
export const IJS = 'https://ijs.tspsubmission.com';
export const ijsLogin = (url) => /^https:\/\/ijs\.tspsubmission\.com\/page\/index\.html#\/c\/login\/?(?:\?|$)/.test(url);
export const RESEARCH_SQUARE = 'https://www.researchsquare.com';
export const PROPUB = { imrpress: 'https://submit.imrpress.com' };
export const SCHOLASTICA = 'https://app.scholasticahq.com';
export const SCHOLASTICA_SIGN_IN = SCHOLASTICA + '/api/auth/sign_in.json';
export const YIIGLE = 'https://author.medpress.yiigle.com';
const yiiglePages = /^https:\/\/author\.medpress\.yiigle\.com\/myManuscript\/([\w-]{1,64})\/a[12345]\/?(?:[?#]|$)/;
export const yiigleJournal = url => yiiglePages.exec(url)?.[1] || null;
export const SCICLOUD = 'https://www.scicloudcenter.com';
export const EDITORIAL_SYSTEM = 'https://www.editorialsystem.com';
export const SCIENCE = 'https://cts.sciencemag.org';
export const NESTOR = 'https://nestor.aanda.org';
export const ELSEVIER_CN = 'https://webapps.elsevier.cn/st-wechat/';
export const ELSEVIER_CN_QUERY = ELSEVIER_CN + 'manuscript-query';
export const ELSEVIER_CN_STATUS = ELSEVIER_CN + 'manuscript-status';
export const EM_SUBMIT = 'https://submit.editorialmanager.com';
export const EM_CORE = 'https://core.submit.editorialmanager.com';
export const EM_ID = 'https://id.editorialmanager.com';
export const SITE_PERMISSION = { ...PERMISSION,
  elsevierCN: 'https://webapps.elsevier.cn/*',
  insticc: INSTICC + '/*',
  edas: EDAS + '/*',
  manuscriptmanager: 'https://*.manuscriptmanager.net/*',
  imrpress: PROPUB.imrpress + '/*',
  researchsquare: RESEARCH_SQUARE + '/*',
  scholastica: SCHOLASTICA + '/*',
  cmsworkshops: CMSWORKSHOPS + '/*',
  oae: 'https://www.oaecenter.com/*',
  spie: 'https://authorhub.spie.org/*',
  ame: 'https://*.amegroups.org/*',
  yiigle: YIIGLE + '/*',
  scicloud: SCICLOUD + '/*',
  eds: CONFCOMM.eds + '/*', ies: CONFCOMM.ies + '/*',
  ieice: 'https://review.ieice.org/*', ams: EDITFLOW + '/*', easychair: EASYCHAIR + '/*', inderscience: INDERSCIENCE + '/*', editorialsystem: EDITORIAL_SYSTEM + '/*', dove: DOVE + '/*', peerj: PEERJ + '/*', optica: OPTICA + '/*', jci: JCI + '/*', ijs: IJS + '/*', science: SCIENCE + '/*', ...frontiersOrigins('myfrontiers'), emsubmit: EM_SUBMIT + '/*', nestor: NESTOR + '/*', tandf: 'https://rp.tandfonline.com/*', acs: 'https://publish.acs.org/*', openreview: 'https://api2.openreview.net/*' };
export const LOGIN_PERMISSION = { ame: 'https://auth.amegroups.cn/*', spie: 'https://oauth.spie.org/*', ...frontiersOrigins('www'), emsubmit: EM_ID + '/*', mdpi: 'https://auth.mdpi.com/*', tandf: 'https://accounts.taylorfrancis.com/*', acs: 'https://login.acs.org/*', openreview: 'https://openreview.net/*' };

// Ivyspring 各刊的登录会话独立，和其他 web 网站一样只申请当前刊的访问权限。
const IVYSPRING = {
  'https://www.medsci.org': 'International Journal of Medical Sciences',
  'https://www.thno.org': 'Theranostics',
  'https://www.ijbs.com': 'International Journal of Biological Sciences',
  'https://www.jcancer.org': 'Journal of Cancer',
};
export function ivyspringJournal(url) {
  if (!URL.canParse(url)) return null;
  const u = new URL(url);
  return !u.username && !u.password && /^\/ms\/(status|userlogin)$/.test(u.pathname) ? IVYSPRING[u.origin] || null : null;
}
export const ivyspringHint = () => L('每次登录都要验证码，请在期刊网站登录后再读取。', 'Each sign-in requires a CAPTCHA. Sign in on the journal site before checking.');

// 同域还有旧版 EM 的作者菜单，只把新版列表和指回本刊的 Elsevier 登录入口归到新版。
export const emJournalCode = (s) => typeof s === 'string' && /^[a-z0-9][\w-]{0,63}$/i.test(s) ? s : null;
const emPages = /^https:\/\/submit\.editorialmanager\.com\/([a-z0-9][\w-]{0,63})\/submissions\/?(?:[?#]|$)/i;
export function emIdentityJournal(url, callback) {
  if (!URL.canParse(url)) return null;
  const u = new URL(url);
  if (u.origin !== EM_ID || u.username || u.password || u.pathname !== '/') return null;
  const q = u.searchParams;
  const code = emJournalCode(q.get('journalAcronym'));
  if (!code || q.get('provider') !== 'ELSEVIER' || q.get('redirectUrl') !== callback(code)) return null;
  return ['provider', 'journalAcronym', 'redirectUrl'].every((k) => q.getAll(k).length === 1) ? code : null;
}
export const emLoginJournal = (url) => emIdentityJournal(url, code => EM_SUBMIT + '/' + code + '/login-callback');
export const emJournal = (url) => emPages.exec(url)?.[1] || emLoginJournal(url);

export const scienceLogin = (url) => /^https:\/\/cts\.sciencemag\.org\/scc\/?#\/login\/?(?:\?|$)/.test(url);
export const frontiersLogin = (url, id = 'frontiers') => /^https:\/\/www\.([^/]+)\/people\/login\/?(?:[?#]|$)/.exec(url)?.[1] === FRONTIERS[id];
export const acsLogin = (url) => /^https:\/\/login\.acs\.org\/u\/login\/?(?:[?#]|$)/.test(url || '');
export const spieLogin = (url) => /^https:\/\/oauth\.spie\.org\/Account\/Login(?:Options|WithPassword)?\/?(?:[?#]|$)/.test(url);
export const openreviewLogin = (url) => /^https:\/\/openreview\.net\/login\/?(?:[?#]|$)/.test(url);

// 同一账号可登录不同期刊。只连接本刊的作者入口，不把编辑后台、注册页或草稿当作期刊。
export const esJournalCode = (code) => typeof code === 'string' && /^(?!(?:editor|reviewer|constructor|prototype|user-agreement|personal-data|privacy-policy)$)[a-z0-9][\w-]{0,63}$/i.test(code);
export const ES_LISTS = {
  sent: 'Manuscripts submitted to editors',
  final: 'Manuscripts with final decisions',
  coauthored: 'Manuscripts you have co-authored',
  withdrawn: 'Withdrawn manuscripts',
};
export function esJournal(url) {
  if (!URL.canParse(url)) return null;
  const u = new URL(url);
  if (u.origin !== EDITORIAL_SYSTEM || u.username || u.password) return null;
  const m = /^\/([^/]+)\/(?:dashboard\/|author\/([^/]+)\/)?$/.exec(u.pathname);
  return esJournalCode(m?.[1]) && (!m[2] || Object.hasOwn(ES_LISTS, m[2])) ? m[1] : null;
}
export const esHome = (code) => EDITORIAL_SYSTEM + '/' + code + '/';

// SciCloud 各刊的会话按路径隔离，刊代码区分大小写。HTTP 作者页也能发起连接，查询和登录只走 HTTPS。
export const sciJournalCode = (code) => typeof code === 'string' && /^(?!(?:Portal|constructor|prototype)$)[a-z][\w-]{0,63}$/i.test(code);
function sciJournal(url) {
  const code = /^https?:\/\/www\.scicloudcenter\.com\/([^/]+)\/author\/[\w-]+\/?(?:[?#]|$)/.exec(url)?.[1];
  return sciJournalCode(code) ? code : null;
}

const journalSubdomain = (code) => typeof code === 'string' && /^(?!(?:constructor|prototype)$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(code);
export const mmCode = code => code !== 'www' && journalSubdomain(code);
export function mmPage(url) {
  const m = /^https:\/\/([a-z0-9-]+)\.manuscriptmanager\.net\/sLib\/(v\d+)\/(authordash2\.php|login\.php|router\.php\/login\/auth)(?:[?#]|$)/.exec(url);
  if (!m || !mmCode(m[1])) return null;
  return { code: m[1], version: m[2], page: m[3].split('.')[0] };
}
function mmJournal(url) {
  const page = mmPage(url);
  return page?.page === 'authordash2' ? page.code : null;
}

// AME 各刊用独立子域名，单点登录共用。仅从作者列表提取刊代码。
export const ameJournalCode = journalSubdomain;
export function ameJournal(url) {
  const code = /^https:\/\/([^.]+)\.amegroups\.org\/author(?:\/index(?:\/(?:active|completed))?)?\/?(?:[?#]|$)/.exec(url)?.[1];
  return ameJournalCode(code) ? code : null;
}

export function ameLoginJournal(url) {
  if (!/^https:\/\/auth\.amegroups\.cn\/sign-in\/?\?/.test(url)) return null;
  const service = new URL(url).searchParams.getAll('service');
  if (service.length !== 1 || !/^https:\/\/[a-z0-9-]+\.amegroups\.org\/login\?source=[^&#]+$/.test(service[0])) return null;
  const back = new URL(service[0]);
  return ameJournal(back.origin + back.searchParams.get('source'));
}

export const easychairLogin = (url) => /^https:\/\/easychair\.org\/account\/signin(?:_timeout)?\/?(?:[?#]|$)/.test(url);

// 登录页是 /login/<期刊>，看板和稿件页是 /<期刊>/…，/dashboard 由服务器选择期刊。
export const nestorLogin = (url) => /^https:\/\/nestor\.aanda\.org\/login(?:\/[\w-]{1,64})?\/?(?:[?#]|$)/.test(url);
export function nestorJournal(url) {
  if (!URL.canParse(url)) return null;
  const u = new URL(url);
  if (u.origin !== NESTOR || u.username || u.password) return null;
  const [, first, second] = u.pathname.split('/');
  if (!second || ['redirect', 'dashboard', 'logout'].includes(first)) return null;
  const code = first === 'login' ? second : first;
  return code && /^[a-z][\w-]{0,63}$/i.test(code) ? code : null;
}

/** 统一账号站点还服务于其他产品，只在投稿门户发起的登录页使用投稿账号。 */
export function tandfLogin(url) {
  if (!URL.canParse(url)) return false;
  const u = new URL(url);
  if (u.origin !== 'https://accounts.taylorfrancis.com' || u.pathname !== '/identity/' || !u.hash.startsWith('#/login?')) return false;
  const back = new URLSearchParams(u.hash.slice('#/login?'.length)).get('redirect_uri');
  return /^https?:\/\/new-api\.taylorfrancis\.com\/user-auth\/callback(?:\/|$)/.test(back || '');
}

// ORCID 账号只在 orcid.org 记住和填写。具体回跳和按刊规则见下方两个识别函数。
export const ORCID_PERMISSION = 'https://orcid.org/*';

/** ORCID 登录完跳回的地址（redirect_uri）→ 平台。SIAM、Frontiers 和 NESTOR 另见 orcidReturnOf。 */
const ORCID_RETURN = {
  mdpi: 'https://auth.mdpi.com/orcid/login',
  snapp: 'https://idp-external-authenticator.springernature.com/orcid/post-auth',
  wiley: 'https://scienceconnect.io/proxy/api/oauth/2/orcid/callback',
  tandf: 'https://api.taylorfrancis.com/v2/auth/user/auth/orcid/callback',
};

/** 平台上用 ORCID 登录的记号：SIAM 按期刊（aip:<网站>），其他按平台。不是这几个平台时返回 null。 */
export function orcidKeyOf(platform, url) {
  if (platform === 'frontiers') return frontiersLogin(url) ? platform : null;
  if (platform === 'nestor') return nestorLogin(url) ? platform : null;
  if (platform === 'tandf') return tandfLogin(url) ? platform : null;
  if (platform === 'aip') {
    const site = pxpSite(url);
    return site && isSiam(site) ? `aip:${site}` : null;
  }
  return Object.hasOwn(ORCID_RETURN, platform) ? platform : null;
}

/** orcid.org 上的登录页、授权页是在给哪个平台登录（看 redirect_uri）；不认识的返回 null。 */
export function orcidReturnOf(url) {
  if (!URL.canParse(url)) return null;
  const u = new URL(url);
  if (u.origin !== 'https://orcid.org' || u.username || u.password) return null;
  const redirects = u.searchParams.getAll('redirect_uri');
  if (redirects.length !== 1 || !URL.canParse(redirects[0])) return null;
  const r = new URL(redirects[0]);
  if (r.username || r.password) return null;
  // Frontiers 实测仅确认了客户端和回跳主机。
  if (r.origin === 'https://identityprovider.frontiersin.org' &&
    u.searchParams.get('client_id') === 'APP-4DPEW6SVSNQHKC8G') return 'frontiers';
  // 回跳路径未实测，只认 NESTOR 本站的 ORCID 路径。
  if (r.origin === NESTOR && /\/orcid(?:\/|$)/i.test(r.pathname)) return 'nestor';
  if (pxpSite(r.href)) return orcidKeyOf('aip', r.href);
  return Object.keys(ORCID_RETURN).find((k) => ORCID_RETURN[k] === r.origin + r.pathname) || null;
}

// 额外的查询源与投稿站、登录站一起检查。Inderscience 可能跳到不带 www 的站点登录和查询。
const API_PERMISSION = { ams: 'https://www.ams.org/*', ...frontiersOrigins('ebhub-api'), emsubmit: EM_CORE + '/*', inderscience: 'https://indersciencesubmissions.com/*' };

/** 平台要用的网站权限：查询的网站，加上要填表的登录页（有的话）。连接、保存账号时一起申请。 */
export const platformOrigins = (id) => [SITE_PERMISSION[id], API_PERMISSION[id], LOGIN_PERMISSION[id]].filter(Boolean);
export const queryOrigins = (id) => API_PERMISSION[id] ? platformOrigins(id) : [SITE_PERMISSION[id]];

/** MDPI 仅允许投稿站时也能查询，eJournalPress 按期刊申请。 */
export const connectionOrigins = (id, site = SITE_PERMISSION[id]) => id === 'mdpi' || id === 'aip' ? [site] : platformOrigins(id);

export async function requireAccess(id, message) {
  if (!(await chrome.permissions.contains({ origins: connectionOrigins(id) }))) throw needCredential(message);
}

/**
 * Editorial Manager 期刊属于哪家出版社：只认页面上指向出版社自己网站的链接或图片（elsevier.com、springer.com……），
 * 不认 Editorial Manager 和 Aries 自己的链接（Aries 属于 Elsevier，所有期刊的页脚都可能有）。
 * 一家都没有、或者两家都有时返回 null，不猜。
 */
const PUBLISHER_HOSTS = [
  ['elsevier', /\b(?:href|src)\s*=\s*["']https?:\/\/(?:[\w-]+\.)*(?:elsevier\.com|sciencedirect\.com|cell\.com)(?=[/:?#\"'])/i],
  ['springer-nature', /\b(?:href|src)\s*=\s*["']https?:\/\/(?:[\w-]+\.)*(?:springer\.com|springernature\.com|biomedcentral\.com|nature\.com|springeropen\.com)(?=[/:?#\"'])/i],
];
export function publisherOfPage(html) {
  const hits = PUBLISHER_HOSTS.filter(([, re]) => re.test(html || '')).map(([id]) => id);
  return hits.length === 1 ? hits[0] : null;
}

// 期刊用独立 HTTPS 子域名。www 通常是普通官网，只登记已确认的 PNAS Central。
// 除专用的 Peer X-Press 外还必须是 main.plex。
// content/login.js 是非模块脚本，同步规则见其中的 isEjp，test/ejp.test.mjs 对照检查。
export const PXP_SITE = /^www\.pnascentral\.org$|^(?!www\.)(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){2,}[a-z]{2,63}$/;
export const isSiam = (site) => /^[a-z0-9-]+\.siam\.org$/.test(site);
export const isGems = (site) => site.endsWith('-submit.agu.org');
export const pxpNeedsGrant = (site) => !/^[a-z0-9-]+\.peerx-press\.org$/.test(site);
export const pxpPattern = (site) => 'https://' + site + '/*';
export const SIAM_PERMISSION = 'https://*.siam.org/*';
export const MSUBMIT_PERMISSION = 'https://*.msubmit.net/*';
export const isMsubmit = (site) => /^[a-z0-9-]+\.msubmit\.net$/.test(site);

// eJP 跳转的 CONNECT 租户。只认单层 HTTPS 子域和登录路径，Wiley、IEEE 各走自己的登录流程。
export function ejpConnectHost(url) {
  if (!URL.canParse(url)) return null;
  const u = new URL(url);
  if (u.protocol !== 'https:' || u.port || u.username || u.password || !/^\/login(?:\/|$)/.test(u.pathname)) return null;
  return /^(?!(?:wiley|ieee-rex)\.)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.scienceconnect\.io$/.test(u.hostname) ? u.hostname : null;
}

// 后台能看到跳转时只申请该租户。只在标签页里跳转、浏览器隐藏目标网址时，按 msubmit 申请 CONNECT 可选权限。
export function ejpConnectPermission(site, host) {
  if (host && ejpConnectHost('https://' + host + '/login') === host) return pxpPattern(host);
  return isMsubmit(site) ? 'https://*.scienceconnect.io/*' : null;
}

export function pxpSite(url) {
  if (!URL.canParse(url)) return null;
  const u = new URL(url);
  if (u.protocol !== 'https:' || u.port || u.username || u.password || !PXP_SITE.test(u.hostname)) return null;
  return !pxpNeedsGrant(u.hostname) || u.pathname === '/cgi-bin/main.plex' ? u.hostname : null;
}

function ejpPage(url) {
  if (!pxpSite(url)) return false;
  const u = new URL(url);
  return u.pathname === '/cgi-bin/main.plex' && !u.searchParams.getAll('form_type').includes('logout');
}

function frontiersSite(id, name) {
  const domain = FRONTIERS[id];
  return {
    connectFirst: true, injectLogin: (host) => host === 'www.' + domain, loginObserver: 'content/frontiers.js',
    connectHint: ['连接 ' + name, 'Connect ' + name], name, site: [name, name],
    host: { test: (host) => host === 'myfrontiers.' + domain || host === 'review.' + domain },
  };
}

/**
 * 沿用网页登录会话查询。OAE、EDAS 和中华系列过期后需要本人到网站验证。site 给出中英文登录提示用的站名。
 * connectFirst：先连接才能记账号。独立登录站的脚本只接收已核对的登录入口，同站脚本也会上报看板。
 * host：在这些网站上点扩展图标时提供「连接」；pages：登录后会打开的页面。默认可据此自动连接（你断开过的除外），
 * 需要先连接的平台仅在 autoConnect 为真时检查已打开的页面。
 * 平台若卡在「登录已过期」，一分钟后再查一次；AIP 还会把这本期刊加进来（AIP 的登录页和主页是同一个网址，由页面脚本判断是否已登录）。
 */
export const SESSION_SITES = {
  emsubmit: {
    injectLogin: (host) => host === 'id.editorialmanager.com',
    connectFirst: true, twoStep: true, autoConnect: true, journalOf: emJournal,
    get name() { return L('Elsevier 新版投稿', 'Elsevier Submit your manuscript'); }, site: ['submit.editorialmanager.com', 'submit.editorialmanager.com'], host: /^submit\.editorialmanager\.com$/, pages: emPages,
  },
  acs: {
    connectFirst: true, injectLogin: (host) => host === 'login.acs.org',
    connectHint: ['连接 ACS 投稿中心', 'Connect to ACS Publishing Center'],
    name: 'ACS Publishing Center', site: ['publish.acs.org', 'publish.acs.org'], host: /^(publish|acsparagonplus)\.acs\.org$/, pages: /^https:\/\/publish\.acs\.org\/app\/(dashboard|home)\/?(?:[?#]|$)/,
  },
  oae: {
    connectFirst: true, autoConnect: true,
    connectHint: ['每次登录都要验证码，请在网页上登录后点扩展图标。', 'Each sign-in requires verification. Sign in on the website, then click the extension icon.'],
    name: 'OAE Publishing', site: ['www.oaecenter.com', 'www.oaecenter.com'],
    host: /^(?:www\.)?oaecenter\.com$/, pages: /^https:\/\/www\.oaecenter\.com\/(?:author_manuscript|co_authored_manscripts)\/?(?:[?#]|$)/,
  },
  spie: {
    connectFirst: true, injectLogin: (host) => host === 'oauth.spie.org',
    connectHint: ['连接 SPIE AuthorHub', 'Connect SPIE AuthorHub'],
    name: 'SPIE AuthorHub', site: ['authorhub.spie.org', 'authorhub.spie.org'],
    host: /^authorhub\.spie\.org$/, pages: /^https:\/\/authorhub\.spie\.org\/dashboard\/?(?:[?#]|$)/,
  },
  openreview: {
    connectFirst: true, injectLogin: () => true,
    connectHint: ['连接 OpenReview', 'Connect OpenReview'],
    name: 'OpenReview', site: ['openreview.net', 'openreview.net'], host: /^openreview\.net$/, pages: /^https:\/\/openreview\.net\/(?!login(?:[/?#]|$)|logout(?:[/?#]|$))/,
  },
  science: {
    connectFirst: true, injectLogin: () => true, loginObserver: 'content/science.js',
    connectHint: ['连接 Science', 'Connect Science'],
    name: 'Science', site: ['Science', 'Science'], host: /^cts\.sciencemag\.org$/,
    pages: /^https:\/\/cts\.sciencemag\.org\/scc\/?(?:$|#\/(?!login\b|logout\b|register\b))/,
  },
  frontiers: {
    ...frontiersSite('frontiers', 'Frontiers'),
    // 邮箱或 ORCID 登录可能回到官网首页或原页面。离开登录页后仍须用项目接口确认会话。
    pages: /^https:\/\/(?:myfrontiers\.frontiersin\.org\/(?:overview|assignments)?\/?(?:[?#]|$)|www\.frontiersin\.org\/(?!people\/login(?:[/?#]|$)))/,
  },
  ssph: {
    ...frontiersSite('ssph', 'SSPH+'), autoConnect: true,
    pages: /^https:\/\/myfrontiers\.ssph-journal\.org\/(?:overview|projects)\/?(?:[?#]|$)/,
  },
  eds: {
    connectFirst: true, directLogin: true, name: 'IEEE EDS', site: ['IEEE EDS', 'IEEE EDS'],
    pages: /^https:\/\/confcomm\.ieee-eds\.org\/app\//,
  },
  ies: {
    connectFirst: true, directLogin: true, name: 'IEEE IES', site: ['IEEE IES', 'IEEE IES'],
    pages: /^https:\/\/confcomm\.ieee-ies\.org\/app\//,
  },
  easychair: {
    connectFirst: true, injectLogin: () => true, reportedByScript: true,
    connectHint: ['连接 EasyChair', 'Connect EasyChair'],
    name: 'EasyChair', site: ['EasyChair', 'EasyChair'], host: /^easychair\.org$/, pages: /^https:\/\/easychair\.org\//,
  },
  insticc: {
    connectFirst: true, autoConnect: true, directLogin: true, injectLogin: () => true,
    name: 'INSTICC Primoris', site: ['www.insticc.org', 'www.insticc.org'],
    pages: /^https:\/\/www\.insticc\.org\/Primoris\/person\/(?:PersonalPage|author\/AuthorsHome)\.aspx(?:[?#]|$)/i,
  },
  edas: {
    connectFirst: true, autoConnect: true, name: 'EDAS', site: ['edas.info', 'edas.info'],
    connectHint: ['每次登录都要人机验证，请在 edas.info 登录。', 'Each sign-in requires verification. Sign in at edas.info.'],
    pages: /^https:\/\/edas\.info\/(?!(?:login|logout)\.php(?:[?#]|$))/,
  },
  yiigle: {
    connectFirst: true, autoConnect: true, pages: yiiglePages, journalOf: yiigleJournal,
    get name() { return L('中华系列杂志', 'CMA journals'); }, site: ['中华医学会杂志社作者中心', 'the CMA author center'],
    connectHint: ['请在网页上登录中华医学会杂志社作者中心，打开「我的稿件」后点扩展图标', 'Sign in to the CMA author center, open My Manuscripts and click the extension icon'],
  },
  scicloud: {
    connectFirst: true, journalFromPage: sciJournal, validJournal: sciJournalCode,
    connectHint: ['在各刊作者页点扩展图标连接', 'Click the extension icon on each journal’s author page'],
    name: 'SciCloud', site: ['科学出版社 SciCloud', 'SciCloud'], pages: { test: (url) => !!sciJournal(url) },
  },
  ame: {
    connectFirst: true, autoConnect: true, journalFromPage: ameJournal, validJournal: ameJournalCode,
    connectHint: ['在期刊的作者列表页点扩展图标连接', 'Click the extension icon on the journal’s author list'],
    name: 'AME', site: ['AME 期刊网站', 'the AME journal site'], pages: { test: (url) => !!ameJournal(url) },
  },
  editorialsystem: {
    journalFromPage: esJournal, validJournal: esJournalCode,
    connectFirst: true, injectLogin: () => true, reportedByScript: true,
    connectHint: ['在作者列表页点扩展图标连接', 'Click the extension icon on the author list to connect'],
    name: 'Editorial System', site: ['Editorial System', 'Editorial System'], pages: { test: (url) => !!esJournal(url) },
  },
  peerj: {
    connectFirst: true, injectLogin: () => true, reportedByScript: true,
    connectHint: ['连接 PeerJ', 'Connect PeerJ'],
    name: 'PeerJ', site: ['peerj.com', 'peerj.com'], host: /^peerj\.com$/, pages: /^https:\/\/peerj\.com\//,
  },
  optica: {
    connectFirst: true, injectLogin: () => true, reportedByScript: true,
    connectHint: ['连接 Optica Prism', 'Connect Optica Prism'],
    name: 'Optica Prism', site: ['prism.optica.org', 'prism.optica.org'],
    host: /^prism\.optica\.org$/, pages: /^https:\/\/prism\.optica\.org\//,
  },
  dove: {
    connectFirst: true, injectLogin: () => true, reportedByScript: true,
    connectHint: ['连接 Dove Medical Press', 'Connect Dove Medical Press'],
    name: 'Dove Medical Press', site: ['Dove Medical Press', 'Dove Medical Press'],
    host: /^www\.dovepress\.com$/, pages: /^https:\/\/www\.dovepress\.com\//,
  },
  ijs: {
    connectFirst: true, autoConnect: true, injectLogin: () => true,
    name: 'Tech Science Press IJS', site: ['ijs.tspsubmission.com', 'ijs.tspsubmission.com'],
    host: /^ijs\.tspsubmission\.com$/, pages: /^https:\/\/ijs\.tspsubmission\.com\/page\/index\.html#\/v2\/home(?:\/|\?|$)/,
  },
  manuscriptmanager: {
    connectFirst: true, autoConnect: true, journalFromPage: mmJournal, validJournal: mmCode,
    connectHint: ['在各刊作者主页点扩展图标连接', 'Click the extension icon on each journal’s author dashboard'],
    name: 'ManuscriptManager', site: ['ManuscriptManager', 'ManuscriptManager'], pages: { test: url => !!mmJournal(url) },
  },
  imrpress: {
    connectFirst: true, autoConnect: true, directLogin: true, injectLogin: () => true,
    name: 'IMR Press', site: ['IMR Press', 'IMR Press'],
    pages: /^https:\/\/submit\.imrpress\.com\/(?:dashboard|author\/(?:submitted-manuscripts|co-author-manuscripts))\/?(?:[?#]|$)/,
  },
  researchsquare: {
    connectFirst: true, autoConnect: true, directLogin: true, injectLogin: () => true,
    name: 'Research Square', site: ['Research Square', 'Research Square'],
    pages: /^https:\/\/www\.researchsquare\.com\/home\/?(?:[?#]|$)/,
  },
  scholastica: {
    connectFirst: true, autoConnect: true, directLogin: true, injectLogin: () => true,
    name: 'Scholastica', site: ['Scholastica', 'Scholastica'],
    pages: /^https:\/\/app\.scholasticahq\.com\/(?!login(?:[/?#]|$)|users\/sign_(?:in|up|out)(?:[/?#]|$))/,
  },
  jci: {
    connectFirst: true,
    name: 'JCI / JCI Insight', site: ['www.the-jci.org', 'www.the-jci.org'],
    host: /^www\.the-jci\.org$/, pages: /^https:\/\/www\.the-jci\.org\/controllers\/ViewContextController\.php\?action=view(?:&|$)/,
  },
  inderscience: {
    connectFirst: true, injectLogin: () => true, reportedByScript: true,
    connectHint: ['连接 Inderscience', 'Connect Inderscience'],
    name: 'Inderscience', site: ['Inderscience Submissions', 'Inderscience Submissions'],
    host: /^(?:www\.)?indersciencesubmissions\.com$/, pages: /^https:\/\/(?:www\.)?indersciencesubmissions\.com\//,
  },
  nestor: {
    connectFirst: true, journalOf: nestorJournal, injectLogin: () => true,
    connectHint: ['在期刊网站点扩展图标连接', 'Click the extension icon on the journal site to connect'],
    name: 'A&A NESTOR', site: ['nestor.aanda.org', 'nestor.aanda.org'], host: /^nestor\.aanda\.org$/, pages: /^https:\/\/nestor\.aanda\.org\/(?:[a-z][\w-]{0,63}\/)?dashboard\/?(?:[?#]|$)/i,
  },
  tandf: {
    connectFirst: true, injectLogin: (host) => host === 'accounts.taylorfrancis.com',
    connectHint: ['连接投稿门户', 'Connect to the Submission Portal'],
    name: 'Taylor & Francis', site: ['投稿门户', 'Submission Portal'], host: /^rp\.tandfonline\.com$/, pages: /^https:\/\/rp\.tandfonline\.com\/(?:dashboard\/?)?(?:[?#]|$)/,
  },
  mdpi: { name: 'MDPI', site: ['susy.mdpi.com', 'susy.mdpi.com'], host: /^susy\.mdpi\.com$/, pages: /^https:\/\/susy\.mdpi\.com\/user\/(?!login|logout|register|forgot|reset)/ },
  wiley: {
    twoStep: true,
    name: 'Wiley', site: ['authors.wiley.com', 'authors.wiley.com'], host: /^(authors|submission)\.wiley\.com$/, pages: /^https:\/\/authors\.wiley\.com\/dashboard(?!\/error|\/api)/,
  },
  snapp: {
    twoStep: true,
    name: 'Springer Nature', site: ['submission.springernature.com', 'submission.springernature.com'], host: /^(submission|snapp)\.springernature\.com$/,
    pages: /^https:\/\/(?:submission\.springernature\.com\/(?:your-submissions|submission-details\/)|link\.springernature\.com\/home\/submissions\/?(?:[?#]|$))/,
  },
  aip: {
    reportedByScript: true, injectLogin: () => true,
    connectHint: ['登录期刊网站后点扩展图标连接', 'Sign in to your journal site, then click the extension icon'],
    name: 'AIP / SIAM / AGU', site: ['期刊网站', 'your journal site'], pages: { test: ejpPage },
  },
};

const ORIGIN_SITES = { researchsquare: RESEARCH_SQUARE, insticc: INSTICC, edas: EDAS, scholastica: SCHOLASTICA, ...PROPUB, ...CONFCOMM };

/** 网址属于哪个 SESSION_SITES 平台（点扩展图标时据此提供「连接」）。 */
export function sessionSiteOf(url) {
  if (SESSION_SITES.snapp.pages.test(url)) return 'snapp';
  if (emJournal(url)) return 'emsubmit';
  const submission = /^https:\/\/(?:www\.)?([^/]+)\/submission(?:[/?#]|$)/.exec(url)?.[1];
  for (const [id, domain] of Object.entries(FRONTIERS)) if (frontiersLogin(url, id) || submission === domain) return id;
  if (acsLogin(url)) return 'acs';
  if (spieLogin(url)) return 'spie';
  if (tandfLogin(url)) return 'tandf';
  if (esJournal(url)) return 'editorialsystem';
  if (yiigleJournal(url)) return 'yiigle';
  if (sciJournal(url)) return 'scicloud';
  if (mmJournal(url)) return 'manuscriptmanager';
  if (ameJournal(url)) return 'ame';
  if (pxpSite(url)) return 'aip';
  if (!URL.canParse(url)) return null;
  const u = new URL(url);
  if (!u.username && !u.password) {
    for (const [id, origin] of Object.entries(ORIGIN_SITES)) if (u.origin === origin) return id;
  }
  const id = Object.keys(SESSION_SITES).find(key => SESSION_SITES[key].host?.test(u.hostname));
  if (!id) return null;
  // 这里只选弹窗的连接入口。MDPI、Wiley 和 Snapp 延续按主机识别，自动登录另查具体地址。
  if (['mdpi', 'wiley', 'snapp'].includes(id)) return id;
  if (u.protocol !== 'https:' || u.port) return null;
  if ((u.username || u.password) && !['acs', 'openreview', 'tandf'].includes(id)) return null;
  return id;
}

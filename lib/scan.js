// 识别作者页的稿件、文件夹、同源框架和专用站点入口。
// HotCRP、JournalX 和勤云等可从入口继续读取，不能只凭 tables 为零判断页面无效。

import { hotcrpHome } from './hotcrp.js';
import { qinyunPage } from './qinyun.js';
import { fmtDate, ojs2SubmittedAt, stageOf } from './normalize.js';
import { emSite } from './em.js';
import { EM_CLASSIC } from './em-login.js';
import { reviewPage } from './reviews.js';
import { classicFolders, journalX3Page, journalXFolder, journalXHome, journalXLabel, journalXSite } from './journalx.js';
import { AUTHOR, ojs2Document, ojs2Route, ojs2Rows, ojsListPath, ojsSite, ojsUser } from './ojs.js';
import { cmsConference } from './hosts.js';

const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
const text = (el) => clean(el?.textContent);
export const cut = (value, limit) => clean(String(value ?? '')).slice(0, limit);

/** 表头文字 → 列的含义。按顺序匹配，第一个命中的算数（"Status Date" 是日期，不是状态）。 */
const COLUMNS = [
  ['id', /^((manuscript|submission|paper|article|ms|tracking|reference|ref)\.?\s*(number|no\.?|num\.?|id|#)|(manuscript|submission|paper)\s*#|id|#|no\.?|稿件号|(稿件|投稿|论文|文章)?(编号|稿号))$/i],
  ['title', /^((manuscript|submission|paper|article)\s+)?title\b|^(标题|题目|(论文|文章|稿件)(标题|题目|名称))$/i],
  ['status', /^((current|manuscript|submission|review|paper|article)\s+)?(status|stage)$|^current stage\b|^status\b(?!\s*date)|^decision( status)?$|^(当前|稿件|处理|审稿)?(状态|进度|阶段)$/i],
  ['submitted', /date submitted|^submitted( on| date)?$|^submission date|^(date )?received|^first received|^initial date|^(投稿|提交|收稿)(日期|时间)/i],
  ['updated', /status date|last (update|updated|modified|action|activity)|latest action|^updated|^decision date|^(状态|更新|处理)(日期|时间)|^最后更新/i],
  ['journal', /^(journal|conference|venue|publication)( name| title)?$|^(期刊|会议|刊物)(名称)?$/i],
];

const headerOf = (label) => clean(label.replace(/[▲▼↑↓⇅:：*]+/g, ' ')).toLowerCase();

export function columnOf(label) {
  const s = headerOf(label);
  if (!s || s.length > 40) return null;
  return COLUMNS.find(([, re]) => re.test(s))?.[0] || null;
}

const ROLE_TABLE = '[role=table],[role=grid],[role=treegrid]';
const ROLE_CELL = '[role=columnheader],[role=rowheader],[role=cell],[role=gridcell]';

/** 表格（或 ARIA 表格）的直接行，每行是单元格数组；嵌套表格里的行不算。 */
function gridOf(root) {
  if (root.tagName?.toUpperCase() === 'TABLE') {
    return [...root.querySelectorAll('tr')]
      .filter((tr) => tr.closest('table') === root)
      .map((tr) => [...tr.children].filter((c) => /^(TD|TH)$/i.test(c.tagName)));
  }
  return [...root.querySelectorAll('[role=row]')]
    .filter((r) => r.closest(ROLE_TABLE) === root)
    .map((r) => [...r.querySelectorAll(ROLE_CELL)].filter((c) => c.closest('[role=row]') === r));
}

// Element UI 把表头和表体放在相邻的容器里。capture.js 只保留表格，两张表会直接相邻。
function elementGrid(header) {
  const wrapper = header.parentElement;
  const body = wrapper.matches('.el-table__header-wrapper')
    ? wrapper.nextElementSibling?.querySelector(':scope.el-table__body-wrapper > table.el-table__body')
    : header.nextElementSibling;
  const head = gridOf(header).map((row) => row.filter((cell) => !cell.classList.contains('gutter')));
  if (!body?.matches('table.el-table__body')) return head;
  const width = head.at(-1)?.length;
  return head.concat(gridOf(body).filter((row) => row.length === width));
}

/** 去掉单元格里的操作链接（"View Submission" 之类）；整格就是一个链接时保留链接文字。 */
function cellText(el) {
  if (!el) return '';
  const copy = el.cloneNode(true);
  for (const x of copy.querySelectorAll('script, style, button, select, [hidden], [aria-hidden=true]')) x.remove();
  const full = text(copy);
  for (const a of copy.querySelectorAll('a')) a.remove();
  const rest = text(copy);
  return rest.length >= 3 ? rest : full;
}

const looksLikeId = (s) => !!s && s.length <= 40 && /\d/.test(s);

// CMT 作者控制台在公布决定前可能没有 Status 列。Track 是投稿方向，标题下还带有摘要。
function cmtRows(grid, journal) {
  const header = grid.findIndex((cells) => cells.some((c) => headerOf(text(c)) === 'paper id'));
  if (header < 0) return null;
  const labels = grid[header].map((c) => headerOf(text(c)));
  const idCol = labels.indexOf('paper id'), titleCol = labels.indexOf('title'), statusCol = labels.indexOf('status');
  if (titleCol < 0) return null;
  const rows = [];
  for (const cells of grid.slice(header + 1)) {
    const id = cellText(cells[idCol]);
    if (!cells[titleCol]?.matches('td.submission')) continue;
    const title = text(cells[titleCol].querySelector('.title')).slice(0, 400);
    if (!looksLikeId(id) || !title) continue;
    let status = 'Submitted';
    if (statusCol >= 0) {
      const cell = cells[statusCol]?.cloneNode(true);
      if (!cell) continue;
      for (const action of cell.querySelectorAll('a, button, [role=button], [hidden], [aria-hidden=true]')) action.remove();
      status = text(cell).slice(0, 200);
      if (!status) continue;
    }
    rows.push({ id, title, status, journal, submitted: null, updated: null });
  }
  return rows;
}

function rowsOfGrid(grid, ojsView) {
  const kind = (cell) => {
    if (ojsView && /^submissions$/i.test(text(cell))) return 'title';
    if (ojsView && /^editorial activity$/i.test(text(cell))) return 'activity';
    if (ojsView && cell.querySelector('button')) {
      const copy = cell.cloneNode(true);
      copy.querySelector('.-screenReader')?.remove();
      return columnOf(text(copy));
    }
    return columnOf(text(cell));
  };
  const headerIdx = grid.slice(0, 5).findIndex((cells) => {
    const kinds = cells.map(kind);
    return kinds.includes('status') && (kinds.includes('id') || kinds.includes('title'));
  });
  if (headerIdx < 0) return null;
  const kinds = grid[headerIdx].map(kind);
  const col = (k) => kinds.indexOf(k);
  const out = [];
  for (const cells of grid.slice(headerIdx + 1)) {
    if (cells.length < kinds.length - 1) continue; // 展开的详情行、分组标题行
    const get = (k) => (col(k) >= 0 ? cellText(cells[col(k)]) : '');
    let status = get('status').slice(0, 200);
    let id = get('id').replace(/\s*\(.*$/, '');
    let title = get('title').slice(0, 400);
    if (ojsView) {
      if (/^(?:incomplete|draft)$/i.test(status) || ojsView === 'incomplete-submissions') continue;
      const label = cells[col('title')]?.querySelector('.text-base-normal');
      if (label) title = text(label).slice(0, 400);
      if (/^revisions? requested$/i.test(get('activity')) || ojsView === 'revisions-requested') status = 'Revisions requested';
      else if (ojsView === 'revisions-submitted' || /^revisions submitted$/i.test(get('activity'))) status = 'Revisions submitted';
    }
    if (!looksLikeId(id)) id = '';
    if (!status || (!id && title.length < 8)) continue;
    out.push({ id, title, status, submitted: get('submitted') || null, updated: get('updated') || null, journal: get('journal') || null });
  }
  // 只有「ID + 状态」这种泛泛的表头时（后台管理页的用户表、订单表也长这样），要有一行的状态像投稿状态才算
  const vague = col('title') < 0 && /^(id|#|no\.?)$/.test(headerOf(text(grid[headerIdx][col('id')])));
  if (vague && out.length && out.every((r) => stageOf(r.status, undefined, ojsView ? 'ojs' : 'web') === 'unknown')) return null;
  return out;
}

// 文件夹式的菜单页（例如 Editorial Manager 的 Author Main Menu）：「Submissions Being Processed (2)」这类链接。
// 稿件数可能在链接文字里，也可能紧跟在链接后面（EM 实测：<a>Submissions with a Decision</a><span class="count">(2)</span>）。
// "Sent Back to Author" 是编辑退回、等你处理的稿件，要追踪；未完成、草稿、等你确认的还没交到编辑部，跳过。
const FOLDER = /\b(submissions?|revisions?|manuscripts?|papers?)\b|稿件|投稿|修改稿/i;
const FOLDER_SKIP = /incomplete|draft|waiting for author|未完成|草稿/i;
export const isCbpt = (host) => host.endsWith('.cbpt.cnki.net');

/** 链接后面紧跟的 "(2)"：下一个兄弟元素，或者紧跟的文字。 */
function countAfter(a) {
  const next = a.nextElementSibling;
  const sib = a.nextSibling;
  const s = clean(`${sib && sib.nodeType === 3 ? sib.textContent : ''} ${next && next.tagName !== 'A' && next.tagName !== 'BR' ? next.textContent : ''}`);
  return /^\(?\s*(\d+)\s*\)/.exec(s)?.[1];
}

function foldersOf(doc, url, cbpt) {
  const out = [];
  const seen = new Set();
  for (const a of doc.querySelectorAll('a[href]')) {
    const label = text(a);
    const n = /\((\d+)\)\s*$/.exec(label)?.[1] ?? countAfter(a);
    if (!+n || !FOLDER.test(label) || FOLDER_SKIP.test(label)) continue; // 没有数字或 0 篇
    let href;
    try {
      href = new URL(a.getAttribute('href'), url);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(href.protocol) || href.origin !== url.origin || seen.has(href.href)) continue;
    const name = label.replace(/\s*\(\d+\)\s*$/, '');
    // 腾云左栏的本刊稿件共用一个 aspx，跳过当前页和“我的其他投稿”等他刊入口。
    if (cbpt && (href.pathname !== url.pathname || href.href === url.href || !href.searchParams.has('type') || name.includes('其他'))) continue;
    seen.add(href.href);
    out.push({ url: href.href, name, count: +n });
  }
  return out;
}

// 页面标题里的通用词，不是期刊名
// 页面标题里的通用词，不是期刊名（"… for Author 张三" 这类带姓名的部分整段去掉）
const GENERIC = /editorial manager|manuscript (tracking|submission|central)|scholarone( manuscripts)?|author (main menu|dashboard|cent(er|re)|home|area)|(submissions?|revisions?) (being processed|with an? [\w ]*?decision|needing revision|sent back to author|with production completed)|submitted manuscripts|co-authored manuscripts|my (submissions|manuscripts|papers)|submission system|peer review|dashboard|home ?page|log ?in|sign ?in|welcome|\bfor author\b.*$|^(home|main menu|menu|author)$|作者(中心|首页)|投稿系统|我的(稿件|投稿)/gi;
const EDGE = /^[\s\-–—|:·•]+|[\s\-–—|:·•]+$/g;

function journalOf(doc, url) {
  const cands = [
    doc.querySelector('meta[property="og:site_name"]')?.getAttribute('content'),
    doc.querySelector('meta[name="application-name"]')?.getAttribute('content'),
    text(doc.querySelector('.journal-name, .journalName, #journalName, [id$=JournalName], [class*=journal-title], a.brand, .navbar-brand')),
    text(doc.querySelector('title')),
    text(doc.querySelector('h1')),
  ];
  for (const c of cands) {
    const name = clean(String(c || '').replace(/[®™]/g, ''))
      .split(/\s+[|–—•·:]\s+|\s+-\s+/)
      .map((p) => clean(clean(p).replace(GENERIC, ' ')).replace(EDGE, ''))
      .find((p) => p.length >= 3 && p.length <= 120 && /[a-z一-龥]/i.test(p));
    if (name) return name;
  }
  const seg = new URL(url).pathname.split('/').filter(Boolean)[0];
  return seg && !/\.(aspx?|php|html?|pl|jsp)$/i.test(seg) ? seg.toUpperCase() : new URL(url).hostname.replace(/^www\./, '');
}

// 一个网址下按路径第一段区分期刊的投稿系统（www.editorialmanager.com/<期刊>/…）
const MULTI_TENANT = /(^|\.)(editorialmanager\.com|manuscriptcentral\.com)$/i;

/** 同一个期刊（网站）的标识：用于合并同一网站多个页面的稿件。 */
export function siteOf(url) {
  const qinyun = qinyunPage(url);
  if (qinyun) return qinyun.site;
  const classic = journalXSite(url);
  if (classic) return classic;
  const u = new URL(url);
  const prefix = journalX3Page(u)?.prefix;
  if (prefix) return u.host + prefix; // 根路径部署沿用原来的站点键
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const seg = u.pathname.split('/').filter(Boolean)[0];
  if (!MULTI_TENANT.test(host) || !seg) return host;
  return emSite(`${u.hostname}/${seg}`) || `${host}/${seg.toLowerCase()}`;
}

export const sameOrigin = (url, origin) => /^https?:/.test(url) && URL.canParse(url) && new URL(url).origin === origin;

// 保留期刊、文件夹和分页参数，去掉一次性登录参数及片段。
export function listUrl(url) {
  const qinyun = qinyunPage(url);
  if (qinyun) return qinyun.home;
  const u = new URL(url);
  u.hash = u.username = u.password = '';
  for (const k of [...u.searchParams.keys()]) {
    if (/^(fromLogin|isOrcid|jsessionid|phpsessid|session_?id|access_token|id_token|csrf_token|auth_token)$/i.test(k)) u.searchParams.delete(k);
  }
  return u.href;
}

/** 访问权限按网站申请（不分端口），例如 https://www.editorialmanager.com/*。 */
export function originPattern(url) {
  const u = new URL(url);
  return `${u.protocol}//${u.hostname}/*`;
}

/** 已有专门支持的网站：不走通用识别。 */
export const NATIVE_HOSTS = /^(mc\d*\.manuscriptcentral\.com|ieee\.submission\.researchexchange\.com|publishingportal\.ieee\.org|ieee-rex\.scienceconnect\.io|ifac-sms\.org|ifac\.papercept\.net|css\.paperplaza\.net|ras\.papercept\.net|cms\.amss\.ac\.cn|ams\.msp\.org|track\.authorhub\.elsevier\.com|webapps\.elsevier\.cn|submit\.editorialmanager\.com|susy\.mdpi\.com|author\.medpress\.yiigle\.com|(?:www\.)?oaecenter\.com|authorhub\.spie\.org|openreview\.net|easychair\.org|edas\.info|www\.insticc\.org|confcomm\.ieee-(eds|ies)\.org|rp\.tandfonline\.com|(publish|acsparagonplus)\.acs\.org|acs\.manuscriptcentral\.com|(myfrontiers|review|www)\.frontiersin\.org|(?:(?:myfrontiers|review|www)\.)?ssph-journal\.org|(?:www\.)?indersciencesubmissions\.com|www\.editorialsystem\.com|www\.scicloudcenter\.com|peerj\.com|www\.dovepress\.com|prism\.optica\.org|www\.the-jci\.org|ijs\.tspsubmission\.com|[a-z0-9-]+\.manuscriptmanager\.net|app\.scholasticahq\.com|submit\.imrpress\.com|www\.researchsquare\.com|[a-z0-9-]+\.amegroups\.org|auth\.amegroups\.cn|cts\.sciencemag\.org|nestor\.aanda\.org|authors\.wiley\.com|submission\.wiley\.com|[a-z0-9-]+\.peerx-press\.org|(submission|snapp)\.springernature\.com)$/i;

/** 认得出是文件夹菜单（至少两个"文件夹名 (数字)"，包括 0）：所有文件夹都是空的也不算登录过期。 */
function menuLike(doc) {
  let n = 0;
  for (const el of doc.querySelectorAll('a, span, li, td')) {
    if (el.children.length > 1) continue;
    const label = text(el);
    if (!label || label.length > 80 || !FOLDER.test(label)) continue;
    if (/\((\d+)\)\s*$/.test(label) || countAfter(el) != null) n++;
    if (n >= 2) return true;
  }
  return false;
}

/** 同源的内嵌框架（EM 的 default2.aspx 把作者菜单放在 iframe 里）。去掉 fromLogin 这类一次性参数。 */
function framesOf(doc, url) {
  const out = [];
  for (const f of doc.querySelectorAll('iframe[src], frame[src]')) {
    let u;
    try {
      u = new URL(f.getAttribute('src'), url);
    } catch {
      continue;
    }
    if (u.origin !== new URL(url).origin || !/^https?:$/.test(u.protocol)) continue;
    const frame = listUrl(u.href);
    if (!out.includes(frame)) out.push(frame);
  }
  return out.slice(0, 3);
}

// 只匹配工作台标题，不匹配表格中的文字。
export const NOT_AUTHOR_HEADING = /\b(?:reviewer|referee|editor)s?(?:'s)?\s+(?:main menu|menu|dashboard|cent(?:er|re)|workspace|assignments?|area|tasks?|queue)|^(?:editor|reviewer|referee)$|审稿人中心|编辑工作台/i;

// 经典版只列有稿件的文件夹。三栏齐全才相信空桌面，不能从路径推断已登录。
function classicDesktop(doc, site) {
  const headings = [...doc.querySelectorAll('strong')].map(text);
  if (!['需要您进行操作的稿件', '您可以进行操作的稿件', '只需要您查看的稿件'].every((h) => headings.includes(h))) return null;
  const home = journalXHome(site);
  const folders = new Set();
  for (const a of doc.querySelectorAll('a.astyle[href*="Author!"]')) {
    const u = new URL(a.getAttribute('href'), home);
    u.search = u.hash = '';
    if (!journalXFolder(site, u.href)) continue;
    if (a.nextElementSibling?.matches('font') && text(a.nextElementSibling) === '0') continue;
    folders.add(u.origin + u.pathname);
  }
  return { journalX: home, journal: text(doc.querySelector('.txt_km')) || clean(doc.title).replace(/\s*--作者中心$/, '') || journalXLabel(site),
    rows: [], tables: 0, folders: [...folders], frames: [], menu: true, login: false };
}

// 部分经典版的「编辑部正在处理稿件」每稿一张表。序号另占一张内表，状态和文题在同一张内表里。
function classicCards(cards, count, url) {
  if (cards.length !== Number(count)) return null;
  const rows = new Map();
  for (const card of cards) {
    const titles = card.querySelectorAll('span.txt_16b');
    if (titles.length !== 1) return null;
    const [first, second] = gridOf(titles[0].closest('table'));
    const title = text(titles[0]);
    const status = text(first?.[0]?.querySelector('span'));
    if (!title || !status || !second?.[1]?.contains(titles[0])) return null;
    // 右栏也可能带版权协议等附件信息。只取独立的数字稿号，其余沿用标题作键。
    const number = text(first[1]);
    const id = /^\d+$/.test(number) && !first[1].children.length ? number : '';
    rows.set(id || title, { id, title, status, submitted: '', url });
  }
  return rows.size === cards.length ? [...rows.values()] : null;
}

export function journalXList(doc, url) {
  const count = /[(（]\s*(\d+)\s*篇\s*[)）]/.exec(text(doc.querySelector('table.guide_bottom')))?.[1];
  const header = doc.querySelector('tr[bgcolor="#B3B8EA" i]');
  if (!header && url.endsWith('/Author!disposing.action')) {
    const [guide, ...cards] = doc.querySelectorAll('#_div > table');
    if (cards.length && guide.querySelector('table.guide_bottom')) return classicCards(cards, count, url);
  }
  if (!header) return count === '0' ? [] : null;
  const fixed = classicFolders[url.match(/!(\w+)\.action$/)[1]];
  const grid = gridOf(header.closest('table'));
  const index = grid.findIndex((row) => row[0]?.parentElement === header);
  const cols = grid[index].map((el) => {
    const label = text(el).replace(/\s/g, '');
    return /^(?:中文)?(?:文题|标题)/.test(label) ? 'title' : columnOf(label.replace(/[（(].*$/, ''));
  });
  const rows = [];
  for (const cells of grid.slice(index + 1)) {
    if (cells.some((c) => c.hasAttribute('colspan'))) continue;
    const get = (key) => cellText(cells[cols.indexOf(key)]);
    const id = get('id'), title = get('title');
    if (!id && !title) continue;
    rows.push({ id, title, status: fixed || get('status') || '已投稿', submitted: get('submitted'), url });
  }
  return rows.length && (count == null || rows.length === Number(count)) ? rows : null;
}

export function isJournalX(url) {
  const u = new URL(url);
  return journalX3Page(u)?.home === u.origin + u.pathname || (u.pathname.endsWith('/author/Author.action') && !!journalXSite(url));
}

// ICASSP 2020 的公开打印件见 test/cmsworkshops.test.mjs。最终决定在跨三列的 Paper Status 下，
// 上面各行分别是版权、上传、检查和评审的进度，不能把其中的 COMPLETE 当作决定。
function cmsStatus(doc, cms) {
  const page = { cms, rows: [], tables: 0, folders: [], frames: [], menu: false };
  const root = (doc.querySelector('#main-content') || doc.body).cloneNode(true);
  if (/ADODB\.Field\s*error '800a0bcd'/i.test(text(root))) return { ...page, rejected: true };
  for (const el of root.querySelectorAll('script,style,[hidden]')) el.remove();
  // 用行分隔符区分页面上的换行和 HTML 源码的缩进换行。
  for (const br of root.querySelectorAll('br')) br.replaceWith('\u2028');
  const fallback = [];
  for (const table of root.querySelectorAll('table')) {
    const grid = gridOf(table);
    const rows = grid.map((cells) => cells.map(text));
    const index = rows.findIndex((r) => r.length === 1 && /^(Paper|Submission) Status$/i.test(r[0]));
    if (index < 0) {
      fallback.push(...(rowsOfGrid(grid) || []));
      continue;
    }
    const decision = rows[index + 1]?.[0];
    if (!decision || rows[index + 1].length < 2) return page;
    const reviewing = rows.slice(0, index).some(([state, item]) =>
      /^Technical Committee Review$/i.test(item) && /^IN PROGRESS$/i.test(state));
    const status = /^PENDING$/i.test(decision) && reviewing ? 'Under Review' : decision;
    // 打印件里是逐行的标签和值。兼容段落、换行和相邻单元格。
    for (const el of root.querySelectorAll('p,div,tr,h1,h2,h3')) { el.before('\u2028'); el.after('\u2028'); }
    for (const el of root.querySelectorAll('td,th')) el.before(' ');
    const lines = root.textContent.split('\u2028').map(clean);
    const value = (re) => lines.find((s) => re.test(s))?.replace(re, '') || '';
    const id = value(/^(?:Paper|Submission) (?:Number|ID)\s*:\s*/i);
    if (!/^\d+$/.test(id)) return page;
    const title = value(/^(?:Paper|Submission) Title\s*:\s*/i);
    const submitted = value(/^Initial Submission Time Stamp\s*:\s*/i);
    return { ...page, tables: 1, rows: [{ id, title, status, submitted }] };
  }
  // 横排稿号和状态沿用通用识别。点图标时也只能选中一篇。
  return fallback.length === 1 && /^\d+$/.test(fallback[0].id) && !root.querySelector('input[name=AccessCode]')
    ? { ...page, tables: 1, rows: fallback } : page;
}

export function ojs2Page(doc) {
  if (!ojs2Document(doc) || doc.querySelector('form#signinForm')) return null;
  const list = ojs2Rows(doc);
  if (!list) return null;
  for (const row of list.rows) row.submitted = fmtDate(ojs2SubmittedAt(row.submitted));
  return list;
}

export function scanPage(doc, url, { visibleOnly = false } = {}) {
  const cms = cmsConference(url);
  if (cms) return cmsStatus(doc, cms);
  const home = hotcrpHome(doc, url);
  if (home) return { ...home, rows: [], folders: [], frames: [], tables: 0 };
  const modern = doc.body?.matches('.pkp_page_dashboard.pkp_op_mySubmissions');
  const u = new URL(url);
  // EM 审稿身份访问作者菜单会被拒绝，警告页仍可能带有菜单计数。
  if (u.origin === EM_CLASSIC && ((/\/Error\.aspx$/i.test(u.pathname) && u.searchParams.get('id') === '3') ||
      /must be logged in as an author\b/i.test(text(doc.body))))
    return { authorRoleRequired: true, notAuthor: true, rows: [], tables: 0, folders: [], frames: [], menu: false, login: false };
  // 同样的表格也可能出现在编辑和审稿人页面，不能回退到通用识别。
  if (ojs2Document(doc)) {
    const site = ojsSite(url);
    const rows = site && ojs2Route(u)?.page === 'author' && ojs2Page(doc)?.rows;
    const page = { rows: [], tables: 0, folders: [], frames: [], menu: false, login: !!doc.querySelector('form#signinForm') };
    if (!rows) return page;
    return { ...page, ojs: site, journal: text(doc.querySelector('#headerTitle')) || site, rows, tables: 1 };
  }
  // 3.3 / 3.4 看板混排多种角色，单稿工作流里还有文件表，统一由列表接口核对本人角色。
  const detail = doc.body?.matches('.pkp_page_authorDashboard.pkp_op_submission');
  if (detail || doc.body?.matches('.pkp_page_submissions.pkp_op_index')) {
    const page = { rows: [], tables: 0, folders: [], frames: [], menu: false, login: false };
    if (!ojsUser(doc)?.roles?.includes(AUTHOR)) return { ...page, notAuthor: true };
    const matches = detail ? ojsListPath(u) : /\/submissions(?:\/index)?\/?$/.test(u.pathname);
    const site = matches && ojsSite(url);
    if (!site) return page;
    return { ...page, ojs: site, menu: true, journal: text(doc.querySelector('.app__contextTitle')) || journalOf(doc, url) };
  }
  const ojs = modern && ojsSite(url);
  // 三个入口共用角色判断。只认工作台标题和路径，不从稿件状态、期刊名猜角色。
  const { hostname, pathname } = u;
  const classic = journalXSite(url);
  if (classic) {
    const login = !!doc.querySelector('form#login_form, input[type=password]') || /\/(Login|authorLogOn)\.action/.test(pathname);
    if (visibleOnly && !login && journalXFolder(classic, u.origin + pathname)) {
      const rows = journalXList(doc, u.origin + pathname) || [];
      return { rows, journal: text(doc.querySelector('.txt_km')) || journalXLabel(classic), folders: [], frames: [], tables: 1 };
    }
    return (!login && pathname.endsWith('/author/Author.action') && classicDesktop(doc, classic)) ||
      { rows: [], tables: 0, folders: [], frames: [], menu: false, login };
  }
  // 详情页也可凭登录名和作者撤稿框确认身份。只记工作桌面，不保存稿件参数。
  const jx3 = journalX3Page(u);
  if (jx3 && (doc.querySelector('[onclick*="userInfo/author/handlingManus"]') ||
      (pathname.endsWith('/manuscriptDetailsView') && text(doc.querySelector('#userFullName')) &&
       doc.querySelector('#authorWithdrawDialog')))) {
    const journal = text(doc.querySelector('.head_p')) || text(doc.querySelector('.main_login_center_right_title')) || hostname;
    return { journalX: jx3.home, journal, rows: [], tables: 0, folders: [], frames: [], menu: true, login: false };
  }
  const qinyun = qinyunPage(url, doc);
  if (qinyun) return { qinyun: qinyun.home, journal: text(doc.querySelector('title')) || qinyun.jid,
    rows: [], tables: 0, folders: [], frames: [], menu: true, login: false };
  const cmt = hostname === 'cmt3.research.microsoft.com';
  const cbpt = isCbpt(hostname);
  const heading = cbpt && text(doc.querySelector('h1'));
  const folder = cbpt && text(doc.querySelector('h2'));
  // 腾云登录页也写着“作者工作中心”。会话失效还可能只返回一条跳往 Quit.aspx 的刷新指令。
  const login = cbpt && !!doc.querySelector('input[type=password], meta[http-equiv="refresh" i][content*="Quit.aspx" i]');
  const authorList = cmt ? doc.querySelector('#authorSubmissionsList') : cbpt && doc.querySelector('.workTable_main');
  const headings = [doc.title, ...[...doc.querySelectorAll('h1, h2, .title')].map(text)];
  const notAuthor = reviewPage(url) || (!ojs && headings.some((h) => NOT_AUTHOR_HEADING.test(h)))
    || (pathname === '/mainx.aspx' && u.searchParams.has('login_flag'))
    || (cbpt && !login && (!heading.includes('作者工作中心') || !/^\/Editor\w+\/.*\.aspx$/i.test(pathname)
      || !u.searchParams.has('type') || FOLDER_SKIP.test(folder) || folder.includes('其他')))
    || /\/(?:reviewer|referee|editor)(?:[/.]|$)/i.test(pathname)
    || !!doc.body?.matches('.pkp_page_dashboard:not(.pkp_op_mySubmissions)')
    || (cmt && !authorList && !/^\/[^/]+\/(?:Submission\/Index|Console\/Author)\/?$/i.test(pathname));
  if (notAuthor || login) return { notAuthor, rows: [], tables: 0, folders: [], frames: [], menu: false, login };
  const cbptJournal = cbpt && /《([^》]+?)(?:杂志社)?》/.exec(heading)?.[1];
  const journal = cmt ? text(doc.querySelector('#conferenceDropdownMenuButton')) || pathname.split('/')[1] : cbptJournal || journalOf(doc, url);
  const rows = [];
  let tables = 0;
  for (const root of (authorList || doc).querySelectorAll(`table, ${ROLE_TABLE}`)) {
    if (root.matches('table.el-table__body')) continue;
    const grid = root.matches('table.el-table__header') ? elementGrid(root) : gridOf(root);
    const r = cmt ? cmtRows(grid, journal) : rowsOfGrid(grid, ojs && (u.searchParams.get('currentViewId') || 'active'));
    if (!r) continue;
    tables++;
    rows.push(...r);
  }
  const seen = new Set();
  const unique = rows.filter((r) => {
    const k = r.id || r.title.toLowerCase();
    return !seen.has(k) && seen.add(k);
  });
  const folders = (unique.length && !cbpt) || ojs ? [] : foldersOf(doc, u, cbpt);
  return {
    ...(ojs && { ojs }),
    rows: unique.slice(0, 300),
    tables,
    folders: folders.slice(0, 8),
    frames: unique.length || cbpt ? [] : framesOf(doc, url),
    menu: !unique.length && (!!ojs || menuLike(doc)),
    journal,
    login: !unique.length && !!doc.querySelector('input[type=password]'),
    notAuthor,
    truncated: unique.length > 300 || folders.length > 8,
  };
}

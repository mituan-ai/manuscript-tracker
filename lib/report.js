// 诊断报告：用户预览后点「发送」才发出。目标是凭一份报告就能定位到平台、步骤和适配器。
// 不带：账号密码、Cookie、令牌、稿件标题和作者、完整稿件号、网址查询参数。
// 稿件号只留格式（AAA-9999）和哈希（同一篇在不同平台上哈希相同），页面只留结构、表头和状态词。
import { stageOf, stageSource, sameJournal, resolveItems } from './normalize.js';
import { mmPage, EDITFLOW, MSTRACK, SESSION_SITES, sessionSiteOf, S1_HOST, isGems, isSiam, isMsubmit } from './hosts.js';
import { loc } from './i18n.js';
import { browserVersion } from './distribution.js';
import { doveDiagnosticLabel } from './dove.js';
import { ownCells, text } from '../adapters/html.js';
import { reviewPage } from './reviews.js';
import { classicFolders, journalXDiagnosticPath } from './journalx.js';

export const REPORT_URL = 'https://report.eonmaze.com/';
const PAGE_BUDGET = 30000;
const TOTAL_PAGE_BUDGET = 150000;

export function submissionUrl(value) {
  if (!URL.canParse(value)) return '';
  const u = new URL(value);
  if (!/^https?:$/.test(u.protocol)) return '';
  if (reviewPage(u.href)) return u.origin + '/';
  if (u.hostname === 'ams.msp.org') return EDITFLOW + '/';
  if (u.href.startsWith(MSTRACK)) return MSTRACK;
  return u.origin + u.pathname;
}

export function pagePlatform(url) {
  const page = submissionUrl(url);
  if (!page) return '';
  const { hostname: host, origin } = new URL(url);
  if (origin === 'https://publishingportal.ieee.org') return 'rex';
  if (host === 'ams.msp.org' || page === MSTRACK) return 'ams';
  if (mmPage(url)) return 'manuscriptmanager';
  if (S1_HOST.test(host)) return 'scholarone';
  if (isGems(host) || isSiam(host) || isMsubmit(host)) return 'aip';
  const known = {
    'ieee.submission.researchexchange.com': 'rex', 'ieee-rex.scienceconnect.io': 'rex',
    'ifac-sms.org': 'paperplaza', 'ifac.papercept.net': 'paperplaza',
    'css.paperplaza.net': 'css', 'ras.papercept.net': 'ras', 'cms.amss.ac.cn': 'tcct',
    'cmsworkshops.com': 'cmsworkshops', 'www.cmsworkshops.com': 'cmsworkshops',
    'webapps.elsevier.cn': 'elsevierCN', 'track.authorhub.elsevier.com': 'elsevier', 'authors.aps.org': 'aps', 'publishingsupport.iopscience.iop.org': 'iop',
    'acs.manuscriptcentral.com': 'acs', 'login.acs.org': 'acs', 'accounts.taylorfrancis.com': 'tandf',
  };
  return sessionSiteOf(url) || (Object.hasOwn(known, host) ? known[host] : 'web');
}

/** 文本的形状：字母变 A/a，数字变 9，中日韩字变「字」。稿件号格式、日期格式仍看得出来。 */
export const shape = (s) => String(s).replace(/[A-Z]/g, 'A').replace(/[a-z]/g, 'a').replace(/\d/g, '9').replace(/[㐀-鿿가-힯぀-ヿ]/g, '字');

// 保留稿号前缀和数字位数，合并姓里同形的连续字母，如 AA99999 Aa。
export function apsInputShape(line) {
  return String(line).trim().slice(0, 80).replace(/[\p{L}\p{M}]/gu, (s) => /\p{Lu}/u.test(s) ? 'A' : 'a')
    .replace(/\p{N}/gu, '9').replace(/\s+/g, ' ').replace(/[^Aa9 .,:|/?&=_'’-]/gu, '?')
    .replace(/[Aa]+9{4,}|([Aa?])\1+/g, (match, repeated) => repeated || match);
}

/** 网址只留来源、路径（像编号的段只留形状）和查询参数名。相对网址同样处理。 */
function cleanUrl(u) {
  try {
    const x = new URL(u, 'http://relative.invalid');
    if (!/^https?:$/.test(x.protocol)) return x.protocol;
    if (x.hostname === 'ams.msp.org' || x.href.startsWith(MSTRACK)) return submissionUrl(x.href);
    const origin = x.origin === 'http://relative.invalid' ? '' : x.origin;
    // 详情页的编号可能只有一两位，也可能是还没入库的短稿号。
    const path = x.pathname.replace(/[^/]+/g, seg => /\d|[A-Za-z0-9_-]{24}/.test(seg) ? shape(seg) : seg);
    return origin + path + (x.search ? '?' + [...x.searchParams.keys()].join('&') : '');
  } catch {
    return '<url>';
  }
}

/** 去掉邮箱、网址查询参数、像稿件号或令牌的串。日期、HTTP 状态码、期刊名保留。 */
export function scrub(text) {
  return String(text ?? '')
    .replace(/https?:\/\/[^\s"'<>)]+/g, cleanUrl)
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<email>')
    .replace(/[A-Za-z0-9_+/=-]{32,}/g, '<token>')
    .replace(/\b(?=[\w.-]*\d{4})(?=[\w.-]*[A-Za-z])[A-Za-z0-9]+(?:[-_.][A-Za-z0-9]+)*\b|\b\d{6,}\b/g, shape);
}

function manuscriptFields(it) {
  const people = Array.isArray(it.people) ? it.people.map((p) => p.name) : [it.people];
  return [it.title, it.edits?.title, it.manuscriptId, ...people];
}

// 网站偶尔把稿名、作者或短稿号混进状态和日志，用本机已知值补掉通用规则认不出的部分。
export function reportRedactor(items, removedItems = []) {
  const sensitive = new Set();
  for (const it of [...Object.values(items || {}), ...removedItems]) {
    for (const s of manuscriptFields(it)) {
      if (typeof s !== 'string' || s.trim().length < 2) continue;
      sensitive.add(s.trim());
      sensitive.add(encodeURIComponent(s.trim().toWellFormed()));
    }
  }
  const terms = [...sensitive].sort((a, b) => b.length - a.length).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const known = terms.length ? new RegExp(terms.join('|'), 'gi') : null;
  return (text) => {
    const clean = String(text).replace(/https?:\/\/(?:ams\.msp\.org\/|www\.ams\.org\/mstrack\/)[^\s"'<>)]+/gi, cleanUrl).replace(/[\w.+-]+(?:@|%40)[\w.-]+\.[\w-]+/gi, '<email>');
    return known ? clean.replace(known, '…') : clean;
  };
}

// ───────── 页面结构 ─────────

const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'TEMPLATE', 'HEAD', 'LINK', 'META', 'IMG', 'BR', 'HR', 'PATH']);

function textOf(el) {
  const t = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  // 控件里可能包含姓名或标题，即便内层文字像状态词也只留形状或长度。
  const control = el.closest('button,label,legend,[role=tab],[role=button]');
  if (!control && (el.matches('th,[role=columnheader]') || stageOf(t) !== 'unknown')) return JSON.stringify(scrub(t).slice(0, 80));
  return t.length <= 24 ? `~${shape(t)}` : `~(${t.length})`;
}

function describe(el) {
  const tag = el.tagName.toLowerCase();
  let s = tag;
  if (el.id) s += '#' + scrub(el.id);
  const cls = (el.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean).slice(0, 3);
  if (cls.length) s += '.' + cls.map(scrub).join('.');
  for (const a of ['role', 'type', 'name']) if (el.getAttribute(a)) s += `[${a}=${scrub(el.getAttribute(a)).slice(0, 40)}]`;
  const href = tag === 'a' && el.getAttribute('href');
  if (href) s += `[href=${scrub(cleanUrl(href)).slice(0, 120)}]`;
  return s;
}

/** 页面骨架：每行一个元素，缩进表示层级；同样的兄弟元素（表格行等）只留前 3 个。 */
function outline(root, budget = PAGE_BUDGET, tagOnly) {
  const out = [];
  let used = 0;
  const walk = (el, depth) => {
    if (used > budget) return;
    const text = !tagOnly && textOf(el);
    const line = '  '.repeat(depth) + (tagOnly ? tagOnly(el.tagName.toLowerCase(), el) : describe(el) + (text ? ' ' + text : ''));
    out.push(line);
    used += line.length + 1;
    const seen = new Map();
    let skipped = 0;
    for (const c of el.children) {
      if (SKIP.has(c.tagName.toUpperCase())) continue;
      // 单元格不折叠（一行里的各列都要看到），行、列表项等重复的兄弟元素只留前 3 个
      const cell = /^T[DH]$/i.test(c.tagName) || /cell|columnheader/.test(c.getAttribute('role') || '');
      const sig = cell ? Symbol() : c.tagName + '.' + (c.getAttribute('class') || '');
      const n = (seen.get(sig) || 0) + 1;
      seen.set(sig, n);
      if (n > 3) skipped++;
      else walk(c, depth + 1);
    }
    if (skipped) out.push('  '.repeat(depth + 1) + `… ${skipped} more`);
  };
  if (root) walk(root, 0);
  if (used > budget) out.push('… truncated');
  return out.join('\n');
}

// 失败页可能是从未入库的稿件，连按钮、表头、属性和自定义标签名也不能当作安全文本。
const STRUCTURE_TAGS = new Set(('body main header footer nav section article aside div span h1 h2 h3 h4 h5 h6 p a b i em strong small ' +
  'ul ol li dl dt dd time table caption thead tbody tfoot tr td th form input button select option textarea label fieldset legend details summary').split(' '));

const structureTag = tag => STRUCTURE_TAGS.has(tag) ? tag : 'element';

export function failureOutline(root, budget = 8000) {
  const tags = outline(root, budget, structureTag);
  return scrub(tags).slice(0, budget);
}

// 短姓名和短标题也可能在 th 内。只允许字段词组成的表头，仍能看出未知的状态字段组合。
const EJP_FIELD_WORDS = new Set(('manuscript submission article paper journal title type category section subject area keywords abstract ' +
  'author authors corresponding first co-author co-authors editor handling assigned associate contact email name ' +
  'id # no. number tracking reference revision version original previous current latest last initial ' +
  'submitted received updated modified start end date time days in of the folder ' +
  'editorial review peer decision status stage step state progress process phase history action information details').split(' '));

export function ejpDiagnosticLabels(labels) {
  return labels.slice(0, 40).map((label) => {
    if (typeof label !== 'string' || label.length > 40) return '[text]';
    const words = label.toLowerCase().split(' ');
    return words.length <= 5 && words.every((word) => EJP_FIELD_WORDS.has(word)) ? label : '[text]';
  });
}

// EDAS 稿件表还没有非空实样。保留表头字段和详情链接所在列，行内的标题、人名和编号一律不带。
const EDAS_FIELDS = new Set(('conference grant venue track session presentation final upload format deadline due registration registered ' +
  'copyright file pdf publication code no num update on and or').split(' '));
function edasTag(tag, el) {
  if (tag === 'a' && el.matches('[href*="showPaper.php?"]')) return 'a[href=showPaper.php]';
  if ((tag === 'th' || tag === 'td') && (el.closest('thead') || el.closest('tr') === el.closest('table')?.querySelector('tr'))) {
    const label = el.textContent.trim().replace(/\s+/g, ' ');
    if (label && label.length <= 60 && label.toLowerCase().split(/[\s,/:]+/).every(w => EJP_FIELD_WORDS.has(w) || EDAS_FIELDS.has(w)))
      return tag + ' ' + JSON.stringify(label);
  }
  return structureTag(tag);
}

// Primoris 正式稿尚无实样。只在有明确状态表头的列保留完整匹配的状态词。
const insticcStatus = /^(?:submitted|received|under (?:peer )?review|in review|awaiting decision|with (?:editor|eic)|accepted|rejected|withdrawn|pending|camera ready|revision required|registered|published)$/i;
export function insticcOutline(doc, budget = 8000) {
  const panel = doc.querySelector('#ctl00_Main_HomeAuthor_PanelPapers') || doc.body;
  return outline(panel, budget, (tag, el) => {
    if (tag === 'tr') return 'tr columns=' + ownCells(el).length;
    if (tag !== 'td' && tag !== 'th') return structureTag(tag);
    const head = el.closest('table')?.querySelector('tr');
    const row = el.closest('tr');
    if (!head || !row) return tag;
    if (head === row) return edasTag(tag, el);
    const label = text(ownCells(head)[ownCells(row).indexOf(el)]);
    return /^(?:(?:paper|submission|current|review) )?(?:status|stage|state|decision)$/i.test(label) && insticcStatus.test(text(el))
      ? tag + ' ' + JSON.stringify(text(el)) : tag;
  });
}

/** 一个页面（或框架）的诊断：网址（不带查询值）、计数和骨架。 */
export function pageSummary(doc, url = '', budget = PAGE_BUDGET) {
  // 在审稿队列上发起反馈时，连行内按钮和链接也可能带有未入库的稿号。
  if (reviewPage(url) || doc.querySelector('#reviewerDashboardQueue, [name=MS_LIST_TO_DISPLAY_FOR_REVIEWER]'))
    return { url: submissionUrl(url), outline: failureOutline(doc.body, budget) };
  const platform = pagePlatform(url);
  return {
    url: url && scrub(cleanUrl(url)),
    tables: doc.querySelectorAll('table, [role=table], [role=grid], [role=treegrid]').length,
    rows: doc.querySelectorAll('tr, [role=row]').length,
    headers: doc.querySelectorAll('th, [role=columnheader]').length,
    login: !!doc.querySelector('input[type=password]'),
    // NESTOR 的行里可能用标题标签显示稿名，诊断只保留标签层次。
    outline: platform === 'insticc' ? insticcOutline(doc, budget)
      : platform === 'edas' ? outline(doc.querySelector('#main') || doc.body, budget, edasTag)
      : ['ams', 'dove', 'cmsworkshops', 'researchsquare'].includes(platform) ? failureOutline(doc.body, budget) : outline(doc.body, budget, SESSION_SITES.nestor.pages.test(url) ? (tag) => tag : null),
  };
}

/** 多个框架：总长度有上限，排在前面的优先。 */
export function pagesSummary(frames, parse) {
  let left = TOTAL_PAGE_BUDGET;
  return frames.slice(0, 20).flatMap((f) => {
    if (left <= 0) return [];
    const p = pageSummary(parse(f.html), f.url, Math.min(PAGE_BUDGET, left));
    left -= p.outline.length;
    return [p];
  });
}

// ───────── 运行状态 ─────────

async function hash(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('mt:' + s));
  return [...new Uint8Array(buf).slice(0, 4)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// 同刊后续稿件的标题字符二元组 Jaccard 相似度。仅供排查，不影响面板的关联判断。
function bigrams(title) {
  const chars = [...String(title || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')];
  return new Set(chars.slice(1).map((c, i) => chars[i] + c));
}

function candidates(it, visible, ids) {
  const a = bigrams(it.title);
  if (!it.submittedAt || !a.size) return [];
  const matches = [];
  for (const next of visible) {
    if (!(next.submittedAt > it.submittedAt) || !sameJournal(it, next)) continue;
    const b = bigrams(next.title);
    if (!b.size) continue;
    const common = [...a].filter((pair) => b.has(pair)).length;
    matches.push({ id: ids.get(next.key), score: Number((common / (a.size + b.size - common)).toFixed(3)) });
  }
  return matches.sort((x, y) => y.score - x.score);
}

async function manuscripts(items, focus, include, redact) {
  const visible = resolveItems(items);
  const byKey = new Map(visible.map((it) => [it.key, it]));
  const entries = Object.entries(items || {}).filter(([key]) => include || key === focus);
  // 区分原稿和 .R1 等修改稿；网站没有稿号时用本机记录键做哈希，绝不发送键本身。
  const ids = new Map(await Promise.all(entries.map(async ([key, it]) => [key, await hash(it.manuscriptId || key)])));
  const rows = entries.map(([key, raw]) => {
    const it = byKey.get(key) || raw;
    const status = value => redact(scrub(it.platform === 'researchsquare' ? researchSquareStatus(value) : value));
    const base = { id: ids.get(key), platform: it.platform, venue: redact(scrub(it.venue)), status: status(it.status) };
    if (!include) return base;
    if (it.platform === 'wiley') {
      // 只投影卡片的两个枚举值，不发送含投稿标识的 extra。
      const label = (v) => typeof v === 'string' && /^[A-Za-z][A-Za-z0-9 _-]{0,63}$/.test(v) ? redact(scrub(v)) : undefined;
      const source = label(it.extra?.source), coarse = label(it.extra?.coarse);
      if (source) base.sourceSystem = source;
      if (coarse) base.cardState = { status: coarse };
    }
    const selected = key === focus;
    const review = it.extra?.reviewSummary;
    return {
      ...base, idShape: it.manuscriptId ? shape(it.manuscriptId) : null,
      site: it.site && redact(scrub(it.site)), stage: it.stage || stageOf(it.status, it.section, stageSource(it)),
      hidden: !byKey.has(key) || undefined, unseen: it.unseen || undefined,
      manualEnd: it.manualEnd && { stage: it.manualEnd.stage, at: it.manualEnd.at },
      relation: it.relation, supersededBy: ids.get(it.supersededBy), unlinked: it.unlinked?.length || undefined,
      candidates: selected ? candidates(it, visible, ids) : undefined,
      review: review && Object.fromEntries(['ReviewInvitationsSent', 'ReviewInvitationsAccepted', 'ReviewsCompleted']
        .map((k) => [k, review[k]]).filter(([, v]) => Number.isFinite(v) || (typeof v === 'string' && /^\d+\+?$/.test(v)))),
      submittedAt: it.submittedAt, updatedAt: it.updatedAt, decidedAt: it.decidedAt,
      firstSeenAt: it.firstSeenAt, lastSeenAt: it.lastSeenAt, lastChangedAt: it.lastChangedAt,
      history: (it.history || []).slice(selected ? -20 : -6).map((h) => ({ at: h.at, status: status(h.status), from: h.from && status(h.from), initial: h.initial, review: h.review && scrub(h.review) })),
    };
  });
  return { focus: ids.get(focus), manuscripts: rows };
}

// Research Square 看板的字段并集和状态枚举。成功与解析失败共用，绝不保留每篇的内容或事件正文。
const articleFlags = ['published', 'allowDirectSubmit', 'failedWorkflow', 'isAcceptedByJournal', 'isDeskRejected',
  'isWithdrawnOrRetracted', 'rsIsInRevision', 'isInQc', 'isInWorkflow'];
const articleStatus = /^(?:New Draft|Posted|Published|QA\/QC check|Out for review|Accepted|Minor revision|Major revision|Revise before sending to peer reviewers|Reject and transfer|Reject before sending to peer reviewers|Reject after review(?: and invite resubmission)?)$/i;
const articleEvent = /^(?:decision|checksComplete|checksFailed|editorInvitedReview|reviewerAgreed|reviewersInvited|editorAssigned|editorInvited|published|submitted|transferred)$/;

// 事件里还可能有转投去向和自由文字决定。历史记录和当前状态使用相同的脱敏规则。
function researchSquareStatus(value) {
  const progress = /^(?:Submission checks (?:complete|failed)|Review #\d+ received|Reviews received|Reviewer #\d+ agreed|Reviewers (?:agreed|invited)|\d+ reviewer\(s\) invited|Editor (?:assigned|invited)|Submitted)$/;
  return String(value || '').split(' · ').map(part =>
    articleStatus.test(part.replace(/^Editorial decision: /, '')) || progress.test(part) ? part : '<other>').join(' · ');
}

export function researchSquareOutline(previous, rows = []) {
  const result = {};
  const collect = (key, values, allowed, limit = 32) => {
    const prior = Array.isArray(previous?.[key]) ? previous[key] : [];
    const safe = [...new Set([...prior, ...values].filter(allowed))].slice(0, limit);
    if (safe.length) result[key] = safe;
  };
  const strings = re => v => typeof v === 'string' && re.test(v);
  const keys = obj => obj && typeof obj === 'object' ? Object.keys(obj) : [];
  const fieldName = strings(/^[a-zA-Z][a-zA-Z_]{0,63}$/);
  const events = rows.map(r => r?.recentEditorialEvents?.[0]);
  collect('fields', rows.flatMap(keys), fieldName, 128);
  collect('eventFields', events.flatMap(keys), fieldName);
  collect('status', rows.map(r => r?.status), strings(articleStatus));
  collect('eventTypes', events.map(e => e?.type), strings(articleEvent));
  collect('decisions', events.filter(e => e?.type === 'decision').map(e => e.content), strings(articleStatus));
  for (const field of articleFlags) collect(field, rows.map(r => r?.[field]), v => typeof v === 'boolean');
  return result.fields ? result : null;
}

// 失败页只取时间、结构和各站允许的文本，按同一张表决定读取哪些存储键。
const FAILURE_FIELDS = {
  ams: [], science: [], insticc: [], easychair: ['page', 'reason'],
  inderscience: ['reason'], editorialsystem: ['reason'], dove: ['reason'],
};
const FAILURE_KEYS = Object.keys(FAILURE_FIELDS).map(id => 'state:' + id);

function platforms(state, clean, stored) {
  return Object.fromEntries(state.adapters.map(({ id }) => {
    const inputShapes = id === 'aps' && Array.isArray(stored.apsInputShapes) && stored.apsInputShapes.slice(0, 12).map(apsInputShape);
    const p = state.platforms[id];
    // 首次添加就失败的 APS 尚无查询记录。
    if (!p || p.status === 'disabled') return inputShapes?.length ? [id, { inputShapes }] : null;
    const { status, count, lastRunAt, lastOkAt, retryAt, running, tabId, ms } = p;
    const result = { status, checks: p.checks, message: p.message && clean(loc(p.message)), count, lastRunAt, lastOkAt, retryAt, running, tab: !!tabId || undefined, ms };
    // 只投影诊断字段，平台私有状态还含登录信息，不能直接放进报告。
    if (inputShapes?.length) result.inputShapes = inputShapes;
    if (id === 'researchsquare') {
      const list = researchSquareOutline(stored['state:researchsquare']?.articleList);
      if (list) result.articleList = list;
    }
    if (id === 'aip') {
      const failures = Object.entries(stored['state:aip']?.sites || {}).flatMap(([site, { failure }]) => {
        if (!failure) return [];
        const { at, form, actual, reason, outline, labels } = failure;
        const entry = { site: clean(site), at, form: clean(form), actual: clean(actual), reason: clean(reason), outline: clean(outline) };
        if (Array.isArray(labels)) entry.labels = ejpDiagnosticLabels(labels).map(clean);
        return [entry];
      });
      if (failures.length) result.failures = failures;
    }
    const failure = Object.hasOwn(FAILURE_FIELDS, id) && stored['state:' + id]?.failure;
    if (failure) {
      const { at, outline, labels, structure } = failure;
      result.failure = { at, outline: clean(outline) };
      for (const field of FAILURE_FIELDS[id]) result.failure[field] = clean(failure[field]);
      if (id === 'dove' && Array.isArray(labels)) result.failure.labels = labels.slice(0, 12).map(doveDiagnosticLabel).map(clean);
      if (id === 'dove' && structure) {
        const { tables, columns, headingLink, headingText, valueLinkId } = structure;
        const count = (n) => Number.isSafeInteger(n) && n >= 0;
        if (count(tables) && Array.isArray(columns) && columns.length <= 12 && columns.every(count) &&
            ['absent', 'empty', 'field', 'text'].includes(headingLink) && typeof valueLinkId === 'boolean') {
          result.failure.structure = { tables, columns, headingLink, valueLinkId };
          if (['empty', 'field', 'text'].includes(headingText)) result.failure.structure.headingText = headingText;
        }
      }
    }
    const dashboard = id === 'snapp' && stored['state:snapp']?.dashboardFailure;
    if (dashboard) {
      const { at, count, parsed, missed, samples, outline } = dashboard;
      result.dashboardFailure = { at, count, parsed, missed, outline: clean(outline),
        samples: samples.map((s) => ({ article: !!s.article, title: !!s.title, journal: !!s.journal,
          status: !!s.status, href: !!s.href, validUrl: !!s.validUrl, time: !!s.time, outline: clean(s.outline) })) };
    }
    if (status !== 'ok' && (result.failures || result.failure || result.dashboardFailure)) result.code = 'unrecognized';
    else if (status === 'ok' && count === 0) result.code = 'empty';
    return [id, result];
  }).filter(Boolean));
}

// 分刊的错误可能含网站回显的账号、稿号和链接，刊名也可能来自页面标题。
function sessionDiagnostics(sessions, clean) {
  const copy = structuredClone(sessions);
  for (const session of Object.values(copy || {})) {
    if (!session) continue;
    session.journals = session.journals.map(clean);
    session.expired = session.expired.map(clean);
    for (const row of session.sites) row[1] = clean(row[1]);
    for (const check of Object.values(session.checks || {})) {
      check.journal = clean(check.journal);
      if (check.message) check.message = clean(loc(check.message));
    }
  }
  return copy;
}

function webDiagnostics(w, clean) {
  const entry = { host: w.host, journal: w.journal && clean(w.journal), family: w.family, granted: w.granted, status: w.status, count: w.count };
  const f = w.status === 'error' && w.journalXFailure;
  if (f && ['path-mismatch', 'parse-failed', 'desktop-unrecognized'].includes(f.reason) &&
      typeof f.requestPath === 'string' && typeof f.finalPath === 'string') {
    entry.journalXFailure = {
      reason: f.reason, requestPath: clean(journalXDiagnosticPath(f.requestPath)), finalPath: clean(journalXDiagnosticPath(f.finalPath)),
      desktopRecognized: f.desktopRecognized === true,
      folder: typeof f.folder === 'string' && Object.hasOwn(classicFolders, f.folder) ? f.folder : null,
    };
  }
  return entry;
}

async function browserInfo() {
  const ua = navigator.userAgent;
  const os = /Windows NT 10/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : 'other';
  return { browser: await browserVersion(ua), os, uiLang: navigator.language };
}

/** 完整报告。pages：弹窗在投稿网站上发起时，当前页面的结构。 */
export async function buildReport(state, pages = [], { focus, include = true, from = 'dashboard', shown, url } = {}) {
  const redact = reportRedactor(state.items, state.removedItems);
  const base = { schema: 2, version: chrome.runtime.getManifest().version, ...await browserInfo(), from };
  if (!include) return { ...base, platforms: {}, ...(focus ? await manuscripts(state.items, focus, false, redact) : {}) };
  const clean = (s) => redact(scrub(s));
  const page = submissionUrl(pages[0]?.url) || submissionUrl(url);
  const stored = await chrome.storage.local.get(['logs', 'apsInputShapes', 'state:aip', 'state:snapp', 'state:researchsquare', ...FAILURE_KEYS]);
  const { logs = [] } = stored;
  const alarms = await chrome.alarms?.getAll().catch(() => []) ?? [];
  const { interval, lang, notify, captureLogins, reviews, scholaroneSites = [], pausedChecks = [] } = state.settings;
  const paused = pausedChecks.map(unit => {
    if (unit.startsWith('aip:') && !state.sessions?.aip?.checks?.[unit.slice(4)]) return;
    if (!unit.startsWith('web:')) return clean(unit);
    const page = state.web?.find(w => w.site === unit.slice(4));
    return page && 'web:' + clean(page.journal || page.host);
  }).filter(Boolean);
  return {
    ...base, here: page ? new URL(page).hostname : undefined, shown: from === 'popup' ? shown : undefined,
    at: Date.now(),
    settings: { interval, lang, notify, captureLogins, reviews: reviews === true,
      ...(paused.length && { pausedChecks: paused }) },
    platforms: platforms(state, clean, stored),
    connections: {
      accounts: Object.fromEntries(Object.entries(state.creds?.creds || {}).map(([k, c]) => [scrub(k), { source: c.source, savedAt: c.savedAt }])),
      trackCounts: state.creds?.trackCounts, elsevierCount: state.creds?.elsevierCount,
      vaultError: state.vaultError || undefined, vaultErrorType: state.vaultErrorType,
      sessions: sessionDiagnostics(state.sessions, clean), sessionOff: state.sessionOff,
      granted: state.granted, loginGranted: state.loginGranted,
      scholarone: { added: scholaroneSites, discovered: state.discovered?.scholaroneSites, ungranted: state.discovered?.s1Ungranted, rejected: state.s1Rejected },
      web: (state.web || []).map((w) => webDiagnostics(w, clean)),
    },
    schedule: alarms.map((a) => ({ name: a.name, at: a.scheduledTime, every: a.periodInMinutes })),
    ...await manuscripts(state.items, focus, true, redact),
    logs: logs.slice(-150).map((l) => ({ at: l.at, source: redact(loc(l.source)), level: l.level, msg: clean(loc(l.msg)), ...(l.stack && { stack: clean(l.stack) }) })),
    pages: pages.map((p) => ({ ...p, platform: pagePlatform(p.url), url: p.url && clean(p.url), outline: p.outline && redact(p.outline) })),
  };
}

export function isIssueNumber(value) {
  return Number.isSafeInteger(value) && value > 0;
}

/** 网站可能把网址或稿件字段填进刊名。这些值只留在本地，不作为简称建议。 */
export function abbreviationReport(journal, abbr, papers, usernames) {
  const values = [journal, abbr];
  // 与 deploy/report.py 的两字段请求校验一致。
  const unsafe = /[\x00-\x1f\x7f-\x9f\u2028\u2029@]|%40|\/\/|\bwww\.|[a-z0-9-]\.[a-z]{2,}\b/i;
  if (values.some((v) => unsafe.test(v)) || papers.some((it) => values.includes(it.status))) return;
  const lower = values.map((v) => v.toLowerCase());
  for (const field of [...papers.flatMap(manuscriptFields), ...usernames]) {
    if (typeof field !== 'string' || !field.trim()) continue;
    const term = field.trim().toWellFormed();
    const encoded = encodeURIComponent(term).toLowerCase();
    if (lower.some((v) => v.includes(term.toLowerCase()) || v.includes(encoded))) return;
  }
  return { journal, abbr };
}

// 反馈即使不附带诊断，也会带版本与运行环境。简称建议与进度查询不走反馈表单。
export function reportDataTypes(payload) {
  const types = ['technicalAndInteraction'];
  if (payload.email || payload.image || /[^\s@]+@[^\s@]+\.[^\s@]+/.test(payload.note)) types.push('personallyIdentifyingInfo');
  if (payload.note || payload.image) types.push('personalCommunications');
  // 截图可能含有地址栏。诊断中的访问记录还可能出现在日志、分刊标识和站点连接中。
  const { here, siteUrl, pages, connections, manuscripts, logs, platforms, note } = payload;
  if (payload.image || here || siteUrl || pages?.some(p => p.url) || connections?.web?.length ||
      /https?:\/\//i.test(JSON.stringify([logs, platforms, note])) ||
      /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b/i.test(JSON.stringify([connections, manuscripts?.map(it => it.site), logs?.map(l => l.msg)])))
    types.push('browsingActivity');
  return types;
}

export async function sendReport(report) {
  const res = await fetch(REPORT_URL, { method: 'POST', body: JSON.stringify(report), signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw Object.assign(new Error('HTTP ' + res.status), { status: res.status });
  const { id, key, issue } = await res.json();
  if (!id) throw new Error('Missing report ID');
  return isIssueNumber(issue) ? { id, key, issue } : { id, key };
}

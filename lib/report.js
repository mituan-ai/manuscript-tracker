// 诊断报告：用户预览后点「发送」才发出。目标是凭一份报告就能定位到平台、步骤和适配器。
// 不带：账号密码、Cookie、令牌、稿件标题和作者、完整稿件号、网址查询参数。
// 稿件号只留格式（AAA-9999）和哈希（同一篇在不同平台上哈希相同），页面只留结构、表头和状态词。
import { stageOf, baseManuscriptId, hideDuplicates, resolveItems } from './normalize.js';
import { SESSION_SITES } from './hosts.js';
import { loc } from './i18n.js';

export const REPORT_URL = 'https://report.eonmaze.com/';
const PAGE_BUDGET = 30000;
const TOTAL_PAGE_BUDGET = 150000;

/** 文本的形状：字母变 A/a，数字变 9，中日韩字变「字」。稿件号格式、日期格式仍看得出来。 */
export const shape = (s) => String(s).replace(/[A-Z]/g, 'A').replace(/[a-z]/g, 'a').replace(/\d/g, '9').replace(/[㐀-鿿가-힯぀-ヿ]/g, '字');

/** 网址只留来源、路径（像编号的段只留形状）和查询参数名。相对网址同样处理。 */
function cleanUrl(u) {
  try {
    const x = new URL(u, 'http://relative.invalid');
    const origin = x.origin === 'http://relative.invalid' ? '' : x.origin;
    return origin + x.pathname.replace(/[^/]+/g, (seg) => (/\d{4}|[A-Za-z0-9_-]{24}/.test(seg) ? shape(seg) : seg)) + (x.search ? '?' + [...x.searchParams.keys()].join('&') : '');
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

// ───────── 页面结构 ─────────

const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'TEMPLATE', 'HEAD', 'LINK', 'META', 'IMG', 'BR', 'HR', 'PATH']);
// 这些元素的文字是界面标签，原样保留（脱敏后）；其他文字只留形状
const LABEL = 'th,label,button,legend,caption,h1,h2,h3,h4,h5,h6,option,summary,[role=columnheader],[role=tab],[role=button],[role=heading]';

function textOf(el, label) {
  const t = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  if (label || stageOf(t) !== 'unknown') return JSON.stringify(scrub(t).slice(0, 80));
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
  if (href) s += `[href=${scrub(/^(javascript|mailto):/i.test(href) ? href.slice(0, 60) : cleanUrl(href)).slice(0, 120)}]`;
  return s;
}

/** 页面骨架：每行一个元素，缩进表示层级；同样的兄弟元素（表格行等）只留前 3 个。 */
function outline(root, budget = PAGE_BUDGET, tagsOnly = false) {
  const out = [];
  let used = 0;
  const walk = (el, depth) => {
    if (used > budget) return;
    const label = el.matches?.(LABEL);
    const line = '  '.repeat(depth) + (tagsOnly ? el.tagName.toLowerCase() : describe(el) + (textOf(el, label) ? ' ' + textOf(el, label) : ''));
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

/** 一个页面（或框架）的诊断：网址（不带查询值）、计数和骨架。 */
export function pageSummary(doc, url = '', budget = PAGE_BUDGET) {
  return {
    url: url && scrub(url),
    tables: doc.querySelectorAll('table, [role=table], [role=grid], [role=treegrid]').length,
    rows: doc.querySelectorAll('tr, [role=row]').length,
    headers: doc.querySelectorAll('th, [role=columnheader]').length,
    login: !!doc.querySelector('input[type=password]'),
    // NESTOR 的行里可能用标题标签显示稿名，诊断只保留标签层次。
    outline: outline(doc.body, budget, SESSION_SITES.nestor.pages.test(url)),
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

async function manuscripts(items) {
  const list = Object.values(items || {});
  const shown = new Set(hideDuplicates(list).map((i) => i.key));
  const linked = Object.fromEntries(resolveItems(items || {}).filter((i) => i.relation).map((i) => [i.key, i.relation]));
  return Promise.all(list.map(async (it) => ({
    id: it.manuscriptId ? await hash(baseManuscriptId(it.manuscriptId)) : null,
    idShape: it.manuscriptId ? shape(it.manuscriptId) : null,
    platform: it.platform,
    venue: it.venue,
    site: it.site && scrub(it.site),
    status: scrub(it.status),
    stage: stageOf(it.status, it.section),
    hidden: !shown.has(it.key) || undefined,
    unseen: it.unseen || undefined,
    superseded: linked[it.key], // 'revision' 交了修改稿 / 'resubmission' 已重投
    unlinked: it.unlinked?.length || undefined,
    review: it.extra?.reviewSummary,
    submittedAt: it.submittedAt, updatedAt: it.updatedAt, decidedAt: it.decidedAt,
    firstSeenAt: it.firstSeenAt, lastSeenAt: it.lastSeenAt, lastChangedAt: it.lastChangedAt,
    history: (it.history || []).slice(-6).map((h) => ({ at: h.at, status: scrub(h.status), from: h.from && scrub(h.from), initial: h.initial, review: h.review })),
  })));
}

function platforms(state) {
  return Object.fromEntries(state.adapters.map(({ id }) => {
    const p = state.platforms[id];
    if (!p || p.status === 'disabled') return null;
    const { status, count, lastRunAt, lastOkAt, retryAt, running, windowId, ms } = p;
    return [id, { status, checks: p.checks, message: p.message && scrub(loc(p.message)), count, lastRunAt, lastOkAt, retryAt, running, window: !!windowId || undefined, ms }];
  }).filter(Boolean));
}

function browserInfo() {
  const ua = navigator.userAgent;
  const os = /Windows NT 10/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : 'other';
  return { browser: (ua.match(/Edg\/\d+/) || ua.match(/Chrome\/\d+/))?.[0], os, uiLang: navigator.language };
}

/** 完整报告。pages：弹窗在投稿网站上发起时，当前页面的结构。 */
export async function buildReport(state, pages = []) {
  const { logs = [] } = await chrome.storage.local.get('logs');
  const alarms = await chrome.alarms?.getAll().catch(() => []) ?? [];
  const { interval, lang, notify, captureLogins, scholaroneSites = [] } = state.settings;
  return {
    schema: 2,
    version: chrome.runtime.getManifest().version,
    ...browserInfo(),
    at: Date.now(),
    settings: { interval, lang, notify, captureLogins },
    platforms: platforms(state),
    connections: {
      accounts: Object.fromEntries(Object.entries(state.creds?.creds || {}).map(([k, c]) => [scrub(k), { source: c.source, savedAt: c.savedAt }])),
      trackCounts: state.creds?.trackCounts, elsevierCount: state.creds?.elsevierCount,
      vaultError: state.vaultError || undefined, vaultErrorType: state.vaultErrorType,
      sessions: state.sessions, sessionOff: state.sessionOff,
      granted: state.granted, loginGranted: state.loginGranted,
      scholarone: { added: scholaroneSites, discovered: state.discovered?.scholaroneSites, ungranted: state.discovered?.s1Ungranted, rejected: state.s1Rejected },
      web: (state.web || []).map((w) => ({ host: w.host, journal: w.journal, family: w.family, granted: w.granted, status: w.status, count: w.count })),
    },
    schedule: alarms.map((a) => ({ name: a.name, at: a.scheduledTime, every: a.periodInMinutes })),
    manuscripts: await manuscripts(state.items),
    logs: logs.slice(-150).map((l) => ({ at: l.at, source: loc(l.source), level: l.level, msg: scrub(loc(l.msg)), ...(l.stack && { stack: scrub(l.stack) }) })),
    pages,
  };
}

export async function sendReport(report) {
  const res = await fetch(REPORT_URL, { method: 'POST', body: JSON.stringify(report), signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw Object.assign(new Error('HTTP ' + res.status), { status: res.status });
  const { id, key } = await res.json();
  if (!id) throw new Error('Missing report ID');
  return { id, key };
}

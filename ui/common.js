// 弹窗和追踪面板共用的工具。
import { STAGES, stageOf, fmtDate, workId } from '../lib/normalize.js';
import { prepareItems, isActive, changedAt } from '../lib/view.js';
import { L, loc, getLang, bilingual } from '../lib/i18n.js';
import { buildReport, sendReport } from '../lib/report.js';

export { STAGES, stageOf, fmtDate, L, loc, workId };
export * from '../lib/view.js';

if (globalThis.chrome?.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'data-cleared') location.reload();
  });
}

export const send = (type, data = {}) => chrome.runtime.sendMessage({ type, ...data });

// 弹窗和面板里没被接住的异常交给后台记进日志（各页面直接写日志会互相覆盖）
if (globalThis.chrome?.runtime?.sendMessage && globalThis.addEventListener) {
  const crash = (e) => send('ui:crash', { where: location.pathname.split('/').pop(), message: e?.message || String(e), stack: e?.stack }).catch(() => {});
  addEventListener('error', (e) => crash(e.error || e.message));
  addEventListener('unhandledrejection', (e) => crash(e.reason));
}

/** 内容变了才替换 innerHTML。查询期间后台会频繁写存储，每次都把期刊卡片整块重建会让卡片闪烁（尤其是带 backdrop-filter 的卡片）。
 *  同一个元素要一直用它来写，不要再直接赋 innerHTML，否则记下的内容会过期。 */
const lastHtml = new WeakMap();
export function setHtml(el, html) {
  if (!el || lastHtml.get(el) === html) return;
  el.innerHTML = html;
  lastHtml.set(el, html);
}

/** 这次存储变化只有运行日志（查询的每一步都会写一条），不影响稿件和状态的显示。 */
export const onlyLogs = (changes) => Object.keys(changes).every((k) => k === 'logs');

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** 投稿系统的名称：只用于诊断信息和运行日志，界面上按期刊展示。 */
const PLATFORM_LABEL = {
  scholarone: 'ScholarOne',
  rex: 'IEEE Author Portal',
  paperplaza: 'PaperPlaza',
  css: 'IEEE CSS PaperPlaza',
  ras: 'IEEE RAS PaperCept',
  tcct: 'TCCT',
  elsevier: 'Elsevier',
  iop: 'IOP Publishing',
  aps: 'APS',
  mdpi: 'MDPI',
  wiley: 'Wiley',
  aip: 'AIP Publishing',
  snapp: 'Springer Nature Snapp',
  get web() {
    return L('其他投稿网站', 'Other sites');
  },
};


export function ago(ms) {
  if (!ms) return L('从未', 'never');
  // 平台只给到天的日期解析成本地零点，只能按天说；按小时算会把"今天"说成"16 小时前"
  if (new Date(ms).setHours(0, 0, 0, 0) === ms) {
    const d = Math.round((new Date().setHours(0, 0, 0, 0) - ms) / 86400000);
    return d <= 0 ? L('今天', 'today') : d === 1 ? L('昨天', 'yesterday') : L(`${d} 天前`, `${d} d ago`);
  }
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return L('刚刚', 'just now');
  if (m < 60) return L(`${m} 分钟前`, `${m} min ago`);
  const h = Math.floor(m / 60);
  if (h < 24) return L(`${h} 小时前`, `${h} h ago`);
  const d = Math.floor(h / 24);
  return L(`${d} 天前`, `${d} d ago`);
}

const untitled = () => L('（无标题）', '(Untitled)');

export const days = (ms) => (ms ? Math.max(0, Math.floor((Date.now() - ms) / 86400000)) : null);

const DAY = 86400000;

/** 平台给的原始状态里常带上决定日期，例如 "Accept (18-Oct-2026)"，界面上单独显示日期，这里去掉。 */
export const cleanStatus = (s) => String(s || '').replace(/\s*\(\d{1,2}-[A-Za-z]{3}-\d{4}\)/g, '').trim();

/** 一篇稿件一行：阶段、标题、稿件号，下面一行是原始状态和时间。
 *  没有标题的（IOP、APS 只给稿件号）用稿件号当标题，右边不再重复。
 *  compact（弹窗）：下面一行只留原始状态和最近一次变化，窄，放不下更多。 */
export function msRow(it, { interactive = false, compact = false } = {}) {
  const active = isActive(it);
  const waited = days(it.submittedAt);
  const ch = changedAt(it);
  const changed = ch && `<span class="${Date.now() - ch < 3 * DAY ? 'hot' : ''}">${L(`${ago(ch)}有变化`, `Changed ${ago(ch)}`)}</span>`;
  const since = active && waited != null && L(`已投 ${waited} 天`, waited ? `Submitted ${waited} day${waited === 1 ? '' : 's'} ago` : 'Submitted today');
  const decided = !active && it.decidedAt && L(`${fmtDate(it.decidedAt)} 决定`, `Decided ${fmtDate(it.decidedAt)}`);
  const meta = (compact ? [esc(cleanStatus(it.status)), changed || since || decided] : [
    esc(cleanStatus(it.status)),
    it.relation && (it.resubmittedAs
      ? (it.relation === 'revision' ? L(`修改稿 ${esc(it.resubmittedAs)}`, `Revised as ${esc(it.resubmittedAs)}`) : L(`已重投为 ${esc(it.resubmittedAs)}`, `Resubmitted as ${esc(it.resubmittedAs)}`))
      : L('已重投', 'Resubmitted')),
    since,
    decided,
    changed,
  ]).filter(Boolean);
  const idAsTitle = !it.title && !!it.manuscriptId;
  const title = it.title || it.manuscriptId || untitled();
  const tag = compact ? 'a' : 'div';
  const href = compact ? ` href="options.html#ms=${encodeURIComponent(it.key)}"` : '';
  const attrs = interactive ? ` tabindex="0" role="button" aria-expanded="false"` : '';
  return `<${tag}${href} class="ms${compact ? ' compact' : ''}${active ? '' : ' done'}${it.unseen ? ' unseen' : ''}" data-key="${esc(it.key)}"${attrs}>
    ${stageBadge(it.stage)}
    <div class="t${idAsTitle ? ' idt' : ''}" title="${esc(title)}">${it.unseen ? `<span class="new">${L('新', 'New')}</span>` : ''}${esc(title)}</div>
    ${compact || idAsTitle ? '' : `<span class="id">${esc(it.manuscriptId || '')}</span>`}
    <div class="meta">${meta.join(' · ')}</div>
  </${tag}>`;
}

// 只确认持续出现在可见视口内的版本。切换页面、筛选或切到后台即取消计时。
export function watchUnread(root) {
  const visible = new Map();
  let timer;
  const schedule = () => {
    clearTimeout(timer);
    if (document.hidden || !visible.size) return;
    timer = setTimeout(() => {
      const versions = {};
      for (const [row, at] of visible) {
        if (!document.hidden && row.isConnected && row.getClientRects().length) versions[row.dataset.key] = at;
        observer.unobserve(row);
      }
      visible.clear();
      if (Object.keys(versions).length) send('ui:markSeen', { versions });
    }, 2000);
  };
  const observer = new IntersectionObserver((entries) => {
    for (const { target, intersectionRatio } of entries) {
      if (intersectionRatio >= 0.5) visible.set(target, Number(target.dataset.version));
      else visible.delete(target);
    }
    schedule();
  }, { threshold: 0.5 });
  document.addEventListener('visibilitychange', schedule);
  return (items) => {
    observer.disconnect();
    visible.clear();
    clearTimeout(timer);
    for (const row of root.querySelectorAll('.ms.unseen')) {
      const it = items[row.dataset.key];
      if (!it?.unseen) continue;
      row.dataset.version = it.lastChangedAt;
      observer.observe(row);
    }
  };
}

/** 期刊卡片的头部：全名、缩写；同一期刊有多篇时写篇数（每篇的状态在行里，不再写「几篇进行中」）。 */
export function journalHead(g) {
  const n = g.items.length;
  const count = n > 1 ? `<span class="count">${L(`${n} 篇`, `${n} manuscripts`)}</span>` : '';
  return `<header><h3 title="${esc(g.name)}">${esc(g.name)}</h3>${g.abbr ? `<span class="abbr">${esc(g.abbr)}</span>` : ''}${count}</header>`;
}

/** 线条图标，来自 Lucide（ISC 许可）。 */
export const ICON = {
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>',
  panel: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18M9 21V9"/></svg>',
  external: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>',
  lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>',
  // 浏览器工具栏上的按钮：扩展（拼图，照 Edge / Chrome 的样子画）、在工具栏中显示（Edge 的眼睛）、固定（Chrome 的图钉）
  puzzle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 7h3V5.25a2.25 2.25 0 0 1 4.5 0V7h3a2 2 0 0 1 2 2v2.75h1.75a2.25 2.25 0 0 1 0 4.5H17.5V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z"/></svg>',
  eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>',
};

export const openPanel = (hash = '') => send('ui:openPanel', { hash });

export function peopleText(it) {
  return (it.people || []).map((p) => `${p.role}: ${p.name}`).join('；');
}

export function reviewText(it) {
  const r = it.extra?.reviewSummary;
  if (!r) return '';
  const [sent, accepted, done] = [r.ReviewInvitationsSent, r.ReviewInvitationsAccepted, r.ReviewsCompleted].map((x) => x ?? '?');
  return L(`审稿邀请 ${sent} · 接受 ${accepted} · 完成 ${done}`, `Reviewers invited ${sent} · accepted ${accepted} · completed ${done}`);
}

/** 时间线上审稿进度的变化（lib/store.js 的 reviewCounts：「邀请/接受/完成」），只列变了的几项。 */
export function reviewChange(from, to) {
  const a = String(from || '').split('/');
  const b = String(to || '').split('/');
  const names = [L('审稿邀请', 'invited'), L('接受', 'accepted'), L('完成', 'completed')];
  const diff = names.map((n, i) => (a[i] !== b[i] ? `${n} ${a[i] ?? '?'} → ${b[i] ?? '?'}` : null)).filter(Boolean);
  return `${L('审稿进度：', 'Review progress: ')}${diff.join(L('，', ', ')) || to}`;
}

/** 导出成 投稿记录.md 的风格：按论文分组，每次投稿一个代码块。 */
export function toMarkdown(itemsObj) {
  const items = prepareItems(itemsObj);
  const norm = (t) => (t || '').toLowerCase().replace(/[^a-z0-9一-龥]+/g, '');
  const groups = new Map();
  for (const it of items) {
    const k = norm(it.title) || it.key;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(it);
  }
  const out = [L(`<!-- mituan 投稿追踪导出 ${new Date().toLocaleString()} -->`, `<!-- mituan Manuscript Tracker export ${new Date().toLocaleString()} -->`), ''];
  for (const list of groups.values()) {
    list.sort((a, b) => (a.submittedAt || a.firstSeenAt) - (b.submittedAt || b.firstSeenAt));
    out.push(`### ${list[0].title || untitled()}`);
    list.forEach((it, i) => {
      const venue = it.venue || PLATFORM_LABEL[it.platform];
      out.push(L(`#### ${i + 1}. ${venue}（${it.manuscriptId || '—'}）`, `#### ${i + 1}. ${venue} (${it.manuscriptId || '—'})`), '```');
      if (it.people?.length) out.push(peopleText(it));
      if (it.submittedAt) out.push(`${fmtDate(it.submittedAt)}: Submitted`);
      for (const h of it.history || []) out.push(`${fmtDate(h.at)}: ${h.review && h.from === h.status ? reviewChange(h.reviewFrom, h.review) : h.status}${h.initial ? L('（首次记录）', ' (first recorded)') : ''}`);
      if (it.decidedAt && !(it.history || []).some((h) => fmtDate(h.at) === fmtDate(it.decidedAt))) out.push(`${fmtDate(it.decidedAt)}: ${L('决定日期', 'Decision date')}`);
      const rv = reviewText(it);
      if (rv) out.push(rv);
      out.push('```');
    });
    out.push('');
  }
  return out.join('\n');
}

// ───────── mituan 品牌与通用组件 ─────────

export const BRAND = {
  name: 'mituan',
  get product() {
    return L('投稿追踪', 'Manuscript Tracker');
  },
  homepage: 'https://tracker.eonmaze.com/', // 产品官网（顶部 logo 链接）
  author: 'https://mituan-ai.github.io/', // mituan 个人主页
  github: 'https://github.com/mituan-ai/manuscript-tracker',
};

/**
 * 反馈有两条路：GitHub issue（推荐，公开，可以贴截图、来回讨论，模板在 .github/ISSUE_TEMPLATE/）和邮件（不公开）。
 * 两边都按「哪个期刊或网站、看到什么、本来应该是什么、怎么出现的、截图、诊断信息」引导，免得只写一句话没法查。
 * GitHub 链接只预填版本号和浏览器这类不敏感的信息；诊断信息复制到剪贴板，由用户决定贴不贴（issue 是公开的）。
 */
export const FEEDBACK_EMAIL = 'mituan@eonmaze.com';
const mailto = (subject, body) => `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
const issueUrl = (template, fields) => `${BRAND.github}/issues/new?${new URLSearchParams({ template, ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v)) })}`;
const version = () => chrome.runtime.getManifest().version;
const browserName = () => {
  const m = /(Edg|OPR|Chrome)\/(\d+)/.exec(navigator.userAgent) || [];
  const os = /Windows/.test(navigator.userAgent) ? 'Windows' : /Mac OS X/.test(navigator.userAgent) ? 'macOS' : /Linux/.test(navigator.userAgent) ? 'Linux' : '';
  return [m[1] && `${{ Edg: 'Edge', OPR: 'Opera' }[m[1]] || m[1]} ${m[2]}`, os].filter(Boolean).join(' / ');
};

/** 「没有你投稿的期刊？」：GitHub 上提需求。在投稿网站上点开时带上网站首页（不带稿件页的网址）。 */
export const requestIssue = ({ site = '' } = {}) => issueUrl('journal.yml', { site });

/** 同上，用邮件。 */
export const requestMail = ({ site = '' } = {}) =>
  mailto(
    L('希望支持：（期刊名称）', 'Support request: (journal name)'),
    L(
      `你好，我希望 mituan 投稿追踪支持下面的期刊。\n\n期刊名称：\n出版社：\n投稿网站网址（登录页或首页即可，不用贴稿件页）：${site}\n\n我的稿件在这个网站上的情况（有几篇、在哪个栏目、现在是什么状态）：\n\n在稿件列表页点工具栏上的 mituan 图标后，弹窗里写了什么：\n\n稿件列表页的截图（请遮住稿件标题、姓名和稿件编号）：\n`,
      `Hi, I would like mituan Manuscript Tracker to support this journal.\n\nJournal:\nPublisher:\nSubmission site URL (the sign-in or home page; not a manuscript page): ${site}\n\nMy manuscripts on this site (how many, under which tab, current status):\n\nWhat the popup said when I clicked the mituan icon on the manuscript list:\n\nA screenshot of the manuscript list (please cover titles, names and manuscript IDs):\n`,
    ),
  );

/** 「问题反馈」：GitHub 上提交。report：已发送的诊断报告编号。 */
export const reportIssue = (report = '') => issueUrl('bug.yml', { version: version(), browser: browserName(), report });

/** 同上，用邮件。 */
export const reportMail = (report = '') =>
  mailto(
    L(`问题反馈：（一句话说明，例如「MDPI 共同作者的稿件不显示」） · v${version()}`, `Problem report: (one line, e.g. "MDPI co-authored manuscripts missing") · v${version()}`),
    L(
      `期刊或投稿网站（例如 Sensors / susy.mdpi.com）：\n\n发生了什么（你看到了什么，本来应该是什么；有提示或报错请照抄原文）：\n\n怎么出现的（做了哪几步，每次都这样还是偶尔，从什么时候开始）：\n\n截图（扩展里和投稿网站上各一张，请遮住稿件标题、姓名和稿件编号）：\n\n浏览器：${browserName()}\n\n诊断报告编号：${report || '（选填，在追踪面板「设置 → 反馈问题」里点「发送诊断报告」获得）'}\n`,
      `Journal or submission site (e.g. Sensors / susy.mdpi.com):\n\nWhat happened (what you saw and what you expected; copy any message word for word):\n\nHow it happens (your steps; every time or sometimes; since when):\n\nScreenshots (one of the extension and one of the submission site; please cover titles, names and manuscript IDs):\n\nBrowser: ${browserName()}\n\nDiagnostic report ID: ${report || '(optional; Settings → Report a problem → Send diagnostic report in the dashboard)'}\n`,
    ),
  );

/** 连接过任何一个平台：填过账号、追踪链接或稿件号，连了 MDPI、Wiley、AIP 或 Springer Nature，或添加过网站。弹窗和稿件页据此决定显示首次引导还是「还没有查到稿件」。 */
// 查成功过的平台也算（只靠浏览器登录的 IEEE、TCCT，只有会话令牌的 ScholarOne 期刊）
export const hasConnection = (s) =>
  !!(Object.values(s.platforms || {}).some((p) => p.lastOkAt) || Object.keys(s.creds.creds).length || s.creds.elsevierCount || Object.values(s.creds.trackCounts || {}).some(Boolean) || Object.values(s.sessions || {}).some(Boolean) || s.web.length);

/** 「加载解压缩的扩展」装的开发版：商店安装时会往清单里加 update_url，开发版没有。开发版不会自动更新。 */
const isDev = () => !chrome.runtime.getManifest().update_url;

const versionHtml = (dev = isDev()) =>
  `<span class="ver" title="${dev ? L('从文件夹加载的开发版，不会自动更新', 'Developer copy loaded from a folder; it does not update automatically') : L('从扩展商店安装，会自动更新', 'Installed from the store; it updates automatically')}">v${chrome.runtime.getManifest().version}${dev ? L(' 开发版', ' dev') : ''}</span>`;

export const footerHtml = () =>
  `<span>© <a href="${BRAND.author}" target="_blank"><b>mituan</b></a></span><a href="${BRAND.homepage}" target="_blank">${L('官网', 'Website')}</a><a href="${BRAND.github}" target="_blank">GitHub</a><a href="#feedback" data-panel="#feedback">${L('问题反馈', 'Feedback')}</a>${versionHtml()}`;

/** 阶段徽章：只传阶段色，文字、底色和边框的深浅由 style.css 按亮暗主题混出来。 */
function stageBadge(stage) {
  const st = STAGES[stage] || STAGES.unknown;
  return `<span class="stage" style="--sc:${st.color}">${st.label}</span>`;
}

/* 主题：system / dark / light，与 mituan 控制台共用 localStorage mt-theme（ui/theme.js 在绘制前读取）。在设置页里选。 */
export const THEME_TITLE = bilingual({ system: ['跟随系统', 'System'], dark: ['深色', 'Dark'], light: ['浅色', 'Light'] });

export function currentTheme() {
  try {
    const t = localStorage.getItem('mt-theme');
    return t === 'light' || t === 'dark' ? t : 'system';
  } catch {
    return 'system';
  }
}

export function setTheme(t) {
  try {
    if (t === 'system') localStorage.removeItem('mt-theme');
    else localStorage.setItem('mt-theme', t);
  } catch {}
  if (t === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
}

/** 换语言：记下偏好，同步给后台（通知用），然后重新加载页面，静态和动态文字一起切换。 */
export async function setLangPref(v) {
  try {
    if (v === 'auto') localStorage.removeItem('mt-lang');
    else localStorage.setItem('mt-lang', v);
  } catch {}
  await send('ui:saveSettings', { patch: { lang: v } }).catch(() => {});
  location.reload();
}

/** 静态 HTML 的属性（title、placeholder、aria-label）：中文写在属性里，英文写在 data-en-<属性>，英文界面时替换。 */
export function localizeAttrs(root = document) {
  if (getLang() !== 'en') return;
  for (const el of root.querySelectorAll('*'))
    for (const a of [...el.attributes]) if (a.name.startsWith('data-en-')) el.setAttribute(a.name.slice(8), a.value);
}

/* 语言：auto（跟随系统）/ zh / en，存在 localStorage mt-lang（ui/theme.js 在绘制前读取）和 settings.lang（后台通知用）。 */
export function currentLangPref() {
  try {
    const v = localStorage.getItem('mt-lang');
    return v === 'zh' || v === 'en' ? v : 'auto';
  } catch {
    return 'auto';
  }
}

export function toast(msg) {
  let t = document.getElementById('toast');
  if (!t) {
    t = Object.assign(document.createElement('div'), { id: 'toast', className: 'toast' });
    t.setAttribute('role', 'status');
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove('show'), 1800);
}

// 用户可以先看完整内容，只有点「发送」才发出。发出后给编号，可直接带着编号去 GitHub 或邮件里补充说明。
export async function openReport(state, pages = []) {
  const report = await buildReport(state, pages);
  const dlg = document.createElement('dialog');
  dlg.setAttribute('aria-labelledby', 'reportTitle');
  dlg.className = 'report card';
  dlg.innerHTML = `<b id="reportTitle">${L('发送诊断报告', 'Send a diagnostic report')}</b>
    <div class="small">${L('包含各平台的运行状态、最近的运行日志、稿件的状态记录和当前页面的结构，用来定位问题。不含账号密码、稿件标题、作者和完整稿件号。仅发给 mituan，保存 90 天。', 'Includes platform status, recent activity, manuscript status history and the structure of this page, so the problem can be pinned down. No passwords, titles, authors or full manuscript IDs. Sent only to mituan and kept for 90 days.')}</div>
    <textarea aria-label="${L('备注', 'Note')}" rows="2" maxlength="1000" placeholder="${L('出了什么问题？（选填）', 'What went wrong? (optional)')}"></textarea>
    <details><summary class="small">${L('查看发送内容', 'See what is sent')}</summary><pre></pre></details>
    <div class="row"><button class="primary sm" type="button" data-send>${L('发送', 'Send')}</button><button class="sm ghost" type="button" data-close>${L('取消', 'Cancel')}</button></div>`;
  dlg.querySelector('pre').textContent = JSON.stringify(report, null, 1);
  dlg.addEventListener('click', async (e) => {
    if (e.target.closest('[data-close]')) return dlg.close();
    const open = e.target.closest('[data-open]');
    if (open) return window.open(open.dataset.open, '_blank', 'noopener');
    const btn = e.target.closest('[data-send]');
    if (!btn) return;
    btn.disabled = true;
    try {
      const id = await sendReport({ ...report, note: dlg.querySelector('textarea').value.trim() });
      dlg.innerHTML = `<b id="reportTitle">${L('已发送', 'Sent')}</b>
        <div class="small">${L(`报告编号 <code>${esc(id)}</code>。想补充截图或跟进进展，可以带着编号反馈：`, `Report ID <code>${esc(id)}</code>. To add screenshots or follow up, report with this ID:`)}</div>
        <div class="row"><button class="sm" type="button" data-open="${esc(reportIssue(id))}">${L('GitHub 反馈', 'GitHub issue')}</button><button class="sm" type="button" data-open="${esc(reportMail(id))}">${L('邮件反馈', 'Email')}</button><button class="sm ghost" type="button" data-close>${L('完成', 'Done')}</button></div>`;
    } catch (e) {
      btn.disabled = false;
      dlg.querySelector('.small').textContent = e.status === 413 ? L('报告过大，请改用邮件反馈。', 'Report too large. Please use email.')
        : e.status === 429 ? L('发送过于频繁，请稍后再试。', 'Too many reports. Please wait before retrying.')
        : L('没发出去，请稍后再试。', "Couldn't send; try again later.");
    }
  });
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

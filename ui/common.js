// 弹窗和追踪面板共用的工具。
import { STAGES, stageOf, fmtDate } from '../lib/normalize.js';
import { prepareItems, isActive, changedAt } from '../lib/view.js';
import { L, loc, getLang } from '../lib/i18n.js';

export { STAGES, stageOf, fmtDate, L, loc, getLang };
export * from '../lib/view.js';

export const send = (type, data = {}) => chrome.runtime.sendMessage({ type, ...data });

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
export const PLATFORM_LABEL = {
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
  get web() {
    return L('其他投稿网站', 'Other sites');
  },
};

/** 每个键都是 getter，读取时按当前语言取。 */
const bilingual = (table) => {
  const o = {};
  for (const [k, t] of Object.entries(table)) Object.defineProperty(o, k, { get: () => L(...t), enumerable: true });
  return o;
};

export const STATUS_TEXT = bilingual({
  ok: ['正常', 'OK'],
  partial: ['部分成功', 'Partly OK'],
  running: ['查询中', 'Checking'],
  disabled: ['未配置', 'Not set up'],
  skipped: ['已跳过', 'Skipped'],
  'need-credential': ['缺少账号', 'No account'],
  'auth-rejected': ['密码被拒', 'Password rejected'],
  'need-human': ['需要处理', 'Needs attention'],
  blocked: ['被拦截', 'Blocked'],
  'parse-error': ['页面改版', 'Page changed'],
  error: ['出错', 'Error'],
});

export function statusTone(p) {
  if (!p) return 'idle';
  if (p.running) return 'run';
  if (p.status === 'ok') return 'ok';
  if (p.status === 'partial' || p.status === 'skipped' || p.status === 'need-credential') return 'warn';
  if (p.status === 'disabled' || !p.status) return 'idle';
  return 'bad';
}

export function ago(ms) {
  if (!ms) return L('从未', 'never');
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return L('刚刚', 'just now');
  if (m < 60) return L(`${m} 分钟前`, `${m} min ago`);
  const h = Math.round(m / 60);
  if (h < 48) return L(`${h} 小时前`, `${h} h ago`);
  return L(`${Math.round(h / 24)} 天前`, `${Math.round(h / 24)} d ago`);
}

export const untitled = () => L('（无标题）', '(Untitled)');

export const days = (ms) => (ms ? Math.max(0, Math.floor((Date.now() - ms) / 86400000)) : null);

const DAY = 86400000;

/** 平台给的原始状态里常带上决定日期，例如 "Accept (18-Oct-2026)"，界面上单独显示日期，这里去掉。 */
export const cleanStatus = (s) => String(s || '').replace(/\s*\(\d{1,2}-[A-Za-z]{3}-\d{4}\)/g, '').trim();

/** 一篇稿件一行：阶段、标题、稿件号，下面一行是原始状态和时间。 */
export function msRow(it, { interactive = false, compact = false } = {}) {
  const active = isActive(it);
  const waited = days(it.submittedAt);
  const ch = changedAt(it);
  const meta = [
    compact && it.manuscriptId && `<span class="mid">${esc(it.manuscriptId)}</span>`,
    esc(cleanStatus(it.status)),
    it.resubmittedAs && L(`已重投为 ${esc(it.resubmittedAs)}`, `Resubmitted as ${esc(it.resubmittedAs)}`),
    active && waited != null && L(`已投 ${waited} 天`, waited ? `Submitted ${waited} day${waited === 1 ? '' : 's'} ago` : 'Submitted today'),
    !active && it.decidedAt && L(`${fmtDate(it.decidedAt)} 决定`, `Decided ${fmtDate(it.decidedAt)}`),
    ch && `<span class="${Date.now() - ch < 3 * DAY ? 'hot' : ''}">${L(`${ago(ch)}有变化`, `Changed ${ago(ch)}`)}</span>`,
  ].filter(Boolean);
  const attrs = interactive ? ` tabindex="0" role="button" aria-expanded="false"` : '';
  return `<div class="ms${compact ? ' compact' : ''}${active ? '' : ' done'}${it.unseen ? ' unseen' : ''}" data-key="${esc(it.key)}"${attrs}>
    ${stageBadge(it.stage)}
    <div class="t" title="${esc(it.title)}">${it.unseen ? `<span class="new">${L('新', 'New')}</span>` : ''}${esc(it.title || untitled())}</div>
    ${compact ? '' : `<span class="id">${esc(it.manuscriptId || '')}</span>`}
    <div class="meta">${meta.join(' · ')}</div>
  </div>`;
}

/** 期刊卡片的头部：全名、缩写、稿件数。 */
export function journalHead(g) {
  const n = g.items.length;
  const count = g.active ? L(`${g.active} 篇进行中`, `${g.active} in progress`) : L(`${n} 篇`, `${n} manuscript${n === 1 ? '' : 's'}`);
  return `<header><h3 title="${esc(g.name)}">${esc(g.name)}</h3>${g.abbr ? `<span class="abbr">${esc(g.abbr)}</span>` : ''}<span class="count">${count}</span></header>`;
}

/** 线条图标，来自 Lucide（ISC 许可）。 */
export const ICON = {
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>',
  panel: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18M9 21V9"/></svg>',
  external: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>',
  download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/></svg>',
  lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>',
  // 浏览器工具栏上的按钮：扩展（拼图，照 Edge / Chrome 的样子画）、在工具栏中显示（Edge 的眼睛）、固定（Chrome 的图钉）
  puzzle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 7h3V5.25a2.25 2.25 0 0 1 4.5 0V7h3a2 2 0 0 1 2 2v2.75h1.75a2.25 2.25 0 0 1 0 4.5H17.5V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z"/></svg>',
  eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>',
};

/** 打开追踪面板（已经开着就切过去），可以带上页签或稿件，例如 #accounts、#ms=<key>。 */
export async function openPanel(hash = '') {
  const base = chrome.runtime.getURL('ui/options.html');
  // 扩展自己的页面用 getContexts 就能找到，不需要 tabs 权限
  const [ctx] = await chrome.runtime.getContexts({ contextTypes: ['TAB'] }).then((l) => l.filter((c) => c.documentUrl?.startsWith(base)));
  if (ctx) {
    await chrome.tabs.update(ctx.tabId, { active: true, url: base + hash });
    await chrome.windows.update(ctx.windowId, { focused: true });
  } else await chrome.tabs.create({ url: base + hash });
}

export function peopleText(it) {
  return (it.people || []).map((p) => `${p.role}: ${p.name}`).join('；');
}

export function reviewText(it) {
  const r = it.extra?.reviewSummary;
  if (!r) return '';
  const [sent, accepted, done] = [r.ReviewInvitationsSent, r.ReviewInvitationsAccepted, r.ReviewsCompleted].map((x) => x ?? '?');
  return L(`审稿邀请 ${sent} · 接受 ${accepted} · 完成 ${done}`, `Reviewers invited ${sent} · accepted ${accepted} · completed ${done}`);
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
      for (const h of it.history || []) out.push(`${fmtDate(h.at)}: ${h.status}${h.initial ? L('（首次记录）', ' (first recorded)') : ''}`);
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

/** 反馈都发到这个邮箱；邮件里预先填好模板，用户照着填空就行。 */
export const FEEDBACK_EMAIL = 'mituan@eonmaze.com';
const mailto = (subject, body) => `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

/** 「没有你投稿的期刊？告诉我们」 */
export const requestMail = () =>
  mailto(
    L('希望支持：（期刊名称）', 'Support request: (journal name)'),
    L(
      '你好，我希望 mituan 投稿追踪支持下面的期刊：\n\n期刊名称：\n投稿网站网址（登录页或首页即可）：\n\n（可选）稿件列表页的截图，请先遮住稿件题目和姓名。\n',
      'Hi, I would like mituan Manuscript Tracker to support this journal:\n\nJournal name:\nSubmission site URL (the sign-in page or home page is enough):\n\n(Optional) A screenshot of the manuscript list, with titles and names covered.\n',
    ),
  );

/** 「问题反馈」。copied：诊断信息已经复制到剪贴板，正文里请用户直接粘贴；没复制时告诉用户去哪里复制。 */
export const reportMail = ({ copied = false } = {}) =>
  mailto(
    L(`问题反馈：（一句话描述） · v${chrome.runtime.getManifest().version}`, `Problem report: (one line) · v${chrome.runtime.getManifest().version}`),
    L(
      `遇到的问题：\n\n期刊或投稿网站：\n\n诊断信息（不含账号、密码和稿件标题）：${copied ? '已经帮你复制好了，在下面粘贴即可' : '在追踪面板的「设置 → 反馈问题」里点「复制诊断信息」，再粘贴到下面'}\n\n`,
      `What went wrong:\n\nJournal or submission site:\n\nDiagnostics (no accounts, passwords or manuscript titles): ${copied ? 'already copied; paste them below' : 'click Copy diagnostics under Settings → Report a problem in the dashboard, then paste them below'}\n\n`,
    ),
  );

/** 连接过任何一个平台：填过账号、追踪链接或稿件号，连了 MDPI，或添加过网站。弹窗和稿件页据此决定显示首次引导还是「还没有查到稿件」。 */
export const hasConnection = (s) =>
  !!(Object.keys(s.creds.creds).length || s.creds.elsevierCount || Object.values(s.creds.trackCounts || {}).some(Boolean) || s.mdpiConnected || s.web.length);

/** 「加载解压缩的扩展」装的开发版：商店安装时会往清单里加 update_url，开发版没有。开发版不会自动更新。 */
const isDev = () => !chrome.runtime.getManifest().update_url;

const versionHtml = (dev = isDev()) =>
  `<span class="ver" title="${dev ? L('从文件夹加载的开发版，不会自动更新', 'Developer copy loaded from a folder; it does not update automatically') : L('从扩展商店安装，会自动更新', 'Installed from the store; it updates automatically')}">v${chrome.runtime.getManifest().version}${dev ? L(' 开发版', ' dev') : ''}</span>`;

export const footerHtml = () =>
  `<span>© <a href="${BRAND.author}" target="_blank"><b>mituan</b></a></span><a href="${BRAND.homepage}" target="_blank">${L('官网', 'Website')}</a><a href="${BRAND.github}" target="_blank">GitHub</a><a href="${reportMail()}">${L('问题反馈', 'Feedback')}</a>${versionHtml()}`;

/** 阶段徽章：只传阶段色，文字、底色和边框的深浅由 style.css 按亮暗主题混出来。 */
export function stageBadge(stage) {
  const st = STAGES[stage] || STAGES.unknown;
  return `<span class="stage" style="--sc:${st.color}">${st.label}</span>`;
}

/* 主题：system / dark / light，与 mituan 控制台共用 mt-theme。图标来自 Lucide（ISC 许可）：monitor / moon / sun */
const THEME_ICONS = {
  system: '<rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8M12 17v4"/>',
  dark: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  light: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
};
const THEME_TITLE = bilingual({ system: ['跟随系统', 'System'], dark: ['暗色', 'Dark'], light: ['亮色', 'Light'] });

function currentTheme() {
  try {
    const t = localStorage.getItem('mt-theme');
    return t === 'light' || t === 'dark' ? t : 'system';
  } catch {
    return 'system';
  }
}

function setTheme(t) {
  try {
    if (t === 'system') localStorage.removeItem('mt-theme');
    else localStorage.setItem('mt-theme', t);
  } catch {}
  if (t === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
}

const themeSvg = (t) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${THEME_ICONS[t]}</svg>`;

/** 顶栏的主题、语言菜单（ui/dropdown.js，页面要先加载它）。与官网同一种样式和交互。 */
export function mountPrefs(themeSlot, langSlot) {
  globalThis.mtMenu(themeSlot, {
    items: ['system', 'light', 'dark'].map((v) => ({ v, text: () => THEME_TITLE[v], icon: themeSvg(v) })),
    get: currentTheme,
    btn: themeSvg,
    title: (v) => `${L('主题', 'Theme')}: ${THEME_TITLE[v]}`,
    label: () => L('主题', 'Theme'),
    pick: setTheme,
  });
  const LANG = { auto: L('跟随系统', 'System'), zh: '中文', en: 'English' };
  globalThis.mtMenu(langSlot, {
    items: ['auto', 'zh', 'en'].map((v) => ({ v, text: () => LANG[v] })),
    get: currentLangPref,
    // 按钮显示正在用的语言；选的是“跟随系统”时也显示系统对应的那种
    btn: () => `<span class="glyph">${getLang() === 'en' ? 'EN' : '中'}</span>`,
    title: (v) => `${L('语言', 'Language')}: ${LANG[v]}`,
    label: () => L('语言', 'Language'),
    // 记下偏好，同步给后台（通知用），然后重新加载页面，静态和动态文字一起切换
    pick: async (v) => {
      try {
        if (v === 'auto') localStorage.removeItem('mt-lang');
        else localStorage.setItem('mt-lang', v);
      } catch {}
      await send('ui:saveSettings', { patch: { lang: v } }).catch(() => {});
      location.reload();
    },
  });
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
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove('show'), 1800);
}

/** 诊断信息：用于反馈问题。只含平台状态、设置和运行日志，不含账号、密码和稿件标题。 */
export async function diagnostics(state) {
  const { logs = [] } = await chrome.storage.local.get('logs');
  const items = Object.values(state.items);
  return JSON.stringify(
    {
      product: `${BRAND.name} ${BRAND.product}`,
      version: chrome.runtime.getManifest().version,
      userAgent: navigator.userAgent,
      at: new Date().toISOString(),
      settings: state.settings,
      accounts: Object.fromEntries(Object.entries(state.creds.creds).map(([k, v]) => [k, { source: v.source, savedAt: v.savedAt }])),
      elsevierLinks: state.creds.elsevierCount,
      trackedIds: state.creds.trackCounts || {},
      discovered: { scholaroneSites: state.discovered.scholaroneSites, tcctConfids: state.discovered.tcctConfids },
      platforms: state.platforms,
      items: Object.fromEntries(Object.keys(PLATFORM_LABEL).map((p) => [p, items.filter((i) => i.platform === p).length])),
      logs: logs.slice(-100).map((l) => `${new Date(l.at).toISOString()} ${l.level || 'info'} [${l.source}] ${l.msg}`),
    },
    null,
    2,
  );
}

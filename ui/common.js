// 弹窗、追踪面板和后台共用的工具。页面事件只在扩展页面注册。
import { isPaused } from '../lib/pause.js';
import { s1Server, s1Url } from '../lib/hosts.js';
import { withTimeout } from '../lib/timeout.js';
import { STAGES, stageOf, fmtDate, workId } from '../lib/normalize.js';
import { prepareItems, isActive, changedAt, PLATFORM_NAME } from '../lib/view.js';
import { L, loc, getLang, bilingual } from '../lib/i18n.js';

export { STAGES, stageOf, fmtDate, L, loc, workId };
export * from '../lib/view.js';

export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];

// 后台事件页也有 document，只在本扩展的界面里处理重载和页面异常。
const uiRoot = globalThis.document && globalThis.chrome?.runtime?.getURL?.('ui/');
const uiPage = uiRoot && globalThis.location?.href?.startsWith(uiRoot);
if (uiPage && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'data-cleared') location.reload();
  });
}

export async function send(type, data = {}) {
  // 保存、连接等操作可能长时间排队，界面停止等待并不能取消后台操作。
  if (type !== 'ui:state' && type !== 'ui:getIds') return chrome.runtime.sendMessage({ type, ...data });
  try {
    return await withTimeout(chrome.runtime.sendMessage({ type, ...data }), 10000);
  } catch {
    return { ok: false, error: L('后台未响应', 'Extension not responding') };
  }
}

export async function readLocal(key) {
  return withTimeout(chrome.storage.local.get(key), 5000);
}

export function showReadError(root) {
  setHtml(root, `<div class="banner" role="alert"><b class="grow">${L('读取不到扩展数据', 'Cannot read extension data')}</b>
    <button class="sm" type="button">${L('重新加载扩展', 'Reload extension')}</button></div>`);
  root.querySelector('button').onclick = () => chrome.runtime.reload();
}

// 同服各刊只提示一次。验证页也会挡住查询，先让用户完成验证。
export function deferredHtml(state, sites) {
  const p = state.platforms.scholarone;
  const verifying = p?.tabId && p.verification?.site && s1Server(p.verification.site);
  const servers = new Map();
  let rotation = false;
  for (const { site, scope } of p?.deferred || []) {
    if ((sites && !sites.includes(site)) || isPaused(state.settings, 'scholarone', site)) continue;
    if (scope === 'rotation') {
      rotation = true;
      continue;
    }
    const server = s1Server(site);
    if (server !== verifying && (!servers.has(server) || scope === 'check')) servers.set(server, scope);
  }
  const lines = [];
  for (const [server, scope] of servers) {
    lines.push(scope === 'reviews'
      ? L(`关闭 ${server} 上的 ScholarOne 页面后会自动重查审稿任务`, `Close the ScholarOne tabs on ${server} to resume review checks.`)
      : L(`关闭 ${server} 上的 ScholarOne 页面后会自动重试`, `Close the ScholarOne tabs on ${server} to resume checks.`));
  }
  const stop = state.s1RotationStop;
  if (stop && (!sites || !stop.site || sites.includes(stop.site))) {
    const name = stop.site || 'ScholarOne';
    lines.push(stop.interrupted
      ? L(`${name} 账号轮换已暂停。打开该刊作者中心，确认当前账号后自动恢复。`, `${name} account rotation paused. Open the journal’s Author Center to confirm your account and resume.`)
      : L(`${name} 账号轮换已暂停。未能恢复原登录，请重新登录或保存账号。`, `${name} account rotation paused. Could not restore your sign-in. Sign in again or save the account.`));
  }
  if (!stop && rotation && !verifying) lines.push(L('关闭所有 ScholarOne 页面后会自动轮换账号', 'Close all ScholarOne tabs to resume account rotation.'));
  return lines.map(line => `<div class="small muted">${esc(line)}</div>`).join('');
}

/** 弹窗和面板共用处理提示，账号页只取操作按钮。 */
export function problemHtml(p, adapters, target) {
  const url = p.openUrl || adapters.find((a) => a.id === p.id)?.openUrl;
  const inline = target === 'inline';
  const btn = p.tabId
    ? `<button class="sm" data-focus-tab="${Number(p.tabId)}">${L('打开标签页', 'Open tab')}</button>`
    : p.fix === 'open' && url
      ? `<a class="button sm" href="${esc(url)}" target="_blank">${L('去登录', 'Sign in')}</a>`
      : `<button class="sm" ${inline ? 'data-resolve' : `data-${target}="#accounts/${esc(p.family)}"`}>${inline ? L('修复', 'Fix') : p.fix === 'password' ? L('更新密码', 'Update password') : L('去处理', 'Fix')}</button>`;
  return inline ? btn : `<div class="banner"><span class="ico">!</span><div class="grow"><b>${esc(p.title)}</b>${p.detail ? `<div class="small">${esc(p.detail)}</div>` : ''}</div>${btn}</div>`;
}

// 弹窗和面板里没被接住的异常交给后台记进日志（各页面直接写日志会互相覆盖）
if (uiPage && chrome.runtime.sendMessage && globalThis.addEventListener) {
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

/** 投稿系统的名称：导出和暂停查询时标明来源。 */
export const PLATFORM_LABEL = {
  scholarone: 'ScholarOne',
  rex: 'IEEE Author Portal',
  paperplaza: 'PaperPlaza',
  css: 'IEEE CSS PaperPlaza',
  ras: 'IEEE RAS PaperCept',
  tcct: 'TCCT',
  elsevier: 'Elsevier',
  get emsubmit() { return PLATFORM_NAME.emsubmit; },
  iop: 'IOP Publishing',
  ieice: 'IEICE',
  cmsworkshops: 'cmsworkshops',
  aps: 'APS',
  ams: 'AMS',
  mdpi: 'MDPI',
  wiley: 'Wiley',
  tandf: 'Taylor & Francis',
  acs: 'ACS Publishing Center',
  openreview: 'OpenReview',
  oae: 'OAE Publishing',
  manuscriptmanager: 'ManuscriptManager',
  scholastica: 'Scholastica',
  imrpress: 'IMR Press',
  researchsquare: 'Research Square',
  spie: 'SPIE AuthorHub',
  nestor: 'A&A NESTOR',
  frontiers: 'Frontiers',
  ssph: 'SSPH+',
  easychair: 'EasyChair',
  edas: 'EDAS',
  insticc: 'INSTICC Primoris',
  eds: 'IEEE EDS',
  ies: 'IEEE IES',
  inderscience: 'Inderscience',
  editorialsystem: 'Editorial System',
  get yiigle() { return L('中华系列杂志', 'CMA journals'); },
  scicloud: 'SciCloud',
  peerj: 'PeerJ',
  dove: 'Dove Medical Press',
  optica: 'Optica Prism',
  jci: 'JCI / JCI Insight',
  ijs: 'Tech Science Press IJS',
  ame: 'AME',
  science: 'Science',
  aip: PLATFORM_NAME.aip,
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

const days = (ms) => (ms ? Math.max(0, Math.floor((Date.now() - ms) / 86400000)) : null);

const DAY = 86400000;

export function ieeeHintHtml(hint) {
  if (!hint) return '';
  const { site, submitted } = hint;
  const detail = L('当前显示 IEEE Author Portal 的状态。投稿邮箱可能与 ScholarOne 登录名不同。',
    'Showing IEEE Author Portal status. Your ScholarOne user ID may differ from the submission email.');
  return `<aside class="ieee-hint" title="${esc(detail)}">
    ${L(`投稿邮箱是 <bdi>${esc(submitted)}</bdi>。在 ScholarOne 里打开这个账号的作者中心，就能自动跟踪。`,
      `Submission email: <bdi>${esc(submitted)}</bdi>. Open this account’s ScholarOne Author Center to track the paper automatically.`)}
    <div><a href="${esc(s1Url(site))}" target="_blank" rel="noopener noreferrer">${L('打开该刊', 'Open journal')}</a></div>
  </aside>`;
}

/** 平台给的原始状态里常带上决定日期，例如 "Accept (18-Oct-2026)"，界面上单独显示日期，这里去掉。 */
export const cleanStatus = (s) => String(s || '').replace(/\s*\(\d{1,2}-[A-Za-z]{3}-\d{4}\)/g, '').trim();

/** 一篇稿件一行：阶段、标题、稿件号，下面一行是原始状态和时间。
 *  没有标题的（IOP、APS 只给稿件号）用稿件号当标题，右边不再重复。
 *  compact（弹窗）：下面一行只留原始状态和最近一次变化，窄，放不下更多。 */
export function msRow(it, { interactive = false, compact = false, expanded = false, hint } = {}) {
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
  if (hint) meta.unshift(esc(hint));
  if (it.accountLabel) meta.push(`<span class="account-label">${esc(it.accountLabel)}</span>`);
  const info = meta.join('&nbsp;· ');
  const idAsTitle = !it.title && !!it.manuscriptId;
  const title = it.title || it.manuscriptId || untitled();
  const tag = compact ? 'a' : 'div';
  const href = compact ? ` href="options.html#ms=${encodeURIComponent(it.key)}"` : '';
  const attrs = interactive ? ` tabindex="0" role="button" aria-expanded="${expanded}"` : '';
  return `<${tag}${href} class="ms${compact ? ' compact' : ''}${active ? '' : ' done'}${it.unseen ? ' unseen' : ''}" data-key="${esc(it.key)}"${attrs}>
    ${stageBadge(it.stage)}
    <div class="t${idAsTitle ? ' idt' : ''}" title="${esc(title)}">${it.unseen ? `<span class="new">${L('新', 'New')}</span>` : ''}${esc(title)}</div>
    ${compact || idAsTitle ? '' : `<span class="id">${esc(it.manuscriptId || '')}</span>`}
    <div class="meta">${info}</div>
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
function journalHead(g) {
  const n = g.items.length;
  const count = n > 1 ? `<span class="count">${L(`${n} 篇`, `${n} manuscripts`)}</span>` : '';
  return `<header><h3 title="${esc(g.name)}">${esc(g.name)}</h3>${g.abbr ? `<span class="abbr">${esc(g.abbr)}</span>` : ''}${count}</header>`;
}

export function journalList(groups, row) {
  return groups.map((g) => `<section class="journal">${journalHead(g)}${g.items.map(row).join('')}</section>`).join('');
}

/** 线条图标，来自 Lucide（ISC 许可）。 */
export const ICON = {
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>',
  panel: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18M9 21V9"/></svg>',
  external: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>',
  // 浏览器工具栏上的按钮：扩展（拼图，照 Edge / Chrome 的样子画）、在工具栏中显示（Edge 的眼睛）、固定（Chrome 的图钉）
  puzzle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 7h3V5.25a2.25 2.25 0 0 1 4.5 0V7h3a2 2 0 0 1 2 2v2.75h1.75a2.25 2.25 0 0 1 0 4.5H17.5V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z"/></svg>',
  eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>',
};

export const openIssue = () => chrome.tabs.create({ url: BRAND.github + '/issues/new/choose' });

// 连点同一入口时，第一次查询可能尚未返回。共用本次打开操作，结束后重新查找，允许关掉再开。
const openingPanels = new Map();

/** 打开追踪面板（已经开着就切过去），可以带上页签，例如 #accounts/ieee。 */
export function openPanel(hash = '') {
  if (!openingPanels.has(hash)) {
    openingPanels.set(hash, focusOrCreatePanel(hash).finally(() => openingPanels.delete(hash)));
  }
  return openingPanels.get(hash);
}

async function focusOrCreatePanel(hash) {
  const base = chrome.runtime.getURL('ui/options.html');
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['TAB'] });
  const ctx = contexts.find(c => c.documentUrl?.startsWith(base));
  if (ctx) {
    if (ctx.documentUrl === base + hash && hash) {
      await chrome.tabs.update(ctx.tabId, { active: true });
      chrome.runtime.sendMessage({ type: 'refocus', hash }).catch(() => {});
    } else await chrome.tabs.update(ctx.tabId, { active: true, url: base + hash });
    await chrome.windows.update(ctx.windowId, { focused: true });
  } else {
    const win = await chrome.windows.getLastFocused().catch(() => null);
    if (win && win.type === 'normal') await chrome.tabs.create({ url: base + hash, windowId: win.id });
    else await chrome.windows.create({ url: base + hash, focused: true }); // 关掉所有窗口后点通知
  }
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

/** 时间线和通知共用「邀请/接受/完成」的顺序。通知只列前后都有明确人数的变化。 */
export function reviewChange(from, to, { countsOnly = false } = {}) {
  if (to === 'site') return countsOnly ? '' : L('站点有更新', 'Site updated the submission');
  if (to && from === to) return countsOnly ? '' : L('站点更新了审稿进度', 'Site updated review progress');
  const a = String(from || '').split('/');
  const b = String(to || '').split('/');
  const names = [L('审稿邀请', 'invited'), L('接受', 'accepted'), L('完成', 'completed')];
  const diff = names.map((n, i) => {
    if (a[i] === b[i]) return;
    if (countsOnly && ![a[i], b[i]].every(x => /^\d+\+?$/.test(x))) return;
    return `${n} ${a[i] ?? '?'} → ${b[i] ?? '?'}`;
  }).filter(Boolean);
  if (countsOnly && !diff.length) return '';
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
      for (const h of it.history || []) out.push(`${fmtDate(h.siteAt ?? h.at)}: ${h.review && h.from === h.status ? reviewChange(h.reviewFrom, h.review) : h.status}${h.initial ? L('（首次记录）', ' (first recorded)') : ''}`);
      if (it.decidedAt && !(it.history || []).some((h) => fmtDate(h.siteAt ?? h.at) === fmtDate(it.decidedAt))) out.push(`${fmtDate(it.decidedAt)}: ${L('决定日期', 'Decision date')}`);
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
  homepage: 'https://tracker.eonmaze.com/', // 产品官网（顶部 logo 链接）
  author: 'https://mituan-ai.github.io/', // mituan 个人主页
  github: 'https://github.com/mituan-ai/manuscript-tracker',
};

/** 有账号、追踪链接、稿件号、平台会话、已添加的网站或成功查询记录，就不再显示首次引导。 */
const hasAutomaticSource = (s) =>
  !!(s.platforms?.scholarone?.deferred?.length || Object.entries(s.platforms || {}).some(([id, p]) => id !== 'elsevierCN' && p.lastOkAt) || Object.keys(s.creds.creds).length || s.creds.elsevierCount || Object.values(s.creds.trackCounts || {}).some(Boolean) || Object.values(s.sessions || {}).some(Boolean) || s.web.length);

// 浏览器可预先授予访问权限。实际读取过结果页后，才把手动来源列为已接入。
export const usedElsevierCN = s => !!(s.granted?.elsevierCN && s.platforms?.elsevierCN?.lastRunAt);
export const onlyElsevierCN = s => usedElsevierCN(s) && !hasAutomaticSource(s);
export const hasConnection = s => usedElsevierCN(s) || hasAutomaticSource(s);

const versionHtml = dev =>
  `<span class="ver" title="${dev ? L('从文件夹加载的开发版，不会自动更新', 'Developer copy loaded from a folder; it does not update automatically') : L('从扩展商店安装，会自动更新', 'Installed from the store; it updates automatically')}">v${chrome.runtime.getManifest().version}${dev ? L(' 开发版', ' dev') : ''}</span>`;

export const footerHtml = dev =>
  `<span>© <a href="${BRAND.author}" target="_blank"><b>mituan</b></a></span><a href="${BRAND.homepage}" target="_blank">${L('官网', 'Website')}</a><a href="${BRAND.github}" target="_blank">GitHub</a><a href="#feedback" data-panel="#feedback">${L('问题反馈', 'Feedback')}</a>${versionHtml(dev)}`;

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

export function toast(msg, ms = 1800) {
  let t = document.getElementById('toast');
  if (!t) {
    t = Object.assign(document.createElement('div'), { id: 'toast', className: 'toast' });
    t.setAttribute('role', 'status');
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove('show'), ms);
}

/** 悬浮滚动条：藏起原生滚动条，在右侧叠一条细滑块，不占内容宽度。滚动或指针移入时显示，停下约一秒淡出，可拖动。
 *  触屏设备的原生滚动条本来就悬浮，不接管。 */
export function overlayScrollbar(el) {
  if (matchMedia('(hover: none)').matches) return;
  el.classList.add('overlay-scroll');
  const thumb = document.createElement('div');
  thumb.className = 'scroll-thumb';
  thumb.setAttribute('aria-hidden', 'true');
  document.body.append(thumb);
  let timer, drag, frame;
  const place = () => {
    frame = 0;
    const { top, right, height } = el.getBoundingClientRect();
    const track = height - 4, max = el.scrollHeight - el.clientHeight;
    if (max < 1) return thumb.classList.remove('on');
    const size = Math.max(28, track * el.clientHeight / el.scrollHeight);
    thumb.style.height = size + 'px';
    thumb.style.top = top + 2 + (track - size) * el.scrollTop / max + 'px';
    thumb.style.right = innerWidth - right + 'px';
    thumb.classList.add('on');
    clearTimeout(timer);
    if (!drag && !thumb.matches(':hover')) timer = setTimeout(() => thumb.classList.remove('on'), 900);
  };
  const show = () => { frame ||= requestAnimationFrame(place); };
  el.addEventListener('scroll', show, { passive: true });
  el.addEventListener('pointerenter', show);
  thumb.addEventListener('pointerleave', show);
  thumb.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    e.preventDefault();
    thumb.setPointerCapture(e.pointerId);
    const ratio = (el.scrollHeight - el.clientHeight) / (el.clientHeight - 4 - thumb.offsetHeight);
    drag = { y: e.clientY, top: el.scrollTop, ratio };
    thumb.classList.add('drag');
  });
  thumb.addEventListener('pointermove', (e) => { if (drag) el.scrollTop = drag.top + (e.clientY - drag.y) * drag.ratio; });
  const end = () => { drag = null; thumb.classList.remove('drag'); show(); };
  thumb.addEventListener('pointerup', end);
  thumb.addEventListener('pointercancel', end);
}

import { openReport, showReceipts } from "./feedback.js";
// 追踪面板：稿件（按期刊）、账号（按期刊类型）、设置。
import {
  watchUnread, send, esc, ago, fmtDate, STAGES, stageOf, prepareItems, isActive, groupByJournal, FILTERS, ENDED_FILTERS, FAMILIES, problems, lastCheckedAt,
  msRow, canNotify, rateUrl, journalHead, cleanStatus, peopleText, reviewText, reviewChange, toMarkdown, ICON, BRAND, footerHtml, toast,
  L, loc, currentLangPref, setLangPref, currentTheme, setTheme, THEME_TITLE, localizeAttrs, setHtml, onlyLogs, hasConnection,
  workId, familyOfItem, familyOfPage, familyOfS1, familyById, s1Clues, FAMILY_CHOICES,
} from './common.js';
import { ejpHome, ejpFamily } from '../lib/ejp.js';
import { ejpSession } from '../lib/view.js';
import { INTERVALS } from '../lib/store.js';
import { MIN_PASSWORD } from '../lib/backup.js';
import { parseIds, trackingKeys } from '../lib/tracking.js';
import { originPattern } from '../lib/scan.js';
import { parseS1Site, s1NeedsGrant, s1Pattern, PERMISSION, SESSION_SITES, LOGIN_PERMISSION, platformOrigins, connectionOrigins, pxpNeedsGrant, pxpPattern, ORCID_PERMISSION } from '../lib/hosts.js';

// 界面文字用 L(中文, English)。切换语言会重新加载页面，所以模块顶层的 L() 也总是当前语言。
const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];

let state = null;
let filter = 'active';
let endedFilter = 'all';
const selectedFilter = () => filter === 'ended' ? ENDED_FILTERS[endedFilter] : FILTERS[filter];
const expanded = new Set();
const seenThisVisit = new Set(); // 打开面板时还没看过的稿件，这次浏览期间一直标"新"

// ───────── 页签与跳转：#accounts、#accounts/ieee、#settings、#all、#ms=<key> ─────────

let pendingFocus = null;

function route() {
  const h = decodeURIComponent(location.hash.slice(1));
  const tab = h.startsWith('accounts') ? 'accounts' : h === 'settings' || h === 'feedback' ? 'settings' : 'manuscripts';
  for (const t of ['manuscripts', 'accounts', 'settings']) $(`#view-${t}`).hidden = t !== tab;
  $$('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  if (h === 'all' || h.startsWith('ms=')) $('#search').value = '';
  if (h === 'all') filter = 'all';
  if (h.startsWith('ms=')) pendingFocus = { ms: h.slice(3) };
  if (h === 'feedback') pendingFocus = { feedback: true }; // 页脚的「问题反馈」：设置里的反馈一栏
  // 旧版本的卡片 id（通知、书签里的 #accounts/snapp 等）换成现在的卡片
  if (h.startsWith('accounts/')) pendingFocus = { family: familyById(h.slice(9))?.id || 'ieee' };
  if (!pendingFocus) scrollTo({ top: 0 });
  if (state) render(false);
}

function applyFocus() {
  if (!pendingFocus || !state) return;
  const f = pendingFocus;
  pendingFocus = null;
  if (f.ms) {
    const it = prepareItems(state.items).find((i) => i.key === f.ms);
    if (!it) return;
    if (!selectedFilter().test(it)) filter = isActive(it) ? 'active' : 'all';
    expanded.add(it.key);
    renderManuscripts();
    const row = $(`.ms[data-key="${CSS.escape(it.key)}"]`);
    row?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    row?.classList.add('flash');
  } else if (f.feedback) {
    const box = $('#feedback');
    box.scrollIntoView({ block: 'center', behavior: 'smooth' });
    box.classList.add('flash');
  } else if (f.family) {
    const card = $(`.fam[data-family="${CSS.escape(f.family)}"]`);
    if (!card) return;
    if (card.closest('#more')) expand(card, true);
    card.scrollIntoView({ block: 'start', behavior: 'smooth' });
    card.classList.add('focus');
    setTimeout(() => card.classList.remove('focus'), 2400);
    // 从别处跳到「我的平台」里的卡（弹窗的「去填写」、问题提示、旧链接）：要找的接入块可能收着，全部显示
    if (card.closest('#mine')) {
      card.classList.add('all');
      $('[data-more-ways]', card).hidden = true;
    }
    for (const slot of $$('.slot[data-rejected="1"]', card)) openForm(slot);
  }
}

// ───────── 顶栏 ─────────

function renderBar() {
  const running = state.running.length > 0;
  const checked = lastCheckedAt(state);
  $('#checked').textContent = running ? L('正在查询…', 'Checking…') : checked ? L(`${ago(checked)}查询过`, `Checked ${ago(checked)}`) : '';
  const btn = $('#refreshAll');
  btn.classList.toggle('spin', running);
  btn.disabled = running;
  $('#acctDot').hidden = !problems(state).some((p) => p.level === 'action');
}

// ───────── 稿件 ─────────

function alertHtml(p) {
  const btn = p.windowId
    ? `<button class="sm" data-window="${Number(p.windowId)}">${L('打开窗口', 'Open window')}</button>`
    : p.fix === 'open'
      ? `<a class="button sm" href="${esc(p.openUrl || adapterUrl(p.id))}" target="_blank">${L('去登录', 'Sign in')}</a>`
      : `<button class="sm" data-goto="#accounts/${esc(p.family)}">${p.fix === 'password' ? L('更新密码', 'Update password') : L('去处理', 'Fix')}</button>`;
  return `<div class="banner"><span class="ico">!</span><div class="grow"><b>${esc(p.title)}</b>${p.detail ? `<div class="small">${esc(p.detail)}</div>` : ''}</div>${btn}</div>`;
}

function renderAlerts() {
  const list = problems(state);
  const action = list.filter((p) => p.level === 'action');
  const warn = list.filter((p) => p.level === 'warn' && !p.own);
  let html = action.map(alertHtml).join('');
  // 其他投稿网站、AIP 期刊的登录过期：不会自己恢复，单独说明怎么办
  html += list
    .filter((p) => p.own && p.level === 'warn')
    .map((p) => `<div class="banner warn"><span class="ico">i</span><div class="grow"><b>${esc(p.title)}</b><div class="small">${esc(p.detail)}</div></div><button class="sm ghost" data-goto="#accounts/${esc(p.family)}">${L('查看', 'View')}</button></div>`)
    .join('');
  // 被拦截、读不出列表的：写出怎么办；其余（网络、服务器出错）会自己恢复
  const told = warn.find((w) => (w.status === 'blocked' || w.status === 'parse-error') && w.detail);
  if (warn.length)
    html += `<div class="banner warn"><span class="ico">i</span><div class="grow"><b>${esc(warn.map((w) => w.title).join(L('；', '; ')))}</b><div class="small">${told ? esc(told.detail) : L('稍后将自动重试，通常无需处理。', 'It will be retried automatically; usually no action is needed.')}</div></div><button class="sm ghost" data-goto="#accounts/${esc(warn[0].family)}">${L('查看', 'View')}</button></div>`;
  if (state.vaultError) html += `<div class="banner"><div class="grow">${L('账号库暂时无法读取。请重试，或在设置中恢复备份。', 'Cannot read saved accounts. Retry or restore a backup in Settings.')}</div><button data-goto="#settings">${L('设置', 'Settings')}</button></div>`;
  setHtml($('#alerts'), html);
}

/** 稿件少时用不着搜索；有这么多篇以上才显示搜索框。 */
const SEARCH_FROM = 8;

function renderFilters(items) {
  const searching = !!$('#search').value.trim();
  setHtml($('#filterBtns'), Object.entries(FILTERS)
    .map(([k, f]) => {
      const n = items.filter(f.test).length;
      const on = k === filter && !searching;
      return `<button type="button" class="${on ? 'on' : ''}${n ? ' has' : ''}" data-filter="${k}" aria-pressed="${on}">${f.label}<b>${n}</b></button>`;
    })
    .join(''));
  $('#searchBox').hidden = items.length < SEARCH_FROM && !searching;
  $('#endedFilters').hidden = filter !== 'ended' || searching;
  for (const b of $$('#endedFilters button')) b.setAttribute('aria-pressed', b.dataset.ended === endedFilter);
}

function timelineHtml(it) {
  const ev = [];
  if (it.submittedAt) ev.push({ at: it.submittedAt, text: esc(L('投稿', 'Submitted')), stage: 'submitted' });
  for (const h of it.history || []) {
    // 第一次看到时还是「已投稿」：和上面的「投稿」是一回事，不重复；第一次看到时已经在审稿等阶段，标明从这里开始记录
    const stage = stageOf(h.status, undefined, it.platform);
    if (h.initial && it.submittedAt && stage === 'submitted') continue;
    // 状态没变的记录是审稿进度变了（Elsevier）
    const reviewOnly = !h.initial && h.from === h.status && !!h.review;
    const text = h.initial
      ? `${esc(cleanStatus(h.status))}<span class="from">${L('（开始追踪）', ' (tracking started)')}</span>`
      : reviewOnly ? esc(reviewChange(h.reviewFrom, h.review))
      : h.from ? `${esc(cleanStatus(h.from))} → ${esc(cleanStatus(h.status))}` : esc(cleanStatus(h.status));
    ev.push({ at: h.at, text, stage });
  }
  if (it.decidedAt && !ev.some((e) => fmtDate(e.at) === fmtDate(it.decidedAt))) ev.push({ at: it.decidedAt, text: esc(L(`作出决定：${cleanStatus(it.status)}`, `Decision: ${cleanStatus(it.status)}`)), stage: it.stage });
  if (it.publishedAt) ev.push({ at: it.publishedAt, text: esc(L('出版', 'Published')), stage: 'accepted' });
  ev.sort((a, b) => b.at - a.at);
  return `<ol class="timeline">${ev
    .map((e) => `<li style="--c:${STAGES[e.stage]?.color || 'var(--line-strong)'}"><time>${fmtDate(e.at)}</time>${e.text}</li>`)
    .join('')}</ol>`;
}

/** 展开的详情：行里没有的信息（编辑、审稿进度）和状态时间线。稿件号、状态、投稿日期行里已经有了。 */
function detailHtml(it) {
  const facts = [
    [L('编辑', 'Editors'), peopleText(it)],
    [L('审稿进度', 'Reviews'), reviewText(it)],
  ].filter(([, v]) => v);
  return `<div class="detail">
    ${facts.length ? `<div class="facts">${facts.map(([k, v]) => `<div><span>${k}</span>${esc(v)}</div>`).join('')}</div>` : ''}
    ${it.lastSeenAt ? `<div class="small muted">${L('上次确认', 'Last seen')} ${fmtDate(it.lastSeenAt)}</div>` : ''}
    ${timelineHtml(it)}
    <div class="row">${['elsevier', 'aps', 'ams'].includes(it.platform) ? `<button class="sm" data-tracked="${esc(it.key)}">${ICON.external}${L('去投稿网站查看', 'View on website')}</button>` : it.url ? `<a class="button sm" href="${esc(it.url)}" target="_blank">${ICON.external}${L('去投稿网站查看', 'View on website')}</a>` : ''}${it.manuscriptId ? `<button class="sm ghost" data-copy="${esc(it.manuscriptId)}">${L('复制稿件号', 'Copy ID')}</button>` : ''}${it.relation === 'resubmission' ? unlinkButton(it) : ''}${endActions(it)}
      <button class="sm ghost" data-report-item="${esc(it.key)}">${L('反馈这篇', 'Report this manuscript')}</button>
    </div>
  </div>`;
}

/** 只有手动结束的稿件可以撤销。 */
function endActions(it) {
  const attrs = `data-end-key="${esc(it.key)}" data-status="${esc(it.status)}"`;
  if (it.manualEnd) return `<span ${attrs} data-at="${esc(it.manualEnd.at)}"><button class="sm ghost" data-end="undo">${L('撤销', 'Undo')}</button></span>`;
  if (!isActive(it)) return '';
  return `<span class="row" ${attrs}>
    <button class="sm ghost" data-end="show" aria-expanded="false">${L('已结束', 'Mark as ended')}</button>
    <span class="row" hidden>
      <button class="sm ghost" data-end="transferred">${L('已转投', 'Transferred')}</button>
      <button class="sm ghost" data-end="resubmitted">${STAGES.resubmitted.label}</button>
      <button class="sm ghost" data-end="expired">${L('不再修改', 'No further revisions')}</button>
    </span>
  </span>`;
}

function bindEndActions(root, render) {
  root.addEventListener('click', async (e) => {
    const button = e.target.closest('[data-end]');
    if (!button) return;
    const choice = button.dataset.end;
    if (choice === 'show') {
      const options = button.nextElementSibling;
      options.hidden = !options.hidden;
      button.setAttribute('aria-expanded', String(!options.hidden));
      return;
    }
    const group = button.closest('[data-end-key]');
    const { endKey: key, status, at } = group.dataset;
    const controls = group.querySelectorAll('button');
    for (const b of controls) b.disabled = true;
    try {
      await send('ui:manualEnd', { key, status, stage: choice === 'undo' ? null : choice, at: at && Number(at) });
      await render();
    } finally {
      for (const b of controls) b.disabled = false;
    }
  });
}

// 自动认成「已重投」的旧稿件：认错了点它，这篇按自己的状态显示，不再和那篇关联
function unlinkButton(it) {
  const next = state.items[it.supersededBy];
  if (!next) return '';
  return `<button class="sm ghost" data-unlink="${esc(it.key)}" data-other="${esc(workId({ ...next, key: it.supersededBy }))}" title="${esc(L(`和 ${it.resubmittedAs || next.title || ''} 不是同一篇`, `Not the same paper as ${it.resubmittedAs || next.title || ''}`))}">${L('不是同一篇', 'Not the same paper')}</button>`;
}

const observeList = watchUnread($('#journals'));

function renderManuscripts() {
  for (const i of Object.values(state.items)) if (i.unseen) seenThisVisit.add(i.key);
  const all = prepareItems(state.items).map((it) => ({ ...it, unseen: canNotify(it) && (it.unseen || seenThisVisit.has(it.key)) }));
  const fresh = !state.vaultError && !all.length && !hasConnection(state) && !state.running.length;
  $('#onboard').hidden = !fresh;
  $('#installed').hidden = location.hash !== '#welcome';
  $('#dash').hidden = fresh;
  renderAlerts();
  renderRate();
  if (fresh) {
    setHtml($('#journals'), '');
    return;
  }
  renderFilters(all);

  const q = $('#search').value.trim().toLowerCase();
  const items = q
    ? all.filter((i) => [i.venue, i.manuscriptId, i.title, i.status].some((x) => String(x || '').toLowerCase().includes(q)))
    : all.filter(selectedFilter().test);

  if (!items.length) {
    const why = q || (filter === 'ended' && endedFilter !== 'all')
      ? L('没有匹配的稿件', 'No matching manuscripts')
      : !all.length
        ? state.running.length ? L('正在查询稿件，首次查询通常需要几十秒…', 'Checking manuscripts. The first check can take up to a minute…') : L('尚未查到稿件，可点击右上角「立即查询」', 'No manuscripts found yet. Click Check now at the top right.')
        : { active: L('没有进行中的稿件', 'No manuscripts in progress'), revision: L('没有需要修改的稿件', 'No manuscripts awaiting revision'), ended: L('还没有结束的稿件', 'No ended manuscripts yet'), all: '' }[filter];
    setHtml($('#journals'), `<div class="card empty">${esc(why)}</div>`);
    return;
  }
  setHtml($('#journals'), groupByJournal(items)
    .map(
      (g) =>
        `<section class="journal">${journalHead(g)}${g.items
          .map((it) => {
            const open = expanded.has(it.key);
            return msRow(it, { interactive: true }).replace('aria-expanded="false"', `aria-expanded="${open}"`) + (open ? detailHtml(it) : '');
          })
          .join('')}</section>`,
    )
    .join(''));
  observeList(state.items);
}

// 评分提示：见 rateUrl
function renderRate() {
  const url = rateUrl(state.items, chrome.runtime.getManifest().update_url, state.settings.ratePrompted);
  const box = $('#rate');
  box.hidden = !url;
  if (url) setHtml(box, `${L('好用的话，欢迎', 'Find it useful? ')}<a href="${esc(url)}" target="_blank" rel="noopener" data-rate>${L('评分', 'Rate it')}</a><button type="button" class="link" data-rate>${L('不再显示', "Don't show again")}</button>`);
}
$('#rate').addEventListener('click', async (e) => {
  if (!e.target.closest('[data-rate]')) return;
  $('#rate').hidden = true;
  const r = await send('ui:saveSettings', { patch: { ratePrompted: true } });
  if (r?.ok) state.settings = r.settings;
});

function toggleRow(row) {
  const key = row.dataset.key;
  if (expanded.has(key)) expanded.delete(key);
  else expanded.add(key);
  renderManuscripts();
}

// ───────── 账号 ─────────
// 连上的平台（有账号、链接、稿件号或稿件）放在「我的平台」，是卡片；其余在「添加平台」目录里，点「连接」就地展开。

const SLOTS = {
  ieee: [
    {
      cred: 'scholarone', adapter: 'scholarone', label: L('ScholarOne 账号', 'ScholarOne account'), user: L('User ID（通常是邮箱）', 'User ID (usually your email)'),
      hint: L('用于 mc.manuscriptcentral.com 上的 IEEE 期刊。其他站点可单独填写。', 'For IEEE journals on mc.manuscriptcentral.com. Other sites can use separate accounts.'),
    },
    {
      cred: 'ieee', adapter: 'rex', label: L('IEEE 账号', 'IEEE account'), optional: true, user: L('IEEE 账号邮箱', 'IEEE account email'),
      hint: L('ieee.org 账号，用来找到你投稿的期刊。', 'Your ieee.org account, used to find the journals you submitted to.'),
    },
  ],
  papercept: [
    {
      cred: 'css', adapter: 'css', perm: PERMISSION.css, optional: true, label: L('IEEE CSS（TAC、CDC、ACC）', 'IEEE CSS (TAC, CDC, ACC)'), user: L('PIN / 邮箱', 'PIN / email'),
      hint: L('css.paperplaza.net 的 PIN 和密码。', 'PIN and password for css.paperplaza.net.'),
    },
    {
      cred: 'ras', adapter: 'ras', perm: PERMISSION.ras, optional: true, label: L('IEEE RAS（RA-L、ICRA、IROS）', 'IEEE RAS (RA-L, ICRA, IROS)'), user: L('PIN / 邮箱', 'PIN / email'),
      hint: L('ras.papercept.net 的 PIN 和密码，和上面的不通用。', 'PIN and password for ras.papercept.net; not the same as above.'),
    },
  ],
  ifac: [{ cred: 'paperplaza', adapter: 'paperplaza', label: L('PaperPlaza 账号', 'PaperPlaza account'), user: L('PIN / 邮箱 / ORCID', 'PIN / email / ORCID'), hint: L('PIN、邮箱或 ORCID 都可以。', 'PIN, email or ORCID all work.') }],
  tcct: [{ cred: 'tcct', adapter: 'tcct', label: L('TCCT 账号', 'TCCT account'), user: 'PIN', hint: L('TCCT 投稿系统的 PIN 和密码。', 'PIN and password for the TCCT submission system.') }],
};

/** 按账号 id 找账号格（卡片里按接入块排，不再按卡片分组）。 */
const SLOT = Object.fromEntries(Object.values(SLOTS).flat().map((x) => [x.cred, x]));

/** 凭编号查询、不用登录的平台：Elsevier 追踪链接、IOP 稿件号、APS 稿件号加作者姓。「添加」追加；「管理」把已保存的放进文本框，改完整体保存。 */
const ID_SLOTS = {
  elsevier: {
    label: L('投稿追踪链接', 'Tracking links'),
    add: L('粘贴确认邮件里「Track your submission」的链接，可以多条。', 'Paste the "Track your submission" links from your confirmation emails.'),
    none: L('没认出链接。链接以 https://track.authorhub.elsevier.com 开头', 'No links recognised. They start with https://track.authorhub.elsevier.com'),
    placeholder: 'https://track.authorhub.elsevier.com/?uuid=…',
    count: (n) => L(`已添加 <b>${n}</b> 条链接`, `<b>${n}</b> link${n === 1 ? '' : 's'} added`),
    unit: (n) => L(`${n} 条链接`, `${n} link${n === 1 ? '' : 's'}`),
  },
  iop: {
    perm: PERMISSION.iop,
    label: L('稿件号', 'Manuscript IDs'),
    add: L('填确认邮件里的稿件号，如 JPCM-123456，可以多个。', 'Enter the manuscript IDs from your confirmation emails, e.g. JPCM-123456.'),
    none: L('没认出稿件号。格式如 JPCM-123456', 'No manuscript IDs recognised. The format is like JPCM-123456'),
    placeholder: 'JPCM-123456',
    count: (n) => L(`已添加 <b>${n}</b> 篇稿件`, `<b>${n}</b> manuscript${n === 1 ? '' : 's'} added`),
    unit: (n) => L(`${n} 篇稿件`, `${n} manuscript${n === 1 ? '' : 's'}`),
  },
  ams: {
    label: L('AMS 期刊', 'AMS journals'),
    add: L('每行一条邮件链接，或 AMS ID 和 Article ID。', 'One email link or AMS ID and Article ID per line.'),
    none: L('请核对 AMS 链接或编号', 'Check the AMS link or IDs'),
    placeholder: 'https://ams.msp.org/…',
    count: (n) => L(`已添加 <b>${n}</b> 篇稿件`, `<b>${n}</b> manuscript${n === 1 ? '' : 's'} added`),
    unit: (n) => L(`${n} 篇稿件`, `${n} manuscript${n === 1 ? '' : 's'}`),
  },
  aps: {
    perm: PERMISSION.aps,
    label: L('稿件号和作者姓', 'Codes and surnames'),
    add: L('每行一篇：稿件号加前三位作者之一的姓，如 LL12345 Smith。', 'One per line: the code and a surname of one of the first three authors, e.g. LL12345 Smith.'),
    none: L('没认出来。每行写稿件号和作者姓，如 LL12345 Smith', 'Nothing recognised. Write the code and a surname on each line, e.g. LL12345 Smith'),
    placeholder: 'LL12345 Smith',
    count: (n) => L(`已添加 <b>${n}</b> 篇稿件`, `<b>${n}</b> manuscript${n === 1 ? '' : 's'} added`),
    unit: (n) => L(`${n} 篇稿件`, `${n} manuscript${n === 1 ? '' : 's'}`),
  },
};
const EDIT_HINT = () => L('每行一条。删掉一行，就不再追踪那篇稿件。', 'One per line. Remove a line to stop tracking that manuscript.');
const idCount = (fam) => (fam === 'elsevier' ? state.creds.elsevierCount : state.creds.trackCounts?.[fam]) || 0;

function idSlotHtml(fam) {
  return `<div class="slot" data-ids-slot>
    <div class="slot-head"><span class="label">${esc(ID_SLOTS[fam].label)}</span><span class="grow"></span><span class="row" data-acts></span></div>
    <div class="who" data-who></div>
    <form data-ids="${fam}">
      <div class="hint" data-hint></div>
      <textarea name="links" aria-label="${esc(ID_SLOTS[fam].label)}" rows="2" spellcheck="false"></textarea>
      <div class="row"><button class="primary sm" type="submit" data-submit></button><button class="sm ghost" type="button" data-cancel-ids>${L('取消', 'Cancel')}</button></div>
    </form>
  </div>`;
}

/** 编号表单的两种用法：add 追加，edit 改整张列表。cancellable：已经有内容时才能取消（没有内容时表单就是连接的入口）。 */
function idMode(form, mode, cancellable) {
  const c = ID_SLOTS[form.dataset.ids];
  form.dataset.mode = mode;
  $('[data-hint]', form).textContent = mode === 'edit' ? EDIT_HINT() : c.add;
  form.elements.links.placeholder = mode === 'edit' ? '' : c.placeholder;
  $('[data-submit]', form).textContent = mode === 'edit' ? L('保存', 'Save') : L('添加', 'Add');
  $('[data-cancel-ids]', form).hidden = !cancellable;
}

function closeIds(form) {
  form.reset();
  form.dataset.open = '';
  delete form.dataset.before;
  form.elements.links.rows = 2;
}

const adapterUrl = (id) => state?.adapters.find((a) => a.id === id)?.openUrl || '#';

function credFormHtml(id, hint, user, submit = L('保存并验证', 'Save and verify')) {
  return `<form data-id="${id}" autocomplete="off" hidden>
      ${hint ? `<div class="hint">${esc(hint)}</div>` : ''}
      ${id === 'aip' ? `<select name="site" aria-label="${L('期刊', 'Journal')}"></select>` : ''}
      <div class="two"><input name="username" aria-label="${esc(user)}" placeholder="${esc(user)}" autocomplete="off" required><input name="password" aria-label="${L('密码', 'Password')}" type="password" placeholder="${L('密码', 'Password')}" autocomplete="new-password" required></div>
      <div class="row"><button class="primary sm" type="submit">${submit}</button><button class="sm ghost" type="button" data-cancel>${L('取消', 'Cancel')}</button></div>
    </form>`;
}

function slotHtml(s) {
  return `<div class="slot" data-cred="${s.cred}" data-adapter="${s.adapter}"${s.optional ? ' data-optional="1"' : ''}>
    <div class="slot-head"><span class="label">${esc(s.label)}</span>${s.optional ? `<span class="opt">${L('可选', 'Optional')}</span>` : ''}<span class="grow"></span><span class="row" data-acts></span></div>
    <div class="who" data-who></div>
    ${credFormHtml(s.cred, s.hint, s.user)}
  </div>`;
}

/**
 * 登录时自动记下的账号，这里是手动填写的备用入口。
 * Accounts are saved at sign-in. Manual entry is a fallback.
 */
const SESSION_CRED = {
  emsubmit: { user: L('邮箱', 'Email'), hint: L('填写 Elsevier 账号。', 'Use your Elsevier account.') },
  acs: { user: 'ACS ID', hint: '' },
  inderscience: { user: L('用户名', 'Username'), hint: '' },
  science: { user: L('邮箱', 'Email'), hint: '' },
  frontiers: { user: L('邮箱', 'Email'), hint: '' },
  easychair: { user: L('邮箱或用户名', 'Email or username'), hint: '' },
  openreview: { user: L('邮箱', 'Email'), hint: '' },
  nestor: { user: L('邮箱', 'Email'), hint: L('用 ORCID 登录的不用填。', 'Not needed if you sign in with ORCID.') },
  tandf: { user: L('邮箱', 'Email'), hint: L('用 ORCID 登录的不用填。', 'Not needed if you sign in with ORCID.') },
  wiley: { user: L('邮箱', 'Email'), hint: L('用 Google、ORCID 登录的不用填。', 'Not needed if you sign in with Google or ORCID.') },
  mdpi: { user: L('邮箱', 'Email'), hint: '' },
  aip: { user: 'Login Name', hint: '' },
  snapp: { user: L('邮箱', 'Email'), hint: L('用 Google 登录的不用填。', 'Not needed if you sign in with Google.') },
};

function sessionName(id, family) {
  if (id !== 'aip') return SESSION_SITES[id].name;
  if (family === 'springer-nature') return 'Nature MTS';
  return family === 'other-publishers' ? 'eJournalPress' : familyById(family).name;
}

function sessionHtml(id, family) {
  const c = SESSION_CRED[id];
  const name = sessionName(id, family);
  return `<div class="slot" data-session="${id}">
    <div class="slot-head"><span class="label">${L(`${name} 账号`, `${name} account`)}</span><span class="grow"></span><span class="row" data-acts></span></div>
    <div class="who" data-who></div>
    ${c ? credFormHtml(id, c.hint, c.user, L('保存', 'Save')) : ''}
  </div>`;
}

function ieeeAdvanced() {
  return `<details class="adv"><summary>${L('高级：手动添加期刊站点、为单个期刊使用不同账号', 'Advanced: add journal sites manually or use a different account for one journal')}</summary><div>
    <div class="small muted">${L('正在查询的期刊站点：', 'Journal sites being checked:')}</div>
    <div class="sites" data-sites></div>
    <label class="small muted">${L('另外要查的期刊：填投稿网址，逗号分隔，如 <code>mc.manuscriptcentral.com/tii</code>', 'Other journals to check: their submission URLs, separated by commas, e.g. <code>mc.manuscriptcentral.com/tii</code>')}
      <div class="row" style="margin-top:6px;flex-wrap:nowrap"><input data-manual-sites><button class="sm" type="button" data-save-sites>${L('保存', 'Save')}</button></div></label>
    <div class="small muted" data-overrides></div>
    <form data-site-form autocomplete="off" class="slot">
      <div class="hint">${L('某本期刊的账号不一样时，单独填：', 'A journal with a different account:')}</div>
      <input name="site" placeholder="${L('投稿网址，如 mc.manuscriptcentral.com/tmm-ieee', 'Submission URL, e.g. mc.manuscriptcentral.com/tmm-ieee')}" required>
      <div class="two"><input name="username" aria-label="User ID" placeholder="User ID" required><input name="password" aria-label="${L('密码', 'Password')}" type="password" placeholder="${L('密码', 'Password')}" autocomplete="new-password" required></div>
      <div class="row"><button class="sm" type="submit">${L('保存该期刊的账号', 'Save account for this journal')}</button></div>
    </form>
  </div></details>`;
}

const askLine = () => `<a href="#" data-support>${L('申请支持新网站', 'Request a site')}</a>`;
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-support]')) {
    e.preventDefault();
    openReport({ state, category: 'support', context: { from: 'dashboard' } });
  }
});

/** 你在稿件列表页添加的网站：Editorial Manager 和其他网站各一份添加方法。还没有网站时展开，有了以后收起。 */
const HOWTO = {
  em: () => L(
    `<details class="howto"><summary>添加方法</summary><ol>
    <li>在 Editorial Manager 登录你投稿的期刊，打开作者主菜单（Author Main Menu）；</li>
    <li>点浏览器工具栏上的 mituan 图标，选「追踪这些稿件」。</li></ol>
    <div class="small">每本期刊添加一次。不用填密码，借用你在那个网站的登录。</div></details>`,
    `<details class="howto"><summary>How to add</summary><ol>
    <li>Sign in to the journal on Editorial Manager and open the Author Main Menu.</li>
    <li>Click the mituan icon in the browser toolbar and choose Track these manuscripts.</li></ol>
    <div class="small">Add each journal once. No password needed; it uses your sign-in on that site.</div></details>`,
  ),
  other: () => L(
    `<details class="howto"><summary>添加方法</summary><ol>
    <li>登录投稿网站，打开列出你稿件的页面；</li>
    <li>点浏览器工具栏上的 mituan 图标，选「追踪这些稿件」。</li></ol>
    <div class="small">不用填密码，借用你在那个网站的登录。状态以投稿网站为准。</div></details>`,
    `<details class="howto"><summary>How to add</summary><ol>
    <li>Sign in to the submission website and open the page that lists your manuscripts.</li>
    <li>Click the mituan icon in the browser toolbar and choose Track these manuscripts.</li></ol>
    <div class="small">No password needed; it uses your sign-in on that site. The submission website is authoritative.</div></details>`,
  ),
};

/** 出版社的 Logo（和官网同一套，暗色主题下接近黑色的部分换成文字色）；文字留给读屏和页面查找。 */
const LOGO_VIEWBOX = { ieee: '-0.3 -0.3 61.91 17', elsevier: '0 0 600 91.37', 'springer-nature': '0 0 175 17', wiley: '0 0 680 144', mdpi: '0 0 598.7 394.9' };
const logoHtml = (f) => `<svg class="pub-logo pub-logo--${f.logo}" viewBox="${LOGO_VIEWBOX[f.logo]}" aria-hidden="true"><use href="publishers/${f.logo}.svg#logo"/></svg><span class="vh">${esc(f.name)}</span>`;

// 卡片标题：主要出版社用 Logo，其余用文字
const famTitle = (f) => (f.logo ? `<h3 class="has-logo">${logoHtml(f)}</h3>` : `<h3>${esc(f.name)}</h3>`);

/** 接入块的小标题：一张卡里有几种接入方式时，说清楚这一块是什么。 */
const BLOCK_TITLE = {
  papercept: () => L('PaperCept 账号（TAC、TCST、L-CSS、RA-L 等期刊）', 'PaperCept accounts (TAC, TCST, L-CSS, RA-L and more)'),
  s1: () => L('ScholarOne 上的期刊', 'Journals on ScholarOne'),
  web: (f) => (f.id === 'other-sites' ? '' : L('Editorial Manager 上的期刊', 'Journals on Editorial Manager')),
};

function blockHtml(b, f) {
  const [kind, key] = b.split(':');
  const title = BLOCK_TITLE[kind]?.(f);
  const head = title ? `<div class="blk-title">${esc(title)}</div>` : '';
  const body =
    kind === 'cred' ? slotHtml(SLOT[key])
    : kind === 'papercept' ? slotHtml(SLOT.css) + slotHtml(SLOT.ras)
    : kind === 'ids' ? idSlotHtml(key)
    : kind === 'session' ? sessionHtml(key, f.id)
    : kind === 's1' ? (f.id === 'ieee' ? ieeeAdvanced() : `<div class="webs" data-s1></div><div class="small muted">${L('打开一次该期刊的作者中心（Author Center）即可加入。', 'Open the journal\'s Author Center once to add it.')}</div>`)
    : kind === 'web' ? `<div class="webs" data-webs></div>${HOWTO[f.id === 'other-sites' ? 'other' : 'em']()}`
    : kind === 'note' ? `<p class="small muted">${L('IEEE 会议（CDC、ICRA 等）用 IEEE 卡里的 PaperCept 账号。', 'IEEE conferences (CDC, ICRA and more) use the PaperCept accounts on the IEEE card.')} <button class="link" type="button" data-goto="#accounts/ieee">${L('去填写', 'Go there')}</button></p>`
    : '';
  // s1 在 IEEE 卡里就是「高级」，自带标题
  return `<div class="blk" data-blk="${b}">${kind === 's1' && f.id === 'ieee' ? '' : head}${body}</div>`;
}

function buildFamilies() {
  $('#more').innerHTML = FAMILIES.map((f) => {
    const tips = f.tips.length ? `<details class="tips"><summary>${L('没看到你的稿件？', 'Manuscripts missing?')}</summary><ul>${f.tips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></details>` : '';
    return `<div class="fam" data-family="${f.id}">
      <header><div class="grow">${famTitle(f)}<div class="cov">${esc(f.covers)}</div></div><span class="pill idle" data-pill>…</span><button class="sm" type="button" data-expand>${L('连接', 'Connect')}</button></header>
      <div class="body">
        <div class="found"><span data-found></span><span class="acts"><button class="link" type="button" data-run>${L('立即查询', 'Check now')}</button>${f.open ? `<a data-open target="_blank">${L('打开投稿网站', 'Open website')}${ICON.external}</a>` : ''}</span></div>
        <div class="msg" data-msg></div>
        ${f.blocks.map((b) => blockHtml(b, f)).join('')}
        <button class="link more-ways" type="button" data-more-ways hidden>${L('添加其他接入方式', 'Add another way to connect')}</button>
        ${tips}
      </div>
    </div>`;
  }).join('');
  $('#nosup').innerHTML = `<p><b>${L('暂不支持', 'Not yet supported')}</b>${L(
    '知网、玛格泰克等中文期刊系统。',
    'Chinese systems such as CNKI and Magtech.',
  )}</p><p>${askLine()}</p>`;
  const root = $('#view-accounts');
  root.addEventListener('submit', onSubmit);
  root.addEventListener('click', onAccountClick);
  $('#orcidBox').addEventListener('click', onOrcidClick);
  root.addEventListener('change', onFamilyChange);
}

/** 目录里的一项：展开或收起。展开时只有一个必填账号的，直接打开它的表单。 */
function expand(card, open) {
  card.classList.toggle('open', open);
  $('[data-expand]', card).textContent = open ? L('收起', 'Close') : L('连接', 'Connect');
  if (!open) return;
  const required = $$('.slot[data-cred]:not([data-optional])', card);
  if (required.length === 1 && !required[0].dataset.saved) openForm(required[0]);
}

function openForm(slot) {
  const f = $('form[data-id]', slot);
  if (!f) return;
  f.hidden = false;
  f.dataset.open = '1';
  $('input', f).focus({ preventScroll: true });
}

function closeForm(form) {
  form.reset();
  form.dataset.open = '';
  form.hidden = true;
}

function famStatus(fam, hasCred, adapters, problemsForAll) {
  // 网站是几张卡共用的平台：看这张卡自己的网站，不看整体状态（别的卡的网站出错不影响这张）
  if (adapters.some((id) => id === 'aip' ? state.ejpRunning.includes(fam.id) : state.running.includes(id))) return ['run', L('查询中', 'Checking')];
  const probs = problemsForAll.filter((p) => p.family === fam.id);
  if (probs.some((p) => p.level === 'action')) return ['bad', L('需要处理', 'Needs attention')];
  if (probs.some((p) => p.own)) return ['warn', L('登录过期', 'Sign-in expired')];
  const quiet = probs.find((p) => p.level === 'quiet');
  if (quiet) return ['warn', quiet.fix === 'account' ? L('需要设置', 'Setup needed') : L('需要登录', 'Sign in needed')];
  if (probs.length) return ['warn', L('部分没查到', 'Partly checked')];
  const st = adapters.filter((id) => id !== 'web' && id !== 'aip').map((id) => state.platforms[id]?.status);
  if (adapters.includes('aip')) st.push(...ejpSession(state, fam.id).checks.map((c) => c.status));
  if (adapters.includes('web')) st.push(...pagesOf(fam).map((w) => w.status));
  // 部分没查到（partial）而这张卡没有问题：是别的卡的期刊出了问题（ScholarOne 几张卡共用），这张照样算已连接
  if (st.some((s) => s === 'ok' || s === 'skipped' || s === 'partial')) return ['ok', L('已连接', 'Connected')];
  return hasCred ? ['idle', L('等待查询', 'Waiting')] : ['idle', L('未连接', 'Not connected')];
}

/** 把卡片按顺序放进容器；已经在对的位置上的不动（移动会打断正在填的表单）。 */
function place(box, cards) {
  cards.forEach((c, i) => {
    if (box.children[i] !== c) box.insertBefore(c, box.children[i] || null);
  });
}

const TONE_ORDER = { bad: 0, warn: 1 };

/** 归这张卡的 ScholarOne 期刊和网站。 */
function s1SitesOf(f) {
  const clues = s1Clues(state);
  return [...new Set([...state.discovered.scholaroneSites, ...state.settings.scholaroneSites])].filter((x) => familyOfS1(x, clues) === f);
}
const pagesOf = (f) => state.web.filter((w) => familyOfPage(w) === f);

/** 接入块有没有在用：已连接的卡只显示在用的块，其余收在「添加其他接入方式」后面。 */
function blockActive(b, f) {
  const { creds } = state.creds;
  const [kind, key] = b.split(':');
  // IEEE 卡里有 ScholarOne 期刊时，ScholarOne 账号一直显示：那些期刊要用它
  if (kind === 'cred') return !!creds[key] || ((key === 'ieee' || key === 'tcct') && state.platforms[SLOT[key].adapter]?.status === 'ok') || (key === 'scholarone' && s1SitesOf(f).length > 0);
  if (kind === 'papercept') return !!(creds.css || creds.ras);
  if (kind === 'ids') return idCount(key) > 0;
  if (b === 'session:aip') return ejpSession(state, f.id).connected;
  if (kind === 'session') return !!state.sessions?.[key] || !!creds[key];
  if (kind === 's1') return s1SitesOf(f).length > 0;
  if (kind === 'web') return pagesOf(f).length > 0;
  return false;
}

function renderAccounts() {
  const items = prepareItems(state.items);
  const probs = problems(state);
  const mine = [];
  const more = [];
  for (const card of $$('#view-accounts .fam')) {
    const fam = FAMILIES.find((f) => f.id === card.dataset.family);
    const famItems = items.filter((i) => familyOfItem(i, state) === fam);
    const active = Object.fromEntries(fam.blocks.map((b) => [b, blockActive(b, fam)]));
    const hasCred = Object.values(active).some(Boolean);
    // 这张卡在用的平台：自己的，加上归这张卡的 ScholarOne 期刊、网站
    const adapters = [...fam.adapters.filter((id) => id !== 'aip'), ...(active['session:aip'] ? ['aip'] : []), ...(active.s1 && !fam.adapters.includes('scholarone') ? ['scholarone'] : []), ...(active.web && !fam.adapters.includes('web') ? ['web'] : [])];
    card.dataset.adapters = adapters.join(' ');
    const [tone, text] = famStatus(fam, hasCred, adapters, probs);
    const pill = $('[data-pill]', card);
    pill.className = `pill ${tone}`;
    pill.textContent = text;
    const last = Math.max(0, ...adapters.flatMap((id) => id === 'aip' ? ejpSession(state, fam.id).checks.map((c) => c.lastRunAt || 0) : state.platforms[id]?.lastRunAt || 0));
    const checked = last ? L(` · ${ago(last)}查询过`, ` · checked ${ago(last)}`) : '';
    const nj = groupByJournal(famItems).length;
    $('[data-found]', card).textContent = famItems.length
      ? L(`已找到 ${nj} 本期刊、${famItems.length} 篇稿件`, `${famItems.length} manuscript${famItems.length === 1 ? '' : 's'} in ${nj} journal${nj === 1 ? '' : 's'}`) + checked
      : last && hasCred ? L('还没有找到稿件', 'No manuscripts found yet') + checked : '';
    // 卡片里写明为什么「需要处理」或「部分没查到」；密码被拒的在账号那一格里已经标红，这里不重复
    const famProbs = probs.filter((p) => p.family === fam.id && p.fix !== 'password');
    const msg = $('[data-msg]', card);
    // 按网站各自登录的（你添加的网站、AIP）：标题里写着是哪个网站过期了
    msg.textContent = famProbs.map((p) => (p.own || p.named ? `${p.title}${p.detail ? L('：', ': ') + p.detail : ''}` : p.detail || (p.level === 'action' ? p.title : ''))).filter(Boolean).join(' ');
    msg.classList.toggle('bad', famProbs.some((p) => p.level === 'action'));
    const open = $('[data-open]', card);
    if (open) open.href = adapterUrl(fam.open);
    const connected = hasCred || famItems.length > 0 || probs.some((p) => p.family === fam.id && p.level === 'action');
    (connected ? mine : more).push({ card, tone });
    // 已连接的卡：没用到的接入块收起来（「添加其他接入方式」展开）；目录里的卡全部显示
    // 一个都没在用（例如只是有稿件、浏览器登录失效了）时全部显示，免得卡里空着
    for (const blk of $$('.blk', card)) blk.classList.toggle('unused', connected && hasCred && !active[blk.dataset.blk] && !blk.dataset.blk.startsWith('note'));
    $('[data-more-ways]', card).hidden = !connected || !$$('.blk.unused', card).length || card.classList.contains('all');
    // 「没看到你的稿件？」：已经查过、却一篇都没有时自动展开一次（之后你自己展开、收起，不再改它）
    const tips = $('.tips', card);
    const empty = connected && hasCred && last > 0 && !famItems.length && !adapters.some((id) => id === 'aip' ? state.ejpRunning.includes(fam.id) : state.running.includes(id)) ? '1' : '';
    if (tips && tips.dataset.empty !== empty) {
      tips.open = !!empty;
      tips.dataset.empty = empty;
    }

    for (const blk of $$('.blk', card)) {
      const [kind, key] = blk.dataset.blk.split(':');
      if (kind === 'ids') renderIdSlot(blk, key);
      else if (kind === 'session') renderSession(blk, key, fam.id);
      else if (kind === 's1' && fam.id !== 'ieee') setHtml($('[data-s1]', blk), s1SitesOf(fam).map(s1Html).join(''));
      else if (kind === 'web') {
        const pages = pagesOf(fam);
        setHtml($('[data-webs]', blk), pages.map(webHtml).join(''));
        // 还没有网站时展开添加方法；有了以后收起（之后你自己展开、收起，不再改它）
        const how = $('.howto', blk);
        if (how.dataset.n !== String(pages.length)) {
          how.open = !pages.length;
          how.dataset.n = pages.length;
        }
      }
    }
    renderCredSlots(card, fam);
  }
  // 我的平台：要你处理的在前，其余按默认顺序
  mine.sort((a, b) => (TONE_ORDER[a.tone] ?? 2) - (TONE_ORDER[b.tone] ?? 2));
  for (const { card } of mine) {
    card.classList.add('card');
    if (card.classList.contains('open')) expand(card, false);
  }
  for (const { card } of more) card.classList.remove('card', 'all');
  place($('#mine'), mine.map((x) => x.card));
  place($('#more'), more.map((x) => x.card));
  $('#mineBox').hidden = !mine.length;
  $('#moreBox').hidden = !more.length;
  renderOrcid();
  $('#moreTitle').textContent = mine.length ? L('添加平台', 'Add a platform') : L('选择你投稿的出版社', 'Choose your publisher');
}

/** ORCID 账号：你用 ORCID 登录过投稿网站、或保存了 ORCID 账号时显示（SIAM、MDPI、Springer Nature、Wiley 共用）。 */
function renderOrcid() {
  const box = $('#orcidBox');
  const o = state.orcid || { used: [] };
  const c = state.creds.creds.orcid;
  box.hidden = !c && !o.used.length;
  if (box.hidden) return;
  if (!box.firstChild) box.innerHTML = `<div class="slot" data-orcid>
    <div class="slot-head"><span class="label">${L('ORCID 账号', 'ORCID account')}</span><span class="grow"></span><span class="row" data-acts></span></div>
    <div class="who" data-who></div>
    ${credFormHtml('orcid', '', L('邮箱或 ORCID iD', 'Email or ORCID iD'), L('保存', 'Save'))}
  </div>`;
  const bad = [
    o.rejected && L('密码被拒绝，请更新', 'Password rejected; please update it'),
    o.twoFactor && L('需要验证码，无法自动登录', 'Needs a verification code; automatic sign-in is not possible'),
    !o.granted && L('允许访问 orcid.org，才能自动登录', 'Allow access to orcid.org for automatic sign-in'),
  ].filter(Boolean);
  const who = c ? `<b>${esc(c.username)}</b> · ${c.source === 'captured' ? L('来自你的登录', 'from your sign-in') : c.source === 'backup' ? L('来自备份', 'from a backup') : L('手动填写', 'entered manually')}` : '';
  $('[data-who]', box).innerHTML = [who, ...bad.map(badText)].filter(Boolean).join(' · ');
  setHtml($('[data-acts]', box), [
    !o.granted && `<button class="sm primary" type="button" data-orcid-grant>${L('允许', 'Allow')}</button>`,
    c ? `<button class="sm ghost" type="button" data-edit>${L('更换', 'Change')}</button><button class="sm ghost danger" type="button" data-delete="orcid">${L('删除', 'Delete')}</button>`
      : `<button class="sm ghost" type="button" data-edit>${L('填写', 'Add')}</button>`,
  ].filter(Boolean).join(''));
  const form = $('form', box);
  if (!form.dataset.open && !form.matches(':focus-within')) form.hidden = !o.rejected;
}

async function onOrcidClick(e) {
  const t = e.target.closest('button');
  if (!t) return;
  if (t.matches('[data-orcid-grant]')) {
    if (await askAccess([ORCID_PERMISSION])) toast(L('已允许', 'Allowed'));
    return render();
  }
  if (t.matches('[data-edit]')) openForm(t.closest('.slot'));
  else if (t.matches('[data-cancel]')) closeForm(t.closest('form'));
  else if (t.matches('[data-delete]') && confirm(L('删除此账号？之后将不再使用它自动查询。', 'Delete this account? It will no longer be used for automatic checks.'))) await send('ui:deleteCred', { id: 'orcid' });
}

function renderIdSlot(blk, kind) {
  const c = ID_SLOTS[kind];
  const n = idCount(kind);
  const form = $('form[data-ids]', blk);
  $('[data-who]', blk).innerHTML = n ? c.count(n) : '';
  setHtml($('[data-acts]', blk), n ? `<button class="sm ghost" type="button" data-ids-add>${L('添加', 'Add')}</button><button class="sm ghost" type="button" data-ids-edit>${L('管理', 'Manage')}</button>` : '');
  if (form.dataset.open) return;
  // 还没有内容：表单就是连接的入口，一直显示；有了以后收起，点「添加」「管理」再打开
  form.hidden = n > 0;
  if (!n) idMode(form, 'add', false);
}

const badText = (t) => `<span class="bad">${esc(t)}</span>`;

function renderSession(blk, id, family) {
  const { connectHint } = SESSION_SITES[id];
  const name = sessionName(id, family);
  const ejp = id === 'aip' && ejpSession(state, family);
  const session = ejp || state.sessions?.[id];
  const sessionOn = ejp ? ejp.connected : !!session;
  const missing = ejp && ejp.checks.find((c) => c.status === 'need-credential')?.site;
  const site = missing || L(...SESSION_SITES[id].site);
  const journals = ejp && sessionOn ? ejp.journals : null;
  const granted = ejp && family !== 'aip' ? !missing : !!state.granted?.[id];
  const canSave = !!SESSION_CRED[id] && (!ejp || family === 'aip' || ejp.sites.length);
  const c = canSave && (!ejp || family === 'aip') && state.creds.creds[id];
  const own = Object.entries(state.creds.creds).filter(([k]) => k.startsWith(`${id}:`) && (!ejp || ejp.accounts.includes(k)));
  const p = state.platforms[id] || {};
  // AIP 各期刊分开记被拒：通用账号只看用它的期刊
  const rejectedSites = session?.rejected || [];
  const rejected = !!c && !state.running.includes(id) && (id === 'aip' ? rejectedSites.some((x) => !state.creds.creds[`aip:${x}`]) : p.status === 'auth-rejected');
  // 没允许访问登录页（MDPI 的 auth.mdpi.com，0.8.1 及以前连接时没申请）：没法自动填表，也记不下你的手动登录
  const loginPermission = session?.loginPermission || LOGIN_PERMISSION[id];
  const loginBlocked = (sessionOn || !!c) && loginPermission && !state.loginGranted?.[id];
  // 一行说清现状；有问题时说怎么办（红字）。不讲原理
  const conn = !sessionOn
    ? (ejp ? state.ejpOff.includes(family) : state.sessionOff?.includes(id)) ? L('已断开', 'Disconnected')
      : connectHint ? L(...connectHint)
      : L(`登录 ${site} 后自动连接`, `Connects automatically once you sign in at ${site}`)
    : !granted ? L(`浏览器收回了访问 ${site} 的权限`, `The browser has withdrawn access to ${site}`)
    : journals?.length ? L(`期刊：${journals.join('、')}`, `Journals: ${journals.join(', ')}`)
    : journals ? L('登录你投稿的期刊网站后点扩展图标即可加入', 'Sign in to your journal site, then click the extension icon')
    : ''; // 已连接：卡片右上角已经写着，这里不重复
  const account = c
    ? `${id === 'aip' ? L('AIP 通用账号：', 'AIP shared account: ') : ''}<b>${esc(c.username)}</b>${rejected ? ` · ${badText(L('密码被拒绝，请更新', 'Password rejected; please update it'))}` : ''}`
    : '';
  const ownLine = own.length
    ? `${L('各期刊的账号：', 'Per-journal accounts: ')}${own.map(([k, x]) => `<code>${esc(k.slice(id.length + 1))}</code> ${esc(x.username)}${rejectedSites.includes(k.slice(id.length + 1)) ? ` ${badText(L('密码被拒绝，在该期刊网站登录一次即可更新', 'Password rejected; sign in on the journal site once to update it'))}` : ''} <button class="link danger" type="button" data-delete="${esc(k)}">${L('删除', 'Delete')}</button>`).join('；')}`
    : '';
  const loginHost = loginBlocked && id !== 'aip' && new URL(loginPermission).host;
  const blockedLine = loginBlocked ? badText(id === 'aip'
    ? L('允许访问 CONNECT，才能自动登录', 'Allow access to CONNECT for automatic sign-in')
    : L(`允许访问 ${loginHost}，才能自动登录 ${name}`, `Allow access to ${loginHost} for automatic ${name} sign-in`)) : '';
  $('[data-who]', blk).innerHTML = [sessionOn && !granted ? badText(conn) : esc(conn), account, ownLine, blockedLine].filter(Boolean).join('<br>');
  const acts = [];
  if (loginBlocked && granted) acts.push(`<button class="sm primary" type="button" data-login-grant="${id}">${L('允许', 'Allow')}</button>`);
  const target = missing || (family === 'pnas' ? 'www.pnascentral.org' : '');
  if (sessionOn && !granted) acts.push(`<button class="sm primary" type="button" data-session-on="${id}" data-site="${esc(target)}">${L('允许', 'Allow')}</button>`);
  if (canSave && sessionOn) acts.push(c && id !== 'aip' ? `<button class="sm ghost" type="button" data-edit>${L('更换账号', 'Change account')}</button><button class="sm ghost danger" type="button" data-delete="${id}">${L('删除账号', 'Delete account')}</button>` : `<button class="sm ghost" type="button" data-edit>${L('填写账号', 'Add account')}</button>${c ? `<button class="sm ghost danger" type="button" data-delete="${id}">${L('删除通用账号', 'Delete shared account')}</button>` : ''}`);
  if (sessionOn || !ejp || family === 'aip' || target) acts.push(sessionOn ? `<button class="sm ghost danger" type="button" data-session-off="${id}">${L('断开', 'Disconnect')}</button>` : `<button class="sm primary" type="button" data-session-on="${id}" data-site="${esc(target)}">${L('连接', 'Connect')}</button>`);
  setHtml($('[data-acts]', blk), acts.join(''));
  const form = $('form', blk);
  const pick = form && $('select[name=site]', form);
  // eJournalPress：AIP 以外的站点只能用各期刊自己的账号，默认选还没有账号的那本
  if (pick && !form.dataset.open) {
    const sites = ejp.sites;
    const first = sites.find(([x]) => pxpNeedsGrant(x) && !state.creds.creds[`aip:${x}`])?.[0] || '';
    const shared = family === 'aip' ? [['', L('AIP 通用账号', 'AIP shared account')]] : [];
    pick.innerHTML = [...shared, ...sites.map(([x, j]) => [x, `${j}（${x}）`])]
      .map(([v, t]) => `<option value="${esc(v)}" ${v === first ? 'selected' : ''}>${esc(t)}</option>`).join('');
  }
  if (form && !form.dataset.open && !form.matches(':focus-within')) form.hidden = !rejected;
}

function renderCredSlots(card, fam) {
  const { creds } = state.creds;
  for (const slot of $$('.slot[data-cred]', card)) {
    const s = SLOT[slot.dataset.cred];
    const c = creds[s.cred];
    const p = state.platforms[s.adapter] || {};
    // ScholarOne 默认账号：只看用它、归在这张卡的期刊有没有被拒（各期刊分开记）
    const rejected = !state.running.includes(s.adapter) && (s.cred === 'scholarone'
      ? !!state.s1Rejected?.some((x) => !state.creds.creds[`scholarone:${x}`] && familyOfS1(x, s1Clues(state)) === fam)
      : p.status === 'auth-rejected');
    slot.dataset.saved = c ? '1' : '';
    slot.dataset.rejected = rejected ? '1' : '';
    const usesSession = !c && (s.adapter === 'rex' || s.adapter === 'tcct') && p.status === 'ok';
    $('[data-who]', slot).innerHTML = c
      ? `<b>${esc(c.username)}</b> · ${c.source === 'captured' ? L('来自你的登录', 'from your sign-in') : c.source === 'backup' ? L('来自备份', 'from a backup') : L('手动填写', 'entered manually')}${rejected ? ` · <span class="bad">${L('密码被拒绝，请更新', 'Password rejected; please update it')}</span>` : ''}`
      : usesSession ? L('已连接', 'Connected')
      : !state.settings.captureLogins ? L('手动填写，已关闭自动保存', 'Add manually. Auto-save is off.')
      : s.cred === 'ieee' ? L('可不填：在 IEEE 网站登录一次会自动记下', 'Optional: signing in on the IEEE site once saves it')
      : s.optional ? L('用到时再填', 'Add it if you use it')
      : L('未填写：在投稿网站登录一次会自动记下', 'Not added: sign in on the submission site once and it is saved');
    setHtml($('[data-acts]', slot), c
      ? `<button class="sm ghost" type="button" data-edit>${L('更换', 'Change')}</button><button class="sm ghost danger" type="button" data-delete="${s.cred}">${L('删除', 'Delete')}</button>`
      : `<button class="sm${s.optional ? ' ghost' : ''}" type="button" data-edit>${L('填写', 'Add')}</button>`);
    // 密码被拒时直接展开表单，其余情况等你点「填写」「更换」
    const form = $('form', slot);
    if (!form.dataset.open && !form.matches(':focus-within')) form.hidden = !rejected;
  }
  if (fam.id !== 'ieee') return;
  // 「高级」里只列 IEEE 的 ScholarOne 期刊；其他出版社的在各自的卡里
  const names = state.discovered.siteNames || {};
  const manual = state.settings.scholaroneSites;
  const all = s1SitesOf(fam);
  const ungranted = new Set(state.discovered.s1Ungranted || []);
  setHtml($('[data-sites]', card), all.length
    ? all.map((x) => `<span>${names[x] ? `${esc(names[x])} ` : ''}<code>${esc(x)}</code>${ungranted.has(x) ? ` <button class="sm" type="button" data-grant-s1="${esc(x)}">${L('允许', 'Allow')}</button>` : ''} ${familySelect('s1', x, fam)}</span>`).join('')
    : `<span class="muted">${L('暂无：打开一次期刊的作者中心即可加入', "None yet: open a journal's Author Center once")}</span>`);
  const overrides = Object.keys(creds).filter((k) => k.startsWith('scholarone:') && familyOfS1(k.slice(11), s1Clues(state)) === fam);
  setHtml($('[data-overrides]', card), overrides.length
    ? `${L('单独账号：', 'Separate accounts: ')}${overrides.map((k) => `<code>${esc(k.slice(11))}</code>${state.s1Rejected?.includes(k.slice(11)) ? ` <span class="bad">${L('密码被拒绝，在该期刊网站登录一次即可更新', 'Password rejected; sign in on the journal site once to update it')}</span>` : ''} <button class="sm ghost danger" type="button" data-delete="${esc(k)}">${L('删除', 'Delete')}</button>`).join(' ')}`
    : '');
  // 单独账号被拒：展开「高级」，免得你找不到
  if (overrides.some((k) => state.s1Rejected?.includes(k.slice(11)))) $('details.adv', card).open = true;
  const input = $('[data-manual-sites]', card);
  if (document.activeElement !== input) input.value = manual.join(', ');
}

/** 出版社下拉框：网站、ScholarOne 期刊可以改到别的卡（你选的为准，之后查询不再自动改）。 */
const familySelect = (kind, site, current) =>
  `<select class="famsel" data-set-family="${kind}" data-site="${esc(site)}" aria-label="${L('出版社', 'Publisher')}" title="${L('出版社', 'Publisher')}">${FAMILY_CHOICES[kind].map((id) => `<option value="${id}"${id === current.id ? ' selected' : ''}>${esc(familyById(id).name)}</option>`).join('')}</select>`;

/** 其他出版社的 ScholarOne 期刊：一行一本，可以允许访问、改出版社；这本期刊单独记下的账号也列在这里，可以删除。 */
function s1Html(site) {
  const clues = s1Clues(state);
  const name = clues.venues[site] || state.discovered.siteNames?.[site] || site;
  const ungranted = (state.discovered.s1Ungranted || []).includes(site);
  const own = state.creds.creds[`scholarone:${site}`];
  const rejected = state.s1Rejected?.includes(site);
  const fix = state.settings.captureLogins
    ? L('密码被拒绝，在该期刊网站登录一次即可记下新的账号', 'Password rejected. Sign in on the journal site to save the new account.')
    : L('密码被拒绝，请在 IEEE 卡片的高级设置中更新该期刊账号', 'Password rejected. Update this journal account under IEEE → Advanced.');
  const acct = (own ? ` · ${L('账号', 'account')} <b>${esc(own.username)}</b>` : '') + (rejected ? ` · <span class="bad">${fix}</span>` : '');
  return `<div class="web" data-s1site="${esc(site)}">
    <div class="grow"><b>${esc(name)}</b><div class="small muted">ScholarOne · <code>${esc(site)}</code>${acct}</div></div>
    ${ungranted ? `<button class="sm" type="button" data-grant-s1="${esc(site)}">${L('允许', 'Allow')}</button>` : ''}
    ${familySelect('s1', site, familyOfS1(site, clues))}
    ${own ? `<button class="sm ghost danger" type="button" data-delete="${esc(`scholarone:${site}`)}">${L('删除账号', 'Delete account')}</button>` : ''}
  </div>`;
}

function webHtml(w) {
  const when =
    !w.granted ? L('只在你打开此页、点扩展图标时更新', 'Updates only when you open this page and click the extension icon')
    : w.status === 'expired' ? `<span class="bad">${L('登录已过期，打开一次该页面即可恢复', 'Sign-in expired; open the page once to resume')}</span>`
    : w.status === 'error' ? `<span class="bad">${esc(loc(w.message) || L('查询失败', 'Check failed'))}</span>`
    : w.lastOkAt ? L(`${ago(w.lastOkAt)}更新`, `updated ${ago(w.lastOkAt)}`) : '';
  const n = w.count ?? 0;
  return `<div class="web" data-site="${esc(w.site)}" data-pattern="${esc(originPattern(w.url))}">
    <div class="grow"><b>${esc(w.journal)}</b><div class="small muted">${esc(w.host)} · ${L(`${n} 篇`, `${n} manuscript${n === 1 ? '' : 's'}`)}${when ? ` · ${when}` : ''}</div></div>
    ${w.granted ? '' : `<button class="sm" type="button" data-grant>${L('允许后台更新', 'Allow background updates')}</button>`}
    ${familySelect('web', w.site, familyOfPage(w))}
    <a class="button sm ghost" href="${esc(w.url)}" target="_blank" rel="noopener">${L('打开', 'Open')}</a>
    <button class="sm ghost danger" type="button" data-remove-web>${L('移除', 'Remove')}</button>
  </div>`;
}

/** 申请访问权限：必须在点击或提交的同一时刻发起（之前不能有 await）。已允许时浏览器不会再问。 */
// 清单里的网站安装时已经允许；只有你在浏览器里限制了网站访问时才需要再申请。先查一下，避免确认框停留太久后申请失败（申请必须紧跟点击）
const askAccess = async (origins) => !origins.length || (await chrome.permissions.contains({ origins })) || chrome.permissions.request({ origins }).catch(() => false);

/** 网站、ScholarOne 期刊改出版社：这一行会移到那张卡里。 */
async function onFamilyChange(e) {
  const sel = e.target.closest('select[data-set-family]');
  if (!sel) return;
  const res = await send('ui:setFamily', { kind: sel.dataset.setFamily, site: sel.dataset.site, family: sel.value }).catch(() => null);
  if (res?.ok) toast(L(`已移到「${familyById(sel.value).name}」`, `Moved to ${familyById(sel.value).name}`));
  else {
    sel.value = [...sel.options].find((o) => o.defaultSelected)?.value ?? sel.value; // 没改成：回到原来的选项
    toast(L('没能修改', 'Could not change it'));
  }
  await render();
}

async function onSubmit(e) {
  e.preventDefault();
  const form = e.target;
  if (form.matches('[data-ids]')) return saveIds(form);
  const fd = new FormData(form);
  let id = form.dataset.id;
  let origins = [];
  if (form.matches('[data-site-form]')) {
    const site = parseS1Site(fd.get('site'));
    if (!site) return toast(L('没认出投稿网址', 'Submission URL not recognised'));
    id = `scholarone:${site}`;
    if (s1NeedsGrant(site)) origins = [s1Pattern(site)];
  } else if (SESSION_CRED[id]) {
    const site = id === 'aip' && String(fd.get('site') || '');
    if (id === 'aip' && (site ? ejpFamily(site) : 'aip') !== form.closest('.fam').dataset.family) return;
    if (site) id = `aip:${site}`;
    origins = site && pxpNeedsGrant(site) ? [pxpPattern(site)] : platformOrigins(site ? 'aip' : id);
    const connect = site && state.sessions.aip?.connect?.[site];
    if (connect) origins.push(connect);
  } else if (id === 'orcid') {
    origins = [ORCID_PERMISSION];
  } else {
    if (SLOT[id]?.perm) origins = [SLOT[id].perm];
  }
  if (!(await askAccess(origins))) return toast(L('没有允许访问，没有保存', 'Access not allowed; nothing was saved'));
  const res = await send('ui:saveCred', { id, username: String(fd.get('username')), password: String(fd.get('password')) });
  if (!res?.ok) return toast(res?.error || L('保存失败', 'Save failed'));
  if (form.matches('[data-site-form]')) form.reset();
  else closeForm(form);
  // Wiley、MDPI、AIP、Springer Nature、ORCID 的密码要到登录过期时才用得上，现在验证不了
  toast(SESSION_CRED[id] || id === 'orcid' ? L('已保存', 'Saved') : L('已保存，正在验证…', 'Saved. Verifying…'));
  if (id === 'orcid') return render();
  pillRunning(form.closest('.fam'));
}

async function saveIds(form) {
  const fam = form.dataset.ids;
  const cfg = ID_SLOTS[fam];
  const append = form.dataset.mode !== 'edit';
  const text = String(form.elements.links.value || '');
  const before = append ? undefined : JSON.parse(form.dataset.before || '[]');
  let adding = append;
  if (!append) {
    // 改列表：删掉了几行，先问一句（删掉的稿件记录也会删除）
    const now = trackingKeys(fam, parseIds(fam, text));
    const old = trackingKeys(fam, parseIds(fam, before.join('\n')));
    adding = [...now].some((id) => !old.has(id));
    const gone = [...old].filter((id) => !now.has(id)).length;
    if (text.trim() && !now.size) return toast(cfg.none);
    if (gone && !confirm(now.size
      ? L(`有 ${gone} 条删掉了：这些稿件不再追踪，记录也会删除。继续？`, `${gone} removed: those manuscripts will no longer be tracked and their records will be deleted. Continue?`)
      : L('清空后，这里的稿件都不再追踪，记录也会删除。继续？', 'Clearing stops tracking all of these manuscripts and deletes their records. Continue?'))) return;
  }
  // 单纯删除时即使撤销了网站权限，也能清掉本机的链接。
  const allowed = await askAccess(fam === 'ams' && adding ? platformOrigins(fam) : cfg.perm ? [cfg.perm] : []);
  if (!allowed) return toast(L('没有允许访问，没有保存', 'Access not allowed; nothing was saved'));
  const res = await send(fam === 'elsevier' ? 'ui:setElsevier' : 'ui:setIds', { kind: fam, text, append, before });
  if (res?.code === 'stale') return toast(L('列表已有更新，请重新打开管理后再修改。', 'List changed. Reopen Manage to edit it.'));
  if (res?.error) return toast(L('保存失败，请查看设置', 'Save failed. Check Settings.'));
  // 有认不出的行、或一条都没认出来时什么都不改
  if (!res?.ok)
    return toast(fam !== 'ams' && res?.bad?.length
      ? L(`这几行没有认出来，什么都没改：${res.bad.slice(0, 3).join('、')}`, `These lines weren't recognised, so nothing was changed: ${res.bad.slice(0, 3).join(', ')}`)
      : cfg.none);
  closeIds(form);
  const n = res.count;
  if (append && !n) return toast(L('已在追踪', 'Already tracked'));
  toast(append ? L(`已添加 ${cfg.unit(n)}，正在查询…`, `Added ${cfg.unit(n)}. Checking…`) : n ? L('已保存，正在查询…', 'Saved. Checking…') : L('已清空，不再追踪', 'Cleared; nothing is tracked here now'));
  if (n) pillRunning(form.closest('.fam'));
  render();
}

function pillRunning(card) {
  const pill = $('[data-pill]', card);
  pill.className = 'pill run';
  pill.textContent = L('查询中', 'Checking');
}

async function onAccountClick(e) {
  if (e.target.closest('summary')) return;
  const t = e.target.closest('button');
  const card = e.target.closest('.fam');
  if (!t || !card) return;
  if (t.matches('[data-expand]')) return expand(card, !card.classList.contains('open'));
  if (t.matches('[data-grant]')) {
    // 必须在点击的同一时刻请求权限；授权后后台会自动注册页面脚本并查询一次
    const granted = await chrome.permissions.request({ origins: [t.closest('.web').dataset.pattern] }).catch(() => false);
    toast(granted ? L('已允许，之后会在后台自动更新', 'Allowed. It will be updated in the background.') : L('没有允许访问：只在你打开此页、点扩展图标时更新', 'Access not allowed: updates only when you open this page and click the extension icon'));
    return render();
  }
  if (t.matches('[data-remove-web]')) {
    const w = t.closest('.web');
    const name = $('b', w).textContent;
    if (confirm(L(`停止追踪「${name}」？该网站的稿件记录将一并删除。`, `Stop tracking "${name}"? Its manuscript records will also be deleted.`))) await send('ui:webRemove', { site: w.dataset.site });
    return;
  }
  if (t.matches('[data-more-ways]')) {
    card.classList.add('all');
    t.hidden = true;
    return;
  }
  if (t.matches('[data-run]')) {
    for (const id of (card.dataset.adapters || '').split(' ').filter(Boolean)) await send('ui:refresh', { id, family: card.dataset.family });
    pillRunning(card);
    toast(L('已开始查询', 'Check started'));
  } else if (t.matches('[data-edit]')) openForm(t.closest('.slot'));
  else if (t.matches('[data-cancel]')) closeForm(t.closest('form'));
  else if (t.matches('[data-delete]')) {
    if (confirm(L('删除此账号？之后将不再使用它自动查询。', 'Delete this account? It will no longer be used for automatic checks.'))) await send('ui:deleteCred', { id: t.dataset.delete });
  } else if (t.matches('[data-ids-add], [data-ids-edit]')) {
    const form = $('form[data-ids]', t.closest('.blk'));
    const edit = t.matches('[data-ids-edit]');
    closeIds(form);
    if (edit) {
      const res = await send('ui:getIds', { kind: form.dataset.ids });
      if (!res?.ok) return toast(L('无法读取列表', 'Cannot read list'));
      const lines = res.lines;
      form.elements.links.value = lines.join('\n');
      form.elements.links.rows = Math.min(10, Math.max(3, lines.length + 1));
      form.dataset.before = JSON.stringify(lines);
    }
    idMode(form, edit ? 'edit' : 'add', true);
    form.dataset.open = '1';
    form.hidden = false;
    form.elements.links.focus({ preventScroll: true });
  } else if (t.matches('[data-cancel-ids]')) {
    closeIds(t.closest('form'));
    render(false);
  } else if (t.matches('[data-session-on]')) {
    const id = t.dataset.sessionOn;
    // 登录页（auth.mdpi.com）不允许也照样连接，只是记不下账号
    const host = t.dataset.site;
    const origins = host ? [pxpPattern(host)] : platformOrigins(id);
    if (!(await askAccess(origins)) && !(await chrome.permissions.contains({ origins: connectionOrigins(id, host ? origins[0] : undefined) })))
      return toast(L(`没有允许访问 ${L(...SESSION_SITES[id].site)}，连接不上`, `Access to ${L(...SESSION_SITES[id].site)} was not allowed`));
    const r = await send('ui:session', { id, connect: true, url: host ? ejpHome(host) : undefined });
    if (!r?.ok) return toast(L('未能连接', 'Could not connect'));
    if (!r.checking) {
      render(); // 可能只是重新允许了访问，存储没变，不会自己重绘
      return toast(L('已连接', 'Connected'));
    }
    pillRunning(card);
    toast(L('已连接，正在查询…', 'Connected. Checking…'));
  } else if (t.matches('[data-login-grant]')) {
    const id = t.dataset.loginGrant;
    // 允许后由后台的 permissions.onAdded 注入页面脚本并查询
    const origin = id === 'aip' ? ejpSession(state, card.dataset.family).loginPermission : LOGIN_PERMISSION[id];
    if (!origin || !(await askAccess([origin]))) return;
    if (id === 'aip') await send('ui:refresh', { id, family: card.dataset.family });
    pillRunning(card);
    toast(L('已允许', 'Allowed'));
  } else if (t.matches('[data-session-off]')) {
    const id = t.dataset.sessionOff;
    const family = card.dataset.family;
    const name = sessionName(id, family);
    if (confirm(L(`断开 ${name}？它的稿件记录和账号会一起删除。`, `Disconnect ${name}? Its manuscript records and account will be deleted.`))) await send('ui:session', { id, family, connect: false });
  } else if (t.matches('[data-grant-s1]')) {
    const ok = await askAccess([s1Pattern(t.dataset.grantS1)]);
    toast(ok ? L('已允许，正在查询', 'Allowed. Checking now.') : L('未授权，这个期刊暂时无法查询', 'Not allowed; this journal cannot be checked yet'));
    render();
  } else if (t.matches('[data-save-sites]')) {
    const raw = $('[data-manual-sites]', card).value.split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean);
    const list = [...new Set(raw.map(parseS1Site).filter(Boolean))];
    const bad = raw.filter((x) => !parseS1Site(x));
    // mc03 等其他服务器上的期刊：在这次点击里一起申请访问
    const allowed = await askAccess(list.filter(s1NeedsGrant).map(s1Pattern));
    const r = await send('ui:saveSettings', { patch: { scholaroneSites: list } });
    if (!r?.ok) return toast(L('保存失败', 'Save failed'));
    toast(
      bad.length ? L(`已保存；没有认出：${bad.join('、')}`, `Saved; not recognised: ${bad.join(', ')}`)
      : allowed ? L('已保存，下次查询时生效', 'Saved. Takes effect at the next check.')
      : L('已保存，但没有允许访问其他服务器，这些期刊暂时无法查询', 'Saved, but access to the other servers was not allowed, so those journals cannot be checked yet'),
    );
    render();
  }
}

// ───────── 设置 ─────────

const freqLabel = (m) => (m === 240 ? L('每 4 小时（推荐）', 'Every 4 hours (recommended)') : m === 60 ? L('每 1 小时', 'Every hour') : L(`每 ${m / 60} 小时`, `Every ${m / 60} hours`));
const IS_EDGE = /Edg\//.test(navigator.userAgent);

function renderSettings() {
  const s = state.settings;
  $('#vaultWarning').hidden = !state.vaultError;
  $('#backupExport').disabled = state.vaultError;
  $('#notify').checked = s.notify;
  $('#capture').checked = s.captureLogins;
  setHtml($('#freq'), INTERVALS.map((m) => `<option value="${m}">${freqLabel(m)}</option>`).join(''));
  $('#freq').value = String(s.interval);
  setHtml($('#theme'), ['system', 'light', 'dark'].map((v) => `<option value="${v}">${THEME_TITLE[v]}</option>`).join(''));
  $('#theme').value = currentTheme();
  setHtml($('#lang'), [['auto', L('跟随系统', 'System')], ['zh', '中文'], ['en', 'English']].map(([v, t]) => `<option value="${v}">${t}</option>`).join(''));
  $('#lang').value = currentLangPref();
}

async function saveSetting(patch, msg = L('已保存', 'Saved')) {
  const r = await send('ui:saveSettings', { patch });
  if (!r?.ok) {
    renderSettings();
    return toast(L('保存失败', 'Save failed'));
  }
  state.settings = r.settings;
  toast(msg);
}

async function renderLogs() {
  const { logs = [] } = await chrome.storage.local.get('logs');
  $('#logs').innerHTML =
    logs
      .slice(-200)
      .reverse()
      .map((l) => `<div class="${l.level === 'error' ? 'err' : ''}">${esc(new Date(l.at).toLocaleString())}  [${esc(loc(l.source))}] ${esc(loc(l.msg))}</div>`)
      .join('') || L('暂无', 'No entries');
}

// ───────── 渲染 ─────────

async function render(fetch = true) {
  if (fetch) {
    const s = await send('ui:state');
    if (!s || s.ok === false) return;
    state = s;
  }
  if (!state) return;
  renderBar();
  if (!$('#view-manuscripts').hidden) renderManuscripts();
  renderAccounts();
  if (!$('#view-settings').hidden) renderSettings();
  if (!$('#view-settings').hidden && $('#logsBox').open) renderLogs();
  applyFocus();
}

// ───────── 事件 ─────────

$('#home').href = BRAND.homepage;
$('#onboardAsk').innerHTML = askLine();
document.title = L('追踪面板 · mituan 投稿追踪', 'Dashboard · mituan Manuscript Tracker');
localizeAttrs();
$('#refreshAll').innerHTML = `${ICON.refresh}${L('立即查询', 'Check now')}`;
$('#searchIcon').outerHTML = ICON.search;
$('#lockIcon').innerHTML = ICON.lock;
// 安装成功提示里的按钮：扩展菜单里，Edge 用眼睛「在工具栏中显示」，Chrome 和其他 Chromium 浏览器用图钉「固定」
const KI = {
  puzzle: [ICON.puzzle, L('扩展', 'Extensions')],
  toolbar: /Edg\//.test(navigator.userAgent) ? [ICON.eye, L('在工具栏中显示', 'Show in toolbar')] : [ICON.pin, L('固定', 'Pin')],
};
$$('.ki').forEach((el) => {
  [el.innerHTML, el.title] = KI[el.dataset.ki];
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', el.title);
});
$('#footer').innerHTML = footerHtml();
// 首次引导：选你投稿的出版社。五家主要出版社用 Logo，加「其他出版社」凑满两行；学会与会议、其他投稿网站写在下面一行
$('#picks').innerHTML = FAMILIES.filter((f) => f.main || f.id === 'other-publishers')
  .map((f) => `<button type="button" data-goto="#accounts/${f.id}">${f.logo ? `<span class="pick-logo">${logoHtml(f)}</span>` : `<b>${esc(f.name)}</b>`}<span>${esc(f.covers)}</span></button>`)
  .join('');
$('#picksMore').innerHTML = FAMILIES.filter((f) => !f.main && f.id !== 'other-publishers').map((f) => `<button class="link" type="button" data-goto="#accounts/${f.id}">${esc(f.name)}</button>`).join(L('、', ' · '));
buildFamilies();

$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]');
  if (b) location.hash = b.dataset.tab === 'manuscripts' ? '' : b.dataset.tab;
});
$('#endedFilters').innerHTML = Object.entries(ENDED_FILTERS)
  .map(([k, f]) => `<button type="button" class="sm ghost" data-ended="${k}">${f.label}</button>`)
  .join('');
$('#dash').addEventListener('click', (e) => {
  const t = e.target.closest('[data-filter], [data-ended]');
  if (!t) return;
  filter = t.dataset.filter || 'ended';
  endedFilter = t.dataset.ended || 'all';
  $('#search').value = '';
  renderManuscripts();
});
$('#search').addEventListener('input', renderManuscripts);
bindEndActions($('#journals'), render);
$('#journals').addEventListener('click', (e) => {
  if (e.target.closest('a, button')) return;
  const row = e.target.closest('.ms[data-key]');
  if (row) toggleRow(row);
});
$('#journals').addEventListener('keydown', (e) => {
  const row = e.target.closest?.('.ms[data-key]');
  if (row && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault();
    toggleRow(row);
    $(`.ms[data-key="${CSS.escape(row.dataset.key)}"]`)?.focus();
  }
});
document.body.addEventListener('click', async (e) => {
  const g = e.target.closest('[data-goto]');
  if (g) location.hash = g.dataset.goto;
  const w = e.target.closest('[data-window]');
  if (w) send('ui:focusWindow', { windowId: Number(w.dataset.window) });
  const track = e.target.closest('[data-tracked]');
  const item = e.target.closest('[data-report-item]');
  if (item) openReport({ state, context: { from: 'item', focus: item.dataset.reportItem } });
  if (track && !(await send('ui:openTracked', { key: track.dataset.tracked }))?.ok) toast(L('追踪信息不可用', 'Tracking information unavailable'));
  const u = e.target.closest('[data-unlink]');
  if (u) {
    u.disabled = true;
    if ((await send('ui:unlink', { key: u.dataset.unlink, other: u.dataset.other }))?.ok) toast(L('已取消关联', 'Unlinked'));
    else u.disabled = false;
  }
  const c = e.target.closest('[data-copy]');
  if (c) {
    await navigator.clipboard.writeText(c.dataset.copy);
    toast(L('稿件号已复制', 'Manuscript ID copied'));
  }
});
$('#refreshAll').addEventListener('click', async () => {
  $('#refreshAll').classList.add('spin');
  $('#refreshAll').disabled = true;
  await send('ui:refresh');
  toast(L('已开始查询，结果将自动显示', 'Check started. Results will appear automatically.'));
});

$('#notify').addEventListener('change', (e) => saveSetting({ notify: e.target.checked }, e.target.checked ? L('已开启通知', 'Notifications on') : L('已关闭通知', 'Notifications off')));
$('#capture').addEventListener('change', (e) => saveSetting({ captureLogins: e.target.checked }));
$('#freq').addEventListener('change', async (e) => {
  const m = Number(e.target.value);
  await saveSetting({ interval: m }, L(`查询频率：${freqLabel(m)}`, `Check frequency: ${freqLabel(m)}`));
  state = await send('ui:state');
});
$('#theme').addEventListener('change', (e) => setTheme(e.target.value));
$('#lang').addEventListener('change', (e) => setLangPref(e.target.value));
$('#openBgSetting').addEventListener('click', () =>
  chrome.tabs.create({ url: IS_EDGE ? 'edge://settings/system' : 'chrome://settings/system' }).catch(() => toast(L('没能打开，请从浏览器菜单进入「设置 → 系统」', 'Could not open it; go to Settings → System from the browser menu'))),
);
$('#logsBox').addEventListener('toggle', () => $('#logsBox').open && renderLogs());

function download() {
  const url = URL.createObjectURL(new Blob([toMarkdown(state.items)], { type: 'text/markdown' }));
  Object.assign(document.createElement('a'), { href: url, download: `${L('投稿记录', 'manuscripts')}-${new Date().toISOString().slice(0, 10)}.md` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
$('#downloadMd').addEventListener('click', download);

// ───────── 备份与恢复：导出要设两次密码；恢复先选文件，再输入密码 ─────────
const backupForm = $('#backupForm');
let backupText = null; // 选好的备份文件内容（恢复时）
function openBackupForm(mode) {
  const f = backupForm;
  f.dataset.mode = mode;
  f.reset();
  const exp = mode === 'export';
  $('#backupHint').hidden = !exp;
  $('#backupHint').textContent = exp
    ? L(`至少 ${MIN_PASSWORD} 位，忘记无法找回`, `At least ${MIN_PASSWORD} characters; it can’t be recovered`)
    : '';
  f.elements.password.placeholder = L('备份密码', 'Backup password');
  f.elements.confirm.hidden = !exp;
  f.elements.confirm.required = exp;
  f.elements.confirm.placeholder = L('再输入一次', 'Repeat the password');
  $('#backupGo').textContent = exp ? L('导出', 'Export') : L('恢复', 'Restore');
  f.hidden = false;
  f.elements.password.focus();
}
function closeBackupForm() {
  backupForm.hidden = true;
  backupForm.reset();
  backupText = null;
}
$('#backupExport').addEventListener('click', () => openBackupForm('export'));
$('#backupImport').addEventListener('click', () => $('#backupFile').click());
$('#backupFile').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  backupText = await file.text();
  openBackupForm('import');
});
$('#backupCancel').addEventListener('click', closeBackupForm);
backupForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const go = $('#backupGo');
  if (go.disabled) return; // 派生密钥要一两秒，别重复提交
  go.disabled = true;
  try {
    await submitBackup();
  } finally {
    go.disabled = false;
  }
});
async function submitBackup() {
  const { password, confirm: repeat } = backupForm.elements;
  if (backupForm.dataset.mode === 'export') {
    if (password.value.length < MIN_PASSWORD) return toast(L(`备份密码至少 ${MIN_PASSWORD} 位`, `The backup password needs at least ${MIN_PASSWORD} characters`));
    if (password.value !== repeat.value) return toast(L('两次输入的密码不一样', 'The passwords do not match'));
    const r = await send('ui:exportBackup', { password: password.value });
    if (!r?.ok) return toast(L('没能导出备份', 'Could not export the backup'));
    const url = URL.createObjectURL(new Blob([r.text], { type: 'application/json' }));
    Object.assign(document.createElement('a'), { href: url, download: `mituan-${L('备份', 'backup')}-${new Date().toISOString().slice(0, 10)}.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    closeBackupForm();
    return toast(L('备份已下载，请妥善保管文件和密码', 'Backup downloaded. Keep the file and its password safe.'));
  }
  if (state.vaultError && !confirm(L('本机账号库无法读取。用此备份替换账号库？', 'Replace the unreadable account vault with this backup?'))) return;
  const r = await send('ui:importBackup', { text: backupText, password: password.value, replace: state.vaultError });
  if (!r?.ok)
    return toast(
      r?.code === 'bad-password' ? L('备份密码不对，或者文件已损坏', 'Wrong backup password, or the file is damaged')
      : r?.code === 'bad-file' ? L('这不是 mituan 的备份文件，或者文件已损坏', 'This is not a mituan backup file, or it is damaged')
      : L('没能恢复备份', 'Could not restore the backup'),
    );
  closeBackupForm();
  const parts = [
    r.scriptError && L('请重启浏览器以恢复网站自动更新', 'Restart the browser to restore automatic site updates'),
    r.accounts && L(`${r.accounts} 个账号`, `${r.accounts} account${r.accounts === 1 ? '' : 's'}`),
    r.links && L(`${r.links} 个追踪链接或稿件号`, `${r.links} tracking link${r.links === 1 ? '' : 's'} or ID${r.links === 1 ? '' : 's'}`),
    r.platforms.length && L(`${r.platforms.join('、')} 的连接`, `the ${r.platforms.join(', ')} connection${r.platforms.length === 1 ? '' : 's'}`),
    r.pages && L(`${r.pages} 个网站`, `${r.pages} site${r.pages === 1 ? '' : 's'}`),
    r.items && L(`${r.items} 条稿件记录`, `${r.items} manuscript record${r.items === 1 ? '' : 's'}`),
  ].filter(Boolean);
  toast(L(`已恢复：${parts.join('、') || '没有新内容'}。正在查询…`, `Restored: ${parts.join(', ') || 'nothing new'}. Checking now…`));
  render();
  // 恢复的界面语言：切换要刷新页面，等提示看完
  if (r.lang && r.lang !== currentLangPref()) setTimeout(() => setLangPref(r.lang), 1500);
}
$('#copyMd').addEventListener('click', async () => {
  await navigator.clipboard.writeText(toMarkdown(state.items));
  toast(L('投稿记录已复制', 'Manuscripts copied'));
});
$('#sendReport').addEventListener('click', () => openReport({ state, context: { from: 'settings' } }));
$('#receipts').addEventListener('click', showReceipts);
const refreshReceipts = async () => {
  $('#receipts').hidden = !(await chrome.storage.local.get('receipts')).receipts?.length;
};
refreshReceipts();
chrome.storage.onChanged.addListener((changes) => { if (changes.receipts) refreshReceipts(); });
$('#clearAll').addEventListener('click', async () => {
  if (!confirm(L('确定删除本机保存的全部账号、稿件记录和日志？此操作不能撤销。', 'Delete all accounts, manuscript records and logs stored on this device? This cannot be undone.'))) return;
  const r = await send('ui:clearAll');
  if (r?.ok) return;
  toast(L('没有清除完，请再点一次', "Couldn't clear everything; try again"));
  render();
});

/** 语言偏好以本页的 localStorage 为准（theme.js 绘制前读它），同步给后台用于通知。 */
const syncLangSetting = () => send('ui:saveSettings', { patch: { lang: currentLangPref() } });

let timer, logTimer;
chrome.storage.onChanged.addListener((changes) => {
  // 查询的每一步都会写一条运行日志：这种变化只刷新展开着的日志，不重绘整个面板（否则查询期间每秒重建一两次期刊卡片，会闪）
  if (onlyLogs(changes)) {
    if (!$('#view-settings').hidden && $('#logsBox').open) {
      clearTimeout(logTimer);
      logTimer = setTimeout(renderLogs, 400);
    }
    return;
  }
  clearTimeout(timer);
  timer = setTimeout(render, 400);
});
addEventListener('hashchange', route);
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'refocus' && location.hash === msg.hash) route();
  if (msg.type === 'checks-finished') render();
});

(async () => {
  state = await send('ui:state');
  if (!state || state.ok === false) return;
  if ((state.settings.lang || 'auto') !== currentLangPref()) syncLangSetting();
  route();
})();

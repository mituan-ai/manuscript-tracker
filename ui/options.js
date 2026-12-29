import { hotcrpPage, hotcrpAccount } from '../lib/hotcrp.js';
import { openReport, showReceipts } from "./feedback.js";
import { mountAsk } from './rate.js';
// 追踪面板：稿件（按期刊）、账号（按期刊类型）、设置。
import {
  watchUnread, send, showReadError, problemHtml, openIssue, readLocal, esc, ago, fmtDate, STAGES, stageOf, prepareItems, isActive, groupByJournal, FILTERS, ENDED_FILTERS, FAMILIES, problems, lastCheckedAt,
  msRow, canNotify, journalHead, cleanStatus, peopleText, reviewText, reviewChange, toMarkdown, ICON, BRAND, footerHtml, toast,
  L, loc, currentLangPref, setLangPref, currentTheme, setTheme, THEME_TITLE, localizeAttrs, setHtml, onlyLogs, hasConnection,
  workId, familyOfItem, familyOfPage, familyOfS1, familyById, s1Clues, FAMILY_CHOICES,
} from './common.js';
import { ejpHome, ejpFamily } from '../lib/ejp.js';
import { accountName, ejpSession, ADD_GROUPS, ADD_GUIDES } from '../lib/view.js';
import { dressSelect } from './select.js';
import { deleteVaultDatabase, s1CredentialIds } from '../lib/vault.js';
import { withTimeout } from '../lib/timeout.js';
import { DEFAULT_SETTINGS, INTERVALS } from '../lib/store.js';
import { PHONE_NAMES, barkKey, ntfyTopic, pushPermission, sendPushResult, sendWeChatTest } from '../lib/push.js';
import { qrSvg } from '../lib/qrcode.js';
import { MIN_PASSWORD } from '../lib/backup.js';
import { parseIds, passwordKinds, trackingKeys } from '../lib/tracking.js';
import { classicPageCode, emAccount, emOrigins } from '../lib/em-login.js';
import { originPattern } from '../lib/scan.js';
import { classicJournalX, journalXAccount } from '../lib/journalx.js';
import { qinyunHint, qinyunPage } from '../lib/qinyun.js';
import { ojsPage } from '../lib/ojs.js';
import { END_CHOICES, stageSource } from '../lib/normalize.js';
import { parseS1Site, s1Pattern, PERMISSION, SESSION_SITES, LOGIN_PERMISSION, platformOrigins, connectionOrigins, pxpNeedsGrant, pxpPattern, ORCID_PERMISSION, ivyspringJournal, ivyspringHint } from '../lib/hosts.js';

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
  if (h.startsWith('accounts/')) {
    const id = h.slice(9);
    pendingFocus = ['conferences', 'more'].includes(id) ? { group: id } : { family: familyById(id)?.id || 'ieee', id };
  }
  if (!pendingFocus) scrollTo({ top: 0 });
  render(false);
}

function applyFocus() {
  if (!pendingFocus || (!state && pendingFocus.ms)) return;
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
  } else if (f.group) {
    // 首次引导的「会议」：会议组第一格；「更多平台」：出版社组里 12 家主要出版社之后的第一格
    const tiles = $$(`#${f.group === 'more' ? 'publishers' : 'conferences'} .platform-row`);
    const target = f.group === 'more' ? tiles.find((el) => !el.closest('.fam')?.dataset.main) : tiles[0];
    target?.scrollIntoView({ block: 'center' });
    target?.focus({ preventScroll: true });
  } else if (f.family) {
    if (['papercept', 'css', 'ras'].includes(f.id)) return openPapercept(f.id);
    const card = $(`.fam[data-family="${CSS.escape(f.family)}"]`);
    if (!card) return;
    // 「其他出版社」「其他投稿网站」还没有期刊时不显示，旧链接指到页底的添加方法
    if (card.closest('#parked')) {
      const foot = $('#accountFoot');
      foot.scrollIntoView({ block: 'center' });
      foot.classList.add('flash');
      return;
    }
    expand(card, true);
    showWays(card);
    focusPlatform(card);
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

function renderAlerts(list) {
  const action = list.filter((p) => p.level === 'action');
  const warn = list.filter((p) => p.level === 'warn' && !p.own);
  let html = action.map((p) => problemHtml(p, state.adapters, 'goto')).join('');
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
    const stage = stageOf(h.status, undefined, stageSource(it));
    if (h.initial && it.submittedAt && stage === 'submitted') continue;
    // 状态没变的记录是审稿进度变了（Elsevier）
    const reviewOnly = !h.initial && h.from === h.status && !!h.review;
    const text = h.initial
      ? `${esc(cleanStatus(h.status))}<span class="from">${L('（开始追踪）', ' (tracking started)')}</span>`
      : reviewOnly ? esc(reviewChange(h.reviewFrom, h.review))
      : h.from ? `${esc(cleanStatus(h.from))} → ${esc(cleanStatus(h.status))}` : esc(cleanStatus(h.status));
    ev.push({ at: h.siteAt ?? h.at, text, stage });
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
      <button class="sm ghost danger" data-stop="${esc(it.key)}">${L('不再追踪', 'Stop tracking')}</button>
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
      ${END_CHOICES.map((stage) => {
        const label = stage === 'expired' ? L('不再修改', 'No further revisions') : STAGES[stage].label;
        return `<button class="sm ghost" data-end="${stage}">${label}</button>`;
      }).join('')}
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
// 「觉得好用？」在筛选页签那行右侧，放不下时挪到页签下面一行
const renderAsk = mountAsk($('#ask'), {
  inline: (box) => { $('#dash .filters').insertBefore(box, $('#searchBox')); return $('#filterBtns button'); },
  below: (box) => $('#dash').insertBefore(box, $('#endedFilters')),
});

function hideManuscripts() {
  $('#dash').hidden = $('#onboard').hidden = true;
  setHtml($('#alerts'), '');
  setHtml($('#journals'), '');
}

function renderManuscripts() {
  for (const i of Object.values(state.items)) if (i.unseen) seenThisVisit.add(i.key);
  const all = prepareItems(state.items).map((it) => ({ ...it, unseen: canNotify(it) && (it.unseen || seenThisVisit.has(it.key)) }));
  if (!all.length && state.storageErrors?.length) return hideManuscripts();
  const fresh = !state.vaultError && !all.length && !hasConnection(state) && !state.running.length;
  $('#onboard').hidden = !fresh;
  $('#installed').hidden = location.hash !== '#welcome';
  $('#dash').hidden = fresh;
  const issues = problems(state);
  renderAlerts(issues);
  if (fresh) {
    setHtml($('#journals'), '');
    return;
  }
  renderFilters(all);
  renderAsk(state.settings);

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

function toggleRow(row) {
  const key = row.dataset.key;
  if (expanded.has(key)) expanded.delete(key);
  else expanded.add(key);
  renderManuscripts();
}

// ───────── 账号 ─────────

const SLOTS = {
  ieee: [
    {
      cred: 'scholarone', adapter: 'scholarone', label: L('ScholarOne 账号', 'ScholarOne account'), user: L('User ID（通常是邮箱）', 'User ID (usually your email)'),
    },
    {
      cred: 'ieee', adapter: 'rex', label: L('IEEE 账号', 'IEEE account'), optional: true, user: L('IEEE 账号邮箱', 'IEEE account email'),
    },
  ],
  papercept: [
    {
      cred: 'css', adapter: 'css', perm: PERMISSION.css, optional: true, label: L('IEEE CSS（TAC、CDC、ACC）', 'IEEE CSS (TAC, CDC, ACC)'), user: L('PIN / 邮箱', 'PIN / email'),
    },
    {
      cred: 'ras', adapter: 'ras', perm: PERMISSION.ras, optional: true, label: L('IEEE RAS（RA-L、ICRA、IROS）', 'IEEE RAS (RA-L, ICRA, IROS)'), user: L('PIN / 邮箱', 'PIN / email'),
    },
  ],
  ifac: [{ cred: 'paperplaza', adapter: 'paperplaza', label: L('PaperPlaza 账号', 'PaperPlaza account'), user: L('PIN / 邮箱 / ORCID', 'PIN / email / ORCID') }],
  tcct: [{ cred: 'tcct', adapter: 'tcct', label: L('TCCT 账号', 'TCCT account'), user: 'PIN' }],
};

/** 按账号 id 找账号格（卡片里按接入块排，不再按卡片分组）。 */
const SLOT = Object.fromEntries(Object.values(SLOTS).flat().map((x) => [x.cred, x]));

/** 凭编号查询、不用登录的平台：Elsevier 追踪链接、IOP 稿件号、APS 稿件号加作者姓。「添加」追加；「管理」把已保存的放进文本框，改完整体保存。 */
const ID_SLOTS = {
  elsevier: {
    label: L('投稿追踪链接', 'Tracking links'),
    none: L('没认出链接。链接以 https://track.authorhub.elsevier.com 开头', 'No links recognised. They start with https://track.authorhub.elsevier.com'),
    placeholder: 'https://track.authorhub.elsevier.com/?uuid=…',
    count: (n) => L(`已添加 <b>${n}</b> 条链接`, `<b>${n}</b> link${n === 1 ? '' : 's'} added`),
    unit: (n) => L(`${n} 条链接`, `${n} link${n === 1 ? '' : 's'}`),
  },
  iop: {
    perm: PERMISSION.iop,
    label: L('稿件号', 'Manuscript IDs'),
    none: L('没认出稿件号。格式如 JPCM-123456', 'No manuscript IDs recognised. The format is like JPCM-123456'),
    placeholder: 'JPCM-123456',
    count: (n) => L(`已添加 <b>${n}</b> 篇稿件`, `<b>${n}</b> manuscript${n === 1 ? '' : 's'} added`),
    unit: (n) => L(`${n} 篇稿件`, `${n} manuscript${n === 1 ? '' : 's'}`),
  },
  ieice: {
    label: L('填「Receipt of Manuscript」邮件里的稿件号和密码', 'Enter the ID and password from “Receipt of Manuscript”'),
    none: L('请核对稿件号，如 2025EAP1234', 'Check the manuscript ID, e.g. 2025EAP1234'),
    count: (n) => L(`已添加 <b>${n}</b> 篇稿件`, `<b>${n}</b> manuscript${n === 1 ? '' : 's'} added`),
  },
  cmsworkshops: {
    label: L('会议、稿件号和确认邮件里的查询密码', 'Conference, paper ID and access password from the confirmation email'),
    none: L('请核对会议和稿件号，如 ICASSP2027 1234', 'Check the conference and paper ID, e.g. ICASSP2027 1234'),
    count: (n) => L(`已添加 <b>${n}</b> 篇稿件`, `<b>${n}</b> paper${n === 1 ? '' : 's'} added`),
  },
  ams: {
    label: L('AMS 期刊', 'AMS journals'),
    none: L('请核对 AMS 链接或编号', 'Check the AMS link or IDs'),
    placeholder: 'https://ams.msp.org/…',
    count: (n) => L(`已添加 <b>${n}</b> 篇稿件`, `<b>${n}</b> manuscript${n === 1 ? '' : 's'} added`),
    unit: (n) => L(`${n} 篇稿件`, `${n} manuscript${n === 1 ? '' : 's'}`),
  },
  aps: {
    perm: PERMISSION.aps,
    label: L('稿件号和作者姓', 'Codes and surnames'),
    none: L('没认出来。每行写稿件号和作者姓，如 LL12345 Smith', 'Nothing recognised. Write the code and a surname on each line, e.g. LL12345 Smith'),
    placeholder: 'LL12345 Smith',
    count: (n) => L(`已添加 <b>${n}</b> 篇稿件`, `<b>${n}</b> manuscript${n === 1 ? '' : 's'} added`),
    unit: (n) => L(`${n} 篇稿件`, `${n} manuscript${n === 1 ? '' : 's'}`),
  },
};
const idCount = (fam) => (fam === 'elsevier' ? state.creds.elsevierCount : state.creds.trackCounts?.[fam]) || 0;

function idSlotHtml(fam) {
  const conference = L('会议（如 ICASSP2027）或 Paper Status 网址', 'Conference (e.g. ICASSP2027) or Paper Status URL');
  const password = fam === 'cmsworkshops' ? L('查询密码', 'Access password') : L('密码', 'Password');
  return `<div class="slot" data-ids-slot>
    <div class="slot-head"><span class="label">${esc(ID_SLOTS[fam].label)}</span><span class="grow"></span><span class="row" data-acts></span></div>
    <div class="who" data-who></div>
    <form data-ids="${fam}">
      ${fam === 'cmsworkshops' ? `<input name="conference" aria-label="${conference}" placeholder="${conference}" autocomplete="off" spellcheck="false" required>` : ''}
      ${passwordKinds.includes(fam) ? `<div class="two"><input name="manuscriptId" aria-label="${L('稿件号', 'Manuscript ID')}" placeholder="${fam === 'ieice' ? '2025EAP1234' : L('稿件号', 'Paper ID')}" autocomplete="off" required>
        <input name="password" type="password" aria-label="${password}" placeholder="${password}" autocomplete="new-password" required></div>` : ''}
      <textarea name="links" aria-label="${esc(ID_SLOTS[fam].label)}" rows="2" spellcheck="false"></textarea>
      <div class="row"><button class="primary sm" type="submit" data-submit></button><button class="sm ghost" type="button" data-cancel-ids>${L('取消', 'Cancel')}</button></div>
    </form>
  </div>`;
}

/** 编号表单的两种用法：add 追加，edit 改整张列表。cancellable：已经有内容时才能取消（没有内容时表单就是连接的入口）。 */
function idMode(form, mode, cancellable) {
  const c = ID_SLOTS[form.dataset.ids];
  form.dataset.mode = mode;
  if (passwordKinds.includes(form.dataset.ids)) {
    const conference = form.elements.conference;
    if (conference) conference.hidden = conference.disabled = mode === 'edit';
    $('.two', form).hidden = form.elements.manuscriptId.disabled = form.elements.password.disabled = mode === 'edit';
    form.elements.links.hidden = mode !== 'edit';
  } else form.elements.links.placeholder = mode === 'edit' ? '' : c.placeholder;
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

function credFormHtml(id, user, submit = L('保存并验证', 'Save and verify')) {
  const site = L('期刊网址（可选）', 'Journal URL (optional)');
  return `<form data-id="${esc(id)}" autocomplete="off" hidden>
      ${id === 'scholarone' ? `<input name="site" aria-label="${site}" placeholder="${site}" hidden>` : ''}
      ${id === 'aip' ? `<select name="site" aria-label="${L('期刊', 'Journal')}"></select>` : ''}
      ${id === 'jci' ? `<div class="small muted">${L('填 JCI 用户名，不是邮箱', 'Enter your JCI username, not your email address.')}</div>` : ''}
      <div class="two"><input name="username" aria-label="${esc(user)}" placeholder="${esc(user)}" autocomplete="off" required><input name="password" aria-label="${L('密码', 'Password')}" type="password" placeholder="${L('密码', 'Password')}" autocomplete="new-password" required></div>
      <div class="row"><button class="primary sm" type="submit">${submit}</button><button class="sm ghost" type="button" data-cancel>${L('取消', 'Cancel')}</button></div>
    </form>`;
}

function slotHtml(s) {
  return `<div class="slot" data-cred="${s.cred}" data-adapter="${s.adapter}"${s.optional ? ' data-optional="1"' : ''}>
    <div class="slot-head"><span class="label">${esc(s.label)}</span><span class="grow"></span><span class="row" data-acts></span></div>
    <div class="who" data-who></div>
    ${['ieee', 'scholarone'].includes(s.cred) ? addAccount(true) : ''}
    ${credFormHtml(s.cred, s.user)}
  </div>`;
}

/**
 * 登录时自动记下的账号，这里是手动填写的备用入口。
 * Accounts are saved at sign-in. Manual entry is a fallback.
 */
const SESSION_CRED = {
  emsubmit: L('邮箱', 'Email'),
  acs: 'ACS ID',
  spie: L('SPIE 用户名', 'SPIE username'),
  inderscience: L('用户名', 'Username'),
  editorialsystem: L('邮箱', 'Email'),
  scicloud: L('邮箱', 'Email'),
  peerj: L('邮箱', 'Email'),
  dove: L('用户名或邮箱', 'Username or email'),
  optica: L('邮箱', 'Email'),
  jci: L('用户名', 'Username'),
  ijs: L('邮箱', 'Email'),
  scholastica: L('邮箱', 'Email'),
  ame: L('邮箱', 'Email'),
  science: L('邮箱', 'Email'),
  frontiers: L('邮箱', 'Email'),
  ssph: L('邮箱', 'Email'),
  easychair: L('邮箱或用户名', 'Email or username'),
  eds: L('邮箱', 'Email'),
  ies: L('邮箱', 'Email'),
  openreview: L('邮箱', 'Email'),
  nestor: L('邮箱', 'Email'),
  tandf: L('邮箱', 'Email'),
  wiley: L('邮箱', 'Email'),
  mdpi: L('邮箱', 'Email'),
  aip: 'Login Name',
  snapp: L('邮箱', 'Email'),
};

function sessionName(id, family) {
  if (id !== 'aip') return SESSION_SITES[id].name;
  if (family === 'springer-nature') return 'Nature MTS';
  return family === 'other-publishers' ? 'eJournalPress' : familyById(family).name;
}

function sessionHtml(id, family) {
  const user = SESSION_CRED[id];
  const name = sessionName(id, family);
  return `<div class="slot" data-session="${id}">
    <div class="slot-head"><span class="label">${L(`${name} 账号`, `${name} account`)}</span><span class="grow"></span><span class="row" data-acts></span></div>
    <div class="who" data-who></div>
    ${id === 'emsubmit' ? addAccount(true) : ''}
    ${user ? credFormHtml(id, user, L('保存', 'Save')) : ''}
  </div>`;
}

function ieeeAdvanced() {
  return `<details class="adv"><summary>${L('高级', 'Advanced')}</summary><div>
    <div class="sites" data-sites></div>
    <label>${L('期刊站点', 'Journal sites')}
      <div class="row" style="margin-top:6px;flex-wrap:nowrap"><input data-manual-sites placeholder="mc.manuscriptcentral.com/tii, …"><button class="sm" type="button" data-save-sites>${L('保存', 'Save')}</button></div></label>
  </div></details>`;
}

const askLine = () => `<a href="#" data-support>${L('申请支持新网站', 'Request a site')}</a>`;
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-support]')) {
    e.preventDefault();
    openReport({ state, category: 'support', context: { from: 'dashboard' } });
  }
});

/** 你在稿件列表页添加的网站：Editorial Manager 和其他网站各一份添加方法。按需展开。 */
const HOWTO = {
  em: () => L(
    `<details class="howto"><summary>添加方法</summary><ol>
    <li>在 Editorial Manager 登录你投稿的期刊，打开作者主菜单（Author Main Menu）；</li>
    <li>点浏览器工具栏上的 mituan 图标，选「追踪这些稿件」。</li></ol></details>`,
    `<details class="howto"><summary>How to add</summary><ol>
    <li>Sign in to the journal on Editorial Manager and open the Author Main Menu.</li>
    <li>Click the mituan icon in the browser toolbar and choose Track these manuscripts.</li></ol></details>`,
  ),
  other: () => L(
    `<details class="howto"><summary>添加方法</summary><ol>
    <li>登录投稿网站，打开列出你稿件的页面；</li>
    <li>点浏览器工具栏上的 mituan 图标，选「追踪这些稿件」。</li></ol></details>`,
    `<details class="howto"><summary>How to add</summary><ol>
    <li>Sign in to the submission website and open the page that lists your manuscripts.</li>
    <li>Click the mituan icon in the browser toolbar and choose Track these manuscripts.</li></ol></details>`,
  ),
};

/**
 * 平台的 Logo。SVG 和官网同一套（site/img/publishers），暗色主题下接近黑色的部分换成文字色；
 * 只有位图的用 <img>（暗色主题反相），只有白色版的（知网）用作蒙版、涂文字色。文字留给读屏和页面查找。
 */
const LOGOS = {
  ieee: '-0.3 -0.3 61.91 17', elsevier: '0 0 600 91.37', 'springer-nature': '0 0 175 17', wiley: '0 0 680 144',
  mdpi: '0 0 598.7 394.9', 'taylor-francis': '-2.2 339.1 202.2 36.61', acs: '0 0 127 32', science: '0 0 185 51',
  pnas: '0 0 280.3 103.61', frontiers: '0 0 2811 590', aip: '10 1 171 46', aps: '9 28 405 210',
  // SIAM、AMS、IFAC 只取图形和缩写（裁掉长副标题），GSA 只取图形、旁边写缩写
  iop: '0 0 346 54', siam: '0 0 145 46', agu: '-0.1 -0.1 758.5 150.2', ams: '0 0 141 68.01', asm: '0 0 1236.1 402.98',
  gsa: '0 0 34.5 35', aa: '0 0 180 65', inderscience: '96 53 263.5 23.5', ifac: '35 2 235 71', sage: '0 0 117.83 40.58',
  oxford: '0 0 254.7 71.8', cambridge: '0 0 180 31', plos: '0 0 300 54.05', 'cell-press': '0 0 165 32',
  'wolters-kluwer': '0 0 214 34', optica: '0 0 1000 150', spie: '0 0 95.305 27.22',
  easychair: 'png', openreview: 'png', 'the-bmj': 'png', dove: 'png', editorialsystem: 'png', scicloud: 'png', magtech: 'png', cnki: 'mask',
};
/** 不是出版社主卡的平台和添加步骤格用哪个 Logo。 */
const LOGO_OF = { nestor: 'aa', paperplaza: 'ifac', journalx: 'magtech' };
const logoOf = (id, f) => f?.logo || LOGO_OF[id] || (LOGOS[id] ? id : '');
/** 只用图形标志的，旁边写缩写。 */
const LOGO_TEXT = { gsa: 'GSA' };
function logoHtml(logo, name) {
  if (!logo) return esc(name);
  const kind = LOGOS[logo];
  const cls = `pub-logo pub-logo--${logo}`;
  const mark = kind === 'png' ? `<img class="${cls}" src="publishers/${logo}.png" alt="">`
    : kind === 'mask' ? `<span class="${cls} pub-mask" style="--src:url(publishers/${logo}.png)"></span>`
    : `<svg class="${cls}" viewBox="${kind}" aria-hidden="true"><use href="publishers/${logo}.svg#logo"/></svg>`;
  // 玛格泰克只有图形标志，名字照常显示
  if (logo === 'magtech') return `${mark}<span>${esc(name)}</span>`;
  const abbr = LOGO_TEXT[logo] ? `<span class="logo-text" aria-hidden="true">${LOGO_TEXT[logo]}</span>` : '';
  return `${mark}${abbr}<span class="vh">${esc(name)}</span>`;
}

/** 接入块的小标题：一张卡里有几种接入方式时，说清楚这一块是什么。 */
const BLOCK_TITLE = {
  s1: (f) => f.id === 'other-publishers' ? L('ScholarOne（Sage、Oxford、Cambridge、The BMJ、SciELO、Duke UP）',
    'ScholarOne (Sage, Oxford, Cambridge, The BMJ, SciELO, Duke UP)') : L('ScholarOne 上的期刊', 'Journals on ScholarOne'),
  web: (f) => f.id === 'other-publishers' ? L('Editorial Manager（PLOS、Cell Press、Wolters Kluwer）',
    'Editorial Manager (PLOS, Cell Press, Wolters Kluwer)') : f.id === 'other-sites' ? '' : L('Editorial Manager 上的期刊', 'Journals on Editorial Manager'),
};

function blockHtml(b, f) {
  const [kind, key] = b.split(':');
  const title = BLOCK_TITLE[kind]?.(f);
  const head = title ? `<div class="blk-title">${esc(title)}</div>` : '';
  const body =
    kind === 'cred' ? slotHtml(SLOT[key])
    : kind === 'papercept' ? `<div class="slot-head"><span class="label">PaperCept ${L('账号', 'accounts')}</span>
        <span class="grow"></span><button type="button" class="sm ghost" data-papercept aria-controls="papercept-forms">${L('填写', 'Add')}</button></div>
        <div id="papercept-forms" hidden>${slotHtml(SLOT.css)}${slotHtml(SLOT.ras)}</div>`
    : kind === 'ids' ? idSlotHtml(key)
    : kind === 'session' ? sessionHtml(key, f.id)
    : kind === 's1' ? (f.id === 'ieee' ? ieeeAdvanced() : `<div class="webs" data-s1></div>`)
    : kind === 'web' ? `<div class="webs" data-webs></div>${HOWTO[f.id === 'other-sites' ? 'other' : 'em']()}`
    : '';
  // s1 在 IEEE 卡里就是「高级」，自带标题
  return `<div class="blk" data-blk="${b}">${kind === 's1' && f.id === 'ieee' ? '' : head}${body}</div>`;
}

const orcid = { id: 'orcid', name: 'ORCID', adapters: [], blocks: [], tips: [] };
const accountRows = [...FAMILIES, orcid];
const chevron = '<svg class="chevron" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 5.75 8 10.25 12.5 5.75"/></svg>';
const conferenceNames = (names) => names.join(' · ');
/** 格子上写会议名时，悬停显示投稿系统名；OpenReview 悬停列出常见会议。 */
/** 对外「测试中」的平台：格子上不加字，悬停写全称和「测试中」。 */
const TESTING = new Set(['scicloud', 'yiigle', 'ieice', 'spie', 'oae', 'ijs', 'ame', 'cnki', 'cmsworkshops', 'qinyun', 'scholastica', 'edas']);
const tileTitle = (id, name) => id === 'openreview' ? 'ICLR · NeurIPS · ICML · TMLR' : TESTING.has(id) ? `${name} · ${L('测试中', 'in testing')}` : name;

/** 只说怎么添加的格子（ADD_GUIDES）：点开是一句添加方法。 */
const guideHtml = (id, g) => `<div class="fam guide" data-family="${id}">
  <div class="summary"><button class="platform-row" type="button" data-expand aria-expanded="false" aria-controls="details-${id}" title="${esc(tileTitle(id, g.name))}">
    <span class="platform-name">${logoHtml(logoOf(id), g.name)}</span></button></div>
  <div class="disclosure" id="details-${id}" inert><div class="body"><div class="body-content"><p class="guide-how">${esc(g.how)}</p></div></div></div>
</div>`;

function buildFamilies() {
  $('#parked').innerHTML = accountRows.map((f) => {
    const tips = f.tips.length ? `<details class="tips"><summary>${L('查不到稿件', 'Missing manuscripts')}</summary><ul>${f.tips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></details>` : '';
    const logo = logoOf(f.id, f);
    return `<div class="fam" data-family="${f.id}"${f.main ? ' data-main="1"' : ''}>
      <div class="summary">
        <button class="platform-row" type="button" data-expand aria-expanded="false" aria-controls="details-${f.id}" aria-describedby="count-${f.id} reason-${f.id}">
          <span class="platform-name">${logoHtml(logo, f.name)}</span>
          <span data-user></span>
        </button>
        <span data-reason id="reason-${f.id}"></span><span data-fix></span>
        <span data-count id="count-${f.id}"></span>${chevron}
      </div>
      <div class="disclosure" id="details-${f.id}" inert><div class="body"><div class="body-content">
        <div class="found"><button class="link" type="button" data-run>${L('立即查询', 'Check now')}</button>${f.open ? `<a data-open target="_blank">${L('打开投稿网站', 'Open website')}${ICON.external}</a>` : ''}</div>
        <div class="msg" data-msg></div>
        ${f === orcid ? '<div id="orcidBox"></div>' : f.blocks.map((b) => blockHtml(b, f)).join('')}
        <button class="link more-ways" type="button" data-more-ways hidden>${L('添加其他接入方式', 'Add another way to connect')}</button>
        ${tips}
      </div></div></div>
    </div>`;
  }).join('');
  $('#parked').insertAdjacentHTML('beforeend', `<button class="platform-row shortcut" type="button" data-papercept aria-controls="papercept-forms" title="IEEE PaperCept">
    <span class="platform-name">${conferenceNames(['ICRA', 'IROS', 'CDC', 'ACC'])}</span></button>` +
    Object.entries(ADD_GUIDES).map(([id, g]) => guideHtml(id, g)).join(''));
  $('#accountFoot').innerHTML = L('没找到？登录投稿网站后，在稿件列表页点工具栏的 mituan 图标', 'Not listed? Sign in to the submission site and click the mituan icon on your manuscript list') + ' · ' + askLine();
  const root = $('#view-accounts');
  for (const form of $$('form[data-ids]', root)) idMode(form, 'add', false);
  root.addEventListener('submit', onSubmit);
  root.addEventListener('click', onAccountClick);
  // 上一项同时收起时，当前行可能移到固定顶栏上方。只校正本次操作仍聚焦的目标。
  root.addEventListener('transitionend', (e) => {
    if (e.propertyName !== 'grid-template-rows') return;
    const card = e.target.closest('.fam.open:focus-within');
    if (!card) return;
    const focus = document.activeElement;
    if (focus.matches('[data-expand]')) revealDetails(card);
    else if (focus.matches('input')) {
      const rect = focus.getBoundingClientRect();
      if (rect.top < $('.bar').getBoundingClientRect().bottom || rect.bottom > innerHeight) focus.scrollIntoView({ block: 'center' });
    }
  });
  if (!root.moveBefore) root.addEventListener('focusout', () => {
    queueMicrotask(() => {
      if (!root.matches(':focus-within')) renderAccounts();
    });
  });
  $('#orcidBox').addEventListener('click', onOrcidClick);
  root.addEventListener('change', onFamilyChange);
  root.addEventListener('input', (e) => {
    if (e.target.form) e.target.form.dataset.open = '1';
    if (e.target.matches('[data-manual-sites]')) e.target.dataset.editing = '1';
  });
}

function showWays(card) {
  card.classList.add('all');
  $('[data-more-ways]', card).hidden = true;
}

function expand(card, open) {
  const previous = $('.fam.open');
  if (open && previous && previous !== card) expand(previous, false);
  card.classList.toggle('open', open);
  $('[data-expand]', card).setAttribute('aria-expanded', String(open));
  $('.disclosure', card).inert = !open;
  if (!open) return;
  const required = $$('.slot[data-cred]:not([data-optional])', card);
  if (!card.classList.contains('connected') && required.length === 1 && !required[0].dataset.saved) showForm(required[0]);
}

// 仅响应主动展开或旧链接。窄屏上格子多，表单可能在整屏格子下方。
function revealDetails(card) {
  const body = $('.body', card);
  const target = card.closest('#mine') ? $('.summary', card) : body;
  const top = target.getBoundingClientRect().top;
  if (top < $('.bar').getBoundingClientRect().bottom || top > innerHeight - 120) {
    target.scrollIntoView({ block: 'start' });
  }
}

function focusPlatform(card) {
  $('.summary', card).scrollIntoView({ block: 'start' });
  $('[data-expand]', card).focus({ preventScroll: true });
  revealDetails(card);
}

function showForm(slot) {
  const form = $('form[data-id]', slot);
  form.hidden = false;
  form.dataset.open = '1';
  return form;
}

function openPapercept(id = 'css') {
  const card = $('[data-family=ieee]');
  expand(card, true);
  const block = $('[data-blk=papercept]', card);
  $('#papercept-forms').hidden = false;
  $('[data-papercept]', block).hidden = true;
  const target = $(`[data-cred=${id === 'ras' ? 'ras' : 'css'}]`, block);
  for (const slot of $$('.slot', block)) if (!slot.dataset.saved) showForm(slot);
  openForm(target);
  // 窄屏或英文界面的顶栏会换行。能放下两个表单时把 IEEE 标题一起留在视口内。
  const top = $('.bar').getBoundingClientRect().bottom;
  const rowTop = $('.summary', card).getBoundingClientRect().top;
  const forms = block.getBoundingClientRect();
  scrollBy({ top: (forms.bottom - rowTop <= innerHeight - top ? rowTop : forms.top) - top, behavior: 'instant' });
}

function passwordUser(form, account) {
  const user = form.elements.username;
  user.readOnly = !!account?.accountId;
  user.value = user.readOnly ? account.username : '';
}

function openForm(slot, adding = false) {
  const form = showForm(slot);
  const account = state.creds.creds[form.dataset.id];
  if (account?.accountId) passwordUser(form, adding || account.others ? null : account);
  $('input:not([hidden], [readonly])', form).focus({ preventScroll: true });
}

function closeForm(form) {
  form.reset();
  form.elements.username.readOnly = false;
  form.dataset.open = '';
  form.hidden = true;
}

function issueText(p) {
  if (p.tabId) return L('等待验证', 'Verify sign-in');
  if (p.fix === 'password') return L('密码被拒绝', 'Password rejected');
  if (p.status === 'link-expired') return L('链接过期', 'Link expired');
  if (p.own) return L('登录过期', 'Sign-in expired');
  if (p.fix === 'open') return L('需要登录', 'Sign in needed');
  if (p.fix === 'account') return L('需要设置', 'Setup needed');
  if (p.status === 'blocked') return L('访问受限', 'Access blocked');
  if (p.status === 'parse-error') return L('读取失败', 'Read failed');
  return p.status === 'partial' ? L('部分没查到', 'Partly checked') : L('查询失败', 'Check failed');
}

function place(box, rows) {
  rows.forEach((row, i) => {
    const ref = box.children[i] || null;
    if (row === ref) return;
    if (box.moveBefore) box.moveBefore(row, ref);
    else box.insertBefore(row, ref);
  });
}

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
  if (!state) return;
  const counts = new Map();
  for (const item of prepareItems(state.items)) {
    const fam = familyOfItem(item, state);
    counts.set(fam, (counts.get(fam) || 0) + 1);
  }
  const probs = problems(state);
  const mine = [], parked = [];
  const tiles = new Map(Object.keys(ADD_GUIDES).map((id) => [id, $(`.guide[data-family="${id}"]`)]));
  const papercept = $('#view-accounts .shortcut[data-papercept]');
  const { creds } = state.creds;
  if (!creds.css && !creds.ras) tiles.set('papercept', papercept);
  else parked.push(papercept);
  renderOrcid();
  for (const fam of accountRows) {
    const card = $(`.fam[data-family="${fam.id}"]`);
    if (fam === orcid) {
      card.hidden = $('#orcidBox').hidden;
      if (card.hidden) {
        if (card.parentElement !== $('#view-accounts')) $('#view-accounts').append(card);
        continue;
      }
    }
    const count = counts.get(fam) || 0;
    const active = Object.fromEntries(fam.blocks.map((b) => [b, blockActive(b, fam)]));
    const hasCred = fam === orcid || Object.values(active).some(Boolean);
    const ejp = active['session:aip'] && ejpSession(state, fam.id);
    const adapters = new Set(fam.adapters.filter((id) => id !== 'aip'));
    if (ejp) adapters.add('aip');
    if (active.s1) adapters.add('scholarone');
    if (active.web) adapters.add('web');
    card.dataset.adapters = [...adapters].join(' ');
    const issues = probs.filter((p) => p.family === fam.id);
    if (fam === orcid && (state.orcid.rejected || state.orcid.twoFactor || !state.orcid.granted)) {
      issues.push({ level: 'action', fix: state.orcid.rejected ? 'password' : 'account' });
    }
    const issue = issues.find((p) => p.level === 'action') || issues[0];
    const connected = hasCred || !!count || !!issue;
    card.classList.toggle('connected', connected);
    if (connected) mine.push({ card, priority: !issue ? 2 : issue.level === 'action' ? 0 : 1 });
    else tiles.set(fam.id, card);

    if (fam.conferences) {
      $('.platform-name', card).textContent = connected ? fam.name : conferenceNames(fam.conferences);
      $('[data-expand]', card).title = connected ? '' : fam.name;
    } else $('[data-expand]', card).title = connected ? '' : tileTitle(fam.id, fam.name);
    $('[data-count]', card).textContent = count ? L(`${count} 篇`, `${count} paper${count === 1 ? '' : 's'}`) : '';
    const reason = $('[data-reason]', card);
    reason.classList.toggle('warn', !!issue && issue.level !== 'action');
    reason.textContent = issue ? issueText(issue) : '';
    setHtml($('[data-fix]', card), issue ? problemHtml(issue, state.adapters, 'inline') : '');
    $('[data-run]', card).hidden = !connected || !adapters.size;
    const open = $('a[data-open]', card);
    if (open) {
      const current = (fam.conferences || fam.id === 'frontiers') && fam.adapters.find((id) => active['session:' + id]);
      const url = adapterUrl(current || fam.open);
      open.href = url;
      open.hidden = url === '#';
    }
    $('.found', card).hidden = !connected && (!open || open.hidden) || fam === orcid;
    const msg = $('[data-msg]', card);
    msg.textContent = issues.filter((p) => p.fix !== 'password').map((p) => p.own || p.named
      ? [p.title, p.detail].filter(Boolean).join(L('：', ': ')) : p.detail || p.title).filter(Boolean).join(' ');
    msg.classList.toggle('bad', issue?.level === 'action');

    for (const blk of $$('.blk', card)) {
      const [kind, key] = blk.dataset.blk.split(':');
      const editing = blk.matches(':focus-within') || $('form[data-open="1"], [data-editing]', blk);
      blk.classList.toggle('unused', kind !== 'papercept' && hasCred && !active[blk.dataset.blk] && !editing);
      if (kind === 'papercept') {
        const visible = active.papercept || !!editing;
        $('#papercept-forms').hidden = !visible;
        $('[data-papercept]', blk).hidden = visible;
      } else if (kind === 'ids') renderIdSlot(blk, key);
      else if (kind === 'session') renderSession(blk, key, fam.id);
      else if (kind === 's1' && fam.id !== 'ieee') {
        blk.hidden = !active.s1;
        if (!$('form[data-open="1"]', blk)) setHtml($('[data-s1]', blk), s1SitesOf(fam).map(s1Html).join(''));
      } else if (kind === 'web') {
        const pages = pagesOf(fam);
        if (!$('form[data-open="1"]', blk)) setHtml($('[data-webs]', blk), pages.map(webHtml).join(''));
      }
    }
    $('[data-more-ways]', card).hidden = !$('.blk.unused:not([hidden])', card) || card.classList.contains('all');
    renderCredSlots(card, fam);
    const user = $('[data-user]', card);
    const s1 = active.s1 ? s1SitesOf(fam).flatMap((site) => s1CredentialIds(creds, site)) : [];
    user.title = user.textContent = $('.account-row + .account-row', card) ? '' : accountName(fam, creds, ejp?.accounts, s1);
  }

  mine.sort((a, b) => a.priority - b.priority);
  // insertBefore 会打断输入法和选区，旧浏览器等焦点离开再重新排序。
  if (!$('#mine').moveBefore && $('#view-accounts .fam:focus-within')) return;
  place($('#mine'), mine.map((x) => x.card));
  const used = new Set();
  for (const [group, ids] of Object.entries(ADD_GROUPS)) {
    const rows = ids.filter((id) => tiles.has(id)).map((id) => (used.add(id), tiles.get(id)));
    place($('#' + group), rows);
    if (rows.length < $('#' + group).children.length) parked.push(...[...$('#' + group).children].slice(rows.length));
  }
  // 不在任何分组里的（其他出版社、其他投稿网站）和已连接后用不着的快捷格收起来，留着给旧链接和焦点用
  for (const [id, el] of tiles) if (!used.has(id)) parked.push(el);
  for (const el of parked) if (el.parentElement !== $('#parked')) $('#parked').append(el);
  $('#mineBox').hidden = !mine.length;
  $('#moreBox').hidden = !used.size;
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
    ${credFormHtml('orcid', L('邮箱或 ORCID iD', 'Email or ORCID iD'), L('保存', 'Save'))}
  </div>`;
  const bad = [
    o.rejected && L('密码被拒绝，请更新', 'Password rejected; please update it'),
    o.twoFactor && L('需要验证码，无法自动登录', 'Needs a verification code; automatic sign-in is not possible'),
    !o.granted && L('允许访问 orcid.org，才能自动登录', 'Allow access to orcid.org for automatic sign-in'),
  ].filter(Boolean);
  const who = c ? `<b>${esc(c.username)}</b>` : '';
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
  if (form.dataset.open || form.matches(':focus-within')) return;
  // 还没有内容：表单就是连接的入口，一直显示；有了以后收起，点「添加」「管理」再打开
  form.hidden = n > 0;
  if (!n) idMode(form, 'add', false);
}

const badText = (t) => `<span class="bad">${esc(t)}</span>`;

function addAccount(hidden = false) {
  return `<button class="link" type="button" data-add-account${hidden ? ' hidden' : ''}>+ ${L('添加账号', 'Add account')}</button>`;
}

function accountList(ids) {
  return ids.map((id) => {
    const entry = state.creds.creds[id];
    if (!entry) return '';
    const site = id.startsWith('scholarone:') ? id.slice(11) : '';
    const journal = site.split('/').pop();
    return [entry, ...(entry.others || [])].map((c) => {
      const n = c.count;
      const [status, label] = c.rejected ? ['bad', L('密码被拒绝', 'Password rejected')]
        : c.confirmed || n ? ['ok', L('已登录过', 'Signed in before')] : ['idle', L('已保存', 'Saved')];
      return `<div class="account-row">
        <span class="account-name"><b title="${esc(c.username)}">${esc(c.username)}</b>
          ${site ? `<span class="journal-code" title="${esc(site)}">· ${esc(journal)}</span>` : ''}
        </span>
        <span class="pill ${status}" role="img" aria-label="${label}" title="${label}"></span>
        <span>${L(`${n} 篇`, `${n} paper${n === 1 ? '' : 's'}`)}</span>
        <button class="sm ghost danger" type="button" data-delete="${esc(id)}" data-account-id="${c.accountId}"
          aria-label="${L('移除', 'Remove')} ${esc(c.username)} ${esc(site)}">${L('移除', 'Remove')}</button>
      </div>`;
    }).join('');
  }).join('');
}

function renderSession(blk, id, family) {
  const name = sessionName(id, family);
  const ejp = id === 'aip' && ejpSession(state, family);
  const session = ejp || state.sessions?.[id];
  const sessionOn = ejp ? ejp.connected : !!session;
  const missing = ejp && ejp.checks.find((c) => c.status === 'need-credential')?.site;
  const site = missing || L(...SESSION_SITES[id].site);
  const journals = SESSION_SITES[id].journalFromPage ? session?.journals : ejp && sessionOn ? ejp.journals : null;
  const granted = ejp && family !== 'aip' ? !missing : !!state.granted?.[id];
  const canSave = !!SESSION_CRED[id] && (!ejp || family === 'aip' || ejp.sites.length);
  const c = canSave && (!ejp || family === 'aip') && state.creds.creds[id];
  const own = Object.entries(state.creds.creds).filter(([k]) => k.startsWith(`${id}:`) && (!ejp || ejp.accounts.includes(k)));
  const p = state.platforms[id] || {};
  // AIP 各期刊分开记被拒：通用账号只看用它的期刊
  const rejectedSites = session?.rejected || [];
  const rejected = !!c && !state.running.includes(id) && (id === 'aip' ? rejectedSites.some((x) => !state.creds.creds[`aip:${x}`]) : c.rejected || p.status === 'auth-rejected');
  // 没允许访问登录页（MDPI 的 auth.mdpi.com，0.8.1 及以前连接时没申请）：没法自动填表，也记不下你的手动登录
  const loginPermission = session?.loginPermission || LOGIN_PERMISSION[id];
  const loginBlocked = (sessionOn || !!c) && loginPermission && !state.loginGranted?.[id];
  const conn = sessionOn && !granted ? badText(L(`浏览器收回了访问 ${site} 的权限`, `The browser has withdrawn access to ${site}`))
    : journals?.length ? esc(L(`期刊：${journals.join('、')}`, `Journals: ${journals.join(', ')}`)) : '';
  const multiple = !!c?.others;
  if (id === 'emsubmit') $('[data-add-account]', blk).hidden = !c;
  const account = multiple ? accountList([id]) : c
    ? `${id === 'aip' ? L('AIP 通用账号：', 'AIP shared account: ') : ''}<b>${esc(c.username)}</b>${rejected ? ` · ${badText(L('密码被拒绝，请更新', 'Password rejected; please update it'))}` : ''}`
    : '';
  const ownLine = own.length
    ? `${L('各期刊的账号：', 'Per-journal accounts: ')}${own.map(([k, x]) => `<code>${esc(k.slice(id.length + 1))}</code> ${esc(x.username)}${rejectedSites.includes(k.slice(id.length + 1)) ? ` ${badText(L('密码被拒绝，在该期刊网站登录一次即可更新', 'Password rejected; sign in on the journal site once to update it'))}` : ''} <button class="link danger" type="button" data-delete="${esc(k)}">${L('删除', 'Delete')}</button>`).join('；')}`
    : '';
  const loginHost = loginBlocked && id !== 'aip' && new URL(loginPermission).host;
  const blockedLine = loginBlocked ? badText(id === 'aip'
    ? L('允许访问 CONNECT，才能自动登录', 'Allow access to CONNECT for automatic sign-in')
    : L(`允许访问 ${loginHost}，才能自动登录 ${name}`, `Allow access to ${loginHost} for automatic ${name} sign-in`)) : '';
  setHtml($('[data-who]', blk), [conn, account, ownLine, blockedLine, (id === 'oae' || id === 'edas') && L(...SESSION_SITES[id].connectHint)].filter(Boolean).join('<br>'));
  const acts = [];
  if (loginBlocked && granted) acts.push(`<button class="sm primary" type="button" data-login-grant="${id}">${L('允许', 'Allow')}</button>`);
  const target = missing || (family === 'pnas' ? 'www.pnascentral.org' : '');
  if (sessionOn && !granted) acts.push(`<button class="sm primary" type="button" data-session-on="${id}" data-site="${esc(target)}">${L('允许', 'Allow')}</button>`);
  if (canSave && (sessionOn || SESSION_SITES[id].directLogin) && !multiple) acts.push(c && id !== 'aip' ? `<button class="sm ghost" type="button" data-edit>${id === 'emsubmit' ? L('更新密码', 'Update password') : L('更换账号', 'Change account')}</button><button class="sm ghost danger" type="button" data-delete="${id}">${id === 'emsubmit' ? L('移除账号', 'Remove account') : L('删除账号', 'Delete account')}</button>` : `<button class="sm ghost" type="button" data-edit>${L('填写账号', 'Add account')}</button>${c ? `<button class="sm ghost danger" type="button" data-delete="${id}">${L('删除通用账号', 'Delete shared account')}</button>` : ''}`);
  if (sessionOn || !ejp || family === 'aip' || target) acts.push(sessionOn ? `<button class="sm ghost danger" type="button" data-session-off="${id}">${L('断开', 'Disconnect')}</button>` : `<button class="sm primary" type="button" data-session-on="${id}" data-site="${esc(target)}">${L('连接', 'Connect')}</button>`);
  // 只能从期刊网站发起连接的期刊，保留按需查看的操作入口。
  if (!acts.length && ejp) acts.push(`<details class="howto"><summary>${L('添加方法', 'How to add')}</summary>${esc(L(...SESSION_SITES.aip.connectHint))}</details>`);
  setHtml($('[data-acts]', blk), acts.join(''));
  const form = $('form', blk);
  const pick = form && $('select[name=site]', form);
  // eJournalPress：AIP 以外的站点只能用各期刊自己的账号，默认选还没有账号的那本
  if (pick && !form.dataset.open && !form.matches(':focus-within')) {
    const sites = ejp.sites;
    const first = sites.find(([x]) => pxpNeedsGrant(x) && !state.creds.creds[`aip:${x}`])?.[0] || '';
    const shared = family === 'aip' ? [['', L('AIP 通用账号', 'AIP shared account')]] : [];
    pick.innerHTML = [...shared, ...sites.map(([x, j]) => [x, `${j}（${x}）`])]
      .map(([v, t]) => `<option value="${esc(v)}" ${v === first ? 'selected' : ''}>${esc(t)}</option>`).join('');
  }
  if (form && !form.dataset.open && !form.matches(':focus-within')) {
    form.hidden = multiple || !rejected;
    if (!form.hidden && c.accountId) passwordUser(form, c);
  }
}

function renderCredSlots(card, fam) {
  const { creds } = state.creds;
  for (const slot of $$('.slot[data-cred]', card)) {
    const s = SLOT[slot.dataset.cred];
    const c = creds[s.cred];
    const p = state.platforms[s.adapter] || {};
    // ScholarOne 默认账号：只看用它、归在这张卡的期刊有没有被拒（各期刊分开记）
    const rejected = !state.running.includes(s.adapter) && (s.cred === 'scholarone'
      ? !!state.s1Rejected?.some((x) => !s1CredentialIds(creds, x).length && familyOfS1(x, s1Clues(state)) === fam)
      : p.status === 'auth-rejected');
    // 已保存的单刊凭据仍使用原键，不再放进「高级」。
    const journals = s.cred === 'scholarone' ? s1SitesOf(fam).flatMap((x) => s1CredentialIds(creds, x)) : [];
    const multiple = !!c?.others || journals.length > 0;
    const add = $('[data-add-account]', slot);
    if (add) add.hidden = !c && !multiple;
    slot.dataset.saved = c || multiple ? '1' : '';
    setHtml($('[data-who]', slot), multiple ? accountList([s.cred, ...journals]) : c
      ? `<b>${esc(c.username)}</b>${rejected ? ` · ${badText(L('密码被拒绝，请更新', 'Password rejected; please update it'))}` : ''}`
      : '');
    setHtml($('[data-acts]', slot), multiple ? '' : c
      ? `<button class="sm ghost" type="button" data-edit>${c.accountId ? L('更新密码', 'Update password') : L('更换', 'Change')}</button><button class="sm ghost danger" type="button" data-delete="${s.cred}">${c.exclusive != null ? L('移除', 'Remove') : L('删除', 'Delete')}</button>`
      : `<button class="sm${s.optional ? ' ghost' : ''}" type="button" data-edit>${L('填写', 'Add')}</button>`);
    // 单账号密码被拒时直接展开表单。
    const form = $('form', slot);
    if (!form.dataset.open && !form.matches(':focus-within')) {
      form.hidden = multiple || !rejected;
      if (!form.hidden && c?.accountId) passwordUser(form, c);
      if (form.elements.site) form.elements.site.hidden = !!c && !multiple;
    }
  }
  if (fam.id !== 'ieee') return;
  // 「高级」里只列 IEEE 的 ScholarOne 期刊；其他出版社的在各自的卡里
  const names = state.discovered.siteNames || {};
  const manual = state.settings.scholaroneSites;
  const all = s1SitesOf(fam);
  const ungranted = new Set(state.discovered.s1Ungranted || []);
  setHtml($('[data-sites]', card), all.length
    ? all.map((x) => `<span>${names[x] ? `${esc(names[x])} ` : ''}<code>${esc(x)}</code>${ungranted.has(x) ? ` <button class="sm" type="button" data-grant-s1="${esc(x)}">${L('允许', 'Allow')}</button>` : ''} ${familySelect('s1', x, fam)}</span>`).join('')
    : '');
  const input = $('[data-manual-sites]', card);
  if (!input.dataset.editing && document.activeElement !== input) input.value = manual.join(', ');
}

/** 出版社下拉框：网站、ScholarOne 期刊可以改到别的卡（你选的为准，之后查询不再自动改）。 */
const familySelect = (kind, site, current) =>
  `<select class="famsel" data-set-family="${kind}" data-site="${esc(site)}" aria-label="${L('出版社', 'Publisher')}" title="${L('出版社', 'Publisher')}">${FAMILY_CHOICES[kind].map((id) => `<option value="${id}"${id === current.id ? ' selected' : ''}>${esc(familyById(id).name)}</option>`).join('')}</select>`;

/** 其他出版社的 ScholarOne 期刊：一行一本，可以允许访问、改出版社；这本期刊单独记下的账号也列在这里，可以删除。 */
function s1Html(site) {
  const clues = s1Clues(state);
  const name = clues.venues[site] || state.discovered.siteNames?.[site] || site;
  const ungranted = (state.discovered.s1Ungranted || []).includes(site);
  const ids = s1CredentialIds(state.creds.creds, site);
  const row = `<div class="web" data-s1site="${esc(site)}">
    <div class="grow"><b>${esc(name)}</b><div class="small muted">ScholarOne · <code>${esc(site)}</code></div></div>
    ${ungranted ? `<button class="sm" type="button" data-grant-s1="${esc(site)}">${L('允许', 'Allow')}</button>` : ''}
    ${familySelect('s1', site, familyOfS1(site, clues))}
  </div>`;
  return !ids.length ? row : `<div class="slot">${row}
    <div class="who">${accountList(ids)}</div>${addAccount()}
    ${credFormHtml('scholarone:' + site, SLOT.scholarone.user)}</div>`;
}

function webHtml(w) {
  const code = classicPageCode(w);
  const journalX = classicJournalX(w);
  const qinyun = qinyunPage(w.url);
  const hotcrp = hotcrpPage(w);
  const id = hotcrp ? 'hotcrp:' + w.site : journalX ? 'journalx:' + w.site : ojsPage(w) ? 'ojs:' + w.site : code && emAccount(code, w.emIdentity);
  const saved = id && state.creds.creds[id];
  const multiple = !!saved?.others;
  const account = !multiple && saved;
  // 统一登录在同一张卡只列一份，单刊的站点操作仍留在原处。
  const sharedList = multiple && id === 'emsubmit' && familyOfPage(w).blocks.includes('session:emsubmit');
  const when =
    account?.rejected ? badText(L('密码被拒绝，请更新', 'Password rejected. Please update it.')) :
    !w.granted ? ''
    : hotcrp && w.status === 'expired' ? badText(L('需要登录。联合登录请在网页登录后再点扩展图标。', 'Sign in required. For federated sign-in, sign in on the web and click the extension icon again.'))
    : (journalX || ojsPage(w)) && w.status === 'expired' ? badText(L('需要登录', 'Sign in required'))
    : w.status === 'expired' && qinyun ? badText(qinyunHint())
    : w.status === 'expired' && ivyspringJournal(w.url) ? badText(ivyspringHint())
    : w.status === 'expired' ? `<span class="bad">${L('登录已过期，打开一次该页面即可恢复', 'Sign-in expired; open the page once to resume')}</span>`
    : w.status === 'error' ? `<span class="bad">${esc(loc(w.message) || L('查询失败', 'Check failed'))}</span>`
    : w.lastOkAt ? L(`${ago(w.lastOkAt)}更新`, `updated ${ago(w.lastOkAt)}`) : '';
  const n = w.count ?? 0;
  const count = w.status === 'expired' || (hotcrp && w.status !== 'ok') || ((journalX || qinyun) && w.count == null) ? '' : ' · ' + L(`${n} 篇`, `${n} manuscript${n === 1 ? '' : 's'}`);
  const row = `<div class="web" data-site="${esc(w.site)}" data-pattern="${esc(originPattern(w.url))}">
    <div class="grow"><b>${esc(w.journal)}</b><div class="small muted">${esc(w.host)}${account ? ' · <b>' + esc(account.username) + '</b>' : ''}${count}${when ? ` · ${when}` : ''}</div></div>
    ${w.granted ? '' : `<button class="sm" type="button" data-grant>${L('允许后台更新', 'Allow background updates')}</button>`}
    ${(code || journalX || hotcrp) && !multiple ? `<button class="sm ghost" type="button" data-edit>${account ? L('更新密码', 'Update password') : L('填写账号', 'Add account')}</button>` : ''}
    ${account ? `<button class="sm ghost danger" type="button" data-delete="${id}">${code ? L('移除账号', 'Remove account') : L('删除账号', 'Delete account')}</button>` : ''}
    ${familySelect('web', w.site, familyOfPage(w))}
    <a class="button sm" href="${esc(qinyun && w.status === 'expired' ? qinyun.login : w.url)}" target="_blank" rel="noopener">${L('打开', 'Open')}</a>
    <button class="sm ghost danger" type="button" data-remove-web>${L('移除', 'Remove')}</button>
  </div>`;
  if (journalX || hotcrp) return `<div class="slot">${row}${credFormHtml(id, hotcrp ? L('会议本地账号邮箱', 'Local conference account email') : L('用户名', 'Username'), L('保存', 'Save'))}</div>`;
  return !code || sharedList ? row : `<div class="slot" data-em-site="${esc(w.site)}">${row}
    ${multiple ? `<div class="who">${accountList([id])}</div>` : ''}
    ${saved ? addAccount() : ''}
    ${credFormHtml(id, w.emIdentity ? SESSION_CRED.emsubmit : L('用户名', 'Username'), L('保存', 'Save'))}</div>`;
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
  const emSite = form.closest('[data-em-site]')?.dataset.emSite;
  if (emSite) origins = emOrigins(state.web.find((w) => w.site === emSite)?.emIdentity);
  else if (hotcrpAccount(id)) origins = [originPattern('https://' + id.slice(7))];
  else if (journalXAccount(id)) origins = [originPattern('https://' + id.slice(9))];
  else if (id.startsWith('scholarone:') || (id === 'scholarone' && fd.get('site')?.trim())) {
    const site = parseS1Site(id.startsWith('scholarone:') ? id.slice(11) : fd.get('site'));
    if (!site) return toast(L('没认出投稿网址', 'Submission URL not recognised'));
    id = `scholarone:${site}`;
    origins = [s1Pattern(site)];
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
  const res = await send('ui:saveCred', { id, emSite, username: String(fd.get('username')), password: String(fd.get('password')) });
  if (!res?.ok) return toast(res?.error || L('保存失败', 'Save failed'));
  closeForm(form);
  // Wiley、MDPI、AIP、Springer Nature、ORCID 的密码要到登录过期时才用得上，现在验证不了
  toast(SESSION_CRED[id] || hotcrpAccount(id) || journalXAccount(id) || id === 'orcid' ? L('已保存', 'Saved') : L('已保存，正在验证…', 'Saved. Verifying…'));
  if (id === 'orcid' || emSite || hotcrpAccount(id) || journalXAccount(id)) return render();
}

async function saveIds(form) {
  const fam = form.dataset.ids;
  const cfg = ID_SLOTS[fam];
  const append = form.dataset.mode !== 'edit';
  const withPassword = passwordKinds.includes(fam);
  const paper = withPassword && append;
  const conference = paper && form.elements.conference;
  const text = paper ? (conference ? conference.value.trim() + ' ' : '') + form.elements.manuscriptId.value.trim() : form.elements.links.value;
  const password = paper ? form.elements.password.value : undefined;
  if (paper && !parseIds(fam, text).length) return toast(cfg.none);
  const before = append ? undefined : JSON.parse(form.dataset.before || '[]');
  let adding = append;
  if (!append) {
    // 改列表：删掉了几行，先问一句（删掉的稿件记录也会删除）
    const now = trackingKeys(fam, parseIds(fam, text));
    const old = trackingKeys(fam, parseIds(fam, before.join('\n')));
    adding = [...now].some((id) => !old.has(id));
    if (withPassword && adding) return toast(L('新增或改密码请点「添加」', 'Use Add to enter a new ID or change a password.'));
    const gone = [...old].filter((id) => !now.has(id)).length;
    if (text.trim() && !now.size) {
      // 全部没认出的编辑也走后台校验，记录 APS 错行形状，不会改列表。
      if (fam === 'aps') await send('ui:setIds', { kind: fam, text, append, before });
      return toast(cfg.none);
    }
    if (gone && !confirm(now.size
      ? L(`有 ${gone} 条删掉了：这些稿件不再追踪，记录也会删除。继续？`, `${gone} removed: those manuscripts will no longer be tracked and their records will be deleted. Continue?`)
      : L('清空后，这里的稿件都不再追踪，记录也会删除。继续？', 'Clearing stops tracking all of these manuscripts and deletes their records. Continue?'))) return;
  }
  // 单纯删除时即使撤销了网站权限，也能清掉本机的链接。
  const allowed = await askAccess((fam === 'ams' || withPassword) && adding ? platformOrigins(fam) : cfg.perm ? [cfg.perm] : []);
  if (!allowed) return toast(L('没有允许访问，没有保存', 'Access not allowed; nothing was saved'));
  const res = await send(fam === 'elsevier' ? 'ui:setElsevier' : 'ui:setIds', { kind: fam, text, password, append, before });
  if (res?.code === 'stale') return toast(L('列表已有更新，请重新打开管理后再修改。', 'List changed. Reopen Manage to edit it.'));
  if (res?.error) return toast(L('保存失败，请查看设置', 'Save failed. Check Settings.'));
  // 有认不出的行、或一条都没认出来时什么都不改
  if (!res?.ok)
    return toast(fam !== 'ams' && !withPassword && res?.bad?.length
      ? L(`这几行没有认出来，什么都没改：${res.bad.slice(0, 3).join('、')}`, `These lines weren't recognised, so nothing was changed: ${res.bad.slice(0, 3).join(', ')}`)
      : cfg.none);
  closeIds(form);
  const n = res.count;
  if (append && !paper) {
    if (!n) return toast(L('已在追踪', 'Already tracked'));
    toast(L(`已添加 ${cfg.unit(n)}，正在查询…`, `Added ${cfg.unit(n)}. Checking…`));
  } else toast(paper || n ? L('已保存，正在查询…', 'Saved. Checking…') : L('已清空，不再追踪', 'Cleared; nothing is tracked here now'));
  render();
}

async function onAccountClick(e) {
  if (e.target.closest('summary')) return;
  const t = e.target.closest('button');
  if (t?.matches('[data-papercept]')) return openPapercept();
  const card = e.target.closest('.fam');
  if (!t || !card || t.closest('#orcidBox')) return;
  if (t.matches('[data-resolve]')) {
    expand(card, true);
    showWays(card);
    const p = problems(state).find((p) => p.family === card.dataset.family && p.level === 'action');
    if (p?.fix === 'password' || card.dataset.family === 'orcid') {
      const slot = p ? $(`[data-adapter="${p.id}"], [data-session="${p.id}"]`, card) : $('[data-orcid]', card);
      const form = slot && $('form[data-id]', slot);
      if (form) {
        if (p?.site && !form.dataset.open) form.elements.site.value = state.creds.creds['aip:' + p.site] ? p.site : '';
        openForm(slot);
        slot.scrollIntoView({ block: 'center' });
        return;
      }
    }
    focusPlatform(card);
    return;
  }
  if (t.matches('[data-expand]')) {
    const open = !card.classList.contains('open');
    expand(card, open);
    if (open) revealDetails(card);
    return;
  }
  if (t.matches('[data-grant]')) {
    // 必须在点击的同一时刻请求权限；授权后后台会自动注册页面脚本并查询一次
    const row = t.closest('.web');
    const page = state.web.find((w) => w.site === row.dataset.site);
    const granted = await chrome.permissions.request({ origins: classicPageCode(page) ? emOrigins(page.emIdentity) : [row.dataset.pattern] }).catch(() => false);
    toast(granted ? L('已允许，之后会在后台自动更新', 'Allowed. It will be updated in the background.') : L('没有允许访问：只在你打开此页、点扩展图标时更新', 'Access not allowed: updates only when you open this page and click the extension icon'));
    return render();
  }
  if (t.matches('[data-remove-web]')) {
    const w = t.closest('.web');
    const name = $('b', w).textContent;
    if (confirm(L(`停止追踪「${name}」？该网站的稿件记录将一并删除。`, `Stop tracking "${name}"? Its manuscript records will also be deleted.`))) await send('ui:webRemove', { site: w.dataset.site });
    return;
  }
  if (t.matches('[data-more-ways]')) return showWays(card);
  if (t.matches('[data-run]')) {
    for (const id of (card.dataset.adapters || '').split(' ').filter(Boolean)) await send('ui:refresh', { id, family: card.dataset.family });
    toast(L('已开始查询', 'Check started'));
  } else if (t.matches('[data-edit], [data-add-account]')) {
    const slot = t.closest('.slot');
    const adding = t.matches('[data-add-account]');
    const journal = $('input[name=site]', slot);
    if (journal) journal.hidden = !adding && !!slot.dataset.saved;
    const site = slot.dataset.emSite;
    if (site && state.web.find((w) => w.site === site)?.emIdentity == null) {
      if (!await askAccess(emOrigins())) return;
      if (!(await send('ui:emAccount', { site }))?.ok) return toast(L('无法识别登录页', 'Sign-in page not recognised'));
      await render();
      const current = $(`[data-em-site="${site}"]`);
      if (current) openForm(current, adding);
    } else {
      openForm(slot, adding);
      if (adding) $('form', slot).scrollIntoView({ block: 'nearest' });
    }
  } else if (t.matches('[data-cancel]')) {
    closeForm(t.closest('form'));
    const add = $('[data-add-account]', t.closest('.slot'));
    if (add && !add.hidden) add.focus();
    if (t.closest('[data-em-site], [data-s1]')) render(false);
  }
  else if (t.matches('[data-delete]')) {
    const id = t.dataset.delete;
    const entry = state.creds.creds[id];
    const cred = t.dataset.accountId ? [entry, ...(entry?.others || [])].find((x) => x?.accountId === t.dataset.accountId) : entry;
    if (!cred) return;
    if (cred?.exclusive != null) confirmRemoval(id, cred);
    else if (confirm(L('删除此账号？之后将不再使用它自动查询。', 'Delete this account? It will no longer be used for automatic checks.'))) await send('ui:deleteCred', { id });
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
    (edit ? form.elements.links : $('input, textarea', form)).focus({ preventScroll: true });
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
    if (r?.noJournal) return toast(L(...SESSION_SITES[id].connectHint));
    if (!r?.ok) return toast(L('未能连接', 'Could not connect'));
    if (!r.checking) {
      render(); // 可能只是重新允许了访问，存储没变，不会自己重绘
      return toast(L('已连接', 'Connected'));
    }
    toast(L('已连接，正在查询…', 'Connected. Checking…'));
  } else if (t.matches('[data-login-grant]')) {
    const id = t.dataset.loginGrant;
    // 允许后由后台的 permissions.onAdded 注入页面脚本并查询
    const origin = id === 'aip' ? ejpSession(state, card.dataset.family).loginPermission : LOGIN_PERMISSION[id];
    if (!origin || !(await askAccess([origin]))) return;
    if (id === 'aip') await send('ui:refresh', { id, family: card.dataset.family });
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
    const allowed = await askAccess([...new Set(list.map(s1Pattern))]);
    const r = await send('ui:saveSettings', { patch: { scholaroneSites: list } });
    if (!r?.ok) return toast(L('保存失败', 'Save failed'));
    delete $('[data-manual-sites]', card).dataset.editing;
    toast(
      bad.length ? L(`已保存；没有认出：${bad.join('、')}`, `Saved; not recognised: ${bad.join(', ')}`)
      : allowed ? L('已保存，下次查询时生效', 'Saved. Takes effect at the next check.')
      : L('已保存，但没有允许访问部分服务器，这些期刊暂时无法查询', 'Saved, but access to some servers was not allowed, so those journals cannot be checked yet'),
    );
    render();
  }
}

// ───────── 设置 ─────────

const freqLabel = (m) => m < 60 ? L(`每 ${m} 分钟`, `Every ${m} minutes`)
  : L(`每 ${m / 60} 小时`, m === 60 ? 'Every hour' : `Every ${m / 60} hours`);
const IS_EDGE = /Edg\//.test(navigator.userAgent);

function confirmRemoval(id, cred) {
  const dialog = document.createElement('dialog');
  dialog.id = 'removeAccount';
  dialog.className = 'card';
  dialog.setAttribute('aria-labelledby', 'removeTitle');
  const n = cred.exclusive;
  dialog.innerHTML = `<form method="dialog">
    <b id="removeTitle">${L('移除账号', 'Remove account')} ${esc(cred.username)}?</b>
    ${n ? `<label class="row"><input type="checkbox" id="removePapers" checked>${L(`同时移除 ${n} 篇独有稿件`, `Also remove ${n} exclusive manuscript${n === 1 ? '' : 's'}`)}</label>` : ''}
    <div class="acts"><button class="sm" value="cancel" autofocus>${L('取消', 'Cancel')}</button>
      <button class="sm danger" value="remove">${L('移除', 'Remove')}</button></div>
  </form>`;
  dialog.onclose = async () => {
    const removePapers = $('#removePapers', dialog)?.checked ?? true;
    dialog.remove();
    if (dialog.returnValue !== 'remove') return;
    const result = await send('ui:deleteCred', { id, savedAt: cred.savedAt, accountId: cred.accountId, removePapers });
    if (!result?.ok) toast(L('移除失败，请重试', 'Could not remove account. Try again.'));
    await render();
  };
  document.body.append(dialog);
  dialog.showModal();
}

function renderSettings() {
  const removed = state?.removedItems || [];
  const box = $('#removedItems');
  box.hidden = !removed.length;
  const n = removed.length;
  setHtml(box, !n ? '' : `<summary>${L(`已移除 ${n} 篇 · 恢复`, `${n} removed · Restore`)}</summary>` +
    removed.map((it) => `<div class="set"><div class="txt">${esc([it.venue, it.manuscriptId, it.title].filter(Boolean).join(' · ') || (it.key.startsWith('emsubmit:') ? L('（无标题）', '(Untitled)') : it.key))}</div>
      <button class="sm" data-restore="${esc(it.key)}">${L('恢复', 'Restore')}</button></div>`).join(''));
  const s = state?.settings || DEFAULT_SETTINGS;
  $('#vaultWarning').hidden = !state?.vaultError;
  $('#copyMd').disabled = $('#downloadMd').disabled = !state || state.storageErrors?.includes('items');
  $('#backupExport').disabled = !!state?.vaultError;
  $('#notify').checked = s.notify;
  renderPush();
  $('#capture').checked = s.captureLogins;
  $('#reviews').checked = s.reviews;
  setHtml($('#freq'), INTERVALS.map((m) => `<option value="${m}">${freqLabel(m)}</option>`).join(''));
  $('#freq').value = String(s.interval);
  setHtml($('#theme'), ['system', 'light', 'dark'].map((v) => `<option value="${v}">${THEME_TITLE[v]}</option>`).join(''));
  $('#theme').value = currentTheme();
  setHtml($('#lang'), [['auto', L('跟随系统', 'System')], ['zh', '中文'], ['en', 'English']].map(([v, t]) => `<option value="${v}">${t}</option>`).join(''));
  $('#lang').value = currentLangPref();
  for (const paint of selects) paint();
}

async function saveSetting(patch, result) {
  const r = await send('ui:saveSettings', { patch });
  if (!r?.ok) {
    if (result) flashPush(result, L('保存失败', 'Save failed'));
    else toast(L('保存失败', 'Save failed'));
    return renderSettings();
  }
  if (state) state.settings = { ...DEFAULT_SETTINGS, ...r.settings };
  if (result) renderPush();
  else toast(L('已保存', 'Saved'));
  return true;
}

async function renderLogs() {
  const { logs = [] } = await readLocal('logs').catch(() => ({}));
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
    state = s?.items && s.ok !== false ? s : null;
    // 只替换了文件、还没重新加载扩展时，后台仍是旧代码，返回的设置会缺少新加的字段。
    if (state) state.settings = { ...DEFAULT_SETTINGS, ...state.settings };
    if (!state || state.storageErrors?.length) showReadError($('#readError'));
    else setHtml($('#readError'), '');
  }
  if (!state) {
    $('#refreshAll').classList.remove('spin');
    $('#refreshAll').disabled = false;
    $('#checked').textContent = '';
    hideManuscripts();
    renderSettings();
    if (fetch || $('#readError').childElementCount) applyFocus();
    return;
  }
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
$('#footer [data-panel="#feedback"]').addEventListener('click', (e) => {
  if (state) return;
  e.preventDefault();
  openIssue();
});
$('#picks').innerHTML = FAMILIES.filter((f) => f.main)
  .map((f) => `<button type="button" data-goto="#accounts/${f.id}">${logoHtml(f.logo, f.name)}</button>`)
  .join('');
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
  const trackingButton = e.target.closest('[data-stop], [data-restore]');
  if (trackingButton) {
    const key = trackingButton.dataset.stop || trackingButton.dataset.restore;
    const result = await send('ui:trackItem', { key, restore: !!trackingButton.dataset.restore });
    if (!result?.ok) toast(L('操作失败，请重试', 'Could not update. Try again.'));
    else if (trackingButton.dataset.stop) toast(L('已停止追踪，可在设置页最下方恢复', 'Stopped. Restore it at the bottom of Settings'), 4000);
    expanded.delete(key);
    return render();
  }
  const g = e.target.closest('[data-goto]');
  if (g) {
    if (location.hash === g.dataset.goto) route();
    else location.hash = g.dataset.goto;
  }
  const w = e.target.closest('[data-focus-tab]');
  if (w) send('ui:focusTab', { tabId: Number(w.dataset.focusTab) });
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
  if (!(await send('ui:refresh'))?.ok) {
    $('#refreshAll').classList.remove('spin');
    $('#refreshAll').disabled = false;
    return showReadError($('#readError'));
  }
  toast(L('已开始查询，结果将自动显示', 'Check started. Results will appear automatically.'));
});

$('#notify').addEventListener('change', (e) => saveSetting({ notify: e.target.checked }, $('#notifyResult')));
const pushOn = $('#pushOn'), wechatResult = $('#wechatResult');
const accessNeeded = L('需要允许访问', 'Access needed');
const testResult = (sent) => sent ? L('测试消息已发送', 'Test sent') : L('测试消息未能发送', 'Test didn’t send');
let wechatLink;

function flashPush(result, message) {
  clearTimeout(result.timer);
  result.textContent = message;
  if (message) result.timer = setTimeout(() => {
    result.textContent = '';
    renderPush();
  }, 4000);
}

function renderPush() {
  const { push: { on, key }, phones } = state?.settings || DEFAULT_SETTINGS;
  const manual = on && !key && wechatLink === 'manual';
  const waiting = on && !key && wechatLink === 'waiting';
  pushOn.disabled = !state;
  pushOn.checked = !!(on && (key || manual || waiting));
  if (on && key && !$('#view-settings').hidden && (wechatLink === 'sent' || wechatLink === 'failed')) {
    flashPush(wechatResult, wechatLink === 'sent' ? L('已绑定，测试消息已发送', 'Linked. Test message sent')
      : L('已绑定，测试消息未能发送', 'Linked, but the test didn’t send'));
    wechatLink = undefined;
    chrome.storage.session.remove('wechatLink');
  }
  $('#wechatText').textContent = waiting ? L('在新页面用微信扫码', 'Scan with WeChat on the new page') : manual ? L('未能自动绑定', 'Couldn’t link automatically') : '';
  $('#wechatCancel').hidden = !waiting && !manual;
  $('#wechatActions').hidden = !on || !key || !!wechatResult.textContent;
  $('#sendKey').hidden = !manual;

  for (const [kind, render] of Object.entries(phoneRows)) render(phones[kind]);
}

chrome.storage.session.get('wechatLink').then((data) => {
  wechatLink = data.wechatLink;
  renderPush();
});
pushOn.addEventListener('change', async () => {
  flashPush(wechatResult, '');
  if (!pushOn.checked || state.settings.push.key) return saveSetting({ push: { on: pushOn.checked } }, wechatResult);
  const granted = await chrome.permissions.request({ origins: ['https://sct.ftqq.com/*', 'https://sctapi.ftqq.com/*'] }).catch(() => false);
  if (!granted) {
    flashPush(wechatResult, accessNeeded);
    return renderPush();
  }
  await send('ui:linkWeChat');
});
const unlinkPush = () => saveSetting({ push: { on: false, key: '' } }, wechatResult);
$('#wechatCancel button').textContent = L('取消', 'Cancel');
$('#wechatCancel button').addEventListener('click', unlinkPush);
$('#sendKey').addEventListener('paste', (e) => {
  e.preventDefault();
  const key = e.clipboardData.getData('text').trim();
  if (/^SCT\S+$/.test(key)) send('ui:linkWeChat', { key });
});
$('#unlinkPush').textContent = L('解除绑定', 'Unlink');
$('#unlinkPush').addEventListener('click', unlinkPush);
$('#testLinked').textContent = L('发送测试', 'Send test');
$('#testLinked').addEventListener('click', async (e) => {
  const { push } = state.settings;
  e.target.disabled = true;
  const sent = await sendWeChatTest(push);
  e.target.disabled = false;
  if (pushOn.checked && state?.settings.push.key === push.key) {
    flashPush(wechatResult, testResult(sent));
    renderPush();
  }
});

const phoneRows = {};
const guides = {
  bark: {
    service: 'Bark',
    hint: L('扫码安装 Bark，把 App 首页的推送地址用微信发到电脑，粘贴到这里', 'Scan to install Bark, send the push address on its home screen to this computer (e.g. by WeChat), and paste it here'),
    read: barkKey, error: L('没有找到 Bark 地址', 'No Bark address found'),
  },
  ntfy: {
    service: 'ntfy',
    hint: L('在 ntfy App 点 +，填入下面的订阅名（可扫码复制），然后点', 'In the ntfy app, tap + and enter the topic below (or scan to copy it), then click'),
  },
};

for (const [kind, { service, hint, read, error }] of Object.entries(guides)) {
  const name = loc(PHONE_NAMES[kind]);
  const row = document.createElement('div');
  row.className = 'set push-row';
  row.innerHTML = `
    <div class="txt">
      <div class="push-title">
        <b>${name}</b>
        <button class="link" aria-label="${L('关于', 'About ')}${name}" aria-describedby="${kind}Tip">ⓘ</button>
        <div class="push-tip" id="${kind}Tip" role="tooltip">${service}</div>
      </div>
      <div class="small muted" id="${kind}Status" aria-live="polite">
        <span class="push-result"></span>
        <button class="link cancel" hidden>${L('取消', 'Cancel')}</button>
        <span class="push-actions" hidden><button class="link test">${L('发送测试', 'Send test')}</button> · <button class="link unlink">${L('解除绑定', 'Unlink')}</button></span>
      </div>
    </div>
    <label class="switch"><input type="checkbox" id="${kind}On" aria-label="${name}" aria-describedby="${kind}Status" disabled><i></i></label>
    <div class="push-guide small" hidden></div>`;
  $('#pushList').append(row);
  const toggle = $('.switch input', row), result = $('.push-result', row), guide = $('.push-guide', row);
  const cancel = $('.cancel', row), actions = $('.push-actions', row), test = $('.test', row);
  const save = (channel) => saveSetting({ phones: { [kind]: channel } }, result);
  let retrying = false;

  phoneRows[kind] = (channel) => {
    if (channel?.key) guide.hidden = true;
    toggle.disabled = !state;
    toggle.checked = (!guide.hidden && !retrying) || !!channel?.on;
    cancel.hidden = guide.hidden;
    actions.hidden = !channel?.on || !!result.textContent;
  };

  async function testChannel(setup) {
    const channel = state.settings.phones[kind];
    test.disabled = true;
    const { sent, invalidAddress } = await sendPushResult({ kind, ...channel }, L('测试推送', 'Test push'), BRAND.name);
    test.disabled = false;
    if (toggle.checked && state?.settings.phones[kind]?.key === channel.key) {
      if (setup && invalidAddress) {
        if (await save({ on: false, key: '' })) start(loc(invalidAddress));
        return;
      }
      flashPush(result, setup && sent ? L('已设置，测试消息已发送', 'Set up. Test sent') : testResult(sent));
      renderPush();
    }
  }

  async function finish(key) {
    if (await save({ on: true, key })) {
      guide.replaceChildren();
      await testChannel(true);
    }
  }

  function start(retryHint) {
    retrying = !!retryHint;
    const topic = kind === 'ntfy' ? ntfyTopic() : '';
    // ntfy App 没有扫码入口，相机和微信扫出 ntfy:// 也打不开订阅；二维码只放订阅名，手机扫出来即可复制。
    const qr = topic || (kind === 'bark' ? 'https://apps.apple.com/app/id1403753865' : '');
    guide.innerHTML = (qr ? qrSvg(qr) : '') + (topic
      ? `<div>${hint} <button class="link done">${L('完成', 'Done')}</button><code>${topic}</code></div>`
      : `<div><span aria-live="polite" id="${kind}Hint">${retryHint || hint}</span><input type="password" autocomplete="off" aria-label="${name}" aria-describedby="${kind}Hint"></div>`);
    guide.hidden = false;
    renderPush();
    if (topic) {
      $('.done', guide).onclick = () => finish(topic);
    } else {
      const input = $('input', guide);
      input.focus();
      input.onpaste = (e) => {
        e.preventDefault();
        const key = read(e.clipboardData.getData('text'));
        if (key) finish(key);
        else $('span', guide).textContent = error;
      };
    }
  }

  function closeGuide() {
    guide.hidden = true;
    guide.replaceChildren();
    renderPush();
  }
  toggle.onchange = async () => {
    flashPush(result, '');
    const channel = state.settings.phones[kind];
    if (channel?.key) return save({ ...channel, on: toggle.checked });
    if (!toggle.checked) return closeGuide();
    const granted = await chrome.permissions.request(pushPermission(kind)).catch(() => false);
    if (granted) return start();
    flashPush(result, accessNeeded);
    renderPush();
  };
  cancel.onclick = closeGuide;
  test.onclick = () => testChannel(false);
  $('.unlink', row).onclick = () => save({ on: false, key: '' });
}
$('#capture').addEventListener('change', (e) => saveSetting({ captureLogins: e.target.checked }));
$('#reviews').addEventListener('change', (e) => saveSetting({ reviews: e.target.checked }));
const selects = ['#freq', '#theme', '#lang'].map((id) => dressSelect($(id)));
$('#freq').addEventListener('change', (e) => saveSetting({ interval: Number(e.target.value) }));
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
  if (state?.vaultError && !confirm(L('本机账号库无法读取。用此备份替换账号库？', 'Replace the unreadable account vault with this backup?'))) return;
  const r = await send('ui:importBackup', { text: backupText, password: password.value, replace: !!state?.vaultError });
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
  const data = await readLocal('receipts').catch(() => ({}));
  $('#receipts').hidden = !data.receipts?.length;
};
refreshReceipts();
chrome.storage.onChanged.addListener((changes) => { if (changes.receipts) refreshReceipts(); });
$('#clearAll').addEventListener('click', async () => {
  if (!confirm(L('确定删除本机保存的全部账号、稿件记录和日志？此操作不能撤销。', 'Delete all accounts, manuscript records and logs stored on this device? This cannot be undone.'))) return;
  $('#clearAll').disabled = true;
  try {
    // 正常时让后台中止查询、关闭标签页、收回权限。读失败时绕过消息和可能已挂起的写队列。
    if (state && !state.storageErrors?.length && !state.vaultError && (await send('ui:clearAll'))?.ok) return;
    await withTimeout(Promise.all([
      chrome.storage.local.clear(), chrome.storage.session.clear(), deleteVaultDatabase(),
    ]), 6000);
    chrome.runtime.reload();
  } catch {
    toast(L('没有清除完，请再点一次', "Couldn't clear everything; try again"));
  } finally {
    $('#clearAll').disabled = false;
  }
});

/** 语言偏好以本页的 localStorage 为准（theme.js 绘制前读它），同步给后台用于通知。 */
const syncLangSetting = () => send('ui:saveSettings', { patch: { lang: currentLangPref() } });

let timer, logTimer;
chrome.storage.onChanged.addListener((changes) => {
  if (changes.wechatLink) {
    wechatLink = changes.wechatLink.newValue;
    return renderPush();
  }
  if (state && changes.settings?.newValue?.push) {
    state.settings = changes.settings.newValue;
    renderPush();
  }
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

route();
render().then(() => {
  if (state && !state.storageErrors?.includes('settings') && (state.settings.lang || 'auto') !== currentLangPref()) syncLangSetting();
});

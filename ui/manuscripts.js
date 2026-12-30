// 稿件筛选、问题提示、展开详情与手动结束。
import { $, $$, L, esc, send, toast, setHtml, watchUnread, problemHtml, ICON, STAGES, stageOf, fmtDate, workId,
  prepareItems, isActive, groupByJournal, FILTERS, ENDED_FILTERS, problems, msRow, canNotify,
  journalList, cleanStatus, peopleText, reviewText, reviewChange, elsevierCNHint, onlyElsevierCN, hasConnection } from './common.js';
import { state } from './panel.js';
import { mountAsk } from './rate.js';
import { openReport } from './feedback.js';
import { END_CHOICES, stageSource } from '../lib/normalize.js';

let filter = 'active';
let endedFilter = 'all';
const selectedFilter = () => filter === 'ended' ? ENDED_FILTERS[endedFilter] : FILTERS[filter];
const expanded = new Set();
const seenThisVisit = new Set(); // 打开面板时还没看过的稿件，这次浏览期间一直标"新"

export function showAll() {
  filter = 'all';
}

export function focusManuscript(key) {
  const it = prepareItems(state.items).find((i) => i.key === key);
  if (!it) return;
  if (!selectedFilter().test(it)) filter = isActive(it) ? 'active' : 'all';
  expanded.add(it.key);
  renderManuscripts();
  const row = $(`.ms[data-key="${CSS.escape(it.key)}"]`);
  row?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  row?.classList.add('flash');
}

function renderAlerts(list) {
  const warning = (title, detail, family) =>
    `<div class="banner warn"><span class="ico">i</span><div class="grow"><b>${esc(title)}</b><div class="small">${esc(detail)}</div></div><button class="sm ghost" data-goto="#accounts/${esc(family)}">${L('查看', 'View')}</button></div>`;
  const action = list.filter((p) => p.level === 'action');
  const warn = list.filter((p) => p.level === 'warn' && !p.own);
  let html = action.map((p) => problemHtml(p, state.adapters, 'goto')).join('');
  // 其他投稿网站、AIP 期刊的登录过期：不会自己恢复，单独说明怎么办
  html += list
    .filter((p) => p.own && p.level === 'warn')
    .map((p) => warning(p.title, p.detail, p.family))
    .join('');
  // 被拦截、读不出列表的：写出怎么办；其余（网络、服务器出错）会自己恢复
  const told = warn.find((w) => (w.status === 'blocked' || w.status === 'parse-error') && w.detail);
  if (warn.length)
    html += warning(warn.map((w) => w.title).join(L('；', '; ')),
      told ? told.detail : L('稍后自动重试。', 'Will retry automatically.'), warn[0].family);
  if (state.vaultError) html += `<div class="banner"><div class="grow">${L('账号读取失败，请重新加载或从备份恢复。', 'Couldn’t read saved accounts. Reload or restore a backup.')}</div><button data-goto="#settings">${L('设置', 'Settings')}</button></div>`;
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
    ${it.platform === 'elsevierCN' ? `<div class="small muted">${elsevierCNHint()}</div>` : ''}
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

export function hideManuscripts() {
  $('#dash').hidden = $('#onboard').hidden = true;
  setHtml($('#alerts'), '');
  setHtml($('#journals'), '');
}

export function renderManuscripts() {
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
        ? state.running.length ? L('正在查询稿件…', 'Checking manuscripts…') : onlyElsevierCN(state) ? elsevierCNHint() : L('尚未查到稿件，点「立即查询」重试', 'No manuscripts found. Click Check now to try again.')
        : { active: L('没有进行中的稿件', 'No manuscripts in progress'), revision: L('没有需要修改的稿件', 'No manuscripts awaiting revision'), ended: L('还没有结束的稿件', 'No ended manuscripts yet'), all: '' }[filter];
    setHtml($('#journals'), `<div class="card empty">${esc(why)}</div>`);
    return;
  }
  setHtml($('#journals'), journalList(groupByJournal(items), (it) => {
    const open = expanded.has(it.key);
    return msRow(it, { interactive: true, expanded: open }) + (open ? detailHtml(it) : '');
  }));
  observeList(state.items);
}

function toggleRow(row) {
  const key = row.dataset.key;
  if (expanded.has(key)) expanded.delete(key);
  else expanded.add(key);
  renderManuscripts();
}

export function initManuscripts(render) {
  $('#searchIcon').outerHTML = ICON.search;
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
    const row = e.target.closest('.ms[data-key]');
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
}

// 账号页的连接状态、网站与账号操作。原有输入框在刷新期间保留。
import { $, $$, L, loc, esc, send, toast, setHtml, ago, deferredHtml, problemHtml, prepareItems, problems, familyOfItem,
  elsevierCNHint, usedElsevierCN, familyOfPage, familyOfS1, familyById, s1Clues, FAMILY_CHOICES, accountName, ejpSession, ADD_GROUPS, ADD_GUIDES } from './common.js';
import { state, pauseButton, pausedText } from './panel.js';
import { checkUnit, isPaused } from '../lib/pause.js';
import { openReport } from './feedback.js';
import { buildFamilies, SLOT, ID_SLOTS, SESSION_CRED, accountRows, orcid, credFormHtml, sessionName, addAccount,
  tileTitle, closeIds, idMode, slotHead } from './account-forms.js';
import { hotcrpPage, hotcrpAccount } from '../lib/hotcrp.js';
import { ejpHome, ejpFamily } from '../lib/ejp.js';
import { s1CredentialIds } from '../lib/vault.js';
import { parseIds, passwordKinds, trackingKeys } from '../lib/tracking.js';
import { classicPageCode, emAccount, emOrigins } from '../lib/em-login.js';
import { originPattern } from '../lib/scan.js';
import { classicJournalX, journalX3Desktop, journalXAccount, journalXRoot } from '../lib/journalx.js';
import { qinyunHint, qinyunPage } from '../lib/qinyun.js';
import { ojsPage } from '../lib/ojs.js';
import { pageOnlyHint, ELSEVIER_CN_QUERY, parseS1Site, s1Url, s1Pattern, SESSION_SITES, LOGIN_PERMISSION, platformOrigins, connectionOrigins, pxpNeedsGrant, pxpPattern, ORCID_PERMISSION, ivyspringJournal, ivyspringHint } from '../lib/hosts.js';

const idCount = (fam) => (fam === 'elsevier' ? state.creds.elsevierCount : state.creds.trackCounts?.[fam]) || 0;
const adapterUrl = (id) => state.adapters.find((a) => a.id === id)?.openUrl || '#';

export function focusAccount(id) {
  const site = id.startsWith('ieee/s1/') && parseS1Site(id.slice(8));
  if (site) id = 'ieee';
  if (['conferences', 'more'].includes(id)) {
    // 首次引导的「会议」：会议组第一格；「更多平台」：出版社组里 12 家主要出版社之后的第一格
    const tiles = $$(`#${id === 'more' ? 'publishers' : 'conferences'} .platform-row`);
    const target = id === 'more' ? tiles.find((el) => !el.closest('.fam')?.dataset.main) : tiles[0];
    target?.scrollIntoView({ block: 'center' });
    target?.focus({ preventScroll: true });
    return;
  }
  // 通知、书签里的旧卡片 id（如 #accounts/snapp）也能定位。
  const family = familyById(id)?.id || 'ieee';
  if (['papercept', 'css', 'ras'].includes(id)) return openPapercept(id);
  const card = $(`.fam[data-family="${CSS.escape(family)}"]`);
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
  if (site) {
    const slot = $('[data-cred=scholarone]', card);
    const form = $('form', slot);
    if (!editingForm(form)) {
      openForm(slot, true);
      form.elements.site.hidden = false;
      form.elements.site.value = site;
    }
    form.scrollIntoView({ block: 'center' });
    form.elements.username.focus({ preventScroll: true });
    return;
  }
  focusPlatform(card);
}

export function initAccounts(render) {
  buildFamilies();
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-support]')) {
      e.preventDefault();
      openReport({ state, category: 'support', context: { from: 'dashboard' } });
    }
  });
  const root = $('#view-accounts');
  root.addEventListener('submit', (e) => onSubmit(e, render));
  root.addEventListener('click', (e) => onAccountClick(e, render));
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
  root.addEventListener('change', (e) => onFamilyChange(e, render));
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

const editingForm = (form) => form.dataset.open || form.matches(':focus-within');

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

function openForm(slot, adding = false, accountId) {
  const form = showForm(slot);
  const account = state.creds.creds[form.dataset.id];
  if (account?.accountId) {
    const selected = account.others ? [account, ...account.others].find(c => c.accountId === accountId) : account;
    passwordUser(form, adding ? null : selected);
  }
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
  if (p.status === 'expired') return L('登录过期', 'Sign-in expired');
  if (p.status === 'author-role') return L('需切回 Author', 'Switch to Author');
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
  if (kind === 'manual') return usedElsevierCN(state) || Object.values(state.items).some(it => it.platform === key);
  if (kind === 'ids') return idCount(key) > 0;
  if (b === 'session:aip') return ejpSession(state, f.id).connected;
  if (kind === 'session') return !!state.sessions?.[key] || !!creds[key];
  if (kind === 's1') return s1SitesOf(f).length > 0;
  if (kind === 'web') return pagesOf(f).length > 0;
  return false;
}

export function renderAccounts() {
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
    const adapters = new Set(fam.adapters.filter((id) => id !== 'aip' && id !== 'elsevierCN'));
    if (active['manual:elsevierCN'] && !active['ids:elsevier'] && !active['session:emsubmit']) adapters.clear();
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
      $('.platform-name', card).textContent = connected ? fam.name : fam.conferences.join(' · ');
      $('[data-expand]', card).title = connected ? '' : fam.name;
    } else $('[data-expand]', card).title = connected ? '' : tileTitle(fam.id, fam.name);
    $('[data-count]', card).textContent = count ? L(`${count} 篇`, `${count} paper${count === 1 ? '' : 's'}`) : '';
    const reason = $('[data-reason]', card);
    reason.classList.toggle('warn', !!issue && issue.level !== 'action');
    reason.textContent = issue ? issueText(issue) : '';
    setHtml($('[data-fix]', card), issue ? problemHtml(issue, state.adapters, 'inline') : '');
    const open = $('a[data-open]', card);
    if (open) {
      const current = (fam.conferences || fam.id === 'frontiers') && fam.adapters.find((id) => active['session:' + id]);
      const url = adapterUrl(current || fam.open);
      open.href = url;
      open.hidden = url === '#' || (active['manual:elsevierCN'] && !adapters.size);
    }
    $('.found', card).hidden = !connected && (!open || open.hidden) || fam === orcid;
    if ('s1' in active) setHtml($('[data-deferred]', card), active.s1 ? deferredHtml(state, s1SitesOf(fam)) : '');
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
      } else if (kind === 'manual') {
        const granted = state.granted?.[key];
        $('[data-who]', blk).textContent = elsevierCNHint();
        setHtml($('[data-acts]', blk), `<button class="sm primary" type="button" data-cn-query>${granted
          ? L('打开查询页', 'Open query page') : L('允许并打开查询页', 'Allow and open query page')}</button>`
          + (granted ? `<button class="sm ghost" type="button" data-cn-off>${L('停止读取', 'Stop reading')}</button>` : ''));
      } else if (kind === 'ids') renderIdSlot(blk, key);
      else if (kind === 'session') renderSession(blk, key, fam.id);
      else if (kind === 's1' && fam.id !== 'ieee') {
        blk.hidden = !active.s1;
        if (!$('form[data-open="1"]', blk)) setHtml($('[data-s1]', blk), s1SitesOf(fam).map(s1Html).join(''));
      } else if (kind === 'web') {
        const pages = pagesOf(fam);
        if (!$('form[data-open="1"]', blk)) {
          // Elsevier 已有统一账号区，其他出版社也要能在原卡片管理旧账号，每张卡只列一次。
          const shared = !fam.blocks.includes('session:emsubmit') && creds.emsubmit && pages.find(identityPage);
          setHtml($('[data-webs]', blk), (shared ? emIdentityHtml(shared, creds.emsubmit) : '') + pages.map(webHtml).join(''));
        }
      }
    }
    $('[data-more-ways]', card).hidden = !$('.blk.unused:not([hidden])', card) || card.classList.contains('all');
    renderCredSlots(card, fam);
    const allPaused = !!$('[data-resume]', card) && !$('[data-pause]:not([data-resume])', card);
    $('[data-run]', card).hidden = !connected || !adapters.size || allPaused;
    reason.classList.toggle('paused', allPaused && !issue);
    if (allPaused && !issue) reason.textContent = pausedText();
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
    ${slotHead(L('ORCID 账号', 'ORCID account'))}
    ${credFormHtml('orcid', L('邮箱或 ORCID iD', 'Email or ORCID iD'), L('保存', 'Save'))}
  </div>`;
  const bad = [
    o.rejected && L('密码被拒绝，请更新', 'Password rejected. Update your password.'),
    o.twoFactor && L('需要验证码，请在网站上登录', 'Verification code required. Sign in on the website.'),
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
  if (!editingForm(form)) form.hidden = !o.rejected;
}

function renderIdSlot(blk, kind) {
  const c = ID_SLOTS[kind];
  const n = idCount(kind);
  const form = $('form[data-ids]', blk);
  $('[data-who]', blk).innerHTML = n ? c.count(n) : '';
  setHtml($('[data-acts]', blk), n ? pauseButton(kind) + `<button class="sm ghost" type="button" data-ids-add>${L('添加', 'Add')}</button><button class="sm ghost" type="button" data-ids-edit>${L('管理', 'Manage')}</button>` : '');
  if (editingForm(form)) return;
  // 还没有内容：表单就是连接的入口，一直显示；有了以后收起，点「添加」「管理」再打开
  form.hidden = n > 0;
  if (!n) idMode(form, 'add', false);
}

function accountText(c, rejected) {
  const message = rejected ? ' · ' + badText(L('密码被拒绝，请更新', 'Password rejected. Update your password.')) : '';
  return `<b>${esc(c.username)}</b>${message}`;
}

const badText = (t) => `<span class="bad">${esc(t)}</span>`;

function authorSessions(site) {
  return (state.s1Sessions?.[site] || []).map(c => {
    const label = c.expired ? L('重新登录', 'Sign in again') : L('打开作者中心', 'Open Author Center');
    return `<div class="account-row author-session">
      <span class="account-name"><b>${esc(c.username)}</b><span class="journal-code">· ${esc(site)}</span></span>
      <a href="${esc(s1Url(site))}" target="_blank" rel="noopener noreferrer">${label}</a>
      <span>${L(`${c.count} 篇`, `${c.count} paper${c.count === 1 ? '' : 's'}`)}</span>
      <button class="sm ghost danger" type="button" data-delete="scholarone:${esc(site)}" data-account-id="${esc(c.accountId)}">${L('移除', 'Remove')}</button>
    </div>`;
  }).join('');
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
      const remove = `<button class="sm ghost danger" type="button" data-delete="${esc(id)}" data-account-id="${c.accountId}"
        aria-label="${L('移除', 'Remove')} ${esc(c.username)} ${esc(site)}">${L('移除', 'Remove')}</button>`;
      return `<div class="account-row">
        <span class="account-name"><b title="${esc(c.username)}">${esc(c.username)}</b>
          ${site ? `<span class="journal-code" title="${esc(site)}">· ${esc(journal)}</span>` : ''}
        </span>
        <span class="pill ${status}" role="img" aria-label="${label}" title="${label}"></span>
        <span>${L(`${n} 篇`, `${n} paper${n === 1 ? '' : 's'}`)}</span>
        ${id === 'emsubmit' ? `<span><button class="sm ghost" type="button" data-edit="${c.accountId}">${L('更新密码', 'Update password')}</button> ${remove}</span>` : remove}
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
  const journals = sessionOn && session.sites?.map(([site, journal]) =>
    `<span class="row"><span>${esc(journal)}</span>${pauseButton(checkUnit(id, site))}</span>`).join('');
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
  const conn = sessionOn && !granted ? badText(L(`浏览器收回了访问 ${site} 的权限`, `The browser has withdrawn access to ${site}`)) : '';
  const multiple = !!c?.others;
  if (id === 'emsubmit') $('[data-add-account]', blk).hidden = !c;
  const account = multiple ? accountList([id]) : c
    ? `${id === 'aip' ? L('AIP 通用账号：', 'AIP shared account: ') : ''}${accountText(c, rejected)}`
    : '';
  const rejectedHint = id === 'manuscriptmanager' ? L('请在期刊网站重新登录', 'Sign in again on the journal site.')
    : L('密码被拒绝，请在期刊网站重新登录', 'Password rejected. Sign in again on the journal site.');
  const ownLine = own.length
    ? `${L('各期刊的账号：', 'Per-journal accounts: ')}${own.map(([k, x]) => `<code>${esc(k.slice(id.length + 1))}</code> ${esc(x.username)}${rejectedSites.includes(k.slice(id.length + 1)) ? ` ${badText(rejectedHint)}` : ''} <button class="link danger" type="button" data-delete="${esc(k)}">${L('删除', 'Delete')}</button>`).join(L('；', '; '))}`
    : '';
  const loginHost = loginBlocked && id !== 'aip' && new URL(loginPermission).host;
  const blockedLine = loginBlocked ? badText(id === 'aip'
    ? L('允许访问 CONNECT，才能自动登录', 'Allow access to CONNECT for automatic sign-in')
    : L(`允许访问 ${loginHost}，才能自动登录 ${name}`, `Allow access to ${loginHost} for automatic ${name} sign-in`)) : '';
  setHtml($('[data-who]', blk), [conn, journals, account, ownLine, blockedLine, (id === 'oae' || id === 'edas') && L(...SESSION_SITES[id].connectHint)].filter(Boolean).join('<br>'));
  const acts = [];
  if (sessionOn && checkUnit(id)) acts.push(pauseButton(id));
  if (loginBlocked && granted) acts.push(`<button class="sm primary" type="button" data-login-grant="${id}">${L('允许', 'Allow')}</button>`);
  const target = missing || (family === 'pnas' ? 'www.pnascentral.org' : '');
  if (sessionOn && !granted) acts.push(`<button class="sm primary" type="button" data-session-on="${id}" data-site="${esc(target)}">${L('允许', 'Allow')}</button>`);
  if (id === 'emsubmit' && c) acts.push(emIdentityActions(c));
  else if (canSave && (sessionOn || SESSION_SITES[id].directLogin) && !multiple) acts.push(c && id !== 'aip' ? `<button class="sm ghost" type="button" data-edit>${L('更换账号', 'Change account')}</button><button class="sm ghost danger" type="button" data-delete="${id}">${L('删除账号', 'Delete account')}</button>` : `<button class="sm ghost" type="button" data-edit>${L('填写账号', 'Add account')}</button>${c ? `<button class="sm ghost danger" type="button" data-delete="${id}">${L('删除通用账号', 'Delete shared account')}</button>` : ''}`);
  if (sessionOn || !ejp || family === 'aip' || target) acts.push(sessionOn ? `<button class="sm ghost danger" type="button" data-session-off="${id}">${L('断开', 'Disconnect')}</button>` : `<button class="sm primary" type="button" data-session-on="${id}" data-site="${esc(target)}">${L('连接', 'Connect')}</button>`);
  // 只能从期刊网站发起连接的期刊，保留按需查看的操作入口。
  if (!acts.length && ejp) acts.push(`<details class="howto"><summary>${L('添加方法', 'How to add')}</summary>${esc(L(...SESSION_SITES.aip.connectHint))}</details>`);
  setHtml($('[data-acts]', blk), acts.join(''));
  const form = $('form', blk);
  if (!form || editingForm(form)) return;
  const pick = $('select[name=site]', form);
  // 各刊独立账号默认选还没保存账号的期刊，只有 AIP 可以填通用账号。
  if (pick) {
    const sites = session?.sites || [];
    const first = sites.find(([x]) => (!ejp || pxpNeedsGrant(x)) && !state.creds.creds[`${id}:${x}`])?.[0] || '';
    const shared = family === 'aip' ? [['', L('AIP 通用账号', 'AIP shared account')]] : [];
    pick.innerHTML = [...shared, ...sites.map(([x, j]) => [x, `${j}（${x}）`])]
      .map(([v, t]) => `<option value="${esc(v)}" ${v === first ? 'selected' : ''}>${esc(t)}</option>`).join('');
  }
  form.hidden = multiple || !rejected;
  if (!form.hidden && c.accountId) passwordUser(form, c);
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
    const sessions = s.cred === 'scholarone' ? s1SitesOf(fam).map(authorSessions).join('') : '';
    const multiple = !!c?.others || journals.length > 0 || !!sessions;
    const add = $('[data-add-account]', slot);
    if (add) add.hidden = !c && !multiple;
    slot.dataset.saved = c || multiple ? '1' : '';
    setHtml($('[data-who]', slot), multiple ? accountList([s.cred, ...journals]) + sessions : c
      ? accountText(c, rejected)
      : '');
    const pause = c || (['rex', 'tcct'].includes(s.adapter) && p.status === 'ok') ? pauseButton(checkUnit(s.adapter)) : '';
    setHtml($('[data-acts]', slot), pause + (multiple ? '' : c
      ? `<button class="sm ghost" type="button" data-edit>${c.accountId ? L('更新密码', 'Update password') : L('更换', 'Change')}</button><button class="sm ghost danger" type="button" data-delete="${s.cred}">${c.exclusive != null ? L('移除', 'Remove') : L('删除', 'Delete')}</button>`
      : `<button class="sm${s.optional ? ' ghost' : ''}" type="button" data-edit>${L('填写', 'Add')}</button>`));
    // 单账号密码被拒时直接展开表单。
    const form = $('form', slot);
    if (!editingForm(form)) {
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
    ? all.map((x) => `<span>${names[x] ? `${esc(names[x])} ` : ''}<code>${esc(x)}</code>${ungranted.has(x) ? ` <button class="sm" type="button" data-grant-s1="${esc(x)}">${L('允许', 'Allow')}</button>` : ''} ${pauseButton(checkUnit('scholarone', x))} ${familySelect('s1', x, fam)}</span>`).join('')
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
    ${pauseButton(checkUnit('scholarone', site))}
    ${familySelect('s1', site, familyOfS1(site, clues))}
  </div>`;
  const sessions = authorSessions(site);
  return !ids.length && !sessions ? row : `<div class="slot">${row}
    <div class="who">${accountList(ids)}${sessions}</div>${addAccount()}
    ${credFormHtml('scholarone:' + site, SLOT.scholarone.user)}</div>`;
}

const identityPage = w => w.emIdentity === true && classicPageCode(w);

function emIdentityActions(c) {
  return c.others ? '' : `<button class="sm ghost" type="button" data-edit>${L('更新密码', 'Update password')}</button>
    <button class="sm ghost danger" type="button" data-delete="emsubmit">${L('移除账号', 'Remove account')}</button>`;
}

function emIdentityHtml(page, c) {
  return `<div class="slot" data-em-identity="${esc(page.site)}">
    <div class="slot-head"><span class="label">${L('EM 统一账号', 'EM Identity account')}</span>
      <span class="grow"></span><span class="row">${emIdentityActions(c)}</span></div>
    <div class="who">${c.others ? accountList(['emsubmit']) : accountText(c, c.rejected)}</div>
    ${addAccount()}${credFormHtml('emsubmit', SESSION_CRED.emsubmit, L('保存', 'Save'))}</div>`;
}

function webHtml(w) {
  const code = classicPageCode(w);
  const journalX = classicJournalX(w);
  const journalX3 = journalX3Desktop(w);
  const qinyun = qinyunPage(w.url);
  const ojs = ojsPage(w);
  const hotcrp = hotcrpPage(w);
  const id = hotcrp ? 'hotcrp:' + w.site : journalX ? 'journalx:' + w.site : ojs ? 'ojs:' + w.site : code && emAccount(code);
  const saved = id && state.creds.creds[id];
  const multiple = !!saved?.others;
  const account = !multiple && saved;
  const authorStale = code && (w.status === 'expired' || w.status === 'author-role');
  const when =
    w.pageOnly ? pageOnlyHint() :
    isPaused(state.settings, 'web', w.site) ? pausedText() :
    account?.rejected ? badText(L('密码被拒绝，请更新', 'Password rejected. Update your password.')) :
    !w.granted ? ''
    : hotcrp && w.status === 'expired' ? badText(L('需要登录。联合登录请在网页登录后再点扩展图标。', 'Sign in required. For federated sign-in, sign in on the web and click the extension icon again.'))
    : (journalX || ojs) && w.status === 'expired' ? badText(L('需要登录', 'Sign in required'))
    : w.status === 'expired' && qinyun ? badText(qinyunHint())
    : w.status === 'expired' && ivyspringJournal(w.url) ? badText(ivyspringHint())
    : authorStale && w.message ? badText(loc(w.message))
    : w.status === 'review-only' ? L('仅审稿', 'Reviews only')
    : w.status === 'expired' ? `<span class="bad">${L('登录过期，请在网站上重新登录', 'Sign-in expired. Sign in again on the website.')}</span>`
    : w.status === 'error' ? badText((!journalX3 && loc(w.message)) || L('查询失败', 'Check failed'))
    : w.lastOkAt ? L(`${ago(w.lastOkAt)}更新`, `updated ${ago(w.lastOkAt)}`) : '';
  const n = w.count ?? 0;
  const stale = authorStale || ((journalX3 || ojs) && w.status === 'error');
  const count = stale && w.lastOkAt && w.count != null
    ? ' · ' + L(`${ago(w.lastOkAt)}查到 ${n} 篇`, `${n} manuscript${n === 1 ? '' : 's'} ${ago(w.lastOkAt)}`)
    : w.status === 'expired' || (hotcrp && w.status !== 'ok') || ((code || journalX || journalX3 || qinyun || ojs) && w.count == null) ? '' : ' · ' + L(`${n} 篇`, `${n} manuscript${n === 1 ? '' : 's'}`);
  const row = `<div class="web" data-site="${esc(w.site)}" data-pattern="${esc(originPattern(w.url))}">
    <div class="grow"><b>${esc(w.journal)}</b><div class="small muted">${esc(w.url.startsWith('http://') ? 'http://' + w.host : w.host)}${account ? ' · <b>' + esc(account.username) + '</b>' : ''}${count}${when ? ` · ${when}` : ''}</div></div>
    ${w.pageOnly || w.granted ? '' : `<button class="sm" type="button" data-grant>${L('允许后台更新', 'Allow background updates')}</button>`}
    ${!w.pageOnly && (code || journalX || hotcrp) && !multiple ? `<button class="sm ghost" type="button" data-edit>${account ? L('更新密码', 'Update password') : L('填写账号', 'Add account')}</button>` : ''}
    ${account ? `<button class="sm ghost danger" type="button" data-delete="${id}">${code ? L('移除账号', 'Remove account') : L('删除账号', 'Delete account')}</button>` : ''}
    ${w.pageOnly ? '' : pauseButton(checkUnit('web', w.site))}
    ${familySelect('web', w.site, familyOfPage(w))}
    <a class="button sm" href="${esc(qinyun && w.status === 'expired' ? qinyun.login : w.url)}" target="_blank" rel="noopener">${L('打开', 'Open')}</a>
    <button class="sm ghost danger" type="button" data-remove-web>${L('移除', 'Remove')}</button>
  </div>`;
  if (w.pageOnly) return row;
  if (journalX || hotcrp) return `<div class="slot">${row}${credFormHtml(id, hotcrp ? L('会议本地账号邮箱', 'Local conference account email') : L('用户名', 'Username'), L('保存', 'Save'))}</div>`;
  return !code ? row : `<div class="slot" data-em-site="${esc(w.site)}">${row}
    ${multiple ? `<div class="who">${accountList([id])}</div>` : ''}
    ${saved ? addAccount() : ''}
    ${credFormHtml(id, L('用户名', 'Username'), L('保存', 'Save'))}</div>`;
}

// 点击或提交时同步发起申请。若被拒或手势已失效，只复查一次操作所需的权限。
async function askAccess(origins, required = origins) {
  if (!origins.length) return true;
  try {
    if (await chrome.permissions.request({ origins })) return true;
  } catch { /* 确认删除后可能已失去用户手势 */ }
  return chrome.permissions.contains({ origins: required }).catch(() => false);
}

/** 网站、ScholarOne 期刊改出版社：这一行会移到那张卡里。 */
async function onFamilyChange(e, render) {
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

async function onSubmit(e, render) {
  e.preventDefault();
  const form = e.target;
  if (form.matches('[data-ids]')) return saveIds(form, render);
  const fd = new FormData(form);
  let id = form.dataset.id;
  let origins = [];
  const emSite = id === 'emsubmit'
    ? form.closest('[data-em-identity]')?.dataset.emIdentity || (!state.sessions?.emsubmit && state.web.find(identityPage)?.site)
    : form.closest('[data-em-site]')?.dataset.emSite;
  if (emSite) origins = emOrigins(id === 'emsubmit');
  else if (hotcrpAccount(id)) origins = [originPattern('https://' + id.slice(7))];
  else if (journalXAccount(id)) origins = [originPattern(journalXRoot(id.slice(9)))];
  else if (id.startsWith('scholarone:') || (id === 'scholarone' && fd.get('site')?.trim())) {
    const site = parseS1Site(id.startsWith('scholarone:') ? id.slice(11) : fd.get('site'));
    if (!site) return toast(L('没认出投稿网址', 'Submission URL not recognised'));
    id = `scholarone:${site}`;
    origins = [s1Pattern(site)];
  } else if (id === 'manuscriptmanager') {
    const site = fd.get('site');
    if (!state.sessions[id].sites.some(([code]) => code === site)) return;
    origins = platformOrigins(id);
    id += ':' + site;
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
  if (!(await askAccess(origins))) return toast(L('未保存，请允许访问后重试', 'Not saved. Allow access and try again.'));
  const res = await send('ui:saveCred', { id, emSite, username: String(fd.get('username')), password: String(fd.get('password')) });
  if (!res?.ok) return toast(res?.error || L('保存失败', 'Save failed'));
  closeForm(form);
  // 按刊保存会在 id 后加站点。沿用会话时不会验证新密码，按原表单判断提示。
  toast(SESSION_CRED[form.dataset.id] || hotcrpAccount(id) || journalXAccount(id) || id === 'orcid' ? L('已保存', 'Saved') : L('已保存，正在验证…', 'Saved. Verifying…'));
  if (id === 'orcid' || emSite || hotcrpAccount(id) || journalXAccount(id)) return render();
}

async function saveIds(form, render) {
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
  if (!allowed) return toast(L('未保存，请允许访问后重试', 'Not saved. Allow access and try again.'));
  const res = await send(fam === 'elsevier' ? 'ui:setElsevier' : 'ui:setIds', { kind: fam, text, password, append, before });
  if (res?.code === 'stale') return toast(L('列表已更新，请重新打开「管理」。', 'List changed. Reopen Manage.'));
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
  } else toast(paper || n ? L('已保存，正在查询…', 'Saved. Checking…') : L('已清空，追踪已停止', 'List cleared. Tracking stopped.'));
  render();
}

async function onAccountClick(e, render) {
  if (e.target.closest('summary')) return;
  const t = e.target.closest('button');
  if (t?.matches('[data-papercept]')) return openPapercept();
  const card = e.target.closest('.fam');
  if (!t || !card) return;
  if (t.matches('[data-cn-query], [data-cn-off]')) {
    const origins = platformOrigins('elsevierCN');
    if (t.matches('[data-cn-off]')) await chrome.permissions.remove({ origins });
    else if (await askAccess(origins)) await chrome.tabs.create({ url: ELSEVIER_CN_QUERY });
    else toast(L('请允许访问后重试', 'Allow access and try again'));
    return render();
  }
  if (t.matches('[data-orcid-grant]')) {
    if (await askAccess([ORCID_PERMISSION])) toast(L('已允许', 'Allowed'));
    return render();
  }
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
    toast(granted ? L('已允许后台更新', 'Background updates allowed') : L('没有允许访问：只在你打开此页、点扩展图标时更新', 'Access not allowed: updates only when you open this page and click the extension icon'));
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
    for (const id of (card.dataset.adapters || '').split(' ').filter(Boolean)) {
      const result = await send('ui:refresh', { id, family: card.dataset.family });
      if (result?.code === 'updating') return toast(result.error);
    }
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
      openForm(slot, adding, t.dataset.edit);
      if (adding) $('form', slot).scrollIntoView({ block: 'nearest' });
    }
  } else if (t.matches('[data-cancel]')) {
    closeForm(t.closest('form'));
    const add = $('[data-add-account]', t.closest('.slot'));
    if (add && !add.hidden) add.focus();
    if (t.closest('[data-em-site], [data-em-identity], [data-s1]')) render(false);
  }
  else if (t.matches('[data-delete]')) {
    const id = t.dataset.delete;
    const entry = state.creds.creds[id];
    const sessions = id.startsWith('scholarone:') && state.s1Sessions?.[id.slice(11)];
    const cred = t.dataset.accountId ? [entry, ...(entry?.others || []), ...(sessions || [])].find((x) => x?.accountId === t.dataset.accountId) : entry;
    if (!cred) return;
    if (cred.exclusive != null) confirmRemoval(id, cred, render);
    else if (confirm(L('删除此账号并停止用它查询？', 'Delete this account and stop using it for checks?'))) await send('ui:deleteCred', { id });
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
    if (!(await askAccess(origins, connectionOrigins(id, host ? origins[0] : undefined))))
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
    if (!confirm(L(`断开 ${name}？它的稿件记录和账号会一起删除。`, `Disconnect ${name}? Its manuscript records and account will be deleted.`))) return;
    let result = await send('ui:session', { id, family, connect: false });
    while (result?.reviewCleanupPending && confirm(L(`已断开 ${name}，审稿任务未清除。重试？`, `${name} disconnected. Review tasks were not cleared. Retry?`)))
      result = await send('ui:session', { id, retryReviewCleanup: true });
  } else if (t.matches('[data-grant-s1]')) {
    const ok = await askAccess([s1Pattern(t.dataset.grantS1)]);
    toast(ok ? L('已允许，正在查询', 'Allowed. Checking now.') : L('请允许访问后重试', 'Allow access and try again'));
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
      : L('已保存，请为未授权的期刊点「允许」', 'Saved. Click Allow for journals that need access.'),
    );
    render();
  }
}

function confirmRemoval(id, cred, render) {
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

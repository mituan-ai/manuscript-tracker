// 平台卡片和表单只创建一次。查询后只更新各卡片里的状态和操作。
import { $, $$, L, esc, FAMILIES, PLATFORM_NAME, ICON, familyById, ADD_GUIDES } from './common.js';
import { PERMISSION, SESSION_SITES } from '../lib/hosts.js';
import { passwordKinds } from '../lib/tracking.js';

export const SLOT = Object.fromEntries([
  { cred: 'scholarone', adapter: 'scholarone', label: L('ScholarOne 账号', 'ScholarOne account'), user: L('User ID（通常是邮箱）', 'User ID (usually your email)') },
  { cred: 'ieee', adapter: 'rex', label: L('IEEE 账号', 'IEEE account'), optional: true, user: L('IEEE 账号邮箱', 'IEEE account email') },
  { cred: 'css', adapter: 'css', perm: PERMISSION.css, optional: true, label: L('IEEE CSS（TAC、CDC、ACC）', 'IEEE CSS (TAC, CDC, ACC)'), user: L('PIN / 邮箱', 'PIN / email') },
  { cred: 'ras', adapter: 'ras', perm: PERMISSION.ras, optional: true, label: L('IEEE RAS（RA-L、ICRA、IROS）', 'IEEE RAS (RA-L, ICRA, IROS)'), user: L('PIN / 邮箱', 'PIN / email') },
  { cred: 'paperplaza', adapter: 'paperplaza', label: L('PaperPlaza 账号', 'PaperPlaza account'), user: L('PIN / 邮箱 / ORCID', 'PIN / email / ORCID') },
  { cred: 'tcct', adapter: 'tcct', label: L('TCCT 账号', 'TCCT account'), user: 'PIN' },
].map((s) => [s.cred, s]));

// 按链接或编号查询 Elsevier、AMS、IOP、APS、IEICE 和 cmsworkshops。后两者添加时还需查询密码。
const manuscriptCount = (n) => L(`已添加 <b>${n}</b> 篇稿件`, `<b>${n}</b> manuscript${n === 1 ? '' : 's'} added`);
const manuscriptUnit = (n) => L(`${n} 篇稿件`, `${n} manuscript${n === 1 ? '' : 's'}`);
export const ID_SLOTS = {
  elsevier: {
    label: L('投稿追踪链接', 'Tracking links'),
    none: L('请粘贴以 https://track.authorhub.elsevier.com 开头的追踪链接', 'Paste a tracking link starting with https://track.authorhub.elsevier.com'),
    placeholder: 'https://track.authorhub.elsevier.com/?uuid=…',
    count: (n) => L(`已添加 <b>${n}</b> 条链接`, `<b>${n}</b> link${n === 1 ? '' : 's'} added`),
    unit: (n) => L(`${n} 条链接`, `${n} link${n === 1 ? '' : 's'}`),
  },
  iop: {
    perm: PERMISSION.iop,
    label: L('稿件号', 'Manuscript IDs'),
    none: L('请核对稿件号，如 JPCM-123456', 'Check the manuscript ID, e.g. JPCM-123456'),
    placeholder: 'JPCM-123456',
    count: manuscriptCount,
    unit: manuscriptUnit,
  },
  ieice: {
    label: L('填「Receipt of Manuscript」邮件里的稿件号和密码', 'Enter the ID and password from “Receipt of Manuscript”'),
    none: L('请核对稿件号，如 2025EAP1234', 'Check the manuscript ID, e.g. 2025EAP1234'),
    count: manuscriptCount,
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
    count: manuscriptCount,
    unit: manuscriptUnit,
  },
  aps: {
    perm: PERMISSION.aps,
    label: L('稿件号和作者姓', 'Codes and surnames'),
    none: L('每行填稿件号和前三位作者之一的姓，如 LL12345 Smith', 'Enter an ID and the surname of one of the first three authors per line, e.g. LL12345 Smith'),
    placeholder: 'LL12345 Smith',
    count: manuscriptCount,
    unit: manuscriptUnit,
  },
};

export function slotHead(label) {
  return `<div class="slot-head"><span class="label">${esc(label)}</span><span class="grow"></span><span class="row" data-acts></span></div>
    <div class="who" data-who></div>`;
}

function idSlotHtml(fam) {
  const conference = L('会议（如 ICASSP2027）或 Paper Status 网址', 'Conference (e.g. ICASSP2027) or Paper Status URL');
  const password = fam === 'cmsworkshops' ? L('查询密码', 'Access password') : L('密码', 'Password');
  return `<div class="slot" data-ids-slot>
    ${slotHead(ID_SLOTS[fam].label)}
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
export function idMode(form, mode, cancellable) {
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

export function closeIds(form) {
  form.reset();
  form.dataset.open = '';
  delete form.dataset.before;
  form.elements.links.rows = 2;
}

export function credFormHtml(id, user, submit = L('保存并验证', 'Save and verify')) {
  const site = L('期刊网址（可选）', 'Journal URL (optional)');
  return `<form data-id="${esc(id)}" autocomplete="off" hidden>
      ${id === 'scholarone' ? `<input name="site" aria-label="${site}" placeholder="${site}" hidden>` : ''}
      ${['aip', 'manuscriptmanager'].includes(id) ? `<select name="site" aria-label="${L('期刊', 'Journal')}"></select>` : ''}
      ${id === 'jci' ? `<div class="small muted">${L('填 JCI 用户名，不是邮箱', 'Enter your JCI username, not your email address.')}</div>` : ''}
      <div class="two"><input name="username" aria-label="${esc(user)}" placeholder="${esc(user)}" autocomplete="off" required><input name="password" aria-label="${L('密码', 'Password')}" type="password" placeholder="${L('密码', 'Password')}" autocomplete="new-password" required></div>
      <div class="row"><button class="primary sm" type="submit">${submit}</button><button class="sm ghost" type="button" data-cancel>${L('取消', 'Cancel')}</button></div>
    </form>`;
}

function slotHtml(s) {
  return `<div class="slot" data-cred="${s.cred}" data-adapter="${s.adapter}"${s.optional ? ' data-optional="1"' : ''}>
    ${slotHead(s.label)}
    ${['ieee', 'scholarone'].includes(s.cred) ? addAccount(true) : ''}
    ${credFormHtml(s.cred, s.user)}
  </div>`;
}

// 可在登录时记下的账号，也提供手动填写的入口。
export const SESSION_CRED = {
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
  insticc: L('用户名', 'Username'),
  ijs: L('邮箱', 'Email'),
  manuscriptmanager: L('邮箱', 'Email'),
  scholastica: L('邮箱', 'Email'),
  imrpress: L('邮箱', 'Email'),
  researchsquare: L('邮箱', 'Email'),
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

export function sessionName(id, family) {
  if (id !== 'aip') return SESSION_SITES[id].name;
  if (family === 'springer-nature') return 'Nature MTS';
  return family === 'other-publishers' ? 'eJournalPress' : familyById(family).name;
}

function sessionHtml(id, family) {
  const user = SESSION_CRED[id];
  const name = sessionName(id, family);
  return `<div class="slot" data-session="${id}">
    ${slotHead(L(`${name} 账号`, `${name} account`))}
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

function howToAdd(other) {
  const first = other
    ? L('登录投稿网站，打开稿件列表。', 'Sign in and open your manuscript list.')
    : L('登录期刊的 Editorial Manager，打开作者主菜单（Author Main Menu）。', 'Sign in to the journal on Editorial Manager and open the Author Main Menu.');
  return `<details class="howto"><summary>${L('添加方法', 'How to add')}</summary><ol>
    <li>${first}</li>
    <li>${L('点扩展图标，选「追踪这些稿件」。', 'Click the extension icon and choose Track these manuscripts.')}</li></ol></details>`;
}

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
    : kind === 'manual' ? `<div class="slot">${slotHead(PLATFORM_NAME[key])}</div>`
    : kind === 'ids' ? idSlotHtml(key)
    : kind === 'session' ? sessionHtml(key, f.id)
    : kind === 's1' ? (f.id === 'ieee' ? ieeeAdvanced() : `<div class="webs" data-s1></div>`)
    : kind === 'web' ? `<div class="webs" data-webs></div>${howToAdd(f.id === 'other-sites')}`
    : '';
  // s1 在 IEEE 卡里就是「高级」，自带标题
  return `<div class="blk" data-blk="${b}">${kind === 's1' && f.id === 'ieee' ? '' : head}${body}</div>`;
}

export const orcid = { id: 'orcid', name: 'ORCID', adapters: [], blocks: [], tips: [] };
export const accountRows = [...FAMILIES, orcid];
const chevron = '<svg class="chevron" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 5.75 8 10.25 12.5 5.75"/></svg>';
/** 格子上写会议名时，悬停显示投稿系统名；OpenReview 悬停列出常见会议。 */
/** 对外「测试中」的平台：格子上不加字，悬停写全称和「测试中」。 */
const TESTING = new Set(['scicloud', 'yiigle', 'ieice', 'spie', 'oae', 'ijs', 'ame', 'cnki', 'cmsworkshops', 'qinyun', 'manuscriptmanager', 'scholastica', 'imrpress', 'researchsquare', 'edas', 'insticc']);
export const tileTitle = (id, name) => id === 'openreview' ? 'ICLR · NeurIPS · ICML · TMLR' : TESTING.has(id) ? `${name} · ${L('测试中', 'in testing')}` : name;

/** 只说怎么添加的格子（ADD_GUIDES）：点开是一句添加方法。 */
const guideHtml = (id, g) => `<div class="fam guide" data-family="${id}">
  <div class="summary"><button class="platform-row" type="button" data-expand aria-expanded="false" aria-controls="details-${id}" title="${esc(tileTitle(id, g.name))}">
    <span class="platform-name">${logoHtml(logoOf(id), g.name)}</span></button></div>
  <div class="disclosure" id="details-${id}" inert><div class="body"><div class="body-content"><p class="guide-how">${esc(g.how)}</p></div></div></div>
</div>`;

export function buildFamilies() {
  $('#onboardAsk').innerHTML = askLine();
  $('#picks').innerHTML = FAMILIES.filter((f) => f.main)
    .map((f) => `<button type="button" data-goto="#accounts/${f.id}">${logoHtml(f.logo, f.name)}</button>`)
    .join('');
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
      ${f.blocks.includes('s1') ? '<div class="msg" data-deferred></div>' : ''}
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
    <span class="platform-name">ICRA · IROS · CDC · ACC</span></button>` +
    Object.entries(ADD_GUIDES).map(([id, g]) => guideHtml(id, g)).join(''));
  $('#accountFoot').innerHTML = L('没找到？在稿件列表页点 mituan 图标', 'Not listed? Click the mituan icon on your manuscript list.') + ' · ' + askLine();
  const root = $('#view-accounts');
  for (const form of $$('form[data-ids]', root)) idMode(form, 'add', false);
}

export function addAccount(hidden = false) {
  return `<button class="link" type="button" data-add-account${hidden ? ' hidden' : ''}>+ ${L('添加账号', 'Add account')}</button>`;
}

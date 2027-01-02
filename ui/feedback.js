import { withTimeout } from '../lib/timeout.js';
import { L, esc, BRAND, openIssue, readLocal, FAMILIES, familyById, ADD_GUIDES, S1_HOW, EM_HOW, PLATFORM_NAME, prepareItems, isActive, cleanStatus, STAGES } from './common.js';
import { buildReport, reportDataTypes, sendReport, isIssueNumber, REPORT_URL, pagePlatform, submissionUrl, reportRedactor, scrub } from '../lib/report.js';
import { ejpFamily, ejpItemSite } from '../lib/ejp.js';
import { classicCode } from '../lib/em-login.js';
import { SESSION_SITES } from '../lib/hosts.js';
import { isCbpt, isJournalX } from '../lib/scan.js';
import { qinyunPage } from '../lib/qinyun.js';

const categories = {
  auto: ['问题类型（选填）', 'Issue type (optional)'],
  missing: ['查不到稿件', 'Missing manuscript'],
  stale: ['状态没有更新', 'Outdated status'],
  login: ['登录或账号异常', 'Account or sign-in'],
  notify: ['通知异常', 'Notifications'],
  support: ['申请支持新网站', 'Request a site'],
  other: ['其他问题或建议', 'Other feedback'],
};
const states = {
  received: ['已收到', 'Received'], closed: ['已处理', 'Resolved'], expired: ['已过期', 'Expired'],
};

export function dialog(title, body) {
  const d = document.createElement('dialog');
  d.className = 'report card';
  d.setAttribute('aria-labelledby', 'reportTitle');
  d.innerHTML = `<b id="reportTitle">${title}</b>${body}`;
  d.onclick = (e) => { if (e.target.closest('[data-close]')) d.close(); };
  d.onclose = () => d.remove();
  document.body.append(d);
  d.showModal();
  return d;
}
const done = () => `<button class="sm" data-close>${L('完成', 'Done')}</button>`;

function issueLink(number, prefix = '') {
  return `<a href="${BRAND.github}/issues/${number}" target="_blank" rel="noopener">${prefix}#${number}</a>`;
}

export async function showReceipts() {
  const { receipts = [] } = await readLocal('receipts').catch(() => ({}));
  const d = dialog(L('反馈进度', 'Feedback status'), `<div data-list></div>${done()}`);
  const list = d.querySelector('[data-list]');
  list.textContent = L('查询中…','Checking…');
  let result = {};
  try {
    const res = await fetch(REPORT_URL + 'status', { method: 'POST',
      body: JSON.stringify(receipts.map(({ id, key }) => ({ id, key }))), signal: AbortSignal.timeout(6000) });
    if (res.ok) result = await res.json();
  } catch { /* 查不到时照样列出本机记下的日期和编号 */ }
  list.textContent = '';
  for (const { id, at, category, issue: localIssue } of receipts) {
    const row = document.createElement('p');
    const { state, issue, reply } = result[id] || {};
    const number = isIssueNumber(issue) ? issue : localIssue;
    const status = states[state] || (Date.now() - at > 90 * 86400000 ? states.expired : [ '暂时无法查询', 'Unavailable' ]);
    const label = category === 'auto' ? L('反馈','Feedback') : L(...categories[category]);
    row.textContent = new Date(at).toLocaleDateString() + ' · ' + label + ' · ';
    if (state === 'closed' && typeof reply === 'string' && reply.trim()) {
      const open = document.createElement('button');
      open.className = 'sm ghost';
      open.dataset.reply = '';
      open.textContent = L(...status);
      open.onclick = () => showReply(reply);
      row.append(open);
    } else row.append(L(...status));
    const sub = document.createElement('div');
    sub.className = 'small';
    sub.innerHTML = isIssueNumber(number) ? issueLink(number) : esc(id);
    row.append(sub);
    list.append(row);
  }
}

function showReply(text) {
  const title = L('mituan 的回复', 'Reply from mituan');
  const d = dialog(title, `<p class="reply-text"></p>${done()}`);
  d.classList.add('reply');
  d.removeAttribute('aria-labelledby'); // 叠在进度列表上，标题 id 重复
  d.setAttribute('aria-label', title);
  d.querySelector('.reply-text').textContent = text;
}

// 在本机重新编码，文件名、EXIF 和遮住的像素都不会上传
function screenshot(d, error) {
  const canvas = d.querySelector('canvas');
  const file = d.querySelector('[type=file]');
  const drop = d.querySelector('.screenshot-drop');
  const send = d.querySelector('[data-send]');
  const cancel = d.querySelector('[data-close]');
  const ctx = canvas.getContext('2d');
  let start, before;
  const undo = d.querySelector('[data-undo]');
  let pick = 0; // 换图或移除后，还没解码完的旧图不再画上去
  const point = (e) => [e.offsetX * canvas.width / canvas.clientWidth, e.offsetY * canvas.height / canvas.clientHeight];
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    before = ctx.getImageData(0, 0, canvas.width, canvas.height);
    start = point(e);
  };
  canvas.onpointermove = (e) => {
    if (!start) return;
    const [x, y] = point(e);
    ctx.putImageData(before, 0, 0);
    ctx.fillStyle = '#111';
    ctx.fillRect(...start, x - start[0], y - start[1]);
  };
  canvas.onpointerup = (e) => { canvas.onpointermove(e); start = null; undo.disabled = !before; };
  canvas.onpointercancel = () => { start = null; };
  undo.onclick = () => { ctx.putImageData(before, 0, 0); undo.disabled = true; };
  d.querySelector('[data-remove]').onclick = () => {
    pick++;
    if (!cancel.disabled) send.disabled = false;
    file.value = '';
    canvas.parentElement.hidden = true;
    drop.hidden = false;
    drop.focus();
  };
  async function load(image) {
    if (!drop.isConnected || cancel.disabled) return;
    const mine = ++pick;
    send.disabled = true;
    try {
      if (!image || image.size > 12 * 1024 * 1024 || !/^image\/(jpeg|png|webp)$/.test(image.type)) throw Error();
      const bmp = await createImageBitmap(image);
      if (mine !== pick) return bmp.close();
      start = before = null;
      undo.disabled = true;
      const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      canvas.width = Math.max(1, Math.round(bmp.width * scale));
      canvas.height = Math.max(1, Math.round(bmp.height * scale));
      ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      bmp.close();
      drop.hidden = true;
      canvas.parentElement.hidden = false;
      error.textContent = '';
    } catch {
      if (mine !== pick) return;
      file.value = '';
      error.textContent = L('请选择不超过 12 MB 的 PNG、JPG 或 WebP 图片。', 'Choose a PNG, JPG or WebP up to 12 MB.');
    } finally { if (mine === pick) send.disabled = false; }
  }
  drop.onclick = () => file.click();
  file.onchange = () => { if (file.files.length) load(file.files[0]); };
  d.ondragenter = d.ondragover = d.ondrop = (e) => {
    // 模态弹框外的遮罩也会把拖放事件派给 dialog。
    if (e.target === d) {
      const { left, right, top, bottom } = d.getBoundingClientRect();
      if (e.clientX < left || e.clientX >= right || e.clientY < top || e.clientY >= bottom) {
        drop.classList.remove('dragging');
        return;
      }
    }
    e.preventDefault();
    drop.classList.toggle('dragging', e.type !== 'drop');
    if (e.type === 'drop') load(e.dataTransfer.files[0]);
  };
  d.ondragleave = (e) => {
    if (!d.contains(e.relatedTarget)) drop.classList.remove('dragging');
  };
  const paste = (e) => {
    if (!d.open || !drop.isConnected || drop.hidden || !e.clipboardData) return;
    const image = Array.from(e.clipboardData.files).find((f) => f.type.startsWith('image/'));
    if (!image) return;
    e.preventDefault();
    load(image);
  };
  document.addEventListener('paste', paste);
  d.addEventListener('close', () => document.removeEventListener('paste', paste));
  return (budget) => {
    if (canvas.parentElement.hidden) return;
    const out = document.createElement('canvas');
    for (const scale of [1, 0.8, 0.6, 0.4]) {
      out.width = Math.max(1, Math.round(canvas.width * scale));
      out.height = Math.max(1, Math.round(canvas.height * scale));
      out.getContext('2d').drawImage(canvas, 0, 0, out.width, out.height);
      const data = out.toDataURL('image/jpeg', 0.8);
      if (data.length < budget || scale === 0.4) return data;
    }
  };
}

function platformChoice(id, item, url) {
  if (id !== 'aip') return id;
  const site = url && URL.canParse(url) ? new URL(url).hostname : item && ejpItemSite(item);
  const family = ejpFamily(site);
  return family === 'aip' ? id : 'aip:' + family;
}

// 账号页能直接连接的打开对应卡片，必须从期刊网站添加的沿用账号页说明。
function connectionFor(address) {
  const id = pagePlatform(address);
  if (!id) return;
  if (id === 'scholarone') return { how: L(...S1_HOW) };
  if (id === 'web') {
    // web 还包含完全未知的网站，仅凭通用分类不能拦截申请。
    if (classicCode(address)) return { how: L(...EM_HOW) };
    if (isCbpt(new URL(address).hostname)) return ADD_GUIDES.cnki;
    if (isJournalX(address)) return ADD_GUIDES.journalx;
    if (qinyunPage(address)) return ADD_GUIDES.qinyun;
    return;
  }
  const family = familyById(id === 'aip' ? ejpFamily(new URL(address).hostname) : id);
  if (family?.id === 'other-publishers') return { how: L(...SESSION_SITES.aip.connectHint) };
  if (family) return { name: family.name, target: ['css', 'ras'].includes(id) ? id : family.id };
}

function manuscriptLabel(it) {
  // ReX 补上正式稿号后仍沿用原来的内部键。
  const internal = /^rex:(code|id|stage|archive):/.test(it.key) && it.key.endsWith(':' + it.manuscriptId);
  return [(!internal && it.manuscriptId) || it.title, it.venue || PLATFORM_NAME[it.platform], cleanStatus(it.status) || STAGES[it.stage].label]
    .filter(Boolean).join(' · ');
}

function platformOptions(adapters, selected) {
  const available = new Set(adapters.map(({ id }) => id));
  const main = [], more = [];
  for (const family of FAMILIES) {
    const group = family.main ? main : more;
    for (const id of family.adapters) {
      if (['css', 'ras', 'openreview', 'cmsworkshops', 'edas', 'insticc', 'aip'].includes(id)) continue;
      group.push([id, PLATFORM_NAME[id]]);
    }
    if (family.blocks.includes('session:aip')) {
      const name = family.id === 'springer-nature' ? 'Nature MTS' : family.id === 'other-publishers' ? 'eJournalPress' : family.name;
      group.push([family.id === 'aip' ? 'aip' : 'aip:' + family.id, name]);
    }
  }
  const conferences = [
    ['openreview', L('ICLR、NeurIPS、ICML（OpenReview）', 'ICLR, NeurIPS, ICML (OpenReview)')],
    ['ras', L('ICRA、IROS（IEEE RAS）', 'ICRA, IROS (IEEE RAS)')],
    ['css', L('CDC、ACC（IEEE CSS）', 'CDC, ACC (IEEE CSS)')],
    ['cmsworkshops', L('ICASSP 等（cmsworkshops）', 'ICASSP and others (cmsworkshops)')],
    ['edas', L('IEEE ISIT 等（EDAS）', 'IEEE ISIT and others (EDAS)')],
    ['insticc', PLATFORM_NAME.insticc],
  ];
  const group = (label, entries) => {
    const options = entries.filter(([value]) => available.has(value.split(':')[0])).map(([value, name]) =>
      `<option value="${esc(value)}" ${value === selected ? 'selected' : ''}>${esc(name)}</option>`).join('');
    return options ? `<optgroup label="${label}">${options}</optgroup>` : '';
  };
  return group(L('主要出版社', 'Major publishers'), main) + group(L('会议', 'Conferences'), conferences)
    + group(L('更多平台', 'More platforms'), more);
}

// undefined 表示没有内置同意机制。读取失败单独处理，不能视为已授权。
async function dataGrants() {
  try {
    const permissions = await withTimeout(chrome.permissions.getAll(), 5000);
    if (!Object.hasOwn(permissions, 'data_collection')) return undefined;
    return Array.isArray(permissions.data_collection) ? permissions.data_collection : null;
  } catch {
    return null;
  }
}

export async function openReport({ state, pages = [], category = 'auto', platform = '', context = {} }) {
  if (!state) return openIssue();
  if (document.querySelector('dialog.report')) return;
  const items = prepareItems(state.items).sort((a, b) => isActive(b) - isActive(a));
  const url = submissionUrl(context.url || pages[0]?.url);
  let diagnosticKey = category === 'support' ? undefined : context.focus;
  const loadDiagnostics = () => withTimeout(buildReport(state, pages, { ...context, focus: diagnosticKey }), 5000).catch(() => null);
  let diagnostics = loadDiagnostics();
  let [report, granted] = await Promise.all([diagnostics, dataGrants()]);
  if (document.querySelector('dialog.report')) return;
  const connected = Object.keys(report?.platforms || {});
  platform = pagePlatform(pages[0]?.url || url) || platform || state.items?.[context.focus]?.platform;
  if (!platform && connected.length === 1) platform = connected[0];
  platform = platformChoice(platform, state.items?.[context.focus], url);
  if (category === 'auto' && state.vaultError) category = 'login';
  const d = dialog(L('反馈问题', 'Report a problem'), `
    <div class="row">
      <select aria-label="${L('问题类型','Issue type')}" name="category">${Object.entries(categories).map(([id, label]) =>
        `<option value="${id}" ${id === category ? 'selected' : ''}>${L(...label)}</option>`).join('')}</select>
      <select aria-label="${L('涉及平台','Platform')}" name="platform">
        <option value="">${L('不确定','Not sure')}</option>
        ${platformOptions(state.adapters, platform)}
      </select>
    </div>
    <select name="focus" aria-label="${L('涉及稿件','Manuscript')}">
      <option value="">${L('不指定稿件','No specific manuscript')}</option>
      ${items.map((it, i) => `<option value="${i}" ${it.key === context.focus ? 'selected' : ''}>${esc(manuscriptLabel(it))}</option>`).join('')}
    </select>
    <input type="url" name="siteUrl" maxlength="2048" autocomplete="off" hidden
      aria-label="${L('投稿网址','Submission URL')}" placeholder="${L('投稿网址','Submission URL')}" value="${esc(url)}">
    <div class="row" role="status" hidden>
      <span>${L('这个网站可以直接连接', 'You can connect this site')}</span>
      <span class="small"></span>
      <button class="sm primary" type="button" data-connect></button>
      <button class="sm ghost" type="button" data-missing>${L('仍查不到稿件？', 'Still missing a manuscript?')}</button>
    </div>
    <textarea autofocus aria-describedby="reportHint" aria-label="${L('问题描述','Description')}" rows="3" maxlength="1000"></textarea>
    <span id="reportHint" class="small">${L('请勿填写密码。', 'Do not enter passwords.')}</span>
    <button type="button" class="screenshot-drop" title="${L('拖入、粘贴或点击', 'Drop, paste or click')}">
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>
      </svg>
      <strong>${L('添加截图', 'Add screenshot')}</strong>
    </button>
    <input type="file" hidden accept="image/jpeg,image/png,image/webp" aria-label="${L('截图','Screenshot')}">
    <div hidden>
      <canvas title="${L('拖动可遮挡','Drag to cover')}" aria-label="${L('拖动可遮挡','Drag to cover')}"></canvas>
      <div class="row">
        <button class="sm ghost" data-undo disabled>${L('撤销','Undo')}</button>
        <button class="sm ghost" data-remove>${L('移除','Remove')}</button>
      </div>
    </div>
    <input type="email" maxlength="254" autocomplete="off" aria-label="${L('联系邮箱','Contact email')}" placeholder="${L('联系邮箱（选填）', 'Email (optional)')}">
    <div class="report-options">
      <div class="row">
        <div class="row report-diagnostics">
          <label><input type="checkbox" ${report ? 'checked' : 'disabled'}> ${pages.length ? L('附带诊断信息和当前页面结构', 'Include diagnostics and this page’s structure') : L('附带诊断信息', 'Include diagnostics')}</label>
          <button class="sm ghost" data-preview ${report ? '' : 'hidden'}>${L('预览','Preview')}</button>
        </div>
        <div class="row report-links">
          <a href="mailto:mituan@eonmaze.com">${L('邮件反馈','Email')}</a> ·
          <a target="_blank" rel="noopener" href="${BRAND.github}/issues/new/choose">${L('GitHub 反馈', 'GitHub')}</a>
        </div>
      </div>
      <pre hidden></pre>
    </div>
    <div role="alert"></div>
    <div class="row"><button class="sm accent" data-send>${L('提交反馈', 'Submit')}</button><button class="sm" data-close>${L('取消','Cancel')}</button></div>`);
  const q = (selector) => d.querySelector(selector);
  const error = q('[role=alert]');
  const image = screenshot(d, error);
  const kind = q('[name=category]');
  const site = q('[name=siteUrl]');
  const btn = q('[data-send]');
  const supported = q('[role=status]');
  const connect = q('[data-connect]');
  connect.onclick = () => d.close();
  let siteEdited = false;
  const syncSite = () => {
    const match = !site.hidden && connectionFor(site.value.trim());
    supported.hidden = !match;
    btn.hidden = !!match;
    if (!match) return false;
    error.textContent = '';
    supported.querySelector('.small').textContent = match.how || '';
    connect.hidden = !match.target;
    if (match.target) {
      connect.dataset[context.from === 'popup' ? 'panel' : 'goto'] = '#accounts/' + match.target;
      connect.textContent = L(`去连接 ${match.name}`, `Connect to ${match.name}`);
    } else connect.textContent = '';
    return true;
  };
  site.oninput = () => { siteEdited = true; syncSite(); };
  const focus = q('[name=focus]');
  const note = q('textarea');
  const preview = q('pre');
  const selected = () => focus.hidden ? undefined : items[focus.value];
  const syncManuscript = () => {
    focus.title = focus.selectedOptions[0].text;
    const key = selected()?.key;
    if (diagnosticKey === key) return;
    diagnosticKey = key;
    preview.hidden = true;
    report = null;
    const current = diagnostics = loadDiagnostics();
    current.then(snapshot => { if (current === diagnostics) report = snapshot; });
  };
  kind.onchange = () => {
    focus.hidden = kind.value === 'support';
    site.hidden = !focus.hidden;
    syncSite();
    syncManuscript();
    note.placeholder = kind.value === 'support' ? L('期刊、会议或补充说明','Journal, conference or details') :
      kind.value === 'other' ? L('问题或建议','Issue or suggestion') :
      L('问题描述','Description');
  };
  const platformField = q('[name=platform]');
  let platformChosen = false;
  platformField.onchange = () => { platformChosen = true; };
  supported.querySelector('[data-missing]').onclick = () => {
    const address = site.value.trim();
    if (!platformChosen) platformField.value = platformChoice(pagePlatform(address), null, address);
    kind.querySelector('[value=missing]').selected = true;
    kind.onchange();
    note.focus();
  };
  kind.onchange();
  const checkbox = q('[type=checkbox]');
  checkbox.onchange = (event) => {
    q('[data-preview]').hidden = !event.target.checked;
    preview.hidden = true;
  };
  focus.onchange = () => {
    if (!platformChosen && !url) platformField.value = selected() ? platformChoice(selected().platform, selected()) : platform || '';
    syncManuscript();
  };
  q('[data-preview]').onclick = async () => {
    const current = diagnostics;
    const snapshot = await current;
    if (current !== diagnostics || !q('[type=checkbox]')?.checked) return;
    preview.textContent = snapshot ? JSON.stringify(snapshot, null, 2) : L('诊断信息不可用','Diagnostics unavailable');
    preview.hidden = !preview.hidden;
  };
  btn.onclick = async () => {
    if (syncSite()) return;
    const mail = q('[type=email]');
    const include = checkbox.checked;
    if (!mail.validity.valid) return mail.reportValidity();
    const siteUrl = site.hidden ? '' : site.value.trim();
    if (siteUrl && !submissionUrl(siteUrl)) {
      error.textContent = L('请输入 http 或 https 投稿网址。','Enter an HTTP or HTTPS submission URL.');
      return site.focus();
    }
    if (!note.value.trim() && ((kind.value === 'support' && !siteUrl && (!include || !pages.length)) || kind.value === 'other' || (!include && kind.value === 'auto'))) {
      error.textContent = L('请描述问题或建议，或填写期刊、会议名称。','Describe the issue or suggestion, or name the journal or conference.');
      return note.focus();
    }
    // 服务端按适配器分诊，共用 aip 的期刊需要一并保留用户选的出版社。
    const [adapter] = platformField.value.split(':');
    const publisher = adapter === 'aip' && platformChosen ? platformField.selectedOptions[0].text : '';
    const fields = { category: kind.value, platform: adapter,
      siteUrl: !siteUrl ? undefined : siteEdited ? siteUrl : reportRedactor(state.items, state.removedItems)(scrub(url)),
      note: [note.value, publisher && `[${publisher}]`].filter(Boolean).join('\n'), email: mail.value.trim() || undefined };
    btn.disabled = true;
    q('[data-close]').disabled = true;
    d.oncancel = (e) => e.preventDefault();
    try {
      const denied = () => {
        error.textContent = L('未获数据发送许可，反馈未发送。请确认授权后重试。', 'Feedback not sent. Allow data sharing and try again.');
        btn.disabled = q('[data-close]').disabled = false;
      };
      if (granted !== undefined) {
        if (granted === null) {
          granted = await dataGrants();
          return denied();
        }
        // 先用已就绪的诊断快照和表单字段同步申请，避免丢掉点击的用户手势。
        if (include && !report) throw Error('Diagnostics unavailable');
        const hasImage = !q('canvas').parentElement.hidden;
        const required = reportDataTypes({ ...(include && report), ...fields, image: hasImage });
        const missing = required.filter(type => !granted.includes(type));
        if (missing.length && !await chrome.permissions.request({ data_collection: missing }).catch(() => false)) return denied();
      }
      const snapshot = await (include ? diagnostics : buildReport(state, [], { from: context.from, focus: selected()?.key, include }));
      if (!snapshot) throw Error('Diagnostics unavailable');
      const payload = { ...snapshot, ...fields };
      payload.image = image(1024 * 1024 - new Blob([JSON.stringify(payload)]).size - 32);
      if (new Blob([JSON.stringify(payload)]).size > 1024 * 1024) throw { status: 413 };
      if (granted !== undefined) {
        // 送出前按真实载荷复查，覆盖打开弹框后撤权和异步更新的诊断。
        granted = await dataGrants() ?? null;
        if (!granted || reportDataTypes(payload).some(type => !granted.includes(type))) return denied();
      }
      const receipt = await sendReport(payload);
      const { id, key, issue } = receipt;
      let saved = false;
      if (key) {
        try {
          const { receipts = [] } = await readLocal('receipts');
          await chrome.storage.local.set({ receipts: [{ ...receipt, category: payload.category, at: Date.now() }, ...receipts].slice(0, 10) });
          saved = true;
        } catch { /* 服务器已收到，本机记不下也不让你重复提交 */ }
      }
      const track = saved && !issue;
      d.innerHTML = `<b id="reportTitle">${L('已收到反馈','Feedback received')}</b>
        ${issue ? issueLink(issue, 'GitHub ') : `<code>${esc(id)}</code>`}
        <div class="row">${track ? `<button class="sm primary" data-status>${L('查看进度','Track feedback')}</button>` : ''}${done()}</div>`;
      if (track) q('[data-status]').onclick = () => { d.close(); showReceipts(); };
      q('[data-close]').focus();
    } catch (e) {
      error.textContent = e.status === 413 ? L('超过 1 MB，请移除截图或取消附带诊断。', 'Over 1 MB. Remove the screenshot or diagnostics.')
        : e.status === 429 ? L('发送过于频繁，请稍后重试。', 'Too many requests. Try later.')
        : L('发送失败，请重试或改用邮件反馈。', 'Couldn’t send feedback. Try again or email us.');
      btn.disabled = q('[data-close]').disabled = false;
    } finally { d.oncancel = null; }
  };
}

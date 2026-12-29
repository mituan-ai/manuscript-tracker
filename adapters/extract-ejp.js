import { absUrl, clean, ownCells, ownRows, text } from './html.js';
import { ejpJournal } from '../lib/ejp.js';
import { isGems, isMsubmit } from '../lib/hosts.js';
import { ejpDiagnosticLabels } from '../lib/report.js';
import { NOT_AUTHOR_HEADING, scanPage } from '../lib/scan.js';

// 作者主页上的稿件文件夹（「Live Manuscripts」等，APL 作者说明里的叫法）：只认文字里带 Manuscripts 的链接，
// 而且 form_type 不能像操作（投稿、删除、撤回、退出……），免得带着登录去点有副作用的链接
const PXP_FOLDER = /\bmanuscripts\b/i;
const PXP_NOT_FOLDER = /how to|production/i;
const PXP_ACTION = /submit_ms|delete|archive|transfer|withdraw|cancel|remove|logout|continue|upload|send|contact|consent|mod_|date_avail|instruction/i;

const pxpLabel = (th) => text(th).replace(/\s*[:：]$/, '');

/** 详情页表格里一项的值（<th>名称</th><td>值</td>）。notes：去掉同一格里加粗的「Days in Folder: 0」之类附注。 */
function pxpField(doc, re, notes = false) { // doc 也可以是页面里的一块区域
  const td = [...doc.querySelectorAll('th')].find((x) => re.test(pxpLabel(x)) && x.nextElementSibling?.matches('td'))?.nextElementSibling;
  if (!td) return null;
  const copy = td.cloneNode(true);
  if (notes) for (const x of copy.querySelectorAll('b, strong')) if (/^days\b[^:]*:/i.test(text(x))) x.remove();
  return text(copy) || null;
}

function ejpLinks(doc, url) {
  const origin = new URL(url).origin;
  // 页面用 <base href="https://jap.peerx-press.org/"> 配相对链接 cgi-bin/main.plex?…
  const base = absUrl(doc.querySelector('base[href]')?.getAttribute('href') || url, url);
  const links = [];
  for (const a of doc.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href');
    if (!URL.canParse(href, base)) continue;
    const u = new URL(href, base);
    if (u.origin !== origin || u.pathname !== '/cgi-bin/main.plex' || u.username || u.password) continue;
    const params = u.searchParams;
    if (params.getAll('form_type').length !== 1 || params.getAll('ms_id').length > 1) continue;
    links.push({ a, name: text(a), href: u.href, form: params.get('form_type'), msId: params.get('ms_id'), perMs: params.has('ms_id') });
  }
  return links;
}

// 历史表可能按时间正排或倒排。没有可解析日期时才用最后一条记录。
function ejpHistoryStatus(doc) {
  for (const table of doc.querySelectorAll('table')) {
    const [head, ...rows] = ownRows(table);
    if (!head) continue;
    const headers = ownCells(head);
    if (headers.length !== 2 || !headers.every((cell) => cell.matches('th'))) continue;
    const status = headers.findIndex((cell) => /^(?:(?:current|manuscript|submission) )?(?:status|stage)$/i.test(pxpLabel(cell)));
    if (status < 0 || !/\bdate\b/i.test(pxpLabel(headers[1 - status]))) continue;
    let latest = null, last = null;
    for (const row of rows) {
      const cells = ownCells(row);
      if (cells.length !== 2 || !cells.every((cell) => cell.matches('td'))) continue;
      const value = text(cells[status]);
      if (!value) continue;
      last = value;
      // 同一天可能多次变更，保留 05-Feb-2026 16:35:00 的时分秒。
      const date = Date.parse(text(cells[1 - status]));
      if (Number.isFinite(date) && (!latest || date >= latest.date)) latest = { date, value };
    }
    if (last) return latest?.value || last;
  }
  return null;
}

function ejpDetail(doc, draft, detailPage) { // doc 也可以是页面里的一块区域
  let stage = pxpField(doc, /^current stage$/i, true);
  if (!stage && detailPage) stage = pxpField(doc, /^current status$/i, true) || pxpField(doc, /^manuscript status$/i, true) ||
    pxpField(doc, /^status$/i, true) || ejpHistoryStatus(doc);
  return stage && {
    id: pxpField(doc, /^manuscript #$/i),
    title: pxpField(doc, /^title$/i),
    journal: pxpField(doc, /^journal$/i),
    status: stage,
    submitted: pxpField(doc, /^submission date$/i, true),
    revision: pxpField(doc, /^current revision #$/i),
    draft,
  };
}

const EJP_LABELS = 'th, td, h1, h2, h3, h4, h5, .label, b, strong';
const EJP_OTHER_PANELS = '#reviewer-contents, #editor-contents';

function otherRole(root) {
  return !!root.querySelector(EJP_OTHER_PANELS) ||
    [...root.querySelectorAll(EJP_LABELS)].some((el) => /^(?:reviewer|referee|editor) tasks\b/i.test(text(el))) ||
    [root.title, ...[...root.querySelectorAll('h1, h2, h3, h4, h5, .title, .TITLE')].map(text)].some((h) => NOT_AUTHOR_HEADING.test(h || ''));
}

function authorArea(doc, desktop) {
  if (desktop) {
    const area = doc.querySelector('table.desktop-table > tbody.desktop-section[role="author"]');
    return area && !area.closest(EJP_OTHER_PANELS) && !otherRole(area) ? area : null;
  }
  const panel = doc.querySelector('#author-contents');
  if (panel) return otherRole(panel) ? null : panel;
  // 旧版 eJP 用表格分区。只接受有明确作者标题且没有其他角色的独立区域。
  for (const label of doc.querySelectorAll(EJP_LABELS)) {
    if (!/^author tasks:?$/i.test(text(label))) continue;
    // Peer X-Press 有时每个角色各占一个 tbody；只有一个时仍检查整张表。
    const area = label.closest('tbody:not(:only-of-type), table, section, fieldset');
    if (area?.closest(EJP_OTHER_PANELS)) continue;
    if (area && !otherRole(area)) return area;
  }
  return null;
}

// 有些主页把标题和稿件分成相邻两张表。只认稿件表内已通过同站检查的详情链接。
function liveManuscriptTable(links) {
  for (const { a, form, msId } of links) {
    if (form !== 'view_ms' || !msId) continue;
    const table = a.closest('table');
    if (!table?.matches('table.folder_table')) continue;
    const heading = table.previousElementSibling;
    if (heading?.matches('table') &&
        /^(?:live|your|my|open|active|current) (?:manuscripts?|submissions?)$/i.test(text(heading.querySelector('.dt_heading_row')))) return table;
  }
  return null;
}

// 作者主页、文件夹和详情共用。混合工作台只读独立作者区，避免把审稿和编辑任务当成自己的投稿。
export function pxpPage(doc, url) {
  const { searchParams: params, hostname } = new URL(url);
  const gems = isGems(hostname);
  const home = params.get('form_type') === 'home';
  // 新版工作台按 role 划分任务，标题文字可能变化。没有作者区时不能退回整页读取。
  const desktop = home && !!doc.querySelector('table.desktop-table > tbody.desktop-section[role]');
  const other = desktop || otherRole(doc);
  const login = !!doc.querySelector('input[type=password]');
  const links = ejpLinks(doc, url);
  const panel = authorArea(doc, desktop);
  const live = !panel && home && !gems && !login && !other ? liveManuscriptTable(links) : null;
  const author = panel || live;
  const page = { login, author: !!author, signedIn: false, journal: home ? ejpJournal(clean(doc.title)) : null,
    folders: [], folderCount: {}, manuscripts: [], rows: [], forms: [], detail: null };
  if (!login && !author && home) {
    // 失败日志只传固定标题，不带页面原文、稿件信息或链接。
    const labels = new Set([...doc.querySelectorAll(EJP_LABELS)].map((el) => text(el).replace(/:$/, '').toLowerCase()));
    page.roles = ['Author Tasks', 'Reviewer Tasks', 'Referee Tasks', 'Editor Tasks'].filter((role) => labels.has(role.toLowerCase()));
  }
  // Spectrum 的本地密码框和 CONNECT 入口并列。只识别同刊入口，不沿用页面给出的额外参数。
  if (login && isMsubmit(hostname)) page.connect = links.some(({ form, href }) =>
    form === 'sso_site_redirect' && new URL(href).searchParams.get('site_nm') === 'connect');
  if (login || (!author && other)) return page;

  page.signedIn = links.some((l) => l.form === 'logout');
  const own = author ? links.filter(({ a, form, msId }) => author.contains(a) && (!live || form === 'view_ms' && msId)) : links;
  const ms = params.get('ms_id');
  page.draft = (other ? own : links).some((l) => l.form === 'continue_halted_submission' && (!l.msId || !ms || l.msId === ms));
  const detailPage = ['view_ms', 'status_details'].includes(params.get('form_type'));
  page.detail = (author && ejpDetail(author, page.draft, detailPage)) || (other ? null : ejpDetail(doc, page.draft, detailPage));
  if (!home && !page.detail) page.labels = ejpDiagnosticLabels([...doc.querySelectorAll('th, [role=columnheader]')].slice(0, 40)
    .map((th) => th.querySelector('td') ? '' : pxpLabel(th)));
  if (detailPage) return page;

  const seen = new Set();
  for (const l of own) {
    if (['view_ms', 'status_details'].includes(l.form) && l.msId && !seen.has(l.msId)) {
      seen.add(l.msId);
      page.manuscripts.push({ msId: l.msId, url: l.href });
    }
    if (!l.form || l.perMs || !PXP_FOLDER.test(l.name) || PXP_NOT_FOLDER.test(l.name) || PXP_ACTION.test(l.form)) continue;
    if (gems && !['dt_folder', 'ndt_folder'].includes(l.form)) continue;
    if ((desktop || gems || l.form === 'dt_folder') && /draft|partial|incomplete|withdraw|\(0\)/i.test(l.name)) continue;
    const count = +(/\((\d+)\)\s*$/.exec(l.name)?.[1] || 0);
    if (desktop && (!count || !l.a.matches('.ndt_task_link'))) continue;
    page.folderCount[l.href] = count;
  }
  page.folders = Object.keys(page.folderCount);
  page.forms = [...new Set(own.map((l) => `${l.form}[${[...new URL(l.href).searchParams.keys()].filter((k) => k !== 'form_type').sort()}]`))].slice(0, 30);
  // scanPage 只找后代表格。作者区是行组时单独还原成表格，避免带上其他角色。
  let root = author || doc;
  if (author?.matches('table, tbody')) {
    root = doc.createElement('div');
    const copy = author.cloneNode(true);
    if (author.matches('tbody')) {
      const table = doc.createElement('table');
      table.append(copy);
      root.append(table);
    } else root.append(copy);
  }
  const grid = scanPage(root, url);
  page.rows = grid.rows.filter((r) => r.id && !/draft|partial submission|incomplete/i.test(r.status));
  page.truncated = grid.truncated;
  return page;
}

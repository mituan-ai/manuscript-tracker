import { clean, ownCells, ownRows, text, textWithoutLinks } from './html.js';
import { DOVE_FIELDS, doveDiagnosticLabel, isDoveField } from '../lib/dove.js';
import { DOVE, SESSION_SITES } from '../lib/hosts.js';
import { DOVE_SECTIONS, doveCode, parseDate, stageOf } from '../lib/normalize.js';
import { failureOutline } from '../lib/report.js';

// 只读链接参数，不访问链接。右列可能链接到作者、期刊，取稿号时只认稿件详情页。
function doveLinkId(cells, details = []) {
  let fallback = '';
  for (const cell of [...cells, ...details]) for (const a of cell.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href');
    if (!URL.canParse(href, DOVE)) continue;
    const u = new URL(href, DOVE);
    if (u.origin !== DOVE || u.username || u.password) continue;
    const detailOnly = details.includes(cell);
    if (detailOnly && u.pathname !== '/submission_at_a_glance.php') continue;
    const keys = detailOnly ? ['submission_id'] : ['submission_id', 'manuscript_id', 'id'];
    for (const key of keys) {
      const value = u.searchParams.get(key);
      if (!value || !/^[\w./-]{1,60}$/.test(value) || !/\d/.test(value)) continue;
      if (key !== 'id') return value;
      fallback ||= value;
    }
  }
  return fallback;
}

// 只描述出错的稿件块。右列诊断仍记录是否有任意候选编号。
function doveFailureStructure(block, labels) {
  const tables = block.querySelectorAll('table');
  const columns = [...tables].slice(0, 12).map((table) => {
    let width = 0;
    for (const row of ownRows(table)) width = Math.max(width, ownCells(row).length);
    return width;
  });
  const link = labels[0]?.querySelector('h2 > a');
  const category = (s) => !s ? 'empty' : isDoveField(s) ? 'field' : 'text';
  return {
    tables: tables.length, columns,
    headingLink: link ? category(text(link)) : 'absent',
    ...(link && { headingText: category(text(link.parentElement)) }),
    valueLinkId: !!doveLinkId(labels.map((cell) => cell.nextElementSibling)),
  };
}

function doveHeadingTitle(labels) {
  for (const cell of labels) {
    const link = cell.querySelector('h2 > a');
    if (!link) continue;
    const linked = text(link);
    if (linked && !isDoveField(linked)) return linked;
    // 首行可能只用空锚点定位，标题在同一个 h2 的锚点外。
    if (cell === labels[0] && !linked) {
      const heading = textWithoutLinks(link.parentElement);
      if (heading && !isDoveField(heading) && !doveCode(heading)) return heading;
    }
  }
  return '';
}

const doveSubId = (cell) => DOVE_FIELDS.subId.test(text(cell));

function doveRow(block, labels, subId) {
  const section = block.getAttribute('data-submission_stage');
  const id = (el) => clean(el?.getAttribute('data-submission_id'));
  const dataId = id(block) || id(block.querySelector('[data-submission_id]'));
  const fields = [...block.querySelectorAll('p, div, span, li, dt, th, td, b, strong, label, h2, h3, h4')]
    .filter((el) => !el.querySelector('div, p, dl, table, ul, h2, h3, h4'));
  const labelCells = new Set(labels);
  const isLabel = (el) => labelCells.has(el.closest('td, th'));
  // 值列即使以 Title: 或 Status: 开头，也不能拿来当另一个字段的标签。
  const standalone = fields.filter((el) => {
    const cell = el.closest('td, th');
    return !labelCells.has(cell) && !labelCells.has(cell?.previousElementSibling);
  });
  function field(label, selector) {
    for (const el of standalone) {
      const match = label.exec(text(el));
      if (!match) continue;
      const value = match[1] || (el.matches('dt, th, td, label, strong, b, span') && text(el.nextElementSibling));
      if (value) return value;
    }
    const selected = selector && block.querySelector(selector);
    if (selected && !isLabel(selected) && text(selected)) return text(selected);
    for (const cell of labels) {
      const match = label.exec(text(cell));
      if (!match) continue;
      const value = match[1] || text(cell.nextElementSibling);
      if (value) return value;
    }
    return '';
  }
  // Sub ID 后紧跟历史链接，左列锚点的 id 可能在多篇之间重复。
  const manuscriptId = dataId || (subId ? textWithoutLinks(subId.nextElementSibling).match(/^\d+$/)?.[0] :
    field(DOVE_FIELDS.manuscriptId) || doveLinkId(labels, labels.map((cell) => cell.nextElementSibling)));
  const title = field(DOVE_FIELDS.title, '[itemprop=headline], .title, .manuscript-title, .submission-title') ||
    doveHeadingTitle(labels) ||
    [...block.querySelectorAll('h2, h3, h4')].filter((el) => !isLabel(el)).map(text).find((s) => !/^(?:(?:manuscript|submission) )?(?:title|status|id|number|no\.?|#)(?:$|\s*:)/i.test(s) && !doveCode(s));
  const venue = field(DOVE_FIELDS.venue, '.journal, .journal-name');
  const submitted = field(DOVE_FIELDS.submitted, '.submission-date');
  let status = field(DOVE_FIELDS.status, '.status, .submission-status');
  // 标题、稿号和撤稿按钮都不能用来推断当前状态。
  const lines = fields.filter((el) => !el.children.length && !el.closest('.btn-withdraw_submission'))
    .map(text).filter((s) => s && s !== title && s !== manuscriptId && s !== venue);
  if (!status) status = lines.find((s) => doveCode(s) && stageOf(s, null, 'dove') !== 'unknown');
  if (section === 'rejected' && !/\bwithdrawn\b/i.test(status)) {
    status = lines.find((s) => /\bwithdrawn\b/i.test(s) && !/^(?:title|journal|(?:manuscript|submission) title)\s*:/i.test(s)) || status;
  }
  if (!status) status = section?.replace('_', ' ').replace(/^./, (c) => c.toUpperCase());
  return { manuscriptId, title, venue: venue || 'Dove Medical Press', section, status, submittedAt: parseDate(submitted) };
}

export function dovePage(doc, url) {
  if (!SESSION_SITES.dove.pages.test(url)) return { kind: 'unknown' };
  const path = new URL(url).pathname;
  if (path === '/login_required.php' || path === '/login.php' || doc.querySelector('form[name=login]')) return { kind: 'login' };
  if (doc.querySelector('.g-recaptcha, .h-captcha, .cf-turnstile, #challenge-form, iframe[src*=captcha i], input[name*=captcha i]')) return { kind: 'verification' };
  const heading = [...doc.querySelectorAll('h1')].map(text).find((s) => /^Manuscript Status\s*\(\d+\)$/i.test(s));
  if (path !== '/script_status.php' || !heading) return { kind: 'unknown' };
  const summary = '.html-submission_quick_summary';
  const blocks = [...doc.querySelectorAll(summary + ', table')].filter(el =>
    el.matches(summary) || (!el.closest(summary) && ownRows(el).some(tr => doveSubId(tr.firstElementChild))));
  const count = Number(heading.match(/\d+/)[0]);
  if (count !== blocks.length) return { kind: 'incomplete' };
  if (!count && ![...doc.querySelectorAll('p')].some((p) => text(p) === 'No records.')) return { kind: 'unknown' };
  const rows = [];
  const seen = new Set();
  for (const block of blocks) {
    // 排除值列中的嵌套表格，避免把作者等信息作为标签写入诊断。
    const labels = [...block.querySelectorAll('tr > td:first-child, tr > th:first-child')]
      .filter((cell) => cell.nextElementSibling?.matches('td, th') && !cell.querySelector('table') &&
        !block.contains(cell.parentElement.closest('td, th')));
    const subId = labels.find(doveSubId);
    const row = doveRow(block, labels, subId);
    const missing = ['title', 'manuscriptId'].filter((k) => !row[k]);
    if (!Object.hasOwn(DOVE_SECTIONS, row.section) &&
        !(subId && !row.section && stageOf(row.status, null, 'dove') !== 'unknown')) missing.push('stage');
    if (missing.length) return {
      kind: 'fields', missing, outline: failureOutline(block), structure: doveFailureStructure(block, labels),
      labels: labels.slice(0, 12).map((cell) => cell.querySelector('a') ? '[link]' : doveDiagnosticLabel(text(cell))),
    };
    if (seen.has(row.manuscriptId)) return { kind: 'incomplete' };
    seen.add(row.manuscriptId);
    rows.push(row);
  }
  return { kind: 'list', rows };
}

import { absUrl, clean, formPairs, ownCells, ownRows, text, textWithoutLinks } from './html.js';
import { parseDate } from '../lib/normalize.js';
import { mailKey } from '../lib/ieee-hints.js';

// 不是稿件队列：草稿、邮件、邀请，以及侧栏里同样用 MS_LIST_TO_DISPLAY 的「Start New Submission」「Legacy Instructions」
const S1_SKIP_QUEUE = /draft|unsubmitted|e-?mail|电子邮件|incomplete|invited|invitation|new submission|开始新投稿|instruction/i;

function s1Cells(tr, headers = []) {
  const cells = {};
  for (const [i, td] of ownCells(tr).entries()) {
    const label = td.getAttribute('data-label') || headers[i];
    if (label) cells[label.toLowerCase().replace(/[ /]/g, '')] = td;
  }
  return cells;
}

function s1Rows(doc) {
  const table = doc.getElementById('authorDashboardQueue');
  if (!table) return null;
  const headers = [...table.querySelectorAll(':scope > thead > tr > th')].map(text);
  const rows = [];
  for (const tr of ownRows(table)) {
    if (tr.closest('thead, tfoot')) continue;
    // 部分作者表只有表头。合并单元格的占位行不能按列号解释。
    const cells = s1Cells(tr, tr.children.length === headers.length ? headers : []);
    if (!cells.id) continue;
    const id = text(cells.id).replace(/\s*\(.*$/, '');
    // 作者看板首屏可能直接打开草稿队列，不经过侧栏的队列筛选。
    if (!id || /^draft$/i.test(id)) continue;
    const st = cells.status;
    const people = [];
    for (const nobr of st?.querySelectorAll('nobr') || []) {
      const m = /^([A-Za-z-]{2,8}):\s*(.+)$/.exec(text(nobr));
      if (m) people.push({ role: m[1].toUpperCase(), name: m[2] });
    }
    let lines = [...(st?.querySelectorAll('.pagecontents') || [])].map(textWithoutLinks).filter(Boolean);
    if (!lines.length && st) {
      lines = [textWithoutLinks(st).replace(/Contact Journal/gi, '')];
      for (const p of people) lines[0] = lines[0].replace(`${p.role}: ${p.name}`, '');
      lines = lines.map(clean).filter(Boolean);
    }
    rows.push({
      id,
      title: textWithoutLinks(cells.title),
      status: [...new Set(lines)].join(' / '),
      people,
      created: text(cells.created) || null,
      submitted: text(cells.submitted) || null,
      decisioned: text(cells.decisioned) || null,
      action: textWithoutLinks(cells.action) || null,
    });
  }
  return rows;
}

function s1Review(doc, pairs) {
  const queue = pairs.find(([k]) => k === 'MS_LIST_TO_DISPLAY_FOR_REVIEWER')?.[1];
  if (queue !== '0' && queue !== '2') return null;
  const body = doc.querySelector('table #queueTableTBody');
  if (!body) return null;
  const headers = [...body.closest('table').querySelectorAll('thead th')].map(text);
  const rows = [...body.children].map((tr) => s1Cells(tr, headers));
  if (!rows.some((c) => c.noresults || c.idtitle || c.id)) return null;
  const tasks = [], invited = queue === '2';
  let skipped = false;
  for (const cells of rows) {
    if (cells.noresults) continue;
    // ID/Title 同格，只取开头可确认的稿号。不能把换行后的标题拼进稿号。
    const field = cells.idtitle || cells.id;
    for (const el of field?.querySelectorAll('br, div, p') || []) el.before(' ');
    const id = /^[a-z][\w-]*-\d+(?:\.R\d+)?(?=\s|$)/i.exec(text(field))?.[0];
    // 审稿期限可能跨年，不能用投稿日期的缺年推断。
    const due = parseDate(text(cells.duedate).match(/^(?:\d{1,2}-[a-z]{3}-\d{4}|\d{4}-\d{2}-\d{2})\b/i)?.[0]);
    if (!id || (!invited && due == null)) { skipped = true; continue; }
    tasks.push({ id, revision: /\.R\d+$/i.test(id) || /revision/i.test(text(cells.type)), due, invited });
  }
  return { queue, tasks, skipped };
}

function s1Queues(doc, pairs) {
  const queues = [];
  for (const a of doc.querySelectorAll('a[href*="MS_LIST_TO_DISPLAY"]')) {
    const m = /MS_LIST_TO_DISPLAY'\s*,\s*'?(\d+)'?/.exec(a.getAttribute('href'));
    if (!m) continue;
    const name = text(a).replace(/^\d+\s+/, '');
    queues.push({ value: m[1], name, skip: S1_SKIP_QUEUE.test(name) });
  }
  const current = pairs.find(([k]) => k === 'MS_LIST_TO_DISPLAY')?.[1] ?? null;
  const seen = new Set();
  return {
    current,
    queues: queues.filter((q) => q.value !== current && !seen.has(q.value) && seen.add(q.value)),
  };
}

// 仅取当前访问者资料，不匹配编辑、合著者或表单内的邮箱。只读脚本文本，不执行。
function queueComplete(doc, rows) {
  const nav = doc.getElementById('navigationDIV');
  if (!nav) return;
  const expected = text(nav.querySelector('li.active > span'));
  if (expected && /^\d+$/.test(expected) && Number(expected) !== rows.length) return;
  for (const a of nav.querySelectorAll('li.nav-submenu:not(.active) > a')) {
    if (!S1_SKIP_QUEUE.test(text(a)) && !/MS_LIST_TO_DISPLAY'\s*,\s*'?\d+/.test(a.getAttribute('href'))) return;
  }
  return true;
}

// 资料邮箱可以和登录名不同。只认访问者自己的字段，不读稿件中的联系人。
function authorVisitor(doc) {
  for (const script of doc.querySelectorAll('script')) {
    const visitor = /\binitializePendoMetadata\s*\(\s*\{\s*visitor\s*:\s*\{([^{}]{1,2000})\}/.exec(script.textContent)?.[1];
    if (!visitor) continue;
    const email = mailKey(/\bemail\s*:\s*["']([^"']+)["']/.exec(visitor)?.[1]);
    const id = mailKey(/\bid\s*:\s*["']([^"']+)["']/.exec(visitor)?.[1]);
    const userId = /\b(?:userId|userID|user_id|loginName)\s*:\s*["']([^"']{1,254})["']/.exec(visitor)?.[1]?.trim();
    const person = /\bperson_id\s*:\s*["']?([1-9]\d{0,19})["']?\s*(?:,|$)/.exec(visitor)?.[1];
    // 资料邮箱可用于展示。账号关联和缺稿提示仍只采用与 visitor.id 一致的邮箱。
    if (person || userId || (email && id === email))
      return { person, userId, ...(id === email ? { email } : { displayEmail: email }) };
  }
}

export function s1Page(doc, url) {
  const form = doc.forms?.[0] || doc.querySelector('form');
  const pairs = formPairs(form);
  const html = doc.documentElement?.outerHTML || '';
  const role = (page) => /'XIK_CUR_ROLE_ID'\s*,\s*'([^']+)'/.exec(
    doc.querySelector('a[href*="XIK_CUR_ROLE_ID"][href*="' + page + '"]')?.getAttribute('href'))?.[1] || null;
  const roleId = role('AUTHOR_VIEW_MANUSCRIPTS');
  const pageName = pairs.find(([k]) => k === 'PAGE_NAME')?.[1] || /\bvar\s+(?:AKA_)?PAGE_NAME\s*=\s*['"]([^'"]+)['"]/.exec(html)?.[1] || null;
  let rows = s1Rows(doc);
  // 空作者看板可能只显示说明和邮件。首页也有 Author 链接，缺表本身不能证明没有稿件。
  if (!rows && pageName === 'AUTHOR_VIEW_MANUSCRIPTS' && roleId &&
      pairs.some(([k, v]) => k === 'XIK_CUR_ROLE_ID' && v === roleId) &&
      pairs.some(([k, v]) => k === 'XIK_CUR_USER_ID' && v.trim())) {
    const links = [...doc.querySelectorAll('#navigationDIV a')];
    if (links.length && links.every((a) => S1_SKIP_QUEUE.test(text(a)))) rows = [];
  }
  const hasPassword = !!doc.querySelector('input[type=password]');
  const loginError = text(doc.querySelector('#notificationDiv .alert-error, #notificationDiv .alert-danger, .alert-error'));
  let kind = 'unknown';
  if (hasPassword && doc.querySelector('[name=USERID], #USERID')) kind = 'login';
  else if (rows) kind = 'dashboard';
  else if (roleId) kind = 'menu';
  else if (form) kind = 'boot';
  const active = doc.querySelector('#navigationDIV li.active');
  const skippedQueue = !!active && S1_SKIP_QUEUE.test(text(active));
  const visitor = kind === 'dashboard' && authorVisitor(doc);
  return {
    kind,
    url,
    title: text(doc.querySelector('title')),
    journal: text(doc.querySelector('a.brand')) || null, // 页面顶部的期刊全名
    action: form ? absUrl(form.getAttribute('action') || url, url) : null,
    pairs,
    roleId,
    reviewerRoleId: role('REVIEWER_VIEW_MANUSCRIPTS'),
    review: s1Review(doc, pairs),
    pageName,
    loginAction: /var loginAction\s*=\s*'([^']+)'/.exec(html)?.[1] || null,
    homePage: /var homePage\s*=\s*'([^']+)'/.exec(html)?.[1] || null,
    loginError,
    rows,
    ...(kind === 'dashboard' && { visitor, skippedQueue, authorEmail: queueComplete(doc, rows) ? visitor?.email : undefined }),
    ...s1Queues(doc, pairs),
  };
}

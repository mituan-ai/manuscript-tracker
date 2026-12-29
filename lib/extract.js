// 页面解析：输入 Document，输出纯 JSON。
// 在 offscreen 文档里用浏览器的 DOMParser 运行；测试时用 linkedom 运行同一份代码。

import { hotcrpHome } from './hotcrp.js';
import { NOT_AUTHOR_HEADING, scanPage, columnOf, journalXList, ojs2Rows, ojs2Page } from './scan.js'; // 其他投稿系统的通用识别
import { ameSubmittedAt, DOVE_SECTIONS, doveCode, parseDate, stageOf } from './normalize.js';
import { emIdentity } from './em-login.js';
import { emReviewTable } from './reviews.js';
import { ojs2Login, ojsToken, ojsUser } from './ojs.js';
import { easychairPage } from './easychair.js';
import { ejpJournal } from './ejp.js';
import { ejpDiagnosticLabels, failureOutline } from './report.js';
import { DOVE_FIELDS, doveDiagnosticLabel, isDoveField } from './dove.js';
import { EDAS, OPTICA, opticaLogin, DOVE, MSTRACK, INDERSCIENCE, ES_LISTS, esJournal, esHome, isGems, isMsubmit, NESTOR, nestorJournal, nestorLogin, SESSION_SITES } from './hosts.js';

const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
const text = (el) => clean(el?.textContent);

/** 去掉元素里的链接后取文本（例如标题单元格里的 "View Submission"）。 */
function textWithoutLinks(el) {
  if (!el) return '';
  const copy = el.cloneNode(true);
  for (const a of copy.querySelectorAll('a, script, style')) a.remove();
  return text(copy);
}

/** 按浏览器提交表单的规则收集字段（跳过按钮和未勾选的复选框）。 */
export function formPairs(form) {
  if (!form) return [];
  const els = form.elements?.length ? [...form.elements] : [...form.querySelectorAll('input, select, textarea')];
  const pairs = [];
  for (const el of els) {
    const name = el.getAttribute('name');
    if (!name) continue;
    const tag = el.tagName.toUpperCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (['button', 'submit', 'image', 'reset', 'file'].includes(type) || tag === 'BUTTON') continue;
    if ((type === 'checkbox' || type === 'radio') && !el.hasAttribute('checked')) continue;
    let value;
    if (tag === 'SELECT') {
      const opt = el.querySelector('option[selected]') || el.querySelector('option');
      value = opt ? opt.getAttribute('value') ?? text(opt) : '';
    } else if (tag === 'TEXTAREA') value = el.textContent;
    else value = el.getAttribute('value') ?? '';
    pairs.push([name, value]);
  }
  return pairs;
}

const absUrl = (href, base) => {
  try {
    return new URL(href, base).href;
  } catch {
    return href;
  }
};

/** 表格的直接行（不含嵌套表格里的行）。 */
function ownRows(table) {
  return [...table.querySelectorAll('tr')].filter((tr) => tr.closest('table') === table);
}
const ownCells = (tr) => [...tr.children].filter((c) => /^(TD|TH)$/i.test(c.tagName));

// ───────────────────────── IEEE ScholarOne ─────────────────────────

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
  const rows = [];
  for (const tr of ownRows(table)) {
    const cells = s1Cells(tr);
    if (!cells.id) continue;
    const id = text(cells.id).replace(/\s*\(.*$/, '');
    // 作者看板首屏可能直接打开草稿队列，不经过侧栏的队列筛选。
    if (/^draft$/i.test(id)) continue;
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
    ...s1Queues(doc, pairs),
  };
}

// ───────────────────────── IFAC PaperPlaza ─────────────────────────

function ppRows(doc) {
  for (const table of doc.querySelectorAll('table')) {
    const rows = ownRows(table);
    const headerIdx = rows.findIndex((tr) => ownCells(tr).some((c) => /^Submission number$/i.test(text(c))));
    if (headerIdx < 0) continue;
    const header = ownCells(rows[headerIdx]).map((c) => text(c).toLowerCase());
    const col = (re) => header.findIndex((h) => re.test(h));
    const idx = {
      id: col(/^submission number/),
      version: col(/^version/),
      type: col(/^type/),
      status: col(/^status/),
      title: col(/^title/),
      authors: col(/^authors/),
      received: col(/first received/),
      latest: col(/latest action/),
      action: col(/required action/),
    };
    const out = [];
    for (const tr of rows.slice(headerIdx + 1)) {
      const cells = ownCells(tr);
      if (cells.length < header.length - 1) continue;
      const cell = (k) => (idx[k] >= 0 ? cells[idx[k]] : null);
      const id = text(cell('id'));
      if (!/\d/.test(id)) continue;
      out.push({
        id,
        version: text(cell('version')),
        type: text(cell('type')),
        status: text(cell('status')),
        title: text(cell('title')),
        authors: text(cell('authors')),
        received: cell('received')?.getAttribute('value') || text(cell('received')) || null,
        latest: cell('latest')?.getAttribute('value') || text(cell('latest')) || null,
        action: text(cell('action')).replace(/^None$/i, '') || null,
      });
    }
    return out;
  }
  return null;
}

export function ppPage(doc, url) {
  const html = doc.documentElement?.outerHTML || '';
  const form = doc.forms?.[0] || doc.querySelector('form');
  const commands = [...new Set([...html.matchAll(/command\('([A-Za-z0-9_]+)'\)/g)].map((m) => m[1]))];
  const enterLinks = [];
  for (const a of doc.querySelectorAll('a[href*="login.pl?PIN="]')) {
    const href = absUrl(a.getAttribute('href'), url);
    const row = a.closest('tr');
    enterLinks.push({ href, text: text(a), context: text(row || a.parentElement).slice(0, 200) });
  }
  const errEl = [...doc.querySelectorAll('font[color], .error, .alert, span[style*="red"], b')].find((e) =>
    /incorrect|invalid|not (valid|recognized|found)|failed|wrong|denied|locked/i.test(text(e)),
  );
  return {
    url,
    title: text(doc.querySelector('title')),
    hasPassword: !!doc.querySelector('input[type=password]'),
    action: form ? absUrl(form.getAttribute('action') || url, url) : null,
    pairs: formPairs(form),
    // 会议页的 command() 会在命令后加 ".x"，期刊页（external.v2.js）不加
    commandSuffix: /Command\.value\s*=\s*commandValue\s*\+\s*'\.x'/.test(html) ? '.x' : '',
    commands,
    enterLinks,
    loginError: errEl ? text(errEl).slice(0, 200) : null,
    securityViolation: /Security violation/i.test(html),
    rows: ppRows(doc),
  };
}

// ───────────────────────── TCCT CMS ─────────────────────────

export function tcctAuthor(doc, url) {
  let rows = null;
  for (const table of doc.querySelectorAll('table')) {
    const trs = ownRows(table);
    const headerIdx = trs.findIndex((tr) => ownCells(tr).some((c) => text(c) === '投稿编号'));
    if (headerIdx < 0) continue;
    const header = ownCells(trs[headerIdx]).map(text);
    const col = (name) => header.indexOf(name);
    rows = [];
    for (const tr of trs.slice(headerIdx + 1)) {
      const cells = ownCells(tr);
      const get = (name) => (col(name) >= 0 ? cells[col(name)] : null);
      const id = text(get('投稿编号'));
      if (!/^\d+$/.test(id)) continue;
      const info = get('基本信息');
      const infoText = text(info);
      const title = /题目[:：]\s*(.+?)(?=\s*(作者|Authors?|关键词|摘要)[:：]|$)/.exec(infoText)?.[1] || infoText;
      rows.push({
        id,
        type: text(get('投稿类型')),
        title: clean(title),
        track: text(get('所属方向')),
        status: text(get('当前状态')),
        fee: text(get('付费信息')) || null,
      });
    }
    break;
  }
  const short = [...doc.querySelectorAll('td.bkHeader b, .bkHeader b')].map(text).find((t) => /\d{4}/.test(t)) || null;
  return {
    url,
    loggedIn: !doc.getElementById('loginform') && !doc.querySelector('input[type=password]'),
    confShort: short,
    confName: text(doc.querySelector('h3')) || null,
    rows,
  };
}

export function tcctConfids(doc) {
  const ids = new Set();
  for (const a of doc.querySelectorAll('a[href*="author.php?confid="]')) {
    const m = /confid=(\d+)/.exec(a.getAttribute('href'));
    if (m) ids.add(Number(m[1]));
  }
  return [...ids].sort((a, b) => b - a);
}

function edasPaperId(tr) {
  for (const a of tr.querySelectorAll('a[href*="showPaper.php"]')) {
    const href = a.getAttribute('href');
    if (!URL.canParse(href, EDAS)) continue;
    const u = new URL(href, EDAS);
    const id = u.searchParams.get('m');
    if (u.origin === EDAS && u.pathname === '/showPaper.php' && /^\d+$/.test(id)) return id;
  }
}

function edasPage(doc, url) {
  const title = text(doc.querySelector('title'));
  // 会话过期时，列表 GET 也可能只返回一段跳转脚本，后台不会执行它。
  if (/^EDAS login$/i.test(title) || doc.querySelector('#login-form') ||
      [...doc.querySelectorAll('script')].some(s => /^\s*redirect\(\s*['"](?:https:\/\/edas\.info\/|\/)?login\.php[?'"]/.test(s.textContent)))
    return { login: true };
  const user = /^Conferences, journals, and grants containing my submissions EDAS \((\d+) - /.exec(title)?.[1];
  const main = doc.querySelector('#main'); // 导航栏本身也用表格排版
  if (!user || !main) return null;
  const query = new URL(url).searchParams;
  if (!query.has('past')) return { user };
  if (query.get('p') !== user || main.querySelector('a[href*="listConferencesAuthor.php?past=1"]')) return null;

  // 实样空列表只有说明文字。非空表按列名推断，页面说明里的截止日期不能当成投稿日期。
  const tables = main.querySelectorAll('table');
  if (!tables.length) {
    if (main.querySelector('a[href*="showPaper.php"], [role=table], [role=grid]')) return null;
    return /^All papers and proposals\b/i.test(text(main.querySelector('p'))) ? { rows: [] } : null;
  }
  const rows = [];
  let missed = false;
  for (const table of tables) {
    const [head, ...body] = ownRows(table);
    const columns = head ? ownCells(head).map(c => {
      const label = text(c);
      return /^conference\s*(?:\/|or|,)\s*journal\b/i.test(label) ? 'journal' : columnOf(label);
    }) : [];
    if (!columns.includes('title') || !columns.includes('status') || !body.length) { missed = true; continue; }
    for (const tr of body) {
      const cells = ownCells(tr);
      const get = name => text(cells[columns.indexOf(name)]);
      const manuscriptId = /^#?\s*(\d+)$/.exec(get('id'))?.[1] || edasPaperId(tr);
      const title = get('title'), status = get('status');
      if (!manuscriptId || !title || !status || cells.length !== columns.length) { missed = true; continue; }
      rows.push({ manuscriptId, title, status, venue: get('journal') || 'EDAS',
        submittedAt: parseDate(get('submitted')), updatedAt: parseDate(get('updated')) });
    }
  }
  return { rows, missed };
}

// cmsworkshops 的修改稿入口也有 PaperNum 和 AccessCode。只认查状态的表单和按钮。
function cmsForm(doc) {
  const form = doc.querySelector('input[type=password][name=AccessCode]')?.closest('form');
  if (!form || !/^post$/i.test(form.getAttribute('method')) || !/^FindPaperStatus\.asp$/i.test(form.getAttribute('action')) ||
      !form.querySelector('input[name=PaperNum]') || !form.querySelector('input[name=Action][value=FindPaper]')) return null;
  const button = form.querySelector('input[type=submit][name=FindPaperNum]')?.getAttribute('value');
  return ['Find Paper', 'Find Submission'].includes(button) ? button : null;
}

// IEICE 英文查询表单。成功页只见过脱敏骨架，仅在稿件信息表中读标签，忽略各审稿人的状态。
function ieiceForm(doc) {
  const form = doc.querySelector('input[name=txtPaperPass]')?.closest('form');
  if (!form?.querySelector('input[name=__VIEWSTATE]') || !form.querySelector('input[name=txtPaperId]')) return null;
  return formPairs(form);
}

function ieicePage(doc) {
  if (/Not found\s*-\s*Manuscript ID\b/i.test(text(doc.body))) return { rejected: true };
  const table = doc.getElementById('tblPaperInfo');
  const out = {};
  for (const tr of table ? ownRows(table) : []) {
    const [label, value] = ownCells(tr).map(text);
    if (!value) continue;
    if (/\bdate\b/i.test(label)) {
      if (/submi|recei/i.test(label)) out.submittedAt = parseDate(value);
      else if (/decision/i.test(label)) out.decidedAt = parseDate(value);
      else if (/status|update|^date\s*:?$/i.test(label)) out.updatedAt = parseDate(value);
    } else if (/\bid\b/i.test(label)) out.manuscriptId = value.toUpperCase();
    else if (/\bstatus\b/i.test(label)) out.status = value;
    else if (/\btitle\b/i.test(label)) out.title = value;
  }
  return out;
}

// ───────────────────────── APS 稿件状态查询 ─────────────────────────
// authors.aps.org/Submissions/status?accode=…&author=… 的结果页。查不到时是 "No match found"（实测）；
// 查到时的页面没有拿到真实样本，按"带日期的事件列表，新的在前"宽松识别（APS 帮助文档的描述）。

const APS_DATE = /\b(\d{4}-\d{2}-\d{2}|\d{1,2}[ -][A-Z][a-z]{2,8}\.?[ -]\d{2,4}|[A-Z][a-z]{2,8}\.? \d{1,2},? \d{4}|\d{1,2}[A-Z][a-z]{2}\d{2,4})\b/;

function apsLabel(doc, re, inline = false) {
  const labels = 'dt, th, b, strong, label, td, span';
  for (const el of doc.querySelectorAll(inline ? labels + ', div, p' : labels)) {
    const [label, value] = inline && !el.children.length ? text(el).split(/:\s*/, 2) : [text(el)];
    if (!re.test(label)) continue;
    const tail = inline && el.nextSibling?.nodeType === 3 && text(el.nextSibling).replace(/^:\s*/, '');
    const v = value || tail || text(el.nextElementSibling);
    if (v && v.length < 500) return v;
  }
  return null;
}

export function apsStatus(doc, url) {
  const body = text(doc.body);
  if (/No match found/i.test(body)) return { found: false, url };
  const events = [];
  for (const tr of doc.querySelectorAll('tr')) {
    const cells = [...tr.children].map(text).filter(Boolean);
    if (cells.length < 2) continue;
    const di = cells.findIndex((c) => c.length <= 40 && APS_DATE.test(c));
    if (di < 0) continue;
    const ev = cells.filter((_, i) => i !== di).join(' · ');
    if (ev) events.push({ date: APS_DATE.exec(cells[di])[0], text: ev.slice(0, 200) });
  }
  if (!events.length)
    for (const el of doc.querySelectorAll('li, dd')) {
      const t = text(el);
      const m = APS_DATE.exec(t);
      if (!m || t.length > 300) continue;
      const ev = clean(t.replace(m[0], '').replace(/^[\s:–—-]+/, ''));
      if (ev) events.push({ date: m[0], text: ev });
    }
  return {
    found: events.length > 0,
    url,
    title: apsLabel(doc, /^title:?$/i),
    journal: apsLabel(doc, /^journal:?$/i, true),
    status: apsLabel(doc, /^(current )?status:?$/i),
    events: events.slice(0, 50),
  };
}

// AMS 尚无作者页实样。按标签读纵向明细、横向表格和普通的「标签: 值」。
const AMS_FIELDS = {
  customer: /^(ams id|customer code)$/i,
  article: /^article (id|number|no\.?)$/i,
  manuscript: /^(manuscript|paper|submission|ms)( (id|number|no\.?|#))?$/i,
  title: /^((article|manuscript|paper) )?title$/i,
  journal: /^journal( name| title)?$/i,
  status: /^((current|submission|manuscript|article|production|review) )?(status|stage)$/i,
  decision: /^(editorial |final |latest )?decision$/i,
  submitted: /^(date submitted|submitted( on)?|submission date|received)$/i,
  updated: /^(last updated|updated|status date)$/i,
  decided: /^(decision date|date of decision|decided)$/i,
};
const amsField = (s) => Object.keys(AMS_FIELDS).find((k) => AMS_FIELDS[k].test(s.replace(/\s*[:：]$/, '')));

export function amsPage(doc) {
  const data = {};
  const body = text(doc.body);
  if (doc.querySelector('input[type=password]') || /\b(expired|invalid) (link|token|key)\b|\b(link|token|key) (has |is )?(expired|invalid|no longer valid)\b|(?:please|must) (?:log|sign) ?in|(?:login|sign[- ]?in) (?:is )?required|^\s*(?:log|sign) ?in\s*$/i.test(body))
    return { expired: true };
  const add = (key, value) => {
    if (key && value && value.length <= 500 && !/^(-+|n\/a)$/i.test(value)) data[key] ||= value;
  };
  for (const table of doc.querySelectorAll('table')) {
    const rows = ownRows(table).map(ownCells);
    for (let i = 0; i < rows.length; i++) {
      const cells = rows[i];
      const keys = cells.map((c) => amsField(text(c)));
      const next = rows[i + 1];
      const header = cells.every((c) => c.matches('th')) ||
        cells.every((c) => c.matches('td')) && keys.filter(Boolean).length >= 2 && !amsField(text(next?.[0]));
      if (header && next?.length === cells.length) {
        keys.forEach((k, j) => add(k, text(next[j])));
        i++;
      } else if (cells.length === 2 && !cells[1].matches('th')) add(keys[0], text(cells[1]));
    }
  }
  for (const el of doc.querySelectorAll('dt, b, strong, label, span, p, div, li, td')) {
    const s = text(el);
    const key = amsField(s);
    if (key && !el.matches('td') && !el.closest('th')) {
      const tail = el.nextSibling;
      const inline = tail?.nodeType === 3 && clean(tail.textContent.replace(/^\s*[:：]/, ''));
      add(key, inline || text(el.nextElementSibling));
    } else if (!el.children.length || el.matches('p, li, td, div') && el.children.length === 1) {
      const m = /^([^:：]{1,32})[:：]\s*(.+)$/.exec(s);
      if (m) add(amsField(m[1].trim()), m[2]);
    }
  }
  data.manuscript ||= data.article;
  return data;
}

export function amsForm(doc, url) {
  const form = [...doc.querySelectorAll('form')].find((f) => f.querySelector('[name=customer_code]') && f.querySelector('[name=manid]'));
  if (!form || !url.startsWith(MSTRACK)) return null;
  const action = absUrl(form.getAttribute('action') || url, url);
  if (!action.startsWith(MSTRACK)) return null;
  const track = form.querySelector('[name=track]');
  if (!track) return null;
  return { action, post: /^post$/i.test(form.getAttribute('method')), pairs: formPairs(form), track: track.getAttribute('value') ?? text(track) };
}

// ───────────────────────── AIP Publishing（Peer X-Press，eJournalPress） ─────────────────────────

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
    let u;
    try {
      u = new URL(a.getAttribute('href'), base);
    } catch {
      continue;
    }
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

// ───────────────────────── Springer Nature Snapp ─────────────────────────

// 稿件详情页 /submission-details/<uuid>（第三方扩展实测的地址；列表页有稿件时的结构还没见过）
const SNAPP_DETAIL = /^\/submission-details\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i;

// 详情页里各节的标题：状态那句之后、或字段之间遇到它们就说明已经出了那一节
const SNAPP_SECTION = /^(current status|progress so far|your submission|news about|need help|last update)/i;
const ARIA_CURRENT = '[aria-current]:not([aria-current="false"]):not([aria-current=""])';

// 统一后台的状态和刊名与标题同级。入口可能带登录参数，仅用于区分同刊同题的卡片，不访问、不入库。
function snLinkPage(doc) {
  const cards = [];
  const samples = [];
  const list = 'ul.c-research-content-card-list';
  const articles = new Set(doc.querySelectorAll(list + ' > li > article.rp-c-research-content-card'));
  // 外层标签或类名也可能变了。检查未命中选择器的列表项，不把它们当成稿件。
  const matched = new Set([...articles].map((node) => node.parentElement));
  const unmatched = [...doc.querySelectorAll(list + ' > *')].filter((node) => !matched.has(node));
  let missed = 0;
  for (const node of [...articles, ...unmatched]) {
    const a = node.querySelector('h2 > a[href]') || node.querySelector('h2 > a');
    const heading = a?.parentElement || node.querySelector('h2');
    const journal = heading?.nextElementSibling;
    const status = journal?.nextElementSibling;
    const time = node.querySelector('time');
    const href = a?.getAttribute('href');
    const u = URL.canParse(href) ? new URL(href) : null;
    const validUrl = !!u && u.protocol === 'https:' && !u.port && !u.username && !u.password;
    const title = text(a) || text(heading);
    const venue = journal?.matches('span') && text(journal);
    const stage = status?.matches('div') && text(status);
    const article = articles.has(node);
    if (!article || !title || !venue || !stage) {
      missed++;
      if (samples.length < 5) samples.push({ article, title: !!text(heading), journal: !!venue, status: !!stage,
        href: !!href, validUrl, time: !!time, outline: failureOutline(node, 1200) });
      continue;
    }
    // 相对链接和未知协议不能说明来自哪套投稿系统。链接只参与区分同题卡片，不打开。
    const site = u && /^https?:$/.test(u.protocol) && !u.username && !u.password ? u.hostname : '';
    cards.push({ title, venue, status: stage, site, validUrl, target: u?.href || href || '',
      updated: time?.getAttribute('datetime') || text(time) });
  }
  const label = [...doc.querySelectorAll('span')].map(text).find((t) => /^[\d,]+ submissions?$/i.test(t));
  const count = label ? parseInt(label.replaceAll(',', ''), 10) : null;
  const gap = count > cards.length + missed;
  return {
    login: !!doc.querySelector('#login-email, input[type="password"]'),
    empty: !articles.size && (!!doc.querySelector('.rp-c-research-content-empty-state--submissions') ||
      /no active submissions/i.test(text(doc.querySelector('[data-test="empty-state-message-heading"]')))),
    count,
    failure: missed || gap ? { count, parsed: cards.length, missed, samples,
      outline: gap ? failureOutline(doc.querySelector(list) || doc.querySelector('main') || doc.body, 2000) : '' } : null,
    cards,
  };
}

/**
 * Snapp 的「Your submissions」列表页和稿件详情页（2026-12 核实：没登录时跳到 idp*.springernature.com 的登录页；
 * 没有稿件时列表显示「No records found」，草稿不在列表里）。详情页的结构照用户截图：CURRENT STATUS 下面一句状态，
 * 「Last update: 01 December 2026」，「Progress so far」列出走过的步骤（当前一步有 aria-current），
 * 「Your submission」里有 Title、Type、Journal。都按文字找、限定在各自那一节里，找不到就留空，不去别处猜。
 */
export function snappPage(doc, url) {
  const u = new URL(url);
  if (u.origin === 'https://link.springernature.com') return snLinkPage(doc);
  const details = new Map();
  for (const a of doc.querySelectorAll('a[href]')) {
    let h;
    try {
      h = new URL(a.getAttribute('href'), url);
    } catch {
      continue;
    }
    const m = h.origin === u.origin && SNAPP_DETAIL.exec(h.pathname);
    if (m && !details.has(m[1].toLowerCase())) details.set(m[1].toLowerCase(), h.origin + h.pathname);
  }
  // 按文档顺序的全部元素；leafAt(re)：文字匹配 re、自己没有子元素的第一个元素的位置
  const all = [...doc.body.querySelectorAll('*')];
  const leafAt = (re, from = 0) => all.findIndex((el, i) => i >= from && !el.children.length && re.test(text(el)));
  const after = (i, pick, stop = SNAPP_SECTION) => {
    for (let j = i + 1; j < all.length && j < i + 60; j++) {
      const t = text(all[j]);
      if (!all[j].children.length && stop.test(t)) return null;
      if (pick(all[j], t)) return all[j];
    }
    return null;
  };
  // 状态：CURRENT STATUS 之后、下一节之前的第一个标题（「Last update」那行跳过）
  const si = leafAt(/^current status$/i);
  const statusEl = si < 0 ? null : after(si, (el, t) => /^H[1-4]$/i.test(el.tagName) && t && !/^last update/i.test(t), /^(progress so far|your submission|news about|need help)/i);
  // 当前一步：Progress so far 之后最近的列表里带 aria-current 的一项；这一节只列走过的步骤，没有标记时取最后一项
  const pi = leafAt(/^progress so far$/i);
  const list = pi < 0 ? null : after(pi, (el) => /^(OL|UL)$/i.test(el.tagName), /^(your submission|need help)/i);
  const steps = list ? [...list.children].filter((li) => /^LI$/i.test(li.tagName)).map((li) => ({ text: text(li), current: li.matches(ARIA_CURRENT) || !!li.querySelector(ARIA_CURRENT) })) : [];
  const step = (steps.find((x) => x.current) || steps[steps.length - 1])?.text || null;
  // 字段：Your submission 之后，文字是「Title」或「Title:」的元素，取紧跟的那个元素（<th> 只配 <td>）
  const yi = leafAt(/^your submission$/i);
  const field = (re) => {
    if (yi < 0) return null;
    const label = after(yi, (el, t) => re.test(t) && !el.children.length, /^(need help)/i);
    const next = label?.nextElementSibling;
    if (!next || (/^TH$/i.test(label.tagName) && !/^TD$/i.test(next.tagName))) return null;
    const v = text(next);
    return v && v.length < 600 ? v : null;
  };
  const updated = /last update:?\s*(\d{1,2} [A-Za-z]+ \d{4})/i.exec(text(doc.body))?.[1] || null;
  const detail = SNAPP_DETAIL.exec(u.pathname);
  const status = text(statusEl) || null;
  const lists = doc.querySelectorAll('.c-submissions-list');
  return {
    login: /^idp[\w-]*\.springernature\.com$/i.test(u.hostname),
    list: lists.length > 0,
    // 只有一个列表、里面写着 No records found、也没有稿件链接，才算真的没有稿件
    empty: lists.length === 1 && /no records found/i.test(text(lists[0])) && !details.size,
    next: [...doc.querySelectorAll('a[rel~=next], [aria-label*="next page" i]')].length > 0,
    details: [...details.entries()].map(([id, href]) => ({ id, url: href })),
    detail: detail && (status || step) && {
      id: detail[1].toLowerCase(),
      status: status || step,
      step,
      updated,
      title: field(/^title:?$/i),
      type: field(/^(article )?type:?$/i),
      journal: field(/^journal:?$/i),
      manuscriptId: field(/^(submission|manuscript|reference)\s*(id|number|no\.?):?$/i),
    },
  };
}

/** MDPI 稿件号：期刊缩写-数字，例如 jcm-4360823、diagnostics-4355536（2026-12 列表接口实测）。前后不能再连着字母、数字或连字符。 */
const MDPI_ID = /(?<![\w-])([a-z][a-z0-9]{1,30}-\d{5,9})(?![\w-])/i;
const MDPI_IDS = new RegExp(MDPI_ID.source, 'gi');
const INVISIBLE = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|SELECT|OPTION|BUTTON)$/i;
const BLOCK = /^(DIV|P|LI|UL|OL|DL|DT|DD|TR|TD|TH|TABLE|TBODY|THEAD|SECTION|ARTICLE|HEADER|FOOTER|H[1-6]|FORM|FIELDSET)$/i;
const MANY = Symbol('many');

/**
 * MDPI「Co-Authored Manuscripts」页（你是共同作者的稿件）：服务器渲染，没有接口。
 * 没有稿件时写着「There are no co-authored manuscripts.」（2026-12 实测）。有稿件时的排版没有样本，所以宁可认不出也不认错：
 * 按稿件号找到每一篇；在表格里按表头取列（表头要明确写着 Status 之类），否则取只含这一篇稿件号的块，从「Status: …」这样
 * 带冒号的字段里取状态。认不出状态的稿件不算，交给调用方提示。
 * 返回 { empty, rows, ids: 页面上的稿件号个数, more: 有下一页的迹象, unknown: 页面结构对不上 }。
 */
export function mdpiCoAuthored(doc, url) {
  const main = doc.querySelector('#maincol');
  if (!main) return { empty: false, rows: [], ids: 0, unknown: true };
  // 一遍自底向上：每个元素里有哪些稿件号（没有 / 唯一一个 / 多个），之后查询都是 O(1)
  const idOf = new Map();
  const ids = new Set(); // 页面上看得见的全部稿件号（用来判断有没有认全）
  const visit = (el) => {
    if (INVISIBLE.test(el.tagName)) return null;
    let id = null;
    for (const n of el.childNodes) {
      const v = n.nodeType === 3 ? [...new Set([...(n.nodeValue || '').matchAll(MDPI_IDS)].map((m) => m[1].toLowerCase()))] : n.nodeType === 1 ? [visit(n)] : [];
      if (n.nodeType === 3) v.forEach((x) => ids.add(x));
      for (const x of v) if (x) id = id && id !== x ? MANY : x;
    }
    idOf.set(el, id);
    return id;
  };
  visit(main);
  // 没有稿件号、又写着没有稿件，才算真的没有
  if (!ids.size && /there are no co-authored manuscripts/i.test(text(main))) return { empty: true, rows: [], ids: 0 };
  const cut = (t, n) => (t || '').slice(0, n);
  const lines = (block) => {
    // 块里的「行」：不再包含块级元素的块级元素（<div><b>Status:</b> Under review</div> 是一行「Status: Under review」）
    const out = [];
    const walk = (el) => {
      if (INVISIBLE.test(el.tagName)) return;
      const kids = [...el.children].filter((c) => !INVISIBLE.test(c.tagName));
      if (el !== block && BLOCK.test(el.tagName) && !kids.some((c) => BLOCK.test(c.tagName) || c.querySelector?.(BLOCK_SEL))) {
        const t = visibleText(el);
        if (t) out.push(t);
        return;
      }
      kids.forEach(walk);
    };
    walk(block);
    return out.length ? out : [visibleText(block)].filter(Boolean);
  };
  const linkIn = (el) => {
    for (const a of el.querySelectorAll('a[href]')) {
      try {
        const u = new URL(a.getAttribute('href'), url);
        if (u.origin === new URL(url).origin && /^\/user\/manuscripts\/(review_info|status|view)\//i.test(u.pathname)) return u.href;
      } catch {}
    }
    return null;
  };
  const rows = [];
  const done = new Set();
  const add = (id, block, f) => {
    if (!f.status || done.has(id) || /incomplete|draft/i.test(f.status)) return;
    done.add(id);
    rows.push({ id, title: cut(f.title, 400), status: cut(f.status, 200), journal: cut(f.journal, 120) || null, submitted: cut(f.submitted, 40) || null, url: linkIn(block) });
  };
  // 表格：前几行里找表头（明确写着 Status / Stage 的一行），按列取
  const STATUS_COL = /^(current |manuscript )?(status|stage)$/i;
  for (const table of main.querySelectorAll('table')) {
    const trs = ownRows(table);
    const hi = trs.slice(0, 5).findIndex((tr) => ownCells(tr).some((c) => STATUS_COL.test(text(c))));
    if (hi < 0) continue;
    const head = ownCells(trs[hi]).map(text);
    const col = (re) => head.findIndex((h) => re.test(h));
    const c = { status: col(STATUS_COL), title: col(/^(manuscript |article |paper )?title$/i), journal: col(/^journal( name)?$/i), date: col(/^(submission date|date submitted|submitted( on)?|received)$/i) };
    for (const tr of trs.slice(hi + 1)) {
      const id = idOf.get(tr);
      if (typeof id !== 'string') continue;
      const cells = ownCells(tr);
      if (cells.length !== head.length) continue; // 合并单元格、展开的详情行：对不上列就不猜
      const at = (i) => (i >= 0 ? visibleText(cells[i]) : '');
      add(id, tr, { status: at(c.status), title: at(c.title), journal: at(c.journal), submitted: at(c.date) });
    }
  }
  // 其他排版：从稿件号所在的元素往上，取只含这一个稿件号的最大的块
  const FIELD = (label) => new RegExp(`^(?:${label})\\s*:\\s*(.+)$`, 'i');
  const F = { status: FIELD('current status|status|stage'), title: FIELD('(?:manuscript |article )?title'), journal: FIELD('journal'), submitted: FIELD('submission date|submitted(?: on)?|received') };
  const LABEL = /^[A-Za-z][\w ]{0,30}:\s*$/;
  for (const [el, id] of idOf) {
    if (typeof id !== 'string' || done.has(id) || [...el.children].some((c) => idOf.get(c) === id)) continue; // 从最里层的元素开始
    let block = el;
    while (block.parentElement && block.parentElement !== main && idOf.get(block.parentElement) === id) block = block.parentElement;
    const ls = lines(block);
    const field = (re, name) => {
      for (let i = 0; i < ls.length; i++) {
        const m = re.exec(ls[i]);
        if (m) return m[1];
        // 「Status:」单独一行、值在下一行
        if (new RegExp(`^(?:${name})\\s*:\\s*$`, 'i').test(ls[i]) && ls[i + 1] && !LABEL.test(ls[i + 1])) return ls[i + 1];
      }
      return '';
    };
    const title = field(F.title, '(?:manuscript |article )?title') || ls.filter((t) => !MDPI_ID.test(t) && !/^[A-Za-z][\w ]{0,30}:/.test(t)).sort((x, y) => y.length - x.length)[0];
    add(id, block, { status: field(F.status, 'current status|status|stage'), title, journal: field(F.journal, 'journal'), submitted: field(F.submitted, 'submission date|submitted(?: on)?|received') });
  }
  const more = [...main.querySelectorAll('a[href]')].some((a) => a.matches('[rel~=next]') || /[?&]page=([2-9]|\d\d)/.test(a.getAttribute('href')));
  return { empty: false, rows, ids: ids.size, more };
}

const BLOCK_SEL = 'div,p,li,ul,ol,dl,dt,dd,tr,td,th,table,section,article,h1,h2,h3,h4,h5,h6,form';
/** 看得见的文字：跳过脚本、样式、下拉框和按钮。 */
function visibleText(el) {
  const out = [];
  const walk = (n) => {
    if (n.nodeType === 3) out.push(n.nodeValue);
    else if (n.nodeType === 1 && !INVISIBLE.test(n.tagName)) n.childNodes.forEach(walk);
  };
  walk(el);
  return clean(out.join(' '));
}

// Prism 的 Start Date 随浏览器语言变化。History 按 Process 列开始日期，不能推断首次投稿日。
function opticaDate(value) {
  const m = /^(\d{1,2}) (\d{1,2})月 (\d{4})$/.exec(value);
  return parseDate(m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : value);
}

function opticaPage(doc, url) {
  const unknown = { kind: 'unknown' };
  const form = doc.querySelector('#tabs-1 form input[name=Password][type=password]')?.closest('form');
  if (opticaLogin(url)) return { kind: 'login', token: form?.querySelector('input[name=__RequestVerificationToken]')?.value };
  if (form) return { kind: 'login' };
  if (!/^https:\/\/prism\.optica\.org\/Author\/?(?:[?#]|$)/i.test(url)) return unknown;
  const rows = [];
  for (const tab of ['#tabs-1', '#tabs-2']) {
    const table = doc.querySelector(tab + ' table.queue');
    const body = table?.querySelector('tbody');
    if (!body) return unknown;
    const columns = [...table.querySelectorAll('thead th')].map(text);
    const indexes = ['Manuscript ID', 'Title', 'Journal', 'Process', 'Start Date'].map((name) => columns.indexOf(name));
    if (indexes.includes(-1)) return unknown;
    for (const tr of body.querySelectorAll('tr')) {
      const cells = ownCells(tr);
      const [manuscriptId, title, venue, status, date] = indexes.map((i) => text(cells[i]));
      if (/^Submit Manuscript$/i.test(status)) continue;
      if (!/^\d+$/.test(manuscriptId) || !title || !venue || !status) return unknown;
      rows.push({ manuscriptId, title, venue, status, updatedAt: opticaDate(date), url: OPTICA + '/Author/Details/' + manuscriptId });
    }
  }
  return { kind: 'list', rows };
}

// ───────── NESTOR 作者看板 ─────────
// 实测见过空列表和未提交的草稿。行不认识时只留标签层次，不带文字、属性值、链接。
function rowShape(el, depth = 0) {
  const tag = el.tagName.toLowerCase();
  if (!el.children.length || depth >= 5) return tag;
  return tag + '(' + [...el.children].slice(0, 8).map((e) => rowShape(e, depth + 1)).join(' ') + ')';
}

function nestorRow(li, url, journal) {
  // 详情链接可能用内部编号，展示时优先使用行内的正式稿号。只打开看板，不跟随行内操作链接。
  let id, link, finalize = false;
  const links = li.querySelectorAll('a[href]');
  for (const a of links) {
    const href = absUrl(a.getAttribute('href'), url);
    if (!URL.canParse(href)) continue;
    const u = new URL(href);
    if (u.origin !== NESTOR || !u.pathname.startsWith('/' + journal + '/')) continue;
    if (links.length === 1 && /^\/[^/]+\/edit\/article\/uuid\/[a-f0-9]{32}\/?$/i.test(u.pathname) && /^Finalize submission$/i.test(text(a))) finalize = true;
    const number = /\/(?:article|submission|manuscript)s?\/(?:show\/|view\/|detail\/)?(\d+)(?:\/|$)/i.exec(u.pathname)?.[1];
    if (number) { id = number; link = a; break; }
  }
  const titleSelector = '.article-title, .manuscript-title, .title, h5, h6';
  const body = li.cloneNode(true);
  for (const e of body.querySelectorAll(titleSelector + ', script, style, button')) e.remove();
  const field = text(li.querySelector('.article-number, .manuscript-id, .submission-id'));
  const number = visibleText(body);
  const manuscriptId = (/\d/.test(field) && /^[\w./-]+$/.test(field) && field)
    || number.match(/\b(?:article|manuscript|submission)\s*(?:id|number|no\.?|#)\s*[:#]?\s*([\w.-]*\d[\w.-]*)/i)?.[1]
    || number.match(/\b[a-z]{1,12}[-_]?\d{3,}(?:[-./]\w+)*\b/i)?.[0] || id;
  // 先找正式稿号，再认草稿。已编号稿件即使带编辑入口，也必须继续检查状态。
  if (!manuscriptId && !field) {
    const ref = li.querySelector('.article-reference');
    const reference = ref ? visibleText(ref) : '';
    if (/^Reference pending\s*[—–-]?\s*Article in preparation$/i.test(reference) ||
        (finalize && (!reference || /^Reference pending$/i.test(reference)))) return null;
  }
  const title = text(li.querySelector(titleSelector)) || text(link).replace(/^(?:view|details|view (?:article|submission)|\d+)$/i, '').replace(manuscriptId || '', '').replace(/^[\s:–-]+/, '');
  // 不用标题、链接里的 review 等词判断状态。
  for (const a of body.querySelectorAll('a')) a.remove();
  const statusEl = body.querySelector('.status, .article-status, .manuscript-status, [data-label="Status" i]');
  const plain = visibleText(body).replace(manuscriptId || '', '').replace(/^[\s:–-]+/, '');
  const isStatus = (t) => t.length < 100 && stageOf(t, undefined, 'nestor') !== 'unknown';
  const status = (text(statusEl) || plain.match(/\b(?:status|stage)\s*:\s*([^|;]+)/i)?.[1] || text(body.querySelector('.badge, .label')) ||
    [...body.querySelectorAll('span, strong, b, i, small, p, div')].filter((e) => !e.children.length).map(text)
      .find(isStatus) || (isStatus(plain) ? plain : ''))
    .replace(/^(?:current )?(?:status|stage)\s*:\s*/i, '').trim();
  return { manuscriptId, title, status };
}

export function nestorPage(doc, url) {
  if (nestorLogin(url) || (doc.querySelector('#inputPassword, input[name="_csrf_token"]') && doc.querySelector('#inputEmail'))) return { kind: 'login' };
  if (!SESSION_SITES.nestor.pages.test(url)) return { kind: 'unknown' };
  const role = text(doc.querySelector('#navbarDropdownMenuRoles'));
  if (role && !/^(?:co[- ]?)?author$/i.test(role)) return { kind: 'role' };
  const menu = doc.querySelector('#navbarDropdownMenuJournals');
  const journal = nestorJournal(url) || (menu && nestorJournal(absUrl(menu.getAttribute('href'), url)));
  if (!journal) return { kind: 'journal' };
  const venue = text(menu) || journal.toUpperCase();
  const rows = [];
  const headings = [...doc.querySelectorAll('.card > .card-header h4')];
  for (const section of ['To-do list', 'In progress', 'Finished']) {
    const matches = headings.filter((h) => text(h).toLowerCase() === section.toLowerCase());
    const lists = matches.length === 1 ? matches[0].closest('.card').querySelectorAll('ul.list-group') : [];
    if (lists.length !== 1 || !lists[0].children.length) return { kind: 'section', section };
    const entries = [...lists[0].children];
    if (entries.length === 1 && entries[0].matches('li') && /^No article$/i.test(text(entries[0])) && !entries[0].querySelector('a')) continue;
    for (const li of entries) {
      const row = nestorRow(li, url, journal);
      if (!row) continue;
      const missing = ['manuscriptId', 'status'].filter((k) => !row[k]);
      if (missing.length) return { kind: 'fields', section, missing, shape: rowShape(li).slice(0, 160) };
      rows.push({ ...row, section, venue });
    }
  }
  return { kind: 'dashboard', journal, rows };
}

// Inderscience 的已投稿和草稿表共用表头。只读 mode=c，且不遍历外层布局表和 STATUS GUIDE。
function inderscienceDetail(row, url) {
  for (const link of row.querySelectorAll('a[href]')) {
    const href = absUrl(link.getAttribute('href'), url);
    if (!URL.canParse(href)) continue;
    const u = new URL(href);
    if (!SESSION_SITES.inderscience.pages.test(u.href) || u.pathname !== '/track/index.php') continue;
    const action = u.searchParams.get('action');
    const id = u.searchParams.get('intSubmissionId');
    // 只允许只读详情操作，重建链接以免带出会话或其他动作。
    if (/^(?:view|details?|viewsubmission|viewdetails|track|status)$/i.test(action) && /^\d+$/.test(id))
      return INDERSCIENCE + '/track/index.php?action=' + action + '&intSubmissionId=' + id;
  }
  return null;
}

export function indersciencePage(doc, url) {
  if (!SESSION_SITES.inderscience.pages.test(url)) return { kind: 'unknown' };
  // 已登录的页面底部也可能有隐藏的客服登录框。
  if (!doc.querySelector('a[href*="session/index.php?action=logout"]') &&
      doc.querySelector('input[name=txtPassword], input[name=txtUsername]')) return { kind: 'login' };
  const u = new URL(url);
  if (u.pathname !== '/track/index.php') return { kind: 'unknown' };
  if (u.searchParams.has('intSubmissionId')) {
    for (const tr of doc.querySelectorAll('tr')) {
      const cells = ownCells(tr);
      if (/^(?:submission date|date submitted)\s*:?$/i.test(text(cells[0])))
        return { kind: 'detail', submittedAt: parseDate(text(cells[1])) };
    }
    return { kind: 'fields', missing: ['submittedAt'] };
  }
  const trail = text(doc.querySelector('#breadcrumbtrail'));
  if (u.searchParams.get('mode') !== 'c' || (trail && !/your submissions$/i.test(trail))) return { kind: 'unknown' };
  const table = doc.querySelector('#myTable1') ||
    [...doc.querySelectorAll('tr')].find((tr) => text(ownCells(tr)[0]) === 'Submission ID')?.closest('table');
  if (!table) return { kind: 'unknown' };
  const [header, ...lines] = ownRows(table);
  const rows = [];
  const counts = { total: 0, author: 0, drafts: 0, reviewer: 0, missing: 0 };
  if (lines.length === 1 && ownCells(lines[0]).length === 1 && /^You have no submitted articles\./i.test(text(lines[0]))) return { kind: 'list', rows, counts };
  if (!header || !lines.length) return { kind: 'unknown' };
  const columns = ownCells(header).map(text);
  const names = ['Submission ID', 'Submission Title', 'Submission Date', 'Action', 'Status'];
  const absent = names.filter((name) => !columns.includes(name));
  if (absent.length) return { kind: 'fields', missing: absent };
  const missing = new Set();
  for (const line of lines) {
    const cells = ownCells(line);
    const [id, title, date, action, status] = names.map((name) => cells[columns.indexOf(name)]);
    counts.total++;
    if (/^Incomplete$/i.test(text(status)) || /continue submission/i.test(text(action))) { counts.drafts++; continue; }
    if (/\b(?:submit review|review (?:article|submission|manuscript)|accept invitation|decline invitation)\b/i.test(text(action))) { counts.reviewer++; continue; }
    const row = { manuscriptId: text(id), title: text(title), status: text(status), submittedAt: parseDate(text(date)), detail: inderscienceDetail(line, url) };
    const fields = ['manuscriptId', 'title', 'status'].filter((k) => !row[k]);
    if (!row.submittedAt && !row.detail) fields.push('submittedAt');
    if (fields.length) {
      counts.missing++;
      fields.forEach((k) => missing.add(k));
      continue;
    }
    counts.author++;
    rows.push(row);
  }
  return { kind: missing.size ? 'fields' : 'list', rows, counts, missing: [...missing] };
}

// 只读链接参数，不访问链接。右列可能链接到作者、期刊，取稿号时只认稿件详情页。
function doveLinkId(cells, { detailOnly = false } = {}) {
  const keys = detailOnly ? ['submission_id'] : ['submission_id', 'manuscript_id', 'id'];
  let fallback = '';
  for (const cell of cells) for (const a of cell.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href');
    if (!URL.canParse(href, DOVE)) continue;
    const u = new URL(href, DOVE);
    if (u.origin !== DOVE || u.username || u.password) continue;
    if (detailOnly && u.pathname !== '/submission_at_a_glance.php') continue;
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
    for (const row of table.querySelectorAll('tr')) {
      if (row.closest('table') === table)
        width = Math.max(width, [...row.children].filter((cell) => cell.matches('td, th')).length);
    }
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

const doveSubId = (cell) => /^Sub ID\s*:?$/i.test(text(cell));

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
    field(DOVE_FIELDS.manuscriptId) || doveLinkId(labels) ||
    doveLinkId(labels.map((cell) => cell.nextElementSibling), { detailOnly: true }));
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

function dovePage(doc, url) {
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

function amePage(doc) {
  const list = ojs2Rows(doc);
  if (!list) return null;
  const journal = /^(?:Active Submissions|Archive) - (.+)$/i.exec(text(doc.querySelector('title')))?.[1];
  const rows = list.map(({ id, title, status, submitted }) => ({
    manuscriptId: id, title, status, submittedAt: ameSubmittedAt(submitted, id),
  }));
  return { journal, rows };
}

// JCI 两栏共用稿件结构，同一标题下可能列出多个版本。
function jciPage(doc, url) {
  if (url.endsWith('/UserAccountController.php?message=unauthenticated') ||
      doc.querySelector('form[action*="SessionController.php?action=loginWithJms"]')) return { kind: 'login' };
  const iterations = doc.querySelectorAll('.manuscript_iteration');
  if (!iterations.length) {
    const empty = url.endsWith('section=history') ? 'You are not an author on any previous manuscripts.'
      : 'No manuscripts need your attention at this time.';
    if (!text(doc.body).includes(empty)) return { kind: 'unknown' };
  }
  const rows = [];
  for (const it of iterations) {
    const status = text(it.querySelector('.rb span.label'));
    if (/^incomplete$/i.test(status)) continue;
    const title = text(it.closest('div.padded-section')?.querySelector(':scope > h4'));
    const info = textWithoutLinks(it.querySelector('.r2'));
    const ref = /\b(\d+)-(INS|JCI)-[A-Z0-9]+-(\d+)\b/.exec(info);
    if (!status || !title || !ref) return { kind: 'fields' };
    const submitted = /\bSubmitted:\s*([A-Za-z]+ \d{1,2}, \d{4})/i.exec(info);
    rows.push({
      id: ref[1], version: Number(ref[3]), manuscriptId: ref[0], title, status,
      venue: ref[2] === 'INS' ? 'JCI Insight' : 'The Journal of Clinical Investigation',
      submittedAt: parseDate(submitted?.[1]),
    });
  }
  return { kind: 'list', rows };
}

// 看板入口与翻页都只允许本刊同一栏目，不跟随其他角色、操作链接或列表上的筛选按钮。
function esLinks(root, url, list, paging = false) {
  const links = new Set();
  const wrapper = root.closest('a[href]');
  for (const a of wrapper ? [wrapper] : root.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href');
    if (!URL.canParse(href, url)) continue;
    const u = new URL(href, url);
    if (u.username || u.password || u.origin + u.pathname !== list) continue;
    if (paging && !u.searchParams.has('page')) continue;
    if ([...u.searchParams].some(([k, v]) => !(k === 'onlyAwaiting' && v === 'true' || k === 'page' && /^[1-9]\d{0,3}$/.test(v)))) continue;
    links.add(list + u.search);
  }
  return [...links];
}

function esDashboard(main, url, home) {
  const queues = new Map();
  for (const queue of main.querySelectorAll('.queue')) {
    const heading = text(queue);
    const title = heading.replace(/\s*\([^()]*\)$/, '');
    const key = Object.keys(ES_LISTS).find((k) => ES_LISTS[k] === title);
    if (!key) continue; // 未提交的稿件和其他角色不查询
    const count = /\((\d+)\)$/.exec(heading)?.[1];
    if (!count) return { kind: 'unknown' };
    const list = home + 'author/' + key + '/';
    queues.set(key, { count: Number(count), url: esLinks(queue, url, list)[0] || list });
  }
  // 无链接是正常的，不能把完全没认出栏目的页面当成零篇。
  if (!queues.size) return { kind: 'unknown' };
  return { kind: 'dashboard', queues: [...queues.values()].filter((q) => q.count > 0) };
}

function sciCloudPage(doc, url) {
  const unknown = { kind: 'unknown' };
  const code = new URL(url).pathname.split('/')[1];
  const login = doc.querySelector('form#loginForm');
  // 普通登录页也有隐藏的短信表单和邮箱弹窗，不能仅凭 imgCode 或 securityVcode 判断。
  if (login?.querySelector('[name=vcode]') || /^(true|1)$/i.test(doc.querySelector('#securityCheckFlag')?.value) ||
      doc.querySelector('#securityCheckModal.in, #securityCheckModal.show')) return { kind: 'verification' };
  if (login) return { kind: 'login', valid: login.getAttribute('action') === '/' + code + '/webAuth' &&
    !!login.querySelector('[name=name]') && !!login.querySelector('[name=password]') };

  if (url.endsWith('/authorLeftNavi')) {
    const path = '/' + code + '/author/';
    if (!doc.querySelector('ul.left-menu li[name=newSubmission] > a[href="' + path + 'newSubmission"]')) return unknown;
    const folders = [];
    for (const li of doc.querySelectorAll('ul.left-menu > li')) {
      const name = li.getAttribute('name');
      if (!name && !li.querySelector('.label-badge')) continue;
      if (['newSubmission', 'unsubmit', 'orderList', 'recentEmail'].includes(name)) continue;
      const link = li.querySelector('a[href]');
      const badge = link?.querySelector('span.label-badge');
      if (!name || !/^[\w-]+$/.test(name) || link?.getAttribute('href') !== path + name || !/^\d+$/.test(text(badge))) return unknown;
      const count = Number(text(badge));
      badge.remove();
      if (!text(link)) return unknown;
      if (count) folders.push({ name, section: text(link), count });
    }
    return { kind: 'menu', folders };
  }

  const table = doc.querySelector('table#dataTable');
  if (!table) return unknown;
  const [head, ...body] = ownRows(table);
  if (!head) return unknown;
  const headers = ownCells(head).map(text);
  if (!headers.includes('稿号') || !headers.includes('标题')) return unknown;
  const rows = [];
  let drafts = 0;
  for (const tr of body) {
    if (tr.querySelector('#pageSelect')) continue;
    const cells = ownCells(tr);
    const col = (name) => cells[headers.indexOf(name)];
    const manuscriptId = text(col('稿号'));
    if (manuscriptId === '草稿') { drafts++; continue; }
    const title = text(col('标题')).replace(/查看提交内容$/, '').trim();
    if (!manuscriptId || !title) return unknown;
    // 手册的状态格先列编辑，再列 ● 流程节点。图标也可能由样式绘制。
    const cell = col('稿件状态');
    for (const line of cell?.querySelectorAll('br, p, div') || []) line.before('●');
    const status = textWithoutLinks(cell).split('●').map(clean).findLast((s) => s && !/^编辑\s*[:：]/.test(s)) || '';
    rows.push({ manuscriptId, title, status, submittedAt: parseDate(text(col('投稿日期'))) });
  }
  const fields = formPairs(table.closest('form')).filter(([k]) => ['_csrf', 'pageNo', 'pageSize', 'urlHidden'].includes(k));
  return { kind: 'list', rows, drafts, fields };
}

function editorialSystemPage(doc, url) {
  const code = esJournal(url);
  const unknown = { kind: 'unknown' };
  if (!code) return unknown;
  const home = esHome(code);
  if (doc.querySelector('.g-recaptcha, .h-captcha, .cf-turnstile, #challenge-form, iframe[src*=captcha i], input[name*=captcha i]')) return { kind: 'verification' };
  if (doc.querySelector('form#loginForm input[name=password]')) return { kind: 'login' };
  if (!doc.querySelector('a[href="/' + code + '/logout/"], a[href="' + home + 'logout/"]')) return unknown;
  const main = doc.querySelector('#esMainContentId') || doc.body;
  if (url === home + 'dashboard/') return esDashboard(main, url, home);
  if (!url.startsWith(home + 'author/')) return unknown;
  const heading = text(main.querySelector('.pageTitle'));
  const count = /\((\d+)\)$/.exec(heading)?.[1];
  const lines = main.querySelectorAll('div.row.es-row');
  const title = heading.replace(/\s*\(\d+\)$/, '');
  const list = url.split('?')[0];
  if (!heading || /draft|partially|incomplete|reviewer/i.test(heading)) return unknown;
  if (!lines.length && (title !== ES_LISTS[list.split('/').at(-2)] || (count && count !== '0'))) return unknown;
  if (lines.length && count === '0') return unknown;
  const rows = [];
  for (const line of lines) {
    const manuscriptId = text(line.querySelector('.listArticleSignature'));
    const link = [...line.querySelectorAll('a[href]')].find((a) => {
      const href = a.getAttribute('href');
      if (!URL.canParse(href, url)) return false;
      const target = new URL(href, url).href;
      return target.startsWith(home) && /^article\/\d+\/view\/$/.test(target.slice(home.length));
    });
    const title = text(link);
    const status = text(line.querySelector('span.bold > span'));
    const dates = {};
    // 退修列表常只有退修日和截止日，不能把其中一个当投稿日。
    for (const label of line.querySelectorAll('div')) {
      const field = /^submitted$/i.test(text(label)) ? 'submittedAt'
        : /^(?:sent to revise|accepted|rejected|decision date|decided)$/i.test(text(label)) ? 'updatedAt' : null;
      const value = text(label.nextElementSibling);
      if (field && /^\d{4}-\d{2}-\d{2}$/.test(value)) dates[field] = parseDate(value);
    }
    const missing = Object.entries({ manuscriptId, title, status, date: dates.submittedAt || dates.updatedAt })
      .filter(([, value]) => !value).map(([key]) => key);
    if (missing.length) return { kind: 'fields', missing, outline: failureOutline(line) };
    rows.push({ manuscriptId, title, status, ...dates, url: new URL(link.getAttribute('href'), url).href });
  }
  return { kind: 'list', links: esLinks(main, url, list, true), rows, count: Number(count) || 0 };
}

// #160 只有详情截图，按可见字段分块，不依赖布局。登录表单在两个地址都可能返回 200。
export function ivyspringPage(doc, url) {
  if (doc.querySelector('input[name=password], div.image_string')) return { login: true };
  const content = visibleText(doc.body);
  if (new URL(url).pathname === '/ms/userlogin')
    return doc.querySelector('a[href="/ms/userlogout"]') || /\bWelcome!/.test(content) ? { rows: [] } : {};

  const blocks = content.split(/\bManuscript ID\s*:?\s*(\d{6}[a-z])\b/);
  const rows = [];
  for (let i = 1; i < blocks.length; i += 2) {
    const id = blocks[i], block = blocks[i + 1];
    const title = /\bTitle\s*:?\s*(.+?)\s+Authors\b/.exec(block)?.[1];
    const box = /\bStatus\s*:\s*(\d{6}[a-z])\s*\(([^()]+)\)/.exec(block);
    if (!title || box?.[1] !== id || !box[2].trim()) return {};
    const submitted = /\bReceived on (\d{4}-\d{1,2}-\d{1,2})\b/.exec(block.slice(box.index))?.[1];
    rows.push({ id, title, status: box[2].trim(), submitted });
  }
  return rows.length ? { rows } : {};
}

export const EXTRACTORS = { emIdentity, s1Page, ppPage, tcctAuthor, tcctConfids, apsStatus, ieiceForm, ieicePage, amsPage, amsForm, pxpPage, snappPage, mdpiCoAuthored, nestorPage, easychairPage, indersciencePage, editorialSystemPage, sciCloudPage, dovePage, opticaPage, jciPage, amePage, ivyspringPage, webPage: scanPage, journalXList, ojs2Rows, ojs2Page,
  edasPage,
  emCurrent: (doc) => emReviewTable(null, doc),
  sciCloudJournal(doc, home) {
    const link = [...doc.querySelectorAll('td a[href]')].find((a) => absUrl(a.getAttribute('href'), home) === home);
    return text(link?.closest('td').previousElementSibling);
  },
  peerjPage(doc, url) {
    const entries = doc.querySelectorAll('.dashboard-item');
    if (!entries.length) return null;
    const rows = [], seen = new Set();
    for (const entry of entries) {
      const status = text(entry.querySelector('.label-dashboard .label'));
      if (/^Not Submitted$/i.test(status)) continue;
      const link = entry.querySelector('.dashboard-item-title a[href]');
      const title = text(link);
      const id = /^https:\/\/peerj\.com\/manuscripts\/([1-9]\d*)\/$/.exec(absUrl(link?.getAttribute('href'), url))?.[1];
      if (!id || seen.has(id) || !title || !status) return null;
      seen.add(id);
      rows.push({ id, title, status });
    }
    return rows;
  },
  peerjToken(doc) {
    const form = doc.querySelector('form#pw-login[method=post][action="/login_check"]');
    if (!form?.querySelector('input[name="_username"]') || !form.querySelector('input[type=password][name="_password"]')) return null;
    return form.querySelector('input[name="_csrf_token"]')?.getAttribute('value') || null;
  },
  hotcrpForm(doc, home) {
    const form = doc.querySelector('form#f-signin[method=post][action]');
    if (!form || hotcrpHome(doc, home)?.hotcrp !== home ||
        absUrl(form.getAttribute('action'), home) !== home + 'signin' ||
        !form.querySelector('input[name=email]') || !form.querySelector('input[type=password][name=password]') ||
        form.querySelector('.h-captcha, .g-recaptcha, [name*=captcha]')) return null;
    return formPairs(form);
  },
  ojs2Page, ojs2Login, ojsToken, ojsUserId: (doc) => ojsUser(doc)?.id ?? null,
  cmsForm, failureOutline: (doc) => failureOutline(doc.body) };

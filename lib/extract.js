// 页面解析：输入 Document，输出纯 JSON。
// 后台事件页和 offscreen 文档共用 DOMParser 入口，测试用 linkedom。

import { absUrl, clean, formPairs, ownCells, ownRows, text, textWithoutLinks } from '../adapters/html.js';
import { s1Page } from '../adapters/extract-scholarone.js';
import { pxpPage } from '../adapters/extract-ejp.js';
import { snappPage } from '../adapters/extract-springer.js';
import { dovePage } from '../adapters/extract-dove.js';
import { hotcrpHome } from './hotcrp.js';
import { scanPage, columnOf, journalXList, ojs2Page } from './scan.js'; // 其他投稿系统的通用识别
import { parseDate, stageOf } from './normalize.js';
import { emIdentity } from './em-login.js';
import { emReviewTable } from './reviews.js';
import { ojs2Login, ojs2Rows, ojsToken, ojsUser } from './ojs.js';
import { easychairPage } from './easychair.js';
import { failureOutline, insticcOutline } from './report.js';
import { EDAS, OPTICA, opticaLogin, MSTRACK, INDERSCIENCE, ES_LISTS, esJournal, esHome, NESTOR, nestorJournal, nestorLogin, SESSION_SITES } from './hosts.js';

export { s1Page, pxpPage, snappPage };

export function parseHtml(name, html, url) {
  try {
    const fn = EXTRACTORS[name];
    if (!fn) throw new Error(`未知的解析器 ${name}`);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return { ok: true, data: fn(doc, url) };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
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

function insticcForm(doc, url) {
  const form = doc.querySelector('form#aspnetForm[method=post i]');
  if (!form || absUrl(form.getAttribute('action'), url) !== url ||
      !form.querySelector('input[type=hidden][name=__VIEWSTATE]')?.value ||
      form.querySelector('input[name=__EVENTTARGET]')?.value ||
      !form.querySelector('input[name="ctl00$LoginArea$Login1$UserName"]') ||
      !form.querySelector('input[type=password][name="ctl00$LoginArea$Login1$Password"]') ||
      !form.querySelector('input[type=image][name="ctl00$LoginArea$Login1$ImageButton1"]')) return null;
  return [...form.querySelectorAll('input[type=hidden][name^="__"]')].map(el => [el.name, el.value]);
}

function insticcPage(doc) {
  if (doc.querySelector('input[name="ctl00$LoginArea$Login1$Password"]')) return { login: true };
  const panel = doc.querySelector('#ctl00_Main_HomeAuthor_PanelPapers');
  const unknown = () => ({ outline: insticcOutline(doc) });
  if (!panel) return unknown();
  if (!panel.children.length && !text(panel) && text(doc.querySelector('#ctl00_Main_HomeAuthor_Label1')) === 'You have no Papers submitted!')
    return { rows: [] };

  // 正式稿结构待反馈。暂按常见的稿件表头推断，任何一行缺少必要字段都不能算读全。
  const rows = [], seen = new Set();
  for (const table of panel.querySelectorAll('table')) {
    const [head, ...body] = ownRows(table);
    if (!body.length) return unknown();
    const columns = ownCells(head).map(cell => columnOf(text(cell)));
    for (const row of body) {
      const cells = ownCells(row);
      const get = name => text(cells[columns.indexOf(name)]);
      const manuscriptId = get('id'), title = get('title'), status = get('status');
      if (columns.length !== cells.length || !manuscriptId || !title || !status || seen.has(manuscriptId)) return unknown();
      seen.add(manuscriptId);
      rows.push({ manuscriptId, title, status, venue: get('journal') || 'INSTICC Primoris',
        submittedAt: parseDate(get('submitted')), updatedAt: parseDate(get('updated')) });
    }
  }
  return rows.length ? { rows } : unknown();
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

function amsForm(doc, url) {
  const form = [...doc.querySelectorAll('form')].find((f) => f.querySelector('[name=customer_code]') && f.querySelector('[name=manid]'));
  if (!form || !url.startsWith(MSTRACK)) return null;
  const action = absUrl(form.getAttribute('action') || url, url);
  if (!action.startsWith(MSTRACK)) return null;
  const track = form.querySelector('[name=track]');
  if (!track) return null;
  return { action, post: /^post$/i.test(form.getAttribute('method')), pairs: formPairs(form), track: track.getAttribute('value') ?? text(track) };
}

/** MDPI 稿件号：期刊缩写-数字，例如 jcm-4360823、diagnostics-4355536（2026-12 列表接口实测）。前后不能再连着字母、数字或连字符。 */
const MDPI_ID = /(?<![\w-])([a-z][a-z0-9]{1,30}-\d{5,9})(?![\w-])/i;
const MDPI_IDS = new RegExp(MDPI_ID.source, 'gi');
const INVISIBLE = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|SELECT|OPTION|BUTTON)$/i;
const BLOCK = /^(DIV|P|LI|UL|OL|DL|DT|DD|TR|TD|TH|TABLE|TBODY|THEAD|SECTION|ARTICLE|HEADER|FOOTER|H[1-6]|FORM|FIELDSET)$/i;
const MANY = Symbol('many');

// SuSy 的 Finished 行也可能显示 Under review。只在 Pending 页读，按分栏计数核对是否读全。
function mdpiReviews(doc, url) {
  const main = doc.querySelector('#maincol');
  if (!main || doc.querySelector('input[type=password]')) return null;
  const selected = '.active, .selected, [aria-selected=true], [aria-current=page], [aria-current=true]';
  if ([...main.querySelectorAll(selected)].some(tab => /^(?:Finished|Declined)\b/i.test(text(tab)))) return null;
  const count = /\bPending\s*\(\s*(\d+)\s*\)/i.exec(visibleText(main));
  if (!count) return null;
  const tab = [...main.querySelectorAll('a, [role=tab]')].find(el => /^Pending\b/i.test(text(el)));
  const target = tab?.getAttribute('aria-controls') || tab?.getAttribute('href')?.match(/^#(.+)/)?.[1];
  const panel = target && doc.getElementById(target);
  const pending = panel && main.contains(panel) ? panel : main.querySelector('#pending') || main;
  if (+count[1] === 0) return MDPI_ID.test(visibleText(pending)) || pending.querySelector('tr td:not([colspan])') ? null : [];
  const tasks = [];
  for (const table of pending.querySelectorAll('table')) {
    const rows = ownRows(table);
    const idHeader = /^manuscript[ -]*id$/i;
    const head = rows.findIndex(row => ownCells(row).some(c => idHeader.test(visibleText(c))));
    if (head < 0) continue;
    const headers = ownCells(rows[head]).map(visibleText);
    const column = re => headers.findIndex(h => re.test(h));
    const number = column(idHeader), journal = column(/^journal$/i);
    const deadline = column(/^(?:review )?(?:due date|deadline|date due)$/i);
    const remaining = column(/^(?:days (?:left|remaining)|remaining days)$/i);
    const status = column(/^(?:review |manuscript )?status$/i);
    const round = column(/^(?:review )?round$/i), action = column(/^actions?$/i);
    for (const row of rows.slice(head + 1)) {
      const cells = ownCells(row);
      if (cells.length !== headers.length) return null;
      const ids = text(cells[number]).match(MDPI_IDS);
      const state = text(cells[status]) + ' ' + text(cells[action]);
      const invited = /\binvited\b|pending invitation|accept\s*(?:or|\/)?\s*decline|accept invitation/i.test(state);
      const date = text(cells[deadline]);
      let due = /\d{4}/.test(date) && !/^\d{1,2}\/\d{1,2}\//.test(date) ? parseDate(date) : null;
      const days = text(cells[remaining]);
      if (!date && /^-?\d{1,3}$/.test(days)) {
        const today = new Date();
        due = today.setDate(today.getDate() + Number(days));
      }
      if (ids?.length !== 1 || !text(cells[journal]) || (!invited && due == null)) return null;
      const revision = Number(text(cells[round])) > 1 || /re-?review|revised manuscript|second round/i.test(state);
      tasks.push({ id: ids[0], journal: text(cells[journal]), url, revision, due, invited });
    }
  }
  return tasks.length === +count[1] && new Set(tasks.map(t => t.id)).size === tasks.length ? tasks : null;
}

// MDPI 共同作者的非空页尚缺样本。表格须有明确的状态列，卡片须只有一个稿号和带冒号的状态字段。
// ids 是页面稿号总数，more 提示可能还有下一页，unknown 表示结构未识别。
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
      if (el !== block && BLOCK.test(el.tagName) && !kids.some((c) => BLOCK.test(c.tagName) || c.querySelector(BLOCK_SEL))) {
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
      const href = a.getAttribute('href');
      if (!URL.canParse(href, url)) continue;
      const u = new URL(href, url);
      if (u.origin === new URL(url).origin && /^\/user\/manuscripts\/(review_info|status|view)\//i.test(u.pathname)) return u.href;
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

function nestorPage(doc, url) {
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

function indersciencePage(doc, url) {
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

function amePage(doc) {
  const list = ojs2Rows(doc, reason => ({ reason }));
  if (list.reason) return list;
  const journal = /^(?:Active Submissions|Archive) - (.+)$/i.exec(text(doc.querySelector('title')))?.[1];
  return { ...list, journal };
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
  const labels = headers.includes('Manuscript ID')
    ? ['Manuscript ID', 'Manuscript Title', 'Status', 'Submitted']
    : ['稿号', '标题', '稿件状态', '投稿日期'];
  const [idCol, titleCol, statusCol, submittedCol] = labels.map(label => headers.indexOf(label));
  if (idCol < 0 || titleCol < 0) return unknown;
  // 有些刊把稿号和标题各放在第一段的链接里，第二段是操作链接。
  const value = cell => text(cell?.querySelector(':scope > p:first-child') || cell);
  const rows = [];
  let drafts = 0;
  for (const tr of body) {
    if (tr.querySelector('#pageSelect')) continue;
    const cells = ownCells(tr);
    const manuscriptId = value(cells[idCol]);
    if (manuscriptId === '草稿' || manuscriptId === 'Draft') { drafts++; continue; }
    const title = value(cells[titleCol]).replace(/查看提交内容$/, '').trim();
    if (!manuscriptId || !title) return unknown;
    // 圆点（文字或图标）后是流程节点。没有圆点时按段落、换行排除人员行。
    const cell = cells[statusCol];
    for (const el of cell?.querySelectorAll('br, p, div') || []) el.before('\0');
    for (const icon of cell?.querySelectorAll('.icon-circle') || []) icon.replaceWith('●');
    const lines = textWithoutLinks(cell).split('\0').map(clean);
    const nodes = lines.filter(s => s.includes('●')).map(s => clean(s.split('●').at(-1)));
    const status = (nodes.length ? nodes : lines).findLast(s =>
      s && !/^(?:编辑|责任编辑|主编|副主编|编务|editor|ed|ae|eic|de|se|me)\s*[:：]/i.test(s)) || '';
    rows.push({ manuscriptId, title, status, submittedAt: parseDate(text(cells[submittedCol])) });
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

// DataTables 在浏览器中填计数和空表文案。原始响应只有空计数节点和完整的 tbody。
function mmList(doc) {
  const table = doc.querySelector('table#submissions-list');
  const body = table?.querySelector('tbody');
  if (!body || !/Title\s*\/\s*Manuscript ID/i.test(text(table.querySelector('thead')))) return null;
  const counts = { '': 0, drafts: 0, 'in-review': 0, 'awaiting-revision': 0, decided: 0 };
  const rows = [];
  for (const tr of body.children) {
    if (body.children.length === 1 && text(tr.querySelector('td.dt-empty')) === 'No data available in table') break;
    const section = tr.getAttribute('data-monitor-category');
    if (!tr.matches('tr.list-item') || !section || !Object.hasOwn(counts, section)) return null;
    counts['']++;
    counts[section]++;
    if (section === 'drafts') continue;
    const cell = tr.querySelector('td');
    if (!cell) return null;
    const status = text(cell.querySelector('span.label'));
    const title = text(cell.querySelector('b'));
    const submitted = cell.getAttribute('data-order');
    const number = [...cell.children].filter(el => !el.querySelector('b')).map(text).find(line => /^Manuscript ID\s*[:#]/i.test(line));
    const manuscriptId = text(cell.querySelector('.manuscript-id')) || number?.replace(/^Manuscript ID\s*[:#]\s*/i, '');
    if (!status || !title || title === 'No title yet' || (!manuscriptId && !parseDate(submitted))) return null;
    rows.push({ status, title, manuscriptId, submitted, section });
  }
  let blanks = 0;
  for (const [key, count] of Object.entries(counts)) {
    const node = doc.querySelector(`[data-count-for="${key}"]`);
    if (!node) return null;
    if (!text(node)) blanks++;
    else if (text(node) !== String(count)) return null;
  }
  if (blanks && (blanks !== Object.keys(counts).length || !table.closest('#submissions-list-container'))) return null;
  if (blanks && !counts[''] && (!doc.body.matches('body.authordash') || text(body))) return null;
  if (!counts[''] && !blanks && !body.querySelector('td.dt-empty') && !/Showing 0 to 0 of 0 entries/.test(text(doc.body))) return null;
  return { journal: text(doc.querySelector('.footer-company-name')), rows };
}

function mmLogin(doc) {
  if (!doc.querySelector('form#sign-in-form[data-route="/login/auth"] input[name=password]')) return null;
  const field = name => doc.querySelector(`input[type=hidden][name="${name}"]`)?.getAttribute('value');
  const dbName = field('dbName'), debug = field('debug'), router = field('router[0]');
  if (!dbName || debug == null || !router) return null;
  return { dbName, debug, router, journal: text(doc.querySelector('.login-journal-name-block h3')) };
}

function mmAuthor(doc) {
  return [...doc.querySelectorAll('a.role-select')].find(a => text(a) === 'Author')?.getAttribute('href');
}

export const EXTRACTORS = {
  emIdentity, s1Page, ppPage, tcctAuthor, tcctConfids, apsStatus, ieiceForm, ieicePage, amsPage, amsForm,
  pxpPage, snappPage, mdpiCoAuthored, mdpiReviews, nestorPage, easychairPage, indersciencePage, editorialSystemPage,
  sciCloudPage, dovePage, opticaPage, jciPage, amePage, ivyspringPage, webPage: scanPage, journalXList, edasPage, insticcForm, insticcPage, mmList, mmLogin, mmAuthor,
  imrTitle: doc => text(doc.body),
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

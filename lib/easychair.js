// EasyChair 是服务器渲染页面。只从站内链接提取参数，访问地址由适配器重建。
import { EASYCHAIR } from './hosts.js';

const text = (el) => (el?.textContent || '').replace(/\s+/g, ' ').trim();
const cells = (tr) => [...tr.children].filter((el) => el.matches('td, th'));
const missing = (field) => ({ kind: 'fields', field });
const unknown = { kind: 'unknown' };
const draft = /^(?:draft|incomplete|not submitted|unsubmitted|in preparation)\b/i;
const undecided = /^(?:[-–—]|n\/a|none|pending|undecided|no decision(?: yet)?|not (?:yet )?decided)?$/i;

function link(a, path, base) {
  const href = a.getAttribute('href');
  if (!URL.canParse(href, base)) return null;
  const u = new URL(href, base);
  return u.origin === EASYCHAIR && !u.username && !u.password && u.pathname === path ? u.searchParams : null;
}

// 新版会议表只列会议，不提供角色。conf 不能当作作者入口的 a。
function conferenceList(root, url) {
  for (const table of root.querySelectorAll('table')) {
    const [head, ...rows] = [...table.querySelectorAll('tr')].filter((tr) => tr.closest('table') === table);
    if (!rows.length) continue;
    const headers = cells(head).map((el) => text(el).toLowerCase());
    const acronym = headers.indexOf('acronym');
    if (acronym < 0 || !headers.includes('#') || !headers.includes('name')) continue;
    if (rows.every((tr) => {
      const links = tr.querySelectorAll('a[href]');
      return links.length === 1 && cells(tr)[acronym]?.contains(links[0]) &&
        link(links[0], '/my/conference', url)?.get('conf')?.trim();
    })) return { kind: 'conference-list', count: rows.length };
  }
}

function conferences(root, url) {
  const ids = new Set();
  let other = 0;
  // 角色可能直接在链接内，也可能是同一行的另一列。多个角色各有链接时优先看链接本身。
  const role = /\b(author|(?:senior )?pc member|reviewer|chair|subreviewer|manager|editor)\b/i;
  for (const a of root.querySelectorAll('a[href]')) {
    const params = link(a, '/conferences/overview', url);
    const own = text(a);
    if (!params && !/^author$/i.test(own)) continue;
    const row = a.closest('tr, li, p, div') || a.parentElement;
    const labels = row.matches('tr') ? cells(row).map(text).join(' ') : text(row);
    const roles = role.test(own) ? own : labels;
    if (!role.test(roles)) return missing('role');
    if (!/\bauthor\b/i.test(roles)) { other++; continue; }
    const id = params?.get('a')?.trim();
    if (!id) return missing('a');
    ids.add(id);
  }
  for (const cell of root.querySelectorAll('td, li')) {
    if (/^author$/i.test(text(cell)) && !(cell.closest('tr, li') || cell).querySelector('a[href]')) return missing('a');
  }
  if (!ids.size && !other && !/There seems to be no EasyChair conferences you have been involved\b/i.test(text(root))) return unknown;
  return { kind: 'conferences', ids: [...ids], other };
}

function overview(root, id, venue) {
  const table = [...root.querySelectorAll('table.ct_table')].find((t) => t.querySelector('th'));
  if (!table) return unknown;
  const [head, ...body] = [...table.querySelectorAll('tr')].filter((tr) => tr.closest('table') === table);
  if (!head) return unknown;
  const headers = cells(head).map((el) => text(el).toLowerCase());
  const number = headers.indexOf('#'), title = headers.indexOf('title');
  const decision = headers.indexOf('decision'), status = headers.indexOf('status');
  if (number < 0 || title < 0) return missing(number < 0 ? '#' : 'Title');
  const rows = [];
  let drafts = 0;
  for (const tr of body) {
    const fields = cells(tr);
    const result = text(fields[decision]), state = text(fields[status]);
    if (draft.test(state) || draft.test(result) || tr.classList.contains('draft')) { drafts++; continue; }
    if (!text(fields[number]) || !text(fields[title])) return missing(!text(fields[number]) ? '#' : 'Title');
    if (decision >= fields.length || status >= fields.length) return missing('Decision/Status');
    const view = fields[headers.indexOf('view')] || tr;
    const target = [...view.querySelectorAll('a[href]')].map((a) => link(a, '/conferences/submission', EASYCHAIR + '/conferences/overview')).find(Boolean);
    if (target && (target.get('a') !== id || !target.get('submission'))) return missing('submission');
    const value = !undecided.test(result) ? result : !undecided.test(state) ? state : '';
    if (!value && headers.includes('view') && !target) return missing('View');
    rows.push({ number: text(fields[number]), title: text(fields[title]), status: value, submission: target?.get('submission') });
  }
  return { kind: 'overview', venue, rows, drafts };
}

function detail(root) {
  // 只取具名字段，不从论文标题、摘要、评审文字或行颜色猜决定。
  const values = {};
  for (const label of root.querySelectorAll('tr > :first-child, dt')) {
    const name = text(label).replace(/:$/, '').toLowerCase();
    if (!['decision', 'status', 'title', 'submission title'].includes(name)) continue;
    if (!label.nextElementSibling) return missing(name);
    values[name] = text(label.nextElementSibling);
  }
  if (!('decision' in values || 'status' in values || values.title || values['submission title'])) return unknown;
  const status = !undecided.test(values.decision || '') ? values.decision : values.status || '';
  return { kind: 'detail', draft: draft.test(status), status: undecided.test(status) ? '' : status };
}

export function easychairPage(doc, url) {
  if (doc.querySelector('input[name=password], form[action*="/account/signin"]')) return { kind: 'login' };
  const root = doc.querySelector('#content') || doc.body;
  const u = new URL(url);
  if (u.pathname === '/my/conferences') return conferenceList(root, url) || conferences(root, url);
  if (u.pathname === '/my/roles') return conferences(root, url);
  const role = text(doc.querySelector('.rolecell'));
  if (role && !/\(author\)$/i.test(role)) return { kind: 'role' };
  if (u.pathname === '/conferences/submission') return detail(root);
  const venue = role.match(/^(.+?)\s*\(author\)$/i)?.[1]?.trim();
  if (!venue) return missing('rolecell');
  return overview(root, u.searchParams.get('a'), venue);
}

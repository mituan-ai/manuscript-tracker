// APS Physical Review 稿件状态查询：公开页面，凭稿件号（LL12345 这种）和前三位作者之一的姓查询，不需要登录。
// 查询表单和"查不到"的页面已核实（2026-12）；查到时的结果页没有真实样本，解析见 lib/extract.js 的 apsStatus。

import { getTrackIds } from '../lib/vault.js';
import { PERMISSION } from '../lib/hosts.js';
import { needCredential, parseError } from '../lib/errors.js';
import { parseDate } from '../lib/normalize.js';
import { B } from '../lib/i18n.js';

const FORM = 'https://authors.aps.org/Submissions/status/';

const CODE = /^[A-Z]{1,3}\d{4,6}(?:[A-Z]{1,2}|R\d{1,2})?$/i;

// APS 投稿 FAQ §1 的 AB12345 格式，首字母按公开校样和编辑部回函中的 Accession Code 核对。
// https://journals.aps.org/prab/authors/submission-faq
const JOURNALS = {
  A: 'Physical Review A', B: 'Physical Review B', C: 'Physical Review C', D: 'Physical Review D', E: 'Physical Review E',
  F: 'Physical Review Fluids', L: 'Physical Review Letters', M: 'Physical Review Materials', N: 'Physical Review Applied',
  R: 'Reviews of Modern Physics', W: 'Physical Review Research', X: 'Physical Review X', Y: 'Physical Review Physics Education Research',
};

export function apsVenue(code, journal) {
  if (journal) return journal;
  // 转刊后可能在原稿号后追加字母，此时首字母指向原刊。
  const prefix = /^([A-Z])[A-Z]\d{5}(?:R\d{1,2})?$/.exec(code)?.[1];
  return JOURNALS[prefix] || 'APS Physical Review';
}

function apsEntry(line) {
  let code, author;
  if (/^https?:\/\//i.test(line)) {
    if (!URL.canParse(line)) return;
    const u = new URL(line);
    if (u.username || u.password || u.origin + u.pathname.replace(/\/$/, '') + '/' !== FORM) return;
    code = u.searchParams.get('accode');
    author = u.searchParams.get('author');
  } else {
    // 旧库的姓可能含标点。恢复时只修复旧版本多写的竖线，保留原来的姓。
    const saved = /^([a-z]{1,3}\d{4,6})\|+([^|].*)$/i.exec(line);
    if (saved) {
      const surname = saved[2].replace(/\|/g, ' ').trim().replace(/\s+/g, ' ');
      if (surname) return saved[1].toUpperCase() + '|' + surname.slice(0, 60);
    }
    // 只从两端取完整稿号，避免从其他平台的长编号中间截出一段。
    const parts = line.split(/[\s,，:：|]+/);
    code = CODE.test(parts[0]) ? parts.shift() : parts.pop();
    author = parts.join(' ');
  }
  if (!CODE.test(code) || !author) return;
  author = author.trim().replace(/\s+/g, ' ');
  if (!/\p{L}/u.test(author) || /[^\p{L}\p{M}\p{Pd} .'’‘·ʼ]/u.test(author)) return;
  return `${code.toUpperCase()}|${author.slice(0, 60)}`;
}

/** 备份恢复也走这里。仅在用户保存时收集未识别的行，交给表单提示。 */
export function parseApsEntries(text, bad) {
  const out = new Set();
  for (const line of String(text || '').split(/[\r\n;；]+/)) {
    if (!line.trim()) continue;
    const entry = apsEntry(line.trim());
    if (entry) out.add(entry);
    else bad?.push(line);
  }
  return [...out];
}

export const statusUrl = (code, author) => `${FORM.replace(/\/$/, '')}?accode=${encodeURIComponent(code)}&author=${encodeURIComponent(author)}`;

export default {
  id: 'aps',
  label: 'APS Physical Review',
  credIds: [],
  openUrl: FORM,

  async enabled() {
    return (await getTrackIds('aps')).length > 0;
  },

  async run(ctx) {
    if (!(await chrome.permissions.contains({ origins: [PERMISSION.aps] })))
      throw needCredential(B('请允许访问 authors.aps.org：在账号页重新添加一次稿件号', 'Allow access to authors.aps.org: add the manuscripts again on the Accounts tab'));
    const items = [];
    const warnings = [];
    let unreadable = 0;
    const entries = await getTrackIds('aps');
    for (const entry of entries) {
      const [code, author] = entry.split('|');
      const url = statusUrl(code, author);
      const r = await ctx.request(url).catch((e) => {
        if (e.code === 'blocked' || !ctx.alive()) throw e;
        warnings.push(e.message);
        return null;
      });
      if (!r) continue;
      const p = await ctx.extract('apsStatus', r.text, r.url);
      if (!p.found) {
        // "No match found" 是确定的查不到；其他情况是结果页格式没认出来
        if (/No match found/i.test(r.text)) warnings.push(B(`${code}：查不到，请核对稿件号和作者姓（前三位作者之一）`, `${code}: not found; check the code and the surname (one of the first three authors)`));
        else {
          unreadable++;
          warnings.push(B(`${code}：结果页格式没有认出来`, `${code}: the result page format was not recognised`));
        }
        continue;
      }
      const events = p.events.map((e) => ({ ...e, at: parseDate(e.date) }));
      const latest = events.some((e) => e.at) ? [...events].sort((a, b) => (b.at || 0) - (a.at || 0))[0] : events[0];
      items.push({
        key: `aps:${code}`,
        platform: 'aps',
        venue: apsVenue(code, p.journal),
        manuscriptId: code,
        title: p.title || '',
        status: p.status || latest?.text || '',
        updatedAt: latest?.at || null,
        extra: { events: events.slice(0, 20) },
      });
    }
    for (const w of warnings) ctx.log(w, 'error');
    if (!items.length && unreadable) throw parseError(B('APS 返回的结果页格式没有认出来，请在设置页「反馈问题」告诉我们', 'The APS result page format was not recognised; please report it under Settings > Report a problem'));
    return { items, checked: items.length > 0, warnings };
  },
};

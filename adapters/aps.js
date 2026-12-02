// APS Physical Review 稿件状态查询：公开页面，凭稿件号（LL12345 这种）和前三位作者之一的姓查询，不需要登录。
// 查询表单和"查不到"的页面已核实（2026-12）；查到时的结果页没有真实样本，解析见 lib/extract.js 的 apsStatus。

import { request } from '../lib/http.js';
import { getTrackIds } from '../lib/vault.js';
import { PERMISSION } from '../lib/hosts.js';
import { needCredential, parseError } from '../lib/errors.js';
import { parseDate } from '../lib/normalize.js';
import { B } from '../lib/i18n.js';

const FORM = 'https://authors.aps.org/Submissions/status/';

/** 每行一篇：稿件号加作者姓，例如 "LL12345 Smith"。返回 ["LL12345|Smith", …]。 */
export function parseApsEntries(text) {
  const out = [];
  for (const line of String(text || '').split(/[\n;；]+/)) {
    const m = /\b([A-Z]{1,3}\d{4,6})\b[\s,，:：]*([^\s,，].*)?$/i.exec(line.trim());
    if (!m || !m[2]) continue;
    const author = m[2].trim().replace(/\s+/g, ' ').slice(0, 60);
    out.push(`${m[1].toUpperCase()}|${author}`);
  }
  return [...new Set(out)];
}

const statusUrl = (code, author) => `${FORM.replace(/\/$/, '')}?accode=${encodeURIComponent(code)}&author=${encodeURIComponent(author)}`;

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
      throw needCredential(B('还没有允许扩展访问 authors.aps.org，请在账号页重新添加一次稿件号并点「允许」', 'Access to authors.aps.org has not been allowed; add the manuscripts again on the Accounts tab and click Allow'));
    const items = [];
    const warnings = [];
    let unreadable = 0;
    const entries = await getTrackIds('aps');
    for (const entry of entries) {
      const [code, author] = entry.split('|');
      const url = statusUrl(code, author);
      const r = await request(url);
      if (r.status >= 500 || r.status === 429) throw new Error(B(`APS 暂时不可用（HTTP ${r.status}），稍后自动重试`, `APS is temporarily unavailable (HTTP ${r.status}); it will be retried automatically`));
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
        venue: p.journal || 'APS Physical Review',
        manuscriptId: code,
        title: p.title || '',
        status: p.status || latest?.text || '',
        updatedAt: latest?.at || null,
        extra: { events: events.slice(0, 20) },
        url,
      });
    }
    for (const w of warnings) ctx.log(w, 'error');
    if (!items.length && unreadable) throw parseError(B('APS 返回的结果页格式没有认出来，请在设置页点「发邮件反馈」告诉我们', 'The APS result page format was not recognised; please tell us with Email us under Settings'));
    return { items, warnings };
  },
};

// IOP Publishing「Track My Article」：公开接口，凭稿件号（JPCM-123456 这种）查询，不需要登录。
// 接口和阶段表取自 publishingsupport.iopscience.iop.org/track-my-article 的前端代码（2026-12 核实）：
//   GET …/prod?articleId=<稿件号> → {"stage": 2, "sub_stage": 1, "doi": null}；查不到时 stage 为 0。
// 状态文字基本沿用 IOP 的阶段名，个别改写成能归到统一阶段的说法（例如 Revision → Revision requested）。

import { isDown } from '../lib/http.js';
import { getTrackIds } from '../lib/vault.js';
import { PERMISSION } from '../lib/hosts.js';
import { needCredential } from '../lib/errors.js';
import { B } from '../lib/i18n.js';

const API = 'https://oh0l6sxf16.execute-api.eu-west-1.amazonaws.com/prod?articleId=';
const PAGE = 'https://publishingsupport.iopscience.iop.org/track-my-article/';

export const IOP_STAGES = {
  '1.1': 'Editorial assessment',
  '2.1': 'Out to reviewers',
  '2.2': 'Reviewer agreed to report',
  '2.3': 'All reviewer reports received',
  '3.1': 'Revision requested',
  '3.2': 'Revision: out to reviewers',
  '3.3': 'Revision: all reviewer reports received',
  '4.1': 'Provisional acceptance',
  '4.2': 'Formal acceptance',
  '5.1': 'Accepted: in production',
  '5.2': 'Accepted: proof being prepared',
  '5.3': 'Accepted: proof check',
  '5.4': 'Accepted: preparing for publication',
  '6.1': 'Published',
  '7.1': 'Rejected',
  '7.2': 'Rejected, transfer offered',
  '7.3': 'Reject and resubmit',
  '8.1': 'Withdrawn',
};

/** 从文本里找出 IOP 稿件号（期刊代码-数字，可带 .R1）。也认 track-my-article 页面的 manuscript-id 参数。 */
export function parseIopIds(text) {
  const out = [];
  for (const m of String(text || '').matchAll(/\b([A-Z][A-Z0-9]{1,14}-\d{5,8})(?:\.R\d+)?\b/gi)) out.push(m[1].toUpperCase());
  return [...new Set(out)];
}

/** 接口返回 → 状态文字；查不到时返回 null。 */
export function iopStatus(d) {
  const stage = Number(d?.stage) || 0;
  if (!stage) return null;
  const code = `${stage}.${Number(d.sub_stage) || 1}`;
  return IOP_STAGES[code] || IOP_STAGES[`${stage}.1`] || `Stage ${code}`;
}

export default {
  id: 'iop',
  label: 'IOP Publishing',
  credIds: [],
  openUrl: PAGE,

  async enabled() {
    return (await getTrackIds('iop')).length > 0;
  },

  async run(ctx) {
    if (!(await chrome.permissions.contains({ origins: [PERMISSION.iop] })))
      throw needCredential(B('请允许访问 IOP 的查询服务：在账号页重新添加一次稿件号', "Allow access to IOP's tracking service: add the manuscript IDs again on the Accounts tab"));
    const items = [];
    const warnings = [];
    let down = 0;
    for (const id of await getTrackIds('iop')) {
      const r = await ctx.request(API + encodeURIComponent(id), { headers: { Accept: 'application/json' }, allowDown: true }).catch((e) => {
        if (e.code === 'blocked' || !ctx.alive()) throw e;
        warnings.push(e.message);
        return null;
      });
      if (!r) continue;
      let d = null;
      try {
        d = JSON.parse(r.text);
      } catch {}
      const status = iopStatus(d);
      if (!status) {
        // 无效稿件号返回 400，正文是 JSON、stage 为 0；不是 JSON 或 5xx、限流，是查询服务的问题，不是你填错了
        if (d && !isDown(r)) warnings.push(B(`${id}：查不到，请核对稿件号`, `${id}: not found; check the manuscript ID`));
        else {
          down++;
          warnings.push(B(`${id}：IOP 查询服务暂时没有响应（HTTP ${r.status}）`, `${id}: the IOP tracking service did not respond (HTTP ${r.status})`));
        }
        continue;
      }
      const journal = id.split('-')[0];
      items.push({
        key: `iop:${id}`,
        platform: 'iop',
        venue: journal,
        manuscriptId: id,
        title: '',
        status,
        extra: { stage: `${d.stage}.${d.sub_stage}`, doi: d.doi || null },
        url: `${PAGE}?manuscript-id=${encodeURIComponent(id)}`,
      });
    }
    for (const w of warnings) ctx.log(w, 'error');
    if (down && !items.length) throw new Error(B('IOP 查询服务暂时不可用，稍后自动重试', 'The IOP tracking service is temporarily unavailable; it will be retried automatically'));
    return { items, checked: items.length > 0, warnings };
  },
};

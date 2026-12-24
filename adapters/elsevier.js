// Elsevier Track your submission：公开 JSON 接口，不需要登录，凭投稿确认邮件里的 UUID 查询。
// 只覆盖审稿阶段；状态码映射取自 track.authorhub.elsevier.com 的前端代码。

import { isDown, throwIfDown } from '../lib/http.js';
import { getElsevierIds } from '../lib/vault.js';
import { B } from '../lib/i18n.js';

const API = 'https://tnlkuelk67.execute-api.us-east-1.amazonaws.com/tracker/';
// track.authorhub.elsevier.com/app.108faa67.js 只列出 3、4、23，其余码显示 Review Complete。
const STATUS = { 3: 'Under Review', 4: 'Required Reviews Complete', 23: 'Under Review' };

export function trackStatus(code) {
  if (code == null) return 'Unknown status (?)';
  return Object.hasOwn(STATUS, code) ? STATUS[code] : 'Review Complete';
}

/** 投稿确认邮件里「Track your submission」链接的样子，后面接 uuid。 */
export const TRACK_LINK = 'https://track.authorhub.elsevier.com/?uuid=';

/** 从链接或纯文本里取出 UUID。 */
export function parseTrackId(s) {
  return /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.exec(s || '')?.[0]?.toLowerCase() || null;
}

// 普通稿件记录只留不可逆的关联值，完整链接仅存在加密库中。
export async function trackRef(id) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id));
  return Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('');
}

export default {
  id: 'elsevier',
  label: 'Elsevier',
  credIds: [],
  openUrl: 'https://track.authorhub.elsevier.com/',

  async enabled() {
    return (await getElsevierIds()).length > 0;
  },

  async run(ctx) {
    const items = [];
    const errors = [];
    let down = null;
    for (const id of await getElsevierIds()) {
      const r = await ctx.request(API + id, { headers: { Accept: 'application/json' }, allowDown: true }).catch((e) => {
        if (e.code === 'blocked' || !ctx.alive()) throw e;
        errors.push(e.message);
        return null;
      });
      if (!r) continue;
      // 服务器出错：不是稿件查不到
      if (isDown(r)) {
        down = r;
        continue;
      }
      let d = null;
      try {
        d = JSON.parse(r.text);
      } catch {}
      if (!r.ok || !d?.PubdNumber) {
        errors.push(B(`${id.slice(0, 8)}…：查不到（HTTP ${r.status}），可能已结束审稿或链接有误`, `${id.slice(0, 8)}…: not found (HTTP ${r.status}); review may have ended or the link is wrong`));
        continue;
      }
      items.push({
        key: `elsevier:${d.PubdNumber}`,
        platform: 'elsevier',
        venue: d.JournalName || d.JournalAcronym,
        manuscriptId: d.PubdNumber,
        title: d.ManuscriptTitle,
        status: trackStatus(d.Status),
        submittedAt: d.SubmissionDate ? d.SubmissionDate * 1000 : null,
        updatedAt: d.LastUpdated ? d.LastUpdated * 1000 : null,
        extra: { statusCode: d.Status, revision: d.LatestRevisionNumber, reviewSummary: d.ReviewSummary || null },
        trackRef: await trackRef(id),
      });
    }
    // 全都没查到：不算查询成功；查到了一部分：其余的提示一下
    if (down && !items.length) throwIfDown(down, 'Elsevier');
    if (down) errors.push(B(`Elsevier 暂时不可用（HTTP ${down.status}），有的稿件这次没查到`, `Elsevier is temporarily unavailable (HTTP ${down.status}); some manuscripts were not checked`));
    for (const e of errors) ctx.log(e, 'error');
    return { items, checked: items.length > 0, warnings: errors };
  },
};

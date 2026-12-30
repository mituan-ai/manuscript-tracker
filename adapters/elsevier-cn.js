// 手动查询来源，不进后台调度。详情地址含临时参数，记录只指回查询入口。
import { ELSEVIER_CN_QUERY } from '../lib/hosts.js';
import { journalKey, parseDate } from '../lib/normalize.js';

function date(value) {
  const match = /^(\d{4})年(\d{1,2})月(\d{1,2})日$/.exec(value);
  return match && parseDate(`${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`);
}

export function elsevierCNItem(detail) {
  const { manuscriptNumber: manuscriptId, journalName: venue, status, manuscriptTitle: title } = detail || {};
  if (![manuscriptId, venue, status].every(v => typeof v === 'string' && v.trim())) return null;
  // 部分稿号要同时指定期刊才能查询。把刊名纳入键，跨刊同号不互相覆盖。
  const key = `elsevierCN:${journalKey(venue)}:${manuscriptId.toUpperCase()}`;
  if (key.length > 300) return null;
  const item = { key, platform: 'elsevierCN', manuscriptId, venue, status, url: ELSEVIER_CN_QUERY };
  if (typeof title === 'string' && title) item.title = title;
  // 移动版不显示提交日期，缺字段时沿用上次的记录。
  const submittedAt = date(detail.submissionDate), updatedAt = date(detail.lastUpdated);
  if (submittedAt) item.submittedAt = submittedAt;
  if (updatedAt) item.updatedAt = updatedAt;
  const counts = [detail.reviewersInvited, detail.reviewersAccepted, detail.reviewersCompleted];
  if (counts.every(n => typeof n === 'string' && /^\d+\+?$/.test(n))) {
    item.extra = { reviewSummary: { ReviewInvitationsSent: counts[0], ReviewInvitationsAccepted: counts[1], ReviewsCompleted: counts[2] } };
  }
  return item;
}

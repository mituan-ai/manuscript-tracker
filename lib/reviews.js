import { classicCode } from './em-login.js';

export const REVIEWER_HUB = 'https://reviewerhub.elsevier.com';
export const isReviewerHub = (url) => url.startsWith(REVIEWER_HUB + '/');

// 这些页面不能交给通用投稿表格识别，也不能把行内操作带进诊断。
export function reviewPage(url) {
  return isReviewerHub(url) ||
    url.startsWith('https://susy.mdpi.com/user/reviewer/') ||
    url.startsWith('https://review.frontiersin.org/review/') ||
    /^https:\/\/myfrontiers\.frontiersin\.org\/(?:overview|assignments)(?:[/?#]|$)/.test(url) ||
    (classicCode(url) && /^\/[^/]+\/reviewer/i.test(new URL(url).pathname));
}

// 在审页由离屏文档解析，邀请页在工作标签里执行同一函数，只传回稿号和日期。
export function emReviewTable(invitationUrl, doc = document) {
  const invited = !!invitationUrl;
  if (invited) {
    if (doc.URL !== invitationUrl) return null;
    if (doc.querySelector('#PnlGridSection .loading')?.getClientRects().length) return null;
    if (doc.querySelector('.fg-empty-bar')?.getClientRects().length) return [];
  } else if (doc.body.textContent.includes('There are no documents currently assigned to you for review.')) return [];

  // 邀请列表的固定列和滚动列分开，每一侧各有表头表和数据表。
  for (const grid of doc.querySelectorAll(invited ? '.fg-fixed-data, .fg-nonfixed-data' : 'table#datatable')) {
    const headers = [...grid.querySelectorAll('thead th')].map(th => th.textContent.replace(/\s/g, '').toLowerCase());
    const number = headers.indexOf('manuscriptnumber'), due = headers.indexOf('datereviewdue');
    if (number < 0 || (!invited && due < 0)) continue;
    const rows = [...grid.querySelectorAll(invited ? '.fg-rows-table > tbody > tr' : ':scope > tbody > tr')];
    if (rows.length) return rows.map(tr => ({
      id: tr.children[number]?.textContent.trim(),
      date: tr.children[due]?.textContent.trim(),
    }));
  }
  return null;
}

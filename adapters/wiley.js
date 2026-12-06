// Wiley 作者看板（authors.wiley.com/dashboard）：借用浏览器里的 Wiley 登录，不保存密码。2026-12 用真实账号核实：
//   GET /dashboard/api/v2/cards（带 Cookie）→ {"content": [卡片…], "journalInfoList": [{journalId, publicationName}…],
//   "errorMessage", "affectedSystem"}，一次返回全部，没有分页。看板页面就是用它渲染的。
// 卡片 sourceSystem：rex（Wiley Research Exchange 投稿系统里的稿件）或 AS（Author Services，录用后进入出版流程的文章）。
// cardState.name 是页面上显示的状态（Submitted、Editor Assignment in Progress…），status 是粗分类
// InProgress / Finished / Closed / Failed。206 表示某个来源系统出了问题、结果不全；424 表示出错。
// 没登录时 cards 302 到 /dashboard/error，/dashboard/api/v1/auth/session 返回 {"isAuthenticated": false}；会话约两天过期。
// 只读：只调用列表接口，不打开、不修改任何稿件。

import { request } from '../lib/http.js';
import { PERMISSION } from '../lib/hosts.js';
import { needCredential, needHuman, parseError } from '../lib/errors.js';
import { parseDate } from '../lib/normalize.js';
import { B } from '../lib/i18n.js';

const ORIGIN = 'https://authors.wiley.com';
const DASHBOARD = `${ORIGIN}/dashboard`;
const CARDS = `${DASHBOARD}/api/v2/cards`;

/** 卡片里的日期：{label: 'Submitted', dateValue: {variables: [{type: 'date-time', value: ISO}]}} */
const dateOf = (card, label) => {
  const d = (card.dates || []).find((x) => String(x.label).toLowerCase() === label);
  return parseDate(d?.dateValue?.variables?.find((v) => /date/i.test(v.type || ''))?.value);
};

/** 卡片上的链接只接受 Wiley 自己的网站，其余一律回到看板。 */
const safeUrl = (u) => (/^https:\/\/(authors|submission)\.wiley\.com\//.test(u || '') ? u : DASHBOARD);

/** 看板的一张卡片 → 稿件；还没提交的草稿不追踪，返回 null。 */
export function wileyItem(card, journals = {}) {
  const name = card?.cardState?.name || '';
  if (!card?.submissionId || /^draft$/i.test(name)) return null;
  const revised = dateOf(card, 'revised');
  return {
    key: `wiley:${card.submissionId}`, // 稿号可能晚于卡片出现，键用不变的 submissionId
    platform: 'wiley',
    venue: journals[card.journalId] || 'Wiley',
    manuscriptId: card.manuscriptId || '',
    title: String(card.title?.text || '').trim(),
    status: name,
    submittedAt: dateOf(card, 'submitted'),
    updatedAt: Math.max(revised || 0, dateOf(card, 'updated') || 0, parseDate(card.modifiedAt) || 0) || null,
    extra: { source: card.sourceSystem || null, coarse: card.cardState?.status || null, articleType: card.metaData?.articleDisplayType || null, revisedAt: revised, submissionId: card.submissionId },
    url: safeUrl(card.title?.variables?.find((v) => v.type === 'link')?.value),
  };
}

/** cards 接口的返回 → 稿件列表。 */
export function wileyItems(j) {
  const journals = Object.fromEntries((j.journalInfoList || []).map((x) => [x.journalId, x.publicationName]));
  return (j.content || []).map((c) => wileyItem(c, journals)).filter(Boolean);
}

const expired = () => needHuman(B('Wiley 的登录已过期：在浏览器里打开 authors.wiley.com 登录一次即可恢复', 'Your Wiley sign-in has expired; sign in at authors.wiley.com in the browser once to resume'));

export default {
  id: 'wiley',
  label: 'Wiley',
  credIds: [],
  openUrl: DASHBOARD,

  async enabled(ctx) {
    return !!(await ctx.getState()).connected;
  },

  async run(ctx) {
    if (!(await chrome.permissions.contains({ origins: [PERMISSION.wiley] })))
      throw needCredential(B('还没有允许扩展访问 authors.wiley.com，请在账号页点「连接 Wiley」', 'Access to authors.wiley.com has not been allowed; click Connect Wiley on the Accounts tab'));

    const r = await request(CARDS, { headers: { Accept: 'application/json' } });
    const final = new URL(r.url);
    // 服务器出错或维护时不是"没登录"
    if (r.status >= 500 || r.status === 429 || r.status === 424) throw new Error(B(`Wiley 暂时不可用（HTTP ${r.status}），稍后自动重试`, `Wiley is temporarily unavailable (HTTP ${r.status}); it will be retried automatically`));
    const bad = () => parseError(B(`Wiley 稿件列表格式不对（HTTP ${r.status}）`, `Unexpected Wiley manuscript list (HTTP ${r.status})`));
    if (final.origin !== ORIGIN) throw bad();
    // 没登录时被重定向到 /dashboard/error
    if (r.status === 401 || r.status === 403 || final.pathname === '/dashboard/error') throw expired();
    let j = null;
    try {
      j = JSON.parse(r.text);
    } catch {}
    if (!r.ok || !j || !Array.isArray(j.content)) throw bad();

    const items = wileyItems(j);
    ctx.log(`${items.length} 篇（共 ${j.content.length} 张卡片，草稿不计）`);
    // 206 或带 affectedSystem/errorMessage：某个来源系统没响应，列表不全。拿到的照常更新，其余的保留上次的结果
    const why = [].concat(j.affectedSystem || []).filter(Boolean).join(', ') || j.errorMessage || (r.status === 206 ? 'HTTP 206' : '');
    return { items, warnings: why ? [B(`有一部分稿件暂时没取到（${why}）`, `Some manuscripts could not be loaded (${why})`)] : [] };
  },
};

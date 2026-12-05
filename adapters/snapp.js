// Springer Nature Snapp（BMC、Nature 系列、Scientific Reports 和迁过去的 Springer 期刊）：借用浏览器里的登录，不保存密码。
// 2026-12 用真实账号核实：「Your submissions」列表页 /your-submissions 由服务器渲染（只靠 Cookie），没登录时跳到
// idp*.springernature.com 的登录页；没有稿件时列表里是「No records found」；草稿不在列表里，也没有详情页。
// 稿件详情页 /submission-details/<uuid> 的结构来自用户截图和第三方扩展，列表页有稿件时的样子还没见过：
// 所以列表页既不是「No records found」、又找不到详情页链接时报「可能改版了」，不当成 0 篇。
// 只读：只打开列表页和稿件详情页。

import { request, sleep } from '../lib/http.js';
import { PERMISSION } from '../lib/hosts.js';
import { TrackerError, needCredential, needHuman, parseError } from '../lib/errors.js';
import { parseDate } from '../lib/normalize.js';
import { B, mapB } from '../lib/i18n.js';

const ORIGIN = 'https://submission.springernature.com';
const LIST = `${ORIGIN}/your-submissions`;
const MAX_MANUSCRIPTS = 60;

/** 稿件详情页解析结果 → 稿件。 */
export function snappItem(d) {
  return {
    key: `snapp:${d.id}`,
    platform: 'snapp',
    venue: d.journal || 'Springer Nature',
    manuscriptId: d.manuscriptId || '',
    title: d.title || '',
    status: d.status,
    updatedAt: parseDate(d.updated),
    extra: { step: d.step, type: d.type },
    url: `${ORIGIN}/submission-details/${d.id}`,
  };
}

const expired = () => needHuman(B('Springer Nature 的登录已过期：在浏览器里打开 submission.springernature.com 登录一次即可恢复', 'Your Springer Nature sign-in has expired; sign in at submission.springernature.com in the browser once to resume'));

export default {
  id: 'snapp',
  label: 'Springer Nature Snapp',
  credIds: [],
  openUrl: LIST,

  async enabled(ctx) {
    return !!(await ctx.getState()).connected;
  },

  async run(ctx) {
    if (!(await chrome.permissions.contains({ origins: [PERMISSION.snapp] })))
      throw needCredential(B('还没有允许扩展访问 submission.springernature.com，请在账号页点「连接 Springer Nature」', 'Access to submission.springernature.com has not been allowed; click Connect Springer Nature on the Accounts tab'));
    const open = async (url) => {
      const r = await request(url);
      if (r.status >= 500 || r.status === 429) throw new Error(B(`Springer Nature 暂时不可用（HTTP ${r.status}），稍后自动重试`, `Springer Nature is temporarily unavailable (HTTP ${r.status}); it will be retried automatically`));
      const p = await ctx.extract('snappPage', r.text, r.url);
      if (p.login || r.status === 401 || r.status === 403 || /[?&]error=cookies_not_supported/.test(r.url)) throw expired();
      if (!r.ok || new URL(r.url).origin !== ORIGIN) throw parseError(B(`Springer Nature 返回了意外的页面（HTTP ${r.status}）`, `Springer Nature returned an unexpected page (HTTP ${r.status})`));
      return p;
    };
    const list = await open(LIST);
    if (!list.list) throw parseError(B('Springer Nature 的稿件列表页没有认出来，可能改版了', 'The Springer Nature submissions page was not recognised; the site may have changed'));
    if (!list.details.length && !list.empty) throw parseError(B('Springer Nature 的稿件列表里没有找到稿件链接，可能改版了', 'No manuscript links on the Springer Nature submissions page; the site may have changed'));

    const items = [];
    const warnings = [];
    let firstError = null;
    for (const d of list.details.slice(0, MAX_MANUSCRIPTS)) {
      if (!ctx.alive()) return { items: [] };
      await sleep(400);
      try {
        const p = await open(d.url);
        if (!p.detail) throw parseError(B('稿件详情页里没有找到状态，可能改版了', 'No status on the manuscript page; the site may have changed'));
        items.push(snappItem(p.detail));
      } catch (e) {
        if (e.code === 'need-human' || e.code === 'blocked') throw e; // 整个网站的问题，后面的也查不了
        // 一篇出错不耽误其他稿件；这篇保留上次的结果
        firstError ||= e;
        warnings.push(mapB(e.message, (t, l) => (l === 'zh' ? `有一篇稿件没查到：${t}` : `One manuscript could not be checked: ${t}`)));
        ctx.log(e.message, 'error');
      }
    }
    if (list.details.length && !items.length) throw new TrackerError(firstError.code || 'error', firstError.message);
    if (list.details.length > MAX_MANUSCRIPTS) warnings.push(B(`稿件太多，只查了前 ${MAX_MANUSCRIPTS} 篇`, `Too many manuscripts; only the first ${MAX_MANUSCRIPTS} were checked`));
    // 列表分页（还没见过）：只查了第一页，说出来，不静默漏掉
    if (list.next) warnings.push(B('稿件列表有下一页，目前只查了第一页', 'The submissions list has more pages; only the first page was checked'));
    ctx.log(`${items.length} 篇`);
    return { items, warnings };
  },
};

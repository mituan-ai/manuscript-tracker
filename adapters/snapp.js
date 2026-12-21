// Springer Nature Snapp（BMC、Nature 系列、Scientific Reports 和迁过去的 Springer 期刊）。
// 2026-12 用真实账号核实：「Your submissions」列表页 /your-submissions 由服务器渲染（只靠 Cookie），没登录时跳到
// idp-personal-authenticator.springernature.com 的登录页（先填邮箱，下一页填密码）；没有稿件时列表里是「No records found」；
// 草稿不在列表里，也没有详情页。登录状态在会话 Cookie（idp_session）里：后台的请求续不上，真实页面里统一登录还记得你时
// 会自动续上，所以过期时用 signInWindow 在最小化窗口里打开列表页，停在登录页时用保存的账号填表。
// 稿件详情页 /submission-details/<uuid> 的结构来自用户截图和第三方扩展，列表页有稿件时的样子还没见过：
// 所以列表页既不是「No records found」、又找不到详情页链接时报「可能改版了」，不当成 0 篇。
// 只读：只打开列表页和稿件详情页。

import { sleep, signedOutOrThrow } from '../lib/http.js';
import { PERMISSION, SESSION_SITES } from '../lib/hosts.js';
import { TrackerError, needCredential, needHuman, parseError } from '../lib/errors.js';
import { parseDate, stageOf, STAGES } from '../lib/normalize.js';
import { B, mapB } from '../lib/i18n.js';
import { orcidPlan } from '../lib/orcid.js';

const ORIGIN = 'https://submission.springernature.com';
const LIST = `${ORIGIN}/your-submissions`;
const MAX_MANUSCRIPTS = 60;

/** 稿件详情页解析结果 → 稿件。 */
function snappItem(d) {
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

const expired = () => needHuman(B('请登录一次 Springer Nature', 'Sign in to Springer Nature once'));

export default {
  id: 'snapp',
  label: 'Springer Nature Snapp',
  credIds: ['snapp'],
  openUrl: LIST,

  async enabled(ctx) {
    return !!(await ctx.getState()).connected;
  },

  async run(ctx) {
    if (!(await chrome.permissions.contains({ origins: [PERMISSION.snapp] })))
      throw needCredential(B('请允许访问 springernature.com', 'Allow access to springernature.com'));
    // 没登录时返回 null：跳到了登录页，或跳转在后台请求里走不通
    const open = async (url) => {
      const r = await ctx.request(url).catch((e) => signedOutOrThrow(e, url));
      if (!r) throw expired();
      const p = await ctx.extract('snappPage', r.text, r.url);
      if (p.login || r.status === 401 || r.status === 403 || /[?&]error=cookies_not_supported/.test(r.url)) throw expired();
      if (!r.ok || new URL(r.url).origin !== ORIGIN) throw parseError(B(`Springer Nature 返回了意外的页面（HTTP ${r.status}）`, `Springer Nature returned an unexpected page (HTTP ${r.status})`));
      return p;
    };
    // 没登录时返回 null（交给最小化窗口续登）
    const listPage = () => open(LIST).catch((e) => (e.code === 'need-human' ? null : Promise.reject(e)));
    // 没有 Springer Nature 密码、你用 ORCID 登录的：登录页上点「Continue with ORCID」（页面脚本），在 orcid.org 填 ORCID 账号
    const signIn = async () =>
      ctx.signIn({
        credId: 'snapp',
        ...((await ctx.getCred('snapp')) ? null : await orcidPlan(ctx, 'snapp')),
        url: LIST,
        label: 'Springer Nature',
        ready: (_w, tab) => SESSION_SITES.snapp.pages.test(tab.url || ''),
        check: listPage,
      });
    const list = (await listPage()) || (await signIn());
    if (!list) {
      if (!(await ctx.getCred('snapp'))) throw needCredential(B('请保存 Springer Nature 账号', 'Save your Springer Nature account'));
      throw expired();
    }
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
    // 列表空了、之前查到的稿件却还没结束：多半登录了另一个账号，不报成「0 篇」
    if (list.empty) {
      const gone = (await ctx.known()).filter((it) => !STAGES[stageOf(it.status)]?.final).length;
      if (gone) warnings.push(B(`有 ${gone} 篇进行中的稿件没找到，请用投稿账号重新登录 Springer Nature`, `${gone} in-progress manuscript${gone === 1 ? ' is' : 's are'} missing; sign in to Springer Nature with the account you submitted from`));
    }
    ctx.log(B(`${items.length} 篇`, `${items.length} manuscripts`));
    return { items, warnings };
  },
};

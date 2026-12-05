// MDPI SuSy：借用浏览器里的 MDPI 登录，不保存密码。2026-12 用真实账号核实的流程：
//   1. GET /user/my_manuscripts/status：页面脚本里有 susy_csrf_token；没登录时经 /user/login 跳到 auth.mdpi.com（扩展没有权限，请求失败）
//   2. GET /user/ajax/get_api_jwt → {"token": "…"}
//   3. GET /restapi/my_manuscript/list?status_type=<分类>&current_page=1&page_size=50，
//      带请求头 susy-auth-token: Bearer <token>、susy-csrf-token、X-Requested-With
//      → {"success": true, "data": {"results": [{ms_id, title, journal, submission_date, status, view_url…}], "count": n}}
// 分类：under_processing（处理中）、published、rejected；incomplete_submission 是没交的草稿，不查。
// 只读：只调用列表接口，不打开、不提交任何稿件操作。

import { request, sleep } from '../lib/http.js';
import { PERMISSION } from '../lib/hosts.js';
import { needCredential, needHuman, parseError, blocked } from '../lib/errors.js';
import { parseDate } from '../lib/normalize.js';
import { B } from '../lib/i18n.js';

const ORIGIN = 'https://susy.mdpi.com';
const LIST_PAGE = `${ORIGIN}/user/my_manuscripts/status`;
const TYPES = ['under_processing', 'published', 'rejected'];
const PAGE_SIZE = 50;
const MAX_PAGES = 20; // 每类最多 1000 篇

/** 列表接口的一条 → 稿件。 */
export function mdpiItem(r) {
  if (!r?.ms_id) return null;
  return {
    key: `mdpi:${r.ms_id}`,
    platform: 'mdpi',
    venue: r.journal || 'MDPI',
    manuscriptId: r.ms_id,
    title: r.title || '',
    status: r.status || '',
    submittedAt: parseDate(r.submission_date || r.created_at),
    extra: { section: r.section || null, specialIssue: r.special_issue || null, doi: r.doi || null },
    url: /^https:\/\/susy\.mdpi\.com\//.test(r.view_url || '') ? r.view_url : LIST_PAGE,
  };
}

/** MDPI 前面的 CDN 认为是机器人时返回 403「Access Denied」（无头浏览器里能复现），任何一步都可能；打开一次网站通常就好。 */
const isBlocked = (r) => r.status === 403 && /access denied/i.test(r.text);
const blockedErr = () => blocked(B('MDPI 拦截了后台请求：打开 susy.mdpi.com 后点一下扩展图标，会马上重试', 'MDPI blocked the background request; open susy.mdpi.com and click the extension icon to retry right away'));
/** 5xx、限流：MDPI 那边的问题，稍后自动重试，不算改版。 */
const checkUp = (r) => {
  if (isBlocked(r)) throw blockedErr();
  if (r.status >= 500 || r.status === 429) throw new Error(B(`MDPI 暂时不可用（HTTP ${r.status}），稍后自动重试`, `MDPI is temporarily unavailable (HTTP ${r.status}); it will be retried automatically`));
};

/**
 * 没登录时稿件页经 /user/login 跳到 auth.mdpi.com 登录，扩展没有那个网站的权限，fetch 直接失败（TypeError）。
 * 只在这种失败时，对稿件页再发一次不跟随跳转的请求：是跳转就是没登录，否则原样报错（超时、被拦截都不在此列）。
 */
async function signedOutOrRethrow(e) {
  if (!(e instanceof TypeError)) throw e;
  const redirected = await fetch(LIST_PAGE, { credentials: 'include', cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(8000) }).then(
    (r) => r.type === 'opaqueredirect',
    () => false,
  );
  throw redirected ? expired() : e;
}

const expired = () => needHuman(B('MDPI 的登录已过期：在浏览器里打开 susy.mdpi.com 登录一次即可恢复', 'Your MDPI sign-in has expired; sign in at susy.mdpi.com in the browser once to resume'));

export default {
  id: 'mdpi',
  label: 'MDPI',
  credIds: [],
  openUrl: LIST_PAGE,

  async enabled(ctx) {
    return !!(await ctx.getState()).connected;
  },

  async run(ctx) {
    if (!(await chrome.permissions.contains({ origins: [PERMISSION.mdpi] })))
      throw needCredential(B('还没有允许扩展访问 susy.mdpi.com，请在账号页点「连接 MDPI」', 'Access to susy.mdpi.com has not been allowed; click Connect MDPI on the Accounts tab'));

    const page = await request(LIST_PAGE).catch(signedOutOrRethrow);
    checkUp(page);
    if (/\/user\/login/.test(new URL(page.url).pathname) || /name=["']?password/i.test(page.text)) throw expired();
    const csrf = /susy_csrf_token:\s*'([^']+)'/.exec(page.text)?.[1];
    if (!csrf) throw parseError(B('MDPI 页面里没有找到 CSRF 令牌，可能改版了', 'No CSRF token found on the MDPI page; the site may have changed'));

    const jr = await request(`${ORIGIN}/user/ajax/get_api_jwt`, { headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' } });
    checkUp(jr);
    let token = null;
    try {
      token = JSON.parse(jr.text).token;
    } catch {}
    if (!token) throw jr.status === 401 || jr.status === 403 ? expired() : parseError(B(`MDPI 没有返回接口令牌（HTTP ${jr.status}）`, `MDPI did not return an API token (HTTP ${jr.status})`));
    const headers = {
      Accept: 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      'susy-csrf-token': csrf,
      'susy-auth-token': /^Bearer /.test(token) ? token : `Bearer ${token}`,
    };

    const items = [];
    for (const type of TYPES) {
      for (let p = 1; p <= MAX_PAGES; p++) {
        const r = await request(`${ORIGIN}/restapi/my_manuscript/list?status_type=${type}&current_page=${p}&page_size=${PAGE_SIZE}`, { headers });
        checkUp(r);
        if (r.status === 401 || r.status === 403) throw expired();
        let j = null;
        try {
          j = JSON.parse(r.text);
        } catch {}
        if (!j?.success || !Array.isArray(j.data?.results)) throw parseError(B(`MDPI 稿件列表格式不对（${type}，HTTP ${r.status}）`, `Unexpected MDPI manuscript list (${type}, HTTP ${r.status})`));
        items.push(...j.data.results.map(mdpiItem).filter(Boolean));
        if (p * PAGE_SIZE >= (j.data.count || 0)) break;
        await sleep(400);
      }
      await sleep(400);
    }
    ctx.log(`${items.length} 篇`);
    return { items };
  },
};

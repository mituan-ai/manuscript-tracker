// MDPI 主列表需要 CSRF 和 JWT 两个令牌，不查询草稿分类。共同作者稿件另读网页。
// 用户限制 auth.mdpi.com 的访问权限时，跳转到登录页的请求可能直接失败。

import { sessionAdapter } from './session.js';
import { sleep, signedOutOrThrow } from '../lib/http.js';
import { LOGIN_PERMISSION, SESSION_SITES } from '../lib/hosts.js';
import { needCredential, needHuman, parseError, blocked } from '../lib/errors.js';
import { parseDate } from '../lib/normalize.js';
import { B, mapB } from '../lib/i18n.js';
import { loginPlan } from '../lib/orcid.js';
import { pagination, jsonPage } from './pages.js';
import { saveReviews } from '../lib/store.js';

const ORIGIN = 'https://susy.mdpi.com';
const LIST_PAGE = `${ORIGIN}/user/my_manuscripts/status`;
// ORCID 登录后先回 auth.mdpi.com，再转到 SuSy。
const ORCID_LOGIN =
  'https://orcid.org/oauth/authorize?client_id=APP-WRQOUAK78G5F7GMD&response_type=code&scope=%2Fread-limited%2B%2Factivities%2Fupdate%2B%2Fperson%2Fupdate&redirect_uri=https%3A%2F%2Fauth.mdpi.com%2Forcid%2Flogin';
const CO_PAGE = `${ORIGIN}/user/manuscripts/co-authored`;
const REVIEW_PAGE = `${ORIGIN}/user/reviewer/status`;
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

/** 共同作者稿件页的一行 → 稿件。期刊名没写时用稿件号前面的缩写（jcm → JCM，diagnostics → Diagnostics）。 */
export function mdpiCoItem(r) {
  const abbr = r.id.split('-')[0];
  return {
    key: `mdpi:${r.id}`,
    platform: 'mdpi',
    venue: r.journal || (abbr.length <= 5 ? abbr.toUpperCase() : abbr[0].toUpperCase() + abbr.slice(1)),
    manuscriptId: r.id,
    title: r.title || '',
    status: r.status,
    submittedAt: parseDate(r.submitted),
    extra: { coAuthor: true },
    url: /^https:\/\/susy\.mdpi\.com\//.test(r.url || '') ? r.url : CO_PAGE,
  };
}

/**
 * 你是共同作者的稿件。有稿件时的页面没有样本：没认全、可能有下一页时都给提示（请用户告诉我们），不当成没有稿件。
 * 出错时抛出，由调用方降级成提示，不影响已经查到的自己的稿件。
 */
async function coAuthored(ctx) {
  const r = await ctx.request(CO_PAGE);
  checkUp(r);
  const u = new URL(r.url);
  if (u.origin !== ORIGIN || /\/user\/login/.test(u.pathname) || /name=["']?password/i.test(r.text)) throw new Error(B('登录状态不对，打开一次 susy.mdpi.com 即可', 'not signed in; open susy.mdpi.com once'));
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const p = await ctx.extract('mdpiCoAuthored', r.text, r.url);
  const tell = B('请在「设置 → 反馈问题」告诉我们（附上该页截图，遮住标题即可）', 'please report it under Settings > Report a problem (a screenshot with titles hidden helps)');
  const warn =
    p.unknown || (!p.empty && !p.rows.length) ? mapB(tell, (t, l) => (l === 'zh' ? `共同作者的稿件页和预想的不一样，没有认出稿件，${t}` : `The co-authored manuscripts page looks different than expected and none were recognised; ${t}`))
    : p.ids > p.rows.length ? mapB(tell, (t, l) => (l === 'zh' ? `共同作者的稿件只认出 ${p.rows.length} 篇（页面上有 ${p.ids} 个稿件号），${t}` : `Only ${p.rows.length} of ${p.ids} co-authored manuscripts were recognised; ${t}`))
    : p.more ? mapB(tell, (t, l) => (l === 'zh' ? `共同作者的稿件可能还有下一页，目前只查了第一页，${t}` : `The co-authored list may have more pages and only the first was checked; ${t}`))
    : null;
  return { items: p.rows.map(mdpiCoItem), warning: warn };
}

/** MDPI 前面的 CDN 认为是机器人时返回 403「Access Denied」（无头浏览器里能复现），任何一步都可能；打开一次网站通常就好。 */
const isBlocked = (r) => r.status === 403 && /access denied/i.test(r.text);
const blockedErr = () => blocked(B('MDPI 拦截了查询，请在 susy.mdpi.com 完成验证后刷新追踪面板', 'MDPI blocked the check. Complete verification on susy.mdpi.com and refresh the tracker'));
const checkUp = (r) => {
  if (isBlocked(r)) throw blockedErr();
};

/** 稿件页：没登录时返回 null（允许访问 auth.mdpi.com 后，跳转会停在它的登录页上）。 */
async function listPage(ctx) {
  const page = await ctx.request(LIST_PAGE).catch((e) => signedOutOrThrow(e, LIST_PAGE));
  if (!page) return null;
  checkUp(page);
  const u = new URL(page.url);
  if (u.origin !== ORIGIN || /\/user\/login/.test(u.pathname) || /name=["']?password/i.test(page.text)) return null;
  return page;
}

const expired = () => needHuman(B('请登录一次 MDPI', 'Sign in to MDPI once'));

export default sessionAdapter({
  id: 'mdpi', credIds: ['mdpi'], openUrl: LIST_PAGE,
  access: B('请允许访问 susy.mdpi.com', 'Allow access to susy.mdpi.com'),
  async run(ctx) {
    let page = await listPage(ctx);
    if (!page) {
      // 登录页在 auth.mdpi.com：有账号却没允许访问它时，没法自动填表
      if ((await ctx.getCred('mdpi')) && !(await chrome.permissions.contains({ origins: [LOGIN_PERMISSION.mdpi] })))
        throw needCredential(B('请允许访问 auth.mdpi.com', 'Allow access to auth.mdpi.com'));
      // 没有 MDPI 密码、你用 ORCID 登录 MDPI 的：走 ORCID
      const plan = await loginPlan(ctx, 'mdpi');
      page = await ctx.signIn({
        ...plan,
        url: plan.orcid ? ORCID_LOGIN : LIST_PAGE,
        label: 'MDPI',
        ready: (_w, tab) => SESSION_SITES.mdpi.pages.test(tab.url || ''),
        // 没允许访问 auth.mdpi.com 时读不到那里的网址：加载完了还读不到，就是停在了它的登录页（统一登录还记得你时只是跳转经过）
        atLogin: (tab) => tab.status === 'complete' && !tab.url,
        check: () => listPage(ctx),
      });
      if (!page) throw expired();
    }
    const csrf = /susy_csrf_token:\s*'([^']+)'/.exec(page.text)?.[1];
    if (!csrf) throw parseError(B('MDPI 页面里没有找到 CSRF 令牌，可能改版了', 'No CSRF token found on the MDPI page; the site may have changed'));

    const jr = await ctx.request(`${ORIGIN}/user/ajax/get_api_jwt`, { headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' } });
    checkUp(jr);
    const tokenError = () => jr.status === 401 || jr.status === 403 ? expired() : parseError(B(`MDPI 没有返回接口令牌（HTTP ${jr.status}）`, `MDPI did not return an API token (HTTP ${jr.status})`));
    const token = jsonPage(jr, tokenError)?.token;
    if (!token) throw tokenError();
    const headers = {
      Accept: 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      'susy-csrf-token': csrf,
      'susy-auth-token': /^Bearer /.test(token) ? token : `Bearer ${token}`,
    };

    const items = [];
    const warnings = [];
    for (const type of TYPES) {
      const invalid = () => parseError(B(`未能读全 MDPI 稿件列表（${type}）`, `Incomplete MDPI manuscript list (${type})`));
      const pages = pagination(invalid);
      for (let p = 1; p <= MAX_PAGES; p++) {
        const r = await ctx.request(`${ORIGIN}/restapi/my_manuscript/list?status_type=${type}&current_page=${p}&page_size=${PAGE_SIZE}`, { headers });
        checkUp(r);
        if (r.status === 401 || r.status === 403) throw expired();
        const formatError = () => parseError(B(`MDPI 稿件列表格式不对（${type}，HTTP ${r.status}）`, `Unexpected MDPI manuscript list (${type}, HTTP ${r.status})`));
        const j = jsonPage(r, formatError);
        if (!j?.success || !Array.isArray(j.data?.results)) throw formatError();
        for (const row of j.data.results) {
          const item = mdpiItem(row);
          if (!item) throw invalid();
          pages.add(item.key);
          items.push(item);
        }
        const { count } = j.data;
        if (pages.complete(typeof count === 'string' && /^\d+$/.test(count) ? +count : count)) break;
        if (p === MAX_PAGES) warnings.push(B(`${type} 仅查了前 ${MAX_PAGES} 页`, `Only the first ${MAX_PAGES} pages of ${type} were checked`));
        await sleep(400);
      }
      await sleep(400);
    }
    // 共同作者的稿件：和上面重复的（你也是通讯作者）以上面的为准
    try {
      await sleep(400);
      const co = await coAuthored(ctx);
      const own = new Set(items.map((x) => x.key));
      const added = co.items.filter((x) => !own.has(x.key));
      items.push(...added);
      if (co.warning) warnings.push(co.warning);
      ctx.log(B(`${items.length} 篇（其中共同作者 ${added.length} 篇）`, `${items.length} manuscripts, ${added.length} co-authored`));
    } catch (e) {
      // 自己的稿件已经查到了：共同作者这一步出什么错（被拦截、超时、登录状态不对）都只提示，下次再试
      warnings.push(mapB(e.message, (t, l) => (l === 'zh' ? `共同作者的稿件暂时没查到：${t}` : `Co-authored manuscripts could not be checked: ${t}`)));
      ctx.log(warnings.at(-1), 'error');
    }
    if (ctx.settings?.reviews && ctx.alive()) {
      try {
        const r = await ctx.request(REVIEW_PAGE);
        const page = r.url.replace(/\/$/, '');
        const tasks = r.ok && (page === REVIEW_PAGE || page === REVIEW_PAGE + '/pending') &&
          await ctx.extract('mdpiReviews', r.text, REVIEW_PAGE);
        if (!Array.isArray(tasks)) throw new Error();
        const site = new URL(ORIGIN).hostname;
        await saveReviews(ctx, site, tasks);
        if (ctx.reviewChecks) ctx.reviewChecks[site] = true;
      } catch {
        return { items, warnings, supplementalWarnings: [B('MDPI 审稿任务未更新', 'MDPI review tasks could not be refreshed')] };
      }
    }
    return { items, warnings };
  },
});

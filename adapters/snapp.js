// Springer Nature Snapp（BMC、Nature 系列、Scientific Reports 和迁过去的 Springer 期刊）。
// 2026-12 用真实账号核实：「Your submissions」列表页 /your-submissions 由服务器渲染（只靠 Cookie），没登录时跳到
// idp-personal-authenticator.springernature.com 的登录页（先填邮箱，下一页填密码）；没有稿件时列表里是「No records found」；
// 草稿不在列表里，也没有详情页。登录状态在会话 Cookie（idp_session）里：后台的请求续不上，真实页面里统一登录还记得你时
// 会自动续上，所以过期时用 signInWindow 在最小化窗口里打开列表页，停在登录页时用保存的账号填表。
// 稿件详情页 /submission-details/<uuid> 的结构来自用户截图和第三方扩展，列表页有稿件时的样子还没见过：
// 所以列表页既不是「No records found」、又找不到详情页链接时报「可能改版了」，不当成 0 篇。
// 只读：只打开列表页和稿件详情页。

import { sleep, signedOutOrThrow } from '../lib/http.js';
import { requireAccess, SESSION_SITES } from '../lib/hosts.js';
import { TrackerError, needCredential, needHuman, parseError } from '../lib/errors.js';
import { parseDate, stageOf, STAGES } from '../lib/normalize.js';
import { B, mapB } from '../lib/i18n.js';
import { loginPlan } from '../lib/orcid.js';
import { snLinkIdentity, snLinkPairs } from '../lib/snlink.js';

const ORIGIN = 'https://submission.springernature.com';
const LIST = `${ORIGIN}/your-submissions`;
const DASHBOARD = 'https://link.springernature.com/home/submissions';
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

// 首次连接未能续登时，在横幅中直接提示保存账号。
const accountHint = { title: 'message', level: 'action' };
const expired = () => needHuman(B('请登录一次 Springer Nature', 'Sign in to Springer Nature once'));

export default {
  id: 'snapp',
  label: 'Springer Nature Snapp',
  credIds: ['snapp'],
  openUrl: LIST,
  errorHints: { 'need-credential': accountHint },

  async enabled(ctx) {
    return !!(await ctx.getState()).connected;
  },

  async run(ctx) {
    await requireAccess('snapp', B('请允许访问 springernature.com', 'Allow access to springernature.com'));
    const open = async (url) => {
      const r = await ctx.request(url).catch((e) => signedOutOrThrow(e, url));
      if (!r) throw expired();
      const p = await ctx.extract('snappPage', r.text, r.url);
      if (p.login || r.status === 401 || r.status === 403 || /[?&]error=cookies_not_supported/.test(r.url)) throw expired();
      const final = new URL(r.url);
      if (!r.ok || final.origin !== new URL(url).origin || (url === DASHBOARD && !SESSION_SITES.snapp.pages.test(r.url)))
        throw parseError(B(`Springer Nature 返回了意外的页面（HTTP ${r.status}）`, `Springer Nature returned an unexpected page (HTTP ${r.status})`));
      return p;
    };
    return readSubmissions(ctx, open);
  },
};

// 串行读取，续登期间不发后台请求。两个列表共用账号，每轮最多开一次窗口。
async function readSubmissions(ctx, open) {
  let attempted = false;
  const listPage = (url = LIST) => open(url).catch((e) => (e.code === 'need-human' ? null : Promise.reject(e)));
  const signIn = async (url = LIST) => {
    if (attempted) return null;
    attempted = true;
    return ctx.signIn({
      ...(await loginPlan(ctx, 'snapp')),
      url,
      label: 'Springer Nature',
      ready: (_w, tab) => SESSION_SITES.snapp.pages.test(tab.url || ''),
      check: () => listPage(url),
    });
  };

  const warnings = [];
  let native, cards, failure;
  try {
    const list = (await listPage()) || (await signIn());
    if (!list) {
      if (!(await ctx.getCred('snapp'))) throw needCredential(B('请保存 Springer Nature 账号', 'Save your Springer Nature account'), accountHint);
      throw expired();
    }
    if (!list.list) throw parseError(B('Springer Nature 的稿件列表页没有认出来，可能改版了', 'The Springer Nature submissions page was not recognised; the site may have changed'));
    if (!list.details.length && !list.empty) throw parseError(B('Springer Nature 的稿件列表里没有找到稿件链接，可能改版了', 'No manuscript links on the Springer Nature submissions page; the site may have changed'));
    native = await snappDetails(ctx, list, open, warnings);
  } catch (e) {
    failure = e;
    warnings.push(B('未能读取 Snapp 投稿列表', 'Could not read Snapp submissions'));
  }
  if (ctx.alive()) {
    try {
      const page = (await listPage(DASHBOARD)) || (await signIn(DASHBOARD));
      if (!page) throw expired();
      cards = await dashboardItems(ctx, page, warnings);
    } catch (e) {
      if (!native) throw failure;
      failure = e;
      warnings.push(B('未能读取 Springer Nature 统一后台', 'Could not read the Springer Nature dashboard'));
    }
  }
  if (!ctx.alive()) return { items: [] };
  const rows = [...(native || []), ...(cards || [])];
  const pairs = snLinkPairs(rows);
  const items = rows.filter((it) => !pairs.has(it));
  // 列表空了、之前查到的稿件却还没结束：多半登录了另一个账号，不报成「0 篇」
  if (!items.length) {
    const gone = (await ctx.known()).filter((it) => !STAGES[stageOf(it.status)]?.final).length;
    if (gone) warnings.push(B(`有 ${gone} 篇进行中的稿件没找到，请用投稿账号重新登录 Springer Nature`, `${gone} in-progress manuscript${gone === 1 ? ' is' : 's are'} missing; sign in to Springer Nature with the account you submitted from`));
  }
  ctx.log(B(`${items.length} 篇`, `${items.length} manuscripts`));
  return { items, warnings, ...(failure?.windowId && { attention: failure }) };
}

async function snappDetails(ctx, list, open, warnings) {
  const items = [];
  let firstError = null;
  for (const d of list.details.slice(0, MAX_MANUSCRIPTS)) {
    if (!ctx.alive()) return [];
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
  return items;
}

// 同一稿件可能换状态、换日期或换入口参数。仅同一入口域名下出现同刊同题多篇时，用入口链接消歧。
async function dashboardItems(ctx, page, warnings) {
  const { cards, count, empty, failure } = page;
  // 整页都没认出来也要先记下证据。诊断写入失败不影响已读到的稿件。
  if (failure) {
    try {
      await ctx.setState({ dashboardFailure: { at: Date.now(), ...failure } });
    } catch {
      ctx.log(B('未能保存统一后台诊断', 'Could not save dashboard diagnostics'), 'warn');
    }
  }
  if (count != null && count !== cards.length) {
    const warning = B(`Springer Nature 统一后台列出 ${count} 篇，读到 ${cards.length} 篇`,
      `Springer Nature dashboard lists ${count} submissions, parsed ${cards.length}`);
    ctx.log(warning, 'warn');
    warnings.push(warning);
  }
  if (!cards.length && (!empty || count > 0))
    throw parseError(B('没有认出 Springer Nature 统一后台的稿件列表', 'The Springer Nature dashboard was not recognised'));
  // 新读到的卡片单独计数，避免把原来的 HTTPS 单篇变成多篇而换键。
  const identity = (card) => (card.validUrl ? '' : 'other:') + card.site + ':' + snLinkIdentity(card);
  const counts = new Map();
  for (const card of cards) counts.set(identity(card), (counts.get(identity(card)) || 0) + 1);
  const seen = new Map();
  return Promise.all(cards.map(async (card) => {
    const base = identity(card);
    const target = counts.get(base) > 1 ? base + ':' + card.target : base;
    // 连入口也一样时，只能按组内出现顺序编号。首张仍沿用原键。
    const index = seen.get(target) || 0;
    seen.set(target, index + 1);
    const key = index ? JSON.stringify([target, index]) : target;
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
    const id = Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('');
    return { platform: 'snapp', key: 'snapp:link:' + id, site: card.site, venue: card.venue, title: card.title,
      manuscriptId: '', status: card.status, updatedAt: parseDate(card.updated), url: DASHBOARD };
  }));
}

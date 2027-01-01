// IEEE Author Portal（ReX）。按作者分页读取 IEEE 稿件的粗粒度状态，并用来自动发现 ScholarOne 站点。
// 会话靠 Cookie（"记住我" 30 天）；失效时在后台标签页里走 ieee.org 统一登录（有 AWS WAF，只能用真实页面）。

import { loginOwner, rexOwner } from '../lib/accounts.js';
import { renewalCredential, confirmedLogin } from '../lib/rotation.js';
import { needCredential, parseError } from '../lib/errors.js';
import { B } from '../lib/i18n.js';
import { throwIfDown } from '../lib/http.js';
import { fetchViaTab } from '../lib/worker.js';
import { journalKey, parseDate, stageOf, STAGES } from '../lib/normalize.js';
import { mailKey } from '../lib/ieee-hints.js';
import { s1SiteKey, s1SiteMap } from '../lib/hosts.js';

const ORIGIN = 'https://ieee.submission.researchexchange.com';
const USER_URL = `${ORIGIN}/api/rex/v2/user`;
const SIZE = 100;
const searchUrl = (page) =>
  `${ORIGIN}/api/dashboard/2/submissions/_search?` +
  [
    'fields=journal.id',
    'fields=journal.name',
    'fields=journal.productCode',
    'fields=actualStage.data',
    'fields=actualStage.data.substate',
    'fields=archivalStages.data.id',
    'fields=archivalStages.data.editorialReferenceCode',
    'fields=archivalStages.data.dateSubmitted',
    'fields=archivalStages.data.decisionDate',
    'fields=code',
    'fields=id',
    `size=${SIZE}`,
    `page=${page}`,
    'role=all',
    'sort=actualStage.data.modified%2Cdesc',
  ].join('&');
const DRAFT = /draft|awaiting[ _-]*submission|not[ _-]*(yet[ _-]*)?submitted|incomplete|unsubmitted|preview/i;

async function readPage(fetcher, page) {
  const r = await fetcher(searchUrl(page), { headers: { Accept: 'application/json' } });
  if (r.status === 401 || r.status === 403) return null;
  // 服务器出错或维护时不是"没登录"，不要因此打开登录标签页
  throwIfDown(r, 'IEEE Author Portal');
  if (!/json/i.test(r.contentType || '')) return null; // 被重定向到登录页
  // 返回了 JSON 却不是稿件列表：接口变了，不是没登录（不要因此开登录标签页、记成未配置）
  let j = null;
  try {
    j = JSON.parse(r.text);
  } catch {}
  const hits = j?.hits?.hits ?? j?.hits;
  if (!Array.isArray(hits)) throw parseError(B('IEEE Author Portal 返回的稿件列表格式不对', 'Unexpected manuscript list from IEEE Author Portal'));
  const raw = j.total ?? j.hits.total;
  const total = Number(raw?.value ?? raw ?? NaN);
  return { hits: hits.map((h) => h?._source ?? h ?? {}), total: Number.isSafeInteger(total) && total >= 0 ? total : null };
}

// 看板的 getCurrentUser 用 userId 标识当前参与者。稿件上的 submittedBy 可能是另一位合著者。
export async function currentOwner(fetcher, login, identity) {
  try {
    const r = await fetcher(USER_URL, { headers: { Accept: 'application/json' }, redirect: 'manual' });
    if (r.status !== 200 || (r.url && r.url !== USER_URL) || !/json/i.test(r.contentType)) return null;
    const user = JSON.parse(r.text);
    const id = identifier(user?.userId);
    if (identity && id) Object.assign(identity, { ids: [id, identifier(user.id), identifier(user.externalUserId)].filter(Boolean), email: mailKey(user.email) });
    const name = identifier(user?.username) || identifier(user?.email);
    return rexOwner(id, login || await loginOwner('ieee', name));
  } catch {
    return null;
  }
}

// 在同一个会话里翻完页，前后核对账号，避免翻页时换了登录。经登录标签页代发时，返回后标签页就会关闭。
async function search(fetcher) {
  const identity = {};
  const owner = await currentOwner(fetcher, undefined, identity);
  const data = await searchPages(fetcher);
  if (data && owner) {
    const confirmed = {};
    const after = await currentOwner(fetcher, undefined, confirmed);
    if (after?.accountId === owner.accountId) {
      data.owner = owner;
      if (identity.email && identity.email === confirmed.email) data.identity = identity;
    } else data.changedUser = true;
  }
  return data;
}

async function searchPages(fetcher) {
  const first = await readPage(fetcher, 0);
  if (!first) return null;
  const { hits } = first;
  let { total } = first;
  let pageSize = hits.length;
  // 只排除前面页已返回的卡片，不能按稿号去重，否则同号记录可能被误吞。
  const seen = new Set();
  const identity = (h) => JSON.stringify(h.actualStage?.data?.id ? [h.journal?.id, h.actualStage.data.id] : h);
  for (let page = 1; total == null ? pageSize >= SIZE : hits.length < total; page++) {
    if (page === 1) for (const h of hits) seen.add(identity(h));
    const next = await readPage(fetcher, page).catch(() => null);
    if (!next) return { hits, total, partial: true };
    total ??= next.total;
    pageSize = next.hits.length;
    if (!pageSize) return { hits, total, partial: total != null && hits.length < total };
    const before = hits.length;
    for (const h of next.hits) {
      const id = identity(h);
      if (seen.has(id)) continue;
      seen.add(id);
      hits.push(h);
    }
    if (hits.length === before) return { hits, total, partial: true };
  }
  return { hits, total };
}

const identifier = (v) => typeof v === 'string' ? v.trim() : Number.isSafeInteger(v) ? String(v) : '';

function fallbackId(h, d) {
  const archive = Array.isArray(h.archivalStages) ? h.archivalStages : [];
  const old = archive.map((s) => identifier(s?.data?.editorialReferenceCode) || identifier(s?.data?.id)).find(Boolean);
  for (const [field, value] of [['code', h.code], ['id', h.id], ['stage', d.id], ['archive', old]]) {
    const id = identifier(value);
    if (id) return { id, key: `rex:${field}:${id}` };
  }
}

// 跳过的卡片没有进入本机记录，报告无法靠已知题目和作者二次脱敏。只记字段存在性和有限的状态、系统、期刊代码。
function diagnostic(h, d) {
  const code = (s) => !s ? '-' : typeof s === 'string' && /^[A-Z0-9_-]{1,24}$/.test(s) ? s : '+';
  const state = (s) => !s ? '-' : /^(under review|in review|submitted|rejected|accepted|withdrawn|under consideration|in progress|decision made)$/i.test(s) ? s : '+';
  return `actualStage=${!!h.actualStage} state=${state(d.workflowState || d.state)} substate=${state(d.substate)}` +
    ` eeoSystem=${code(d.eeoSystem)} productCode=${code(h.journal?.productCode)}` +
    ` code=${!!h.code} id=${!!(h.id || d.id)} archivalStages=${!!h.archivalStages?.length} dateSubmitted=${!!d.dateSubmitted} decisionDate=${!!d.decisionDate}`;
}

/** ReX 会话失效时，打开看板让 Keycloak 用浏览器的登录续登。有账号时仍可自动填表。 */
async function signIn(ctx, credential) {
  const data = await ctx.signIn({
    credId: 'ieee', credential,
    url: `${ORIGIN}/submission/dashboard`,
    label: 'IEEE Author Portal',
    // 登录完成后不一定回到看板：ReX 的 Keycloak 会跳回"最后一次未登录时请求的地址"，
    // 实测常常是我们探测会话用的 /api/...?_search（一页 JSON）。所以回到 ReX 域名下就检查会话
    ready: (_w, tab) => !!tab.url?.startsWith(`${ORIGIN}/`),
    check: async (w) => {
      const result = await search(ctx.request).catch(() => null) || await search((u, o) => fetchViaTab(w.tabId, u, o)).catch(() => null);
      if (result && w.attempts && !result.changedUser) {
        const login = await loginOwner('ieee', (credential || await ctx.getCred('ieee'))?.username);
        if (login) result.owner = result.owner ? { ...result.owner, loginId: login.accountId, shortName: login.shortName } : login;
      }
      return result;
    },
    timeoutMs: 150000,
  });
  if (!data) throw needCredential(B('请登录一次 IEEE', 'Sign in to IEEE once'));
  return data;
}

export default {
  id: 'rex',
  label: 'IEEE Author Portal',
  credIds: ['ieee'],
  openUrl: `${ORIGIN}/submission/dashboard`,

  borrowsSession: true,
  // 没填账号时，借用浏览器里现成的登录：要你打开过 Author Portal（或在 ieee.org 登录过）之后才去查（noSession 由 background.js 设）
  async enabled(ctx) {
    if (await ctx.getCred('ieee')) return true;
    return (await ctx.getState()).noSession === false;
  },

  async run(ctx) {
    let data = await search(ctx.request);
    if (!data) data = await signIn(ctx, await renewalCredential(ctx, 'ieee'));
    return readDashboard(ctx, data);
  },
};

async function readDashboard(ctx, data) {
  const items = [], warnings = [], skipped = [];
  if (data.partial) {
    const total = data.total ?? '?';
    const count = data.hits.length;
    warnings.push(B(`接口 total=${total}，取到 ${count} 条，部分稿件可能缺失`, `API total=${total}, fetched ${count}. Some manuscripts may be missing.`));
    await ctx.log(warnings.at(-1), 'warn');
  }
  const known = new Set((await ctx.known?.() || []).map((it) => it.key));
  let drafts = 0, fallback = 0;
  for (const h of data.hits) {
    const d = h.actualStage?.data || {};
    const status = d.workflowState || d.state;
    // ReX 管理员手册第 9–10 页：导入 ScholarOne 稿件尚待验证归属，验证后还要提交草稿。
    if (/^Import Unverified$/i.test(status) || [d.workflowState, d.state, d.substate].some((s) => DRAFT.test(s))) {
      drafts++;
      continue;
    }
    const ref = identifier(d.editorialReferenceCode);
    const alt = fallbackId(h, d);
    const submittedAt = parseDate(d.dateSubmitted);
    const decidedAt = parseDate(d.decisionDate);
    // 草稿也有 id。缺编辑部稿号时，还须有本轮的投稿、决定日期或明确的已投稿状态。
    const submitted = submittedAt || decidedAt || stageOf(status) !== 'unknown';
    if (!ref && (!alt || !submitted)) {
      skipped.push(diagnostic(h, d));
      continue;
    }
    if (!ref) fallback++;
    // 正式稿号后补时沿用已有记录，避免多出一篇和重复提醒。归档编号只作最后的兜底。
    const key = `rex:${ref}`;
    items.push({
      key: !ref || (alt && known.has(alt.key) && !known.has(key)) ? alt.key : key,
      platform: 'rex',
      ...(data.owner && { owner: data.owner }),
      venue: h.journal?.name,
      manuscriptId: ref || alt.id,
      title: d.name,
      status,
      submittedAt,
      decidedAt,
      updatedAt: parseDate(d.modified),
      extra: { productCode: h.journal?.productCode, eeoSystem: d.eeoSystem, journalId: h.journal?.id },
      url: `${ORIGIN}/submission/dashboard`,
    });
    // 看板包含合著和代投。只认前后确认的本人、本人提交、唯一投稿联系人以及正式稿号。
    const me = data.identity;
    const contact = Array.isArray(d.submissionContact) && d.submissionContact.length === 1 && d.submissionContact[0];
    if (ctx.contacts && ref && me && d.eeoSystem === 'S1M' && !data.partial && d.submittedBy?.proxy === false &&
        me.ids.includes(identifier(d.submittedBy.id)) && contact?.role === 'author' &&
        identifier(contact.id) === identifier(d.submittedBy.id) && mailKey(contact.email) === me.email) {
      ctx.contacts[items.at(-1).key] = { id: ref, email: me.email };
    }
  }

  if (skipped.length) {
    warnings.push(B(`${skipped.length} 条记录缺少编号或投稿信息，已跳过`, `Skipped ${skipped.length} records missing an identifier or submission details`));
    for (const fields of [...new Set(skipped)].slice(0, 5)) await ctx.log(`role=all skipped ${fields}`, 'warn');
  }

  // 在审数量覆盖整个作者看板，只有 S1M 稿件用于发现 ScholarOne 站点。
  const st = await ctx.getState();
  const siteOf = s1SiteMap(st.siteOf);
  const active = items.filter((it) => !STAGES[stageOf(it.status)].final && !/transfer|delete|archiv/i.test(it.status));
  const s1 = active.filter((it) => it.extra.eeoSystem === 'S1M');
  const names = s1.length ? (await ctx.getState('scholarone'))?.names : null;
  for (const it of s1) {
    const jid = it.extra.journalId;
    if (!jid) continue;
    // 门户返回的 siteName 可能只是缩写，产品代码和实际站点页眉须同时吻合才纠正缓存。
    const code = s1SiteKey(it.extra.productCode);
    const venue = journalKey(it.venue);
    if (code && venue && journalKey(names?.[code]) === venue && journalKey(names?.[siteOf[jid]?.site]) !== venue)
      siteOf[jid] = { site: code, name: it.venue };
    if (siteOf[jid]) continue;
    const r = await ctx.request(`${ORIGIN}/api/rex/v2/journals/tenant/2/journal/${jid}`, { headers: { Accept: 'application/json' } }).catch(() => null);
    try {
      const j = JSON.parse(r?.text || '');
      const site = s1SiteKey(j.siteName);
      if (site) siteOf[jid] = { site, name: it.venue };
    } catch {}
  }
  const sites = [...new Set(s1.map((it) => siteOf[it.extra.journalId]?.site).filter(Boolean))];
  const siteNames = Object.fromEntries(Object.values(siteOf).map((x) => [x.site, x.name]));
  // 空看板也能确认本人。
  const owner = data.owner;
  const patch = { siteOf, sites, siteNames };
  if (owner) {
    const { accountLinks } = await chrome.storage?.local?.get('accountLinks') || {};
    patch.rexAccount = accountLinks?.[owner.accountId]?.loginId || owner.loginId || owner.accountId;
    patch.confirmedLogins = confirmedLogin(st, patch.rexAccount).confirmedLogins;
  }
  await ctx.setState(patch);
  const stats = `role=all total=${data.total ?? '?'} hits=${data.hits.length} drafts=${drafts} fallback=${fallback} skipped=${skipped.length}`;
  await ctx.log(B(`${stats}，${items.length} 篇，在审 ${active.length} 篇，ScholarOne 站点：${sites.join('、') || '无'}`, `${stats}, ${items.length} manuscripts, ${active.length} active, ScholarOne sites: ${sites.join(', ') || 'none'}`));
  return { items, warnings };
}

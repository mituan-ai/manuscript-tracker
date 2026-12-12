// IEEE Author Portal（ReX）。一次返回全部 IEEE 稿件的粗粒度状态，并用来自动发现 ScholarOne 站点。
// 会话靠 Cookie（"记住我" 30 天）；失效时在最小化窗口里走 ieee.org 统一登录（有 AWS WAF，只能用真实页面）。

import { needCredential, parseError } from '../lib/errors.js';
import { B } from '../lib/i18n.js';
import { throwIfDown } from '../lib/http.js';
import { fetchViaTab } from '../lib/worker.js';
import { parseDate } from '../lib/normalize.js';

const ORIGIN = 'https://ieee.submission.researchexchange.com';
const SEARCH =
  `${ORIGIN}/api/dashboard/2/submissions/_search?` +
  [
    'fields=journal.id',
    'fields=journal.name',
    'fields=journal.productCode',
    'fields=actualStage.data',
    'fields=actualStage.data.substate',
    'fields=archivalStages.data.id',
    'fields=archivalStages.data.dateSubmitted',
    'fields=archivalStages.data.decisionDate',
    'fields=code',
    'size=100',
    'page=0',
    'role=author',
    'sort=actualStage.data.modified%2Cdesc',
  ].join('&');
const FINAL = /reject|accept|withdraw|transfer|delete|declin|archiv/i;

async function search(fetcher) {
  const r = await fetcher(SEARCH, { headers: { Accept: 'application/json' } });
  if (r.status === 401 || r.status === 403) return null;
  // 服务器出错或维护时不是"没登录"，不要因此打开登录窗口
  throwIfDown(r, 'IEEE Author Portal');
  if (!/json/i.test(r.contentType || '')) return null; // 被重定向到登录页
  // 返回了 JSON 却不是稿件列表：接口变了，不是没登录（不要因此开登录窗口、记成未配置）
  let j = null;
  try {
    j = JSON.parse(r.text);
  } catch {}
  if (!Array.isArray(j?.hits)) throw parseError(B('IEEE Author Portal 返回的稿件列表格式不对', 'Unexpected manuscript list from IEEE Author Portal'));
  return j;
}

/** 会话失效：没有账号时提示填写；有账号时在最小化窗口里走 ieee.org 统一登录（lib/worker.js 的 signInWindow）。 */
async function signIn(ctx) {
  if (!(await ctx.getCred('ieee')))
    throw needCredential(B('请登录一次 IEEE', 'Sign in to IEEE once'));
  return ctx.signIn({
    credId: 'ieee',
    url: `${ORIGIN}/submission/dashboard`,
    label: 'IEEE Author Portal',
    // 登录完成后不一定回到看板：ReX 的 Keycloak 会跳回"最后一次未登录时请求的地址"，
    // 实测常常是我们探测会话用的 /api/...?_search（一页 JSON）。所以回到 ReX 域名下就检查会话
    ready: (_w, tab) => !!tab.url?.startsWith(`${ORIGIN}/`),
    check: async (w) => (await search(ctx.request).catch(() => null)) || (await search((u, o) => fetchViaTab(w.tabId, u, o)).catch(() => null)),
    timeoutMs: 150000,
  });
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
    if (!data) data = await signIn(ctx);

    const items = [];
    for (const h of data.hits) {
      const d = h.actualStage?.data || {};
      if (!d.editorialReferenceCode) continue;
      items.push({
        key: `rex:${d.editorialReferenceCode}`,
        platform: 'rex',
        venue: h.journal?.name,
        manuscriptId: d.editorialReferenceCode,
        title: d.name,
        status: d.workflowState || d.state,
        submittedAt: parseDate(d.dateSubmitted),
        decidedAt: parseDate(d.decisionDate),
        updatedAt: parseDate(d.modified),
        extra: { productCode: h.journal?.productCode, eeoSystem: d.eeoSystem, journalId: h.journal?.id },
        url: `${ORIGIN}/submission/dashboard`,
      });
    }

    // 自动发现：在审稿件对应的 ScholarOne 站点
    const st = await ctx.getState();
    const siteOf = { ...(st.siteOf || {}) };
    const active = data.hits.filter((h) => h.actualStage?.data?.eeoSystem === 'S1M' && !FINAL.test(h.actualStage?.data?.workflowState || ''));
    for (const h of active) {
      const jid = h.journal?.id;
      if (!jid || siteOf[jid]) continue;
      const r = await ctx.request(`${ORIGIN}/api/rex/v2/journals/tenant/2/journal/${jid}`, { headers: { Accept: 'application/json' } }).catch(() => null);
      try {
        const j = JSON.parse(r?.text || '');
        if (j.siteName) siteOf[jid] = { site: j.siteName, name: h.journal.name };
      } catch {}
    }
    const sites = [...new Set(active.map((h) => siteOf[h.journal?.id]?.site).filter(Boolean))];
    const siteNames = Object.fromEntries(Object.values(siteOf).map((x) => [x.site, x.name]));
    await ctx.setState({ siteOf, sites, siteNames });
    ctx.log(B(`${items.length} 篇，在审 ${active.length} 篇，ScholarOne 站点：${sites.join('、') || '无'}`, `${items.length} manuscripts, ${active.length} active on ScholarOne: ${sites.join(', ') || 'none'}`));
    const more = data.hits.length >= 100 && data.total !== data.hits.length;
    return { items, warnings: more ? [B('仅查询了前 100 条，可能还有更多稿件', 'Only the first 100 entries were checked')] : [] };
  },
};

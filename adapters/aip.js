// AIP Publishing（Journal of Applied Physics、Applied Physics Letters 等）和 SIAM 期刊：都是 eJournalPress，每本期刊一个子域名
// （jap.peerx-press.org、simax.siam.org…），账号也按期刊分。SIAM 的页面结构和 AIP 一样（2026-12 用真实账号的草稿核实）。过期时用 signInWindow 自动登录。2026-12 用真实账号核实：
//   作者主页 /cgi-bin/main.plex?form_type=home（只靠 Cookie；没登录时同一网址返回登录页）列出稿件链接 form_type=view_ms&ms_id=…，
//   投出的稿件收在「Live Manuscripts」等文件夹里（APL 作者说明，未见实物）；稿件详情页有 Manuscript #、Current Stage、Submission Date。
//   草稿也在主页上，详情页多一个「Continue Partial Submission」，不追踪。
// 登录 Cookie（jap_ejp 等）是会话 Cookie，几个小时就失效：这时在最小化窗口里打开期刊主页，用保存的 AIP 账号填表
// （content/login.js）。各期刊账号分开：你登录时记在 aip:<网站>；账号页填的 aip 是通用账号，期刊没有自己的账号时用它。
// 某本期刊的密码被拒后记在 rejected[网站]（账号指纹），换了密码之前不再拿它去试，免得账号被锁；其他期刊照查（rejectsPerSite）。
// 要查的期刊记在状态 sites 里（background.js 的 addAipSite 加入）：okAt 是最近一次读成功的时间；expired 是登录过期的期刊；
// verify 是返回人机验证页的期刊（SIAM 用 Cloudflare）：要你打开一次网站过验证，之后你打开它时马上再查（background.js 的 aipWaiting）。
// 只读：只打开同一网站上的主页、稿件文件夹和稿件详情页（lib/extract.js 的 pxpPage 负责筛链接）。

import { sleep } from '../lib/http.js';
import { PERMISSION, pxpSite, pxpNeedsGrant, pxpPattern } from '../lib/hosts.js';
import { TrackerError, needCredential, needHuman, parseError } from '../lib/errors.js';
import { parseDate } from '../lib/normalize.js';
import { B, prefixB } from '../lib/i18n.js';

const MAX_FOLDERS = 6;
const MAX_MANUSCRIPTS = 60; // 每本期刊

const pxpHome = (site) => `https://${site}/cgi-bin/main.plex?form_type=home`;

/** 稿件详情页解析结果 → 稿件；草稿返回 null。 */
export function aipItem(d, site, journal) {
  if (d.draft) return null;
  if (!d.id) throw parseError(B('稿件详情页里没有稿件号，可能改版了', 'No manuscript number on the manuscript page; the site may have changed'));
  return {
    key: `aip:${d.id}`,
    platform: 'aip',
    venue: d.journal || journal || site,
    manuscriptId: d.id,
    title: d.title || '',
    status: d.status,
    submittedAt: parseDate(d.submitted),
    extra: { site, revision: d.revision },
    url: pxpHome(site), // 详情页链接带一次性的会话参数，打开主页最稳
  };
}

class Cancelled extends Error {}

/** 读一本期刊的全部稿件；没登录时返回 null。 */
async function readSite(ctx, site) {
  const open = async (url) => {
    if (!ctx.alive()) throw new Cancelled();
    const r = await ctx.request(url);
    if (new URL(r.url).origin !== `https://${site}`) throw new Error(B(`被转到了 ${new URL(r.url).origin}`, `redirected to ${new URL(r.url).origin}`));
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const p = await ctx.extract('pxpPage', r.text, r.url);
    if (!p.login && !p.signedIn) throw parseError(B('页面没有认出来，可能改版了', 'The page was not recognised; the site may have changed'));
    return p;
  };
  const home = await open(pxpHome(site));
  if (home.login) return null;
  const links = new Map(home.manuscripts.map((m) => [m.msId, m.url]));
  for (const f of home.folders.slice(0, MAX_FOLDERS)) {
    await sleep(400);
    const p = await open(f);
    if (p.login) return null;
    for (const m of p.manuscripts) if (!links.has(m.msId)) links.set(m.msId, m.url);
  }
  const items = [];
  for (const url of [...links.values()].slice(0, MAX_MANUSCRIPTS)) {
    await sleep(400);
    const p = await open(url);
    if (p.login) return null;
    if (!p.detail) throw parseError(B('稿件详情页里没有找到 Current Stage，可能改版了', 'No Current Stage on the manuscript page; the site may have changed'));
    const it = aipItem(p.detail, site, home.journal);
    if (it) items.push(it);
  }
  const capped = [
    home.folders.length > MAX_FOLDERS && B(`稿件文件夹太多，只查了前 ${MAX_FOLDERS} 个`, `too many manuscript folders; only the first ${MAX_FOLDERS} were checked`),
    links.size > MAX_MANUSCRIPTS && B(`稿件太多，只查了前 ${MAX_MANUSCRIPTS} 篇`, `too many manuscripts; only the first ${MAX_MANUSCRIPTS} were checked`),
  ].filter(Boolean);
  return { journal: home.journal, items, capped };
}

/**
 * 期刊返回登录页：用这本期刊的账号（aip:<网站>，没有时用默认的 aip）在最小化窗口里登录。
 * 登上了返回 true；没有账号或没登上时返回 false。
 */
async function signInSite(ctx, site, name) {
  const credId = `aip:${site}`;
  const cred = await ctx.getCred(credId);
  if (!cred) return false;
  const stamp = `${cred.id}@${cred.savedAt}`;
  if ((await ctx.getState()).rejected?.[site] === stamp) return false;
  const home = pxpHome(site);
  const ok = await ctx.signIn({
    credId,
    url: home,
    label: name,
    // 登录后的页面有退出链接（页面脚本报告不是登录页）；登录途中后台不去请求，免得换掉正在用的会话
    ready: (w, tab) => pxpSite(tab.url || '') === site && w.page?.kind === 'other',
    check: async () => (await ctx.extract('pxpPage', (await ctx.request(home)).text, home)).signedIn || null,
  }).catch(async (e) => {
    if (e.code === 'auth-rejected') await ctx.updateState((st) => ({ ...st, rejected: { ...st.rejected, [site]: stamp } }));
    throw e;
  });
  return !!ok;
}

export default {
  id: 'aip',
  label: 'AIP / SIAM',
  credIds: ['aip'],
  rejectsPerSite: true, // 被拒的密码按期刊记在 rejected 里，见 signInSite
  /** 「去登录」打开登录过期的那本期刊；没有过期的时打开第一本。 */
  openUrlFor: (st) => pxpHome(st.verify?.[0] || st.expired?.[0] || Object.keys(st.sites || {})[0] || 'jap.peerx-press.org'),

  // 连接了、并且至少打开过一本期刊才查询
  async enabled(ctx) {
    const st = await ctx.getState();
    return !!st.connected && Object.keys(st.sites || {}).length > 0;
  },

  async run(ctx) {
    const sites = [];
    const warnings = [];
    for (const [site, s] of Object.entries((await ctx.getState()).sites || {})) {
      if (await chrome.permissions.contains({ origins: [pxpNeedsGrant(site) ? pxpPattern(site) : PERMISSION.aip] })) sites.push([site, s]);
      else warnings.push(prefixB(s.journal || site, B(`请允许访问 ${site}：在期刊网站上点扩展图标`, `Allow access to ${site}: click the extension icon on the journal site`)));
    }
    if (!sites.length) throw needCredential(warnings.length > 1 ? B('请允许访问你的期刊网站', 'Allow access to your journal sites') : warnings[0]);

    const items = [];
    const ok = {}; // 读成功的期刊 → 期刊名
    const expired = []; // 登录成功过、这次是登录页
    const verify = []; // 返回了人机验证页
    let firstError = null;
    let attention = null; // 留给你验证的窗口
    for (const [site, s] of sites) {
      const name = s.journal || site;
      try {
        let r = await readSite(ctx, site);
        if (!r && (await signInSite(ctx, site, name))) r = await readSite(ctx, site);
        if (!ctx.alive()) return { items: [] }; // 最后一个请求途中作废：结果不会被采用
        if (r) {
          items.push(...r.items);
          ok[site] = r.journal || name;
          warnings.push(...r.capped.map((c) => prefixB(name, c)));
          ctx.log(B(`${name}：${r.items.length} 篇`, `${name}: ${r.items.length} manuscripts`));
        } else if (s.okAt) {
          // 登录过期不算故障：账号页和稿件页单独提示，打开一次那个网站就会恢复（同「其他网站」）
          expired.push(site);
          ctx.log(B(`${name}：登录已过期`, `${name}: sign-in expired`));
        } else ctx.log(B(`${name}：还没有登录过`, `${name}: not signed in yet`)); // 只打开过登录页：不提示，等你登录
      } catch (e) {
        if (e instanceof Cancelled) return { items: [] }; // 结果不会被采用
        if (e.code === 'blocked') verify.push(site);
        const msg = prefixB(name, e.code === 'blocked' ? B('需要人机验证，打开一次期刊网站即可', 'Needs a CAPTCHA check; open the journal site once') : e.message);
        const err = new TrackerError(e.code || 'error', msg, { windowId: e.windowId }); // 保留错误类型（被拦截、改版……）和留给你的窗口
        firstError ||= err;
        if (e.windowId) attention = err;
        warnings.push(msg);
        ctx.log(msg, 'error');
        // 留了窗口等你验证：不再去登录后面的期刊（免得开一串窗口）。密码被拒的只跳过这本（各期刊账号不同）
        if (e.windowId) break;
      }
    }
    // 读成功才清除过期标记（这次出错的期刊保留上次的标记）；只改还在的期刊
    await ctx.updateState((cur) => {
      const sitesNow = Object.fromEntries(Object.entries(cur.sites || {}).map(([k, v]) => [k, ok[k] ? { ...v, journal: ok[k], okAt: Date.now() } : v]));
      const stale = new Set([...(cur.expired || []).filter((k) => !ok[k]), ...expired]);
      return { ...cur, sites: sitesNow, expired: [...stale].filter((k) => sitesNow[k]), verify: verify.filter((k) => sitesNow[k]) };
    });

    // 一本都没读成功：不算查询成功（不消耗「首次查询不发通知」）
    if (!Object.keys(ok).length) {
      if (attention || firstError) throw attention || firstError;
      throw needHuman(
        expired.length
          ? B('请登录一次期刊网站', 'Sign in to your journal site once')
          : B('请登录一次你投稿的期刊网站', 'Sign in to the journal site you submitted to'),
      );
    }
    return { items, warnings, attention: attention || undefined };
  },
};

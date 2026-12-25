// eJournalPress（AIP、SIAM、AGU、GSA 等）：每本期刊一个子域名，账号也按期刊分。
// 2026-12 实测：作者主页 /cgi-bin/main.plex?form_type=home 只靠 Cookie，没登录时同一网址返回登录页；稿件在主页（view_ms 链接）
// 或「Live Manuscripts」等文件夹里（SIAM 只给 status_details 链接）；详情页有 Manuscript #、Current Stage、Submission Date。
// 草稿的详情页有「Continue Partial Submission」，不追踪。
// 登录 Cookie 几个小时就失效：用保存的账号在最小化窗口里登录（content/login.js 填表）。账号按期刊记在 aip:<网站>，
// 你在期刊网站登录时自动记下，也可以在账号页填；通用的 aip 账号只用于 AIP 期刊。密码被拒后记在 rejected[网站]，换密码之前不再试。
// SIAM 没有密码时用 ORCID 登录（lib/orcid.js）：登录页的「Log in through ORCID」在 ORCID 还登着、授权过 SIAM 时
// 几秒内直接跳回、已登录（2026-12 实测）；ORCID 也过期时用记下的 ORCID 账号在 orcid.org 填表。
// SIAM 的 Cloudflare 常拦后台请求、不拦网页：被拦时在最小化窗口里逐页打开期刊页面读稿件（页面里代发的请求也被拦，2026-12 实测）。
// 只读：只打开同一网站上的主页、稿件文件夹和稿件详情页（lib/extract.js 的 pxpPage 负责筛链接）。

import { ejpFamily, ejpHome, ejpJournal, ejpOff } from '../lib/ejp.js';
import { sleep } from '../lib/http.js';
import { openWorker, waitWorker, closeWorker, readViaTab, isWorkerTab, handedTab } from '../lib/worker.js';
import { SESSION_SITES, pxpSite, isSiam, isGems, isMsubmit, ejpConnectHost, pxpNeedsGrant, pxpPattern, PXP_SITE } from '../lib/hosts.js';
import { TrackerError, needCredential, needHuman, parseError } from '../lib/errors.js';
import { parseDate } from '../lib/normalize.js';
import { B, prefixB } from '../lib/i18n.js';
import { orcidPlan } from '../lib/orcid.js';

const MAX_FOLDERS = 6;
const MAX_MANUSCRIPTS = 60; // 每本期刊

export const pxpHome = ejpHome;
// SIAM 的 ORCID 和 ASM 的 CONNECT 登录入口（2026-12 实测，不带会话参数）
const ssoLogin = (site, provider) => `https://${site}/cgi-bin/main.plex?form_type=sso_site_redirect&site_nm=${provider}`;

// AIP 和 SIAM 沿用已发布版本的键。新增站点按期刊隔开，避免不同期刊的同号稿互相覆盖。
const itemKey = (site, id) => !pxpNeedsGrant(site) || isSiam(site) ? `aip:${id}` : `aip:${site}:${id}`;

// 老版通用识别保存的是页面地址（可能带会话参数）。升级、恢复旧备份共用，迁完即移除旧入口。
export function migrateEjp(items, web, aip) {
  let changed = false;
  for (const [oldSite, page] of Object.entries(web.pages || {})) {
    // 通用识别的站点键去掉了 www，按刊授权和登录则需要完整域名。
    const site = pxpSite(page.url) || (isGems(oldSite) && PXP_SITE.test(oldSite) ? oldSite : null);
    if (!site || (site !== oldSite && site !== 'www.' + oldSite)) continue;
    if (!ejpOff(aip).includes(ejpFamily(site))) {
      const sites = aip.sites ||= {};
      sites[site] ||= { journal: page.journal || site, addedAt: page.addedAt, okAt: page.lastOkAt || 1, count: page.count };
      aip.connected = true;
    }
    const prefix = `web:${oldSite}:`;
    for (const [oldKey, old] of Object.entries(items)) {
      if (old.platform !== 'web' || (old.site ? old.site !== oldSite : !oldKey.startsWith(prefix))) continue;
      const key = itemKey(site, old.manuscriptId || oldKey.slice(prefix.length));
      const current = items[key];
      const next = { ...old, ...current, key, platform: 'aip', site, url: pxpHome(site) };
      if (current) {
        if (old.unseen) next.unseen = true;
        next.unlinked = [...new Set([...(old.unlinked || []), ...(current.unlinked || [])])];
        const history = [...(old.history || []), ...(current.history || [])];
        next.history = [...new Map(history.map((h) => [JSON.stringify(h), h])).values()].sort((a, b) => a.at - b.at);
      }
      items[key] = next;
      delete items[oldKey];
    }
    delete web.pages[oldSite];
    changed = true;
  }
  for (const [site, s] of Object.entries(aip.sites || {})) {
    if (s.journal && !ejpJournal(s.journal)) {
      s.journal = site;
      changed = true;
    }
  }
  return changed;
}

/** 稿件详情页解析结果 → 稿件；草稿返回 null。 */
export function aipItem(d, site, journal) {
  if (d.draft) return null;
  if (!d.id) throw parseError(B('稿件详情页里没有稿件号，可能改版了', 'No manuscript number on the manuscript page; the site may have changed'));
  return {
    key: itemKey(site, d.id),
    site,
    platform: 'aip',
    venue: d.journal || journal || site,
    manuscriptId: d.id,
    // 所在页面没列出标题、日期时，刷新不抹掉旧记录里已有的值。
    ...(d.title && { title: d.title }),
    status: d.status,
    ...(d.submitted && { submittedAt: parseDate(d.submitted) }),
    extra: { site, revision: d.revision },
    url: pxpHome(site), // 详情页链接带一次性的会话参数，打开主页最稳
  };
}

class Cancelled extends Error {
  constructor() { super('Check cancelled'); }
}

/** 读一本期刊的全部稿件；没登录时返回 null。get 默认是后台请求，窗口里读时换成页面代发。 */
export async function readSite(ctx, site, get = ctx.request, login = {}) {
  const gems = isGems(site);
  const limit = gems ? 30 : MAX_MANUSCRIPTS;
  // 只在失败时用刚才的响应生成骨架，不重发请求，也不保存原文或会话参数。
  let current;
  const formName = (s) => /^[a-z][a-z_]{0,29}$/.test(s) ? s : 'other';
  const unknown = async (reason, message = B('没有认出作者稿件', 'Could not read author submissions'), page = current) => {
    const { form, actual, html } = page;
    const failure = { at: Date.now(), form: formName(form), actual: formName(actual), reason };
    const roles = page.roles?.length ? ` roles=${page.roles.join(',')}` : '';
    if (page.labels || reason === 'missing-detail-status') failure.labels = page.labels || [];
    const labels = failure.labels ? ` labels=${failure.labels.join('|')}` : '';
    ctx.log(`${site} form_type=${failure.form} actual=${failure.actual} reason=${reason}${roles}${labels}`, 'error');
    try {
      failure.outline = await ctx.extract('failureOutline', html);
      await ctx.updateState((st) => st.sites?.[site]
        ? { ...st, sites: { ...st.sites, [site]: { ...st.sites[site], failure } } } : st);
    } catch {
      ctx.log(B('未能保存稿件页面诊断', 'Could not save submission page diagnostics'), 'warn');
    }
    throw parseError(message);
  };
  const open = async (url) => {
    if (!ctx.alive()) throw new Cancelled();
    const r = await get(url);
    const final = new URL(r.url);
    if (final.origin !== `https://${site}` || r.status === 401) {
      // 只记本刊跳转的登录主机，不保存带会话参数的地址。
      login.host = ejpConnectHost(r.url) || login.host;
      return { login: true };
    }
    const requested = new URL(url).searchParams;
    const form = requested.get('form_type');
    const actual = final.searchParams.get('form_type') || form;
    current = { form, actual, html: r.text || '<html></html>' };
    const p = await ctx.extract('pxpPage', current.html, final.searchParams.has('form_type') ? r.url : url);
    current.roles = p.roles;
    current.labels = p.labels;
    if (p.login) {
      login.connect = p.connect;
      return p;
    }
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    if (final.pathname !== '/cgi-bin/main.plex') return unknown('unexpected-path');
    if (['view_ms', 'status_details'].includes(form)) {
      if (actual !== form) return unknown('detail-form-changed');
      if (final.searchParams.has('ms_id') && final.searchParams.get('ms_id') !== requested.get('ms_id')) return unknown('detail-id-changed');
    }
    if (form === 'home' && !p.author && (gems || !p.signedIn)) return unknown(gems ? 'missing-author-area' : 'no-author-or-sign-in');
    if (form !== 'home' && !gems && !p.signedIn && !p.author && !p.detail && !p.rows.length && !p.manuscripts.length) return unknown('no-submission-markers');
    return p;
  };
  const home = await open(pxpHome(site));
  if (home.login) return null;
  const links = new Map();
  const rows = new Map();
  const forms = [];
  let incomplete = false;
  const collect = (p) => {
    forms.push(p.forms);
    incomplete ||= p.truncated;
    for (const m of p.manuscripts) if (!links.has(m.msId)) links.set(m.msId, m.url);
    for (const row of p.rows) rows.set(row.id, { ...rows.get(row.id), ...Object.fromEntries(Object.entries(row).filter(([, v]) => v)) });
  };
  collect(home);
  let listed = 0;
  let missingFolder;
  for (const f of home.folders.slice(0, MAX_FOLDERS)) {
    await sleep(400);
    const p = await open(f);
    if (p.login) return null;
    listed += home.folderCount[f];
    if (!p.rows.length && !p.manuscripts.length) {
      incomplete = true;
      if (home.folderCount[f]) missingFolder = current;
    }
    collect(p);
  }
  let drafts = 0;
  for (const url of [...links.values()].slice(0, limit)) {
    await sleep(400);
    const p = await open(url);
    if (p.login) return null;
    const d = p.detail;
    if (p.draft) {
      if (d?.id) rows.delete(d.id);
      drafts++;
      continue;
    }
    if (!d?.status) return unknown('missing-detail-status');
    if (!d.id) return unknown('missing-detail-id');
    // 以详情为准，表格已有的标题和投稿日期不被空值抹掉。
    const row = rows.get(d.id);
    rows.set(d.id, { ...d, title: d.title || row?.title, submitted: d.submitted || row?.submitted, journal: d.journal || row?.journal });
  }
  const items = [...rows.values()].map((d) => aipItem(d, site, home.journal));
  if (gems && !items.length) return unknown('gems-no-items', undefined, missingFolder);
  // 文件夹写着有稿件却一篇也没认出来：报改版，不当成 0 篇；日志里记下链接种类（不含稿件号）
  if (listed && !items.length && !drafts) {
    ctx.log(`${site} ${JSON.stringify(forms)}`.slice(0, 1500), 'error');
    return unknown('listed-but-empty', B(`稿件文件夹里有 ${listed} 篇，但没认出来，可能改版了`, `The manuscript folder lists ${listed}, but none were recognised; the site may have changed`), missingFolder);
  }
  const capped = [
    home.folders.length > MAX_FOLDERS && B(`稿件文件夹太多，只查了前 ${MAX_FOLDERS} 个`, `too many manuscript folders; only the first ${MAX_FOLDERS} were checked`),
    links.size > limit && B(`稿件太多，只查了前 ${limit} 篇`, `too many manuscripts; only the first ${limit} were checked`),
    incomplete && B('部分稿件可能未查全', 'Some manuscripts may be missing'),
  ].filter(Boolean);
  return { journal: home.journal, items, drafts, capped };
}

/** 这本期刊能用来自动登录的账号；密码被拒过、还没换的不用。 */
async function siteCred(ctx, site) {
  const cred = await ctx.getCred(`aip:${site}`);
  if (!cred) return null;
  const stamp = `${cred.id}@${cred.savedAt}`;
  return (await ctx.getState()).rejected?.[site] === stamp ? null : { credId: `aip:${site}`, stamp };
}

/**
 * 后台请求被人机验证拦下时，在最小化窗口里打开期刊主页，过了验证后逐页打开读稿件（readViaTab）。
 * 停在登录页时返回 null（同登录过期，由 signInSite 登录）。要你点验证时，超时后窗口留给你（need-human）。
 */
async function readSiteInWindow(ctx, site, name) {
  ctx.log(B(`${name}：后台请求要人机验证，改用最小化窗口`, `${name}: CAPTCHA on background requests; using a minimized window`));
  const w = await openWorker({ platform: ctx.platform, credId: null, site, url: pxpHome(site), label: name });
  w.alive = ctx.alive;
  try {
    const out = await waitWorker(w, async (_w, tab) => {
      // 还在人机验证的中转页（between）：等它自己跳回来
      if (tab.status !== 'complete' || pxpSite(tab.url || '') !== site || !w.page || w.page.kind === 'between') return null;
      if (w.page.kind === 'login') return { r: null };
      return { r: await readSite(ctx, site, (url) => readViaTab(w, url)) };
    });
    return out.r;
  } finally {
    if (isWorkerTab(w.tabId)) await closeWorker(w);
  }
}

/** 读一本期刊：后台请求，被人机验证拦下时改由窗口里的页面代发。没登录时返回 null。 */
async function readAny(ctx, site, name, login) {
  try {
    return await readSite(ctx, site, ctx.request, login);
  } catch (e) {
    if (e.code !== 'blocked') throw e;
    return readSiteInWindow(ctx, site, name);
  }
}

/**
 * 期刊返回登录页：在最小化窗口里登录，和其他平台共用 signInWindow。有密码时页面脚本填表；
 * SIAM 没有密码（或密码被拒）时打开 ORCID 登录链接：ORCID 还登着就直接回来，否则用 ORCID 账号填表。登上了返回 true，否则 false。
 */
async function signInSite(ctx, site, name, login) {
  const cred = await siteCred(ctx, site);
  // ASM 等期刊的 CONNECT 会话可能仍然有效，即使没有保存账号也让浏览器走一次跳转。
  const connect = isMsubmit(site) || !!login.host;
  const plan = !connect && !cred && isSiam(site) ? await orcidPlan(ctx, `aip:${site}`, { always: true }) : null;
  if (!cred && !plan && !connect) return false;
  let hiddenSince;
  const ok = await ctx.signIn({
    ...(plan || { credId: cred?.credId || null }),
    site, connectHost: login.host,
    // 只重开 home 会停在本地密码框，无本刊账号时窗口随即关闭，走不到 CONNECT。
    url: plan ? ssoLogin(site, 'orcid') : login.connect ? ssoLogin(site, 'connect') : pxpHome(site),
    opening: login.connect ? B(`${name}：在最小化窗口里通过 CONNECT 续登`, `${name}: renewing sign-in via CONNECT in a minimized window`) : undefined,
    label: name,
    // 回到这本期刊、页面脚本报告不是登录页，就是登上了（SIAM 的后台请求常被拦，不再用后台请求确认）
    ready: (w, tab) => {
      if (connect) {
        // 未允许访问 CONNECT 时，浏览器隐藏中转页网址。给现有会话时间跳回，仍停在那里就交给本人。
        if (!tab.url) {
          hiddenSince ??= Date.now();
          if (Date.now() - hiddenSince > 12000) throw needHuman(B('请在登录窗口里完成登录', 'Finish signing in in the open window'), { keep: true });
          return false;
        }
        hiddenSince = null;
        if (ejpConnectHost(tab.url) && /^\/login\/join(?:\/|$)/.test(new URL(tab.url).pathname))
          throw needHuman(B('请在登录窗口里确认授权', 'Confirm access in the sign-in window'), { keep: true });
      }
      return pxpSite(tab.url || '') === site && w.page?.kind === 'other' && (!connect || pxpSite(w.page.url) === site);
    },
    check: () => true,
  }).catch(async (e) => {
    if (cred && e.code === 'auth-rejected') await ctx.updateState((st) => ({ ...st, rejected: { ...st.rejected, [site]: cred.stamp } }));
    throw e;
  });
  return !!ok;
}

export default {
  id: 'aip',
  label: SESSION_SITES.aip.name,
  credIds: ['aip'],
  rejectsPerSite: true, // 被拒的密码按期刊记在 rejected 里，见 signInSite
  /** 「去登录」先打开要验证的期刊，再是登录过期的，都没有时打开第一本。 */
  openUrlFor: (st) => pxpHome(st.verify?.[0] || st.expired?.[0] || Object.keys(st.sites || {})[0] || 'jap.peerx-press.org'),

  async enabled(ctx) {
    const st = await ctx.getState();
    return !!st.connected && Object.keys(st.sites || {}).length > 0;
  },

  async run(ctx) {
    const sites = [];
    const warnings = [];
    const checks = {};
    for (const [site, s] of Object.entries((await ctx.getState()).sites || {})) {
      if (ctx.ejpSites && !ctx.ejpSites.has(site)) continue;
      if (await chrome.permissions.contains({ origins: [pxpPattern(site)] })) sites.push([site, s]);
      else {
        const message = prefixB(ejpJournal(s.journal) || site, B(`请允许访问 ${site}：在期刊网站上点扩展图标`, `Allow access to ${site}: click the extension icon on the journal site`));
        checks[site] = { status: 'need-credential', message };
        warnings.push(message);
      }
    }

    const items = [];
    const ok = {}; // 读成功的期刊 → 期刊名
    const expired = []; // 登录成功过、这次是登录页
    const connectHosts = {};
    const verify = []; // 返回了人机验证页
    let firstError = null;
    let attention = null; // 留给你验证的窗口
    for (const [site, s] of sites) {
      let name = ejpJournal(s.journal) || site;
      const login = { host: s.connectHost };
      let renewing = false;
      const held = await handedTab(s.check?.windowId, 'aip', site);
      try {
        // 先尝试后台恢复。已有本人窗口时，即使返回登录页也不再开窗或填写账号。
        let r = attention || held ? await readSite(ctx, site, ctx.request, login) : await readAny(ctx, site, name, login);
        if (!r) {
          if (held) throw needHuman(s.check.message);
          if (login.host) connectHosts[site] = login.host;
          renewing = !!s.okAt && (isMsubmit(site) || !!login.host);
          if (!attention && await signInSite(ctx, site, name, login)) r = await readAny(ctx, site, name, login);
        }
        if (!ctx.alive()) return { items: [] }; // 最后一个请求途中作废：结果不会被采用
        if (r) {
          name = r.journal || name;
          for (const it of r.items) if (it.venue === site) it.venue = name;
          items.push(...r.items);
          ok[site] = { journal: name, count: r.items.length };
          checks[site] = r.capped.length ? { status: 'partial', message: r.capped[0] } : { status: 'ok' };
          warnings.push(...r.capped.map((c) => prefixB(name, c)));
          const n = r.items.length;
          ctx.log(B(`${name}：${n} 篇${r.drafts ? `（${r.drafts} 份草稿不计）` : ''}`, `${name}: ${n} manuscripts${r.drafts ? ` (${r.drafts} drafts not tracked)` : ''}`));
        } else if (s.okAt) {
          // CONNECT 登录过期：其他期刊成功时也要让平台显示部分没查到。
          expired.push(site);
          const message = B(`${name}：登录已过期`, `${name}: sign-in expired`);
          checks[site] = { status: 'need-human', message };
          if (renewing) warnings.push(message);
          ctx.log(message);
        } else {
          checks[site] = { status: 'need-human', message: B(`${name}：还没有登录过`, `${name}: not signed in yet`) };
          ctx.log(checks[site].message);
        }
      } catch (e) {
        if (e instanceof Cancelled) return { items: [] }; // 结果不会被采用
        if (held) {
          e.windowId = s.check.windowId;
          if (e.code === 'blocked') e = needHuman(s.check.message, { windowId: e.windowId });
        }
        if (renewing && ['need-human', 'auth-rejected'].includes(e.code)) expired.push(site);
        else if (e.code === 'blocked' || e.code === 'need-human') verify.push(site);
        const text = e.code === 'blocked' ? B('需要人机验证，打开一次期刊网站即可', 'Needs a CAPTCHA check; open the journal site once') : e.message;
        const msg = text.startsWith(name) ? text : prefixB(name, text); // 窗口的提示已经带着期刊名
        const err = new TrackerError(e.code || 'error', msg, { windowId: e.windowId }); // 保留错误类型（被拦截、改版……）和留给你的窗口
        checks[site] = { status: err.code, message: msg, windowId: e.windowId };
        firstError ||= err;
        if (e.windowId) attention = err;
        warnings.push(msg);
        ctx.log(msg, 'error');
      }
    }
    // 过期、验证标记只在读成功时清除（这次出错或没查到的期刊保留上次的）；只改还在的期刊
    await ctx.updateState((cur) => {
      const sitesNow = Object.fromEntries(Object.entries(cur.sites || {}).map(([k, v]) => [k, {
        ...v, ...(checks[k] && { check: { ...checks[k], lastRunAt: Date.now() } }),
        ...(connectHosts[k] && { connectHost: connectHosts[k] }), ...(ok[k] && { ...ok[k], okAt: Date.now() }),
      }]));
      const keep = (old, now) => [...new Set([...(old || []).filter((k) => !ok[k]), ...now])].filter((k) => sitesNow[k]);
      return { ...cur, sites: sitesNow, expired: keep(cur.expired, expired), verify: keep(cur.verify, verify) };
    });

    if (!sites.length) throw needCredential(warnings.length > 1 ? B('请允许访问你的期刊网站', 'Allow access to your journal sites') : warnings[0]);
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

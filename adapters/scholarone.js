// ScholarOne Manuscripts（mc.manuscriptcentral.com/<站点>；IEEE/CAA JAS 等少数期刊在 mc03、mc04 等其他服务器上）。
//
// 查询：用保存的表单令牌 POST NEXT_PAGE=AUTHOR_VIEW_MANUSCRIPTS，拿到作者看板。
//       令牌来自上一轮登录，或你自己打开的 ScholarOne 页面。
// 自动登录（实测）：所有站点共用一个 SESSION Cookie，打开任何一个登录页都会让全部站点掉线；
//       但先把要登录的站点的登录页都打开、再逐个提交账号，各站点可以同时保持登录。所以每轮：
//   1. 先用令牌查所有站点；
//   2. 有站点需要登录、且有能用的账号时，批量登录（已查完的站点也顺带登录，下一轮就都能用令牌）；
//      没有能用的账号时什么都不做，免得把你已登录的站点登出；
//   3. 后台请求被 Cloudflare 拦下时，在后台标签页由页面脚本填表登录，之后的请求也交给标签页代发。
// 安全：只允许两种登录页、首页、作者看板和审稿列表。
// 各站点的账号相互独立：某个站点拒绝了密码，只停这个站点，直到你更新它的密码。

import { loginOwner, mergeOwners, ownersOf } from '../lib/accounts.js';
import { rotate, ROTATION, renewalCredential, confirmedLogin } from '../lib/rotation.js';
import { needCredential, authRejected, needHuman, parseError } from '../lib/errors.js';
import { B, prefixB } from '../lib/i18n.js';
import { formWith, assertCredentialOrigin, sleep, throwIfDown } from '../lib/http.js';
import { openWorker, navigateWorker, waitWorker, closeWorker, fetchViaTab, isWorkerTab } from '../lib/worker.js';
import { parseDate, fillDuplicateFields, manualEndOf } from '../lib/normalize.js';
import { serial } from '../lib/store.js';
import { s1ItemKey, s1SiteKey, s1Sites, s1Url, s1Ungranted } from '../lib/hosts.js';

const ORIGIN = 'https://mc.manuscriptcentral.com';
const LOGIN_PAGES = new Set(['LOGIN', 'SAGE_LOGIN']);
const REVIEWER = 'REVIEWER_VIEW_MANUSCRIPTS';
const ALLOWED_NEXT = new Set([...LOGIN_PAGES, 'HOME', 'AUTHOR_VIEW_MANUSCRIPTS', REVIEWER]);
const DASH = { XIK_TAGACT: '', NEXT_PAGE: 'AUTHOR_VIEW_MANUSCRIPTS', DATATABLE_CURRENT_PAGE_AUTHOR_CENTER: 0, DATATABLE_PAGE_LENGTH_AUTHOR_CENTER: 100 };

/** 要查询的站点：设置里手动填的 + IEEE Author Portal 自动发现的 + 你自己打开过作者中心的（记下了令牌）+ 单独记了账号的（从备份恢复后也能查）。 */
export async function scholaroneSites(ctx) {
  const rex = await ctx.getState('rex');
  const own = await ctx.getState('scholarone');
  const creds = await ctx.credIds?.();
  const credSites = (creds || []).filter((k) => k.startsWith('scholarone:')).map((k) => k.slice(11));
  const manual = ctx.settings.scholaroneSites || [];
  const configured = new Set(s1Sites([...manual, ...Object.keys(own.tokens || {}), ...credSites]));
  // 只在 Author Portal 见过的期刊没有可用登录方式时，无需重复提示。诊断里的发现列表仍保留。
  const sites = [];
  for (const site of s1Sites([...manual, ...(rex.sites || []), ...configured])) {
    if (configured.has(site) || ((!creds || creds.includes('scholarone')) && await ctx.getCred(`scholarone:${site}`))) sites.push(site);
  }
  return sites;
}

// 仅升级时调用。旧门户保留站点原大小写，同一刊可能有两份会话和两条稿件记录。
export function migrateS1(items, removedItems, removedAccounts, s1, rex) {
  if (rex.sites) rex.sites = s1Sites(rex.sites);
  for (const entry of Object.values(rex.siteOf || {})) if (entry?.site) entry.site = s1SiteKey(entry.site);
  for (const map of [rex.siteNames, s1.names, s1.families, s1.tokens, s1.rejected, s1.rotationRead, s1.rotationRejected]) {
    for (const [key, value] of Object.entries(map || {})) {
      const id = key.toLowerCase();
      if (id === key) continue;
      if (s1SiteKey(id.split(':')[0]) && (!Object.hasOwn(map, id) || (map === s1.tokens && value?.at > (map[id]?.at || 0)))) map[id] = value;
      delete map[key];
    }
  }
  for (const rows of [items, removedItems]) for (const key of Object.keys(rows)) {
    const it = rows[key], id = s1ItemKey(key);
    if (it.removedWith) it.removedWith = s1ItemKey(it.removedWith);
    if (key === id) continue;
    const row = { ...it, key: id, site: id.split(':')[1] };
    delete rows[key];
    if (!rows[id]) { rows[id] = row; continue; }
    const [latest, other] = (row.lastSeenAt || 0) > (rows[id].lastSeenAt || 0) ? [row, rows[id]] : [rows[id], row];
    const merged = fillDuplicateFields({ ...latest, site: row.site, key: id }, [other]);
    mergeOwners(merged, ownersOf(other));
    if (other.firstSeenAt < (merged.firstSeenAt ?? Infinity)) merged.firstSeenAt = other.firstSeenAt;
    if (latest.status === other.status) {
      if (!other.unseen) delete merged.unseen;
      if (manualEndOf(other) && (!manualEndOf(latest) || other.manualEnd.at > latest.manualEnd.at)) merged.manualEnd = other.manualEnd;
    }
    const history = [...(latest.history || []), ...(other.history || [])].sort((a, b) => a.at - b.at);
    merged.history = history.filter((h, i) => !i || h.status !== history[i - 1].status).slice(-60);
    rows[id] = merged;
  }
  for (const [key, it] of Object.entries(removedItems)) {
    if (it.removedWith === key) delete it.removedWith;
    if (it.platform === 'scholarone' && items[key]) {
      mergeOwners(it, ownersOf(items[key]));
      delete items[key];
    }
  }
  for (const entry of Object.values(removedAccounts)) if (entry.keys) entry.keys = entry.keys.map(s1ItemKey);
}

class Session {
  constructor(ctx) {
    this.ctx = ctx;
    this.worker = null; // 第 2 层的后台标签页
    this.tabMode = false;
  }

  async page(url, form) {
    if (!this.ctx.alive()) throw new Error('Cancelled');
    if (form) {
      const next = new URLSearchParams(form).get('NEXT_PAGE');
      if (next && !ALLOWED_NEXT.has(next)) throw new Error(`拒绝访问非查看类页面 ${next}`);
    }
    // 标签页里代发的请求不经过 request()：服务器出错要自己判断
    const r = this.tabMode ? throwIfDown(await fetchViaTab(this.worker.tabId, url, { form })) : await this.ctx.request(url, { form });
    return this.ctx.extract('s1Page', r.text, r.url);
  }

  async close() {
    await closeWorker(this.worker);
    this.worker = null;
  }
}

const credStamp = (cred) => `${cred.id}@${cred.savedAt}`;
const rejectedAt = (st, site) => (cred, accountId) =>
  st.rejected?.[site] === credStamp(cred) || st.rotationRejected?.[site + ':' + accountId] === cred.savedAt;

// 只看该账号实际可用的站点，未试过的站点不算拒绝。轮换成功不参与原会话续登选择。
export function scholaroneReadStatus(st, sites, cred) {
  const available = sites.filter((site) => !rejectedAt(st, site)(cred, cred.accountId));
  if (sites.length && !available.length) return 'rejected';
  if (available.some((site) => st.rotationRead?.[site + ':' + cred.accountId] === cred.savedAt)) return 'ok';
}

async function credFor(ctx, site) {
  const st = await ctx.getState();
  const cred = await renewalCredential(ctx, 'scholarone:' + site, st.tokens?.[site]?.login, rejectedAt(st, site));
  if (!cred) throw needCredential(B('请打开一次该期刊的作者中心', "Open the journal's Author Center once"));
  return cred;
}

/** 打开登录页。注意：这一步会让同一浏览器里所有 ScholarOne 站点的会话失效。 */
async function openLoginPage(s, site) {
  const url = s1Url(site);
  let p = await s.page(url);
  const next = LOGIN_PAGES.has(p.pageName) ? p.pageName : 'LOGIN';
  if (p.kind !== 'login') p = await s.page(p.action || url, formWith(p.pairs, { JAVASCRIPT_ENABLED: 'Y', NEXT_PAGE: next }));
  if (p.kind !== 'login') throw parseError(B(`没有打开登录页（${p.kind}：${p.title}）`, `The sign-in page did not open (${p.kind}: ${p.title})`));
  if (!p.loginAction) throw parseError(B('登录页缺少 loginAction', 'The sign-in page has no loginAction'));
  assertCredentialOrigin(`scholarone:${site}`, p.action);
  return p;
}

async function submitLogin(s, site, p, cred) {
  const r = await s.page(
    p.action,
    formWith(p.pairs, {
      USERID: cred.username,
      PASSWORD: cred.password,
      XIK_TAGACT: p.loginAction,
      NEXT_PAGE: p.homePage || 'HOME',
      USER_S1M_LOGIN: 'Y',
      IS_ORCID_TOKEN_IN_SESSION: 'Y',
    }),
  );
  if (r.kind === 'login') throw authRejected(r.loginError || B('ScholarOne 拒绝了账号或密码', 'ScholarOne rejected the account or password'));
  if (!r.roleId && r.kind !== 'dashboard') throw needHuman(B(`登录后要你处理一下：请打开 ${s1Url(site)}`, `Something needs your attention after sign-in: open ${s1Url(site)}`));
  r.login = await loginOwner(cred.id, cred.username);
  return r;
}

async function loginTab(ctx, s, site, cred, temporary = false) {
  const url = s1Url(site);
  if (!ctx.alive()) throw new Error('Cancelled');
  const label = `ScholarOne ${site}`;
  if (s.worker && isWorkerTab(s.worker.tabId)) await navigateWorker(s.worker, url, { site, credId: cred.id, credential: cred, label });
  else {
    s.worker = await openWorker({ platform: 'scholarone', credId: cred.id, site, url, label });
    s.worker.credential = cred;
    s.worker.alive = ctx.alive; // 断开平台、删除账号、全部清除后不再等
  }
  s.tabMode = true;
  const page = await waitWorker(s.worker, async (w) => (w.page && /^(menu|dashboard)$/.test(w.page.kind) ? w.page : null),
    120000, temporary ? () => needHuman(label) : undefined);
  const home = await ctx.extract('s1Page', page.html, page.url);
  if (s.worker.attempts) home.login = await loginOwner(cred.id, cred.username);
  return home;
}

async function saveTokens(ctx, site, page) {
  if (!page?.pairs?.length || !page.roleId) return;
  await ctx.updateState((st) => ({ ...confirmedLogin(st, page.login?.accountId),
    tokens: { ...st.tokens, [site]: { pairs: page.pairs, roleId: page.roleId, login: page.login, at: Date.now() } } }));
}

/** 用保存的令牌打开作者看板；会话已失效时返回 null。 */
async function tryTokens(ctx, s, site) {
  const tok = (await ctx.getState()).tokens?.[site];
  if (!tok?.pairs || !tok.roleId) return null;
  const dash = await s.page(s1Url(site), formWith(tok.pairs, { ...DASH, XIK_CUR_ROLE_ID: tok.roleId }));
  if (dash.kind !== 'dashboard') return null;
  dash.login = sameSessionLogin(tok, dash);
  return dash;
}

// 同一账号重新登录后 XIK_CUR_USER_ID 也会变，只用来核对本刊的两页是否属于同一会话。
const sessionOf = (page) => page.pairs?.find(([name]) => name === 'XIK_CUR_USER_ID')?.[1]?.trim();

export function sameSessionLogin(previous, page) {
  const session = sessionOf(page);
  return session && previous?.login && sessionOf(previous) === session ? previous.login : undefined;
}

// 用本站原会话读两个列表。只提交导航和会话字段，不回传页面上的文档、邀请响应或操作字段。
async function readReviews(s, site, journal, page, role, owner) {
  const { ctx } = s, url = s1Url(site), session = sessionOf(page);
  const warn = (reason) => ctx.log(prefixB(site, reason), 'warn');
  if (!role || role === page.roleId) return warn(B('没有审稿人入口', 'Reviewer link not found'));
  const enabled = async () => {
    const { settings, removedAccounts } = await chrome.storage.local.get(['settings', 'removedAccounts']);
    return ctx.alive() && settings?.reviews === true && !removedAccounts?.[owner?.accountId] &&
      (!ctx.settings.scholaroneSites.includes(site) || settings.scholaroneSites.includes(site));
  };
  const tasks = [];
  let skipped = false;
  try {
    for (const queue of ['0', '2']) {
      await sleep(600);
      if (!await enabled()) return;
      const tokens = page.pairs.filter(([k]) => ['PAGE_TOKEN', 'XIK_CUR_USER_ID', 'XIK_CNFID', 'CURRENT_PAGE', 'PAGE_LOADED_FLAG', 'NATURAL_TIMEOUT'].includes(k));
      page = await s.page(url, formWith(tokens, {
        XIK_TAGACT: '', NEXT_PAGE: REVIEWER, XIK_CUR_ROLE_ID: role, MS_LIST_TO_DISPLAY_FOR_REVIEWER: queue,
        DATATABLE_CURRENT_PAGE_REVIEWER_CENTER: 0, DATATABLE_PAGE_LENGTH_REVIEWER_CENTER: 100,
      }));
      if (page.review?.queue !== queue || (session && sessionOf(page) !== session) ||
          !page.pairs.some(([k, v]) => k === 'XIK_CUR_ROLE_ID' && v === role))
        return warn(B('未能确认审稿队列', 'Reviewer queue not recognized'));
      skipped ||= page.review.skipped;
      tasks.push(...page.review.tasks.map((task) => ({ ...task, journal, url })));
    }
    await serial(async () => {
      if (!await enabled()) return;
      const { reviews = {} } = await chrome.storage.local.get('reviews');
      await chrome.storage.local.set({ reviews: { ...reviews, [site]: { at: Date.now(), tasks } } });
    });
    if (skipped) await warn(B('部分审稿任务无法识别', 'Some review tasks could not be read'));
  } catch {
    await warn(B('审稿任务读取失败', 'Could not read review tasks'));
  }
}

/** 从作者看板（或登录后的首页）出发，读完所有队列：有决定的、修改中的、合著的……跳过草稿和邮件。 */
async function collect(ctx, s, site, venue, start, warnings, temporary = false) {
  const url = s1Url(site);
  let dash = start;
  if (dash.kind !== 'dashboard') dash = await s.page(start.action || url, formWith(start.pairs, { ...DASH, XIK_CUR_ROLE_ID: start.roleId }));
  if (dash.kind !== 'dashboard') throw parseError(B(`没有打开作者看板（${dash.kind}：${dash.title}）`, `The author dashboard did not open (${dash.kind}: ${dash.title})`));
  // 期刊名：优先用 IEEE Author Portal 给的，没有时用页面顶部的
  if (venue === site) venue = dash.journal || start.journal || site;
  // 页面顶部的期刊名记下来：这本期刊没有稿件时，账号页也能据此判断它归哪家出版社
  const name = dash.journal || start.journal;
  if (name) await ctx.updateState((st) => (st.names?.[site] === name ? st : { ...st, names: { ...st.names, [site]: name } }));
  const initial = sessionOf(start);
  const session = sessionOf(dash) || initial;
  const owner = initial && initial !== session ? undefined : start.login;
  if (temporary && !owner) throw new Error('Unconfirmed sign-in');
  const rows = dash.rows.map((r) => ({ ...r, queue: null }));
  let last = dash;
  for (const q of dash.queues.filter((x) => !x.skip)) {
    await sleep(600);
    const p = await s.page(last.action || url, formWith(last.pairs, { ...DASH, MS_LIST_TO_DISPLAY: q.value }));
    if (p.kind !== 'dashboard' || (session && sessionOf(p) && sessionOf(p) !== session)) {
      warnings.push(prefixB(site, B('部分队列未能读取', 'Some queues could not be read')));
      ctx.log(B(`${site}：队列「${q.name}」没有打开（${p.kind}）`, `${site}: could not open ${q.name} (${p.kind})`), 'error');
      continue;
    }
    rows.push(...p.rows.map((r) => ({ ...r, queue: q.name })));
    last = p;
  }
  if (!temporary) {
    await saveTokens(ctx, site, { pairs: last.pairs, roleId: last.roleId || dash.roleId, login: owner });
    if (ctx.settings.reviews) await readReviews(s, site, venue, last, last.reviewerRoleId || dash.reviewerRoleId || start.reviewerRoleId, owner);
  }

  const seen = new Set();
  return rows
    .filter((r) => !seen.has(r.id) && seen.add(r.id))
    .map((r) => ({
      key: `scholarone:${site}:${r.id}`,
      platform: 'scholarone',
      ...(owner && { owner }),
      site,
      venue,
      manuscriptId: r.id,
      title: r.title,
      status: r.status,
      people: r.people,
      submittedAt: parseDate(r.submitted),
      decidedAt: parseDate(r.decisioned),
      extra: { queue: r.queue, action: r.action },
      url,
    }));
}

// 轮换使用独立标签页和表单，不能让临时令牌覆盖用户的作者中心令牌。
async function rotateSite(ctx, site, venue, warnings) {
  const state = await ctx.getState();
  const token = state.tokens?.[site];
  const session = token && sessionOf(token);
  if (!session) return [];
  const groups = await rotate(ctx, {
    hosts: [new URL(s1Url(site)).hostname], site, id: 'scholarone:' + site,
    owner: token.login, rejected: rejectedAt(state, site), warnings,
    read: async (cred, login) => {
      const s = new Session(ctx);
      const key = site + ':' + login.accountId;
      try {
        let page;
        try {
          page = await submitLogin(s, site, await openLoginPage(s, site), cred);
        } catch (e) {
          if (e.code !== 'blocked') throw e;
          page = await loginTab(ctx, s, site, cred, true);
        }
        const rows = await collect(ctx, s, site, venue, page, warnings, true);
        // 空看板也能确认这份凭据在本刊可用。只记凭据版本，不覆盖原登录的令牌或成功时间。
        await ctx.updateState((st) => st.rotationRead?.[key] === cred.savedAt ? st :
          { ...st, rotationRead: { ...st.rotationRead, [key]: cred.savedAt } });
        return rows;
      } catch (e) {
        if (e.code === 'auth-rejected')
          await ctx.updateState((st) => ({ ...st, rotationRejected: { ...st.rotationRejected, [key]: cred.savedAt } }));
        throw e;
      } finally {
        await s.close();
      }
    },
    verify: async () => {
      const dash = await tryTokens(ctx, new Session(ctx), site);
      if (!dash || sessionOf(dash) !== session) return false;
      await saveTokens(ctx, site, dash);
      return true;
    },
  });
  return groups.flat();
}

const DEFERRED = B('需要重新登录，等你用完 ScholarOne 后再查', 'Needs sign-in; will retry after you finish using ScholarOne');

/** 你最近用过 ScholarOne 标签页：这时不打开登录页，免得把你登出（例如正在提交修改稿）；用令牌查询不受影响。 */
async function userActive(ctx) {
  const mins = ctx.settings.pauseWhenActiveMinutes;
  if (!mins) return false;
  const tabs = (await chrome.tabs.query({ url: 'https://*.manuscriptcentral.com/*' })).filter((t) => !isWorkerTab(t.id));
  if (!tabs.length) return false;
  if (tabs.some((t) => t.lastAccessed && Date.now() - t.lastAccessed < mins * 60000)) return true;
  // 一直停在同一个标签页上时 lastAccessed 不会更新：你正在看的那个也算
  const win = await chrome.windows.getLastFocused().catch(() => null);
  return !!win?.focused && tabs.some((t) => t.active && t.windowId === win.id);
}

export default {
  id: 'scholarone',
  label: 'ScholarOne',
  credIds: ['scholarone'],
  rejectsPerSite: true, // 被拒的密码按期刊记在 rejected 里，见 credFor
  openUrl: ORIGIN,

  async enabled(ctx) {
    return (await scholaroneSites(ctx)).length > 0;
  },

  async run(ctx) {
    const all = await scholaroneSites(ctx);
    const denied = new Set(await s1Ungranted(all));
    const sites = [];
    const warnings = [];
    for (const site of all) {
      if (!denied.has(site)) sites.push(site);
      else {
        const host = new URL(s1Url(site)).host;
        warnings.push(prefixB(site, B(`请允许访问 ${host}：在账号页的期刊站点旁点「允许」`, `Allow access to ${host}: click Allow next to the site on the Accounts tab`)));
      }
    }
    if (!sites.length && warnings.length) return { items: [], warnings, checked: false };
    if (!sites.length) return { items: [], note: B('还没有要查的期刊：打开一次期刊的作者中心即可', 'No journals yet: open a journal\'s Author Center once') };
    const names = (await ctx.getState('rex')).siteNames || {};
    const venue = (site) => names[site] || site;
    const s = new Session(ctx);
    const items = [];
    const done = new Set();
    let firstError = null;
    let attention = null; // 留给你处理的标签页
    let retryLater = false;
    const fail = (site, e) => {
      ctx.log(prefixB(site, e.message), 'error');
      warnings.push(prefixB(site, e.message));
      firstError ||= e;
    };
    const record = async (site, page) => {
      const rows = await collect(ctx, s, site, venue(site), page, warnings);
      items.push(...rows);
      done.add(site);
      ctx.log(B(`${site}：${rows.length} 篇`, `${site}: ${rows.length} manuscripts`));
    };
    const markRejected = async (site, cred) => {
      const owner = await loginOwner(cred.id, cred.username);
      await ctx.updateState((st) => ({ ...st, rejected: { ...st.rejected, [site]: credStamp(cred) },
        ...(owner && { rotationRejected: { ...st.rotationRejected, [site + ':' + owner.accountId]: cred.savedAt } }) }));
    };

    try {
      // 1. 先用令牌。打开任何一个登录页都会让所有站点掉线，所以令牌必须在登录之前用掉
      const needLogin = [];
      for (const site of sites) {
        if (!ctx.alive()) return { items: [] };
        try {
          const dash = await tryTokens(ctx, s, site);
          if (dash) await record(site, dash);
          else needLogin.push(site);
        } catch (e) {
          if (e.code === 'blocked') needLogin.push(site);
          else fail(site, e);
        }
      }

      // 2. 需要登录的站点里，有能用的账号的。你正在用 ScholarOne 时先不登录（登录会把你登出），稍后再查
      retryLater = needLogin.length > 0 && (await userActive(ctx));
      if (retryLater) for (const site of needLogin) warnings.push(prefixB(site, DEFERRED));
      const batch = [];
      for (const site of retryLater ? [] : needLogin) {
        try {
          batch.push({ site, cred: await credFor(ctx, site) });
        } catch (e) {
          fail(site, e);
        }
      }
      if (batch.length) {
        // 打开任何登录页，同一台服务器上已经查完的站点也会被登出（会话 Cookie 按服务器分，mc 和 mc03 互不影响）：
        // 有账号的话一起重新登录，下一轮就都能直接用令牌。实测先把所有登录页都打开、再逐个提交账号，多个站点可以同时保持登录。
        ctx.log(B(`会话已失效，自动登录：${batch.map((b) => b.site).join('、')}`, `Signing in again: ${batch.map((b) => b.site).join(', ')}`));
        const serverOf = (site) => (site.includes('/') ? site.split('/')[0] : 'mc');
        const servers = new Set(batch.map((b) => serverOf(b.site)));
        for (const site of [...done].filter((x) => servers.has(serverOf(x)))) {
          const cred = await credFor(ctx, site).catch(() => null);
          if (cred) batch.push({ site, cred });
        }
        const viaTab = [];
        for (const b of batch) {
          if (!ctx.alive()) return { items: [] };
          try {
            b.login = await openLoginPage(s, b.site);
          } catch (e) {
            if (e.code !== 'blocked') fail(b.site, e);
            else if (!done.has(b.site)) viaTab.push(b);
          }
          await sleep(500);
        }
        for (const b of batch.filter((x) => x.login)) {
          if (!ctx.alive()) return { items: [] };
          try {
            const home = await submitLogin(s, b.site, b.login, b.cred);
            ctx.log(B(`${b.site}：登录成功`, `${b.site}: signed in`));
            if (done.has(b.site)) await saveTokens(ctx, b.site, home);
            else await record(b.site, home);
          } catch (e) {
            if (e.code === 'auth-rejected') await markRejected(b.site, b.cred);
            fail(b.site, e);
          }
          await sleep(800);
        }

        // 3. 后台请求被 Cloudflare 拦下的站点：在后台标签页由页面脚本登录
        for (const b of viaTab) {
          if (!ctx.alive()) return { items: [] };
          try {
            ctx.log(B(`${b.site}：后台登录被 Cloudflare 拦截，改用后台标签页`, `${b.site}: switching to a background tab`));
            const home = await loginTab(ctx, s, b.site, b.cred);
            await record(b.site, home);
          } catch (e) {
            if (e.code === 'auth-rejected') await markRejected(b.site, b.cred);
            fail(b.site, e);
            if (e.code === 'need-human') {
              s.worker = null; // 标签页留给你处理
              attention = e;
              break;
            }
          }
        }
      }
    } finally {
      await s.close();
    }
    if (ROTATION.scholarone && !attention && ctx.alive()) {
      for (const site of done) items.push(...await rotateSite(ctx, site, venue(site), warnings));
      retryLater ||= !!ctx.retryRotation;
    }
    // 一本都没查成功才算失败（查成功、但没有稿件的期刊也算成功）
    if (!done.size && firstError) throw Object.assign(attention || firstError, { retryLater });
    if (!done.size && retryLater) return { skipped: true, note: DEFERRED };
    return { items, warnings, attention, retryLater };
  },
};

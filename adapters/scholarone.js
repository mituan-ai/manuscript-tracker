// ScholarOne 同一服务器的期刊共用 SESSION。打开任一登录页，同服各刊都会掉线。
// 先用令牌查作者看板和审稿队列，再集中打开需要的登录页，逐刊提交。密码被拒也只停该刊。
// 同服用户页全是作者中心时只允许用原令牌读作者看板和队列，不能切角色或续登。

import { loginOwner, mergeOwners, ownersOf } from '../lib/accounts.js';
import { rotate, rotationBlocked, ROTATION, renewalCredential, confirmedLogin } from '../lib/rotation.js';
import { TrackerError, needCredential, authRejected, needHuman, parseError } from '../lib/errors.js';
import { B, prefixB } from '../lib/i18n.js';
import { formWith, assertCredentialOrigin, sleep, throwIfDown } from '../lib/http.js';
import { openWorker, navigateWorker, waitWorker, closeWorker, fetchViaTab, isWorkerTab } from '../lib/worker.js';
import { journalKey, parseDate, fillDuplicateFields, manualEndOf } from '../lib/normalize.js';
import { withTimeout } from '../lib/timeout.js';
import { rememberS1Label } from '../lib/vault.js';
import { saveReviews } from '../lib/store.js';
import { authorIdentity, observeAuthor, expireAuthor, identityChanged, removedAuthor, matchesAuthorLogin, s1Session as sessionOf } from '../lib/s1-accounts.js';
import { s1Tabs } from '../lib/s1-tabs.js';
import { s1ItemKey, s1SiteKey, s1SiteMap, s1SiteOf, s1Server, s1Sites, s1Url, s1Pattern, s1Ungranted } from '../lib/hosts.js';

const ORIGIN = 'https://mc.manuscriptcentral.com';
const LOGIN_PAGES = new Set(['LOGIN', 'SAGE_LOGIN']);
const REVIEWER = 'REVIEWER_VIEW_MANUSCRIPTS';
const ALLOWED_NEXT = new Set([...LOGIN_PAGES, 'HOME', 'AUTHOR_VIEW_MANUSCRIPTS', REVIEWER]);
const DASH = { XIK_TAGACT: '', NEXT_PAGE: 'AUTHOR_VIEW_MANUSCRIPTS', DATATABLE_CURRENT_PAGE_AUTHOR_CENTER: 0, DATATABLE_PAGE_LENGTH_AUTHOR_CENTER: 100 };

// 作者与审稿请求共用的会话字段。目标页、角色、队列和操作由查询代码指定。
const sessionPairs = pairs => pairs.filter(([name]) =>
  ['PAGE_TOKEN', 'XIK_CUR_USER_ID', 'XIK_CNFID', 'CURRENT_PAGE', 'PAGE_LOADED_FLAG', 'NATURAL_TIMEOUT'].includes(name));

export function authorTokenPairs({ pairs, roleId, reviewerRoleId, pageName, kind, review }) {
  if (!roleId || roleId === reviewerRoleId || review || (kind && !['dashboard', 'menu'].includes(kind))) return null;
  if (!Array.isArray(pairs) || pairs.some(p => !Array.isArray(p) || p.length !== 2 || typeof p[1] !== 'string')) return null;
  const pages = pairs.filter(([k]) => k === 'CURRENT_PAGE' || k === 'PAGE_NAME').map(([, v]) => v).concat(pageName).filter(Boolean);
  const home = kind !== 'dashboard' && pages.length > 0 && pages.every(page => page === 'HOME');
  if (!home && pages.some(page => page !== 'AUTHOR_VIEW_MANUSCRIPTS')) return null;
  if (pairs.some(([k, v]) => k === 'XIK_CUR_ROLE_ID' && v && (v === reviewerRoleId || (!home && v !== roleId)))) return null;
  return sessionPairs(pairs);
}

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
  if (rex.siteOf) rex.siteOf = s1SiteMap(rex.siteOf);
  for (const map of [rex.siteNames, s1.names, s1.families, s1.tokens, s1.rejected, s1.rotationRead, s1.rotationRejected]) {
    for (const [key, value] of Object.entries(map || {})) {
      const id = key.toLowerCase();
      const site = s1SiteKey(id.split(':')[0]);
      if (site && id === key) continue;
      if (site && (!Object.hasOwn(map, id) || (map === s1.tokens && value?.at > (map[id]?.at || 0)))) map[id] = value;
      delete map[key];
    }
  }
  for (const tok of Object.values(s1.tokens || {})) {
    if (!tok?.pairs) continue;
    const pairs = authorTokenPairs(tok);
    if (pairs) tok.pairs = pairs;
    else delete tok.pairs; // 保留站点和登录归属，关页后重新获取会话。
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

const DEFERRED = B('等你关闭这台服务器上的 ScholarOne 页面后再查', 'Will retry after you close the ScholarOne tabs on this server');

async function authorCenter(tab, site, session) {
  if (tab.pendingUrl || tab.status === 'loading' || tab.discarded || tab.frozen) return false;
  try {
    const matchSession = site === s1SiteOf(tab.url);
    if (matchSession && !session) return false;
    const reply = await withTimeout(chrome.tabs.sendMessage(tab.id, { type: 'tracker:s1Author', matchSession }, { frameId: 0 }), 2000);
    return matchSession ? reply?.session === session : reply === true;
  } catch {
    return false; // 未注入、休眠或正在跳转，无法确定角色。
  }
}

// 旧刊令牌即使只请求作者看板，也会让同服的新会话失效。每次请求（含翻队列）前重查。
export async function assertScholarOneIdle(url, authorCtx, session) {
  const tabs = (await s1Tabs(new URL(url).origin + '/*')).filter(t => !isWorkerTab(t.id));
  if (!tabs.length) return;
  if (authorCtx) {
    const site = s1SiteOf(url);
    const open = new Set(tabs.map(tab => s1SiteOf(tab.url)));
    if (site && open.has(site) && (await Promise.all(tabs.map(tab => authorCenter(tab, site, session)))).every(Boolean)) {
      const st = await authorCtx.getState();
      if (sessionOf(st.tokens?.[site]) !== session) throw new TrackerError('site-open', DEFERRED);
      const latest = st.lastUserSite?.[s1Server(site)];
      // 旧版没有记录采集来源，多刊同开时无法确定哪一刊的会话仍有效。
      if (latest ? latest === site : open.size === 1) return;
    }
  }
  throw new TrackerError('site-open', DEFERRED);
}

function assertSite(site, url) {
  if (s1SiteOf(url) !== site || new URL(url).origin !== new URL(s1Url(site)).origin)
    throw parseError(B('返回页面与目标期刊不一致', 'The response belongs to a different journal'));
}

class Session {
  constructor(ctx) {
    this.ctx = ctx;
    this.worker = null; // 第 2 层的后台标签页
    this.tabMode = false;
  }

  async page(site, url, form, authorRead = false) {
    assertSite(site, url);
    const session = form?.get('XIK_CUR_USER_ID');
    const check = async (before) => {
      if (this.checkpoint && await rotationBlocked()) throw new TrackerError('site-open', DEFERRED);
      if (before) await assertScholarOneIdle(url, authorRead && this.ctx, session);
      if (authorRead) {
        const token = (await this.ctx.getState()).tokens?.[site];
        if (token?.observedAt > this.ctx.s1Started || (session && sessionOf(token) && sessionOf(token) !== session))
          throw new TrackerError('site-open', DEFERRED);
      }
    };
    await check(true);
    if (!this.ctx.alive()) throw new Error('Cancelled');
    if (form) {
      const next = new URLSearchParams(form).get('NEXT_PAGE');
      if (next && !ALLOWED_NEXT.has(next)) throw new Error(`拒绝访问非查看类页面 ${next}`);
    }
    // 标签页里代发的请求不经过 request()：服务器出错要自己判断
    const r = this.tabMode ? throwIfDown(await fetchViaTab(this.worker.tabId, url, { form })) : await this.ctx.request(url, { form });
    assertSite(site, r.url || url);
    if (this.checkpoint) await this.checkpoint();
    const page = await this.ctx.extract('s1Page', r.text, r.url || url);
    if (page.url) assertSite(site, page.url);
    if (authorRead) await check();
    return page;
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

async function credFor(ctx, site, discovered = false) {
  const st = await ctx.getState();
  const token = st.tokens?.[site];
  const bound = st.authors?.[site]?.[token?.accountId]?.loginId;
  const cred = await renewalCredential(ctx, 'scholarone:' + site, token?.login || (bound && { accountId: bound }), rejectedAt(st, site));
  if (!cred && (!discovered || st.tokens?.[site])) throw needCredential(B('请打开一次该期刊的作者中心', "Open the journal's Author Center once"));
  return cred;
}

/** 打开登录页会使同一服务器上其他期刊的会话失效。 */
async function openLoginPage(s, site) {
  const url = s1Url(site);
  let p = await s.page(site, url);
  const next = LOGIN_PAGES.has(p.pageName) ? p.pageName : 'LOGIN';
  if (p.kind !== 'login') p = await s.page(site, p.action || url, formWith(p.pairs, { JAVASCRIPT_ENABLED: 'Y', NEXT_PAGE: next }));
  if (p.kind !== 'login') throw parseError(B(`没有打开登录页（${p.kind}）`, `The sign-in page did not open (${p.kind})`));
  if (!p.loginAction) throw parseError(B('登录页缺少 loginAction', 'The sign-in page has no loginAction'));
  assertCredentialOrigin(`scholarone:${site}`, p.action);
  return p;
}

async function submitLogin(s, site, p, cred) {
  const r = await s.page(
    site, p.action,
    formWith(p.pairs, {
      USERID: cred.username,
      PASSWORD: cred.password,
      XIK_TAGACT: p.loginAction,
      NEXT_PAGE: p.homePage || 'HOME',
      USER_S1M_LOGIN: 'Y',
      IS_ORCID_TOKEN_IN_SESSION: 'Y',
    }),
  );
  if (r.kind === 'login') throw authRejected();
  if (!r.roleId && r.kind !== 'dashboard') throw needHuman(B(`登录后要你处理一下：请打开 ${s1Url(site)}`, `Something needs your attention after sign-in: open ${s1Url(site)}`));
  r.login = await loginOwner(cred.id, cred.username);
  r.submittedLogin = cred.username;
  return r;
}

async function loginTab(ctx, s, site, cred, temporary = false) {
  const url = s1Url(site);
  if (!ctx.alive()) throw new Error('Cancelled');
  const label = `ScholarOne ${site}`;
  if (s.worker && isWorkerTab(s.worker.tabId)) {
    await assertScholarOneIdle(url);
    await navigateWorker(s.worker, url, { site, credId: cred.id, credential: cred, label });
  } else {
    s.worker = await openWorker({ platform: 'scholarone', credId: cred.id, site, url, label, beforeOpen: assertScholarOneIdle });
    s.worker.credential = cred;
    s.worker.alive = ctx.alive; // 断开平台、删除账号、全部清除后不再等
  }
  s.tabMode = true;
  const page = await waitWorker(s.worker, async (w) => (w.page && /^(menu|dashboard)$/.test(w.page.kind) ? w.page : null),
    120000, temporary ? () => needHuman(label) : undefined);
  assertSite(site, page.url);
  if (s.checkpoint) await s.checkpoint();
  const home = await ctx.extract('s1Page', page.html, page.url);
  if (s.worker.attempts) {
    home.login = await loginOwner(cred.id, cred.username);
    home.submittedLogin = cred.username;
  }
  return home;
}

async function saveTokens(ctx, site, page) {
  const pairs = authorTokenPairs(page);
  if (!pairs?.length) return;
  await ctx.updateState(st => {
    const old = st.tokens?.[site];
    if (old?.observedAt > ctx.s1Started) return st;
    const accountId = page.accountId || (sessionOf(old) === sessionOf(page) && old?.accountId);
    // 同服批量续登可能已换到该刊另一个账号，不能让旧会话继续显示有效。
    if (old?.accountId && accountId !== old.accountId) st = expireAuthor(st, site, old);
    const pending = accountId && !st.authors?.[site]?.[accountId]?.complete && old?.observedAt;
    const token = { pairs, roleId: page.roleId, login: page.login, at: Date.now(), ...(accountId && { accountId }),
      ...(pending && { observedAt: pending }) };
    return { ...confirmedLogin(st, page.login?.accountId), tokens: { ...st.tokens, [site]: token } };
  });
}

/** 用保存的令牌打开作者看板；会话已失效时返回 null。 */
async function tryTokens(ctx, s, site, authorRead = false, verify = false) {
  const state = await ctx.getState();
  const tok = state.tokens?.[site];
  const pairs = tok && authorTokenPairs(tok);
  if (!pairs) return null;
  const dash = await s.page(site, s1Url(site), formWith(pairs, { ...DASH, XIK_CUR_ROLE_ID: tok.roleId }), authorRead);
  const expected = state.authors?.[site]?.[tok.accountId];
  if (dash.kind !== 'dashboard' || (expected?.person && !dash.visitor?.person)) {
    if (expected) await ctx.updateState(st => expireAuthor(st, site, tok));
    return null;
  }
  if (expected && (sessionOf(tok) !== sessionOf(dash) || identityChanged(expected, await authorIdentity(site, dash)))) {
    // 首屏可能已切到另一个已认证账号。重新识别，不能继承旧凭据，也不能通过轮换复核。
    await ctx.updateState(st => expireAuthor(st, site, tok));
    return !verify && dash.visitor ? dash : null;
  }
  const renamed = expected?.user && dash.visitor?.userId &&
    (await authorIdentity(site, dash))?.user !== expected.user;
  dash.login = renamed ? undefined : sameSessionLogin(tok, dash);
  if (expected) dash.accountId = tok.accountId;
  return dash;
}

// 同一账号重新登录后 XIK_CUR_USER_ID 也会变，只用来核对本刊的两页是否属于同一会话。
export function sameSessionLogin(previous, page) {
  const session = sessionOf(page);
  return session && previous?.login && sessionOf(previous) === session ? previous.login : undefined;
}

// 用本站原会话读两个列表。只提交导航和会话字段，不回传页面上的文档、邀请响应或操作字段。
async function readReviews(s, site, journal, page, role) {
  const { ctx } = s, url = s1Url(site), session = sessionOf(page);
  const warn = (reason) => ctx.log(prefixB(site, reason), 'warn');
  if (!role || role === page.roleId) return warn(B('没有审稿人入口', 'Reviewer link not found'));
  const tasks = [];
  try {
    for (const queue of ['0', '2']) {
      await sleep(600);
      if (!ctx.alive()) return;
      const tokens = sessionPairs(page.pairs);
      page = await s.page(site, url, formWith(tokens, {
        XIK_TAGACT: '', NEXT_PAGE: REVIEWER, XIK_CUR_ROLE_ID: role, MS_LIST_TO_DISPLAY_FOR_REVIEWER: queue,
        DATATABLE_CURRENT_PAGE_REVIEWER_CENTER: 0, DATATABLE_PAGE_LENGTH_REVIEWER_CENTER: 100,
      }));
      if (page.review?.queue !== queue || (session && sessionOf(page) !== session) ||
          !page.pairs.some(([k, v]) => k === 'XIK_CUR_ROLE_ID' && v === role))
        return warn(B('未能确认审稿队列', 'Reviewer queue not recognized'));
      // 两个队列共用一份站点缓存，任一队列漏行都保留上次完整结果。
      if (page.review.skipped) return warn(B('部分审稿任务无法识别', 'Some review tasks could not be read'));
      tasks.push(...page.review.tasks.map((task) => ({ ...task, journal, url })));
    }
    await saveReviews(ctx, site, tasks);
    if (ctx.reviewChecks) ctx.reviewChecks[site] = true;
  } catch (e) {
    if (e.code === 'site-open') {
      // 作者看板已经读完，只推迟审稿队列，保留原审稿缓存。
      ctx.deferred.push({ site, scope: 'reviews' });
      return ctx.log(prefixB(site, DEFERRED));
    }
    await warn(B('审稿任务读取失败', 'Could not read review tasks'));
  }
}

/** 从作者看板（或登录后的首页）出发，读完所有队列：有决定的、修改中的、合著的……跳过草稿和邮件。 */
async function collect(ctx, s, site, venue, start, warnings, { temporary, scopes, authorRead } = {}) {
  const url = s1Url(site);
  let dash = start;
  if (dash.kind !== 'dashboard') dash = await s.page(site, start.action || url, formWith(sessionPairs(start.pairs), { ...DASH, XIK_CUR_ROLE_ID: start.roleId }));
  if (dash.kind !== 'dashboard') throw parseError(B(`没有打开作者看板（${dash.kind}）`, `The author dashboard did not open (${dash.kind})`));
  // 校验不随“记住登录”开关关闭。缺少资料时只允许继承已确认的同一会话。
  const identity = await authorIdentity(site, dash, !!dash.accountId);
  if (start.submittedLogin && !await matchesAuthorLogin(await ctx.getState(), site, identity, start.submittedLogin, dash.visitor?.userId))
    throw parseError(B('作者身份与登录账号不一致', 'The author identity does not match the sign-in'));
  // 期刊名：优先用 IEEE Author Portal 给的，没有时用页面顶部的
  if (venue === site) venue = dash.journal || start.journal || site;
  // 页面顶部的期刊名记下来：这本期刊没有稿件时，账号页也能据此判断它归哪家出版社
  const name = dash.journal || start.journal;
  if (name) await ctx.updateState((st) => (st.names?.[site] === name ? st : { ...st, names: { ...st.names, [site]: name } }));
  const initial = sessionOf(start);
  const session = sessionOf(dash) || initial;
  const login = initial && initial !== session ? undefined : start.login;
  if (temporary && !login) throw new Error('Unconfirmed sign-in');
  // 仅补审稿或轮换时，仍从原账号的作者入口确认会话，不重读作者队列。
  if (scopes && !scopes.has('check')) {
    await saveTokens(ctx, site, { ...dash, login });
    if (scopes.has('reviews') && ctx.settings.reviews)
      await readReviews(s, site, venue, dash, dash.reviewerRoleId || start.reviewerRoleId);
    return [];
  }
  const rows = dash.skippedQueue ? [] : dash.rows.map((r) => ({ ...r, queue: null }));
  let complete = !!dash.authorEmail && !!name && !!session && (!initial || initial === session);
  let last = dash, expired = false;
  for (const q of dash.queues.filter((x) => !x.skip)) {
    await sleep(600);
    const roleId = last.roleId || dash.roleId || start.roleId;
    const p = await s.page(site, last.action || url, formWith(sessionPairs(last.pairs), {
      ...DASH, ...(roleId && { XIK_CUR_ROLE_ID: roleId }), MS_LIST_TO_DISPLAY: q.value,
    }), authorRead);
    if (p.current !== q.value || sessionOf(p) !== session || p.authorEmail !== dash.authorEmail) complete = false;
    const drift = identity && (identityChanged(identity, await authorIdentity(site, p)) ||
      (identity.person && !p.visitor?.person) || sessionOf(p) !== session);
    if (drift || p.skippedQueue || p.kind !== 'dashboard' || (session && sessionOf(p) && sessionOf(p) !== session)) {
      complete = false;
      warnings.push(prefixB(site, B('部分队列未能读取', 'Some queues could not be read')));
      ctx.log(B(`${site}：队列 ${q.value} 没有打开（${p.kind}）`, `${site}: could not open queue ${q.value} (${p.kind})`), 'error');
      expired = p.kind === 'login' || !!drift;
      if (expired) break;
      continue;
    }
    rows.push(...p.rows.map((r) => ({ ...r, queue: q.name })));
    last = p;
  }
  let owner = dash.accountId ? { accountId: dash.accountId } : login;
  if (identity) {
    const { removedAccounts = {} } = await chrome.storage.local.get('removedAccounts');
    if (await removedAuthor(await ctx.getState(), site, identity, dash.visitor?.userId, login, removedAccounts)) return [];
    if (ctx.settings.captureLogins) {
      let accepted = false;
      await ctx.updateState(st => {
        if (st.tokens?.[site]?.observedAt > ctx.s1Started) return st;
        const observed = observeAuthor(st, site, identity, login, { temporary, complete, expired });
        owner = observed.owner;
        if (removedAccounts[owner.accountId] || removedAccounts[observed.loginId]) return st;
        accepted = true;
        return observed.state;
      });
      if (!accepted) return [];
      await rememberS1Label(site, owner, dash.visitor, ctx.alive).catch(() => {});
    }
  }
  if (!temporary && !expired) {
    await saveTokens(ctx, site, { ...last, roleId: last.roleId || dash.roleId, login, accountId: owner?.accountId });
    if (ctx.settings.reviews) await readReviews(s, site, venue, last, last.reviewerRoleId || dash.reviewerRoleId || start.reviewerRoleId);
  }

  if (ctx.profiles && ctx.portalSites.has(site) && (!temporary || ctx.profiles[site])) {
    const profile = ctx.profiles[site] ||= { venue: journalKey(name), emails: [], at: Date.now() };
    if (!complete || profile.venue !== journalKey(name)) profile.incomplete = true;
    else {
      profile.at = Date.now();
      profile.emails.push(dash.authorEmail);
      if (owner) (profile.accounts ||= []).push(owner.accountId);
      const loginId = login?.accountId || owner?.loginId;
      if (loginId) (profile.logins ||= []).push(loginId);
    }
  }
  return authorItems(site, venue, rows, owner);
}

// 用户页只读当前可见队列，后台可合并多个队列。两条路径用同一个稿件键和状态解析。
export function authorItems(site, venue, rows, owner) {
  const url = s1Url(site);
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
    owner: token.login || (token.accountId && { accountId: token.accountId,
      loginId: state.authors?.[site]?.[token.accountId]?.loginId }), rejected: rejectedAt(state, site), warnings,
    read: async (cred, login, checkpoint) => {
      const s = new Session(ctx);
      s.checkpoint = checkpoint;
      const key = site + ':' + login.accountId;
      try {
        let page;
        try {
          page = await submitLogin(s, site, await openLoginPage(s, site), cred);
        } catch (e) {
          if (e.code !== 'blocked') throw e;
          page = await loginTab(ctx, s, site, cred, true);
        }
        const rows = await collect(ctx, s, site, venue, page, warnings, { temporary: true });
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
      const dash = await tryTokens(ctx, new Session(ctx), site, false, true);
      if (!dash || sessionOf(dash) !== session) return false;
      await saveTokens(ctx, site, dash);
      return true;
    },
  });
  return groups.flat();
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
    ctx.s1Started = Date.now();
    const deferred = ctx.deferred = [];
    const retryScopes = new Map();
    for (const { site, scope } of ctx.retryDeferred || []) {
      if (scope === 'reviews' && !ctx.settings.reviews) continue;
      if (!retryScopes.has(site)) retryScopes.set(site, new Set());
      retryScopes.get(site).add(scope);
    }
    const all = (ctx.s1Sites || await scholaroneSites(ctx)).filter(site => !ctx.retryDeferred || retryScopes.has(site));
    if (ctx.reviewChecks) for (const site of all) {
      const scopes = retryScopes.get(site);
      if (!scopes || scopes.has('check') || scopes.has('reviews')) ctx.reviewChecks[site] = false;
    }
    if (!all.length && ctx.retryDeferred) return { skipped: true, note: B('无需补查', 'No pending checks') };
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
    const rex = await ctx.getState('rex');
    const names = rex.siteNames || {};
    const discovered = new Set(s1Sites(rex.sites));
    ctx.portalSites = discovered;
    const venue = (site) => names[site] || site;
    // 先读用户刚打开过的会话。打开同服旧站点可能让这个无密码会话失效。
    const current = await ctx.getState();
    const priority = site => current.lastUserSite?.[s1Server(site)] === site && current.tokens?.[site]?.accountId ? 1 : 0;
    sites.sort((a, b) => priority(b) - priority(a));
    const s = new Session(ctx);
    const items = [];
    const done = new Set();
    const unopened = [];
    let firstError = null;
    let attention = null; // 留给你处理的标签页
    const fail = (site, e) => {
      if (e.code === 'site-open') {
        for (const scope of retryScopes.get(site) || ['check']) deferred.push({ site, scope });
        ctx.log(prefixB(site, DEFERRED));
        return;
      }
      if (!e.tabId) warnings.push(prefixB(site, e.message)); // 交接页单独提示验证
      ctx.log(prefixB(site, e.message), 'error');
      firstError ||= e;
    };
    const record = async (site, page, authorRead = false) => {
      const rows = await collect(ctx, s, site, venue(site), page, warnings, { scopes: retryScopes.get(site), authorRead });
      items.push(...rows);
      done.add(site);
      ctx.log(B(`${site}：${rows.length} 篇`, `${site}: ${rows.length} manuscripts`));
    };
    const rotated = new Set();
    const rotateOnce = async site => {
      const scopes = retryScopes.get(site);
      if (!ROTATION.scholarone || rotated.has(site) || !ctx.alive() ||
          (scopes && !scopes.has('check') && !scopes.has('rotation'))) return;
      rotated.add(site);
      const before = warnings.length;
      items.push(...await rotateSite(ctx, site, venue(site), warnings));
      if (ctx.profiles?.[site] && warnings.length !== before) ctx.profiles[site].incomplete = true;
    };
    const markRejected = async (site, cred) => {
      const owner = await loginOwner(cred.id, cred.username);
      await ctx.updateState((st) => ({ ...st, rejected: { ...st.rejected, [site]: credStamp(cred) },
        ...(owner && { rotationRejected: { ...st.rotationRejected, [site + ':' + owner.accountId]: cred.savedAt } }) }));
    };

    try {
      // 先用完当前令牌，再打开登录页。
      const needLogin = [];
      for (const site of sites) {
        if (!ctx.alive()) return { items: [] };
        try {
          const scopes = retryScopes.get(site);
          if (scopes?.size === 1 && scopes.has('rotation') && await rotationBlocked()) {
            deferred.push({ site, scope: 'rotation' });
            continue;
          }
          // 仅补审稿或轮换时，页面未关就无需先请求作者入口。
          const authorRead = !scopes || scopes.has('check');
          const dash = await tryTokens(ctx, s, site, authorRead);
          if (dash) {
            await record(site, dash, authorRead);
            // 无密码会话一旦被同服续登替换，就无法再复核它。先读该刊其他已存账号。
            if (dash.accountId && !dash.login) await rotateOnce(site);
          } else needLogin.push(site);
        } catch (e) {
          if (e.code === 'blocked') needLogin.push(site);
          else fail(site, e);
        }
      }

      const batch = [];
      for (const site of needLogin) {
        try {
          await assertScholarOneIdle(s1Url(site));
          const cred = await credFor(ctx, site, discovered.has(site));
          if (cred) batch.push({ site, cred });
          else unopened.push(site);
        } catch (e) {
          fail(site, e);
        }
      }
      if (batch.length) {
        // 已查完且同服的期刊也一起续登，为下一轮保存有效令牌。
        ctx.log(B(`会话已失效，自动登录：${batch.map((b) => b.site).join('、')}`, `Signing in again: ${batch.map((b) => b.site).join(', ')}`));
        const servers = new Set(batch.map(b => s1Pattern(b.site)));
        for (const site of done) {
          if (!servers.has(s1Pattern(site)) || rotated.has(site)) continue;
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
    if (!attention) for (const site of done) await rotateOnce(site);
    if (ctx.profiles) for (const site of done) {
      const profile = ctx.profiles[site];
      if (!profile) continue;
      if (retryScopes.has(site) && !retryScopes.get(site).has('check')) continue;
      const credentials = await ctx.getCreds('scholarone:' + site).catch(() => null);
      const logins = credentials && await Promise.all(credentials.map(c => loginOwner(c.id, c.username)));
      if (!logins || profile.incomplete || logins.some(o => !profile.logins?.includes(o?.accountId)))
        delete ctx.profiles[site];
    }
    const retry = { deferred, retryLater: deferred.length > 0 };
    // 一本都没查成功才算失败（查成功、但没有稿件的期刊也算成功）
    if (!done.size && firstError) throw Object.assign(attention || firstError, retry);
    if (!done.size && warnings.length) return { items, warnings, checked: false, ...retry };
    if (!done.size && deferred.length) return { skipped: true, note: DEFERRED, ...retry };
    // 门户发现后又手动添加、尚无登录方式的期刊单独提示，不延长其他期刊的查询周期。
    if (unopened.length) {
      const hint = B(`请打开一次 ${unopened.join('、')} 的作者中心`, `Open the Author Center once for ${unopened.join(', ')}`);
      if (!done.size) throw needCredential(hint);
      return { items, warnings, attention, supplementalWarnings: [hint], ...retry };
    }
    return { items, warnings, attention, ...retry };
  },
};

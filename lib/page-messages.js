// 接收页面脚本消息。普通页面确认手动登录，工作标签页按平台和期刊核对填表范围。
import { elsevierCNItem } from '../adapters/elsevier-cn.js';
import { notifyChanges, updateBadge, forgetTabs } from './notifications.js';
import { currentOwner } from '../adapters/rex.js';
import { assertScholarOneIdle, authorItems, authorTokenPairs, sameSessionLogin } from '../adapters/scholarone.js';
import { ELSEVIER_CN, ELSEVIER_CN_STATUS, SITE_PERMISSION, ejpConnectHost, isMsubmit, esJournal, s1SiteOf, s1Server, SESSION_SITES, LOGIN_PERMISSION, orcidKeyOf, orcidReturnOf, nestorJournal, ameLoginJournal } from './hosts.js';
import { originPattern } from '../adapters/web.js';
import { classicJournalX, journalXLogin, journalXSite } from './journalx.js';
import { ojs2Route, ojsPage } from './ojs.js';
import { classicPageCode, classicLoginCode, classicIdentityCode, emAccount } from './em-login.js';
import { noteOrcidUse } from './orcid.js';
import { credentialOriginOk, request } from './http.js';
import { setEmLogin } from './accounts.js';
import { getCredential, rememberS1Label } from './vault.js';
import { applyResults, setPlatformStatus, serial, getSettings, getPlatformState, updatePlatformState } from './store.js';
import { getWorker, handedTab, isWorkerTab, onWorkerPage, onWorkerAttempt } from './worker.js';
import { guard, retrySoonIfStuck, retrySoon } from './checks.js';
import { identifyEm, emSender, ejpCredOff, captureCredential, pendingCapture, settleCapture, rememberS1Name } from './login-capture.js';
import { onWebPage } from './web-sites.js';
import { extract } from './dom.js';
import { authorIdentity, identityChanged, observeAuthor, removedAuthor, matchesAuthorLogin, s1Session } from './s1-accounts.js';
import { isPaused } from './pause.js';
import { noticeSession } from './sessions.js';

const captureSettings = async () => ({ role: 'normal', capture: (await getSettings()).captureLogins });

async function emHello(msg, sender, w) {
  const code = emSender(sender);
  if (!code) return null;
  const tabId = sender.tab.id;
  const identity = !!classicIdentityCode(sender.url);
  if (w) {
    if (w.platform !== 'web' || w.site !== code || !w.alive()) return null;
    if (!identity && msg.authorPage && !msg.loginForm && !msg.loginError) onWorkerPage(tabId, { kind: 'author' });
    if (msg.loginError && w.attempts) onWorkerAttempt(tabId, { error: 'Sign-in failed' });
    if (!identity && !msg.loginForm && !msg.challenge) return null;
    const base = { role: 'worker', platform: 'web', site: code };
    if (!w.credId) return base;
    // Identity 可分步加载。emSender 已核对顶层来源、期刊和回跳地址，两种表单不能互用凭据。
    const id = identity ? 'emsubmit' : emAccount(code);
    if (id !== w.credId || w.attempts) return null;
    if (msg.challenge) return base;
    if (!identity && (classicLoginCode(sender.url) !== code || !msg.loginForm ||
        typeof msg.emIdentity !== 'boolean' || msg.emIdentity !== !!msg.foldedLogin)) return null;
    const cred = w.credential || await getCredential(id, false);
    if (!cred || cred.rejected || !w.alive() || getWorker(tabId) !== w) return null;
    return { ...base, username: cred.username, password: cred.password };
  }
  const page = (await getPlatformState('web')).pages?.['editorialmanager.com/' + code];
  if (classicPageCode(page) !== code) return null;
  const { reviews, captureLogins } = await getSettings();
  if (msg.loginForm) await setEmLogin(page.site, null);
  if (!identity) {
    const reviewerPage = reviews && msg.reviewerPage;
    await settleCapture(tabId, sender.url, 'em', { ...msg, reviewerPage });
    if (reviewerPage || (msg.authorPage && ['expired', 'author-role'].includes(page.status))) retrySoon('web', 1);
    if (typeof msg.emIdentity !== 'boolean') return null;
    if (!await identifyEm(page, msg.emIdentity)) return null;
    if (msg.emIdentity && !msg.foldedLogin) return null;
  } else if (!page.emIdentity) return null;
  return { role: 'normal', capture: captureLogins, reviews };
}

async function journalXMessage(msg, sender) {
  const site = journalXSite(sender.url);
  if (!site || sender.frameId) return;
  const page = (await getPlatformState('web')).pages?.[site];
  if (!classicJournalX(page) || !await chrome.permissions.contains({ origins: [originPattern(page.url)] })) return;
  const tabId = sender.tab.id;
  const id = 'journalx:' + site;
  const author = msg.authorPage && !msg.loginError && sender.url.split('?')[0] === page.url;
  const w = getWorker(tabId);
  if (w) {
    if (w.platform !== 'web' || w.credId !== id || !w.alive()) return;
    if (author) onWorkerPage(tabId, { kind: 'author' });
    if (msg.loginError && w.attempts) onWorkerAttempt(tabId, { error: 'Sign-in failed' });
    if (!msg.loginForm || msg.loginError || w.attempts || sender.url !== journalXLogin(site)) return;
    return { role: 'worker', username: w.credential.username, password: w.credential.password };
  }
  if (msg.type === 'tracker:capture') {
    if (!/\/(?:authorLogOn|Login)\.action(?:;|$)/.test(new URL(sender.url).pathname)) return;
    return stageWebLogin(tabId, id, msg);
  }
  // 回到本刊登录表单就丢弃暂存值，避免以后打开作者桌面误记上次输错的密码。
  if (author || msg.loginForm || msg.loginError) await settleCapture(tabId, sender.url, id, { loginError: !author });
  if (author && page.status === 'expired') retrySoon('web', 1);
  if (msg.loginForm) return captureSettings();
}

async function stageWebLogin(tabId, platform, msg) {
  if (msg.username && msg.password && (await getSettings()).captureLogins)
    await chrome.storage.session.set({ ['capture:' + tabId]: { platform, username: msg.username, password: msg.password, at: Date.now() } });
}

async function ojsMessage(msg, sender) {
  const tabId = sender.tab.id;
  if (sender.frameId || isWorkerTab(tabId)) return;
  const u = new URL(sender.url);
  const path = msg.signedIn ? /\/(?:dashboard(?:\/(?:mySubmissions|reviewAssignments|editorial))?|submissions(?:\/index)?)\/?$/
    : /\/login(?:\/signIn)?\/?$/;
  const route = msg.ojs2 && ojs2Route(u);
  if (msg.ojs2) {
    if (!route || (msg.signedIn ? !['author', 'user'].includes(route.page) :
        route.page !== 'login' || msg.action !== route.signIn)) return;
  } else if (!path.test(u.pathname)) return;
  const site = route ? route.site : u.host + (u.pathname.replace(path, '') || '/');
  const page = (await getPlatformState('web')).pages?.[site];
  if (!ojsPage(page) || u.origin !== new URL(page.url).origin ||
      !await chrome.permissions.contains({ origins: [originPattern(page.url)] })) return;
  if (route?.author !== ojs2Route(new URL(page.url))?.author) return;
  const platform = 'ojs:' + site;
  if (msg.signedIn) {
    await settleCapture(tabId, sender.url, platform);
    if (page.status === 'expired') retrySoon('web', 1);
    return;
  }
  if (msg.login) {
    await settleCapture(tabId, sender.url, platform, { loginError: true });
    return { capture: (await getSettings()).captureLogins };
  }
  return stageWebLogin(tabId, platform, msg);
}

// 本人接口只读一次。同一标签页可能在核验期间切换账号，不能混用两次会话的身份。
async function confirmRex(tab, url) {
  const pending = await pendingCapture(tab.id);
  const owner = await currentOwner(request);
  if (!owner) return null;
  const login = await settleCapture(tab.id, url, 'rex', { pending });
  if (login && url.startsWith('https://ieee.submission.researchexchange.com/')) {
    await serial(async () => {
      const { accountLinks = {} } = await chrome.storage.local.get('accountLinks');
      accountLinks[owner.accountId] = { accountId: owner.accountId, loginId: login.accountId, shortName: login.shortName };
      await chrome.storage.local.set({ accountLinks });
    });
  }
  await noticeSession({ ...tab, url });
  return captureSettings();
}

// 普通标签页只报告用户已经完成的登录。独立登录站的看板另由标签页事件核对。
async function normalHello(msg, sender, site) {
  const { platform } = msg;
  const { tab, url, frameId } = sender;
  const loginPage = msg.loginForm || msg.loginError;
  if (site?.reportedByScript && platform !== 'aip') {
    const state = await getPlatformState(platform);
    if (!state.connected || !site.pages.test(url)) return null;
    if (frameId && !['easychair', 'inderscience'].includes(platform)) return null;
    if (platform === 'editorialsystem' && !Object.hasOwn(state.sites || {}, esJournal(url))) return null;
    const signed = platform === 'easychair' ? msg.signedIn && !loginPage : msg.authorPage;
    if (signed) await retrySoonIfStuck(platform, 1, tab);
    else if (!loginPage) return null;
  }
  if (['science', 'ijs', 'manuscriptmanager', 'scholastica', 'imrpress', 'insticc'].includes(platform)) {
    const state = await getPlatformState(platform);
    if (state.off || (!site.autoConnect && !state.connected)) return null;
    return captureSettings();
  }
  if (platform === 'nestor') {
    if (!(await getPlatformState(platform)).connected) return null;
    if (site.pages.test(url)) {
      if (!msg.authorPage) return null;
      const journal = nestorJournal(url);
      if (journal) await updatePlatformState(platform, st => st.connected ? { ...st, journal } : st);
      await retrySoonIfStuck(platform, 1, tab);
    }
  }
  if (!loginPage) {
    if (platform === 'aip' && !msg.signedIn) return null;
    if (platform === 'tcct' && !msg.authorPage) return null;
    if (platform === 'rex') return confirmRex(tab, url);
  }
  // ScholarOne 必须等作者快照与登录名、移除记录一起核验。切换认证路径不继承暂存密码。
  if (platform === 'scholarone') {
    const pending = await pendingCapture(tab.id);
    if (pending?.platform === platform && (loginPage || !msg.authorPage || pending.site !== s1SiteOf(url) ||
        /[?&](?:URL_MASK|code|sso|s1m_id)=|\/auth\/|\/account\//i.test(url)))
      await chrome.storage.session.remove('capture:' + tab.id);
  } else await settleCapture(tab.id, url, platform, msg);
  if (!loginPage) await noticeSession({ ...tab, url });
  return captureSettings();
}

async function hello(msg, sender) {
  const tabId = sender.tab.id;
  const site = SESSION_SITES[msg.platform];
  if (site?.connectFirst && LOGIN_PERMISSION[msg.platform] && !credentialOriginOk(msg.platform, sender.url)) return null;
  const w = getWorker(tabId);
  if (msg.platform === 'em') return emHello(msg, sender, w);
  if (w?.platform === 'web') return null;
  // CONNECT 只在这本期刊发起的工作标签页里填表。不在普通标签页记账号，也不放宽通用凭据来源检查。
  if (msg.platform === 'connect') {
    const host = ejpConnectHost(sender.url);
    if (!host || w?.platform !== 'aip' || (!isMsubmit(w.site) && !w.connectHost) || (w.connectHost && host !== w.connectHost)) return null;
    w.connectHost = host;
    const base = { role: 'worker', platform: 'aip' };
    if (w.credId !== 'aip:' + w.site || !/^\/login\/?$/.test(new URL(sender.url).pathname) || !w.alive?.()) return base;
    const cred = await getCredential(w.credId, false);
    if (!w.alive() || getWorker(tabId) !== w || cred?.id !== w.credId) return base;
    return { ...base, username: cred.username, password: cred.password };
  }
  if (!w) return normalHello(msg, sender, site);
  // 账号只发给这个任务要登录的那本期刊（标签页途中跳到了别的期刊、别的平台，不给）
  const credId = w.platform === 'scholarone' ? `scholarone:${w.site}` : w.credId || (w.platform === 'rex' ? 'ieee' : w.platform);
  const base = { role: 'worker', platform: w.platform, via: w.orcid ? 'orcid' : undefined };
  // ORCID 账号：还要这个 orcid.org 页面是在给本次登录的平台登录（redirect_uri 对得上）
  if (w.platform === 'dove' && (msg.platform !== 'dove' || sender.frameId || !msg.loginForm || msg.loginError)) return base;
  if (w.platform === 'editorialsystem' && (msg.platform !== w.platform || sender.frameId || !msg.loginForm || w.site !== esJournal(sender.url))) return base;
  if (w.platform === 'ame' && (msg.platform !== 'ame' || sender.frameId || w.site !== ameLoginJournal(sender.url))) return base;
  const allowed = (credId !== 'inderscience' || msg.loginForm) && credentialOriginOk(credId, sender.url) && (credId !== 'orcid' || (!!w.orcid && orcidReturnOf(sender.url) === w.orcid));
  if ((w.alive && !w.alive()) || !allowed) return base;
  const cred = w.credId ? w.credential || await getCredential(w.credId) : null;
  if ((w.alive && !w.alive()) || getWorker(tabId) !== w) return base;
  return { ...base, site: w.site, username: cred?.username, password: cred?.password };
}

export async function onContentMessage(msg, sender) {
  const tabId = sender.tab.id;
  if (msg.platform === 'journalx' && (msg.type === 'tracker:hello' || msg.type === 'tracker:capture')) return journalXMessage(msg, sender);
  switch (msg.type) {
    case 'tracker:elsevierCN': {
      const alive = guard();
      // Vue 跳转后 sender.url 仍是注入脚本时的地址，tab.url 才是当前页。
      if (sender.frameId || isWorkerTab(tabId) || !sender.url?.startsWith(ELSEVIER_CN) ||
          sender.tab.url?.split(/[?#]/)[0] !== ELSEVIER_CN_STATUS ||
          !await chrome.permissions.contains({ origins: [SITE_PERMISSION.elsevierCN] })) return { ok: false };
      const now = Date.now();
      if (msg.failed) {
        await setPlatformStatus('elsevierCN', { status: 'parse-error', lastRunAt: now });
        return { ok: false };
      }
      const item = elsevierCNItem(msg.detail);
      if (!item) return { ok: false };
      const changes = await applyResults([item], { firstRun: true, alive });
      await setPlatformStatus('elsevierCN', { status: 'ok', lastRunAt: now, lastOkAt: now });
      await notifyChanges(changes, alive);
      return { ok: true };
    }
    case 'tracker:ojs':
      return ojsMessage(msg, sender);
    case 'tracker:hello':
      return hello(msg, sender);
    case 'tracker:page':
      onWorkerPage(tabId, msg.page);
      return { ok: true };
    case 'tracker:attempt': {
      const w = getWorker(tabId);
      if (w?.platform === 'scholarone') {
        try {
          await assertScholarOneIdle(sender.url);
        } catch (e) {
          w.error = e;
          return { ok: false };
        }
      }
      return { ok: onWorkerAttempt(tabId, msg) };
    }
    case 'tracker:capture':
      return captureCredential(msg, sender);
    case 'tracker:orcidUse': {
      // 你在用 ORCID 登录投稿网站（点了「用 ORCID 登录」，或打开了给它登录的 orcid.org 页面）
      if (isWorkerTab(tabId)) return { ok: false };
      const key = msg.platform === 'orcid' ? orcidReturnOf(sender.url) : orcidKeyOf(msg.platform, sender.url);
      if (SESSION_SITES[key]?.connectFirst) {
        if (!(await getPlatformState(key)).connected) return { ok: false };
        if (msg.platform === key) await chrome.storage.session.remove(`capture:${tabId}`);
      }
      if (await ejpCredOff(key)) return { ok: false };
      if (key) await noteOrcidUse(key);
      return { ok: !!key };
    }
    case 'tracker:loginError':
      await settleCapture(tabId, sender.url, msg.platform, { loginError: true });
      return { ok: true };
    case 'tracker:webpage':
      return onWebPage(msg, sender);
    case 'tracker:s1tokens': {
      const site = s1SiteOf(sender.url);
      if (isWorkerTab(tabId) || sender.frameId || !site) return { ok: false };
      let alive = guard('scholarone');
      const at = Date.now();
      const pairs = authorTokenPairs(msg);
      if (!pairs?.length) return { ok: false };
      const pending = await pendingCapture(tabId);
      const settings = await getSettings();
      const watch = settings.captureLogins && !isPaused(settings, 'scholarone', site) &&
        !settings.pausedChecks.includes('scholarone');
      const page = watch && typeof msg.snapshot === 'string' && msg.snapshot.length < 8000000
        ? await extract('s1Page', msg.snapshot, sender.url).catch(() => null) : null;
      const verifiedPage = page?.kind === 'dashboard' && authorTokenPairs(page) && page.roleId === msg.roleId &&
        s1Session(page) && s1Session(page) === s1Session(msg);
      const identity = verifiedPage ? await authorIdentity(site, page, page.rows.some(r => r.id && r.status && r.title)) : null;
      const { removedAccounts = {}, 'state:scholarone': before = {} } = await chrome.storage.local.get(['removedAccounts', 'state:scholarone']);
      const user = page?.visitor?.userId;
      const blocked = await removedAuthor(before, site, identity, user, pending?.blocked, removedAccounts);
      if (!alive()) return { ok: false };
      let confirmed;
      if (pending?.platform === 'scholarone') {
        const mismatch = !await matchesAuthorLogin(before, site, identity, pending.username, user);
        if (blocked || !watch || mismatch || pending.site !== site) await chrome.storage.session.remove('capture:' + tabId);
        else if (verifiedPage) {
          confirmed = await settleCapture(tabId, sender.url, 'scholarone', { authorPage: true, pending });
          // 保存新凭据会使旧查询失效。
          if (confirmed) alive = guard('scholarone');
        }
      }
      if (blocked) return { ok: false };
      let added = false, owner, accepted = false;
      await updatePlatformState('scholarone', (st) => {
        if (!alive()) return st;
        const previous = st.tokens?.[site];
        if (previous?.observedAt > at) return st;
        added = !previous;
        const prev = st.authors?.[site]?.[previous?.accountId];
        const renamed = prev?.user && identity?.user && prev.user !== identity.user;
        const login = confirmed || (!renamed && !identityChanged(prev, identity) ? sameSessionLogin(previous, msg) : undefined);
        const complete = !!page?.authorEmail && !page.skippedQueue && page.queues.every(q => q.skip);
        const observed = observeAuthor(st, site, identity, login, { at, complete });
        const samePageSession = previous?.accountId && s1Session(previous) === s1Session(msg);
        const accountId = identity ? observed.owner?.accountId : (samePageSession && !confirmed ? previous.accountId : undefined);
        if (removedAccounts[accountId] || removedAccounts[observed.loginId]) return st;
        if (identity && accountId !== previous?.accountId) added = true;
        accepted = true;
        owner = observed.owner;
        st = observed.state;
        // 后台查询也会刷新 tokens[site].at，只有用户页上报才能决定同服最近使用的期刊。
        return { ...st, lastUserSite: { ...st.lastUserSite, [s1Server(site)]: site },
          tokens: { ...st.tokens, [site]: { pairs, roleId: msg.roleId, login, ...(accountId && { accountId, observedAt: at }), at } } };
      });
      if (!accepted || !alive()) return { ok: false };
      if (identity) await rememberS1Label(site, owner, page.visitor, alive).catch(() => {});
      if (identity && !page.skippedQueue) {
        // 不把当前队列当全刊成功。过期、未打开的队列和其他账号原有的稿件保持不变。
        const rows = page.rows.filter(r => r.id && r.status && r.title);
        if (rows.length) {
          const { platforms, items: stored } = await chrome.storage.local.get(['platforms', 'items']);
          const items = authorItems(site, page.journal || msg.journal || site, rows, owner);
          // 快照与已有状态冲突，只安排一次实时核验，不凭消息到达时间覆盖。
          if (items.some(it => stored?.[it.key] && stored[it.key].status !== it.status)) added = true;
          const changes = await applyResults(items, { firstRun: !platforms?.scholarone?.lastOkAt, alive, observedAt: at, passive: true });
          if (alive()) {
            await notifyChanges(changes, alive);
            await updateBadge();
          }
        }
      }
      if (!alive()) return { ok: false };
      await rememberS1Name(site, msg.journal);
      // 新期刊尽快安排查询，由适配器在请求前核对同服页面的当前角色。
      const verified = await handedTab(tabId, 'scholarone', site);
      if (verified) await forgetTabs(tabId);
      if (added || verified) await retrySoon('scholarone', 1);
      else await retrySoonIfStuck('scholarone', 15);
      return { ok: true };
    }
  }
  return null;
}

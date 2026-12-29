// mituan 投稿追踪 · 后台（service worker）
import { currentOwner } from './adapters/rex.js';
import { sameSessionLogin } from './adapters/scholarone.js';
import { emSignedIn } from './adapters/emsubmit.js';
import { cmsId, cmsItem } from './adapters/cmsworkshops.js';
import { EJP_FAMILIES, ejpFamily, ejpCredFamily, ejpJournal, ejpOff, connectEjp, disconnectEjp } from './lib/ejp.js';
import { pxpHome } from './adapters/aip.js';
import { FRONTIERS, ejpConnectHost, isMsubmit, esJournal, s1SiteOf, parseS1Site, PERMISSION, SITE_PERMISSION, SESSION_SITES, LOGIN_PERMISSION, platformOrigins, connectionOrigins, pxpSite, pxpNeedsGrant, pxpPattern, ORCID_PERMISSION, orcidKeyOf, orcidReturnOf, nestorJournal, emJournal, ameLoginJournal } from './lib/hosts.js';
import { NATURE_SPD, isNatureSpd, readNatureSites } from './lib/nature.js';
import { acsInTab } from './adapters/acs.js';
import { dashboardInTab } from './adapters/tandf.js';
import { openreviewProfile } from './adapters/openreview.js';
import { scienceSignedIn } from './adapters/science.js';
import { frontiersProjects } from './adapters/frontiers.js';
import { yiigleSignedIn } from './adapters/yiigle.js';
import { spieSignedIn } from './adapters/spie.js';
import { ijsSignedIn } from './adapters/ijs.js';
import { scholasticaUser } from './adapters/scholastica.js';
import scicloud from './adapters/scicloud.js';
import { originPattern } from './adapters/web.js';
import { classicJournalX, journalXSite } from './lib/journalx.js';
import { qinyunPage } from './lib/qinyun.js';
import { ojs2Route, ojsPage } from './lib/ojs.js';
import { siteOf } from './lib/scan.js';
import { classicPageCode, classicIdentityCode, emAccount } from './lib/em-login.js';
import { noteOrcidUse } from './lib/orcid.js';
import { extract } from './lib/dom.js';
import { credentialOriginOk, sleep, request, formWith } from './lib/http.js';
import { supportsOwners, setEmLogin } from './lib/accounts.js';
import { removeAccount, CRED_ID, getCredential, setCredential, removeCredential, credentialSummary, updateVault, clearVault } from './lib/vault.js';
import { saveTracking, trackingLines, trackingUrl } from './lib/tracking.js';
import { sealBackup, openBackup } from './lib/backup.js';
import { openPanel } from './ui/common.js';
import { serial, getSettings, saveSettings, getPlatformState, patchPlatformState, updatePlatformState, setPlatformStatus, applyResults, trackItem, markSeen, setManualEnd, deleteItems, updateItems, clearLocal, clearReviews, log } from './lib/store.js';
import { getWorker, isWorkerTab, onWorkerPage, onWorkerAttempt, closeAllWorkers, closeHandedTab, handedTab, forgetHanded } from './lib/worker.js';
import { stageOf, sameSubmission, duplicatePairs } from './lib/normalize.js';
import { L, B } from './lib/i18n.js';
import { platformEnabled, ADAPTERS, byId, credStamp, adapterOfCred, clearNoSession } from './lib/platforms.js';
import { uiState } from './lib/panel-state.js';
import { injectInto, injectIntoOpenTabs, injectOnActivation, syncScriptsOnEvent, granted, syncWebScripts, syncLoginScripts, syncCapture } from './lib/content-scripts.js';
import { migrate, collectBackup, restoreBackup } from './lib/restore.js';
import { syncLang, linkWeChat, cancelWeChatLink, updateBadge, forgetTabs, focusHandedTab, onNotificationClick } from './lib/notifications.js';
import { clearing, guard, beginClear, endClear, invalidate, enqueue, busy, queueStatus, runPlatform, runAll, runDue, tickMinutes, ensureAlarms, onAlarm, sessionStuck, retrySoonIfStuck, retrySoon, aipWaiting } from './lib/checks.js';
import { identifyEm, emSender, ejpCredOff, clearCaptures, clearPending, captureCredential, pendingCapture, settleCapture, rememberS1Name, retryOrcidUsers } from './lib/login-capture.js';
import { addWebSite, onWebPage, removeWebSite, setSiteFamily } from './lib/web-sites.js';

syncLang();
chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
// 没被接住的程序异常记进日志（带调用栈），诊断报告里能看到
const logCrash = (where, e) => log(B('程序异常', 'Crash'), `${where}: ${e?.message || e}`, 'error', e?.stack || String(e));
self.addEventListener('error', (e) => logCrash('background', e.error || e.message));
self.addEventListener('unhandledrejection', (e) => logCrash('background', e.reason));

// 每次 service worker 启动都检查：闹钟丢了就补上；上次被终止时没跑完的平台不再显示"查询中"
ensureAlarms();
chrome.storage.local.get('platforms').then(async ({ platforms = {} }) => {
  for (const [id, p] of Object.entries(platforms)) if (p.running && !busy().includes(id)) await setPlatformStatus(id, { running: false });
});

/** 工具栏图标的提示里带上版本号；开发版另外标出来，和商店版同时装着时分得清。和扩展名称一样跟随浏览器语言。 */
function setActionTitle() {
  const m = chrome.runtime.getManifest();
  return chrome.action.setTitle({ title: `${chrome.i18n.getMessage('actionTitle')} ${m.version}${m.update_url ? '' : chrome.i18n.getMessage('devSuffix')}` });
}

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  // 第一次安装：马上打开追踪面板告诉用户装好了、下一步做什么（更新、重新加载时不打开）
  if (reason === 'install') openPanel('#welcome').catch(() => {});
  if (reason === 'update') await migrate();
  await setActionTitle();
  await ensureAlarms();
  await syncScriptsOnEvent();
  await updateBadge();
  await injectIntoOpenTabs();
  // 安装前已打开的稿件页当作刚打开，页面脚本负责上报的除外
  for (const tab of await chrome.tabs.query({})) {
    const id = sessionPageOf(tab.url);
    if (id) await sessionPage(id, tab).catch(() => {});
  }
  chrome.alarms.create('installed', { delayInMinutes: 0.5 });
});

chrome.tabs.onActivated.addListener(injectOnActivation);
chrome.runtime.onStartup.addListener(async () => {
  await setActionTitle();
  await ensureAlarms();
  await syncScriptsOnEvent();
  await forgetTabs();
  chrome.alarms.create('startup', { delayInMinutes: 0.5 });
});

// 关闭整个窗口时，每个标签页也会分别触发 onRemoved。
chrome.tabs.onRemoved.addListener(forgetTabs);
chrome.alarms.onAlarm.addListener(onAlarm);
chrome.notifications.onClicked.addListener(onNotificationClick);
// 扩展更新、后台重启后也核对会话内的原标签页，不能用持久化的旧编号操作标签页。
forgetTabs();
// ───────────────────────── 页面脚本的消息 ─────────────────────────

async function emHello(msg, sender, w) {
  const code = emSender(sender);
  if (!code) return null;
  const tabId = sender.tab.id;
  const identity = !!classicIdentityCode(sender.url);
  const id = emAccount(code, identity);
  if (w) {
    if (w.platform !== 'web' || w.site !== code || !w.alive()) return null;
    if (!identity && msg.authorPage && !msg.loginForm && !msg.loginError) onWorkerPage(tabId, { kind: 'author' });
    if (msg.loginError && w.attempts) onWorkerAttempt(tabId, { error: 'Sign-in failed' });
    if (!identity && !msg.loginForm && !msg.challenge) return null;
    const base = { role: 'worker', platform: 'web', site: code };
    if (!w.credId) return base;
    if (id !== w.credId || !credentialOriginOk(id, sender.url, code) || (!identity && msg.emIdentity !== false)) return null;
    const cred = w.credential || await getCredential(id, false);
    if (!cred || cred.rejected || !w.alive() || getWorker(tabId) !== w) return null;
    return { ...base, username: cred.username, password: cred.password };
  }
  const page = (await getPlatformState('web')).pages?.['editorialmanager.com/' + code];
  if (classicPageCode(page) !== code) return null;
  if (msg.loginForm) await setEmLogin(page.site, null);
  if (!identity) {
    await settleCapture(tabId, sender.url, 'em', msg);
    if (msg.authorPage && page.status === 'expired') retrySoon('web', 1);
    if (typeof msg.emIdentity !== 'boolean') return null;
    await identifyEm(page, msg.emIdentity);
    if (msg.emIdentity) return null; // 统一账号只在 Identity 表单记
  } else if (await identifyEm(page, page.emIdentity) !== 'emsubmit') return null;
  return { role: 'normal', capture: (await getSettings()).captureLogins };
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
    if (!msg.loginForm || msg.loginError || w.attempts || sender.url !== 'https://' + site + '/authorLogOn.action') return;
    return { role: 'worker', username: w.credential.username, password: w.credential.password };
  }
  if (msg.type === 'tracker:capture') {
    if (!/\/(?:authorLogOn|Login)\.action(?:;|$)/.test(new URL(sender.url).pathname)) return;
    return stageWebLogin(tabId, id, msg);
  }
  // 回到本刊登录表单就丢弃暂存值，避免以后打开作者桌面误记上次输错的密码。
  if (author || msg.loginForm || msg.loginError) await settleCapture(tabId, sender.url, id, { loginError: !author });
  if (author && page.status === 'expired') retrySoon('web', 1);
  if (msg.loginForm) return { role: 'normal', capture: (await getSettings()).captureLogins };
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
  const site = route ? route.site : u.host + u.pathname.replace(path, '');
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

async function onContentMessage(msg, sender) {
  const tabId = sender.tab?.id;
  if (msg.platform === 'journalx' && (msg.type === 'tracker:hello' || msg.type === 'tracker:capture')) return journalXMessage(msg, sender);
  switch (msg.type) {
    case 'tracker:ojs':
      return ojsMessage(msg, sender);
    case 'tracker:hello': {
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
      if (!w) {
        if (msg.platform === 'easychair') {
          if (!(await getPlatformState('easychair')).connected) return null;
          // 登录后可能回到任意页面。页面脚本必须看见退出入口或已登录提示。
          if (msg.signedIn && !msg.loginForm && !msg.loginError) await retrySoonIfStuck('easychair', 1, sender.tab);
          else if (!msg.loginForm && !msg.loginError) return null;
        }
        if (['inderscience', 'editorialsystem', 'peerj', 'dove', 'optica'].includes(msg.platform)) {
          const state = await getPlatformState(msg.platform);
          if (!site.pages.test(sender.url) || !state.connected) return null;
          if (['dove', 'peerj', 'optica'].includes(msg.platform) && sender.frameId) return null;
          if (msg.platform === 'editorialsystem' && (sender.frameId || !Object.hasOwn(state.sites || {}, esJournal(sender.url)))) return null;
          // 登录后仍可能有隐藏的登录表单。只在页面确认登录后才保存并重查。
          if (msg.authorPage) await retrySoonIfStuck(msg.platform, 1, sender.tab);
          else if (!msg.loginForm && !msg.loginError) return null;
        }
        if (msg.platform === 'science' || msg.platform === 'ijs' || msg.platform === 'scholastica') {
          const state = await getPlatformState(msg.platform);
          if (state.off || (!site.autoConnect && !state.connected)) return null;
          // 仅标签页切换路由后，由本站接口确认登录。
          return { role: 'normal', capture: (await getSettings()).captureLogins };
        }
        if (msg.platform === 'nestor') {
          if (!(await getPlatformState('nestor')).connected) return null;
          // 验证页也可能沿用看板地址，只有看到作者列表才确认手动登录。
          if (SESSION_SITES.nestor.pages.test(sender.url) && !msg.authorPage) return null;
          if (msg.authorPage && SESSION_SITES.nestor.pages.test(sender.url)) {
            const journal = nestorJournal(sender.url);
            if (journal) await updatePlatformState('nestor', (st) => st.connected ? { ...st, journal } : st);
            await retrySoonIfStuck('nestor', 1, sender.tab);
          }
        }
        if (!msg.loginForm && !msg.loginError) {
          if (msg.platform === 'aip' && !msg.signedIn) return null;
          if (msg.platform === 'tcct' && !msg.authorPage) return null;
          if (msg.platform === 'rex' && !await currentOwner(request)) return null;
        }
        const login = await settleCapture(tabId, sender.url, msg.platform, msg);
        if (login && msg.platform === 'rex' && sender.url.startsWith('https://ieee.submission.researchexchange.com/'))
          await rememberLogin(await currentOwner(request, login));
        if (msg.platform === 'scholarone' && login) await chrome.storage.session.set({ ['s1Login:' + tabId]: { login, site: s1SiteOf(sender.url), at: Date.now() } });
        if (!msg.loginForm && !msg.loginError) await noticeSession({ ...sender.tab, url: sender.url });
        return { role: 'normal', capture: (await getSettings()).captureLogins };
      }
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
    case 'tracker:page':
      onWorkerPage(tabId, msg.page);
      return { ok: true };
    case 'tracker:attempt':
      return { ok: onWorkerAttempt(tabId, msg) };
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
      if (isWorkerTab(tabId) || !site || !msg.roleId) return { ok: false };
      // 手动打开审稿人页也有 Author 链接，但当前表单不属于作者看板。
      if (msg.pairs.some(([key, value]) => key === 'CURRENT_PAGE' && value === 'REVIEWER_VIEW_MANUSCRIPTS')) return { ok: false };
      const key = 's1Login:' + tabId;
      const recent = (await chrome.storage.session.get(key))[key];
      await chrome.storage.session.remove(key);
      const confirmed = recent?.site === site && Date.now() - recent.at < 60000 ? recent.login : undefined;
      let added = false;
      await updatePlatformState('scholarone', (st) => {
        const previous = st.tokens?.[site];
        added = !previous;
        const login = confirmed || sameSessionLogin(previous, msg);
        return { ...st, tokens: { ...st.tokens, [site]: { pairs: msg.pairs, roleId: msg.roleId, login, at: Date.now() } } };
      });
      await rememberS1Name(site, msg.journal);
      // 新期刊马上查（用这个页面的令牌，不会登出你）
      if (added) await retrySoon('scholarone', 1);
      else await retrySoonIfStuck('scholarone', 15);
      return { ok: true };
    }
  }
  return null;
}

chrome.tabs.onRemoved.addListener((tabId) => chrome.storage.session.remove([`capture:${tabId}`, 's1Login:' + tabId]));

/** 你在已登录的页面上（ReX 看板、TCCT 作者工作区）时，说明浏览器里又有会话了，下一轮可以再试。 */
async function noticeSession(tab) {
  if (!tab?.url) return;
  // eJP 由页面脚本确认有作者区或退出入口后才来这里
  if (SESSION_SITES.aip.pages.test(tab.url)) return sessionPage('aip', tab);
  const u = new URL(tab.url);
  const id =
    u.host === 'ieee.submission.researchexchange.com' && u.pathname.startsWith('/submission') ? 'rex'
    : u.host === 'cms.amss.ac.cn' && u.pathname.endsWith('/author.php') ? 'tcct'
    : null;
  if (!id) return;
  await clearNoSession(id);
  await retrySoonIfStuck(id, 1, tab);
}

/**
 * 连接使用网站会话的平台（在账号页点「连接」，或你打开了登录后的稿件页）。
 * tabs：AIP 要加进来的期刊页面，或自动连接时已确认登录的作者页。还没连接、加了新期刊或你手动连接时马上查询；返回是否开始查询。
 */
async function connectSession(id, tabs, reason, { manual = false, code, pending } = {}) {
  const family = id === 'aip' && (tabs.length ? ejpFamily(pxpSite(tabs[0].url)) : 'aip');
  let was = false;
  let skipped = false;
  let added = false;
  // 你断开过的（off）只有你手动连接才连回去；判断和写入在同一次更新里
  await updatePlatformState(id, (st) => {
    was = !!st.connected;
    skipped = !manual && (st.off || (family && ejpOff(st).includes(family)));
    if (family && !skipped) return connectEjp(st, family);
    if (code && !skipped && !st.sites?.[code]) {
      added = true;
      st = { ...st, sites: { ...st.sites, [code]: { journal: code.toUpperCase() } } };
    }
    return skipped ? st : { ...st, connected: true, off: false };
  });
  if (skipped) return false;
  if (id === 'aip') {
    for (const t of tabs) if (await addAipSite(t.url || '', t.title, manual)) added = true;
  } else if (!manual) {
    // 连接成功后再记首次登录的账号。保存会作废在途查询，须在首次查询前完成。
    await settleCapture(tabs[0].id, tabs[0].url, id, { pending });
  }
  const checking = await platformEnabled(id) && (!was || added || manual);
  if (checking && reason) enqueue(id, { reason, family, sites: family && tabs.length ? tabs.map((t) => pxpSite(t.url)) : undefined });
  return checking;
}

/** 把网址所在的 AIP 期刊加进要查询的期刊。是新期刊时返回 true；没连接时不加（断开时可能正好有页面在加载）。 */
async function addAipSite(url, title, manual) {
  const site = pxpSite(url);
  if (!site || !await chrome.permissions.contains({ origins: [pxpPattern(site)] })) return false;
  const journal = new URL(url).searchParams.get('form_type') === 'home' && ejpJournal(title);
  let added = false;
  await updatePlatformState('aip', (cur) => {
    if (!cur.connected || ejpOff(cur).includes(ejpFamily(site)) || cur.sites?.[site]) return cur;
    added = true;
    return { ...cur, sites: { ...cur.sites, [site]: { journal: journal || site, addedAt: Date.now() } } };
  });
  if (added && pxpNeedsGrant(site)) await syncLoginScripts({ background: !manual });
  return added;
}

async function disconnectJournals(family, alive) {
  if (!EJP_FAMILIES.includes(family)) return { ok: false };
  invalidate('aip');
  const close = [];
  // 账号、期刊和稿件在同一写队列里删除，已在途的查询不能把它们写回来。
  await updateVault(async (v, patch) => {
    const { items = {}, platforms = {}, 'state:aip': st = {} } = await chrome.storage.local.get(['items', 'platforms', 'state:aip']);
    const next = disconnectEjp(st, family, v.creds || {}, items);
    const prev = platforms.aip || {};
    const rest = Object.values(next.sites);
    const tabId = rest.find((s) => s.check?.tabId)?.check.tabId;
    for (const [site, s] of Object.entries(st.sites || {})) {
      if (ejpFamily(site) === family && s.check?.tabId) close.push(s.check.tabId);
    }
    platforms.aip = { ...prev, running: false, status: rest.length ? 'ok' : 'disabled', message: null,
      count: rest.reduce((n, s) => n + (s.count || 0), 0), tabId: tabId || null,
      lastOkAt: Math.max(0, ...rest.map((s) => s.okAt || 0)) || null, lastRunAt: null };
    Object.assign(patch, { 'state:aip': next, platforms, items });
  }, { alive });
  invalidate('aip');
  for (const id of close) closeHandedTab(id);
  await clearCaptures(c => (c.platform === 'aip' && ejpFamily(c.site) === family) ||
    (c.orcid && ejpCredFamily(c.orcid) === family));
  await syncLoginScripts();
  await updateBadge();
  return { ok: true };
}

// 总页不是期刊登录页。按分刊检查权限，一批新期刊只排一次查询，未授权的留给弹窗一次申请。
async function noticeNatureSpd(tabId, manual = false) {
  const alive = guard();
  if (isWorkerTab(tabId)) return null;
  const [frame] = await chrome.scripting.executeScript({ target: { tabId }, func: readNatureSites, args: [NATURE_SPD] }).catch(() => []);
  const sites = frame?.result;
  if (!sites?.length) return null;
  const st = await getPlatformState('aip');
  const patterns = [new URL(NATURE_SPD).origin + '/*', ...sites.map(pxpPattern)];
  const allowed = await granted(patterns);
  const origins = patterns.filter((o) => !allowed.includes(o));
  const journals = sites.filter((site) => allowed.includes(pxpPattern(site)));
  if (!alive()) return null;
  if (!manual && ejpOff(st).includes('springer-nature')) return { off: true, origins };
  if (journals.length && (manual || !st.connected || journals.some((site) => !st.sites?.[site]))) {
    const tabs = journals.map((site) => ({ url: pxpHome(site) }));
    await connectSession('aip', tabs, '打开了 Nature 跨刊账户页', { manual });
  } else {
    for (const site of journals) if (aipWaiting(st, site)) retrySoon('aip:' + site, 1);
  }
  return { origins };
}

// ACS 回跳时可能先显示看板，随后才换好会话。手动接管的标签页短暂重试 users/me，
// 成功才确认登录并直接排队。SPA 路由和加载完成事件可能指向同一次登录。
const checkingAcs = new Set();
async function noticeAcsDashboard(tabId, tab) {
  const alive = guard();
  const handed = async () => {
    const { platforms } = await chrome.storage.local.get('platforms');
    const p = platforms?.acs;
    if (p?.status !== 'need-human' || p.tabId !== tabId) return false;
    // ACS 从登录站回跳到看板会换域，仍须是交接的原标签页。
    const { handed = {} } = await chrome.storage.session.get('handed');
    return handed[tabId]?.platform === 'acs';
  };
  // 接管的标签页只要路由已切到看板就可以开始确认，不依赖后续的 complete。
  if (tab.status !== 'complete' && !(await handed())) return;
  if (checkingAcs.has(tabId) || isWorkerTab(tabId)) return;
  checkingAcs.add(tabId);
  try {
    const pending = await pendingCapture(tabId);
    const deadline = Date.now() + 15000;
    for (const delay of [0, 1000, 2000, 4000, 6000]) {
      if (delay) await sleep(delay);
      if (!alive() || !(await getPlatformState('acs')).connected) return;
      if (delay && (Date.now() > deadline || !(await handed()))) return;
      const page = await acsInTab(tabId, true).catch(() => null);
      if (page?.kind === 'signed-in') {
        if (!alive() || !(await getPlatformState('acs')).connected) return;
        await settleCapture(tabId, tab.url, 'acs', { pending });
        if (!(await handed())) return retrySoonIfStuck('acs', 1, tab);
        // 保存手动捕获的账号也可能设过一分钟后的重查，合并成一次。
        await forgetHanded(tabId);
        await chrome.alarms.clear('soon:acs');
        if (!busy().includes('acs')) enqueue('acs', { reason: '完成登录验证' });
        return;
      }
      if (page?.kind === 'verification' || Date.now() >= deadline || !(await handed())) return;
    }
  } finally {
    checkingAcs.delete(tabId);
  }
}

// 识别登录后的稿件页。由页面脚本报告的见 noticeSession。
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (clearing) return;
  const worker = getWorker(tabId);
  if (worker) {
    // 没有可选权限时浏览器不提供 tab.url。已授权时也只注入当前工作标签页。
    if (info.status === 'complete' && worker.platform === 'aip' && ejpConnectHost(tab.url)) await injectInto(tabId);
    return;
  }
  if ((info.status === 'complete' || info.url) && SESSION_SITES.ijs.pages.test(tab.url)) return sessionPage('ijs', tab);
  if (info.url && tab.status === 'complete' && SESSION_SITES.yiigle.pages.test(tab.url))
    return sessionPage('yiigle', tab);
  if ((info.status === 'complete' || (info.url && tab.status === 'complete')) && SESSION_SITES.emsubmit.pages.test(tab.url))
    return sessionPage('emsubmit', tab);
  if ((info.status === 'complete' || info.url) && SESSION_SITES.acs.pages.test(tab.url || '')) return noticeAcsDashboard(tabId, tab);
  if ((info.status === 'complete' || info.url) && SESSION_SITES.spie.pages.test(tab.url)) {
    if (!(await getPlatformState('spie')).connected) return;
    const pending = await pendingCapture(tabId);
    const capturing = pending?.platform === 'spie';
    if (!capturing && !await sessionStuck('spie')) return;
    if (await spieSignedIn(tabId, capturing ? pending.username : undefined)) {
      if (capturing) await settleCapture(tabId, tab.url, 'spie', { pending });
      await retrySoonIfStuck('spie', 1, tab);
    }
    return;
  }
  // OpenReview 也会在同一页切换路由。首页允许匿名打开，必须确认已拿到登录档案才记账号。
  if ((info.status === 'complete' || (info.url && tab.status === 'complete')) && /^https:\/\/openreview\.net\//.test(tab.url || '')) {
    if (!(await getPlatformState('openreview')).connected) return;
    if (credentialOriginOk('openreview', tab.url)) return injectInto(tabId);
    const pending = await pendingCapture(tabId);
    if (SESSION_SITES.openreview.pages.test(tab.url) && await openreviewProfile().catch(() => null)) {
      await settleCapture(tabId, tab.url, 'openreview', { pending });
      await retrySoonIfStuck('openreview', 1, tab);
    }
    return;
  }
  if ((info.status === 'complete' || info.url) && SESSION_SITES.science.pages.test(tab.url)) {
    if (!(await getPlatformState('science')).connected) return;
    const pending = await pendingCapture(tabId);
    if (pending?.platform !== 'science' && !await sessionStuck('science')) return;
    if (await scienceSignedIn(request, pending?.username).catch(() => false)) {
      if ((await pendingCapture(tabId))?.at !== pending?.at) return;
      await settleCapture(tabId, tab.url, 'science', { pending });
      await retrySoonIfStuck('science', 1, tab);
    }
    return;
  }
  if (info.status === 'complete' || (info.url && tab.status === 'complete')) {
    if (SESSION_SITES.oae.pages.test(tab.url)) return sessionPage('oae', tab);
    if (SESSION_SITES.scholastica.pages.test(tab.url)) return sessionPage('scholastica', tab);
    const id = Object.keys(FRONTIERS).find((k) => SESSION_SITES[k].pages.test(tab.url));
    if (id) return sessionPage(id, tab);
  }
  if (info.status !== 'complete') return;
  if (isNatureSpd(tab.url)) return noticeNatureSpd(tabId);
  // JournalX3 和勤云不注入页面脚本。本人重新登录回到作者中心时，过期的这本刊尽快重查。
  const path = tab.url?.split(/[?#]/)[0];
  const desk = path?.endsWith('/userInfo/common/userMain') ? path : qinyunPage(tab.url)?.home;
  if (desk) {
    const page = (await getPlatformState('web')).pages?.[siteOf(desk)];
    if (page?.status === 'expired' && page.url === desk && await chrome.permissions.contains({ origins: [originPattern(desk)] })) retrySoon('web', 1);
  }
  // 未登录也会先到看板外壳。等本人标签页出现列表后再确认这次手动登录。
  if (SESSION_SITES.tandf.pages.test(tab.url || '')) {
    if (!(await getPlatformState('tandf')).connected) return;
    const pending = await pendingCapture(tabId);
    const page = await dashboardInTab(tabId).catch(() => null);
    if (page?.kind === 'ready' || page?.kind === 'empty') {
      await settleCapture(tabId, tab.url, 'tandf', { pending });
      await retrySoonIfStuck('tandf', 1, tab);
    }
    return;
  }
  const id = sessionPageOf(tab.url);
  if (!id) return;
  await sessionPage(id, tab);
});

/** 从网址识别可自动连接的稿件页，跳过由页面脚本报告的平台。 */
const sessionPageOf = (url = '') => Object.keys(SESSION_SITES).find((k) => {
  const site = SESSION_SITES[k];
  return !site.reportedByScript && (!site.connectFirst || site.autoConnect) && site.pages.test(url);
});

// 这些平台的登录脚本只在统一登录站运行。作者站即使留在看板网址，也可能只显示验证中转页。
// 只带回布尔值。Wiley 的看板是 SPA，使用同源会话接口。
async function signedDashboard(id, expected) {
  if (location.href !== expected || /^Just a moment/i.test(document.title) ||
      document.querySelector('#challenge-form, .cf-turnstile, iframe[src*="challenges.cloudflare.com"], input[type=password]')) return false;
  if (id === 'edas') return /\bEDAS \(\d+ - /.test(document.title) && !!document.querySelector('a[href="logout.php"], a[href="/logout.php"]');
  if (id === 'oae') {
    // Vue 路由先切换，未登录也会短暂停在列表网址。等作者菜单和分页控件出现。
    for (let i = 0; i < 20 && location.href === expected; i++) {
      if (document.querySelector('a[href="/author_manuscript"]') && document.querySelector('.el-pagination')) return true;
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    return false;
  }
  if (id === 'mdpi') return !!document.querySelector('a[href*="/user/logout"]') ||
    [...document.scripts].some((s) => /susy_csrf_token:\s*'[^']+'/.test(s.textContent));
  if (id === 'snapp') return !!document.querySelector('.c-submissions-list, ul.c-research-content-card-list, [data-test="empty-state-message-heading"], a[href*="/logout"]') ||
    /current status/i.test(document.body.innerText);
  if (id === 'ame') return !!document.querySelector('table.listing td.submission-id') ||
    /^No Submissions$/i.test(document.querySelector('table.listing td.nodata')?.textContent.trim());
  if (id === 'wiley' && location.origin === 'https://authors.wiley.com') {
    const r = await fetch('/dashboard/api/v1/auth/session', { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000) });
    return r.ok && (await r.json()).isAuthenticated === true;
  }
  return false;
}

// 打开了登录后的页面，说明你在用它：没连接的自动连上（你断开过的除外），新的 AIP、SIAM 期刊加进来，马上查询；
// 已连接、而平台还停在「登录已过期」或「被拦截」时（AIP：打开的正是登录过期的那本期刊），一分钟后再查一次
async function sessionPage(id, tab) {
  const alive = guard();
  const st = await getPlatformState(id);
  if (st.off || (id === 'aip' && ejpOff(st).includes(ejpFamily(pxpSite(tab.url))))) return;
  if (!st.connected && id === 'ijs' && !/#\/v2\/home\/submitted\/?(?:\?|$)/.test(tab.url)) return;
  const code = SESSION_SITES[id].journalFromPage?.(tab.url);
  const frontier = Object.hasOwn(FRONTIERS, id);
  if (frontier && !st.connected && !SESSION_SITES[id].autoConnect) return;
  const needsGrant = code || ['scholastica', 'oae', 'edas', 'yiigle', 'emsubmit'].includes(id) || (!st.connected && (frontier || id === 'ijs'));
  if (needsGrant && !await chrome.permissions.contains({ origins: platformOrigins(id) })) return;
  const pending = id !== 'aip' && CRED_ID.test(id) ? await pendingCapture(tab.id) : null;
  if (id === 'ijs' || id === 'scholastica') {
    const capturing = pending?.platform === id;
    if (st.connected && !capturing && !await sessionStuck(id)) return;
    const signedIn = id === 'ijs' ? ijsSignedIn : scholasticaUser;
    if (!await signedIn(request, capturing ? pending.username : undefined).catch(() => false)
        || (await pendingCapture(tab.id))?.at !== pending?.at) return;
  }
  if (frontier) {
    // 官网也有普通文章页。已连接时只在本标签页有待确认的账号，或平台在等登录时查询。
    if (st.connected && pending?.platform !== id && pending?.orcid !== id && !await sessionStuck(id)) return;
    if (!await frontiersProjects(request, id).catch(() => null)) return;
  }
  if (id === 'yiigle') {
    if (!await yiigleSignedIn(tab) || !alive()) return;
    const journal = SESSION_SITES[id].journalOf(tab.url);
    await updatePlatformState(id, cur => cur.off ? cur : { ...cur, journal });
  }
  if (id === 'emsubmit') {
    const journal = emJournal(tab.url);
    if (!journal) return;
    if (!await emSignedIn(request, journal).catch(() => false) || !alive()) return;
    await updatePlatformState(id, (cur) => cur.off ? cur : { ...cur, journal });
  }
  if (['mdpi', 'snapp', 'wiley', 'ame', 'oae', 'edas'].includes(id)) {
    const [frame] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: signedDashboard, args: [id, tab.url] }).catch(() => []);
    if (!frame?.result) return;
  }
  if (!alive()) return;
  if (!st.connected || (code && !st.sites?.[code]) || (id === 'aip' && !st.sites?.[pxpSite(tab.url)])) {
    await connectSession(id, [tab], `打开了 ${SESSION_SITES[id].name} 的页面`, { code, pending });
    return;
  }
  if (id === 'aip') {
    if (aipWaiting(st, pxpSite(tab.url))) {
      const site = pxpSite(tab.url);
      // 本人已经在交接的标签页完成登录。之后若后台仍被拦，允许重新由工作标签页读取。
      if (await handedTab(tab.id, id, site)) await forgetHanded(tab.id);
      retrySoon('aip:' + site, 1);
    }
  } else {
    await settleCapture(tab.id, tab.url, id, { pending });
    if (code && st.expired?.includes(code)) return retrySoon(id, 1);
    await retrySoonIfStuck(id, 1, tab);
  }
}

/** 把 ScholarOne 站点加进要查询的列表。 */
const addS1Site = (site) => saveSettings((s) => (s.scholaroneSites.includes(site) ? {} : { scholaroneSites: [...s.scholaroneSites, site] }));

// 手动登录 ReX 后记住稳定用户编号与登录名的对应关系。
async function rememberLogin(owner) {
  if (!owner?.loginId) return;
  await serial(async () => {
    const { accountLinks = {} } = await chrome.storage.local.get('accountLinks');
    accountLinks[owner.accountId] = owner;
    await chrome.storage.local.set({ accountLinks });
  });
}

chrome.permissions.onAdded.addListener(async (p) => {
  await syncScriptsOnEvent();
  const origins = p.origins || [];
  // 刚允许访问的平台（或它的登录页，例如 auth.mdpi.com）：已经在用的马上查一次
  const own = Object.keys(SITE_PERMISSION).map((id) => [id, platformOrigins(id)]);
  for (const [id, patterns] of own) if (patterns.some((x) => origins.includes(x)) && await platformEnabled(id)) enqueue(id, { reason: '允许访问后' });
  if (origins.some((o) => /manuscriptcentral\.com/.test(o))) enqueue('scholarone', { reason: '允许访问后' });
  if (origins.includes(ORCID_PERMISSION)) await retryOrcidUsers();
  const known = [...own.flatMap(([, patterns]) => patterns), ORCID_PERMISSION];
  if (origins.some((o) => !/manuscriptcentral\.com/.test(o) && !known.includes(o)) && await platformEnabled('web')) enqueue('web', { reason: '允许后台更新' });
});
chrome.permissions.onRemoved.addListener(syncScriptsOnEvent);

// ───────────────────────── 追踪面板与弹窗的消息 ─────────────────────────

async function onUiMessage(msg) {
  const alive = guard();
  switch (msg.type) {
    case 'ui:openPanel':
      await openPanel(msg.hash);
      return { ok: true };
    case 'ui:state':
      return { ...await uiState(), ...queueStatus() };
    case 'ui:crash':
      return logCrash(String(msg.where).slice(0, 40), { message: String(msg.message).slice(0, 300), stack: String(msg.stack || '') });
    case 'ui:refresh':
      if (msg.id) enqueue(msg.id, { reason: '手动', family: msg.family });
      else runAll('手动');
      return { ok: true };
    case 'ui:saveCred': {
      const id = String(msg.id || '');
      if (!CRED_ID.test(id) || !msg.username?.trim() || !msg.password) return { ok: false, error: L('参数不完整', 'Incomplete parameters') };
      if (id === 'orcid') {
        await setCredential(id, msg.username.trim(), msg.password, 'manual');
        await syncLoginScripts();
        await log(B('账号', 'Account'), B('已保存 ORCID 账号', 'Saved the ORCID account'));
        await retryOrcidUsers();
        return { ok: true };
      }
      if (msg.emSite || id.startsWith('em:')) {
        const site = msg.emSite || 'editorialmanager.com/' + id.slice(3);
        const page = (await getPlatformState('web')).pages?.[site];
        if (!page || await identifyEm(page) !== id || !alive()) return { ok: false };
        invalidate('web');
        if (id === 'emsubmit') invalidate('emsubmit');
        await setCredential(id, msg.username.trim(), msg.password, 'manual');
        enqueue('web', { reason: '保存账号后验证' });
        return { ok: true };
      }
      if (id === 'emsubmit') invalidate('web');
      if (id.startsWith('aip:') && await ejpCredOff(id)) return { ok: false };
      // 正在用旧密码查的那次作废：它被拒时不能把新密码记成「被拒」
      invalidate(adapterOfCred(id));
      await setCredential(id, msg.username.trim(), msg.password, 'manual');
      // Wiley、MDPI、AIP：填了账号就算连接上了；刚允许的登录页先注入页面脚本，再去查
      if (SESSION_SITES[id] && (await chrome.permissions.contains({ origins: connectionOrigins(id) }))) {
        await syncLoginScripts();
        if (id === 'aip') await connectSession(id, await chrome.tabs.query({ url: PERMISSION.aip }), null, { manual: true });
        else await patchPlatformState(id, { connected: true, off: false });
      }
      await log(B('账号', 'Account'), B(`已保存 ${id} 的账号`, `Saved ${id} account`));
      // 单个期刊的账号：把站点加进查询列表，否则没被自动发现的站点（例如 mc03 上的 JAS）永远不会被查询
      const site = /^scholarone:(.+)$/.exec(id)?.[1];
      if (site) await addS1Site(site);
      const adapterId = adapterOfCred(id);
      await clearNoSession(adapterId);
      enqueue(adapterId, { reason: '保存账号后验证', family: ejpCredFamily(id) });
      if (adapterId === 'rex') enqueue('scholarone', { reason: '保存账号后验证' });
      return { ok: true };
    }
    case 'ui:deleteCred': {
      const id = String(msg.id);
      if (!CRED_ID.test(id)) return { ok: false };
      // 多账号由 removeAccount 按登录名阻止回写，不影响该平台其他账号。
      const pid = adapterOfCred(id);
      invalidate(pid);
      if (id === 'emsubmit') invalidate('web');
      if (!supportsOwners(id)) await clearPending(id);
      else if (id === 'emsubmit' || id.startsWith('em:')) await clearCaptures(c => c.emSite && (c.credential || 'emsubmit') === id);
      if (id === 'orcid') {
        await removeCredential(id);
        await log(B('账号', 'Account'), B('已删除 ORCID 账号', 'Removed the ORCID account'));
        return { ok: true };
      }
      if (supportsOwners(id)) {
        if (!await removeAccount(id, msg.savedAt, msg.removePapers !== false, msg.accountId)) return { ok: false };
        if (pid === 'scholarone') await serial(() => clearReviews(id === pid ? pid : [id.slice(11).toLowerCase()]));
      } else await removeCredential(id);
      await log(B('账号', 'Account'), B(`已删除 ${id} 的账号`, `Removed ${id} account`));
      // 删掉了这个平台的最后一个账号、又不是靠连接查询的平台：当作不再用它，以后缺账号时不再提醒（见 runPlatform）
      if (!SESSION_SITES[pid] && !credStamp(byId[pid], (await credentialSummary()).creds)) await setPlatformStatus(pid, { lastOkAt: null });
      enqueue(pid, { reason: '删除账号后更新状态', family: ejpCredFamily(id) });
      return { ok: true };
    }
    case 'ui:linkWeChat':
      return linkWeChat(msg.key, alive);
    case 'ui:saveSettings': {
      const patch = msg.patch || {};
      if (patch.push) await cancelWeChatLink();
      const next = await saveSettings((s) => ({
        ...patch,
        ...(patch.push && { push: { ...s.push, ...patch.push } }),
        ...(patch.phones && { phones: { ...s.phones, ...patch.phones } }),
      }));
      return { ok: true, settings: next };
    }
    case 'ui:trackItem':
      return { ok: await trackItem(msg.key, msg.restore === true) };
    case 'ui:manualEnd':
      return { ok: await setManualEnd(msg) };
    case 'ui:unlink': {
      // 「不是同一篇」：这篇旧稿件不再和 msg.other（新稿件的 workId）关联。同一篇稿件在别的来源的记录也记上
      const other = String(msg.other || '').slice(0, 300);
      if (!other) return { ok: false };
      await updateItems((all) => {
        const old = all[msg.key];
        if (!old) return;
        const pairs = duplicatePairs(Object.values(all));
        for (const [k, it] of Object.entries(all)) {
          if (k === msg.key || ((old.manuscriptId || old.platform === 'emsubmit') && sameSubmission(it, old, pairs))) it.unlinked = [...new Set([...(it.unlinked || []), other])];
        }
      });
      return { ok: true };
    }
    case 'ui:getIds':
      return trackingLines(msg.kind);
    case 'ui:setElsevier':
    case 'ui:setIds': {
      const kind = msg.type === 'ui:setElsevier' ? 'elsevier' : msg.kind;
      const current = guard(kind);
      const result = await saveTracking(kind, msg, { alive, invalidate });
      // 结果页没有可重放的私人链接。先保存弹窗已读到的这篇，后台查询失败也能看到本次状态。
      if (result.ok && kind === 'cmsworkshops' && msg.append && msg.row)
        await applyResults([cmsItem(cmsId(msg.text), msg.row)], { firstRun: true, alive: current });
      if (alive() && result.ok) enqueue(kind, { reason: '更新追踪列表' });
      return result;
    }
    case 'ui:openTracked': {
      const it = (await chrome.storage.local.get('items')).items?.[msg.key];
      const url = await trackingUrl(it);
      if (!url || !alive()) return { ok: false };
      await chrome.tabs.create({ url });
      return { ok: true };
    }
    case 'ui:session': {
      // 连接前确认网站访问权限。断开后不再查询，删掉它的稿件。
      const id = msg.id;
      if (!SESSION_SITES[id]) return { ok: false };
      const name = SESSION_SITES[id].name;
      if (msg.connect) {
        const journal = id === 'aip' && pxpSite(msg.url);
        if (id === 'aip' && msg.url && !journal) return { ok: false };
        const origins = connectionOrigins(id, journal ? pxpPattern(journal) : undefined);
        if (!(await chrome.permissions.contains({ origins }))) return { ok: false };
        const { connectFirst, journalOf, journalFromPage } = SESSION_SITES[id];
        if (connectFirst) await syncLoginScripts();
        if (journalFromPage) {
          const code = msg.url ? journalFromPage(msg.url) : (await chrome.tabs.query({ url: SITE_PERMISSION[id] })).map((t) => journalFromPage(t.url)).find(Boolean);
          const sites = (await getPlatformState(id)).sites || {};
          if (!code && (msg.url || !Object.keys(sites).length)) return { ok: false, noJournal: true };
          if (code && !Object.hasOwn(sites, code)) {
            const journal = id === 'scicloud' ? await scicloud.journalName({ request, extract }, code) : code.toUpperCase();
            if (!alive()) return { ok: false };
            await updatePlatformState(id, (st) => ({ ...st, sites: { ...st.sites, [code]: { journal } } }));
          }
        }
        if (journalOf) {
          const code = journalOf(msg.url) || (await chrome.tabs.query({ url: SITE_PERMISSION[id] })).map((t) => journalOf(t.url)).find(Boolean);
          if (!code && id === 'yiigle') return { ok: false, noJournal: true };
          if (code) await patchPlatformState(id, { journal: code });
        }
        // AIP 按期刊加：在期刊网站上点的「连接」带着那个网址；在账号页点的，加上已经打开的 AIP 期刊
        const tabs = id !== 'aip' ? [] : journal ? [{ url: msg.url, title: msg.journal }] : await chrome.tabs.query({ url: PERMISSION.aip });
        return { ok: true, checking: await connectSession(id, tabs, `连接 ${name}`, { manual: true }) };
      }
      if (id === 'aip') return disconnectJournals(msg.family ?? 'aip', alive);
      // 断开：作废正在进行的查询（改状态要排队，不能等它）；改完连接状态再作废一次，挡住排队期间刚启动、还读到「已连接」的查询
      invalidate(id);
      // off：你断开的，打开它的页面时不再自动连回去；还在暂存、没确认的登录也丢掉
      await clearPending(id);
      if (id === 'emsubmit') invalidate('web');
      if (SESSION_SITES[id].journalOf) await patchPlatformState(id, { journal: null });
      await patchPlatformState(id, { connected: false, off: true,
        ...(id === 'easychair' && { failure: null }),
        ...(['inderscience', 'dove'].includes(id) && { failure: null }),
        ...(id === 'editorialsystem' && { sites: {}, failure: null }),
        ...(['scicloud', 'ame'].includes(id) && { sites: {}, expired: [] }),
        ...(id === 'science' && { failure: null }),
        ...(id === 'snapp' && { dashboardFailure: null }) });
      invalidate(id);
      // 保存的账号一起删掉：断开就是不再用它
      for (const k of Object.keys((await credentialSummary()).creds)) if (k === id || k.startsWith(`${id}:`)) await removeCredential(k);
      // 稿件都删了：重新连接后的第一次查询按首次查询处理，不发新稿件通知
      const { tabId } = await setPlatformStatus(id, { status: 'disabled', message: B('未配置', 'Not set up'), running: false, lastOkAt: null, lastRunAt: null });
      if (tabId) {
        closeHandedTab(tabId);
        await setPlatformStatus(id, { tabId: null });
      }
      await deleteItems((k) => k.startsWith(`${id}:`));
      await updateBadge();
      return { ok: true };
    }
    case 'ui:natureSpd':
      return noticeNatureSpd(msg.tabId, !!msg.connect);
    case 'ui:s1Add': {
      const site = parseS1Site(msg.site);
      if (!site) return { ok: false };
      await addS1Site(site);
      return { ok: true, site };
    }
    case 'ui:emAccount': {
      const page = (await getPlatformState('web')).pages?.[msg.site];
      return { ok: !!await identifyEm(page) };
    }
    case 'ui:webAdd':
      return addWebSite(msg, alive);
    case 'ui:setFamily': {
      // 网站、ScholarOne 期刊归哪家出版社：你选的为准，之后查询不再自动改它
      return { ok: await setSiteFamily(msg.kind === 's1' ? 's1' : 'web', String(msg.site), msg.family) };
    }
    case 'ui:webRemove':
      return removeWebSite(String(msg.site));
    case 'ui:markSeen':
      await markSeen(msg.versions || {});
      await updateBadge();
      return { ok: true };
    case 'ui:focusTab':
      await focusHandedTab(msg.tabId);
      return { ok: true };
    case 'ui:exportBackup':
      return { ok: true, text: await sealBackup(await collectBackup(), String(msg.password || '')) };
    case 'ui:importBackup': {
      const data = await openBackup(String(msg.text || ''), String(msg.password || ''));
      if (!alive()) throw new Error('Cancelled');
      for (const a of ADAPTERS) invalidate(a.id);
      const result = await restoreBackup(data, alive, msg.replace === true);
      if (alive()) runAll('从备份恢复');
      return { ok: true, ...result };
    }
    case 'ui:clearAll': {
      await Promise.allSettled([...messages]);
      await closeAllWorkers();
      const { handed = {} } = await chrome.storage.session.get('handed');
      await Promise.all(Object.keys(handed).map((id) => closeHandedTab(+id)));
      await Promise.all(Object.keys(await chrome.notifications.getAll()).map((id) => chrome.notifications.clear(id)));
      await clearVault();
      await clearLocal();
      // 收回为其他投稿网站授予的访问权限。逐个收回：和清单里的通配网址重叠的（例如 0.5.x 时单独允许过的
      // www.editorialmanager.com）收不回，整批一起收会全部失败
      const fixed = new Set(chrome.runtime.getManifest().host_permissions);
      for (const o of ((await chrome.permissions.getAll()).origins || []).filter((x) => !fixed.has(x))) await chrome.permissions.remove({ origins: [o] }).catch(() => {});
      await syncWebScripts();
      await syncLoginScripts();
      await chrome.storage.session.clear(); // 暂存中、还没确认的手动登录
      await chrome.alarms.clearAll();
      await ensureAlarms();
      await updateBadge();
      return { ok: true };
    }
  }
  return null;
}

const messages = new Set();
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg?.type || msg.target === 'offscreen') return false;
  const fromExtensionPage = sender.id === chrome.runtime.id && sender.url?.startsWith(chrome.runtime.getURL('ui/'));
  const handler = msg.type.startsWith('ui:') ? (fromExtensionPage ? onUiMessage : null) : msg.type.startsWith('tracker:') && sender.tab ? onContentMessage : null;
  if (!handler) return false;
  if (clearing) {
    sendResponse({ ok: false, code: 'clearing' });
    return false;
  }
  const clear = msg.type === 'ui:clearAll';
  if (clear) beginClear();
  const pending = handler(msg, sender);
  if (!clear) messages.add(pending);
  pending.finally(() => {
    messages.delete(pending);
    if (clear) endClear();
  }).then((result) => {
    sendResponse(result);
    if (clear) chrome.runtime.sendMessage({ type: 'data-cleared' }).catch(() => {});
  }, (e) => sendResponse({ ok: false, error: String(e?.message || e), code: e?.code }));
  return true;
});

chrome.storage.onChanged.addListener((changes) => {
  if (changes.items) updateBadge();
  if (changes.settings) {
    syncLang();
    const enabled = changes.settings.newValue?.captureLogins ?? true;
    if (enabled !== (changes.settings.oldValue?.captureLogins ?? true)) syncCapture(enabled);
    if (tickMinutes(changes.settings.newValue?.interval) !== tickMinutes(changes.settings.oldValue?.interval)) return ensureAlarms();
  }
});

// 调试用：在扩展的 service worker 控制台里可以直接调用
globalThis.tracker = { runPlatform, runAll, runDue, enqueue, stageOf, extract, request, formWith };

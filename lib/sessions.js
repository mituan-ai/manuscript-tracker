// 手动连接与断开、登录后自动发现期刊，以及会话恢复后的重查。
import { emSignedIn } from '../adapters/emsubmit.js';
import { EJP_FAMILIES, ejpFamily, ejpCredFamily, ejpJournal, ejpOff, connectEjp, disconnectEjp } from './ejp.js';
import { pxpHome } from '../adapters/aip.js';
import { mmPage, PROPUB, FRONTIERS, ejpConnectHost, PERMISSION, SITE_PERMISSION, SESSION_SITES, platformOrigins, connectionOrigins, pxpSite, pxpNeedsGrant, pxpPattern } from './hosts.js';
import { NATURE_SPD, isNatureSpd, readNatureSites } from './nature.js';
import { acsInTab } from '../adapters/acs.js';
import { dashboardInTab } from '../adapters/tandf.js';
import { openreviewProfile } from '../adapters/openreview.js';
import { scienceSignedIn } from '../adapters/science.js';
import { frontiersProjects } from '../adapters/frontiers.js';
import { yiigleSignedIn } from '../adapters/yiigle.js';
import { spieSignedIn } from '../adapters/spie.js';
import { insticcSignedIn } from '../adapters/insticc.js';
import { ijsSignedIn } from '../adapters/ijs.js';
import { researchSquareSignedIn } from '../adapters/researchsquare.js';
import { imrSignedIn } from '../adapters/imrpress.js';
import { scholasticaUser } from '../adapters/scholastica.js';
import scicloud from '../adapters/scicloud.js';
import { originPattern } from '../adapters/web.js';
import { qinyunPage } from './qinyun.js';
import { siteOf } from './scan.js';
import { extract } from './dom.js';
import { credentialOriginOk, sleep, request } from './http.js';
import { CRED_ID, removeCredential, credentialSummary, updateVault } from './vault.js';
import { isPaused } from './pause.js';
import { getSettings, getPlatformState, patchPlatformState, updatePlatformState, setPlatformStatus, deleteItems, serial, clearReviews } from './store.js';
import { getWorker, isWorkerTab, closeHandedTab, handedTab, forgetHanded } from './worker.js';
import { B } from './i18n.js';
import { platformEnabled, clearNoSession } from './platforms.js';
import { injectInto, granted, syncLoginScripts } from './content-scripts.js';
import { updateBadge } from './notifications.js';
import { clearing, guard, invalidate, enqueue, busy, sessionStuck, retrySoonIfStuck, retrySoon, aipWaiting } from './checks.js';
import { clearCaptures, clearPending, pendingCapture, settleCapture } from './login-capture.js';

/** 你在已登录的页面上（ReX 看板、TCCT 作者工作区）时，说明浏览器里又有会话了，下一轮可以再试。 */
export async function noticeSession(tab) {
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

const journalChanged = (site, version) => !site || (version && site.version !== version);

// 自动连接只在确认会话后调用。断开过的站点只有手动连接才会恢复。
export async function connectSession(id, tabs, reason, { manual = false, code, pending, journal, version } = {}) {
  const family = id === 'aip' && (tabs.length ? ejpFamily(pxpSite(tabs[0].url)) : 'aip');
  let connected, skipped, added = false;
  await updatePlatformState(id, (st) => {
    connected = st.connected;
    skipped = !manual && (st.off || (family && ejpOff(st).includes(family)));
    if (skipped) return st;
    if (family) return connectEjp(st, family);
    if (code && journalChanged(st.sites?.[code], version)) {
      added = true;
      const site = version ? { journal: code, ...st.sites?.[code], version } : { journal: journal || code.toUpperCase() };
      st = { ...st, sites: { ...st.sites, [code]: site } };
    }
    return { ...st, connected: true, off: false };
  });
  if (skipped) return false;
  if (id === 'aip') {
    for (const t of tabs) if (await addAipSite(t.url || '', t.title, manual)) added = true;
  } else if (!manual) {
    // 连接成功后再记首次登录的账号。保存会作废在途查询，须在首次查询前完成。
    await settleCapture(tabs[0].id, tabs[0].url, id, { pending });
  }
  const checking = (!connected || added || manual) && await platformEnabled(id);
  if (checking && reason) enqueue(id, { reason, afterAccess: manual, family, sites: family && tabs.length ? tabs.map((t) => pxpSite(t.url)) : undefined });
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

export async function changeSession(msg, alive) {
  const { id, url } = msg;
  const site = SESSION_SITES[id];
  if (!site) return { ok: false };
  if (msg.retryReviewCleanup) return cleanupReviews(id);
  if (!msg.connect) return id === 'aip' ? disconnectJournals(msg.family ?? 'aip', alive) : disconnect(id);

  const ejp = id === 'aip' && pxpSite(url);
  if (id === 'aip' && url && !ejp) return { ok: false };
  const origins = connectionOrigins(id, ejp ? pxpPattern(ejp) : undefined);
  if (!await chrome.permissions.contains({ origins })) return { ok: false };
  if (site.connectFirst) await syncLoginScripts();
  const openPage = async parse => (await chrome.tabs.query({ url: SITE_PERMISSION[id] })).find(t => parse(t.url))?.url;
  const options = { manual: true };
  if (site.journalFromPage) {
    const page = url || await openPage(site.journalFromPage);
    const code = page && site.journalFromPage(page);
    if (code && id === 'manuscriptmanager') options.version = mmPage(page).version;
    const { sites = {} } = await getPlatformState(id);
    if (!code && (url || !Object.keys(sites).length)) return { ok: false, noJournal: true };
    if (code && journalChanged(sites[code], options.version)) {
      options.code = code;
      if (id === 'scicloud') options.journal = await scicloud.journalName({ request, extract }, code);
      if (!alive()) return { ok: false };
    }
  }
  if (site.journalOf) {
    const journal = site.journalOf(url) || site.journalOf(await openPage(site.journalOf) || '');
    if (!journal && id === 'yiigle') return { ok: false, noJournal: true };
    if (journal) await patchPlatformState(id, { journal });
  }
  const tabs = id !== 'aip' ? [] : ejp ? [{ url, title: msg.journal }] : await chrome.tabs.query({ url: PERMISSION.aip });
  return { ok: true, checking: await connectSession(id, tabs, '连接 ' + site.name, options) };
}

async function cleanupReviews(id) {
  if (id !== 'frontiers' && id !== 'mdpi') return { ok: true };
  try {
    await serial(async () => {
      if ((await getPlatformState(id)).off) await clearReviews([new URL(SITE_PERMISSION[id]).hostname]);
    });
    return { ok: true };
  } catch {
    return { ok: true, reviewCleanupPending: true };
  }
}

async function disconnect(id) {
  // 先作废在途查询，再挡住等待写入期间启动的查询。
  invalidate(id);
  await clearPending(id);
  if (id === 'emsubmit') invalidate('web');
  await patchPlatformState(id, {
    connected: false, off: true,
    ...(SESSION_SITES[id].journalOf && { journal: null }),
    ...(['easychair', 'insticc', 'inderscience', 'dove', 'science', 'editorialsystem'].includes(id) && { failure: null }),
    ...(id === 'editorialsystem' && { sites: {} }),
    ...(['scicloud', 'ame', 'manuscriptmanager'].includes(id) && { sites: {}, expired: [] }),
    ...(id === 'snapp' && { dashboardFailure: null }),
    ...(id === 'researchsquare' && { articleList: null }),
  });
  invalidate(id);
  // 即使没有保存账号，网页也可能已把有效令牌交给扩展。
  if (id === 'imrpress') await chrome.storage.session.remove('imrpressToken');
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
  return cleanupReviews(id);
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
export async function noticeNatureSpd(tabId, manual = false) {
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
  if (isPaused(await getSettings(), 'acs')) return;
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


// 部分单页应用在加载完成前就会切换路由，其他站点等列表页面加载完成再检查。
const earlyRoutes = ['ijs', 'spie', 'science'];
const readyRoutes = ['yiigle', 'emsubmit', 'oae', 'manuscriptmanager', 'scholastica', 'researchsquare', ...Object.keys(FRONTIERS)];
export async function onTabUpdated(tabId, info, tab) {
  const complete = info.status === 'complete';
  if (clearing || !tab.url || (!complete && !info.url)) return;
  const worker = getWorker(tabId);
  if (worker) {
    if (complete && worker.platform === 'aip' && ejpConnectHost(tab.url)) await injectInto(tabId);
    return;
  }
  if (SESSION_SITES.acs.pages.test(tab.url)) return noticeAcsDashboard(tabId, tab);
  const matches = id => SESSION_SITES[id].pages.test(tab.url);
  const early = earlyRoutes.find(matches);
  if (early) return sessionPage(early, tab);
  if (!complete && tab.status !== 'complete') return;
  const route = readyRoutes.find(matches);
  if (route) return sessionPage(route, tab);
  if (tab.url.startsWith(PROPUB.imrpress + '/')) return sessionPage('imrpress', tab);
  if (credentialOriginOk('openreview', tab.url)) {
    if ((await getPlatformState('openreview')).connected) await injectInto(tabId);
    return;
  }
  if (matches('openreview')) return sessionPage('openreview', tab);
  if (!complete) return;
  if (isNatureSpd(tab.url)) return noticeNatureSpd(tabId);
  // JournalX3 和勤云不注入页面脚本。本人重新登录回到作者中心时，过期的这本刊尽快重查。
  const path = tab.url?.split(/[?#]/)[0];
  const desk = path?.endsWith('/userInfo/common/userMain') ? path : qinyunPage(tab.url)?.home;
  if (desk) {
    const page = (await getPlatformState('web')).pages?.[siteOf(desk)];
    if (page?.status === 'expired' && page.url === desk && await chrome.permissions.contains({ origins: [originPattern(desk)] })) retrySoon('web', 1);
  }
  const id = matches('tandf') ? 'tandf' : sessionPageOf(tab.url);
  if (id) return sessionPage(id, tab);
}

/** 从网址识别可自动连接的稿件页，跳过由页面脚本报告的平台。 */
export const sessionPageOf = (url = '') => Object.keys(SESSION_SITES).find((k) => {
  const site = SESSION_SITES[k];
  return !site.reportedByScript && (!site.connectFirst || site.autoConnect) && site.pages.test(url);
});

// 这些平台的登录脚本只在统一登录站运行。作者站即使留在看板网址，也可能只显示验证中转页。
// 只带回布尔值。Wiley 的看板是 SPA，使用同源会话接口。
async function signedDashboard(id, expected) {
  if (location.href !== expected || /^Just a moment/i.test(document.title) ||
      document.querySelector('#challenge-form, .cf-turnstile, iframe[src*="challenges.cloudflare.com"], input[type=password]')) return false;
  if (id === 'manuscriptmanager') return !!document.querySelector('table#submissions-list tbody');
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


// 看板网址本身可能是匿名外壳。只有本人接口或作者列表能确认登录。
const verifyAccount = {
  researchsquare: username => researchSquareSignedIn(request, username),
  insticc: username => insticcSignedIn(request, username),
  ijs: username => ijsSignedIn(request, username),
  imrpress: (_, tab, alive, passive) => imrSignedIn(request, tab, alive, passive),
  scholastica: username => scholasticaUser(request, username),
  science: username => scienceSignedIn(request, username),
  spie: (username, tab) => spieSignedIn(tab.id, username),
};

export async function sessionPage(id, tab) {
  const alive = guard(id === 'imrpress' ? id : undefined);
  const site = SESSION_SITES[id];
  const st = await getPlatformState(id);
  if (st.off || (!st.connected && site.connectFirst && !site.autoConnect)) return;
  const journalSite = id === 'aip' && pxpSite(tab.url);
  if (journalSite && ejpOff(st).includes(ejpFamily(journalSite))) return;
  if (!st.connected && id === 'imrpress' && !site.pages.test(tab.url)) return;
  if (!st.connected && id === 'ijs' && !/#\/v2\/home\/submitted\/?(?:\?|$)/.test(tab.url)) return;
  const code = site.journalFromPage?.(tab.url);
  if (isPaused(await getSettings(), id, code || journalSite)) return;
  const frontier = Object.hasOwn(FRONTIERS, id);
  const needsGrant = code || ['imrpress', 'researchsquare', 'scholastica', 'oae', 'edas', 'insticc', 'yiigle', 'emsubmit'].includes(id) || (!st.connected && (frontier || id === 'ijs'));
  if (needsGrant && !await chrome.permissions.contains({ origins: platformOrigins(id) })) return;
  const pending = id !== 'aip' && (CRED_ID.test(id) || id === 'manuscriptmanager') ? await pendingCapture(tab.id) : null;
  if (verifyAccount[id]) {
    const capturing = pending?.platform === id;
    // IMR 已连接时也要接收网页上的新令牌。非看板页只更新会话，不确认暂存的账号。
    const passive = (id === 'imrpress' && !site.pages.test(tab.url)) || (st.connected && !capturing && !await sessionStuck(id));
    if (passive && id !== 'imrpress') return;
    if (!await verifyAccount[id](capturing ? pending.username : undefined, tab, alive, passive).catch(() => false) || passive) return;
    if (id !== 'spie' && (await pendingCapture(tab.id))?.at !== pending?.at) return;
  } else if (id === 'openreview') {
    if (!await openreviewProfile().catch(() => null)) return;
  } else if (id === 'tandf') {
    const page = await dashboardInTab(tab.id).catch(() => null);
    if (page?.kind !== 'ready' && page?.kind !== 'empty') return;
  } else if (frontier) {
    // 官网也有普通文章页。已连接时只在本标签页有待确认的账号，或平台在等登录时查询。
    if (st.connected && pending?.platform !== id && pending?.orcid !== id && !await sessionStuck(id)) return;
    if (!await frontiersProjects(request, id).catch(() => null)) return;
  } else if (id === 'yiigle' || id === 'emsubmit') {
    const journal = site.journalOf(tab.url);
    if (!journal) return;
    const signed = id === 'yiigle' ? await yiigleSignedIn(tab) : await emSignedIn(request, journal).catch(() => false);
    if (!signed || !alive()) return;
    await updatePlatformState(id, cur => cur.off ? cur : { ...cur, journal });
  } else if (['mdpi', 'snapp', 'wiley', 'ame', 'oae', 'edas', 'manuscriptmanager'].includes(id)) {
    const [frame] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: signedDashboard, args: [id, tab.url] }).catch(() => []);
    if (!frame?.result) return;
  }
  if (!alive()) return;
  const version = id === 'manuscriptmanager' ? mmPage(tab.url).version : undefined;
  if (!st.connected || (code && journalChanged(st.sites?.[code], version)) || (journalSite && !st.sites?.[journalSite])) {
    await connectSession(id, [tab], '打开了 ' + site.name + ' 的页面', { code, pending, version });
    return;
  }
  if (id === 'aip') {
    if (!aipWaiting(st, journalSite)) return;
    if (await handedTab(tab.id, id, journalSite)) await forgetHanded(tab.id);
    return retrySoon('aip:' + journalSite, 1);
  }
  await settleCapture(tab.id, tab.url, id, { pending });
  if (code && st.expired?.includes(code)) return retrySoon(id, 1);
  await retrySoonIfStuck(id, 1, tab);
}

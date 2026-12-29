// mituan 投稿追踪 · 后台（service worker）
// 定时调度各平台适配器，合并结果，状态变化时发通知。

import rex, { currentOwner } from './adapters/rex.js';
import scholarone, { migrateS1, sameSessionLogin, scholaroneReadStatus } from './adapters/scholarone.js';
import paperplaza, { css, ras } from './adapters/paperplaza.js';
import tcct from './adapters/tcct.js';
import emsubmit, { emSignedIn } from './adapters/emsubmit.js';
import elsevier, { trackRef } from './adapters/elsevier.js';
import ieice from './adapters/ieice.js';
import cmsworkshops, { cmsId, cmsItem } from './adapters/cmsworkshops.js';
import iop from './adapters/iop.js';
import ams from './adapters/ams.js';
import aps, { parseApsEntries } from './adapters/aps.js';
import mdpi from './adapters/mdpi.js';
import wiley from './adapters/wiley.js';
import { hotcrpPage, hotcrpSite } from './lib/hotcrp.js';
import { EJP_FAMILIES, ejpFamily, ejpItemSite, ejpCredFamily, ejpJournal, ejpOff, peerConnected, connectEjp, disconnectEjp, ejpChecks } from './lib/ejp.js';
import aip, { migrateEjp, pxpHome } from './adapters/aip.js';
import { MSTRACK, FRONTIERS, ejpConnectHost, ejpConnectPermission, isMsubmit, esJournal } from './lib/hosts.js';
import { NATURE_SPD, isNatureSpd, readNatureSites } from './lib/nature.js';
import snapp from './adapters/snapp.js';
import acs, { acsInTab } from './adapters/acs.js';
import tandf, { dashboardInTab } from './adapters/tandf.js';
import openreview, { openreviewProfile } from './adapters/openreview.js';
import science, { scienceSignedIn } from './adapters/science.js';
import frontiers, { frontiersProjects, ssph } from './adapters/frontiers.js';
import { eds, ies } from './adapters/confcomm.js';
import easychair from './adapters/easychair.js';
import edas from './adapters/edas.js';
import yiigle, { yiigleSignedIn } from './adapters/yiigle.js';
import peerj from './adapters/peerj.js';
import dove from './adapters/dove.js';
import oae from './adapters/oae.js';
import spie, { spieSignedIn } from './adapters/spie.js';
import optica from './adapters/optica.js';
import jci from './adapters/jci.js';
import ijs, { ijsSignedIn } from './adapters/ijs.js';
import scholastica, { scholasticaUser } from './adapters/scholastica.js';
import ame from './adapters/ame.js';
import inderscience from './adapters/inderscience.js';
import editorialsystem from './adapters/editorialsystem.js';
import scicloud from './adapters/scicloud.js';
import nestor from './adapters/nestor.js';
import web, { toItems, originPattern, rekeyLegacy } from './adapters/web.js';
import { classicJournalX, journalXSite, journalXAccount } from './lib/journalx.js';
import { qinyunPage } from './lib/qinyun.js';
import { ojs2Route, ojsPage, ojsSite } from './lib/ojs.js';
import { siteOf, listUrl, isJournalX, NATIVE_HOSTS } from './lib/scan.js';
import { EM_CLASSIC, classicCode, classicPageCode, classicIdentityCode, emAccount, emOrigins, readEmIdentity } from './lib/em-login.js';
import { isReviewerHub } from './lib/reviews.js';
import { isSubmitUrl, manuscriptIdOf } from './lib/em-match.js';
import { emSite, migrateEm } from './lib/em.js';
import { s1Sites, s1SiteOf, parseS1Site, S1_SITE, s1Ungranted, PERMISSION, SITE_PERMISSION, SESSION_SITES, LOGIN_PERMISSION, platformOrigins, queryOrigins, connectionOrigins, pxpSite, PXP_SITE, pxpNeedsGrant, pxpPattern, ORCID_PERMISSION, SIAM_PERMISSION, MSUBMIT_PERMISSION, orcidKeyOf, orcidReturnOf, nestorJournal, emJournal, emJournalCode, ameJournal, ameLoginJournal, ivyspringJournal } from './lib/hosts.js';
import { noteOrcidUse, orcidInfo } from './lib/orcid.js';
import { extract } from './lib/dom.js';
import { credentialOriginOk, sleep, request, trackedRequest, formWith } from './lib/http.js';
import { supportsOwners, loginOwner, emLogin, setEmLogin, accountView, mergeOwners } from './lib/accounts.js';
import { confirmedLogin } from './lib/rotation.js';
import { removeAccount, CRED_ID, getCredential, getCredentials, s1Credentials, credentialRows, sameLogin, setCredential, removeCredential, credentialSummary, getTrackIds, readVault, updateVault, clearVault } from './lib/vault.js';
import { saveTracking, trackingLines, trackingUrl, stripTrackingUrls } from './lib/tracking.js';
import { sealBackup, openBackup, mergeVault, cleanVault, cleanSettings, strArr, isObj, restoreAccounts, restoreItems } from './lib/backup.js';
import { withTimeout } from './lib/timeout.js';
import { openPanel } from './ui/common.js';
import { serial, DEFAULT_SETTINGS, getSettings, saveSettings, getPlatformState, patchPlatformState, updatePlatformState, setPlatformStatus, snapshot, applyResults, trackItem, markSeen, setManualEnd, deleteItems, updateItems, clearLocal, clearReviews, log } from './lib/store.js';
import { getWorker, isWorkerTab, onWorkerPage, onWorkerAttempt, closeAllWorkers, closeHandedTab, handedTab, forgetHanded, signInTab } from './lib/worker.js';
import { stageOf, STAGES, resolveItems, withWebFamilies, workId, sameSubmission, duplicatePairs, canNotify } from './lib/normalize.js';
import { familyOf, familyOfS1, s1ProblemFamily, makeS1Clues, FAMILY_CHOICES, ACCOUNT_LABEL, PLATFORM_NAME, needsYou, problems } from './lib/view.js';
import { L, B, loc, pair, mapB, setLang, resolveLang } from './lib/i18n.js';
import { hasPush, pushTitle, readSendKey, removeWeChatNotice, sendPushes, sendWeChatTest } from './lib/push.js';

// 顺序有意义：ReX 先跑，ScholarOne 才知道要查哪些站点
const ADAPTERS = [rex, scholarone, paperplaza, css, ras, tcct, elsevier, emsubmit, iop, aps, ams, ieice, cmsworkshops, mdpi, wiley, aip, snapp, tandf, acs, openreview, nestor, frontiers, ssph, easychair, eds, ies, inderscience, editorialsystem, scicloud, yiigle, peerj, dove, optica, jci, ijs, ame, science, spie, oae, scholastica, edas, web];
const byId = Object.fromEntries(ADAPTERS.map((a) => [a.id, a]));

// 后台生成的文字（通知、平台状态）跟随设置里的语言：auto = 浏览器界面语言
const syncLang = async () => setLang(resolveLang((await getSettings()).lang));
syncLang();
chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
// 没被接住的程序异常记进日志（带调用栈），诊断报告里能看到
const logCrash = (where, e) => log(B('程序异常', 'Crash'), `${where}: ${e?.message || e}`, 'error', e?.stack || String(e));
self.addEventListener('error', (e) => logCrash('background', e.error || e.message));
self.addEventListener('unhandledrejection', (e) => logCrash('background', e.reason));

// ───────────────────────── 运行队列 ─────────────────────────

let queue = Promise.resolve();
const waiting = new Map(); // 排队中、还没开始的：平台 → 选项
let current = null; // 正在运行的任务
let clearing = false;
const messages = new Set();
const controllers = new Map();
let epoch = 0; // "全部清除"后丢弃还在路上的结果

/** 同一平台已在排队时合并请求；正在运行时再排一次（例如运行中刚保存了新密码）。 */
function enqueue(id, opts = {}) {
  if (clearing || !byId[id]) return;
  const w = waiting.get(id);
  // 合并时保留每个请求自己的范围；手动刷新一本刊不能让同队的定时查询绕开其他刊的冷却。
  const scope = { family: opts.family, sites: opts.sites, scheduled: opts.scheduled, recovery: opts.recovery };
  if (w?.epoch === epoch) {
    if (id === 'aip') w.scopes.push(scope);
    w.scheduled &&= !!opts.scheduled;
    return queue;
  }
  // epoch：全部清除之前排的队，清除后不再执行
  const job = { id, reason: opts.reason || '定时', epoch, scopes: [scope], scheduled: !!opts.scheduled };
  waiting.set(id, job);
  queue = queue
    .catch(() => {})
    .then(async () => {
      if (waiting.get(id) === job) waiting.delete(id);
      if (job.epoch !== epoch || clearing) return;
      current = job;
      try {
        await runPlatform(id, job);
      } catch (e) {
        if (e.code !== 'vault-unreadable') console.error(e);
      } finally {
        controllers.delete(id);
        current = null;
        if (!waiting.size && !clearing) chrome.runtime.sendMessage({ type: 'checks-finished' }).catch(() => {});
      }
    });
  return queue;
}

const busy = () => [...new Set([...(current ? [current.id] : []), ...waiting.keys()])];

/** 平台用到的账号指纹：账号或密码更新后会变。 */
function credStamp(adapter, creds) {
  return Object.entries(creds)
    .filter(([k]) => (adapter.credIds || []).some((c) => k === c || k.startsWith(`${c}:`)))
    .map(([k, v]) => `${k}@${v.savedAt}`)
    .sort()
    .join(',');
}

/** 密码被拒后、你更新账号之前，不再自动拿同一个密码去试（避免账号被锁）。 */
function stillRejected(adapter, p, creds) {
  if (p.status !== 'auth-rejected' || p.rejectedStamp == null || p.rejectedStamp !== credStamp(adapter, creds)) return false;
  // ReX 多账号按实际提交的密码停用，不能因此挡住其他已确认的账号。
  return !(adapter.id === 'rex' && creds.ieee?.others && credentialRows(creds.ieee).some((c) => !c.rejected));
}

async function makeCtx(adapter, { signal, scheduled, alive = () => true } = {}) {
  const settings = await getSettings();
  const requests = [];
  const useDefault = (id) => id.startsWith('scholarone:') ? !id.includes('/') && isIeeeS1Site(id.slice(11)) : true;
  const ctx = {
    requests,
    platform: adapter.id,
    settings,
    scheduled,
    alive, // false：这次查询已作废（你断开了平台或全部清除），不要再发请求、改状态
    log: (msg, level, stack) => alive() && log(adapter.label, msg, level, stack),
    request: trackedRequest(requests, signal),
    getCred: async (id) => getCredential(id, await useDefault(id)),
    getCreds: async (id) => getCredentials(id, await useDefault(id)),
    credIds: async () => Object.keys((await credentialSummary()).creds),
    getState: (id = adapter.id) => getPlatformState(id),
    // 列表忽然空了时，适配器据此判断是不是登错了账号
    known: async () => {
      const { items = {}, removedItems = {} } = await chrome.storage.local.get(['items', 'removedItems']);
      return Object.values(adapter.id === 'rex' ? { ...items, ...removedItems } : items).filter((it) => it.platform === adapter.id);
    },
    // 作废后（断开、全部清除）不再写状态，否则会把刚清掉的期刊、令牌写回去；在队列里判断，排队期间作废的也不写
    setState: (patch) => updatePlatformState(adapter.id, (cur) => (alive() ? { ...cur, ...patch } : cur)),
    updateState: (fn) => updatePlatformState(adapter.id, (cur) => (alive() ? fn(cur) : cur)),
    extract,
    signIn: (opts) => signInTab(ctx, opts),
  };
  return ctx;
}

/** 账号属于哪个平台：IEEE 账号用在 IEEE Author Portal（rex）；scholarone:<站点>、aip:<网站> 取冒号前。 */
const adapterOfCred = (id) => (id === 'ieee' ? 'rex' : /^(?:em|ojs|journalx|hotcrp):/.test(id) ? 'web' : id.split(':')[0]);

// 断开平台、替换稿件号、删除账号时加一：在那之前发出的查询，结果不再写回（否则刚删的稿件会被写回来）
const generation = {};
function invalidate(id) {
  generation[id] = (generation[id] || 0) + 1;
  controllers.get(id)?.abort();
}

/** 你打开过登录后的页面、登录过、填了账号：借用浏览器登录的平台（IEEE、TCCT）开始查询。 */
const clearNoSession = async (id) => byId[id]?.borrowsSession && updatePlatformState(id, (st) => (st.noSession === false ? st : { ...st, noSession: false }));

const cooling = (check) => ['need-human', 'blocked'].includes(check?.status) && Date.now() - check.lastRunAt < 12 * 3600000;

async function runPlatform(id, { reason = '定时', families, scheduled, scopes } = {}) {
  // 在第一次 await 之前记下：之后你断开平台或全部清除，这次查询的结果就不再写回
  const myEpoch = epoch;
  const myGen = generation[id];
  const adapter = byId[id];
  const controller = new AbortController();
  controllers.set(id, controller);
  const ctx = await makeCtx(adapter, { signal: controller.signal, scheduled, alive: () => myEpoch === epoch && myGen === generation[id] });
  const { platforms = {} } = await chrome.storage.local.get('platforms');
  const prev = platforms[id] || {};
  const before = id === 'aip' && await ctx.getState();
  if (!(await adapter.enabled(ctx))) {
    if (!ctx.alive()) return;
    if (prev.status === 'disabled' && !prev.running && !prev.tabId) return;
    await setPlatformStatus(id, { status: 'disabled', message: B('未配置', 'Not set up'), running: false, tabId: null });
    if (prev.tabId) closeHandedTab(prev.tabId);
    return;
  }
  if (before) {
    ctx.ejpSites = new Set(Object.keys(before.sites || {}).filter((site) => {
      const check = before.sites[site].check;
      const family = ejpFamily(site);
      if (ejpOff(before).includes(family) || (families && !families.has(family))) return false;
      return (scopes || [{ scheduled }]).some((q) =>
        (!q.sites || q.sites.includes(site)) && (!q.family || q.family === family) &&
        (!q.scheduled || !cooling(check)) && (!q.recovery || aipWaiting(before, pxpHome(site))));
    }));
    if (!ctx.ejpSites.size) return;
  }
  if (!before && scheduled && cooling(prev)) return;
  if (prev.status === 'auth-rejected' && stillRejected(adapter, prev, (await credentialSummary()).creds)) {
    await ctx.log(B('账号上次被拒绝，请更新密码', 'Please update the rejected password'));
    return;
  }
  if (!ctx.alive()) return;
  await setPlatformStatus(id, { running: true });
  await ctx.log(B(`开始查询（${reason}）`, `Starting check (${reason})`));
  const started = Date.now();
  let attentionTab;
  try {
    if (!ctx.alive()) return;
    const res = await adapter.run(ctx);
    attentionTab = res.attention?.tabId;
    if (!ctx.alive()) return; // 运行期间你断开了平台、改了稿件号或全部清除
    if (res.skipped) {
      await setPlatformStatus(id, { status: prev.status === 'ok' ? 'ok' : 'skipped', message: res.note, running: false, retryAt: Date.now() + 15 * 60000 });
      await ctx.log(res.note);
      return;
    }
    const batch = snapshot(res.items);
    res.items = batch.items;
    if (batch.conflicts) {
      (res.warnings ||= []).push(B('同一稿件返回了不同状态，暂时保留原记录', 'Conflicting statuses. Previous records retained.'));
      if (!res.items.length) res.checked = false;
    }
    const changes = await applyResults(batch, {
      firstRun: before ? (it) => !before.sites?.[it.site]?.okAt : !prev.lastOkAt, alive: ctx.alive,
    });
    if (!ctx.alive()) return; // 写入期间作废：刚写的稿件会被随后排队的删除清掉，不再记状态、发通知
    if (!before && prev.tabId && prev.tabId !== res.attention?.tabId) {
      await closeHandedTab(prev.tabId);
      if (!ctx.alive()) return;
    }
    const warn = res.warnings?.length ? B(res.warnings.map((w) => pair(w)[0]).join('；'), res.warnings.map((w) => pair(w)[1]).join('; ')) : '';
    await setPlatformStatus(id, {
      tabId: res.attention?.tabId || null,
      rejectedStamp: null,
      status: res.checked === false ? 'error' : warn ? 'partial' : 'ok',
      message: warn || res.note || B(`${res.items.length} 篇`, `${res.items.length} manuscript${res.items.length === 1 ? '' : 's'}`),
      running: false,
      lastRunAt: Date.now(),
      retryAt: res.retryLater ? Date.now() + 15 * 60000 : null, // 有期刊等着登录（你正在用 ScholarOne）
      lastOkAt: res.checked === false ? prev.lastOkAt || null : Date.now(),
      count: res.checked === false ? prev.count || 0 : res.items.length,
      ms: Date.now() - started, requests: ctx.requests,
    });
    // 已添加的网站可能全都过期，没有读到列表时不能记成查询成功 0 篇。
    if (id !== 'web' || res.checked) await ctx.log(B(`本次查到 ${res.items.length} 篇，${changes.length} 处变化`, `Found ${res.items.length} manuscripts, ${changes.length} changes`));
    if (!ctx.alive()) return;
    await notifyChanges(changes);
    // 部分站点留了标签页给你处理（例如人机验证）
    if (!before && res.attention && prev.tabId !== res.attention.tabId && ctx.alive()) await notifyAttention(adapter, res.attention);
  } catch (e) {
    if (!ctx.alive()) return;
    attentionTab = e.tabId;
    const code = e.code || 'error';
    // 各期刊分开记被拒的（ScholarOne、AIP）：一本期刊的密码被拒，不停掉整个平台，其他期刊照查
    const rejectedStamp = code === 'auth-rejected' && !adapter.rejectsPerSite ? credStamp(adapter, (await credentialSummary()).creds) : null;
    if (!ctx.alive()) return; // 紧挨着写入检查：中间再 await，全部清除后会把状态写回去
    // 借用浏览器登录的平台（IEEE、TCCT）缺账号，且从未查成功或上次查到 0 篇：记为「未配置」，等你打开它的页面再试
    if (code === 'need-credential' && adapter.borrowsSession && (!prev.lastOkAt || !prev.count)) {
      // 两次写入一起排队，中间不 await（理由同上）
      await Promise.all([patchPlatformState(id, { noSession: true }), setPlatformStatus(id, { status: 'disabled', message: B('未配置', 'Not set up'), running: false, lastRunAt: Date.now() })]);
      return;
    }
    const now = await setPlatformStatus(id, { ms: Date.now() - started, requests: ctx.requests, status: code, message: e.message, running: false, retryAt: e.retryLater ? Date.now() + 15 * 60000 : null, lastRunAt: Date.now(), tabId: e.tabId || null, rejectedStamp });
    // 程序异常（不是平台返回的已知情况）带上调用栈，诊断报告里能定位到代码
    await ctx.log(mapB(e.message, (t, l) => (l === 'zh' ? `失败（${code}）：${t}` : `Failed (${code}): ${t}`)), 'error', code === 'error' ? e.stack : undefined);
    // 刚变成要处理，或新开了等你验证的标签页时通知（同样的问题不每轮都通知）
    const stored = await chrome.storage.local.get(['items', 'state:web']);
    const items = withWebFamilies(stored.items, stored['state:web']?.pages);
    if (!before && ctx.alive() && needsYou(id, now, items) && ((e.tabId && e.tabId !== prev.tabId) || !needsYou(id, prev, items) || prev.status !== code)) await notifyAttention(adapter, e);
    if (code === 'error') console.error(e);
  } finally {
    // 作废的查询只收起「查询中」；全部清除后不再写（存储已经清空）
    if (myEpoch === epoch && myGen !== generation[id]) await setPlatformStatus(id, { running: false });
    if (ctx.alive() && (attentionTab || prev.tabId)) await forgetTabs();
    if (before && ctx.alive()) {
      const { items } = await chrome.storage.local.get('items');
      const after = await ctx.getState();
      for (const site of ctx.ejpSites) {
        const tabId = before.sites[site].check?.tabId;
        if (tabId && tabId !== after.sites?.[site]?.check?.tabId) await closeHandedTab(tabId);
      }
      const previous = await journalActions(before, items);
      for (const action of await journalActions(after, items)) {
        if (!ctx.ejpSites.has(action.site)) continue;
        if (!ctx.alive()) break;
        if (!previous.some((p) => p.site === action.site && p.fix === action.fix && p.tabId === action.tabId))
          await notifyAttention(adapter, { tabId: action.tabId, action });
      }
    }
    await updateBadge();
  }
}

function isDue(p, minutes) {
  if (p.retryAt) return Date.now() >= p.retryAt; // ScholarOne 等你用完再查
  if (!p.lastRunAt) return true;
  const elapsed = Date.now() - p.lastRunAt;
  if (minutes >= 60) return elapsed >= minutes * 60000 * (0.9 + Math.random() * 0.2);
  // 分钟档失败后沿用原来最快的 1 小时，避免反复请求或开窗续登。手动刷新和更新账号不走这里。
  if (['error', 'parse-error', 'need-credential', 'link-expired', 'partial'].includes(p.status)) return elapsed >= 3600000;
  // 不提前查。10 / 30 分钟档分别向后抖动最多 1 / 2 分钟，再等下一个分钟闹钟。
  return elapsed >= (minutes + Math.random() * Math.min(minutes / 10, 2)) * 60000;
}

async function runDue(reason = '定时') {
  const settings = await getSettings();
  const summary = await credentialSummary().catch(() => null);
  if (!summary) return;
  const { creds } = summary;
  const { platforms = {} } = await chrome.storage.local.get('platforms');
  for (const a of ADAPTERS) {
    // 登录、轮换等可能跨过下一次闹钟。等本轮写入结果后再判断到期，避免紧接着又查一次。
    if (current?.id === a.id) continue;
    const p = platforms[a.id] || {};
    if (stillRejected(a, p, creds)) continue;
    // 要人工处理的：12 小时后再试（密码被拒的由上面 stillRejected 管：换了账号就照常查）
    if (a.id !== 'aip' && cooling(p)) continue;
    if (isDue(p, settings.interval)) enqueue(a.id, { reason, scheduled: true });
  }
}

function runAll(reason) {
  for (const a of ADAPTERS) enqueue(a.id, { reason });
}

// ───────────────────────── 通知与角标 ─────────────────────────

let linkAttempt = 0;

async function linkWeChat(key) {
  if (key !== undefined && !/^SCT\S+$/.test(key)) return;
  const attempt = ++linkAttempt;
  let tabId;
  if (!key) {
    await saveSettings({ push: { on: true, key: '' } });
    if (clearing || attempt !== linkAttempt) return;
    await chrome.storage.session.set({ wechatLink: 'waiting' });
    const tab = await chrome.tabs.create({ url: 'https://sct.ftqq.com/login/' }).catch(() => null);
    if (!tab) return chrome.storage.session.set({ wechatLink: 'manual' });
    tabId = tab.id;
    const end = Date.now() + 5 * 60_000;
    for (;;) {
      await sleep(2000);
      if (clearing || attempt !== linkAttempt || Date.now() >= end) break;
      try {
        const notice = L('mituan 投稿追踪：扫码后自动完成绑定', 'mituan Manuscript Tracker: scan to finish linking');
        const [frame] = await withTimeout(chrome.scripting.executeScript({ target: { tabId }, func: readSendKey, args: [notice] }), 2000);
        key = frame?.result;
        if (key) break;
      } catch {
        // 登录跳转中也可能暂时无法读取。
        if (!await chrome.tabs.get(tabId).catch(() => null)) break;
      }
    }
    // 取消或转手动输入时保留标签页，只清理本次扫码的提示条。
    await withTimeout(chrome.scripting.executeScript({ target: { tabId }, func: removeWeChatNotice }), 2000).catch(() => {});
  }
  if (clearing || attempt !== linkAttempt) return;
  if (!key) return chrome.storage.session.set({ wechatLink: 'manual' });
  const push = { on: true, key };
  await saveSettings({ push });
  if (clearing || attempt !== linkAttempt) return;
  if (tabId) {
    await openPanel('#settings').catch(() => {});
    await chrome.tabs.remove(tabId).catch(() => {});
  }
  if (clearing || attempt !== linkAttempt) return;
  const sent = await sendWeChatTest(push);
  // 扫码时设置页可能已关闭，重新打开后也能拿到结果。
  if (attempt === linkAttempt) await chrome.storage.session.set({ wechatLink: sent ? 'sent' : 'failed' });
}

async function notifyChanges(changes) {
  const started = epoch;
  if (!changes.length) return;
  // 每次变化发没发通知都记一笔：用户说「没收到通知」时，诊断报告里能看到原因
  const settings = await getSettings();
  const { notify } = settings;
  if (!notify) {
    log(B('通知', 'Notify'), B(`${changes.length} 处变化，通知已关闭`, `${changes.length} changes; notifications off`));
    if (!hasPush(settings)) return;
  }
  // 和列表一样：同一篇稿件在两处都有时（IEEE Author Portal 和 ScholarOne、通用识别和专门支持的平台）只按一处通知；
  // 已经重投、交了修改稿的旧记录不再通知（它的变化你不用处理，新的那条才是当前进度）
  const all = await chrome.storage.local.get(['items', 'accountLinks', 'removedAccounts', 'state:web']);
  const items = withWebFamilies(all.items, all['state:web']?.pages);
  const shown = new Map(resolveItems(items).filter(canNotify).map((i) => [i.key, i.manuscriptId]));
  const total = changes.length;
  changes = changes.filter((c) => shown.has(c.item.key));
  const dup = total - changes.length;
  if (notify) log(B('通知', 'Notify'), B(`${total} 处变化，通知 ${changes.length} 处${dup ? `，${dup} 处重复或已结束` : ''}`, `${total} changes, ${changes.length} notified${dup ? `, ${dup} duplicate or ended` : ''}`));
  if (!changes.length) return;
  await syncLang();
  const lines = changes.map((c) => {
    const it = c.item;
    const head = `${it.venue || it.platform} ${shown.get(it.key) || ''}`.trim();
    if (c.type === 'new') return L(`新稿件 ${head}：${it.status}`, `New manuscript ${head}: ${it.status}`);
    // 状态没变：审稿进度变了（Elsevier）
    if (c.from === it.status) return L(`${head}：审稿进度有变化（${it.status}）`, `${head}: review progress changed (${it.status})`);
    return L(`${head}：${c.from} → ${it.status}`, `${head}: ${c.from} → ${it.status}`);
  });
  const n = changes.length;
  const { labels } = accountView(all);
  const names = [...new Set(changes.map((c) => labels.get(c.item.key)).filter(Boolean))];
  const mobile = pushTitle(lines);
  const subject = n === 1 ? L('投稿状态有变化', 'Manuscript status changed') : mobile;
  const title = names.length ? subject + ' · ' + names.join(' / ') : subject;
  if (clearing || started !== epoch) return;
  sendPushes(settings, mobile, lines.join('\n'));
  if (!notify) return;
  const target = n === 1 ? encodeURIComponent(changes[0].item.key) : '';
  chrome.notifications.create(`changes:${Date.now()}:${target}`, {
    type: 'basic',
    iconUrl: 'icons/128.png',
    title,
    message: lines.slice(0, 4).join('\n') + (lines.length > 4 ? L(`\n……等 ${lines.length} 条`, `\n…and ${lines.length - 4} more`) : ''),
    priority: 2,
  });
}

async function notifyAttention(adapter, e) {
  const started = epoch;
  const settings = await getSettings();
  const { notify } = settings;
  if (!notify && !hasPush(settings)) return;
  await syncLang();
  const title = e.action?.title || (e.code === 'auth-rejected' ? L(`${ACCOUNT_LABEL[adapter.id]}的密码被拒绝`, `${ACCOUNT_LABEL[adapter.id]}: password rejected`) : L(`${PLATFORM_NAME[adapter.id]}需要你处理`, `${PLATFORM_NAME[adapter.id]} needs you`));
  const detail = e.action?.detail || loc(e.message || '');
  if (clearing || started !== epoch) return;
  sendPushes(settings, title, detail + L('\n请到电脑上处理。', '\nPlease handle this on your computer.'));
  if (!notify) return;
  const family = !e.tabId && adapter.id === 'scholarone' ? s1ProblemFamily(await uiState(), e.code).id : e.action?.family || familyOf(adapter.id).id;
  const id = e.tabId ? `tab:${e.tabId}` : `account:${family}:${Date.now()}`;
  if (clearing || started !== epoch) return;
  chrome.notifications.create(id, {
    type: 'basic',
    iconUrl: 'icons/128.png',
    title,
    message: detail + (e.tabId ? L('\n点击切到该标签页。', '\nClick to switch to the tab.') : L('\n点击打开追踪面板处理。', '\nClick to open the dashboard.')),
    priority: 2,
    requireInteraction: !!e.tabId,
  });
}

chrome.notifications.onClicked.addListener(async (nid) => {
  chrome.notifications.clear(nid);
  if (nid.startsWith('tab:')) {
    await focusHandedTab(Number(nid.split(':')[1]));
  } else if (nid.startsWith('account:')) openPanel(`#accounts/${nid.split(':')[1]}`);
  else {
    const key = nid.split(':')[2];
    openPanel(key ? `#ms=${key}` : '#all');
  }
});

async function journalActions(st, items) {
  if (!st.connected) return [];
  const rejected = Object.keys(st.rejected || {}).length
    ? rejectedSites('aip', st.rejected, (await credentialSummary().catch(() => ({ creds: {} }))).creds) : [];
  const connect = Object.fromEntries(Object.entries(st.sites || {}).map(([site, s]) => [site, ejpConnectPermission(site, s.connectHost)]));
  const session = { checks: ejpChecks(st, rejected), connect };
  return problems({ items, sessions: { aip: session }, adapters: [aip], running: [], platforms: {} }).filter((p) => p.level === 'action');
}

async function updateBadge() {
  const stored = await chrome.storage.local.get(['items', 'platforms', 'state:aip', 'state:web']);
  const { platforms = {}, 'state:aip': journals = {} } = stored;
  const items = withWebFamilies(stored.items, stored['state:web']?.pages);
  const unseen = resolveItems(items).filter((i) => i.unseen && canNotify(i)).length;
  const attention = Object.entries(platforms).some(([id, p]) => id !== 'aip' && needsYou(id, p, items)) || (await journalActions(journals, items)).length;
  await chrome.action.setBadgeBackgroundColor({ color: attention && !unseen ? '#dc2626' : '#2b50c0' });
  await chrome.action.setBadgeText({ text: unseen ? String(unseen) : attention ? '!' : '' });
}

// ───────────────────────── 调度 ─────────────────────────

// 小时档每次闹钟都重抽到期阈值，保留 10 分钟周期，避免提前查询和多余唤醒。
const tickMinutes = (interval) => interval < 60 ? 1 : 10;

async function ensureAlarms() {
  const periodInMinutes = tickMinutes((await getSettings()).interval);
  if ((await chrome.alarms.get('tick'))?.periodInMinutes !== periodInMinutes)
    await chrome.alarms.create('tick', { periodInMinutes, delayInMinutes: 1 });
}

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

/** 更新时修正旧版本存下的数据。每一步都能重复执行。 */
async function migrate() {
  // 0.8.1 及以前：备份恢复一次，APS 条目的作者姓前就多一个「|」；没有稿件号的中文标题网站稿件共用一个键
  if ((await getTrackIds('aps').catch(() => [])).length) await updateVault((v) => {
    if (v.track?.aps) v.track.aps = parseApsEntries(v.track.aps.join('\n'));
  });
  // 一次写回，避免旧网站和新期刊同时刷新同一篇。
  await serial(async () => {
    const { items = {}, removedItems = {}, removedAccounts = {}, 'state:scholarone': s1 = {}, 'state:rex': rexState = {},
      'state:web': web = {}, 'state:aip': aip = {} } = await chrome.storage.local.get(
      ['items', 'removedItems', 'removedAccounts', 'state:scholarone', 'state:rex', 'state:web', 'state:aip']);
    migrateS1(items, removedItems, removedAccounts, s1, rexState);
    for (const it of Object.values(items)) if (it.platform === 'rex') mergeOwners(it, []);
    rekeyLegacy(items);
    await stripTrackingUrls(items);
    const em = migrateEm(items, web);
    const moved = migrateEjp(items, web, aip);
    await chrome.storage.local.set({ items, removedItems, removedAccounts, 'state:scholarone': s1, 'state:rex': rexState,
      ...((em || moved) && { 'state:web': web }), ...(moved && { 'state:aip': aip }) });
  });
  // 0.8.1 及以前断开的平台（connected 是 false，从没连接过的没有这一项）：打开它的页面时不再自动连上
  for (const id of Object.keys(SESSION_SITES)) await updatePlatformState(id, (st) => (st.connected === false && st.off === undefined ? { ...st, off: true } : st));
  // 0.11.0 及以前：ScholarOne 新版页面 /site/<期刊>/… 被记成了期刊「site」
  const bogus = (k) => /^(mc\d+\/)?site$/.test(k);
  await updatePlatformState('scholarone', (st) => {
    if (!Object.keys(st.tokens || {}).some(bogus)) return st;
    const keep = (o) => o && Object.fromEntries(Object.entries(o).filter(([k]) => !bogus(k)));
    return { ...st, tokens: keep(st.tokens), names: keep(st.names) };
  });
}

/** 安装或更新后，给已经打开的平台页面补上页面脚本：你已登录的 ScholarOne 页面可以马上提供会话令牌。 */
const STATIC_MATCHES = chrome.runtime.getManifest().content_scripts.flatMap((c) => c.matches);

function injectInto(tabId) {
  // 页面脚本自带防重复；休眠中的标签页注入会一直挂起，所以限时
  const run = chrome.scripting.executeScript({ target: { tabId }, files: ['content/login.js'] }).catch(() => {});
  return Promise.race([run, sleep(5000)]);
}

async function injectIntoOpenTabs() {
  const tabs = await chrome.tabs.query({ url: STATIC_MATCHES });
  await Promise.all(tabs.filter((t) => !t.discarded && !t.frozen).map((t) => injectInto(t.id)));
}

// 休眠的标签页等你切回去时再补
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  const [hit] = await chrome.tabs.query({ url: STATIC_MATCHES }).then((ts) => ts.filter((t) => t.id === tabId));
  if (hit && !isWorkerTab(tabId)) injectInto(tabId);
});
chrome.runtime.onStartup.addListener(async () => {
  await setActionTitle();
  await ensureAlarms();
  await syncScriptsOnEvent();
  await forgetTabs();
  chrome.alarms.create('startup', { delayInMinutes: 0.5 });
});

/** 关闭验证标签页或重启浏览器后，清掉对应的验证提示。 */
async function forgetTabs(removed) {
  if (removed && !await forgetHanded(removed)) return;
  const changed = await serial(async () => {
    const { platforms = {}, 'state:aip': st } = await chrome.storage.local.get(['platforms', 'state:aip']);
    let dirty = false;
    async function clean(p, id, site) {
      if (!p?.tabId && !p?.windowId) return;
      if (removed ? p.tabId !== removed : await handedTab(p.tabId, id, site)) return;
      delete p.windowId; // 升级前的窗口编号只能丢弃，不能当作标签页编号。
      p.tabId = null;
      if (p.status === 'need-human') p.message = null;
      dirty = true;
    }
    for (const [id, p] of Object.entries(platforms)) await clean(p, id);
    for (const [site, journal] of Object.entries(st?.sites || {})) await clean(journal.check, 'aip', site);
    if (dirty) await chrome.storage.local.set({ platforms, ...(st && { 'state:aip': st }) });
    return dirty;
  });
  if (changed) await updateBadge();
}

async function focusHandedTab(tabId) {
  const tab = await handedTab(tabId);
  if (!tab) {
    await forgetTabs();
    return openPanel();
  }
  try {
    const { windowId } = await chrome.tabs.update(tabId, { active: true });
    const { state } = await chrome.windows.get(windowId);
    await chrome.windows.update(windowId, state === 'minimized' ? { state: 'normal', focused: true } : { focused: true });
  } catch {
    return openPanel();
  }
}

// 关闭整个窗口时，每个标签页也会分别触发 onRemoved。
chrome.tabs.onRemoved.addListener(forgetTabs);
// 扩展更新、后台重启后也核对会话内的原标签页，不能用持久化的旧编号操作标签页。
forgetTabs();
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'tick') runDue('定时');
  else if (a.name === 'startup') runDue('浏览器启动');
  else if (a.name === 'installed') runDue('安装或更新');
  else if (a.name.startsWith('soon:aip:')) enqueue('aip', { reason: '期刊已登录', sites: [a.name.slice(9)], recovery: true });
  // 旧版本的整组闹钟不代表某一家已验证。
  else if (a.name.startsWith('soon:')) enqueue(a.name.slice(5), { reason: '账号或登录有更新', scheduled: a.name === 'soon:aip' });
});

// ───────────────────────── 页面脚本的消息 ─────────────────────────

// 已添加的期刊才参与登录。页面上的账号类型只用于显示和手动登录，自动登录前重新读公开表单。
async function identifyEm(page, identity) {
  const code = classicPageCode(page);
  if (!code || !await chrome.permissions.contains({ origins: emOrigins(false) })) return null;
  identity ??= await readEmIdentity({ request, extract }, code);
  if (typeof identity !== 'boolean') return null;
  if (page.emIdentity !== identity) await updatePlatformState('web', (st) => {
    const cur = st.pages?.[page.site];
    if (classicPageCode(cur) !== code) return st;
    return { ...st, pages: { ...st.pages, [page.site]: { ...cur, emIdentity: identity } } };
  });
  return emAccount(code, identity);
}

function emSender(sender) {
  const code = classicCode(sender.url) || classicIdentityCode(sender.url);
  // 只允许本刊自己的内嵌页面。统一登录只在顶层页面。
  if (!code || (sender.frameId && (classicCode(sender.url) !== code || classicCode(sender.tab.url) !== code))) return null;
  return code;
}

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
    await settleCapture(tabId, sender.url, msg.loginForm, msg.loginError, 'em', msg.authorPage);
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
  if (author || msg.loginForm || msg.loginError) await settleCapture(tabId, sender.url, false, !author, id);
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
    await settleCapture(tabId, sender.url, false, false, platform);
    if (page.status === 'expired') retrySoon('web', 1);
    return;
  }
  if (msg.login) {
    await settleCapture(tabId, sender.url, true, true, platform);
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
        const login = await settleCapture(tabId, sender.url, !!msg.loginForm, !!msg.loginError, msg.platform, msg.authorPage);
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
      await settleCapture(tabId, sender.url, false, true, msg.platform);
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

/**
 * 你在网页上手动登录时，记下账号用于以后的自动登录。
 * 点登录的那一刻还不知道密码对不对，所以先暂存在内存（storage.session，不落盘），
 * 等同一个标签页打开的下一个页面不再是登录页，才算登录成功、加密保存。
 */
async function captureCredential(msg, sender) {
  if (isWorkerTab(sender.tab?.id) || !(await getSettings()).captureLogins) return { ok: false };
  // 页面上手动登录用该期刊的账号标识核对。通用 aip 账号只允许发往 Peer X-Press。
  let credential = msg.platform === 'aip' ? `aip:${pxpSite(sender.url)}` : msg.platform;
  let emSite;
  if (msg.platform === 'em') {
    const code = emSender(sender);
    emSite = 'editorialmanager.com/' + code;
    const page = (await getPlatformState('web')).pages?.[emSite];
    if (!code || classicPageCode(page) !== code || typeof page.emIdentity !== 'boolean') return { ok: false };
    credential = emAccount(code, page.emIdentity);
    if (!credentialOriginOk(credential, sender.url, code)) return { ok: false };
  } else if (msg.platform === 'dove') {
    // 两个登录入口都能记手动输入，自动填表只允许 login.php。
    if (sender.frameId || !/^https:\/\/www\.dovepress\.com\/login(?:_required)?\.php$/.test(sender.url)) return { ok: false };
  } else if (msg.platform === 'scholastica') {
    // 手动输入只认登录页，后台续登只向登录接口提交。
    if (sender.frameId || !/^https:\/\/app\.scholasticahq\.com\/login\/?(?:[?#]|$)/.test(sender.url)) return { ok: false };
  } else if (!credentialOriginOk(credential, sender.url)) return { ok: false };
  const def = SESSION_SITES[msg.platform];
  if (def) {
    const state = await getPlatformState(msg.platform);
    if (msg.platform === 'editorialsystem' && (sender.frameId || !Object.hasOwn(state.sites || {}, esJournal(sender.url)))) return { ok: false };
    if (state.off || (msg.platform === 'aip' && ejpOff(state).includes(ejpCredFamily(credential))) || (def.connectFirst && !def.autoConnect && !state.connected)) return { ok: false };
  }
  const key = `capture:${sender.tab.id}`;
  if (def?.twoStep || (emSite && credential === 'emsubmit')) {
    if (msg.username && !msg.password) {
      await chrome.storage.session.set({ [key]: { platform: msg.platform, emSite, username: msg.username, at: Date.now() } });
      return { ok: true };
    }
    if (!msg.username) {
      const staged = (await chrome.storage.session.get(key))[key];
      if (staged?.platform === msg.platform && staged.emSite === emSite && Date.now() - staged.at < 300000) msg.username = staged.username;
    }
  }
  if (!msg.username || !msg.password) return { ok: false };
  // ORCID 账号：只在你用 ORCID 登录支持的投稿网站时记下（为别的事登录 ORCID 不记）
  const orcid = msg.platform === 'orcid' ? orcidReturnOf(sender.url) : null;
  if (msg.platform === 'orcid' && (!orcid || await ejpCredOff(orcid))) return { ok: false };
  if (SESSION_SITES[orcid]?.connectFirst && !(await getPlatformState(orcid)).connected) return { ok: false };
  const site = msg.platform === 'scholarone' ? s1SiteOf(sender.url) : msg.platform === 'aip' ? pxpSite(sender.url)
    : msg.platform === 'ame' ? ameLoginJournal(sender.url)
    : msg.platform === 'editorialsystem' ? esJournal(sender.url) : undefined;
  if (site === null) return { ok: false };
  // 已移除的账号连临时密码也不保留。仍需等作者页确认，以便拦住这个会话的稿件。
  const blocked = await removedLogin(credential, msg.username, site);
  const staged = { platform: msg.platform, ...(emSite && { emSite, credential }), site, orcid, journal: cut(msg.journal, 120), username: msg.username, ...(blocked ? { blocked } : { password: msg.password }), host: new URL(sender.url).host, at: Date.now() };
  await chrome.storage.session.set({ [key]: staged });
  return { ok: true, pending: true };
}

/**
 * platform：登录后打开的页面属于哪个平台。只认同一个平台记下的账号（IEEE 在 ieee.org 登录后会到 Author Portal；
 * AIP 要是同一本期刊）：同一个标签页转去了别的平台，不能当作刚才那次登录成功了。
 */
async function settleCapture(tabId, url, loginForm, loginError, platform, authorPage = false) {
  const key = `capture:${tabId}`;
  const c = (await chrome.storage.session.get(key))[key];
  if (!c) return;
  // ORCID：登录后同一个标签页到了授权页（还是 orcid.org），或回到了它在给登录的平台
  const same = c.platform === platform || (c.platform === 'ieee' && platform === 'rex') || (c.platform === 'orcid' && c.orcid?.split(':')[0] === platform);
  if (!same || (c.platform === 'aip' && new URL(url).host !== c.host)) return;
  if (platform === 'ame' && !loginError && ameJournal(url) !== c.site) return;
  if (platform === 'editorialsystem' && (esJournal(url) !== c.site || (!loginError && !loginForm && !authorPage))) return;
  if (platform === 'em') {
    const code = classicCode(url) || classicIdentityCode(url);
    if (!code || c.emSite !== 'editorialmanager.com/' + code) return;
    if (!loginError && !loginForm && (!authorPage || !classicCode(url))) return;
  }
  const fresh = Date.now() - c.at < 5 * 60000;
  if (fresh && !loginError) {
    if (!c.password && !c.blocked) return;
    if (c.platform === 'orcid' && platform === 'orcid' && !/^\/oauth\//.test(new URL(url).pathname)) return;
    if (platform === 'scholarone' && (s1SiteOf(url) !== c.site || !authorPage)) return;
    if (SESSION_SITES[platform] && !SESSION_SITES[platform].pages.test(url)) return;
    if (platform === 'tcct' && !new URL(url).pathname.endsWith('/author.php')) return;
  }
  // 跳到了别的站的登录页（例如统一登录的中转），继续等
  if (fresh && loginForm && new URL(url).host !== c.host) return;
  await chrome.storage.session.remove(key);
  // 又回到登录页，或出现登录错误页（PaperPlaza 密码错时是一个没有密码框的错误页），多半是密码错了；太久没有结果也丢弃
  if (!fresh || loginForm || loginError || !(await getSettings()).captureLogins) return;
  return saveCaptured(c);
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
async function connectSession(id, tabs, reason, { manual = false, code } = {}) {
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
    await settleCapture(tabs[0].id, tabs[0].url, false, false, id);
  }
  const checking = (await byId[id].enabled(await makeCtx(byId[id]))) && (!was || added || manual);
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

async function ejpCredOff(id) {
  const family = id && ejpCredFamily(id);
  return family && ejpOff(await getPlatformState('aip')).includes(family);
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
  for (const [key, c] of Object.entries(await chrome.storage.session.get(null))) {
    if (key.startsWith('capture:') && ((c?.platform === 'aip' && ejpFamily(c.site) === family) ||
        (c?.orcid && ejpCredFamily(c.orcid) === family))) await chrome.storage.session.remove(key);
  }
  await syncLoginScripts();
  await updateBadge();
  return { ok: true };
}

// 总页不是期刊登录页。按分刊检查权限，一批新期刊只排一次查询，未授权的留给弹窗一次申请。
async function noticeNatureSpd(tabId, manual = false) {
  const started = epoch;
  if (isWorkerTab(tabId)) return null;
  const [frame] = await chrome.scripting.executeScript({ target: { tabId }, func: readNatureSites, args: [NATURE_SPD] }).catch(() => []);
  const sites = frame?.result;
  if (!sites?.length) return null;
  const st = await getPlatformState('aip');
  const patterns = [new URL(NATURE_SPD).origin + '/*', ...sites.map(pxpPattern)];
  const allowed = await granted(patterns);
  const origins = patterns.filter((o) => !allowed.includes(o));
  const journals = sites.filter((site) => allowed.includes(pxpPattern(site)));
  if (clearing || started !== epoch) return null;
  if (!manual && ejpOff(st).includes('springer-nature')) return { off: true, origins };
  if (journals.length && (manual || !st.connected || journals.some((site) => !st.sites?.[site]))) {
    const tabs = journals.map((site) => ({ url: pxpHome(site) }));
    await connectSession('aip', tabs, '打开了 Nature 跨刊账户页', { manual });
  } else {
    for (const site of journals) if (aipWaiting(st, pxpHome(site))) retrySoon('aip:' + site, 1);
  }
  return { origins };
}

// ACS 回跳时可能先显示看板，随后才换好会话。手动接管的标签页短暂重试 users/me，
// 成功才确认登录并直接排队。SPA 路由和加载完成事件可能指向同一次登录。
const checkingAcs = new Set();
async function noticeAcsDashboard(tabId, tab) {
  const started = epoch;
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
    const deadline = Date.now() + 15000;
    for (const delay of [0, 1000, 2000, 4000, 6000]) {
      if (delay) await sleep(delay);
      if (clearing || started !== epoch || !(await getPlatformState('acs')).connected) return;
      if (delay && (Date.now() > deadline || !(await handed()))) return;
      const page = await acsInTab(tabId, true).catch(() => null);
      if (page?.kind === 'signed-in') {
        if (clearing || started !== epoch || !(await getPlatformState('acs')).connected) return;
        await settleCapture(tabId, tab.url, false, false, 'acs');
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
    const key = 'capture:' + tabId;
    const pending = (await chrome.storage.session.get(key))[key];
    const capturing = pending?.platform === 'spie';
    if (!capturing && !await sessionStuck('spie')) return;
    if (await spieSignedIn(tabId, capturing ? pending.username : undefined)) {
      if (capturing && (await chrome.storage.session.get(key))[key]?.at === pending.at)
        await settleCapture(tabId, tab.url, false, false, 'spie');
      await retrySoonIfStuck('spie', 1, tab);
    }
    return;
  }
  // OpenReview 也会在同一页切换路由。首页允许匿名打开，必须确认已拿到登录档案才记账号。
  if ((info.status === 'complete' || (info.url && tab.status === 'complete')) && /^https:\/\/openreview\.net\//.test(tab.url || '')) {
    if (!(await getPlatformState('openreview')).connected) return;
    if (credentialOriginOk('openreview', tab.url)) return injectInto(tabId);
    if (SESSION_SITES.openreview.pages.test(tab.url) && await openreviewProfile().catch(() => null)) {
      await settleCapture(tabId, tab.url, false, false, 'openreview');
      await retrySoonIfStuck('openreview', 1, tab);
    }
    return;
  }
  if ((info.status === 'complete' || info.url) && SESSION_SITES.science.pages.test(tab.url)) {
    if (!(await getPlatformState('science')).connected) return;
    const key = `capture:${tabId}`;
    const pending = (await chrome.storage.session.get(key))[key];
    if (pending?.platform !== 'science' && !await sessionStuck('science')) return;
    if (await scienceSignedIn(request, pending?.username).catch(() => false)) {
      // 接口返回前可能又提交了另一个账号。
      if ((await chrome.storage.session.get(key))[key]?.at !== pending?.at) return;
      await settleCapture(tabId, tab.url, false, false, 'science');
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
    const page = await dashboardInTab(tabId).catch(() => null);
    if (page?.kind === 'ready' || page?.kind === 'empty') {
      await settleCapture(tabId, tab.url, false, false, 'tandf');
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
  const started = epoch;
  const st = await getPlatformState(id);
  if (st.off || (id === 'aip' && ejpOff(st).includes(ejpFamily(pxpSite(tab.url))))) return;
  if (id === 'ijs' || id === 'scholastica') {
    if (!st.connected && id === 'ijs' && !/#\/v2\/home\/submitted\/?(?:\?|$)/.test(tab.url)) return;
    if ((!st.connected || id === 'scholastica') && !await chrome.permissions.contains({ origins: platformOrigins(id) })) return;
    const key = 'capture:' + tab.id;
    const pending = (await chrome.storage.session.get(key))[key];
    const capturing = pending?.platform === id;
    if (st.connected && !capturing && !await sessionStuck(id)) return;
    const signedIn = id === 'ijs' ? ijsSignedIn : scholasticaUser;
    if (!await signedIn(request, capturing ? pending.username : undefined).catch(() => false)
        || (await chrome.storage.session.get(key))[key]?.at !== pending?.at) return;
  }
  if ((id === 'oae' || id === 'edas') && !await chrome.permissions.contains({ origins: platformOrigins(id) })) return;
  if (Object.hasOwn(FRONTIERS, id)) {
    if (!st.connected) {
      if (!SESSION_SITES[id].autoConnect || !await chrome.permissions.contains({ origins: platformOrigins(id) })) return;
    } else {
      // 官网也有普通文章页。只在本标签页有待确认的账号，或平台在等登录时查询。
      const key = 'capture:' + tab.id;
      const pending = (await chrome.storage.session.get(key))[key];
      if (pending?.platform !== id && pending?.orcid !== id && !await sessionStuck(id)) return;
    }
    if (!await frontiersProjects(request, id).catch(() => null)) return;
  }
  if (id === 'yiigle') {
    if (!await chrome.permissions.contains({ origins: platformOrigins(id) })) return;
    if (!await yiigleSignedIn(tab) || clearing || started !== epoch) return;
    const journal = SESSION_SITES[id].journalOf(tab.url);
    await updatePlatformState(id, cur => cur.off ? cur : { ...cur, journal });
  }
  if (id === 'emsubmit') {
    const journal = emJournal(tab.url);
    if (!journal || !await chrome.permissions.contains({ origins: platformOrigins(id) })) return;
    if (!await emSignedIn(request, journal).catch(() => false) || clearing || started !== epoch) return;
    await updatePlatformState(id, (cur) => cur.off ? cur : { ...cur, journal });
  }
  const code = SESSION_SITES[id].journalFromPage?.(tab.url);
  if (code && !await chrome.permissions.contains({ origins: platformOrigins(id) })) return;
  if (['mdpi', 'snapp', 'wiley', 'ame', 'oae', 'edas'].includes(id)) {
    const [frame] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: signedDashboard, args: [id, tab.url] }).catch(() => []);
    if (!frame?.result) return;
  }
  if (clearing || started !== epoch) return;
  if (!st.connected || (code && !st.sites?.[code]) || (id === 'aip' && !st.sites?.[pxpSite(tab.url)])) {
    await connectSession(id, [tab], `打开了 ${SESSION_SITES[id].name} 的页面`, { code });
    return;
  }
  if (id === 'aip') {
    if (aipWaiting(st, tab.url)) {
      const site = pxpSite(tab.url);
      // 本人已经在交接的标签页完成登录。之后若后台仍被拦，允许重新由工作标签页读取。
      if (await handedTab(tab.id, id, site)) await forgetHanded(tab.id);
      retrySoon('aip:' + site, 1);
    }
  } else {
    await settleCapture(tab.id, tab.url, false, false, id);
    if (code && st.expired?.includes(code)) return retrySoon(id, 1);
    await retrySoonIfStuck(id, 1, tab);
  }
}

/** 这本 AIP 期刊在等你：登录过期了、要过人机验证，或者加进来以后还没读成功过。 */
function aipWaiting(st, url) {
  const site = pxpSite(url);
  return !!site && (!!st.expired?.includes(site) || !!st.verify?.includes(site) || (!!st.sites?.[site] && !st.sites[site].okAt));
}

async function sessionStuck(id) {
  const { platforms = {} } = await chrome.storage.local.get('platforms');
  return ['need-human', 'need-credential', 'blocked', 'disabled', 'auth-rejected'].includes(platforms[id]?.status);
}

/** 你在网页上处理好了（登录、过了验证码），平台却还停在"需要处理"时，不等 12 小时，尽快再查一次。 */
async function retrySoonIfStuck(id, minutes, tab) {
  if (!await sessionStuck(id)) return;
  if (tab && await handedTab(tab.id, id)) await forgetHanded(tab.id);
  await retrySoon(id, minutes);
}

/** 正在查询时也设：你可能刚好在这次查询途中登录，它的结果不算数（到时还在查就排在后面）。 */
function retrySoon(id, minutes) {
  const name = `soon:${id}`;
  if (id !== 'scholarone') return chrome.alarms.create(name, { delayInMinutes: minutes });
  // 登录、首次进入作者中心和随后翻页共用一个闹钟。串行比较，避免 15 分钟重试推迟已安排的首次查询。
  return serial(async () => {
    const pending = await chrome.alarms.get(name);
    if (!pending || pending.scheduledTime > Date.now() + minutes * 60000)
      await chrome.alarms.create(name, { delayInMinutes: minutes });
  });
}

/** 把 ScholarOne 站点加进要查询的列表。 */
const addS1Site = (site) => saveSettings((s) => (s.scholaroneSites.includes(site) ? {} : { scholaroneSites: [...s.scholaroneSites, site] }));

/** 记下 ScholarOne 页面顶部的期刊名（登录页、作者中心都有）：没有稿件时也能据此判断是不是 IEEE 期刊。 */
async function rememberS1Name(site, journal) {
  const name = cut(journal, 120);
  if (!name || !S1_SITE.test(site || '')) return;
  await updatePlatformState('scholarone', (st) => (st.names?.[site] === name ? st : { ...st, names: { ...st.names, [site]: name } }));
}

/** ScholarOne 站点是不是 IEEE 期刊：和账号页同一套规则（lib/view.js 的 familyOfS1）。 */
async function isIeeeS1Site(site) {
  const { items = {} } = await chrome.storage.local.get('items');
  const s1 = await getPlatformState('scholarone');
  const clues = makeS1Clues({ rex: await getPlatformState('rex'), chosen: s1.families || {}, manual: (await getSettings()).scholaroneSites, items, names: s1.names || {} });
  return familyOfS1(site, clues).id === 'ieee';
}

// 手动登录 ReX 后记住稳定用户编号与登录名的对应关系。
async function rememberLogin(owner) {
  if (!owner?.loginId) return;
  await serial(async () => {
    const { accountLinks = {} } = await chrome.storage.local.get('accountLinks');
    accountLinks[owner.accountId] = owner;
    await chrome.storage.local.set({ accountLinks });
  });
}

async function removedLogin(id, username, site) {
  if (!supportsOwners(id)) return;
  const { removedAccounts = {} } = await chrome.storage.local.get('removedAccounts');
  if (!Object.keys(removedAccounts).length) return;
  const ids = id === 'scholarone' ? ['scholarone:' + site, ...(!site.includes('/') && await isIeeeS1Site(site) ? [id] : [])] : [id];
  for (const key of ids) {
    const login = await loginOwner(key, username);
    if (login && removedAccounts[login.accountId]) return login;
  }
}

async function saveCaptured(c) {
  if (c.platform === 'orcid') return await ejpCredOff(c.orcid) ? undefined : saveOrcid(c);
  const adapterId = c.emSite ? 'web' : adapterOfCred(c.platform);
  const myEpoch = epoch;
  const myGen = generation[adapterId];
  const { creds = {} } = await readVault();
  let id = c.platform;
  if (journalXAccount(id) && !classicJournalX((await getPlatformState('web')).pages?.[id.slice(9)])) return;
  if (id.startsWith('ojs:') && !ojsPage((await getPlatformState('web')).pages?.[id.slice(4)])) return;
  if (c.emSite) {
    const page = (await getPlatformState('web')).pages?.[c.emSite];
    const code = classicPageCode(page);
    if (!code || emAccount(code, page.emIdentity) !== c.credential) return;
    id = c.credential;
  }
  const blocked = c.blocked || await removedLogin(id, c.username, c.site);
  if (c.emSite) await setEmLogin(c.emSite, blocked || await loginOwner(id, c.username));
  if (blocked) return blocked;
  if (c.platform === 'scholarone') {
    // 默认的 ScholarOne 账号是 IEEE 期刊用的（在 IEEE 卡里）：别的出版社的期刊（Wiley、Taylor & Francis……）上的登录
    // 存成这本期刊自己的账号，免得没投过 IEEE 的人在 IEEE 卡里看到自己的账号
    await rememberS1Name(c.site, c.journal);
    const own = s1Credentials(creds, c.site);
    const saved = own.find((x) => sameLogin(x, c));
    const shared = !c.site.includes('/') && await isIeeeS1Site(c.site);
    // 仍按原范围保存。新增的单刊登录不覆盖默认账号，也不把它的密码发给其他刊。
    const knownDefault = credentialRows(creds.scholarone).some((x) => sameLogin(x, c) && x.password === c.password);
    if (!shared || saved || (!knownDefault && (creds.scholarone || own.length)))
      id = saved?.id || `scholarone:${c.site}`;
  } else if (c.platform === 'aip') id = `aip:${c.site}`; // 各期刊账号分开：记在这本期刊上，不当通用账号
  const cur = creds[id];
  const changed = cur?.rejected || !(cur && cur.username === c.username && cur.password === c.password);
  // 写入前再看一次：这期间你断开了它、删了账号或全部清除，就不记了
  if (SESSION_SITES[c.platform] && ((await getPlatformState(c.platform)).off || await ejpCredOff(id))) return;
  if (myEpoch !== epoch || myGen !== generation[adapterId]) return;
  // 记下账号不发通知（不用你做什么），账号页里能看到
  if (changed) {
    invalidate(adapterId);
    if (id === 'emsubmit') invalidate(c.emSite ? 'emsubmit' : 'web');
    if (!await setCredential(id, c.username, c.password, 'captured')) return;
    await log(B('账号', 'Account'), B(`已记住 ${id} 的账号（来自你的手动登录）`, `Saved ${id} from manual sign-in`));
  }
  const login = await loginOwner(id, c.username);
  if (login) await updatePlatformState(id === 'emsubmit' ? 'web' : adapterId, (st) => {
    const next = confirmedLogin(st, login.accountId);
    if (id === 'ieee') next.rexAccount = login.accountId;
    if ((id === 'ieee' || c.platform === 'scholarone') && st.rotationStopped) next.rotationStopped = false;
    if (c.platform === 'scholarone' && st.rotationRejected) {
      next.rotationRejected = { ...st.rotationRejected };
      delete next.rotationRejected[c.site + ':' + login.accountId];
    }
    return next;
  });
  // 这个密码刚刚登录成功：之前"被拒"的记录作废
  await clearNoSession(adapterId);
  if (byId[adapterId]?.rejectsPerSite && c.site) await updatePlatformState(adapterId, (st) => {
    const { [c.site]: _, ...rejected } = st.rejected || {};
    return { ...st, rejected };
  });
  const { platforms = {} } = await chrome.storage.local.get('platforms');
  const p = platforms[adapterId] || {};
  if (p.rejectedStamp) await setPlatformStatus(adapterId, { rejectedStamp: null });
  if (changed || p.status !== 'ok') await retrySoon(adapterId === 'aip' ? id : adapterId, 1);
  return login;
}

/** 用 ORCID 账号登录的平台（你用 ORCID 登录过的，加上 SIAM：它没有密码时本来就走 ORCID）。 */
async function orcidAdapters() {
  const used = Object.keys((await getPlatformState('orcid')).usedBy || {}).map((k) => k.split(':')[0]);
  return [...new Set([...used, 'aip'])];
}

/** ORCID 账号换了（记下、填写、允许访问 orcid.org）：用它的平台卡在登录过期的，一分钟后再查。 */
async function retryOrcidUsers() {
  for (const id of await orcidAdapters()) await retrySoonIfStuck(id, 1);
}

/** 你用 ORCID 登录投稿网站时记下的 ORCID 账号。 */
async function saveOrcid(c) {
  const myEpoch = epoch;
  const cur = (await readVault()).creds?.orcid;
  if (myEpoch !== epoch) return;
  await noteOrcidUse(c.orcid);
  if (!cur || cur.username !== c.username || cur.password !== c.password) {
    await setCredential('orcid', c.username, c.password, 'captured');
    await log(B('账号', 'Account'), B('已记住 ORCID 账号（来自你的手动登录）', 'Saved the ORCID account from manual sign-in'));
  }
  await retryOrcidUsers();
}

// ───────────────────────── 其他投稿网站（通用识别） ─────────────────────────

const WEB_SCRIPT = 'web-capture';
const LOGIN_SCRIPT = 'login-extra';
const cut = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** 动态注册的页面脚本：matches 为空时注销。排成一队，免得同时注册同一个 id 报错。 */
let scriptChain = Promise.resolve();
function syncScript(def, { background = false } = {}) {
  const run = async () => {
    for (const retry of [false, true]) {
      try {
        const [cur] = await chrome.scripting.getRegisteredContentScripts({ ids: [def.id] });
        if (!def.matches.length) return cur && await chrome.scripting.unregisterContentScripts({ ids: [def.id] });
        return await (cur ? chrome.scripting.updateContentScripts([def]) : chrome.scripting.registerContentScripts([def]));
      } catch (e) {
        // 在队列内重试一次，避免旧配置覆盖后来的权限变更。
        if (!retry) { await sleep(300); continue; }
        if (!background) throw e; // 手动操作和备份恢复需要向界面报告失败
        await log(B('页面脚本', 'Content script'), `${def.id}: ${e?.message || e}`, 'warn');
      }
    }
  };
  return (scriptChain = scriptChain.then(run, run));
}

// 安装、启动和权限事件没有调用方接收错误。单个脚本注册失败时，继续其余注册和调度。
async function syncScriptsOnEvent() {
  await syncWebScripts({ background: true });
  await syncLoginScripts({ background: true });
}

const granted = async (patterns) => (await Promise.all(patterns.map(async (o) => ((await chrome.permissions.contains({ origins: [o] })) ? o : null)))).filter(Boolean);

/** 你添加的网站：允许后台更新的，注入识别脚本。 */
async function syncWebScripts(options) {
  const { pages = {} } = await getPlatformState('web');
  // GEMS 同一页可能有多种身份，不能用只含表格的页面快照更新。
  const matches = await granted([...new Set(Object.values(pages).filter((p) => !pxpSite(p.url) && !isSubmitUrl(p.url) && !ivyspringJournal(p.url) && !isReviewerHub(p.url)
    && !isJournalX(p.url) && !qinyunPage(p.url) && !hotcrpPage(p)).map((p) => originPattern(p.url)))]);
  await syncScript({ id: WEB_SCRIPT, matches, js: ['content/capture.js'], runAt: 'document_idle', allFrames: true }, options);
  const classic = matches.filter((o) => o === EM_CLASSIC + '/*');
  await syncScript({ id: 'em-login', matches: classic, js: ['content/login.js'], runAt: 'document_idle', allFrames: true }, options);
  const journals = Object.values(pages).filter(classicJournalX);
  const allowed = await granted([...new Set(journals.map((p) => originPattern(p.url)))]);
  const journalX = journals.filter((p) => allowed.includes(originPattern(p.url)))
    .flatMap((p) => ['authorLogOn.action', 'Login.action', 'author/Author.action'].map((path) => 'https://' + p.site + '/' + path + '*'));
  await syncScript({ id: 'journalx-login', matches: journalX, js: ['content/login.js'], runAt: 'document_idle' }, options);
  const ojs = Object.values(pages).filter((p) => ojsPage(p) && matches.includes(originPattern(p.url)))
    .flatMap((p) => ojs2Route(new URL(p.url))?.match ||
      ['login', 'dashboard', 'submissions'].map((path) => 'https://' + p.site + '/' + path + '*'));
  await syncScript({ id: 'ojs-login', matches: [...new Set(ojs)], js: ['content/ojs.js'], runAt: 'document_idle' }, options);
}

// eJournalPress 只给已授权的期刊注入。SIAM 和 msubmit 的通配权限来自清单，其他站点逐个申请。
async function syncLoginScripts(options) {
  const { sites } = await getPlatformState('aip');
  const journals = Object.keys(sites || {}).filter((site) => PXP_SITE.test(site) && pxpNeedsGrant(site)).map(pxpPattern);
  const origins = [...Object.values(LOGIN_PERMISSION), SITE_PERMISSION.nestor, SITE_PERMISSION.easychair, SITE_PERMISSION.editorialsystem, SITE_PERMISSION.dove, SITE_PERMISSION.peerj, SITE_PERMISSION.optica, SITE_PERMISSION.ijs, SITE_PERMISSION.scholastica, ...platformOrigins('inderscience'), SITE_PERMISSION.science, ORCID_PERMISSION, SIAM_PERMISSION, MSUBMIT_PERMISSION, ...journals];
  const matches = await granted([...new Set(origins)]);
  await syncScript({ id: LOGIN_SCRIPT, matches, js: ['content/login.js'], runAt: 'document_idle' }, options);
  // 只有登录页能看到密码被拒的响应，在网站保存 fetch 引用前开始监听。
  await syncScript({ id: 'science-response', matches: matches.includes(SITE_PERMISSION.science) ? [SITE_PERMISSION.science.slice(0, -1) + 'scc/*'] : [],
    js: [SESSION_SITES.science.loginObserver], world: 'MAIN', runAt: 'document_start' }, options);
  const oaePages = await granted([SITE_PERMISSION.oae]);
  await syncScript({ id: 'oae-response', matches: oaePages.flatMap((o) => ['author_manuscript', 'co_authored_manscripts'].map((path) => o.slice(0, -1) + path)),
    js: ['content/oae.js'], world: 'MAIN', runAt: 'document_start' }, options);
  const logins = Object.keys(FRONTIERS).map((id) => LOGIN_PERMISSION[id]).filter((o) => matches.includes(o));
  await syncScript({ id: 'frontiers-response', matches: logins.map((o) => o.slice(0, -1) + 'people/login*'),
    js: [SESSION_SITES.frontiers.loginObserver], world: 'MAIN', runAt: 'document_start' }, options);
}

chrome.permissions.onAdded.addListener(async (p) => {
  await syncScriptsOnEvent();
  const origins = p.origins || [];
  // 刚允许访问的平台（或它的登录页，例如 auth.mdpi.com）：已经在用的马上查一次
  const own = Object.keys(SITE_PERMISSION).map((id) => [id, platformOrigins(id)]);
  for (const [id, patterns] of own) if (patterns.some((x) => origins.includes(x)) && (await byId[id].enabled(await makeCtx(byId[id])))) enqueue(id, { reason: '允许访问后' });
  if (origins.some((o) => /manuscriptcentral\.com/.test(o))) enqueue('scholarone', { reason: '允许访问后' });
  if (origins.includes(ORCID_PERMISSION)) await retryOrcidUsers();
  const known = [...own.flatMap(([, patterns]) => patterns), ORCID_PERMISSION];
  if (origins.some((o) => !/manuscriptcentral\.com/.test(o) && !known.includes(o)) && (await web.enabled(await makeCtx(web)))) enqueue('web', { reason: '允许后台更新' });
});
chrome.permissions.onRemoved.addListener(syncScriptsOnEvent);

/** 弹窗或页面脚本识别出的稿件：记下网站，合并稿件。first 为 true 时只入库，不算"新稿件"。 */
/** 网站、ScholarOne 期刊改归哪张卡（你选的为准）。网站不存在时返回 false。 */
async function setSiteFamily(kind, site, family) {
  if (!FAMILY_CHOICES[kind]?.includes(family)) return false;
  if (kind === 's1') {
    if (parseS1Site(site) !== site) return false;
    await updatePlatformState('scholarone', (cur) => ({ ...cur, families: { ...cur.families, [site]: family } }));
    return true;
  }
  let ok = false;
  await updatePlatformState('web', (cur) => {
    if (!Object.hasOwn(cur.pages || {}, site)) return cur;
    ok = true;
    return { ...cur, pages: { ...cur.pages, [site]: { ...cur.pages[site], family } } };
  });
  return ok;
}

/** create：网站不在列表里时新建（只有你点「追踪这些稿件」时），family 是弹窗里选的出版社；alive：返回 false 时不再写稿件（期间你移除了网站）。 */
async function mergeWebRows(site, rows, { url, journal, family, first = false, create = true, alive = () => true } = {}) {
  if (url) url = listUrl(url);
  const clean = rows.slice(0, 300).map((r) => ({
    id: cut(r.id, 40), title: cut(r.title, 400), status: cut(r.status, 200),
    submitted: cut(r.submitted, 40) || null, updated: cut(r.updated, 40) || null, journal: cut(r.journal, 120) || null,
  })).filter((r) => r.status && (r.id || r.title));
  const st = await updatePlatformState('web', (cur) => {
    if (!alive()) return cur;
    const pages = { ...(cur.pages || {}) };
    const prev = pages[site];
    if (!prev && !create) return cur;
    const page = prev ? { ...prev } : { site, url, journal: journal || site, addedAt: Date.now(), more: [], ...(FAMILY_CHOICES.web.includes(family) && { family }) };
    if (journal) page.journal = journal;
    // 同一网站的其他列表页（例如另一个稿件文件夹）也记下，后台一起刷新
    if (prev && url && url !== page.url && sameOrigin(url, new URL(page.url).origin) && !(page.more || []).includes(url)) page.more = [...(page.more || []), url].slice(-5);
    pages[site] = { ...page, status: 'ok', message: null, lastOkAt: Date.now(), count: prev?.count ?? clean.length };
    return { ...cur, pages };
  });
  const page = st.pages?.[site];
  if (!page || !alive()) return null;
  const visible = toItems(page, clean, classicPageCode(page) && await emLogin(site));
  // 新版 OJS 可见表格不含日期，点图标时保留接口上次读到的日期。
  if (ojsPage(page)) for (const it of visible) {
    if (!it.submittedAt) delete it.submittedAt;
    if (!it.updatedAt) delete it.updatedAt;
  }
  const changes = await applyResults(snapshot(visible), { firstRun: first, alive });
  const { items = {} } = await chrome.storage.local.get('items');
  const count = Object.values(items).filter((it) => it.platform === 'web' && it.site === site).length;
  await updatePlatformState('web', (cur) => {
    const p = cur.pages?.[site];
    return !alive() || !p || p.count === count ? cur : { ...cur, pages: { ...cur.pages, [site]: { ...p, count } } };
  });
  if (!alive()) return null; // 写入期间作废：刚写的稿件会被随后排队的删除清掉
  await notifyChanges(changes);
  if (!busy().includes('web')) await setPlatformStatus('web', { status: 'ok', message: null, lastRunAt: Date.now(), lastOkAt: Date.now() });
  await updateBadge();
  return page;
}

/** 你打开已添加网站的页面时，页面脚本把页面交过来识别。 */
async function onWebPage(msg, sender) {
  if (!sender.url || isSubmitUrl(sender.url) || emJournal(sender.url) || pxpSite(sender.url) || isWorkerTab(sender.tab?.id)) return { ok: false };
  // 识别期间你移除了网站或全部清除：结果不再写回
  const gen = generation.web;
  const myEpoch = epoch;
  const site = siteOf(sender.url);
  const page = (await getPlatformState('web')).pages?.[site];
  if (!page || new URL(page.url).origin !== new URL(sender.url).origin) return { ok: false };
  const scan = await extract('webPage', String(msg.html || ''), sender.url);
  // 自动识别只认作者页：同一网站上你作为审稿人、编辑看到的稿件不是你的
  if (!scan.rows.length || scan.notAuthor) return { ok: true, rows: 0 };
  const merged = await mergeWebRows(site, scan.rows, { url: sender.url.split('#')[0], create: false, alive: () => generation.web === gen && epoch === myEpoch });
  return { ok: !!merged, rows: merged ? scan.rows.length : 0 };
}

async function clearPending(id) {
  for (const [key, c] of Object.entries(await chrome.storage.session.get(null)))
    if (key.startsWith('capture:') && c?.platform === id) await chrome.storage.session.remove(key);
}

async function clearEmPending(match) {
  for (const [key, c] of Object.entries(await chrome.storage.session.get(null)))
    if (key.startsWith('capture:') && c?.emSite && match(c)) await chrome.storage.session.remove(key);
}

async function removeWebSite(site) {
  invalidate('web'); // 先于任何 await：正在进行的查询和页面识别里有这个网站，结果不再写回
  const page = (await getPlatformState('web')).pages?.[site];
  const code = classicPageCode(page);
  await updatePlatformState('web', (cur) => {
    const { [site]: _, ...pages } = cur.pages || {};
    return { ...cur, pages };
  });
  if (code || isReviewerHub(page.url)) await serial(() => clearReviews([site]));
  if (code) {
    await clearEmPending((c) => c.emSite === site);
    await setEmLogin(site, null);
    await removeCredential('em:' + code);
  }
  if (hotcrpPage(page) || ojsPage(page) || classicJournalX(page)) {
    const id = (hotcrpPage(page) ? 'hotcrp:' : ojsPage(page) ? 'ojs:' : 'journalx:') + site;
    await clearPending(id);
    await removeCredential(id);
  }
  await deleteItems((k) => k.startsWith(`web:${site}:`));
  await syncWebScripts();
}

// ───────────────────────── 备份与恢复（加密见 lib/backup.js） ─────────────────────────

/** 备份内容：账号、设置、已连接的平台、添加的网站和稿件记录。不含日志和各网站的登录会话（换台电脑本来就要重新登录）。 */
async function collectBackup() {
  const { items = {}, removedItems = {}, removedAccounts = {}, accountLinks = {} } =
    await chrome.storage.local.get(['items', 'removedItems', 'removedAccounts', 'accountLinks']);
  const sessions = {};
  for (const k of Object.keys(SESSION_SITES)) {
    const st = await getPlatformState(k);
    // AIP 只带读成功过的期刊（只打开过登录页的不算）
    if (k === 'aip') {
      if (st.connected || ejpOff(st).length) sessions.aip = {
        connected: !!st.connected, offFamilies: ejpOff(st), peerConnected: peerConnected(st),
        sites: Object.fromEntries(Object.entries(st.sites || {}).filter(([, v]) => v.okAt).map(([site, v]) => [site, { journal: v.journal }])),
      };
    } else if (st.off) sessions[k] = { off: true };
    else if (st.connected && SESSION_SITES[k].journalFromPage) sessions[k] = { connected: true, journals: Object.keys(st.sites || {}) };
    else if (st.connected && k === 'yiigle') sessions[k] = { connected: true, journal: st.journal };
    else if (st.connected && k === 'emsubmit') sessions[k] = { connected: true, journal: emJournalCode(st.journal) };
    else if (st.connected) sessions[k] = { connected: true, sites: Object.fromEntries(Object.entries(st.sites || {}).filter(([, v]) => v.okAt).map(([site, v]) => [site, { journal: v.journal }])) };
  }
  const pages = Object.values((await getPlatformState('web')).pages || {}).map(({ site, url, journal, more, family }) =>
    ({ site, url: listUrl(url), journal, more: (more || []).map(listUrl), family }));
  for (const it of [...Object.values(items), ...Object.values(removedItems)]) if (it.platform === 'web' && it.url) it.url = listUrl(it.url);
  const s1Families = (await getPlatformState('scholarone')).families || {};
  // 推送地址和密钥仅供本机使用，换设备需重新授权。
  const { push, phones, ...settings } = await getSettings();
  return { app: 'mituan', version: chrome.runtime.getManifest().version, exportedAt: Date.now(), vault: await readVault(), settings, sessions, pages, s1Families, items, removedItems, removedAccounts, accountLinks };
}

function restoreEjp(st, src, creds, items) {
  // 本机主动断开的不从旧备份加回，备份中的断开也不能抹掉本机已有的连接。
  const sites = { ...st.sites };
  const used = new Set([...Object.keys(sites).map(ejpFamily), ...Object.keys(creds).map(ejpCredFamily)]);
  for (const it of Object.values(items)) if (it.platform === 'aip') used.add(ejpFamily(ejpItemSite(it)));
  if (peerConnected(st)) used.add('aip');
  const blocked = src.off ? EJP_FAMILIES : strArr(src.offFamilies);
  const offFamilies = EJP_FAMILIES.filter((f) => ejpOff(st).includes(f) || (blocked.includes(f) && !used.has(f)));
  if (src.connected === true && !src.off && isObj(src.sites)) {
    for (const [site, data] of Object.entries(src.sites)) {
      if (PXP_SITE.test(site) && !sites[site] && !offFamilies.includes(ejpFamily(site)))
        sites[site] = { journal: cut(data?.journal || site, 120), addedAt: Date.now(), okAt: 1 };
    }
  }
  const peer = peerConnected(st) || (!offFamilies.includes('aip') && src.connected === true && peerConnected(src) === true);
  return { ...st, sites, off: false, offFamilies, peerConnected: peer, connected: peer || Object.keys(sites).length > 0 };
}

/** 把备份并进本机（不丢本机已有的东西），然后全部查询一次。返回实际新增或更新了多少，给界面提示用。 */
async function restoreBackup(b, alive, replace) {
  const backup = cleanVault(b.vault);
  const settings = cleanSettings(b.settings);
  const known = new Set(ADAPTERS.map((a) => a.id));
  const result = { accounts: 0, links: 0, platforms: [], pages: 0, items: 0, lang: settings.lang || null };
  if (!alive()) throw new Error('Cancelled');
  for (const a of ADAPTERS) invalidate(a.id);

  // 先生成完整变更，再一次提交。排队期间被清除的恢复不能写回。
  await updateVault(async (v, patch) => {
    const count = (x) => (x.elsevier || []).length + Object.values(x.track || {}).flat().length;
    const disconnected = new Set();
    for (const id of Object.keys(SESSION_SITES)) {
      if ((await getPlatformState(id)).off) disconnected.add(id);
    }
    const stored = await chrome.storage.local.get(['items', 'removedItems', 'removedAccounts', 'accountLinks']);
    const { items = {} } = stored;
    Object.assign(patch, await restoreAccounts(stored, b, v.creds, backup.creds));
    const local = await getPlatformState('aip');
    const srcEjp = b.sessions?.aip;
    const ejp = srcEjp ? restoreEjp(local, srcEjp, v.creds || {}, items) : local;
    if (srcEjp) {
      patch['state:aip'] = ejp;
      if (ejp.connected && !local.connected) result.platforms.push(SESSION_SITES.aip.name);
    }
    const off = ejpOff(ejp);
    for (const id of Object.keys(backup.creds))
      if (disconnected.has(adapterOfCred(id)) || off.includes(ejpCredFamily(id))) delete backup.creds[id];
    const merged = mergeVault(v, backup);
    result.accounts = merged.taken + merged.additional;
    result.links = count(merged.vault) - count(v);
    const cur = await getSettings();
    for (const k of ['scholaroneSites', 'tcctConfids']) if (settings[k]) settings[k] = [...new Set([...cur[k], ...settings[k]])];
    patch.settings = { ...cur, ...settings, captureLogins: cur.captureLogins && (settings.captureLogins ?? true) };

    for (const [id, def] of Object.entries(SESSION_SITES)) {
      const src = b.sessions?.[id];
      if (!src || id === 'aip') continue;
      const st = await getPlatformState(id);
      if (st.off) continue;
      if (src.off && !st.connected) patch[`state:${id}`] = { ...st, off: true, connected: false };
      if (src.connected !== true || src.off) continue;
      if (def.journalFromPage) {
        const sites = { ...st.sites };
        if (Array.isArray(src.journals)) for (const code of src.journals.filter(def.validJournal))
          if (!Object.hasOwn(sites, code)) sites[code] = { journal: id === 'scicloud' ? code : code.toUpperCase() };
        if (!Object.keys(sites).length) continue;
        st.sites = sites;
      }
      if (id === 'yiigle' && !st.journal) {
        if (typeof src.journal !== 'string' || !/^[\w-]{1,64}$/.test(src.journal)) continue;
        st.journal = src.journal;
      }
      if (!st.connected) result.platforms.push(def.name);
      patch[`state:${id}`] = { ...st, connected: true, off: false,
        ...(id === 'emsubmit' && !st.journal && { journal: emJournalCode(src.journal) }) };
    }

    const webState = await getPlatformState('web');
    const pages = { ...webState.pages };
    const restoredSites = new Map();
    const blockedPages = new Set();
    for (const p of Array.isArray(b.pages) ? b.pages : []) {
      if (!URL.canParse(p?.url)) continue;
      const u = new URL(p.url);
      const site = hotcrpPage(p) || ojsPage(p) ? p.site : siteOf(u.href);
      if (pxpSite(u.href) && off.includes(ejpFamily(u.hostname))) {
        blockedPages.add(site);
        continue;
      }
      if (!/^https?:$/.test(u.protocol) || NATIVE_HOSTS.test(u.hostname) || u.href.startsWith(MSTRACK) || emJournal(u.href) || Object.hasOwn(pages, site)) continue;
      // 旧备份没有添加时间，按备份顺序保留第一条的原站点键和本机标记。
      if (emSite(p.site) === site) restoredSites.set(site, p.site);
      pages[site] = { site, url: listUrl(u.href), journal: cut(p.journal || site, 120), more: strArr(p.more).filter((x) => sameOrigin(x, u.origin)).map(listUrl).slice(0, 5), addedAt: Date.now(), ...(FAMILY_CHOICES.web.includes(p.family) && { family: p.family }) };
      result.pages++;
    }
    if (result.pages) patch['state:web'] = { ...webState, pages };
    const chosen = Object.entries(isObj(b.s1Families) ? b.s1Families : {}).filter(([site, f]) => parseS1Site(site) === site && FAMILY_CHOICES.s1.includes(f)).slice(0, 500);
    if (chosen.length) {
      const st = await getPlatformState('scholarone');
      patch['state:scholarone'] = { ...st, families: { ...Object.fromEntries(chosen), ...st.families } };
    }
    for (const id of disconnected) known.delete(id);
    const { add, removedItems } = restoreItems(stored, b, known, patch.accountLinks);
    patch.removedItems = removedItems;
    await stripTrackingUrls(removedItems);
    for (const [key, it] of Object.entries(add)) {
      if (it.platform === 'aip' && off.includes(ejpFamily(ejpItemSite(it)))) delete add[key];
      if (it.platform === 'web' && blockedPages.has(it.site)) delete add[key];
      if (it.platform === 'web' && it.url) it.url = listUrl(it.url);
    }
    result.items = Object.keys(add).length;
    patch.items = { ...items, ...add };
    await stripTrackingUrls(patch.items);
    rekeyLegacy(patch.items);
    const mergedWeb = patch['state:web'] || webState;
    const em = migrateEm(patch.items, mergedWeb, restoredSites);
    const moved = migrateEjp(patch.items, mergedWeb, ejp);
    if (em || moved) patch['state:web'] = mergedWeb;
    if (moved) patch['state:aip'] = ejp;
    return merged.vault;
  }, { alive, replace });
  if (settings.reviews === false) await serial(() => clearReviews());
  if (!alive()) throw new Error('Cancelled');
  await Promise.all([syncWebScripts(), syncLoginScripts()]).catch(() => { result.scriptError = true; });
  if (alive()) runAll('从备份恢复');
  return result;
}

const sameOrigin = (url, origin) => {
  try {
    return /^https?:/.test(url) && new URL(url).origin === origin;
  } catch {
    return false;
  }
};

// ───────────────────────── 追踪面板与弹窗的消息 ─────────────────────────

async function webPages({ pages = {} }) {
  return Promise.all(
    Object.values(pages)
      .sort((a, b) => a.addedAt - b.addedAt)
      .map(async (p) => ({ ...p, host: new URL(p.url).hostname, granted: await chrome.permissions.contains({ origins: [originPattern(p.url)] }) })),
  );
}

/** 密码被拒的期刊（ScholarOne、AIP 各期刊分开记）：只算现在仍在用被拒那个账号的（改了密码、删了账号的不算）。记号是「账号 id@保存时间」，和适配器里的一致。 */
function rejectedSites(platform, rejected, creds) {
  return Object.entries(rejected || {}).filter(([site, stamp]) => {
    if (platform === 'scholarone') {
      const rows = s1Credentials(creds, site);
      if (rows.length) return rows.some((c) => stamp === `${c.id}@${c.savedAt}`);
    }
    if (platform === 'aip' && pxpNeedsGrant(site) && !creds['aip:' + site]) return false;
    const id = creds[`${platform}:${site}`] ? `${platform}:${site}` : platform;
    return creds[id] && stamp === `${id}@${creds[id].savedAt}`;
  }).map(([site]) => site);
}

async function uiState() {
  // 每个键只读一次，并行等待。坏键不能拖住其余数据，也不能把读取失败当成新安装。
  const storageErrors = [];
  const platforms = new Set(['aip', 'web', 'scholarone', 'rex', 'tcct', 'orcid', ...Object.keys(SESSION_SITES),
    ...ADAPTERS.filter((a) => a.openUrlFor).map((a) => a.id)]);
  const keys = ['items', 'platforms', 'removedItems', 'accountLinks', 'removedAccounts', 'settings',
    ...Array.from(platforms, (id) => 'state:' + id)];
  const read = async (key) => {
    try {
      const value = key === 'settings' ? await withTimeout(getSettings(), 5000)
        : (await withTimeout(chrome.storage.local.get(key), 5000))[key];
      if (value !== undefined && !isObj(value)) throw new Error('Invalid storage value');
      return [key, value || {}];
    } catch {
      storageErrors.push(key);
      return [key, key === 'settings' ? DEFAULT_SETTINGS : {}];
    }
  };
  let vaultErrorType;
  const [entries, vault] = await Promise.all([
    Promise.all(keys.map(read)),
    // 账号库还有写队列和解密，留出比单次 IndexedDB 请求更长的时间。
    withTimeout(readVault(), 7000).catch((error) => {
      const cause = error?.cause || error;
      vaultErrorType = /^[A-Za-z]{1,40}$/.test(cause?.name) ? cause.name : 'Error';
      return {};
    }),
  ]);
  const all = Object.fromEntries(entries);
  const { settings, 'state:aip': journals, 'state:scholarone': s1, 'state:rex': rexState, 'state:tcct': tcctState } = all;
  const creds = await credentialSummary(vault);
  const ownSites = Object.keys(creds.creds).filter((k) => k.startsWith('scholarone:')).map((k) => k.slice(11).toLowerCase());
  const discovered = s1Sites([...(rexState.sites || []), ...Object.keys(s1.tokens || {}), ...ownSites]);
  const clues = makeS1Clues({ rex: rexState, chosen: s1.families, manual: settings.scholaroneSites, items: all.items, names: s1.names });
  const defaultSites = [...new Set([...discovered, ...(settings.scholaroneSites || [])])]
    .filter((site) => !site.includes('/') && familyOfS1(site, clues).id === 'ieee');
  const accounts = Object.values(creds.creds).filter((c) => c.accountId).flatMap(credentialRows);
  const usernames = new Map(accounts.map((c) => [c.accountId, c.username]));
  const { labels, counts } = accountView(all, usernames);
  for (const [key, label] of labels) all.items[key].accountLabel = label;
  for (const [id, entry] of Object.entries(creds.creds)) {
    if (!entry.accountId) continue;
    const st = id === 'ieee' ? rexState : id.startsWith('scholarone') ? s1 : all['state:web'];
    for (const c of [entry, ...(entry.others || [])]) {
      Object.assign(c, counts.get(c.accountId) || { count: 0, exclusive: 0 });
      c.confirmed = c.source === 'captured' || st?.confirmedLogins?.[c.accountId] >= c.savedAt;
      if (st === s1) {
        // 与 getCredentials 一致，单刊已有同名登录时不再用默认账号查该刊。
        const sites = id === 'scholarone' ? defaultSites.filter((site) =>
          !s1Credentials(creds.creds, site).some((x) => sameLogin(x, c))) : [id.slice(11).toLowerCase()];
        const status = scholaroneReadStatus(s1, sites, { id, ...c });
        c.confirmed ||= status === 'ok';
        c.rejected = status === 'rejected';
      }
    }
  }
  return {
    items: withWebFamilies(all.items, all['state:web'].pages),
    removedItems: Object.values(all.removedItems || {}).filter((it) => !it.removedWith)
      .map((it) => ({ key: it.key, venue: it.venue, manuscriptId: manuscriptIdOf(it), title: it.title })),
    platforms: all.platforms || {},
    settings,
    creds,
    storageErrors, vaultError: !!vaultErrorType, vaultErrorType,
    amsRefs: await Promise.all((vault.track?.ams || []).map(trackRef)),
    elsevierRefs: await Promise.all((vault.elsevier || []).map(trackRef)),
    discovered: {
      scholaroneSites: discovered,
      siteNames: rexState.siteNames || {},
      ieeeSites: rexState.sites || [],
      s1Families: s1.families || {},
      s1Names: s1.names || {},
      tcctConfids: tcctState.confids || [],
      s1Ungranted: await s1Ungranted(settings.scholaroneSites, rexState.sites, Object.keys(s1.tokens || {}), ownSites),
    },
    ejpOff: ejpOff(journals),
    // 已连接的平台；AIP 另外带上加进来的期刊和其中登录过期的期刊
    orcid: await orcidInfo(all['state:orcid'], vault.creds?.orcid),
    sessions: Object.fromEntries(await Promise.all(Object.keys(SESSION_SITES).map(async (k) => {
      const st = all['state:' + k];
      const sites = st.sites || {};
      const connect = {};
      const loginPermissions = {};
      const rejected = rejectedSites(k, st.rejected, creds.creds);
      if (k === 'aip' && st.connected) {
        for (const [site, s] of Object.entries(sites)) {
          if (!s.connectHost && !st.expired?.includes(site)) continue;
          const origin = ejpConnectPermission(site, s.connectHost);
          if (!origin) continue;
          connect[site] = origin;
          if ((st.expired?.includes(site) || creds.creds['aip:' + site]) &&
              !await chrome.permissions.contains({ origins: [origin] })) loginPermissions[site] = origin;
        }
      }
      // 只列登录成功过的期刊（只打开过登录页的不算）
      return [k, st.connected ? {
        journals: Object.values(sites).filter((x) => x.okAt).map((x) => x.journal),
        sites: Object.entries(sites).map(([site, x]) => [site, x.journal || site]),
        expired: (st.expired || []).map((x) => sites[x]?.journal || x),
        rejected,
        ...(k === 'aip' && { connect, loginPermissions, checks: ejpChecks(st, rejected), peerConnected: peerConnected(st) }),
      } : null];
    }))),
    // 你断开过的（打开它的页面时不会自动连上）
    sessionOff: Object.keys(SESSION_SITES).filter((k) => all['state:' + k].off),
    granted: Object.fromEntries(await Promise.all(Object.keys(SITE_PERMISSION).map(async (k) => [k, await chrome.permissions.contains({ origins: queryOrigins(k) })]))),
    loginGranted: Object.fromEntries(await Promise.all(Object.entries(LOGIN_PERMISSION).map(async ([k, o]) => [k, await chrome.permissions.contains({ origins: [o] })]))),
    s1Rejected: rejectedSites('scholarone', s1.rejected, creds.creds),
    web: await webPages(all['state:web']),
    // 错误提示只供界面使用，按状态从适配器恢复，避免更改已存的平台记录。
    adapters: ADAPTERS.map((a) => ({ id: a.id, label: a.label, errorHints: a.errorHints, openUrl: a.openUrlFor ? a.openUrlFor(all['state:' + a.id]) : a.openUrl })),
    stages: STAGES,
    running: busy(),
    ejpRunning: [...new Set([current, waiting.get('aip')].filter((j) => j?.id === 'aip')
      .flatMap((j) => j.scopes).flatMap((q) => q.sites ? q.sites.map(ejpFamily) : q.family ? [q.family] : EJP_FAMILIES))],
  };
}

async function onUiMessage(msg) {
  const started = epoch;
  const alive = () => started === epoch;
  switch (msg.type) {
    case 'ui:openPanel':
      await openPanel(msg.hash);
      return { ok: true };
    case 'ui:state':
      return uiState();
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
      if (id.startsWith('ojs:') || journalXAccount(id)) await clearPending(id);
      if (id === 'orcid') {
        await removeCredential(id);
        await log(B('账号', 'Account'), B('已删除 ORCID 账号', 'Removed the ORCID account'));
        return { ok: true };
      }
      if (id === 'emsubmit' || id.startsWith('em:')) {
        if (id === 'emsubmit') invalidate('web');
        await clearEmPending((c) => c.credential === id || (!c.credential && id === 'emsubmit'));
      }
      const pid = adapterOfCred(id);
      invalidate(pid);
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
      return linkWeChat(msg.key);
    case 'ui:saveSettings': {
      const patch = msg.patch || {};
      if (patch.push) {
        linkAttempt++; // 暂停、取消或解绑后，旧的扫码和测试结果作废。
        await chrome.storage.session.remove('wechatLink');
      }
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
      const gen = generation[kind];
      const result = await saveTracking(kind, msg, { alive, invalidate });
      // 结果页没有可重放的私人链接。先保存弹窗已读到的这篇，后台查询失败也能看到本次状态。
      if (result.ok && kind === 'cmsworkshops' && msg.append && msg.row)
        await applyResults([cmsItem(cmsId(msg.text), msg.row)], { firstRun: true, alive: () => alive() && generation[kind] === gen });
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
      if (id === 'emsubmit') {
        invalidate('web');
        await clearEmPending((c) => !c.credential || c.credential === id);
      }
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
    case 'ui:webAdd': {
      const u = new URL(String(msg.url));
      if (!/^https?:$/.test(u.protocol) || NATIVE_HOSTS.test(u.hostname) || u.href.startsWith(MSTRACK) || emJournal(u.href) || pxpSite(u.href)) return { ok: false, error: L('这个网站不需要这样添加', 'This site does not need to be added this way') };
      const ojs = msg.ojs && msg.ojs === ojsSite(u.href);
      const hotcrp = msg.hotcrp && hotcrpSite(u.href);
      const qinyun = qinyunPage(u.href);
      const site = hotcrp || qinyun?.site || (ojs ? msg.ojs : siteOf(u.href));
      if (ojs) {
        const route = ojs2Route(u);
        if (route) u.href = route.author;
        else u.search = '';
      }
      const first = !(await getPlatformState('web')).pages?.[site];
      const review = isReviewerHub(u.href) || (msg.review && classicCode(u.href));
      // 这几类网站的稿件数以后台读到的列表为准，连接时不把桌面空表记为查询成功。
      if (review || hotcrp || qinyun || (msg.journalX && isJournalX(u.href))) {
        const journal = cut(msg.journal, 120) || site;
        await updatePlatformState('web', (cur) => {
          if (!alive()) return cur;
          const url = isReviewerHub(u.href) ? u.origin + '/' : qinyun?.home || u.origin + u.pathname;
          const page = { journal, addedAt: Date.now(), ...cur.pages?.[site], site, url };
          if (review && !page.family && FAMILY_CHOICES.web.includes(msg.family)) page.family = msg.family;
          return { ...cur, pages: { ...cur.pages, [site]: page } };
        });
        if (journalXSite(u.href) || classicCode(u.href)) await syncWebScripts();
        if (alive() && await chrome.permissions.contains({ origins: [originPattern(u.href)] }))
          enqueue('web', { reason: review ? '连接审稿网站' : hotcrp ? '打开 HotCRP 会议页' : qinyun ? '打开勤云作者页' : '打开 JournalX 作者页' });
        return { ok: alive(), first, journal };
      }
      const page = await mergeWebRows(site, Array.isArray(msg.rows) ? msg.rows : [], { url: u.href.split('#')[0], journal: cut(msg.journal, 120), family: msg.family, first, alive });
      if (!page || !alive()) return { ok: false };
      if (Array.isArray(msg.folders) && sameOrigin(page.url, u.origin))
        await updatePlatformState('web', (cur) => {
          const p = cur.pages[site];
          const more = [...new Set([...(p.more || []), ...msg.folders.map(String).filter((f) => sameOrigin(f, u.origin)).map(listUrl)])].slice(-5);
          return { ...cur, pages: { ...cur.pages, [site]: { ...p, more } } };
        });
      if (first) await log(web.label, B(`已添加 ${page.journal}（${u.hostname}）`, `Added ${page.journal} (${u.hostname})`));
      await syncWebScripts();
      if (ojs && (first || !msg.rows?.length) && await chrome.permissions.contains({ origins: [originPattern(page.url)] }))
        enqueue('web', { reason: '打开 OJS 看板' });
      if (classicPageCode(page) && page.emIdentity == null) await identifyEm(page);
      return { ok: true, first, journal: page.journal };
    }
    case 'ui:setFamily': {
      // 网站、ScholarOne 期刊归哪家出版社：你选的为准，之后查询不再自动改它
      return { ok: await setSiteFamily(msg.kind === 's1' ? 's1' : 'web', String(msg.site), msg.family) };
    }
    case 'ui:webRemove': {
      const site = String(msg.site);
      const page = (await getPlatformState('web')).pages?.[site];
      if (!page) return { ok: false };
      await removeWebSite(site);
      // 同一网址下没有别的期刊了，就收回访问权限
      const others = Object.values((await getPlatformState('web')).pages || {}).some((p) => originPattern(p.url) === originPattern(page.url));
      if (!others) await chrome.permissions.remove({ origins: [originPattern(page.url)] }).catch(() => {});
      await log(web.label, B(`已移除 ${page.journal}`, `Removed ${page.journal}`));
      return { ok: true };
    }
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
      return { ok: true, ...(await restoreBackup(data, alive, msg.replace === true)) };
    }
    case 'ui:clearAll': {
      epoch++; // 正在运行的查询结果不再写回
      for (const c of controllers.values()) c.abort();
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
  if (clear) clearing = true;
  const pending = handler(msg, sender);
  if (!clear) messages.add(pending);
  pending.finally(() => {
    messages.delete(pending);
    if (clear) clearing = false;
  }).then((result) => {
    sendResponse(result);
    if (clear) chrome.runtime.sendMessage({ type: 'data-cleared' }).catch(() => {});
  }, (e) => sendResponse({ ok: false, error: String(e?.message || e), code: e?.code }));
  return true;
});

async function syncCapture(enabled) {
  if (!enabled) {
    const keys = Object.keys(await chrome.storage.session.get(null)).filter((k) => k.startsWith('capture:'));
    if (keys.length) await chrome.storage.session.remove(keys);
  }
  const [dynamic] = await chrome.scripting.getRegisteredContentScripts({ ids: [LOGIN_SCRIPT] });
  const tabs = await chrome.tabs.query({ url: [...STATIC_MATCHES, ...(dynamic?.matches || [])] });
  for (const tab of tabs) chrome.tabs.sendMessage(tab.id, { type: 'tracker:captureSetting', enabled }).catch(() => {});
}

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

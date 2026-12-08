// mituan 投稿追踪 · 后台（service worker）
// 定时调度各平台适配器，合并结果，状态变化时发通知。

import rex from './adapters/rex.js';
import scholarone from './adapters/scholarone.js';
import paperplaza, { css, ras } from './adapters/paperplaza.js';
import tcct from './adapters/tcct.js';
import elsevier, { parseTrackId, TRACK_LINK } from './adapters/elsevier.js';
import iop, { parseIopIds } from './adapters/iop.js';
import aps, { parseApsEntries } from './adapters/aps.js';
import mdpi from './adapters/mdpi.js';
import wiley from './adapters/wiley.js';
import aip from './adapters/aip.js';
import snapp from './adapters/snapp.js';
import web, { toItems, originPattern, rekeyLegacy } from './adapters/web.js';
import { siteOf, NATIVE_HOSTS } from './lib/scan.js';
import { s1SiteOf, parseS1Site, S1_SITE, s1Pattern, s1NeedsGrant, PERMISSION, SESSION_SITES, LOGIN_PERMISSION, platformOrigins, pxpSite } from './lib/hosts.js';
import { extract } from './lib/dom.js';
import { credentialOriginOk, sleep, request, formWith } from './lib/http.js';
import { CRED_ID, getCredential, setCredential, removeCredential, credentialSummary, setElsevierIds, getElsevierIds, getTrackIds, setTrackIds, readVault, updateVault, clearVault } from './lib/vault.js';
import { sealBackup, openBackup, mergeVault, newItems, cleanVault, cleanSettings, strArr, isObj } from './lib/backup.js';
import { getSettings, saveSettings, getPlatformState, patchPlatformState, updatePlatformState, setPlatformStatus, applyResults, markAllSeen, deleteItems, addItems, updateItems, clearLocal, log } from './lib/store.js';
import { getWorker, isWorkerTab, onWorkerPage, onWorkerAttempt, closeAllWorkers, closeHandedWindow, signInWindow } from './lib/worker.js';
import { stageOf, STAGES, hideDuplicates } from './lib/normalize.js';
import { familyOf, familyOfS1, makeS1Clues, FAMILY_CHOICES, ACCOUNT_LABEL, PLATFORM_NAME, needsYou } from './lib/view.js';
import { L, B, loc, pair, mapB, setLang, resolveLang } from './lib/i18n.js';

// 顺序有意义：ReX 先跑，ScholarOne 才知道要查哪些站点
const ADAPTERS = [rex, scholarone, paperplaza, css, ras, tcct, elsevier, iop, aps, mdpi, wiley, aip, snapp, web];
const byId = Object.fromEntries(ADAPTERS.map((a) => [a.id, a]));
const TICK_MINUTES = 10;

// 后台生成的文字（通知、平台状态）跟随设置里的语言：auto = 浏览器界面语言
const syncLang = async () => setLang(resolveLang((await getSettings()).lang));
syncLang();

// ───────────────────────── 运行队列 ─────────────────────────

let queue = Promise.resolve();
const waiting = new Map(); // 排队中、还没开始的：平台 → 选项
let current = null; // 正在运行的平台
let epoch = 0; // "全部清除"后丢弃还在路上的结果

/** 同一平台已在排队时合并请求；正在运行时再排一次（例如运行中刚保存了新密码）。 */
function enqueue(id, opts = {}) {
  const w = waiting.get(id);
  if (w?.epoch === epoch) {
    w.force ||= !!opts.force;
    return queue;
  }
  // epoch：全部清除之前排的队，清除后不再执行
  const job = { force: !!opts.force, reason: opts.reason || '定时', epoch };
  waiting.set(id, job);
  queue = queue
    .catch(() => {})
    .then(async () => {
      if (waiting.get(id) === job) waiting.delete(id);
      if (job.epoch !== epoch) return;
      current = id;
      try {
        await runPlatform(id, job);
      } finally {
        current = null;
      }
    });
  return queue;
}

const busy = () => [...new Set([...(current ? [current] : []), ...waiting.keys()])];

/** 平台用到的账号指纹：账号或密码更新后会变。 */
function credStamp(adapter, creds) {
  return Object.entries(creds)
    .filter(([k]) => (adapter.credIds || []).some((c) => k === c || k.startsWith(`${c}:`)))
    .map(([k, v]) => `${k}@${v.savedAt}`)
    .sort()
    .join(',');
}

/** 密码被拒后、你更新账号之前，不再自动拿同一个密码去试（避免账号被锁）。 */
const stillRejected = (adapter, p, creds) => p.status === 'auth-rejected' && p.rejectedStamp != null && p.rejectedStamp === credStamp(adapter, creds);

async function makeCtx(adapter, { force = false, alive = () => true } = {}) {
  const settings = await getSettings();
  const ctx = {
    platform: adapter.id,
    settings,
    force,
    alive, // false：这次查询已作废（你断开了平台或全部清除），不要再发请求、改状态
    log: (msg, level) => log(adapter.label, msg, level),
    getCred: (id) => getCredential(id),
    credIds: async () => Object.keys((await credentialSummary()).creds),
    getState: (id = adapter.id) => getPlatformState(id),
    // 作废后（断开、全部清除）不再写状态，否则会把刚清掉的期刊、令牌写回去；在队列里判断，排队期间作废的也不写
    setState: (patch) => updatePlatformState(adapter.id, (cur) => (alive() ? { ...cur, ...patch } : cur)),
    updateState: (fn) => updatePlatformState(adapter.id, (cur) => (alive() ? fn(cur) : cur)),
    extract,
    signIn: (opts) => signInWindow(ctx, opts),
  };
  return ctx;
}

/** 账号属于哪个平台：IEEE 账号用在 IEEE Author Portal（rex）；scholarone:<站点>、aip:<网站> 取冒号前。 */
const adapterOfCred = (id) => (id === 'ieee' ? 'rex' : id.split(':')[0]);

// 断开平台、替换稿件号、删除账号时加一：在那之前发出的查询，结果不再写回（否则刚删的稿件会被写回来）
const generation = {};
const invalidate = (id) => (generation[id] = (generation[id] || 0) + 1);

/** 你打开过登录后的页面、登录过、填了账号：借用浏览器登录的平台（IEEE、TCCT）开始查询。 */
const clearNoSession = async (id) => byId[id]?.borrowsSession && updatePlatformState(id, (st) => (st.noSession === false ? st : { ...st, noSession: false }));

async function runPlatform(id, { force = false, reason = '定时' } = {}) {
  // 在第一次 await 之前记下：之后你断开平台或全部清除，这次查询的结果就不再写回
  const myEpoch = epoch;
  const myGen = generation[id];
  const adapter = byId[id];
  const ctx = await makeCtx(adapter, { force, alive: () => myEpoch === epoch && myGen === generation[id] });
  const { platforms = {} } = await chrome.storage.local.get('platforms');
  const prev = platforms[id] || {};
  if (!(await adapter.enabled(ctx))) {
    if (!ctx.alive()) return;
    await setPlatformStatus(id, { status: 'disabled', message: B('未配置', 'Not set up'), running: false, windowId: null });
    if (prev.windowId) closeHandedWindow(prev.windowId);
    return;
  }
  if (!force && stillRejected(adapter, prev, (await credentialSummary()).creds)) {
    await log(adapter.label, '账号上次被拒绝，更新密码或在追踪面板的账号页点「立即查询」后再试');
    return;
  }
  if (!ctx.alive()) return;
  await setPlatformStatus(id, { running: true });
  await log(adapter.label, `开始查询（${reason}）`);
  const started = Date.now();
  try {
    const res = await adapter.run(ctx);
    if (!ctx.alive()) return; // 运行期间你断开了平台、改了稿件号或全部清除
    if (res.skipped) {
      await setPlatformStatus(id, { status: prev.status === 'ok' ? 'ok' : 'skipped', message: res.note, running: false, lastRunAt: Date.now() - (ctx.settings.interval - 15) * 60000 });
      await log(adapter.label, res.note);
      return;
    }
    const changes = await applyResults(res.items, { firstRun: !prev.lastOkAt });
    if (!ctx.alive()) return; // 写入期间作废：刚写的稿件会被随后排队的删除清掉，不再记状态、发通知
    if (prev.windowId && prev.windowId !== res.attention?.windowId) closeHandedWindow(prev.windowId);
    const warn = res.warnings?.length ? B(res.warnings.map((w) => pair(w)[0]).join('；'), res.warnings.map((w) => pair(w)[1]).join('; ')) : '';
    await setPlatformStatus(id, {
      windowId: res.attention?.windowId || null,
      rejectedStamp: null,
      status: warn ? 'partial' : 'ok',
      message: warn || res.note || B(`${res.items.length} 篇`, `${res.items.length} manuscript${res.items.length === 1 ? '' : 's'}`),
      running: false,
      lastRunAt: Date.now(),
      lastOkAt: Date.now(),
      count: res.items.length,
      ms: Date.now() - started,
    });
    await log(adapter.label, `完成：${res.items.length} 篇，${changes.length} 处变化，用时 ${((Date.now() - started) / 1000).toFixed(1)} 秒`);
    await notifyChanges(changes);
    // 部分站点留了窗口给你处理（例如人机验证）
    if (res.attention) await notifyAttention(adapter, res.attention);
  } catch (e) {
    const code = e.code || 'error';
    // 各期刊分开记被拒的（ScholarOne、AIP）：一本期刊的密码被拒，不停掉整个平台，其他期刊照查
    const rejectedStamp = code === 'auth-rejected' && !adapter.rejectsPerSite ? credStamp(adapter, (await credentialSummary()).creds) : null;
    if (!ctx.alive()) return; // 紧挨着写入检查：中间再 await，全部清除后会把状态写回去
    // 借用浏览器登录的平台（IEEE、TCCT）缺账号、又从没查成功过：你没在用它，记为「未配置」，等你打开它的页面再试
    if (code === 'need-credential' && adapter.borrowsSession && !prev.lastOkAt) {
      // 两次写入一起排队，中间不 await（理由同上）
      await Promise.all([patchPlatformState(id, { noSession: true }), setPlatformStatus(id, { status: 'disabled', message: B('未配置', 'Not set up'), running: false, lastRunAt: Date.now() })]);
      return;
    }
    const now = await setPlatformStatus(id, { status: code, message: e.message, running: false, lastRunAt: Date.now(), windowId: e.windowId || null, rejectedStamp });
    await log(adapter.label, mapB(e.message, (t, l) => (l === 'zh' ? `失败（${code}）：${t}` : `Failed (${code}): ${t}`)), 'error');
    // 要你处理时通知：刚变成要处理的时候、或又开了一个等你验证的窗口（同样的问题不每轮都通知）
    const { items = {} } = await chrome.storage.local.get('items');
    if (needsYou(id, now, items) && (e.windowId || !needsYou(id, prev, items) || prev.status !== code)) await notifyAttention(adapter, e);
    if (code === 'error') console.error(e);
  } finally {
    // 作废的查询只收起「查询中」；全部清除后不再写（存储已经清空）
    if (myEpoch === epoch && myGen !== generation[id]) await setPlatformStatus(id, { running: false });
    await updateBadge();
  }
}

async function runDue(reason = '定时') {
  const settings = await getSettings();
  const { platforms = {} } = await chrome.storage.local.get('platforms');
  const { creds } = await credentialSummary();
  const interval = settings.interval * 60000;
  for (const a of ADAPTERS) {
    const p = platforms[a.id] || {};
    // 密码被拒：等你更新账号；需要人工处理：12 小时后再试
    if (stillRejected(a, p, creds)) continue;
    // 要人工处理的：12 小时后再试（密码被拒的由上面 stillRejected 管：换了账号就照常查）
    if (p.status === 'need-human' && Date.now() - (p.lastRunAt || 0) < 12 * 3600000) continue;
    if (!p.lastRunAt || Date.now() - p.lastRunAt >= interval * (0.9 + Math.random() * 0.2)) enqueue(a.id, { reason });
  }
}

function runAll(reason, force = false) {
  for (const a of ADAPTERS) enqueue(a.id, { force, reason });
}

// ───────────────────────── 通知与角标 ─────────────────────────

async function notifyChanges(changes) {
  if (!changes.length || !(await getSettings()).notify) return;
  // 同一篇稿件在两处都有时（IEEE Author Portal 和 ScholarOne、通用识别和专门支持的平台），和列表一样只按一处通知
  const { items = {} } = await chrome.storage.local.get('items');
  const shown = new Set(hideDuplicates(Object.values(items)).map((i) => i.key));
  changes = changes.filter((c) => shown.has(c.item.key));
  if (!changes.length) return;
  await syncLang();
  const lines = changes.map((c) => {
    const it = c.item;
    const head = `${it.venue || it.platform} ${it.manuscriptId || ''}`.trim();
    if (c.type === 'new') return L(`新稿件 ${head}：${it.status}`, `New manuscript ${head}: ${it.status}`);
    // 状态没变：审稿进度变了（Elsevier）
    if (c.from === it.status) return L(`${head}：审稿进度有变化（${it.status}）`, `${head}: review progress changed (${it.status})`);
    return L(`${head}：${c.from} → ${it.status}`, `${head}: ${c.from} → ${it.status}`);
  });
  const n = changes.length;
  chrome.notifications.create(`changes:${Date.now()}`, {
    type: 'basic',
    iconUrl: 'icons/128.png',
    title: n === 1 ? L('投稿状态有变化', 'Manuscript status changed') : L(`${n} 篇投稿状态有变化`, `${n} manuscripts changed status`),
    message: lines.slice(0, 4).join('\n') + (lines.length > 4 ? L(`\n……等 ${lines.length} 条`, `\n…and ${lines.length - 4} more`) : ''),
    priority: 2,
  });
}

async function notifyAttention(adapter, e) {
  if (!(await getSettings()).notify) return;
  await syncLang();
  const id = e.windowId ? `window:${e.windowId}` : `account:${familyOf(adapter.id).id}:${Date.now()}`;
  chrome.notifications.create(id, {
    type: 'basic',
    iconUrl: 'icons/128.png',
    title: e.code === 'auth-rejected' ? L(`${ACCOUNT_LABEL[adapter.id]}的密码被拒绝`, `${ACCOUNT_LABEL[adapter.id]}: password rejected`) : L(`${PLATFORM_NAME[adapter.id]}需要你处理`, `${PLATFORM_NAME[adapter.id]} needs you`),
    message: loc(e.message) + (e.windowId ? L('\n点击打开该窗口。', '\nClick to open the window.') : L('\n点击打开追踪面板处理。', '\nClick to open the dashboard.')),
    priority: 2,
    requireInteraction: !!e.windowId,
  });
}

/** 打开追踪面板（已经开着就切过去），可以带上页签，例如 #accounts/ieee。 */
async function openPanel(hash = '') {
  const base = chrome.runtime.getURL('ui/options.html');
  const [ctx] = (await chrome.runtime.getContexts({ contextTypes: ['TAB'] })).filter((c) => c.documentUrl?.startsWith(base));
  if (ctx) {
    await chrome.tabs.update(ctx.tabId, { active: true, url: base + hash });
    await chrome.windows.update(ctx.windowId, { focused: true });
  } else {
    const win = await chrome.windows.getLastFocused().catch(() => null);
    if (win && win.type === 'normal') await chrome.tabs.create({ url: base + hash, windowId: win.id });
    else await chrome.windows.create({ url: base + hash, focused: true }); // 关掉所有窗口后点通知
  }
}

chrome.notifications.onClicked.addListener(async (nid) => {
  chrome.notifications.clear(nid);
  if (nid.startsWith('window:')) {
    const winId = Number(nid.split(':')[1]);
    await chrome.windows.update(winId, { state: 'normal', focused: true }).catch(() => openPanel());
  } else if (nid.startsWith('account:')) openPanel(`#accounts/${nid.split(':')[1]}`);
  else openPanel();
});

async function updateBadge() {
  const { items = {}, platforms = {} } = await chrome.storage.local.get(['items', 'platforms']);
  const unseen = hideDuplicates(Object.values(items)).filter((i) => i.unseen).length;
  const attention = Object.entries(platforms).some(([id, p]) => needsYou(id, p, items));
  await chrome.action.setBadgeBackgroundColor({ color: attention && !unseen ? '#dc2626' : '#2b50c0' });
  await chrome.action.setBadgeText({ text: unseen ? String(unseen) : attention ? '!' : '' });
}

// ───────────────────────── 调度 ─────────────────────────

async function ensureAlarms() {
  if (!(await chrome.alarms.get('tick'))) chrome.alarms.create('tick', { periodInMinutes: TICK_MINUTES, delayInMinutes: 1 });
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
  await syncWebScripts();
  await syncLoginScripts();
  await updateBadge();
  await injectIntoOpenTabs();
  // 装扩展前就打开着的 Wiley、MDPI、Springer Nature 稿件页：当作刚打开（AIP 由补上的页面脚本报告）
  for (const tab of await chrome.tabs.query({})) {
    const id = sessionPageOf(tab.url);
    if (id) await sessionPage(id, tab).catch(() => {});
  }
  chrome.alarms.create('installed', { delayInMinutes: 0.5 });
});

/** 更新时修正旧版本存下的数据。每一步都能重复执行。 */
async function migrate() {
  // 0.8.1 及以前：备份恢复一次，APS 条目的作者姓前就多一个「|」；没有稿件号的中文标题网站稿件共用一个键
  const apsIds = await getTrackIds('aps');
  const fixed = parseApsEntries(apsIds.join('\n'));
  if (fixed.join() !== apsIds.join()) await setTrackIds('aps', fixed);
  await updateItems(rekeyLegacy);
  // 0.8.1 及以前断开的平台（connected 是 false，从没连接过的没有这一项）：打开它的页面时不再自动连上
  for (const id of Object.keys(SESSION_SITES)) await updatePlatformState(id, (st) => (st.connected === false && st.off === undefined ? { ...st, off: true } : st));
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
  await syncWebScripts();
  await syncLoginScripts();
  await forgetWindows(() => true);
  chrome.alarms.create('startup', { delayInMinutes: 0.5 });
});

/** 留给你验证的登录窗口不在了（你关掉了它，或浏览器重启过）：不再提示「登录窗口在等你」。 */
async function forgetWindows(gone) {
  const { platforms = {} } = await chrome.storage.local.get('platforms');
  const ids = Object.keys(platforms).filter((id) => platforms[id].windowId && gone(platforms[id].windowId));
  // 原来的说明是「请在登录窗口里完成验证」：窗口没了就不对了，清掉，提示改为「需要你登录一次」
  for (const id of ids) await setPlatformStatus(id, { windowId: null, ...(platforms[id].status === 'need-human' && { message: null }) });
  if (ids.length) await updateBadge();
}
chrome.windows.onRemoved.addListener((windowId) => forgetWindows((w) => w === windowId));
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'tick') runDue('定时');
  else if (a.name === 'startup') runDue('浏览器启动');
  else if (a.name === 'installed') runDue('安装或更新');
  else if (a.name.startsWith('soon:')) enqueue(a.name.slice(5), { reason: '账号或登录有更新' });
});

// ───────────────────────── 页面脚本的消息 ─────────────────────────

async function onContentMessage(msg, sender) {
  const tabId = sender.tab?.id;
  switch (msg.type) {
    case 'tracker:hello': {
      const w = getWorker(tabId);
      if (!w) {
        await settleCapture(tabId, sender.url, !!msg.loginForm, !!msg.loginError, msg.platform);
        if (!msg.loginForm && !msg.loginError) await noticeSession(sender.tab);
        return { role: 'normal', capture: (await getSettings()).captureLogins };
      }
      // 账号只发给这个任务要登录的那本期刊（窗口途中跳到了别的期刊、别的平台，不给）
      const credId = w.platform === 'scholarone' ? `scholarone:${w.site}` : w.credId || (w.platform === 'rex' ? 'ieee' : w.platform);
      if (!credentialOriginOk(credId, sender.url)) return { role: 'worker', platform: w.platform };
      const cred = w.credId ? await getCredential(credId) : null;
      return { role: 'worker', platform: w.platform, site: w.site, username: cred?.username, password: cred?.password };
    }
    case 'tracker:page':
      onWorkerPage(tabId, msg.page);
      return { ok: true };
    case 'tracker:attempt':
      return { ok: onWorkerAttempt(tabId, msg) };
    case 'tracker:capture':
      return captureCredential(msg, sender);
    case 'tracker:loginError':
      await settleCapture(tabId, sender.url, false, true, msg.platform);
      return { ok: true };
    case 'tracker:webpage':
      return onWebPage(msg, sender);
    case 'tracker:s1tokens': {
      if (isWorkerTab(tabId) || !msg.site || !msg.roleId || msg.site !== s1SiteOf(sender.url)) return { ok: false };
      await updatePlatformState('scholarone', (st) => ({ ...st, tokens: { ...st.tokens, [msg.site]: { pairs: msg.pairs, roleId: msg.roleId, at: Date.now(), from: 'page' } } }));
      await rememberS1Name(msg.site, msg.journal);
      await retrySoonIfStuck('scholarone', 15);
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
  if (!credentialOriginOk(msg.platform, sender.url) || !msg.username || !msg.password) return { ok: false };
  if (msg.platform === 'scholarone' && msg.site !== s1SiteOf(sender.url)) return { ok: false };
  if (msg.platform === 'aip' && msg.site !== pxpSite(sender.url)) return { ok: false };
  // Wiley、MDPI、AIP、Springer Nature：你断开过的不记
  if (SESSION_SITES[msg.platform] && (await getPlatformState(msg.platform)).off) return { ok: false };
  const staged = { platform: msg.platform, site: msg.site, journal: cut(msg.journal, 120), username: msg.username, password: msg.password, host: new URL(sender.url).host, at: Date.now() };
  await chrome.storage.session.set({ [`capture:${sender.tab.id}`]: staged });
  return { ok: true, pending: true };
}

/**
 * platform：登录后打开的页面属于哪个平台。只认同一个平台记下的账号（IEEE 在 ieee.org 登录后会到 Author Portal；
 * AIP 要是同一本期刊）：同一个标签页转去了别的平台，不能当作刚才那次登录成功了。
 */
async function settleCapture(tabId, url, loginForm, loginError, platform) {
  const key = `capture:${tabId}`;
  const c = (await chrome.storage.session.get(key))[key];
  if (!c) return;
  const same = c.platform === platform || (c.platform === 'ieee' && platform === 'rex');
  if (!same || (c.platform === 'aip' && new URL(url).host !== c.host)) return;
  const fresh = Date.now() - c.at < 5 * 60000;
  // 跳到了别的站的登录页（例如统一登录的中转），继续等
  if (fresh && loginForm && new URL(url).host !== c.host) return;
  await chrome.storage.session.remove(key);
  // 又回到登录页，或出现登录错误页（PaperPlaza 密码错时是一个没有密码框的错误页），多半是密码错了；太久没有结果也丢弃
  if (!fresh || loginForm || loginError || !(await getSettings()).captureLogins) return;
  await saveCaptured(c);
}

chrome.tabs.onRemoved.addListener((tabId) => chrome.storage.session.remove(`capture:${tabId}`));

/** 你在已登录的页面上（ReX 看板、TCCT 作者工作区）时，说明浏览器里又有会话了，下一轮可以再试。 */
async function noticeSession(tab) {
  if (!tab?.url) return;
  // AIP 的登录页和作者主页是同一个网址：页面脚本看过没有密码框，才算登录了
  if (SESSION_SITES.aip.pages.test(tab.url)) return sessionPage('aip', tab);
  const u = new URL(tab.url);
  const id =
    u.host === 'ieee.submission.researchexchange.com' && u.pathname.startsWith('/submission') ? 'rex'
    : u.host === 'cms.amss.ac.cn' && u.pathname.endsWith('/author.php') ? 'tcct'
    : null;
  if (!id) return;
  await clearNoSession(id);
  await retrySoonIfStuck(id, 1);
}

/**
 * 连接 Wiley、MDPI、AIP、Springer Nature（在账号页点「连接」，或你打开了登录后的稿件页）。
 * tabs：AIP 要加进来的期刊页面。还没连接、或加了新期刊时马上查询；返回是否会查询（AIP 还没有期刊时不查）。
 */
async function connectSession(id, tabs, reason, { manual = false } = {}) {
  let was = false;
  let skipped = false;
  // 你断开过的（off）只有你手动连接才连回去；判断和写入在同一次更新里
  await updatePlatformState(id, (st) => {
    was = !!st.connected;
    skipped = !manual && !!st.off;
    return skipped ? st : { ...st, connected: true, off: false };
  });
  if (skipped) return false;
  let added = false;
  if (id === 'aip') for (const t of tabs) if (await addAipSite(t.url || '', t.title)) added = true;
  const checking = await byId[id].enabled(await makeCtx(byId[id]));
  if (checking && (!was || added)) enqueue(id, { force: true, reason });
  return checking;
}

/** 把网址所在的 AIP 期刊加进要查询的期刊。是新期刊时返回 true；没连接时不加（断开时可能正好有页面在加载）。 */
async function addAipSite(url, journal) {
  const site = pxpSite(url);
  if (!site) return false;
  let added = false;
  await updatePlatformState('aip', (cur) => {
    if (!cur.connected || cur.sites?.[site]) return cur;
    added = true;
    return { ...cur, sites: { ...cur.sites, [site]: { journal: journal || site, addedAt: Date.now() } } };
  });
  return added;
}

// 你打开了 Wiley、MDPI、Springer Nature 登录后的稿件页（这些页面没有页面脚本）；AIP 由页面脚本报告（见 noticeSession）
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (info.status !== 'complete' || isWorkerTab(tabId)) return;
  const id = sessionPageOf(tab.url);
  if (!id) return;
  // 在登录页记下的账号：回到了登录后的页面就算登录成功
  await settleCapture(tabId, tab.url, false, false, id);
  await sessionPage(id, tab);
});

/** Wiley、MDPI、Springer Nature 登录后的稿件页（这些页面没有页面脚本）是哪个平台的；AIP 由页面脚本报告。 */
const sessionPageOf = (url = '') => Object.keys(SESSION_SITES).find((k) => k !== 'aip' && SESSION_SITES[k].pages.test(url));

// 打开了登录后的页面，说明你在用它：没连接的自动连上（你断开过的除外），新的 AIP 期刊加进来，马上查询；
// 已连接、而平台还停在「登录已过期」或「被拦截」时（AIP：打开的正是登录过期的那本期刊），一分钟后再查一次
async function sessionPage(id, tab) {
  const st = await getPlatformState(id);
  if (st.off) return;
  if (!st.connected || (id === 'aip' && !st.sites?.[pxpSite(tab.url)])) {
    await connectSession(id, [tab], `打开了 ${SESSION_SITES[id].name} 的页面`);
    return;
  }
  if (id === 'aip' && aipWaiting(st, tab.url)) retrySoon(id, 1);
  else await retrySoonIfStuck(id, 1);
}

/** 这本 AIP 期刊在等你登录：登录过期了，或者加进来以后还没读成功过。 */
function aipWaiting(st, url) {
  const site = pxpSite(url);
  return !!site && (!!st.expired?.includes(site) || (!!st.sites?.[site] && !st.sites[site].okAt));
}

/** 你在网页上处理好了（登录、过了验证码），平台却还停在"需要处理"时，不等 12 小时，尽快再查一次。 */
async function retrySoonIfStuck(id, minutes) {
  const { platforms = {} } = await chrome.storage.local.get('platforms');
  const p = platforms[id] || {};
  if (['need-human', 'need-credential', 'blocked', 'disabled', 'auth-rejected'].includes(p.status)) retrySoon(id, minutes);
}

/** 正在查询时也设：你可能刚好在这次查询途中登录，它的结果不算数（到时还在查就排在后面）。 */
function retrySoon(id, minutes) {
  chrome.alarms.create(`soon:${id}`, { delayInMinutes: minutes });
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

async function saveCaptured(c) {
  const adapterId = adapterOfCred(c.platform);
  const myEpoch = epoch;
  const myGen = generation[adapterId];
  const { creds = {} } = await readVault();
  let id = c.platform;
  if (c.platform === 'scholarone') {
    // 默认的 ScholarOne 账号是 IEEE 期刊用的（在 IEEE 卡里）：别的出版社的期刊（Wiley、Taylor & Francis……）上的登录
    // 存成这本期刊自己的账号，免得没投过 IEEE 的人在 IEEE 卡里看到自己的账号
    await rememberS1Name(c.site, c.journal);
    const def = creds.scholarone;
    const same = (x) => x && x.username === c.username && x.password === c.password;
    const own = c.site && creds[`scholarone:${c.site}`];
    if (same(def)) {
      // 和默认账号一样：这本期刊单独记下的账号用不着了，免得以后改了默认账号，这里还用旧密码
      if (own) await removeCredential(`scholarone:${c.site}`);
    } else if (c.site && (def || own || !(await isIeeeS1Site(c.site)))) id = `scholarone:${c.site}`;
  } else if (c.platform === 'aip') id = `aip:${c.site}`; // 各期刊账号分开：记在这本期刊上，不当通用账号
  const cur = creds[id];
  const changed = !(cur && cur.username === c.username && cur.password === c.password);
  // 写入前再看一次：这期间你断开了它、删了账号或全部清除，就不记了
  if (myEpoch !== epoch || myGen !== generation[adapterId] || (SESSION_SITES[c.platform] && (await getPlatformState(c.platform)).off)) return;
  // 记下账号不发通知（不用你做什么），账号页里能看到
  if (changed) {
    await setCredential(id, c.username, c.password, 'captured');
    await log('账号', `已记住 ${id} 的账号（来自你的手动登录）`);
  }
  // 这个密码刚刚登录成功：之前"被拒"的记录作废
  await clearNoSession(adapterId);
  if (byId[adapterId]?.rejectsPerSite && c.site) await updatePlatformState(adapterId, (st) => {
    const { [c.site]: _, ...rejected } = st.rejected || {};
    return { ...st, rejected };
  });
  const { platforms = {} } = await chrome.storage.local.get('platforms');
  const p = platforms[adapterId] || {};
  if (p.rejectedStamp) await setPlatformStatus(adapterId, { rejectedStamp: null });
  // ScholarOne 不立刻查：你此刻正在用它
  if (adapterId !== 'scholarone' && (changed || p.status !== 'ok')) chrome.alarms.create(`soon:${adapterId}`, { delayInMinutes: 1 });
}

// ───────────────────────── 其他投稿网站（通用识别） ─────────────────────────

const WEB_SCRIPT = 'web-capture';
const LOGIN_SCRIPT = 'login-extra';
const cut = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** 页面脚本只注册到你添加过、并允许扩展访问的网站。 */
/** 动态注册的页面脚本：matches 为空时注销。排成一队，免得同时注册同一个 id 报错。 */
let scriptChain = Promise.resolve();
function syncScript(def) {
  const run = async () => {
    const [cur] = await chrome.scripting.getRegisteredContentScripts({ ids: [def.id] });
    if (!def.matches.length) return cur && chrome.scripting.unregisterContentScripts({ ids: [def.id] });
    await (cur ? chrome.scripting.updateContentScripts([def]) : chrome.scripting.registerContentScripts([def]));
  };
  return (scriptChain = scriptChain.then(run, run));
}

const granted = async (patterns) => (await Promise.all(patterns.map(async (o) => ((await chrome.permissions.contains({ origins: [o] })) ? o : null)))).filter(Boolean);

/** 你添加的网站：允许后台更新的，注入识别脚本。 */
async function syncWebScripts() {
  const { pages = {} } = await getPlatformState('web');
  const matches = await granted([...new Set(Object.values(pages).map((p) => originPattern(p.url)))]);
  await syncScript({ id: WEB_SCRIPT, matches, js: ['content/capture.js'], runAt: 'document_idle', allFrames: true });
}

/** 清单里没有的登录页（MDPI 的 auth.mdpi.com）：你允许访问后注入页面脚本，用于自动登录和记下手动登录的账号。 */
async function syncLoginScripts() {
  await syncScript({ id: LOGIN_SCRIPT, matches: await granted(Object.values(LOGIN_PERMISSION)), js: ['content/login.js'], runAt: 'document_idle' });
}

chrome.permissions.onAdded.addListener(async (p) => {
  await syncWebScripts();
  await syncLoginScripts();
  const origins = p.origins || [];
  // 刚允许访问的平台（或它的登录页，例如 auth.mdpi.com）：已经在用的马上查一次
  const own = Object.keys(PERMISSION).map((id) => [id, platformOrigins(id)]);
  for (const [id, patterns] of own) if (patterns.some((x) => origins.includes(x)) && (await byId[id].enabled(await makeCtx(byId[id])))) enqueue(id, { force: true, reason: '允许访问后' });
  if (origins.some((o) => /manuscriptcentral\.com/.test(o))) enqueue('scholarone', { force: true, reason: '允许访问后' });
  const known = own.flatMap(([, patterns]) => patterns);
  if (origins.some((o) => !/manuscriptcentral\.com/.test(o) && !known.includes(o)) && (await web.enabled(await makeCtx(web)))) enqueue('web', { force: true, reason: '允许后台更新' });
});
chrome.permissions.onRemoved.addListener(() => Promise.all([syncWebScripts(), syncLoginScripts()]));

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
    if (prev && url && url !== page.url && !(page.more || []).includes(url)) page.more = [...(page.more || []), url].slice(-5);
    pages[site] = { ...page, status: 'ok', message: null, lastOkAt: Date.now(), count: clean.length };
    return { ...cur, pages };
  });
  const page = st.pages?.[site];
  if (!page || !alive()) return null;
  const changes = await applyResults(toItems(page, clean), { firstRun: first });
  if (!alive()) return null; // 写入期间作废：刚写的稿件会被随后排队的删除清掉
  await notifyChanges(changes);
  if (!busy().includes('web')) await setPlatformStatus('web', { status: 'ok', message: null, lastRunAt: Date.now(), lastOkAt: Date.now() });
  await updateBadge();
  return page;
}

/** 你打开已添加网站的页面时，页面脚本把页面交过来识别。 */
async function onWebPage(msg, sender) {
  if (!sender.url || isWorkerTab(sender.tab?.id)) return { ok: false };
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

async function removeWebSite(site) {
  invalidate('web'); // 先于任何 await：正在进行的查询和页面识别里有这个网站，结果不再写回
  await updatePlatformState('web', (cur) => {
    const { [site]: _, ...pages } = cur.pages || {};
    return { ...cur, pages };
  });
  await deleteItems((k) => k.startsWith(`web:${site}:`));
  await syncWebScripts();
}

// ───────────────────────── 备份与恢复（加密见 lib/backup.js） ─────────────────────────

/** 备份内容：账号、设置、已连接的平台、添加的网站和稿件记录。不含日志和各网站的登录会话（换台电脑本来就要重新登录）。 */
async function collectBackup() {
  const { items = {} } = await chrome.storage.local.get('items');
  const sessions = {};
  for (const k of Object.keys(SESSION_SITES)) {
    const st = await getPlatformState(k);
    // AIP 只带读成功过的期刊（只打开过登录页的不算）
    if (st.connected) sessions[k] = { connected: true, sites: Object.fromEntries(Object.entries(st.sites || {}).filter(([, v]) => v.okAt).map(([site, v]) => [site, { journal: v.journal }])) };
  }
  const pages = Object.values((await getPlatformState('web')).pages || {}).map(({ site, url, journal, more, family }) => ({ site, url, journal, more, family }));
  const s1Families = (await getPlatformState('scholarone')).families || {};
  return { app: 'mituan', version: chrome.runtime.getManifest().version, exportedAt: Date.now(), vault: await readVault(), settings: await getSettings(), sessions, pages, s1Families, items };
}

/** 把备份并进本机（不丢本机已有的东西），然后全部查询一次。返回实际新增或更新了多少，给界面提示用。 */
async function restoreBackup(b) {
  const myEpoch = epoch;
  const check = () => {
    if (epoch !== myEpoch) throw new Error(B('恢复期间数据被全部清除了，请重新恢复', 'All data was cleared during the restore; please restore again'));
  };
  // 正在进行的查询用的还是旧账号：作废，恢复完全部重查
  for (const a of ADAPTERS) invalidate(a.id);
  const vault = cleanVault(b.vault);
  let accounts = 0;
  let links = 0;
  await updateVault((v) => {
    const before = (v.elsevier || []).length + Object.values(v.track || {}).flat().length;
    const m = mergeVault(v, vault);
    accounts = m.taken;
    links = m.vault.elsevier.length + Object.values(m.vault.track).flat().length - before;
    return m.vault;
  });
  check();
  const settings = cleanSettings(b.settings);
  await saveSettings((cur) => {
    for (const k of ['scholaroneSites', 'tcctConfids']) if (settings[k]) settings[k] = [...new Set([...cur[k], ...settings[k]])];
    return settings;
  });
  check();
  // 借用浏览器登录的平台：恢复成已连接（AIP 带上期刊）；换台电脑要在浏览器里重新登录这些网站
  const platforms = [];
  for (const k of Object.keys(SESSION_SITES)) {
    const src = b.sessions?.[k];
    if (src?.connected !== true || !(await chrome.permissions.contains({ origins: [PERMISSION[k]] }))) continue;
    await updatePlatformState(k, (st) => {
      const sites = { ...(st.sites || {}) };
      if (k === 'aip')
        for (const [raw, v] of Object.entries(src.sites && typeof src.sites === 'object' ? src.sites : {})) {
          const site = pxpSite(`https://${raw}/`);
          // okAt：在原来的电脑上读成功过，登录过期时可以用备份里的账号自动登录
          if (site && site === raw && !sites[site]) sites[site] = { journal: String(v?.journal || site).slice(0, 120), addedAt: Date.now(), okAt: 1 };
        }
      if (!st.connected) platforms.push(SESSION_SITES[k].name);
      return { ...st, connected: true, off: false, ...(k === 'aip' && { sites }) };
    });
  }
  check();
  // 其他投稿网站：本机没有的加上（后台更新要在账号页逐个允许访问）
  let pages = 0;
  await updatePlatformState('web', (st) => {
    const next = { ...(st.pages || {}) };
    for (const p of Array.isArray(b.pages) ? b.pages : []) {
      let u;
      try {
        u = new URL(p?.url);
      } catch {
        continue;
      }
      const site = siteOf(u.href);
      if (!/^https?:$/.test(u.protocol) || Object.hasOwn(next, site)) continue;
      next[site] = { site, url: u.href, journal: String(p.journal || site).slice(0, 120), more: strArr(p.more).filter((x) => sameOrigin(x, u.origin)).slice(0, 5), addedAt: Date.now(), ...(FAMILY_CHOICES.web.includes(p.family) && { family: p.family }) };
      pages++;
    }
    return pages ? { ...st, pages: next } : st;
  });
  await syncWebScripts();
  // ScholarOne 期刊归哪家出版社：本机没选过的，用备份里的
  check();
  const chosen = Object.entries(isObj(b.s1Families) ? b.s1Families : {}).filter(([site, f]) => parseS1Site(site) === site && FAMILY_CHOICES.s1.includes(f)).slice(0, 500);
  if (chosen.length) await updatePlatformState('scholarone', (st) => ({ ...st, families: { ...Object.fromEntries(chosen), ...st.families } }));
  check();
  const known = new Set(ADAPTERS.map((a) => a.id));
  const items = await addItems((local) => newItems(local, b.items, known));
  await updateItems(rekeyLegacy); // 旧版本备份里的网站稿件键
  runAll('从备份恢复', true);
  await updateBadge();
  return { accounts, links, platforms, pages, items, lang: settings.lang || null };
}

const sameOrigin = (url, origin) => {
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
};

// ───────────────────────── 追踪面板与弹窗的消息 ─────────────────────────

async function webPages() {
  const { pages = {} } = await getPlatformState('web');
  return Promise.all(
    Object.values(pages)
      .sort((a, b) => a.addedAt - b.addedAt)
      .map(async (p) => ({ ...p, host: new URL(p.url).hostname, granted: await chrome.permissions.contains({ origins: [originPattern(p.url)] }) })),
  );
}

/** mc 以外的 ScholarOne 服务器上、还没有允许访问的站点。 */
async function s1Ungranted(...lists) {
  const out = [];
  for (const site of new Set(lists.flat().filter(Boolean)))
    if (s1NeedsGrant(site) && !(await chrome.permissions.contains({ origins: [s1Pattern(site)] }))) out.push(site);
  return out;
}

/** 密码被拒的期刊（ScholarOne、AIP 各期刊分开记）：只算现在仍在用被拒那个账号的（改了密码、删了账号的不算）。记号是「账号 id@保存时间」，和适配器里的一致。 */
function rejectedSites(platform, rejected, creds) {
  return Object.entries(rejected || {}).filter(([site, stamp]) => {
    const id = creds[`${platform}:${site}`] ? `${platform}:${site}` : platform;
    return creds[id] && stamp === `${id}@${creds[id].savedAt}`;
  }).map(([site]) => site);
}

async function uiState() {
  const all = await chrome.storage.local.get(['items', 'platforms']);
  const settings = await getSettings();
  const s1 = await getPlatformState('scholarone');
  const rexState = await getPlatformState('rex');
  const tcctState = await getPlatformState('tcct');
  const creds = await credentialSummary();
  const ownSites = Object.keys(creds.creds).filter((k) => k.startsWith('scholarone:')).map((k) => k.slice(11));
  return {
    items: all.items || {},
    platforms: all.platforms || {},
    settings,
    creds,
    elsevierIds: (await getElsevierIds()).map((x) => x.slice(0, 8) + '…'),
    discovered: {
      scholaroneSites: [...new Set([...(rexState.sites || []), ...Object.keys(s1.tokens || {}), ...ownSites])],
      siteNames: rexState.siteNames || {},
      ieeeSites: rexState.sites || [],
      s1Families: s1.families || {},
      s1Names: s1.names || {},
      tcctConfids: tcctState.confids || [],
      s1Ungranted: await s1Ungranted(settings.scholaroneSites, rexState.sites, Object.keys(s1.tokens || {}), ownSites),
    },
    // 已连接的平台；AIP 另外带上加进来的期刊和其中登录过期的期刊
    sessions: Object.fromEntries(await Promise.all(Object.keys(SESSION_SITES).map(async (k) => {
      const st = await getPlatformState(k);
      const sites = st.sites || {};
      // 只列登录成功过的期刊（只打开过登录页的不算）
      return [k, st.connected ? { journals: Object.values(sites).filter((x) => x.okAt).map((x) => x.journal), expired: (st.expired || []).map((x) => sites[x]?.journal || x), rejected: rejectedSites(k, st.rejected, creds.creds) } : null];
    }))),
    // 你断开过的（打开它的页面时不会自动连上）
    sessionOff: (await Promise.all(Object.keys(SESSION_SITES).map(async (k) => (await getPlatformState(k)).off && k))).filter(Boolean),
    granted: Object.fromEntries(await Promise.all(Object.entries(PERMISSION).map(async ([k, o]) => [k, await chrome.permissions.contains({ origins: [o] })]))),
    loginGranted: Object.fromEntries(await Promise.all(Object.entries(LOGIN_PERMISSION).map(async ([k, o]) => [k, await chrome.permissions.contains({ origins: [o] })]))),
    s1Rejected: rejectedSites('scholarone', s1.rejected, creds.creds),
    web: await webPages(),
    adapters: await Promise.all(ADAPTERS.map(async (a) => ({ id: a.id, label: a.label, openUrl: a.openUrlFor ? a.openUrlFor(await getPlatformState(a.id)) : a.openUrl }))),
    stages: STAGES,
    running: busy(),
  };
}

async function onUiMessage(msg) {
  switch (msg.type) {
    case 'ui:state':
      return uiState();
    case 'ui:refresh':
      if (msg.id) enqueue(msg.id, { force: true, reason: '手动' });
      else runAll('手动');
      return { ok: true };
    case 'ui:saveCred': {
      const id = String(msg.id || '');
      if (!CRED_ID.test(id) || !msg.username?.trim() || !msg.password) return { ok: false, error: L('参数不完整', 'Incomplete parameters') };
      // 正在用旧密码查的那次作废：它被拒时不能把新密码记成「被拒」
      invalidate(adapterOfCred(id));
      await setCredential(id, msg.username.trim(), msg.password, 'manual');
      // Wiley、MDPI、AIP：填了账号就算连接上了；刚允许的登录页先注入页面脚本，再去查
      if (SESSION_SITES[id] && (await chrome.permissions.contains({ origins: [PERMISSION[id]] }))) {
        await syncLoginScripts();
        await patchPlatformState(id, { connected: true, off: false });
        if (id === 'aip') for (const t of await chrome.tabs.query({ url: PERMISSION.aip })) await addAipSite(t.url || '', t.title);
      }
      await log('账号', `已保存 ${id} 的账号`);
      // 单个期刊的账号：把站点加进查询列表，否则没被自动发现的站点（例如 mc03 上的 JAS）永远不会被查询
      const site = /^scholarone:(.+)$/.exec(id)?.[1];
      if (site) await addS1Site(site);
      const adapterId = adapterOfCred(id);
      await clearNoSession(adapterId);
      enqueue(adapterId, { force: true, reason: '保存账号后验证' });
      if (adapterId === 'rex') enqueue('scholarone', { force: true, reason: '保存账号后验证' });
      return { ok: true };
    }
    case 'ui:deleteCred': {
      const id = String(msg.id);
      await removeCredential(id);
      await log('账号', `已删除 ${id} 的账号`);
      const pid = adapterOfCred(id);
      invalidate(pid);
      // 删掉了这个平台的最后一个账号、又不是靠连接查询的平台：当作不再用它，以后缺账号时不再提醒（见 runPlatform）
      if (!SESSION_SITES[pid] && !credStamp(byId[pid], (await credentialSummary()).creds)) await setPlatformStatus(pid, { lastOkAt: null });
      enqueue(pid, { reason: '删除账号后更新状态' });
      return { ok: true };
    }
    case 'ui:saveSettings': {
      const next = await saveSettings(msg.patch || {});
      return { ok: true, settings: next };
    }
    case 'ui:getIds': {
      // 「管理」：把已保存的内容原样放回文本框，改完整体保存
      const kind = String(msg.kind);
      if (kind === 'elsevier') return { ok: true, lines: (await getElsevierIds()).map((id) => `${TRACK_LINK}${id}`) };
      if (kind === 'iop' || kind === 'aps') return { ok: true, lines: (await getTrackIds(kind)).map((x) => x.replace('|', ' ')) };
      return { ok: false };
    }
    case 'ui:setElsevier': {
      const text = String(msg.text || '');
      // 管理（整体替换）时每行都要认得出：写错一行就把那篇稿件的记录删了。添加时可以粘贴夹着其他文字的邮件内容
      const bad = msg.append ? [] : text.split(/\n+/).map((l) => l.trim()).filter((l) => l && !l.split(/\s+/).some(parseTrackId));
      if (bad.length) return { ok: false, bad };
      const ids = text.split(/\s+/).map(parseTrackId).filter(Boolean);
      // 一条都没认出来：什么都不改（文本框清空后保存才是清空）
      if (!ids.length && (msg.append || text.trim())) return { ok: false, count: 0 };
      const keep = msg.append ? await getElsevierIds() : [];
      await setElsevierIds([...keep, ...ids]);
      if (!msg.append) {
        invalidate('elsevier');
        // 删掉的链接：对应的稿件记录一起删（记录的网址里带着追踪链接的 uuid）
        const live = new Set(ids);
        await deleteItems((k, it) => k.startsWith('elsevier:') && !live.has(parseTrackId(it.url)));
      }
      enqueue('elsevier', { force: true, reason: '更新 Track 链接' });
      return { ok: true, count: ids.length };
    }
    case 'ui:setIds': {
      const kind = String(msg.kind);
      const parse = { iop: parseIopIds, aps: parseApsEntries }[kind];
      if (!parse) return { ok: false };
      const text = String(msg.text || '');
      // 每行单独认：有认不出的行就整个不保存，免得写错一行就把那篇稿件的记录删了
      const bad = text.split(/\n+/).map((l) => l.trim()).filter((l) => l && !parse(l).length);
      if (bad.length) return { ok: false, bad };
      const ids = parse(text);
      if (!ids.length && (msg.append || text.trim())) return { ok: false, count: 0 };
      const keep = msg.append ? await getTrackIds(kind) : [];
      await setTrackIds(kind, [...keep, ...ids]);
      // 不再追踪的稿件：删掉记录
      if (!msg.append) {
        invalidate(kind);
        const live = new Set(ids.map((x) => `${kind}:${x.split('|')[0]}`));
        await deleteItems((k) => k.startsWith(`${kind}:`) && !live.has(k));
      }
      enqueue(kind, { force: true, reason: '更新稿件号' });
      return { ok: true, count: ids.length };
    }
    case 'ui:session': {
      // Wiley、MDPI、AIP、Springer Nature。连接：要能访问那个网站（清单里已有，除非你在浏览器里限制了网站访问）；断开：不再查询，删掉它的稿件
      const id = msg.id;
      if (!SESSION_SITES[id]) return { ok: false };
      const name = SESSION_SITES[id].name;
      if (msg.connect) {
        if (!(await chrome.permissions.contains({ origins: [PERMISSION[id]] }))) return { ok: false };
        // AIP 按期刊加：在期刊网站上点的「连接」带着那个网址；在账号页点的，加上已经打开的 AIP 期刊
        const tabs = id === 'aip' ? [...(msg.url ? [{ url: msg.url, title: msg.journal }] : []), ...(await chrome.tabs.query({ url: PERMISSION.aip }))] : [];
        return { ok: true, checking: await connectSession(id, tabs, `连接 ${name}`, { manual: true }) };
      }
      // 断开：作废正在进行的查询（改状态要排队，不能等它）；改完连接状态再作废一次，挡住排队期间刚启动、还读到「已连接」的查询
      invalidate(id);
      // off：你断开的，打开它的页面时不再自动连回去；还在暂存、没确认的登录也丢掉
      for (const [k, c] of Object.entries(await chrome.storage.session.get(null))) if (k.startsWith('capture:') && c?.platform === id) await chrome.storage.session.remove(k);
      await patchPlatformState(id, id === 'aip' ? { connected: false, off: true, sites: null, expired: null } : { connected: false, off: true });
      invalidate(id);
      // 保存的账号一起删掉（AIP 还有各期刊的）：断开就是不再用它
      for (const k of Object.keys((await credentialSummary()).creds)) if (k === id || k.startsWith(`${id}:`)) await removeCredential(k);
      // 稿件都删了：重新连接后的第一次查询按首次查询处理，不发新稿件通知
      const { windowId } = await setPlatformStatus(id, { status: 'disabled', message: B('未配置', 'Not set up'), running: false, lastOkAt: null, lastRunAt: null });
      if (windowId) {
        closeHandedWindow(windowId);
        await setPlatformStatus(id, { windowId: null });
      }
      await deleteItems((k) => k.startsWith(`${id}:`));
      await updateBadge();
      return { ok: true };
    }
    case 'ui:aipSite': {
      // 在 AIP 期刊网站上点扩展图标（已连接 AIP）：这本期刊还没加进来就加上；在等你登录的，马上再查
      const url = String(msg.url || '');
      const added = await addAipSite(url, msg.journal);
      const checking = added || aipWaiting(await getPlatformState('aip'), url);
      if (checking) enqueue('aip', { force: true, reason: added ? '打开了新的 AIP 期刊' : '打开了等待登录的 AIP 期刊' });
      return { ok: true, added, checking };
    }
    case 'ui:s1Add': {
      const site = parseS1Site(msg.site);
      if (!site) return { ok: false };
      await addS1Site(site);
      return { ok: true, site };
    }
    case 'ui:webAdd': {
      const u = new URL(String(msg.url));
      if (!/^https?:$/.test(u.protocol) || NATIVE_HOSTS.test(u.hostname)) return { ok: false, error: L('这个网站不需要这样添加', 'This site does not need to be added this way') };
      const site = siteOf(u.href);
      const first = !(await getPlatformState('web')).pages?.[site];
      const page = await mergeWebRows(site, Array.isArray(msg.rows) ? msg.rows : [], { url: u.href.split('#')[0], journal: cut(msg.journal, 120), family: msg.family, first });
      if (Array.isArray(msg.folders))
        await updatePlatformState('web', (cur) => {
          const p = cur.pages[site];
          const more = [...new Set([...(p.more || []), ...msg.folders.map(String).filter((f) => sameOrigin(f, u.origin))])].slice(-5);
          return { ...cur, pages: { ...cur.pages, [site]: { ...p, more } } };
        });
      if (first) await log('其他投稿网站', `已添加 ${page.journal}（${u.hostname}）`);
      await syncWebScripts();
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
      await log('其他投稿网站', `已移除 ${page.journal}`);
      return { ok: true };
    }
    case 'ui:markSeen':
      await markAllSeen();
      await updateBadge();
      return { ok: true };
    case 'ui:focusWindow':
      await chrome.windows.update(msg.windowId, { state: 'normal', focused: true }).catch(() => openPanel());
      return { ok: true };
    case 'ui:exportBackup':
      return { ok: true, text: await sealBackup(await collectBackup(), String(msg.password || '')) };
    case 'ui:importBackup': {
      const data = await openBackup(String(msg.text || ''), String(msg.password || ''));
      return { ok: true, ...(await restoreBackup(data)) };
    }
    case 'ui:clearAll':
      epoch++; // 正在运行的查询结果不再写回
      await closeAllWorkers();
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
  return null;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg?.type || msg.target === 'offscreen') return false;
  const fromExtensionPage = sender.id === chrome.runtime.id && sender.url?.startsWith(chrome.runtime.getURL('ui/'));
  const handler = msg.type.startsWith('ui:') ? (fromExtensionPage ? onUiMessage : null) : msg.type.startsWith('tracker:') && sender.tab ? onContentMessage : null;
  if (!handler) return false;
  handler(msg, sender).then(sendResponse, (e) => sendResponse({ ok: false, error: String(e?.message || e), code: e?.code }));
  return true;
});

chrome.storage.onChanged.addListener((changes) => {
  if (changes.items) updateBadge();
  if (changes.settings) syncLang();
});

// 调试用：在扩展的 service worker 控制台里可以直接调用
globalThis.tracker = { runPlatform, runAll, runDue, enqueue, stageOf, extract, request, formWith };

// 串行调度平台查询，合并同平台请求，管理失效、冷却、重查和结果写回。
import { scholaroneSites } from '../adapters/scholarone.js';
import { EJP_FAMILIES, ejpFamily, ejpOff } from './ejp.js';
import { credentialSummary } from './vault.js';
import { serial, getSettings, patchPlatformState, setPlatformStatus, snapshot, applyResults } from './store.js';
import { closeHandedTab, handedTab, forgetHanded } from './worker.js';
import { s1Server } from './hosts.js';
import { updateS1Server, s1Tabs, userS1Server } from './s1-tabs.js';
import { beginAccountCheck, finishAccountCheck } from './ieee-hints.js';
import { withWebFamilies } from './normalize.js';
import { needsYou } from './view.js';
import { B, pair, mapB } from './i18n.js';
import { ADAPTERS, byId, credStamp, stillRejected, makeCtx } from './platforms.js';
import { notifyChanges, notifyAttention, journalActions, updateBadge, forgetTabs } from './notifications.js';

let queue = Promise.resolve();
export let updating = false;

// 先封住队列入口，再等已接收的查询退出（包括轮换的 Cookie 恢复和复核）。
export function reloadAfterChecks() {
  if (updating) return;
  updating = true;
  queue.then(() => chrome.runtime.reload()).catch(e => {
    updating = false;
    console.error(e);
  });
}

const waiting = new Map(); // 排队中、还没开始的：平台 → 选项
let current = null; // 正在运行的任务
const checkStarts = new Map();
export let clearing = false;
const controllers = new Map();
let epoch = 0; // "全部清除"后丢弃还在路上的结果
// 断开平台、替换稿件号、删除账号时加一：在那之前发出的查询，结果不再写回（否则刚删的稿件会被写回来）
const generation = {};
export function invalidate(id) {
  generation[id] = (generation[id] || 0) + 1;
  controllers.get(id)?.abort();
}

// 所有异步任务在全部清除后失效，指定平台的任务在断开、换账号时也失效。
export function guard(id) {
  const started = epoch, version = generation[id];
  return () => !clearing && started === epoch && generation[id] === version;
}

// 连接或保存账号的查询可能先于授权事件开始。注册脚本期间跑完的查询也算，
// 但授权前已在跑的普通查询可能还看不到新权限，不能直接按 busy 跳过。
export function grantCheckGuard(id) {
  const valid = guard(id);
  const starts = checkStarts.get(id);
  const covered = () => current?.id === id && current.afterAccess;
  const checking = covered();
  return () => !checking && !covered() && valid() && starts === checkStarts.get(id);
}

export function beginClear() {
  clearing = true;
  epoch++;
  for (const controller of controllers.values()) controller.abort();
}

export function endClear() {
  clearing = false;
}

/** 同一平台已在排队时合并请求；正在运行时再排一次（例如运行中刚保存了新密码）。 */
export function enqueue(id, opts = {}) {
  if (clearing || updating || !byId[id]) return;
  const afterAccess = opts.afterAccess && !opts.sites && !opts.family;
  const w = waiting.get(id);
  // 合并时保留每个请求自己的范围；手动刷新一本刊不能让同队的定时查询绕开其他刊的冷却。
  if (w?.epoch === epoch) {
    if (id === 'aip' || id === 'scholarone' || id === 'web') w.scopes.push(opts);
    w.scheduled &&= !!opts.scheduled;
    w.afterAccess ||= afterAccess;
    return queue;
  }
  // epoch：全部清除之前排的队，清除后不再执行
  const job = { id, reason: opts.reason, epoch, scopes: [opts], scheduled: !!opts.scheduled, afterAccess };
  waiting.set(id, job);
  queue = queue.then(async () => {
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

export const busy = () => [...new Set([...(current ? [current.id] : []), ...waiting.keys()])];

export async function trackS1Tab(id, info, tab) {
  if (tab && !info.url && info.status !== 'complete') return;
  const alive = guard('scholarone');
  const server = await updateS1Server(id, tab);
  if (!server || !alive()) return;
  const tabs = await s1Tabs();
  if (!alive() || tabs.some(tab => userS1Server(tab) === server)) return;
  // 在队列里读最新 deferred，涵盖关页时正在执行、尚未写回的查询。
  return enqueue('scholarone', {
    reason: B('离开 ScholarOne 页面后', 'Left ScholarOne'),
    scheduled: true, retryOnly: true, server, allClosed: !tabs.length,
  });
}

export function queueStatus() {
  const jobs = [current, waiting.get('aip')].filter(j => j?.id === 'aip');
  const families = jobs.flatMap(j => j.scopes).flatMap(q =>
    q.sites ? q.sites.map(ejpFamily) : q.family ? [q.family] : EJP_FAMILIES);
  return { running: busy(), ejpRunning: [...new Set(families)] };
}

const cooling = (check) => ['need-human', 'blocked'].includes(check?.status) && Date.now() - check.lastRunAt < 12 * 3600000;

/** 这本 AIP 期刊在等你：登录过期了、要过人机验证，或者加进来以后还没读成功过。 */
export function aipWaiting(st, site) {
  return st.expired?.includes(site) || st.verify?.includes(site) || (st.sites?.[site] && !st.sites[site].okAt);
}

function journalsFor(before, scopes, families) {
  const off = ejpOff(before);
  return new Set(Object.keys(before.sites || {}).filter(site => {
    const family = ejpFamily(site);
    if (off.includes(family) || (families && !families.has(family))) return false;
    return scopes.some(q => (!q.sites || q.sites.includes(site)) && (!q.family || q.family === family) &&
      (!q.scheduled || !cooling(before.sites[site].check)) && (!q.recovery || aipWaiting(before, site)));
  }));
}

async function notifyJournals(ctx, before) {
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
      await notifyAttention(byId.aip, { tabId: action.tabId, action }, ctx.alive);
  }
}

export async function runPlatform(id, { reason = B('定时', 'scheduled'), families, scheduled, scopes } = {}) {
  // 在第一次 await 之前记下：之后你断开平台或全部清除，这次查询的结果就不再写回
  const myEpoch = epoch;
  const adapter = byId[id];
  const controller = new AbortController();
  controllers.set(id, controller);
  const ctx = await makeCtx(adapter, { signal: controller.signal, scheduled, alive: guard(id) });
  if (ctx.settings.pausedChecks.includes(id)) return;
  const { platforms = {} } = await chrome.storage.local.get('platforms');
  const prev = platforms[id] || {};
  // ScholarOne 验证页会阻止同服查询。其他服务器的查询结果不能结束这次交接。
  const pending = id === 'scholarone' ? prev.tabId : null;
  const remaining = [];
  // 补查不能重置常规周期。排队期间合并了手动或常规查询时，仍查全部期刊。
  if (id === 'scholarone' && scopes?.every(q => q.retryOnly)) {
    ctx.retryDeferred = [];
    for (const q of prev.deferred || []) {
      if (ctx.pausedSites.has(q.site)) continue;
      // 定时补查覆盖全部延后项。轮换会写父域 Cookie，要等最后一台服务器也空闲。
      const selected = scopes.some(s => !s.server || (q.scope === 'rotation' ? s.allClosed : s.server === s1Server(q.site)));
      (selected ? ctx.retryDeferred : remaining).push(q);
    }
    // 用户可能刚收完首屏就关页，后台还没来得及登记延后项。只补刚离开的那台服务器。
    if (scopes.some(s => s.server)) {
      const state = await ctx.getState();
      for (const { server } of scopes) {
        const site = state.lastUserSite?.[server];
        const token = state.tokens?.[site];
        if (!site || !token?.accountId || ctx.pausedSites.has(site) || s1Server(site) !== server ||
            ctx.retryDeferred.some(q => q.site === site && q.scope === 'check')) continue;
        const row = state.authors?.[site]?.[token.accountId];
        if (row && !row.complete && (row.expired || token.observedAt)) ctx.retryDeferred.push({ site, scope: 'check' });
      }
    }
    if (!ctx.retryDeferred.length) return;
  }
  // 先排除暂停的站点，整组暂停时不记开始日志、不改上次查询结果。
  if (id === 'scholarone' && ctx.pausedSites.size) {
    const sites = await scholaroneSites(ctx);
    ctx.s1Sites = sites.filter(site => !ctx.pausedSites.has(site));
    if (sites.length && !ctx.s1Sites.length) return;
  }
  // 保存本刊账号不应触发其他期刊登录。与全量任务合并时仍查全部。
  if (id === 'web' && scopes?.length && scopes.every(q => q.webSite)) {
    ctx.webSites = new Set(scopes.map(q => q.webSite).filter(site => !ctx.pausedSites.has(site)));
    if (!ctx.webSites.size) return;
  }
  // 本轮是否读全按审稿来源记。上次成功的时间随任务保存在 reviews，失败不覆盖它。
  if (ctx.settings.reviews && ['frontiers', 'mdpi', 'web', 'scholarone'].includes(id)) {
    ctx.reviewChecks = ctx.retryDeferred || ctx.webSites ? { ...prev.reviewChecks } : {};
    if (id === 'frontiers' || id === 'mdpi') ctx.reviewChecks[new URL(adapter.openUrl).hostname] = false;
  }
  const deferred = result => [...remaining, ...(result.deferred || []).filter(q =>
    !remaining.some(old => old.site === q.site && old.scope === q.scope))];
  const retry = result => ({
    ...(ctx.reviewChecks && { reviewChecks: ctx.reviewChecks }),
    ...(id === 'web' && { regularAt: ctx.webSites ? prev.regularAt || prev.lastRunAt || null : null }),
    retryAt: remaining.length && prev.retryAt ? prev.retryAt : result.retryLater ? Date.now() + 15 * 60000 : null,
    ...(id === 'scholarone' && {
      deferred: deferred(result),
      regularAt: ctx.retryDeferred ? prev.regularAt || prev.lastRunAt : Date.now(),
    }),
  });
  const before = id === 'aip' && await ctx.getState();
  const enabled = ctx.s1Sites ? ctx.s1Sites.length > 0 : await adapter.enabled(ctx);
  if (!enabled) {
    if (!ctx.alive() || ctx.omittedPaused) return;
    if (prev.status === 'disabled' && !prev.running && !prev.tabId) return;
    await setPlatformStatus(id, { status: 'disabled', message: B('未配置', 'Not set up'), running: false, tabId: null, ...retry({}) });
    try {
      if (prev.tabId) await closeHandedTab(prev.tabId);
    } finally {
      await updateBadge();
    }
    return;
  }
  if (before) {
    ctx.ejpSites = journalsFor(before, scopes || [{ scheduled }], families);
    for (const site of ctx.pausedSites) ctx.ejpSites.delete(site);
    if (!ctx.ejpSites.size) return;
  } else if (scheduled && !ctx.retryDeferred && cooling(prev)) return;
  if (prev.status === 'auth-rejected' && stillRejected(adapter, prev, (await credentialSummary()).creds)) {
    await ctx.log(B('账号上次被拒绝，请更新密码', 'Please update the rejected password'));
    return;
  }
  if (!ctx.alive()) return;
  await setPlatformStatus(id, { running: true });
  const [zh, en] = pair(reason);
  await ctx.log(B(`开始查询（${zh}）`, zh === en ? 'Starting check' : `Starting check (${en})`));
  const started = Date.now();
  let attentionTab;
  try {
    if (!ctx.alive()) return;
    // 单刊补查不能代替整个投稿平台的重新授权检查。
    if (!ctx.webSites && (!ctx.ejpSites || scopes?.some(s => !s.sites && !s.family && !s.scheduled)))
      checkStarts.set(id, (checkStarts.get(id) || 0) + 1);
    if (id === 'rex' || id === 'scholarone') await beginAccountCheck(ctx).catch(() => {});
    if (!ctx.alive()) return;
    const res = await adapter.run(ctx);
    attentionTab = res.attention?.tabId;
    if (!ctx.alive()) return; // 运行期间你断开了平台、改了稿件号或全部清除
    const authorDeferred = id === 'scholarone' && deferred(res).some(entry => entry.scope === 'check');
    if (res.skipped) {
      await setPlatformStatus(id, {
        // 补查仍被挡时，另一服的结果和上次成功时间都不变。
        ...(!ctx.retryDeferred && {
          status: !authorDeferred && res.retryLater && prev.status === 'ok' ? 'ok' : 'skipped',
          message: res.note, lastRunAt: Date.now(),
        }),
        running: false, ...retry(res),
      });
      await ctx.log(res.note);
      return;
    }
    const batch = snapshot(res.items);
    const count = batch.items.length;
    if (batch.conflicts) {
      (res.warnings ||= []).push(B('同一稿件返回了不同状态，暂时保留原记录', 'Conflicting statuses. Previous records retained.'));
      if (!count) res.checked = false;
    }
    const changes = await applyResults(batch, {
      firstRun: before ? (it) => !before.sites?.[it.site]?.okAt : !prev.lastOkAt, alive: ctx.alive,
      observedAt: ctx.s1Started,
    });
    if (!ctx.alive()) return; // 写入期间作废：刚写的稿件会被随后排队的删除清掉，不再记状态、发通知
    if (!batch.conflicts && (ctx.contacts || ctx.profiles)) await finishAccountCheck(ctx, res).catch(() => {});
    if (!ctx.alive()) return;
    if (!before && !pending && prev.tabId && prev.tabId !== res.attention?.tabId) {
      await closeHandedTab(prev.tabId);
      if (!ctx.alive()) return;
    }
    const warnings = (res.warnings || []).map(pair);
    // 补查只读了上次被挡的期刊，不能据此消除其余期刊的失败。
    if (ctx.retryDeferred && prev.message && !['ok', 'skipped'].includes(prev.status) &&
        !(prev.status === 'partial' && prev.deferredOnly) && !(pending && prev.status === 'need-human')) {
      if (prev.supplementalOnly && prev.status === 'partial') (res.supplementalWarnings ||= []).unshift(prev.message);
      else warnings.unshift(pair(prev.message));
    }
    // 补充读取仍报告问题，只有主列表不完整时才延长查询周期。
    const supplementalOnly = !warnings.length && !!res.supplementalWarnings?.length;
    warnings.push(...(res.supplementalWarnings || []).map(pair));
    const warn = warnings.length ? B(warnings.map(w => w[0]).join('；'), warnings.map(w => w[1]).join('; ')) : '';
    await setPlatformStatus(id, {
      tabId: res.attention?.tabId || pending || null,
      rejectedStamp: null,
      status: res.checked === false ? 'error' : warn || authorDeferred ? 'partial' : 'ok',
      // 只有作者查询延后时，界面沿用按服提示，正常刊仍按原周期查。
      ...(id === 'scholarone' && { deferredOnly: authorDeferred && !warn }),
      supplementalOnly,
      message: warn || res.note || B(`${count} 篇`, `${count} manuscript${count === 1 ? '' : 's'}`),
      running: false,
      lastRunAt: Date.now(),
      ...retry(res),
      lastOkAt: res.checked === false ? prev.lastOkAt || null : Date.now(),
      count: res.checked === false ? prev.count || 0 : count,
      ms: Date.now() - started, requests: ctx.requests,
    });
    // 已添加的网站可能全都过期，没有读到列表时不能记成查询成功 0 篇。
    if (id !== 'web' || res.checked) await ctx.log(B(`本次查到 ${count} 篇，${changes.length} 处变化`, `Found ${count} manuscripts, ${changes.length} changes`));
    if (!ctx.alive()) return;
    await notifyChanges(changes, ctx.alive);
    // 部分站点留了标签页给你处理（例如人机验证）
    if (!before && res.attention && prev.tabId !== res.attention.tabId && ctx.alive()) await notifyAttention(adapter, res.attention, ctx.alive);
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
    const now = await setPlatformStatus(id, { ms: Date.now() - started, requests: ctx.requests, status: code, message: e.message, running: false, ...retry(e), lastRunAt: Date.now(), tabId: e.tabId || pending || null, rejectedStamp });
    // 程序异常（不是平台返回的已知情况）带上调用栈，诊断报告里能定位到代码
    await ctx.log(mapB(e.message, (t, l) => (l === 'zh' ? `失败（${code}）：${t}` : `Failed (${code}): ${t}`)), 'error', code === 'error' ? e.stack : undefined);
    // 刚变成要处理，或新开了等你验证的标签页时通知（同样的问题不每轮都通知）
    if (!before && ctx.alive()) {
      const stored = await chrome.storage.local.get(['items', 'state:web']);
      const items = withWebFamilies(stored.items, stored['state:web']?.pages);
      const changed = (e.tabId && e.tabId !== prev.tabId) || prev.status !== code || !needsYou(id, prev, items);
      if (ctx.alive() && changed && needsYou(id, now, items)) await notifyAttention(adapter, e, ctx.alive);
    }
    if (code === 'error') console.error(e);
  } finally {
    // 作废的查询只收起「查询中」；全部清除后不再写（存储已经清空）
    if (myEpoch === epoch && !ctx.alive()) await setPlatformStatus(id, { running: false });
    if (ctx.alive() && (attentionTab || prev.tabId)) await forgetTabs();
    if (before && ctx.alive()) await notifyJournals(ctx, before);
    await updateBadge();
  }
}

function isDue(p, minutes) {
  if (p.retryAt && !p.deferred?.length) return Date.now() >= p.retryAt;
  const last = p.regularAt || p.lastRunAt;
  if (!last) return true;
  const elapsed = Date.now() - last;
  if (minutes >= 60) return elapsed >= minutes * 60000 * (0.9 + Math.random() * 0.2);
  // 分钟档失败后沿用原来最快的 1 小时，避免反复请求或开窗续登。手动刷新和更新账号不走这里。
  if (['error', 'parse-error', 'need-credential', 'link-expired'].includes(p.status) ||
      (p.status === 'partial' && !p.supplementalOnly && !p.deferredOnly)) return elapsed >= 3600000;
  // 不提前查。10 / 30 分钟档分别向后抖动最多 1 / 2 分钟，再等下一个分钟闹钟。
  return elapsed >= (minutes + Math.random() * Math.min(minutes / 10, 2)) * 60000;
}

export async function runDue(reason) {
  const settings = await getSettings();
  const summary = await credentialSummary().catch(() => null);
  if (!summary) return;
  const { creds } = summary;
  const { platforms = {} } = await chrome.storage.local.get('platforms');
  for (const a of ADAPTERS) {
    // 登录、轮换等可能跨过下一次闹钟。等本轮写入结果后再判断到期，避免紧接着又查一次。
    if (current?.id === a.id || settings.pausedChecks.includes(a.id)) continue;
    const p = platforms[a.id] || {};
    if (stillRejected(a, p, creds)) continue;
    // 要人工处理的：12 小时后再试（密码被拒的由上面 stillRejected 管：换了账号就照常查）
    if ((a.id === 'aip' || !cooling(p)) && isDue(p, settings.interval)) enqueue(a.id, { reason, scheduled: true });
    else if (a.id === 'scholarone' && p.deferred?.length && Date.now() >= p.retryAt)
      enqueue(a.id, { reason, scheduled: true, retryOnly: true });
  }
}

export function runAll(reason) {
  for (const a of ADAPTERS) enqueue(a.id, { reason });
}

// 小时档每次闹钟都重抽到期阈值，保留 10 分钟周期，避免提前查询和多余唤醒。
export const tickMinutes = (interval) => interval < 60 ? 1 : 10;

export async function ensureAlarms() {
  const periodInMinutes = tickMinutes((await getSettings()).interval);
  if ((await chrome.alarms.get('tick'))?.periodInMinutes !== periodInMinutes)
    await chrome.alarms.create('tick', { periodInMinutes, delayInMinutes: 1 });
}

export function onAlarm(a) {
  if (a.name === 'tick') runDue();
  else if (a.name === 'startup') runDue(B('浏览器启动', 'browser startup'));
  else if (a.name === 'installed') runDue(B('安装或更新', 'install or update'));
  else if (a.name.startsWith('soon:aip:')) enqueue('aip', { reason: B('期刊已登录', 'journal sign-in'), sites: [a.name.slice(9)], recovery: true });
  // 旧版本的整组闹钟不代表某一家已验证。
  else if (a.name.startsWith('soon:')) enqueue(a.name.slice(5), { reason: B('账号或登录有更新', 'account or sign-in changed'), scheduled: a.name === 'soon:aip' });
}

export async function sessionStuck(id) {
  const { platforms = {} } = await chrome.storage.local.get('platforms');
  return ['need-human', 'need-credential', 'blocked', 'disabled', 'auth-rejected'].includes(platforms[id]?.status);
}

/** 你在网页上处理好了（登录、过了验证码），平台却还停在"需要处理"时，不等 12 小时，尽快再查一次。 */
export async function retrySoonIfStuck(id, minutes, tab) {
  if (!await sessionStuck(id)) return;
  if (tab && await handedTab(tab.id, id)) await forgetHanded(tab.id);
  await retrySoon(id, minutes);
}

/** 正在查询时也设：你可能刚好在这次查询途中登录，它的结果不算数（到时还在查就排在后面）。 */
export function retrySoon(id, minutes) {
  const name = `soon:${id}`;
  if (id !== 'scholarone') return chrome.alarms.create(name, { delayInMinutes: minutes });
  // 登录、首次进入作者中心和随后翻页共用一个闹钟。串行比较，避免 15 分钟重试推迟已安排的首次查询。
  return serial(async () => {
    const pending = await chrome.alarms.get(name);
    if (!pending || pending.scheduledTime > Date.now() + minutes * 60000)
      await chrome.alarms.create(name, { delayInMinutes: minutes });
  });
}

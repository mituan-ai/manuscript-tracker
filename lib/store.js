// 本地状态：稿件、平台运行状态、设置、运行日志。全部在 chrome.storage.local。

import { baseManuscriptId, indexByManuscript, sameVersion, sameSubmission, duplicatePairs, hideDuplicates, resolveItems, withWebFamilies, isEndChoice, manualEndOf, journalKey, stageOf, stageSource } from './normalize.js';
import { blockedRead, deletedKeys, linkedOwner, mergeOwners, ownersOf } from './accounts.js';
import { isActive } from './view.js';
import { abbreviationReport } from './report.js';
import { usernamesForAbbreviation } from './vault.js';
import { alignEmItems, isEmItem } from './em.js';
import { authorPatch } from './s1-accounts.js';
import { s1Sites, s1SiteKey } from './hosts.js';

export const DEFAULT_SETTINGS = {
  captureLogins: true, // 你在网页上手动登录时，记下账号用于自动查询
  notify: true,
  reviews: false,
  push: { on: false, key: '' },
  phones: {},
  lang: 'auto', // 界面语言：auto（跟随浏览器界面语言）/ zh / en；扩展页面另存一份在 localStorage mt-lang
  pausedChecks: [], // 平台 id 或 id:站点
  scholaroneSites: [], // 手动指定的 ScholarOne 站点；另外会从 IEEE Author Portal 自动发现
  tcctConfids: [], // 手动指定的 TCCT 会议编号；另外会自动发现
  interval: 240, // 所有平台统一的查询间隔（分钟），只能是 INTERVALS 里的一档
};

/** 统一查询间隔（分钟）：每 10、30 分钟或每 1、4、12 小时。 */
export const INTERVALS = [10, 30, 60, 240, 720];

const nearestLegacy = (m) => [60, 240, 720].reduce((a, b) => (Math.abs(b - m) < Math.abs(a - m) ? b : a));

/**
 * 0.6 以前按平台分开设间隔（ScholarOne 2 小时、其他 6 小时）。换成统一一档：取原来各平台间隔的中位数，
 * 只取原三档里最近的一档。高频（1/2 小时）→ 1 小时，标准（2/6 小时）→ 4 小时，低频（6/12 小时）→ 12 小时。
 */
export function migrateInterval(settings) {
  if (INTERVALS.includes(settings.interval)) return settings.interval;
  const old = Object.values(settings.intervals || {}).filter((v) => v > 0).sort((a, b) => a - b);
  return old.length ? nearestLegacy(old[Math.floor((old.length - 1) / 2)]) : DEFAULT_SETTINGS.interval;
}

export async function getSettings() {
  const { settings = {} } = await chrome.storage.local.get('settings');
  const { intervals, otherPush, pauseWhenActiveMinutes, ...rest } = settings;
  return { ...DEFAULT_SETTINGS, ...rest, interval: migrateInterval(settings), scholaroneSites: s1Sites(settings.scholaroneSites) };
}

// 所有「读-改-写」都排在这一个队列里，互相不会覆盖；全部清除也排进来，清除前已经读出的数据不会再被写回去
let chain = Promise.resolve();
export function serial(fn) {
  const next = chain.then(fn);
  chain = next.catch(() => {});
  return next;
}

/** patch 可以是函数：拿当前设置算出要改的部分（在队列里读，不会被同时进行的保存覆盖）。 */
export function saveSettings(patch) {
  return serial(async () => {
    const cur = await getSettings();
    const next = { ...cur, ...(typeof patch === 'function' ? patch(cur) : patch) };
    next.interval = migrateInterval(next);
    next.scholaroneSites = s1Sites(next.scholaroneSites);
    await chrome.storage.local.set({ settings: next });
    if (cur.reviews && !next.reviews) await clearReviews();
    else if (cur.reviews) await clearReviews(cur.scholaroneSites.filter((site) => !next.scholaroneSites.includes(site)));
    return next;
  });
}

// 两个队列都读完才替换该站上次的结果。移除网站会作废本轮查询。
export function saveReviews(ctx, site, tasks) {
  return serial(async () => {
    const { settings, reviews = {} } = await chrome.storage.local.get(['settings', 'reviews']);
    if (!ctx.alive() || settings?.reviews !== true) return;
    if (ctx.settings.scholaroneSites?.includes(site) && !settings.scholaroneSites.includes(site)) return;
    await chrome.storage.local.set({ reviews: { ...reviews, [site]: { at: Date.now(), tasks } } });
  });
}

// 与账号、设置的改动在同一个写队列里。通用 ScholarOne 账号只清该平台。
export async function clearReviews(sites) {
  if (!sites) return chrome.storage.local.remove('reviews');
  if (!sites.length) return;
  const { reviews } = await chrome.storage.local.get('reviews');
  if (!reviews) return;
  for (const site of sites === 'scholarone' ? Object.keys(reviews).filter(s1SiteKey) : sites) delete reviews[site];
  await chrome.storage.local.set({ reviews });
}

/** 全部清除。 */
export const clearLocal = () => serial(() => chrome.storage.local.clear());

/** 运行日志：最多 300 条。不要把账号、密码、令牌写进日志。stack：程序异常的调用栈，诊断报告用。 */
export function log(source, msg, level = 'info', stack) {
  const entry = { at: Date.now(), source, level, msg: String(msg).slice(0, 500), ...(stack && { stack: String(stack).slice(0, 1500) }) };
  (level === 'error' ? console.warn : console.log)(`[${source}] ${entry.msg}`);
  return serial(async () => {
    const { logs = [] } = await chrome.storage.local.get('logs');
    logs.push(entry);
    await chrome.storage.local.set({ logs: logs.slice(-300) });
  }).catch(() => {});
}

export function getPlatformState(id) {
  return chrome.storage.local.get(`state:${id}`).then((r) => r[`state:${id}`] || {});
}

export function patchPlatformState(id, patch) {
  return updatePlatformState(id, (cur) => ({ ...cur, ...patch }));
}

/** 读-改-写平台状态（和其他写入排队，不会互相覆盖）。 */
/** fn 原样返回当前状态时不写存储（免得界面无谓重绘）。 */
export function updatePlatformState(id, fn, author) {
  return serial(async () => {
    const cur = await getPlatformState(id);
    const next = fn(cur);
    if (next !== cur) {
      const patch = id === 'scholarone' && author ? await authorPatch(author) : {};
      await chrome.storage.local.set({ ...patch, [`state:${id}`]: next });
    }
    return next;
  });
}

export function setPlatformStatus(id, status) {
  return serial(async () => {
    const { platforms = {} } = await chrome.storage.local.get('platforms');
    const { requests, ...fields } = status; // 请求耗时只记在这次查询的记录里
    platforms[id] = { ...(platforms[id] || {}), ...fields };
    if (status.lastRunAt && status.status !== 'disabled') {
      const p = platforms[id];
      const check = { at: status.lastRunAt, status: status.status, count: status.count, ms: status.ms, requests };
      p.checks = [...(p.checks || []), check].slice(-20);
    }
    await chrome.storage.local.set({ platforms });
    return platforms[id];
  });
}

// Elsevier 的审稿进度只比三项人数（和它的网页显示的一样）。整个对象比较时，字段顺序或别的字段一变，
// 每次查询都会多一条「Under Review → Under Review」
const REVIEW_COUNTS = ['ReviewInvitationsSent', 'ReviewInvitationsAccepted', 'ReviewsCompleted'];
const reviewCounts = (extra) => {
  const r = extra?.reviewSummary;
  return r && typeof r === 'object' ? REVIEW_COUNTS.map((k) => String(r[k] ?? '?')).join('/') : null;
};
// 0.8.1 及以前每次查询都可能多记一条状态、进度都没变的「A → A」，合并时清掉
const bogus = (h) => !h.initial && h.from === h.status && !h.review && !h.section && !h.fromSection;

const changed = (a, b) => a.status !== b.status || (a.section !== b.section &&
  stageOf(a.status, a.section, stageSource(a)) !== stageOf(b.status, b.section, stageSource(b)));

function historySection(it, field = 'section') {
  if (!it.section) return;
  const source = stageSource(it);
  if (stageOf(it.status, it.section, source) !== stageOf(it.status, undefined, source)) return { [field]: it.section };
}

// 同一批次不是时间线。重复行优先取较新的明确日期，等时冲突保留本地记录。
export function snapshot(items) {
  const rows = new Map();
  const conflicts = new Set();
  const readers = new Map();
  for (const it of items) {
    if (it.owner) {
      if (!readers.has(it.key)) readers.set(it.key, []);
      readers.get(it.key).push(it.owner);
    }
    const prev = rows.get(it.key);
    const diff = (it.updatedAt || 0) - (prev?.updatedAt || 0);
    if (!prev || diff > 0) {
      rows.set(it.key, it);
      conflicts.delete(it.key);
    } else if (!diff && changed(prev, it)) conflicts.add(it.key);
  }
  for (const key of conflicts) rows.delete(key);
  // 写入队列内先过滤被移除账号的原始行，再按键取状态和全部归属。
  return { items: [...rows.values()], conflicts: conflicts.size, ...(readers.size && { original: items, readers }) };
}

// 只在明确同刊、同版且原始状态相同的重复来源之间同步手动选择。
const sameEndRecord = (a, b, pairs) => a.status === b.status && sameVersion(a, b, pairs) &&
  ((!!journalKey(a.venue) && journalKey(a.venue) === journalKey(b.venue)) ||
    (a.platform === 'elsevierCN' && pairs?.get(a) === b) || (b.platform === 'elsevierCN' && pairs?.get(b) === a));

/**
 * 合并一次查询的结果，返回变化列表。
 * firstRun 为 true 或按稿件判断为 true 时（该平台第一次查询成功）只入库，不算"新稿件"。
 */
export function applyResults(items, { firstRun, alive = () => true, observedAt, passive = false }) {
  return serial(async () => {
    const { items: all = {}, removedItems = {}, removedAccounts = {}, accountLinks = {}, 'state:scholarone': s1 } =
      await chrome.storage.local.get(['items', 'removedItems', 'removedAccounts', 'accountLinks', 'state:scholarone']);
    if (!alive()) return [];
    const now = Date.now();
    const changes = [];
    const rows = Array.isArray(items) ? items : items.original || items.items;
    const deleted = deletedKeys(removedAccounts);
    let linked = false;
    const visible = rows.filter((it) => {
      if (it.platform === 'scholarone' && deleted.has(it.key)) {
        const author = s1?.authors?.[it.site]?.[it.owner?.accountId];
        // 临时会话号不能证明访问者是另一位合著者。
        if (author && !author.user && !author.loginId && !Object.values(removedAccounts).some(entry =>
          entry.keys?.includes(it.key) && entry.person && author.person && entry.person !== author.person)) return false;
      }
      // S1 的登录映射由作者登记事务独占写入。迟到的队列不能重新绑定改名前的账号。
      const scholar = it.platform === 'scholarone' && s1?.authors?.[it.site]?.[it.owner?.accountId];
      const current = scholar ? (accountLinks[it.owner?.accountId] || it.owner) : linkedOwner(it.owner, accountLinks);
      if (!scholar && it.owner?.loginId) linked = true;
      if (removedItems[it.key] || blockedRead(it, current, removedAccounts, deleted)) return false;
      const prev = all[it.key];
      if (prev && (observedAt && prev.lastSeenAt > observedAt || passive && changed(prev, it))) {
        if (scholar) mergeOwners(prev, [{ accountId: it.owner.accountId }]);
        return false;
      }
      return true;
    });
    const peers = new Map();
    const hasEm = visible.some((it) => isEmItem(it) || it.platform === 'emsubmit');
    const batch = snapshot(hasEm ? alignEmItems(all, visible) : visible);
    const current = Object.entries(all);
    let pairs;
    if (hasEm || batch.items.some((it) => ['elsevier', 'elsevierCN', 'snapp', 'aip', 'rex', 'scholarone'].includes(it.platform))) {
      const rows = new Map(current);
      for (const it of batch.items) rows.set(it.key, it);
      pairs = duplicatePairs([...rows.values()]);
      for (const [a, b] of pairs) {
        // 同一条新版 EM 可能同时对应经典网页和 Track，保留两边的旧记录。
        if (all[b.key]) peers.set(a.key, [all[b.key]]);
        if (all[a.key]) peers.set(b.key, [...(peers.get(b.key) || []), all[a.key]]);
      }
    }
    const prior = indexByManuscript(current.map(([, it]) => it));
    // 网站只能更新投稿信息，不能写入或覆盖本地的手动标记。
    for (const source of batch.items) {
      const { manualEnd: ignored, edits: ignoredEdits, owner, ...it } = source;
      const readers = batch.readers?.get(it.key);
      if (removedItems[it.key] || (!readers && deleted.has(it.key))) continue; // EM 对齐后可能换键
      const prev = all[it.key];
      if (readers) {
        const canonical = o => it.platform === 'scholarone' && s1?.authors?.[it.site]?.[o.accountId]
          ? { accountId: o.accountId } : accountLinks[o.accountId] || o;
        mergeOwners(it, [...ownersOf(prev), ...readers].map(canonical));
      }
      if (!prev) {
        // 首次见到：最近变化时间尽量用平台给的真实日期；很久以前的稿件只算补录，不提醒
        const known = it.updatedAt || it.decidedAt || it.submittedAt;
        const sameId = prior.get(baseManuscriptId(it.manuscriptId)) || [];
        const matches = peers.get(it.key) || sameId.filter((other) => sameVersion(source, other, pairs));
        const backfill = (typeof firstRun === 'function' ? firstRun(it) : firstRun) || matches.length || !it.submittedAt || now - it.submittedAt > 30 * 86400000;
        all[it.key] = { ...it, firstSeenAt: now, lastSeenAt: now, lastChangedAt: Math.min(known || now, now), history: [{ at: now, status: it.status, initial: true, ...historySection(it) }] };
        // 同一篇稿件在别的来源的记录上点过「不是同一篇」：新来源也记上，旧来源以后被删了也不丢
        const sources = [...sameId.filter((o) => sameSubmission(o, source, pairs)), ...matches];
        const unlinked = [...new Set(sources.flatMap((o) => o.unlinked || []))];
        if (unlinked.length) all[it.key].unlinked = unlinked;
        for (const peer of matches) {
          if (peer.edits) all[it.key].edits = peer.edits;
          if (manualEndOf(peer) && (sameEndRecord(peer, it) || (peers.has(it.key) && peer.status === it.status))) all[it.key].manualEnd = peer.manualEnd;
          if (peer.unseen && hideDuplicates([it, peer])[0] === it) {
            all[it.key].unseen = true;
            delete peer.unseen;
          }
        }
        if (!backfill) {
          all[it.key].unseen = true;
          changes.push({ type: 'new', item: all[it.key] });
        }
        continue;
      }
      const history = (prev.history || []).filter((h) => !bogus(h));
      const merged = { ...prev, ...it, firstSeenAt: prev.firstSeenAt, lastSeenAt: now, history, unseen: prev.unseen };
      const statusChanged = changed(prev, it);
      if (prev.manualEnd && statusChanged) merged.manualEnd = { ...prev.manualEnd, invalidated: true };
      // 这次没返回审稿进度：保留上次的，下次才有比较的基线
      const reviewFrom = reviewCounts(prev.extra), review = reviewCounts(it.extra);
      if (reviewFrom && !review) merged.extra = { ...it.extra, reviewSummary: prev.extra.reviewSummary };
      // Track 和新版 EM 的更新时间可能暂缺或回退，保留最新日期，避免恢复时重复记录。
      const submit = it.platform === 'emsubmit';
      const dated = submit || it.platform === 'elsevier' || it.platform === 'elsevierCN';
      const hadDate = dated && Number.isFinite(prev.updatedAt);
      const freshDate = dated && Number.isFinite(it.updatedAt) && (!hadDate || it.updatedAt > prev.updatedAt);
      if (hadDate && !freshDate) merged.updatedAt = prev.updatedAt;
      // 清掉了假记录：最近变化时间退回到剩下的最后一次真实变化，没有就用平台给的日期
      const lastChanged =
        history.length < (prev.history || []).length
          ? history.filter((h) => !h.initial).at(-1)?.at || Math.min(it.updatedAt || it.decidedAt || it.submittedAt || prev.firstSeenAt || now, now)
          : prev.lastChangedAt;
      // 一边没有人数时无法比较。两边人数相同的 review 记录表示只有站点日期更新，不提醒。
      const comparable = reviewFrom != null && review != null;
      const notify = statusChanged || (comparable && reviewFrom !== review);
      if (notify || (hadDate && freshDate && (submit || comparable))) {
        // 新版 EM 不提供审稿人数，日期前进也可能只是投稿信息更新。
        const detail = statusChanged ? { ...historySection(it), ...historySection(prev, 'fromSection') }
          : submit && !notify ? { review: 'site' } : { review, reviewFrom };
        // 只展示上次确认后至本次查询间的网站日期，未读和通知仍按发现时间处理。
        if (statusChanged && freshDate && Number.isFinite(prev.lastSeenAt) && it.updatedAt > prev.lastSeenAt && it.updatedAt <= now) {
          detail.siteAt = it.updatedAt;
        }
        merged.history = [...merged.history, { at: now, status: it.status, from: prev.status, ...detail }].slice(-60);
        merged.lastChangedAt = Math.max(now, (prev.lastChangedAt || 0) + 1);
        if (notify) {
          merged.unseen = true;
          changes.push({ type: 'status', item: merged, from: prev.status });
        }
      } else merged.lastChangedAt = lastChanged;
      all[it.key] = merged;
    }
    await chrome.storage.local.set({ items: all, ...(linked && { accountLinks }) });
    return changes;
  });
}

/** 读-改-写全部稿件记录：fn 直接改 all，返回值原样返回。 */
export function updateItems(fn) {
  return serial(async () => {
    const { items: all = {} } = await chrome.storage.local.get('items');
    const out = await fn(all);
    await chrome.storage.local.set({ items: all });
    return out;
  });
}

/** 只写用户改过的字段。简称按展示刊名共用，是否问过和本地保存一起落盘。 */
export function setItemEdits({ key, title, venue, abbr, journal }) {
  return serial(async () => {
    const { items = {}, journalAbbrs = {}, askedAbbrs = [] } =
      await chrome.storage.local.get(['items', 'journalAbbrs', 'askedAbbrs']);
    const row = resolveItems(items).find((it) => it.key === key);
    if (!row) return { ok: false };
    const edits = { ...row.edits };
    for (const [field, value] of Object.entries({ title, venue })) {
      if (value === undefined) continue;
      if (typeof value !== 'string' || value.length > 1000) return { ok: false };
      if (value.trim() && value.trim() !== row[field]) edits[field] = value.trim();
      else delete edits[field];
    }
    const patch = { items };
    if (title !== undefined || venue !== undefined) {
      const pairs = duplicatePairs(Object.values(items));
      for (const [k, it] of Object.entries(items)) {
        if (k !== key && !sameVersion(items[key], it, pairs)) continue;
        if (edits.title || edits.venue) it.edits = edits;
        else delete it.edits;
      }
    }
    let suggestion;
    if (abbr !== undefined) {
      // 打开编辑框后若网站换了刊名，不能把简称记到另一本刊上。
      const name = (edits.venue || row.venue || '').trim();
      const id = journalKey(name);
      if (!id || name !== journal || typeof abbr !== 'string' || abbr.length > 32) return { ok: false };
      const short = abbr.trim();
      if (!short) delete journalAbbrs[id];
      else if (journalAbbrs[id] !== short) {
        journalAbbrs[id] = short;
        const pair = JSON.stringify([id, short]);
        if (!askedAbbrs.includes(pair)) {
          const { removedItems = {}, accountLinks = {} } = await chrome.storage.local.get(['removedItems', 'accountLinks']);
          // 账号库不可读时仍保存本地简称，跳过无法核对的建议。
          const usernames = await usernamesForAbbreviation().catch(() => null);
          if (usernames) {
            const papers = [row, ...Object.values(items), ...Object.values(removedItems)];
            const owners = [...Object.values(accountLinks), ...papers.flatMap(ownersOf)];
            suggestion = abbreviationReport(name, short, papers, [...usernames, ...owners.map((o) => o.shortName)]);
          }
          if (suggestion) patch.askedAbbrs = [...askedAbbrs, pair];
        }
      }
      patch.journalAbbrs = journalAbbrs;
    }
    await chrome.storage.local.set(patch);
    return { ok: true, suggestion };
  });
}

/** 在写入队列里核对用户看到的状态，避免把刚刷出的新结果标成已结束。stage 为 null 表示撤销。 */
export function setManualEnd({ key, status, stage, at, expectedStage }) {
  return updateItems(async (all) => {
    const items = all[key] && (isEmItem(all[key]) || all[key].platform === 'emsubmit')
      ? withWebFamilies(all, (await getPlatformState('web')).pages) : all;
    const item = resolveItems(items).find((it) => it.key === key);
    if (!item || item.status !== status || (expectedStage && item.stage !== expectedStage)) return false;
    if (stage === null) {
      if (!item.manualEnd || item.manualEnd.at !== at) return false;
    } else if (!isEndChoice(stage) || !isActive(item)) return false;
    const now = Date.now();
    const rows = Object.values(all);
    const pairs = duplicatePairs(rows);
    const source = all[item.statusKey || key];
    if (item.statusKey && stage !== null) delete all[key].unseen;
    for (const it of rows) {
      if (it !== source && !sameEndRecord(source, it, pairs)) continue;
      if (stage === null) {
        if (it.manualEnd?.at === at) delete it.manualEnd;
      } else {
        it.manualEnd = { stage, status, at: now };
        delete it.unseen;
      }
    }
    return true;
  });
}

export const markSeen = (versions) => updateItems((all) => {
  for (const [key, at] of Object.entries(versions)) {
    if (all[key]?.unseen && all[key].lastChangedAt === at) delete all[key].unseen;
  }
});

/** 删掉符合条件的稿件记录。和 applyResults 排在同一个队列里：之前已经排队写入的结果，也会被删掉。 */
export const deleteItems = (match) => updateItems((all) => { for (const [k, it] of Object.entries(all)) if (match(k, it)) delete all[k]; });

// 暂停时保留最后的本地记录，恢复时不重发旧通知。同一版已折叠的来源一起移动，逐键拦截。
export function trackItem(key, restore) {
  return serial(async () => {
    const { items = {}, removedItems = {} } = await chrome.storage.local.get(['items', 'removedItems']);
    const from = restore ? removedItems : items;
    if (!Object.hasOwn(from, key)) return false;
    const row = from[key];
    const pairs = duplicatePairs(Object.values(from));
    for (const [k, it] of Object.entries(from)) {
      if (k !== key && (restore ? it.removedWith !== key : !sameVersion(row, it, pairs))) continue;
      delete it.unseen;
      if (restore) delete it.removedWith;
      else if (k !== key) it.removedWith = key;
      (restore ? items : removedItems)[k] = it;
      delete from[k];
    }
    await chrome.storage.local.set({ items, removedItems });
    return true;
  });
}

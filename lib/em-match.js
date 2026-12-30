import { clean } from './match-text.js';

// 旧版 EM 只有裸域和 www 共用站点键。新版列表按账号跨刊，不能把入口刊当成所有行的期刊。
export function emSite(site) {
  if (typeof site !== 'string') return null;
  const m = /^(?:www\.)?editorialmanager\.com\/([^/]+)$/i.exec(site);
  return m ? 'editorialmanager.com/' + m[1].toLowerCase() : null;
}

export const isSubmitUrl = (url) => URL.canParse(url) && new URL(url).hostname === 'submit.editorialmanager.com';
export const isSubmitWeb = (it) => it.platform === 'web' &&
  (/^submit\.editorialmanager\.com(?:\/|$)/i.test(it.site) || isSubmitUrl(it.url));
export const isEmItem = (it) => it.platform === 'web' && !!emSite(it.site) && !isSubmitWeb(it);

export const isElsevierTrack = it => it.platform === 'elsevier' || it.platform === 'elsevierCN';

// 按面板显示的本地日历算天数，避免夏令时切换时相邻两天相差 25 小时。
function localDay(at) {
  if (!at) return NaN;
  const d = new Date(at);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
}

export function emTitleDay(it) {
  const title = clean(it.title);
  const day = localDay(it.submittedAt);
  return title && Number.isFinite(day) ? JSON.stringify([title, day]) : null;
}

// 旧版把内部 ID 存进了稿号。正式稿号也可能用作键，不能只按键相同判断。
export function manuscriptIdOf(it) {
  if (it.platform !== 'emsubmit') return it.manuscriptId;
  const id = clean(it.manuscriptId);
  if (/^[\w-]+-[a-z]-\d{2,4}-\d+(?:\.?r\d+)?$/.test(id)) return it.manuscriptId;
  return it.key === 'emsubmit:' + it.manuscriptId || /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(id)
    ? '' : it.manuscriptId;
}

function identity(it) {
  const archived = isSubmitWeb(it);
  const code = clean(it.platform === 'emsubmit' ? it.url?.split('/')[3] : it.site?.split('/')[1]);
  const venue = clean(it.venue);
  return { it, archived, code, venue, number: clean(manuscriptIdOf(it)), title: clean(it.title), day: localDay(it.submittedAt) };
}

function sameJournal(a, b) {
  // Track 在期刊全名缺失时只给缩写。
  if (isElsevierTrack(a.it)) return !!a.venue && (a.venue === b.venue || a.venue === b.code);
  if (a.archived && a.venue && b.venue && a.venue !== a.code && b.venue !== b.code)
    return a.venue === b.venue;
  if (a.code && b.code) return a.code === b.code;
  return !!a.venue && a.venue === b.venue;
}

// 双方都有稿号时只按完整稿号匹配。缺号时要求同刊同题且双向唯一。
export function matchEmRows(left, right) {
  const pairs = new Map();
  if (!left.length || !right.length) return pairs;
  const targets = right.map(identity);
  const reverse = new Map();
  for (const a of left.map(identity)) {
    // 经典网页只有期刊当地的日期。和 Track 一样允许跨一天，迁移旧 submit 网页仍限同日。
    const days = a.archived ? 0 : 1;
    const matches = targets.filter((b) => sameJournal(a, b) && (a.number && b.number
      ? a.number === b.number : a.title && a.title === b.title && Math.abs(a.day - b.day) <= days));
    const exact = matches.filter((b) => a.number && b.number);
    const candidates = exact.length ? exact : matches;
    if (candidates.length !== 1) {
      for (const b of candidates) reverse.set(b.it, null);
      continue;
    }
    const b = candidates[0];
    if (exact.length) pairs.set(a.it, b.it);
    else reverse.set(b.it, reverse.has(b.it) ? null : a.it);
  }
  const taken = new Set(pairs.values());
  for (const [b, a] of reverse) if (a && !taken.has(b)) pairs.set(a, b);
  return pairs;
}

// 只从配对的经典网页或 Track 补正式稿号。两处给出不同稿号时不猜。
export function emDisplayNumber(twins) {
  const numbers = new Set(twins.filter((t) => isEmItem(t) || isElsevierTrack(t))
    .map((t) => String(t.manuscriptId || '').trim()).filter((id) => /^[a-z0-9][\w-]*-D-\d{2}-\d{5}(?:R\d+)?$/i.test(id)));
  return numbers.size === 1 ? [...numbers][0] : null;
}

export function emPairs(items) {
  const submissions = items.filter((it) => it.platform === 'emsubmit');
  const cn = items.filter((it) => it.platform === 'elsevierCN');
  if (!submissions.length && !cn.length) return new Map();
  // 同一篇新版稿件可以在三个来源出现，各自检查双向唯一性。
  const classic = items.filter(isEmItem);
  const pairs = new Map([...matchEmRows(classic, submissions),
    ...matchEmRows(items.filter((it) => it.platform === 'elsevier'), submissions),
    ...matchEmRows(cn, submissions)]);
  // 有号的经典 EM 可能还要让给 Track，按稿号统一合并，避免字段补到被隐藏的副本上。
  for (const [a, b] of matchEmRows(cn, classic)) {
    if (!b.manuscriptId && !pairs.has(a) && !pairs.has(b)) pairs.set(a, b);
  }
  return pairs;
}

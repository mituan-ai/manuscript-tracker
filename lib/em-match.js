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

const clean = (s) => typeof s === 'string' ? s.trim().replace(/\s+/g, ' ').toLowerCase() : '';
// 网页只给日期，接口带时分秒。按和面板相同的本地日期比较。
export function emTitleDay(it) {
  const title = clean(it.title);
  if (!title || !it.submittedAt) return null;
  return JSON.stringify([title, new Date(it.submittedAt).toDateString()]);
}

function identity(it) {
  const archived = isSubmitWeb(it);
  const code = clean(it.platform === 'emsubmit' ? it.url?.split('/')[3] : it.site?.split('/')[1]);
  const venue = clean(it.venue);
  const id = clean(it.manuscriptId);
  const fallback = it.platform === 'emsubmit' && !/^[\w-]+-[a-z]-\d{2,4}-\d+(?:\.?r\d+)?$/.test(id) &&
    (it.key === 'emsubmit:' + it.manuscriptId ||
    /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(id));
  return { it, archived, code, venue, number: fallback ? '' : id, titleDay: emTitleDay(it) };
}

function sameJournal(a, b) {
  if (a.archived && a.venue && b.venue && a.venue !== a.code && b.venue !== b.code)
    return a.venue === b.venue;
  if (a.code && b.code) return a.code === b.code;
  return !!a.venue && a.venue === b.venue;
}

// 两边都有完整稿号时只按稿号（含修订号），至少一边缺号时要求同刊、同题、同日且双向唯一。
export function matchEmRows(left, right) {
  const pairs = new Map();
  if (!left.length || !right.length) return pairs;
  const targets = right.map(identity);
  const reverse = new Map();
  for (const a of left.map(identity)) {
    const matches = targets.filter((b) => sameJournal(a, b) && (a.number && b.number
      ? a.number === b.number : a.titleDay && a.titleDay === b.titleDay));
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

export function emPairs(items) {
  const submissions = items.filter((it) => it.platform === 'emsubmit');
  return submissions.length ? matchEmRows(items.filter(isEmItem), submissions) : new Map();
}

// PKP stable-3_5_0 的 _submissions/assigned 接受 assignedWithRoles[]。
// 3.4 的 _submissions 仍是混合队列，必须从本刊看板取本人编号，再逐篇核实角色。
import { AUTHOR, ojs2Route } from '../lib/ojs.js';
import { B } from '../lib/i18n.js';

function statusOf(s) {
  if (s.status === 4) return 'Declined';
  if (s.status === 3) return 'Published';
  if (s.status === 5) return 'Scheduled for publication';
  if (s.stageId === 2 || s.stageId === 3) {
    const round = s.reviewRounds?.filter((r) => r.stageId === s.stageId).sort((a, b) => b.round - a.round)[0];
    // statusId 是当前轮考虑作者上传文件后计算的状态，优先于旧决定。
    if ([11, 15].includes(round?.statusId)) return 'Revisions submitted';
    if ([1, 2].includes(round?.statusId)) return 'Revisions requested';
    if (s.revisionsSubmitted) return 'Revisions submitted';
    if (s.revisionsRequested) return 'Revisions requested';
    return round?.round ? 'Review (Round ' + round.round + ')' : 'Review';
  }
  return ({ 1: 'Submission', 4: 'Copyediting', 5: 'Production' })[s.stageId] || s.stageName;
}

function titleOf(s) {
  const pub = s.publications?.find((p) => p.id === s.currentPublicationId);
  const labels = pub?.fullTitle || pub?.title || {};
  const title = typeof labels === 'string' ? labels : labels[pub?.locale] || Object.values(labels).find(Boolean);
  return title?.replace(/<\/?[a-z][^>]*>/gi, '').replace(/&(amp|lt|gt|quot|#39|nbsp);/g,
    (_, name) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' })[name]).trim();
}

const invalid = () => new Error(B('没有读到 OJS 作者列表', 'Could not read the OJS author list'));
// PKP 的 Y-m-d H:i:s 不带时区，按期刊日历日显示，不把服务器时钟当作用户当地时间。
const journalDate = (value) => value?.replace(/ \d{2}:\d{2}:\d{2}$/, '');
const expired = (r, base) => [401, 403].includes(r.status) || r.url?.split('?')[0] === base + '/login' ||
  /<body\b[^>]*\bpkp_page_login\b/i.test(r.text);

async function list(ctx, page, base) {
  const modern = new URL(page.url).pathname.includes('/dashboard/mySubmissions');
  const api = new URL(base + '/api/v1/_submissions' + (modern ? '/assigned' : ''));
  if (modern) {
    api.searchParams.set('assignedWithRoles[]', AUTHOR);
    api.searchParams.set('orderBy', 'id');
  } else {
    const r = await ctx.request(page.url);
    if (expired(r, base)) return null;
    if (!r.ok || r.url?.split('?')[0] !== page.url.split('?')[0]) throw invalid();
    const id = await ctx.extract('ojsUserId', r.text, r.url);
    if (!Number.isSafeInteger(id) || id <= 0) throw invalid();
    api.searchParams.set('assignedTo', id);
  }
  const rows = [];
  const seen = new Set();
  api.searchParams.set('count', 100);
  for (;;) {
    api.searchParams.set('offset', seen.size);
    const r = await ctx.request(api.href, { headers: { Accept: 'application/json' } });
    const sameEndpoint = r.url?.split('?')[0] === api.origin + api.pathname;
    let data;
    try { data = JSON.parse(r.text); } catch { /* 登录页和未登录的 401 可能不是 JSON。 */ }
    // OJS 3.5 对已登录但没有作者身份的读者也返回 401，重新登录不会改变角色。
    if (sameEndpoint && r.status === 401 && data?.error === 'user.authorization.roleBasedAccessDenied') return [];
    if (expired(r, base)) return null;
    if (!r.ok || !sameEndpoint) throw invalid();
    if (!Array.isArray(data?.items) || !Number.isSafeInteger(data.itemsMax) || data.itemsMax < 0) throw invalid();
    for (const s of data.items) {
      if (!Number.isSafeInteger(s?.id) || seen.has(s.id)) throw invalid();
      seen.add(s.id);
      if (!s.dateSubmitted || (s.submissionProgress && s.submissionProgress !== '0')) continue;
      if (!Array.isArray(s.stages)) throw invalid();
      if (!s.stages.some((stage) => stage.currentUserAssignedRoles?.includes(AUTHOR))) continue;
      const title = titleOf(s), status = statusOf(s);
      if (!title || !status) throw invalid();
      rows.push({ id: String(s.id), title, status, submitted: journalDate(s.dateSubmitted),
        updated: journalDate(s.dateLastActivity || s.lastModified) });
    }
    if (seen.size >= data.itemsMax) return rows;
    if (!data.items.length) throw invalid();
  }
}

// OJS 2.4 AuthorHandler 用 getRangeInfo('submissions')。只改本刊页码，不跟页内链接。
export async function readOjs2Lists(ctx, urls, { extractor, options, expired, invalid }) {
  const rows = [], seen = new Set();
  let journal;
  for (const base of urls) {
    const u = new URL(base);
    let last = 0, total;
    for (let page = 1; ; page++) {
      if (page > 1) u.searchParams.set('submissionsPage', page);
      const r = await ctx.request(u.href, options);
      if (expired(r)) return null;
      if (!r.ok || r.url !== u.href) throw invalid();
      const list = await ctx.extract(extractor, r.text, u.href);
      if (!list || list.first !== last + 1 || (page > 1 && list.total !== total)) throw invalid();
      journal ||= list.journal;
      for (const row of list.rows) {
        if (seen.has(row.id)) throw invalid();
        seen.add(row.id);
        rows.push({ ...row, url: u.href });
      }
      last = list.last;
      total = list.total;
      if (last === total) break;
    }
  }
  return { journal, rows };
}

async function list2(ctx, route) {
  const result = await readOjs2Lists(ctx, [route.author, route.archive], {
    extractor: 'ojs2Page', invalid,
    expired(r) {
      const dest = r.url && ojs2Route(new URL(r.url));
      return [401, 403].includes(r.status) || (dest?.page === 'login' && dest.login === route.login);
    },
  });
  return result && result.rows;
}

export async function readOjs(ctx, page) {
  const base = 'https://' + page.site;
  const route = ojs2Route(new URL(page.url));
  const read = () => route ? list2(ctx, route) : list(ctx, page, base);
  let rows = await read();
  if (rows) return { rows };
  const cred = await ctx.getCred('ojs:' + page.site);
  if (!cred || page.failedLoginAt === cred.savedAt) return { rows: null };
  const login = route?.login || base + '/login';
  const r = await ctx.request(login);
  if (!r.ok || r.url !== login) return { rows: null };
  const token = await ctx.extract(route ? 'ojs2Login' : 'ojsToken', r.text, login);
  if (!token || (ctx.alive && !ctx.alive())) return { rows: null };
  const fields = route ? { source: route.author.slice(new URL(login).origin.length), remember: '1' } : { csrfToken: token };
  // 不跟随重定向，避免 307/308 把密码转发到另一站。是否登录成功以重读列表为准。
  await ctx.request(route?.signIn || login + '/signIn', {
    redirect: 'manual', form: { username: cred.username, password: cred.password, ...fields },
  });
  rows = await read();
  return { rows, failedLoginAt: rows ? null : cred.savedAt };
}

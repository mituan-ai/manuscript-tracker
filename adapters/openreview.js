// 用浏览器里已登录的 OpenReview 页面访问 API v2，不复制或保存令牌。
import { openreviewLogin, requireAccess, SESSION_SITES } from '../lib/hosts.js';
import { needHuman, parseError } from '../lib/errors.js';
import { B, prefixB } from '../lib/i18n.js';
import { parseDate, stageOf } from '../lib/normalize.js';

const HOME = 'https://openreview.net/';
const LOGIN = HOME + 'login';
const LIMIT = 100;
// 标签页也可能只是自动登录超时，标题只写平台名。
const tabHint = { title: 'platform' };
const tabError = (message, keep = true) => needHuman(message, { ...tabHint, keep });

export async function openreviewProfile() {
  const cookie = await chrome.cookies.get({ url: HOME, name: 'openreview.user' });
  if (!cookie) return null;
  let id;
  try {
    id = JSON.parse(decodeURIComponent(cookie.value))?.profile?.id;
  } catch {}
  if (typeof id !== 'string' || !/^~\S+$/.test(id))
    throw parseError(B('登录信息缺少档案编号 profile.id', 'Missing profile.id in sign-in data'));
  return id;
}

// 注入工作标签页，每次只取一页。返回需要的字段，不传回作者列表、摘要、附件等内容。
export async function readNotes({ profile, offset, limit }) {
  if (location.origin !== 'https://openreview.net') return null;
  if (document.querySelector('#challenge-running, #challenge-form, .cf-turnstile, iframe[src*="challenges.cloudflare.com"], input[autocomplete=one-time-code], input[maxlength="6"], input[id*="verification-code" i]') ||
      /^Just a moment/i.test(document.title)) return { kind: 'verification' };
  if (!profile || /^\/login\/?$/.test(location.pathname) || document.querySelector('#password-input')) return { kind: 'login' };
  const url = new URL('https://api2.openreview.net/notes');
  url.search = new URLSearchParams({ 'content.authorids': profile, details: 'directReplies', limit, offset });
  try {
    const r = await fetch(url, { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(20000) });
    const text = await r.text();
    const status = r.status;
    if (/^\s*</.test(text) || !r.ok || r.redirected) {
      if (/ChallengeRequiredError|Just a moment|challenge-platform|cf-turnstile|captcha/i.test(text)) return { kind: 'verification', status };
      if (status === 401 || /\/login\/?(?:[?#]|$)/.test(r.url) || /id=["'](?:email|password)-input["']|UnauthenticatedError/i.test(text)) return { kind: 'login', status };
      return { kind: 'failed', status };
    }
    const data = JSON.parse(text);
    if (data?.name === 'ChallengeRequiredError') return { kind: 'verification', status };
    if (!Array.isArray(data?.notes) || data.error || data.errors?.length) return { kind: 'failed', status };
    const notes = data.notes.map((n) => ({
      id: n?.id, forum: n?.forum, invitations: n?.invitations, number: n?.number, cdate: n?.cdate, tmdate: n?.tmdate,
      title: n?.content?.title?.value, venue: n?.content?.venue?.value, venueid: n?.content?.venueid?.value,
      hasReview: n?.details?.directReplies?.some((r) => r.invitations?.some((id) => id.endsWith('/-/Official_Review'))),
    }));
    return { kind: 'notes', status, notes, count: data.count };
  } catch (e) {
    return { kind: e.name === 'TimeoutError' || e.name === 'AbortError' ? 'timeout' : 'failed' };
  }
}

const clean = (v) => typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
function venueName(status, venueid) {
  // 会议名通常直接在状态里。只有决定词时，再从组路径提取会议及年份。
  const name = status.replace(/^submitted to\s+/i, '').replace(/(?:^|\s)(?:poster|oral|spotlight|withdrawn|(?:desk )?reject(?:ed)?|accept(?:ed)?)(?: submission)?$/i, '');
  if (name && name !== status) return name;
  const parts = clean(venueid).split('/').filter(Boolean);
  if (!parts.length) return name;
  parts[0] = parts[0].replace(/\.[a-z]+$/i, '');
  return parts.filter((p) => !/^(?:conference|(?:blind_|withdrawn_|desk_rejected_|rejected_)?submission)$/i.test(p)).join(' ').replaceAll('_', ' ');
}

function missing(field) {
  return parseError(B('稿件缺少或无效的字段：' + field, 'Missing or invalid submission field: ' + field));
}

function submission(n) {
  if (!Array.isArray(n.invitations) || !n.invitations.length || n.invitations.some((s) => !clean(s))) throw missing('invitations');
  if (!n.invitations.some((s) => s.endsWith('/-/Submission'))) return null;
  if (!clean(n.id)) throw missing('id');
  if (!Number.isSafeInteger(n.number) || n.number < 1) throw missing('number');
  const title = clean(n.title);
  const status = clean(n.venue);
  if (!title) throw missing('content.title.value');
  if (!status) throw missing('content.venue.value');
  const venue = venueName(status, n.venueid);
  if (!venue) throw missing('content.venueid.value');
  const submittedAt = Number.isSafeInteger(n.cdate) && parseDate(n.cdate);
  const updatedAt = Number.isSafeInteger(n.tmdate) && parseDate(n.tmdate);
  if (!submittedAt || !updatedAt) throw missing(!submittedAt ? 'cdate' : 'tmdate');
  return {
    platform: 'openreview', key: 'openreview:' + n.id, manuscriptId: venue + ' #' + n.number,
    // 审稿时 venue 仍可能是投稿标签。只依据可见的正式评审更新已投稿状态。
    status: n.hasReview && stageOf(status, null, 'openreview') === 'submitted' ? 'Under Review' : status,
    title, venue, submittedAt, updatedAt, url: HOME + 'forum?id=' + encodeURIComponent(clean(n.forum) || n.id),
  };
}

async function list(ctx, w, profile) {
  const items = [], seen = new Set();
  for (let offset = 0; ; ) {
    if (!ctx.alive()) throw new Error('Cancelled');
    const step = B('读取投稿列表，已查 ' + offset + ' 条作品', 'Reading submissions after ' + offset + ' works');
    ctx.log(step);
    const page = await ctx.request(async () => {
      const [frame] = await chrome.scripting.executeScript({
        target: { tabId: w.tabId }, func: readNotes, args: [{ profile, offset, limit: LIMIT }],
      }).catch(() => []);
      return frame?.result;
    });
    if (page?.kind === 'verification') throw tabError(B('请在 OpenReview 标签页完成验证', 'Complete verification in the OpenReview tab'));
    if (page?.kind === 'login') return null;
    if (page?.kind === 'timeout') throw new Error(B('读取投稿列表超时', 'Timed out reading submissions'));
    if (page?.kind !== 'notes') throw parseError(prefixB(page?.status ? 'HTTP ' + page.status : 'OpenReview', B('无法读取投稿列表', 'Could not read submissions')));
    for (const note of page.notes) {
      const item = submission(note);
      if (note.id && seen.has(note.id)) throw parseError(B('分页返回重复作品', 'Duplicate work across pages'));
      seen.add(note.id);
      if (item) items.push(item);
    }
    // 按过滤之前的作品数翻页。空列表的实测响应只有 notes，没有 count。
    offset += page.notes.length;
    if (page.count == null ? page.notes.length < LIMIT : offset === page.count) return { items };
    if (!page.notes.length || (page.count != null && (!Number.isSafeInteger(page.count) || offset > page.count)))
      throw parseError(B('投稿列表分页不完整', 'Incomplete submission list'));
  }
}

export default {
  id: 'openreview', label: 'OpenReview', credIds: ['openreview'], openUrl: LOGIN,
  errorHints: { 'need-human': tabHint },
  async enabled(ctx) {
    return !!(await ctx.getState()).connected;
  },
  async run(ctx) {
    await requireAccess('openreview', B('请允许访问 OpenReview 网站和接口', 'Allow access to the OpenReview site and API'));
    ctx.log(B('检查 OpenReview 登录档案', 'Checking the OpenReview profile'));
    let login = !(await openreviewProfile());
    const result = await ctx.signIn({
      credId: 'openreview', url: login ? LOGIN : HOME, label: 'OpenReview', maxAttempts: 1,
      verificationError: () => tabError(B('请在登录标签页完成验证', 'Complete verification in the sign-in tab')),
      timeoutError: (w) => w.page?.kind !== 'verification' && tabError(B('没能自动登录 OpenReview，请在标签页里手动登录', 'Could not sign in to OpenReview automatically. Sign in manually in the tab.'), !!w.credId),
      opening: B('在后台标签页打开 OpenReview', 'Opening OpenReview in a background tab'),
      atLogin: (tab) => openreviewLogin(tab.url),
      loginMessage: B('已到达 OpenReview 登录页', 'Reached OpenReview sign-in'),
      ready: (_, tab) => SESSION_SITES.openreview.pages.test(tab.url || ''),
      check: async (w) => {
        const profile = await openreviewProfile();
        const rows = await list(ctx, w, profile);
        if (rows) return rows;
        if (login || w.loginReached) throw needHuman(B('登录后仍未取得 OpenReview 会话', 'OpenReview session unavailable after sign-in'));
        // 档案 Cookie 仍在，接口已要求重新登录。只转到登录页一次。
        login = true;
        ctx.log(B('会话过期，转到 OpenReview 登录页', 'Session expired, opening OpenReview sign-in'));
        await chrome.tabs.update(w.tabId, { url: LOGIN });
        return null;
      },
    });
    if (!result) throw needHuman(B('未登录，请登录 OpenReview', 'Sign in to OpenReview'));
    return result;
  },
};

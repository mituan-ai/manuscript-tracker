// My Articles 直接用列表项渲染卡片和 Latest Progress。私人草稿计入 total，却可能不在 data 中。
import { sessionAdapter } from './session.js';
import { jsonPage, textField as text } from './pages.js';
import { RESEARCH_SQUARE as origin, SESSION_SITES } from '../lib/hosts.js';
import { needHuman, parseError } from '../lib/errors.js';
import { B } from '../lib/i18n.js';
import { parseDate } from '../lib/normalize.js';
import { researchSquareOutline } from '../lib/report.js';
import { SIGN_IN_FAILED } from '../lib/worker.js';

const id = 'researchsquare';
const invalid = () => parseError(B('未能读全 Research Square 稿件列表', 'Could not read the complete Research Square article list.'));
const expired = () => needHuman(B('请登录一次 Research Square', 'Sign in to Research Square once'));

async function api(request, path, detail = false) {
  const r = await request(origin + '/api/' + path, { redirect: 'error' });
  if (r.status === 401) return null;
  const data = jsonPage(r, invalid);
  // 单篇没有访问权也会报 403，不能因此重登。网关错误或 HTML 也不能当作退出。
  if (!detail && r.status === 403 && data?.error === 'forbidden' && data.message === 'Unauthorized.') return null;
  if (r.status !== 200 || !data || data.error) throw invalid();
  return data;
}

export async function researchSquareSignedIn(request, username) {
  const result = await api(request, 'auth/user');
  if (!result || result.user === null) return false;
  const user = result.user;
  if (!text(user?.identity) || !Array.isArray(user.roles)) throw invalid();
  const email = text(user.email);
  return !username || !email || email.toLowerCase() === username.toLowerCase();
}

// 对应看板 Latest Progress。审稿邀请只取人数，不把审稿人的姓名当作序号。
function latest(event) {
  const index = /^[1-9]\d*$/.test(event?.index) ? event.index : null;
  switch (event?.type) {
    case 'decision': return 'Editorial decision: ' + (text(event.content) || 'unknown');
    case 'checksComplete': return 'Submission checks complete';
    case 'checksFailed': return 'Submission checks failed';
    case 'editorInvitedReview': return index ? 'Review #' + index + ' received' : 'Reviews received';
    case 'reviewerAgreed': return index ? 'Reviewer #' + index + ' agreed' : 'Reviewers agreed';
    case 'reviewersInvited': return /^\d+$/.test(event.content) ? event.content + ' reviewer(s) invited' : 'Reviewers invited';
    case 'editorAssigned': return 'Editor assigned';
    case 'editorInvited': return 'Editor invited';
    case 'published': return 'Published';
    case 'submitted':
    case 'transferred': {
      const action = event.type === 'submitted' ? 'Submitted' : 'Transferred';
      const venue = text(event.content);
      return venue ? action + ' to ' + venue : action;
    }
    default: return text(event?.type);
  }
}

// 已发文章也可能有修订草稿。只看 draftVersion 会把正式版本一起漏掉。
function draft(row) {
  return text(row.status) === 'New Draft' || (!text(row.status) && row.draftVersion?.status === 'draft' &&
    row.nonDraftVersions?.length === 0 && !row.published);
}

async function article(request, row, manuscriptId) {
  if (draft(row)) return;
  if (!text(row.status) && !text(row.recentEditorialEvents?.[0]?.type)) {
    const detail = await api(request, 'article/' + manuscriptId, true);
    if (detail?.identity !== manuscriptId) throw invalid();
    row = { ...row, ...detail };
    if (draft(row)) return;
  }
  const label = text(row.status);
  const progress = latest(row.recentEditorialEvents?.[0]);
  const status = [label, progress !== label && progress].filter(Boolean).join(' · ');
  const title = row.manuscriptTitle === '' ? '[no title]' : text(row.manuscriptTitle);
  if (!title || !status) throw invalid();
  const path = row.allowDirectSubmit && (row.published || label === 'QA/QC check') ? 'private/article-overview'
    : row.published ? 'latest' : 'private/timeline';
  return {
    platform: id, key: id + ':' + manuscriptId, manuscriptId, title, status,
    venue: text(row.journal?.title) || 'Research Square',
    // postedDate 只用于直接发布的预印本。期刊送审时间未知，createdAt 还可能只是创建草稿。
    submittedAt: row.allowDirectSubmit ? parseDate(text(row.postedDate)) : null,
    updatedAt: parseDate(text(row.updatedAt)),
    url: origin + '/article/' + manuscriptId + '/' + path,
  };
}

async function submissions(ctx, username) {
  if (!await researchSquareSignedIn(ctx.request, username)) return null;
  const seen = new Set(), items = [];
  let outline, expectedTotal;
  try {
    for (let offset = 0; ; offset += 10) {
      const page = await api(ctx.request, 'article/list?offset=' + offset);
      if (!page) return null;
      const { data, rows, limit, total } = page;
      if (!Array.isArray(data)) throw invalid();
      outline = researchSquareOutline(outline, data);
      // total 可包含未返回的私有草稿，但同一轮应保持不变，且不能小于已返回的行数。
      expectedTotal ??= total;
      if (page.offset !== offset || limit !== 10 || rows !== data.length || rows > limit ||
          !Number.isSafeInteger(total) || total !== expectedTotal || total < offset + rows) throw invalid();
      for (const row of data) {
        const key = text(row?.identity);
        if (!/^rs-\d+$/.test(key) || seen.has(key)) throw invalid();
        seen.add(key);
        const item = await article(ctx.request, row, key);
        if (item) items.push(item);
      }
      if (rows < limit || offset + rows === total) break;
    }
    return { items };
  } finally {
    if (outline || (await ctx.getState()).articleList) await ctx.setState({ articleList: outline || null });
  }
}

export default sessionAdapter({
  id, credIds: [id], openUrl: origin + '/home',
  async run(ctx) {
    const result = await submissions(ctx);
    if (result) return result;
    const credential = await ctx.getCred(id);
    if (!credential) throw expired();
    const retry = await ctx.signIn({
      credId: id, label: this.label, credential, url: origin + '/login', maxAttempts: 1,
      ready(w, tab) {
        if (w.page?.kind === 'missing-form') throw expired();
        return SESSION_SITES[id].pages.test(tab.url);
      },
      check: async () => await submissions(ctx, credential.username) || SIGN_IN_FAILED,
    });
    if (!retry) throw expired();
    return retry;
  },
});

// TSP Intelligent Journal System。各刊共用账号和 articleId，列表只需浏览器的会话 Cookie。
import { IJS, ijsLogin, SESSION_SITES, requireAccess } from '../lib/hosts.js';
import { needHuman, parseError } from '../lib/errors.js';
import { B } from '../lib/i18n.js';
import { parseDate } from '../lib/normalize.js';
import { SIGN_IN_FAILED } from '../lib/worker.js';

const app = IJS + '/page/index.html#';
const home = app + '/v2/home/';
const invalid = () => parseError(B('未能读全 IJS 稿件列表', 'Could not read the full IJS manuscript list'));
const text = (v) => typeof v === 'string' ? v.trim() : '';

async function read(request, path) {
  const r = await request(IJS + '/v2/api/submissions/' + path);
  if (r.status === 401) return null;
  let body;
  try { body = JSON.parse(r.text); } catch {}
  if (body?.code === 4004) return null;
  if (!r.ok || body?.code !== 2000 || body.data == null) throw invalid();
  return body.data;
}

async function page(request, path, n) {
  const data = await read(request, path + '&pageNo=' + n + '&pageSize=10');
  if (data && Array.isArray(data.list) && Number.isSafeInteger(data.total) && data.total >= data.list.length) return data;
  if (data === null) return null;
  throw invalid();
}

export async function ijsSignedIn(request) {
  return !!await page(request, 'submitted?tab=ALL', 1);
}

async function submissions(ctx) {
  const items = new Map();
  let skipped = 0;
  for (const path of ['submitted?tab=ALL', 'submitted?tab=ARCHIVED', 'co-authored?tab=ALL']) {
    const seen = new Set();
    let total;
    for (let n = 1; ; n++) {
      const data = await page(ctx.request, path, n);
      if (!data) return null;
      total ??= data.total;
      if (data.total !== total || (!data.list.length && total)) throw invalid();
      for (const row of data.list) {
        const manuscriptId = String(row?.articleId ?? '').trim(), status = text(row?.statusText);
        if (!/^[1-9]\d*$/.test(manuscriptId) || !status || seen.has(manuscriptId)) throw invalid();
        seen.add(manuscriptId);
        if (/^(draft|in preparation)$/i.test(status)) { skipped++; continue; }
        if (items.has(manuscriptId)) continue;
        const title = text(row.title), venue = text(row.journalAbbreviation);
        if (!title || !venue) throw invalid();
        items.set(manuscriptId, {
          platform: 'ijs', key: 'ijs:' + manuscriptId, manuscriptId, title, venue, status,
          submittedAt: parseDate(row.submissionTimestamp) ?? parseDate(row.submissionDate),
          url: home + path.split('?')[0],
        });
      }
      if (seen.size === total) break;
      if (seen.size > total || data.allowPage === false) throw invalid();
    }
  }
  // 前端另把 drafts 拼到首页。修回草稿可能沿用正式稿号，绝不能用它的 updateTime 覆盖投稿日期。
  const drafts = await read(ctx.request, 'drafts');
  if (drafts === null) return null;
  if (!Array.isArray(drafts) || drafts.some((d) => !d?.draftId)) throw invalid();
  ctx.log('IJS parsed=' + items.size + ' drafts=' + (drafts.length + skipped));
  return { items: [...items.values()] };
}

export default {
  id: 'ijs', label: 'Tech Science Press IJS', credIds: ['ijs'], openUrl: home + 'submitted',
  async enabled(ctx) {
    return !!(await ctx.getState()).connected;
  },
  async run(ctx) {
    await requireAccess('ijs', B('请允许访问 IJS', 'Allow access to IJS'));
    const result = await submissions(ctx) || await ctx.signIn({
      credId: 'ijs', label: 'IJS', url: app + '/c/login', maxAttempts: 1,
      atLogin: (tab) => tab.status === 'complete' && ijsLogin(tab.url),
      ready(w, tab) {
        if (w.page?.kind === 'missing-form') throw parseError(B('未认出 IJS 登录表单', 'Unrecognised IJS sign-in form'));
        return SESSION_SITES.ijs.pages.test(tab.url);
      },
      check: async () => await submissions(ctx) || SIGN_IN_FAILED,
    });
    if (!result) throw needHuman(B('请登录一次 IJS', 'Sign in to IJS once'));
    return result;
  },
};

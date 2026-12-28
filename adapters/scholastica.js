// My Manuscripts 一次返回全部投稿。空账号的导航栏可能没有入口，每次用本站会话取当前用户。
import { SCHOLASTICA, SCHOLASTICA_SIGN_IN, requireAccess } from '../lib/hosts.js';
import { assertCredentialOrigin } from '../lib/http.js';
import { authRejected, needHuman, parseError } from '../lib/errors.js';
import { B } from '../lib/i18n.js';
import { parseDate } from '../lib/normalize.js';

const invalid = () => parseError(B('未能读取 Scholastica 返回的数据', 'Could not read the Scholastica response'));
const expired = () => needHuman(B('登录已过期，请登录一次 Scholastica', 'Session expired. Sign in to Scholastica again.'));
const text = (s) => typeof s === 'string' ? s.trim() : '';

async function get(request, path) {
  const r = await request(SCHOLASTICA + path);
  if (r.status === 401) return null;
  if (r.status !== 200) throw invalid();
  let data;
  try { data = JSON.parse(r.text); } catch {}
  if (!data || data.error || data.success === false) throw invalid();
  return data;
}

export async function scholasticaUser(request, email) {
  const profile = await get(request, '/api/auth/validate_token.json');
  if (!profile) return null;
  const user = profile.data;
  if (profile.success !== true || !Number.isSafeInteger(user?.id) || user.id < 1) throw invalid();
  if (email && text(user.email).toLowerCase() !== email.toLowerCase()) return null;
  return user.id;
}

async function submissions(request, email) {
  const id = await scholasticaUser(request, email);
  if (!id) return null;
  const data = await get(request, '/api/v1/users/' + id + '/submissions');
  if (!data) return null;
  if (!Array.isArray(data.submission_history) || !Array.isArray(data.law_review_submissions_only)) throw invalid();
  const items = [];
  // 群投及法学评论单独列表尚无实样，不能从汇总数字推断单刊结果。
  let unsupported = data.law_review_submissions_only.length > 0;
  for (const row of data.submission_history) {
    if (!text(row?.type)) throw invalid();
    if (row.type === 'draft_submission') continue;
    if (row.type !== 'manuscript') { unsupported = true; continue; }
    const manuscriptId = String(row.id ?? ''), title = text(row.title), venue = text(row.journal_name);
    const group = text(row.workflow_group_text);
    const state = text(row.workflow_state_text) || (row.is_revise_and_resubmit === true ? 'Revise and Resubmit' : '');
    if (!/^[1-9]\d*$/.test(manuscriptId) || !title || !venue || !group) throw invalid();
    const link = text(row.manage_url);
    const url = link && URL.canParse(link, SCHOLASTICA) ? new URL(link, SCHOLASTICA) : null;
    items.push({
      platform: 'scholastica', key: 'scholastica:' + manuscriptId, manuscriptId, title, venue,
      status: state && state.toLowerCase() !== group.toLowerCase() ? group + ' · ' + state : group,
      submittedAt: parseDate(row.created_at), updatedAt: parseDate(row.updated_at),
      url: SCHOLASTICA + (url?.origin === SCHOLASTICA ? url.pathname : '/my-manuscripts/' + id),
    });
  }
  if (!unsupported) return { items };
  return { items, checked: items.length > 0, warnings: [B('有群投或未识别的投稿记录，请在 Scholastica 查看',
    'Check Scholastica for group submissions or unrecognized entries.')] };
}

// 扩展后台带同一个 XSRF 令牌提交仍会收到 422。只在本站登录页的隔离环境提交，向后台返回状态码。
async function postLogin(url, email, password) {
  if (location.href !== 'https://app.scholasticahq.com/login') return;
  const token = /(?:^|;\s*)XSRF-TOKEN=([^;]+)/.exec(document.cookie)?.[1];
  if (!token) return;
  const { status } = await fetch(url, {
    method: 'POST', mode: 'same-origin', credentials: 'include', redirect: 'manual', signal: AbortSignal.timeout(20000),
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': decodeURIComponent(token) },
    body: JSON.stringify({ email, password }),
  });
  return { status };
}

export default {
  id: 'scholastica', label: 'Scholastica', credIds: ['scholastica'], openUrl: SCHOLASTICA + '/',
  async enabled(ctx) {
    return !!(await ctx.getState()).connected;
  },
  async run(ctx) {
    await requireAccess('scholastica', B('请允许访问 Scholastica', 'Allow access to Scholastica'));
    const result = await submissions(ctx.request);
    if (result) return result;
    const cred = await ctx.getCred('scholastica');
    if (!cred) throw expired();
    const url = SCHOLASTICA + '/login';
    assertCredentialOrigin('scholastica', SCHOLASTICA_SIGN_IN);
    const login = await ctx.signIn({
      url, label: this.label, credId: 'scholastica', credential: cred, maxAttempts: 1, timeoutMs: 30000, timeoutError: expired,
      ready: (_, tab) => tab.url === url,
      check: ({ tabId }) => ctx.request(async () => {
        const [frame] = await chrome.scripting.executeScript({
          target: { tabId }, world: 'ISOLATED', func: postLogin, args: [SCHOLASTICA_SIGN_IN, cred.username, cred.password],
        }).catch(() => []);
        // 没有结果也结束等待，避免工作页轮询重复提交密码。
        return frame?.result || { status: 0 };
      }),
    });
    if (login?.status === 401) throw authRejected(B('Scholastica 邮箱或密码错误，请更新账号', 'Incorrect Scholastica email or password. Update your account.'));
    if (login?.status !== 200) throw expired();
    const retry = await submissions(ctx.request, cred.username);
    if (!retry) throw expired();
    return retry;
  },
};

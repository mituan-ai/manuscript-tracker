// Science CTS 是单页应用。只使用 /scc 的会话，不保存 TOKEN，也不把它转发给重定向目标。
import { SCIENCE, SESSION_SITES, scienceLogin, requireAccess } from '../lib/hosts.js';
import { needHuman, parseError } from '../lib/errors.js';
import { B } from '../lib/i18n.js';
import { parseDate, stageOf } from '../lib/normalize.js';
import { SIGN_IN_FAILED } from '../lib/worker.js';

const HOME = SCIENCE + '/scc/';
const LOGIN = HOME + '#/login';
const TASKS = HOME + 'api/article/tasks/external';
const ACTIONS = ['revisionActive', 'resubmissionActive', 'proofRevisionActive', 'transferInitiatedNotSubmittedActive'];
const FIELDS = ['manuscriptNumber', 'articleStatus', 'articleTitle', 'publicationName'];
const text = (v) => typeof v === 'string' ? v.trim() : '';
const token = async () => (await chrome.cookies.get({ url: TASKS, name: 'TOKEN' }))?.value;
const verify = () => needHuman(B('请在 Science 完成人机验证', 'Complete verification on Science'), { keep: true });
const invalid = () => parseError(B('无法识别 Science 稿件列表', 'Unrecognised Science manuscript list'));

export function parseTasks(data, log = () => {}) {
  if (!Array.isArray(data)) throw invalid();
  const items = [], missing = new Set();
  const counts = { total: data.length, authors: 0, drafts: 0, reviewers: 0, other: 0, missing: 0 };
  for (const row of data) {
    if (!text(row?.role)) {
      missing.add('role');
      counts.missing++;
      continue;
    }
    if (row.role !== 'author') {
      if (row.role === 'reviewer') counts.reviewers++;
      else counts.other++;
      continue;
    }
    const status = text(row.articleStatus);
    const action = ACTIONS.some((k) => row[k] === true);
    // 草稿也有稿号。已进入审稿等阶段或有后续作者任务时，不能仅凭 submissionActive 丢掉。
    if (/^not submitted$/i.test(status) || (status && row.submissionActive === true && !action &&
        (/^(?:draft|in progress|submission in progress|incomplete|in preparation)$/i.test(status) || stageOf(status) === 'unknown'))) {
      counts.drafts++;
      continue;
    }
    const absent = FIELDS.filter((key) => !text(row[key]));
    if (absent.length) {
      for (const key of absent) missing.add(key);
      counts.missing++;
      continue;
    }
    const manuscriptId = text(row.manuscriptNumber);
    const uuid = text(row.articleUUID);
    items.push({
      platform: 'science', key: 'science:' + manuscriptId, manuscriptId, status,
      title: text(row.articleTitle), venue: text(row.publicationName), updatedAt: parseDate(row.lastActivityDate),
      // 和 NESTOR 的待办栏共用阶段判断。显式清空，避免上次的待办标记留在合并后的记录里。
      section: action ? 'To-do list' : null,
      url: /^[\w-]+$/.test(uuid) ? HOME + '#/article/' + uuid : HOME,
    });
  }
  counts.authors = items.length;
  counts.skipped = counts.total - counts.authors;
  log('Science ' + Object.entries(counts).map(([k, v]) => k + '=' + v).join(' '), missing.size ? 'warn' : 'info');
  if (missing.size) {
    const fields = [...missing].join(', ');
    throw parseError(B('Science 稿件缺少字段 ' + fields, 'Missing Science manuscript fields: ' + fields));
  }
  return { items };
}

async function read(request, url, value) {
  const r = await request(url, { headers: { token: value, Accept: 'application/json' }, redirect: 'manual' }).catch((e) => {
    if (e.code === 'blocked') throw verify();
    throw e;
  });
  const html = /^\s*</.test(r.text);
  if (html && /Just a moment|cf_chl_opt|challenge-platform|challenge-form|g-recaptcha|h-captcha/i.test(r.text)) throw verify();
  if ([0, 401, 403].includes(r.status) || scienceLogin(r.url) ||
      (html && /name=["']?password\b|#\/login\b|forgot your password/i.test(r.text))) return null;
  if (r.status >= 400) throw new Error('Science HTTP ' + r.status);
  return r;
}

// 只用当前用户接口确认手动登录，不能凭单页应用的地址变化保存密码。
export async function scienceSignedIn(request, username) {
  const value = await token();
  if (!value) return false;
  const r = await read(request, HOME + 'api/security/user/info', value);
  const email = r && text(JSON.parse(r.text)?.personInfo?.email);
  return !!email && (!username || email.toLowerCase() === username.trim().toLowerCase());
}

async function tasks(ctx, value) {
  const r = await read(ctx.request, TASKS, value);
  if (!r) return null;
  let data;
  try { data = JSON.parse(r.text); } catch {}
  try {
    return parseTasks(data, ctx.log);
  } catch (e) {
    // 接口返回网页时只留标签。JSON 只记录已知字段的存在性，不记录键值或未知键名。
    const outline = /^\s*</.test(r.text) ? await ctx.extract('failureOutline', r.text, TASKS)
      : Array.isArray(data) ? data.filter((row) => !text(row?.role) || (row.role === 'author' && FIELDS.some((k) => !text(row[k]))))
        .slice(0, 5).map((row) => ['role', ...FIELDS].map((k) => k + '=' + !!text(row?.[k])).join(' ')).join('\n')
      : typeof data;
    await ctx.setState({ failure: { at: Date.now(), outline } });
    throw e;
  }
}

export default {
  id: 'science', label: 'Science', credIds: ['science'], openUrl: HOME,
  async enabled(ctx) {
    return !!(await ctx.getState()).connected;
  },
  async run(ctx) {
    await requireAccess('science', B('请允许访问 Science', 'Allow access to Science'));
    const before = await token();
    if (before) {
      const result = await tasks(ctx, before);
      if (result) return result;
    }
    const saved = await ctx.getCred('science');
    const result = await ctx.signIn({
      credId: 'science', url: !saved && before ? HOME : LOGIN, label: 'Science', maxAttempts: 1,
      atLogin: (tab) => tab.status === 'complete' && scienceLogin(tab.url),
      ready: async (w, tab) => {
        if (w.page?.kind === 'missing-form' && scienceLogin(tab.url)) {
          const page = await chrome.tabs.sendMessage(w.tabId, { type: 'tracker:html' }).catch(() => null);
          if (page?.html) {
            const outline = await ctx.extract('failureOutline', page.html, LOGIN);
            await ctx.setState({ failure: { at: Date.now(), outline } });
          }
          throw parseError(B('Science 登录表单缺少字段', 'Missing Science sign-in fields'));
        }
        return SESSION_SITES.science.pages.test(tab.url);
      },
      timeoutError: () => parseError(B('等待 Science 登录超时', 'Science sign-in timed out')),
      check: async () => {
        const current = await token();
        // 旧令牌已经被拒。自动登录时等新令牌，只借会话时直接关闭标签页。
        if (!current || current === before) return saved ? null : SIGN_IN_FAILED;
        return await tasks(ctx, current) || SIGN_IN_FAILED;
      },
    });
    if (!result) throw needHuman(B('请登录一次 Science', 'Sign in to Science once'));
    return result;
  },
};

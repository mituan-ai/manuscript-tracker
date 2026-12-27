// 项目列表混合作者、编辑和审稿人身份。先按身份过滤，再读取稿件字段。
import { FRONTIERS, frontiersLogin, requireAccess, SESSION_SITES } from '../lib/hosts.js';
import { loginPlan } from '../lib/orcid.js';
import { parseDate } from '../lib/normalize.js';
import { needHuman, parseError } from '../lib/errors.js';
import { B } from '../lib/i18n.js';

const dashboard = (id) => `https://myfrontiers.${FRONTIERS[id]}/overview`;
const invalid = (name) => parseError(B(`无法读取 ${name} 项目列表`, `Could not read the ${name} project list`));
const verify = (name) => needHuman(B(`请在 ${name} 完成人机验证`, `Complete the CAPTCHA on ${name}`));
const text = (s) => typeof s === 'string' ? s.trim() : '';
const idOf = (v) => Number.isSafeInteger(v) ? String(v) : text(v);

function actionUrl(url, id) {
  if (!text(url) || !URL.canParse(url)) return dashboard(id);
  const u = new URL(url);
  const domain = FRONTIERS[id];
  return u.protocol === 'https:' && !u.port && !u.username && !u.password &&
    (u.hostname === domain || u.hostname.endsWith('.' + domain)) ? u.href : dashboard(id);
}

export function parseProjects(data, log = () => {}, platform = 'frontiers') {
  const { name } = SESSION_SITES[platform];
  if (!Array.isArray(data?.items)) throw invalid(name);
  const items = [];
  const counts = { total: Number.isSafeInteger(data.total) ? data.total : data.items.length, authoring: 0, drafts: 0, reviewing: 0, editing: 0, hosting: 0, contributing: 0, other: 0 };
  for (const row of data.items) {
    const role = row?.assignmentType;
    if (role !== 'authoring') {
      if (role === 'draftSubmission') counts.drafts++;
      else if (['reviewing', 'editing', 'hosting', 'contributing'].includes(role)) counts[role]++;
      else counts.other++;
      continue;
    }
    counts.authoring++;
    const manuscriptId = idOf(row.manuscriptId) || idOf(row.id);
    // 项目卡片的截止日期标签不表示稿件阶段。缺少阶段时仍保留原文。
    const label = text(row.status);
    const status = ['delayed', 'dueSoon', 'onTime'].includes(label) ? text(row.stage) || label : label || text(row.stage);
    if (!manuscriptId || !status) continue;
    items.push({
      platform, key: platform + ':' + manuscriptId, manuscriptId,
      title: text(row.title), venue: text(row.journal), status, url: actionUrl(row.actionUrl, platform),
      submittedAt: parseDate(row.suggestionDate), decidedAt: parseDate(row.rejectionDate),
      publishedAt: parseDate(row.publicationDate),
    });
  }
  counts.skipped = data.items.length - items.length;
  const missing = counts.authoring - items.length;
  log(name + ' ' + Object.entries(counts).map(([k, v]) => k + '=' + v).join(' '), missing ? 'warn' : 'info');
  if (!missing) return { items };
  if (!items.length) throw invalid(name);
  return { items, warnings: [B(`有 ${missing} 篇缺少稿号或状态`, `Missing submission ID or status for ${missing} manuscripts`)] };
}

// 登录页可能沿用原网址。手动登录后也用项目接口确认会话。
export async function frontiersProjects(request, id = 'frontiers') {
  const { name } = SESSION_SITES[id];
  const r = await request(`https://ebhub-api.${FRONTIERS[id]}/v2/projects`, { headers: { Accept: 'application/json' } }).catch((e) => {
    if (e.code === 'blocked') throw verify(name);
    throw e;
  });
  const html = /^\s*</.test(r.text);
  if (html && /Just a moment|cf_chl_opt|challenge-platform|challenge-form|g-recaptcha|h-captcha/i.test(r.text)) throw verify(name);
  if (r.status === 401 || r.status === 403 || frontiersLogin(r.url, id) ||
    (html && /name=["']?emailAddress\b|id=["']?button-login\b|Log in with email|\/people\/login/i.test(r.text))) return null;
  if (r.status >= 400) throw new Error(name + ' HTTP ' + r.status);
  // SSPH+ 空账号返回 204，无正文。200 仍须有可识别的列表。
  if (id === 'ssph' && r.status === 204) return { items: [] };
  let data;
  try { data = JSON.parse(r.text); } catch { throw invalid(name); }
  if (!Array.isArray(data?.items)) throw invalid(name);
  return data;
}

function frontiers(id) {
  const { name: label, pages } = SESSION_SITES[id];
  const openUrl = dashboard(id);
  return {
    id, label, credIds: [id], openUrl,
    async enabled(ctx) {
      return !!(await ctx.getState()).connected;
    },
    async run(ctx) {
      await requireAccess(id, B(`请允许访问 ${label}`, `Allow access to ${label}`));
      const check = () => frontiersProjects(ctx.request, id);
      const data = await check() || await ctx.signIn({
        ...(id === 'frontiers' ? await loginPlan(ctx, id) : { credId: id }), url: openUrl, label, maxAttempts: 1,
        atLogin: (tab) => tab.status === 'complete' && frontiersLogin(tab.url, id),
        ready(w, tab) {
          if (id === 'ssph' && (w.page?.kind === 'link-account' || /^https:\/\/www\.ssph-journal\.org\/register\/link-account(?:[/?#]|$)/.test(tab.url)))
            throw needHuman(B('请先在 SSPH+ 网站登录一次完成账号关联', 'Sign in on the SSPH+ website once to link your account'), { keep: true });
          return pages.test(tab.url);
        },
        check,
      });
      if (!data) throw needHuman(B(`请登录一次 ${label}`, `Sign in to ${label} once`));
      return parseProjects(data, ctx.log, id);
    },
  };
}

export default frontiers('frontiers');
export const ssph = frontiers('ssph');

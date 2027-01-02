// 项目列表混合作者、编辑和审稿人身份。先按身份过滤，再读取稿件字段。
import { jsonPage, textField as text } from './pages.js';
import { isApiHtml, onBlocked, sessionAdapter } from './session.js';
import { FRONTIERS, frontiersLogin, SESSION_SITES } from '../lib/hosts.js';
import { loginPlan } from '../lib/orcid.js';
import { parseDate } from '../lib/normalize.js';
import { needHuman, parseError } from '../lib/errors.js';
import { B } from '../lib/i18n.js';
import { saveReviews } from '../lib/store.js';

const dashboard = (id) => `https://myfrontiers.${FRONTIERS[id]}/overview`;
const invalid = (name) => parseError(B(`无法读取 ${name} 项目列表`, `Could not read the ${name} project list`));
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
  const incomplete = data.total !== undefined && data.total !== data.items.length;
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
  log(name + ' ' + Object.entries(counts).map(([k, v]) => k + '=' + v).join(' '), missing || incomplete ? 'warn' : 'info');
  if (!missing && !incomplete) return { items };
  if (!items.length && !incomplete) throw invalid(name);
  const warnings = [];
  if (incomplete) warnings.push(B(`${name} 项目列表不完整`, `Incomplete ${name} project list`));
  if (missing) warnings.push(B(`有 ${missing} 篇缺少稿号或状态`, `Missing submission ID or status for ${missing} manuscripts`));
  return { items, warnings, incomplete, checked: items.length > 0 };
}

// 登录页可能沿用原网址。手动登录后也用项目接口确认会话。
export async function frontiersProjects(request, id = 'frontiers') {
  const { name } = SESSION_SITES[id];
  const verify = () => needHuman(B(`请在 ${name} 完成人机验证`, `Complete the CAPTCHA on ${name}`));
  const r = await request(`https://ebhub-api.${FRONTIERS[id]}/v2/projects`, { headers: { Accept: 'application/json' } }).catch(onBlocked(verify));
  const html = isApiHtml(r.text, verify);
  if (r.status === 401 || r.status === 403 || frontiersLogin(r.url, id) ||
    (html && /name=["']?emailAddress\b|id=["']?button-login\b|Log in with email|\/people\/login/i.test(r.text))) return null;
  if (r.status >= 400) throw new Error(name + ' HTTP ' + r.status);
  // SSPH+ 空账号返回 204，无正文。200 仍须有可识别的列表。
  if (id === 'ssph' && r.status === 204) return { items: [] };
  const data = jsonPage(r, () => invalid(name));
  if (!Array.isArray(data?.items)) throw invalid(name);
  return data;
}

// 项目列表也包含已结束的审稿。只保留稿号，链接回看板，避免带入邀请操作和个人标识。
function reviewTasks({ items }, url) {
  const tasks = [];
  for (const row of items) {
    if (row?.filterLabel === 'completed') continue;
    if (!['authoring', 'editing', 'draftSubmission', 'hosting', 'contributing', 'reviewing'].includes(row?.assignmentType)) return null;
    if (row.assignmentType !== 'reviewing') continue;
    const id = idOf(row.manuscriptId) || idOf(row.id);
    const status = text(row.reviewAssignamentStatus);
    const invited = /^(invited|invitation pending)$/i.test(status) || /respond to invitation/i.test(text(row.actionLabel));
    const due = parseDate(row.dueDate);
    if (!id || !['current', 'notStarted'].includes(row.filterLabel) || (!invited && due == null)) return null;
    const revision = row.stage === 'inInteractiveReview' || /re-?review|revised manuscript/i.test(status);
    tasks.push({ id, journal: text(row.journal) || 'Frontiers', url, revision, due, invited });
  }
  return new Set(tasks.map(t => t.id)).size === tasks.length ? tasks : null;
}

function frontiers(id) {
  const { name: label, pages } = SESSION_SITES[id];
  const openUrl = dashboard(id);
  return sessionAdapter({
    id, label, credIds: [id], openUrl,
    async run(ctx) {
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
      const result = parseProjects(data, ctx.log, id);
      if (id === 'frontiers' && ctx.settings?.reviews && !result.incomplete) {
        try {
          const tasks = reviewTasks(data, openUrl);
          if (!tasks) throw invalid(label);
          const site = new URL(openUrl).hostname;
          await saveReviews(ctx, site, tasks);
          if (ctx.reviewChecks) ctx.reviewChecks[site] = true;
        } catch {
          result.supplementalWarnings = [B('Frontiers 审稿任务未更新', 'Frontiers review tasks could not be refreshed')];
        }
      }
      return result;
    },
  });
}

export default frontiers('frontiers');
export const ssph = frontiers('ssph');

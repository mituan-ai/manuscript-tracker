// 项目列表混合作者、编辑和审稿人身份。先按身份过滤，再读取稿件字段。
import { frontiersLogin, requireAccess, SESSION_SITES } from '../lib/hosts.js';
import { loginPlan } from '../lib/orcid.js';
import { parseDate } from '../lib/normalize.js';
import { needHuman, parseError } from '../lib/errors.js';
import { B } from '../lib/i18n.js';

const DASHBOARD = 'https://myfrontiers.frontiersin.org/overview';
const PROJECTS = 'https://ebhub-api.frontiersin.org/v2/projects';
const invalid = () => parseError(B('无法读取 Frontiers 项目列表', 'Could not read the Frontiers project list'));
const verify = () => needHuman(B('请在 Frontiers 完成人机验证', 'Complete the CAPTCHA on Frontiers'));
const text = (s) => typeof s === 'string' ? s.trim() : '';
const idOf = (v) => Number.isSafeInteger(v) ? String(v) : text(v);

function actionUrl(url) {
  if (!text(url) || !URL.canParse(url)) return DASHBOARD;
  const u = new URL(url);
  return u.protocol === 'https:' && !u.port && !u.username && !u.password && /(^|\.)frontiersin\.org$/.test(u.hostname) ? u.href : DASHBOARD;
}

export function parseProjects(data, log = () => {}) {
  if (!Array.isArray(data?.items)) throw invalid();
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
      platform: 'frontiers', key: 'frontiers:' + manuscriptId, manuscriptId,
      title: text(row.title), venue: text(row.journal), status, url: actionUrl(row.actionUrl),
      submittedAt: parseDate(row.suggestionDate), decidedAt: parseDate(row.rejectionDate),
      publishedAt: parseDate(row.publicationDate),
    });
  }
  counts.skipped = data.items.length - items.length;
  const missing = counts.authoring - items.length;
  log('Frontiers ' + Object.entries(counts).map(([k, v]) => k + '=' + v).join(' '), missing ? 'warn' : 'info');
  if (!missing) return { items };
  if (!items.length) throw invalid();
  return { items, warnings: [B(`有 ${missing} 篇缺少稿号或状态`, `Missing submission ID or status for ${missing} manuscripts`)] };
}

// 登录页可能沿用原网址。手动登录后也用项目接口确认会话。
export async function frontiersProjects(request) {
  const r = await request(PROJECTS, { headers: { Accept: 'application/json' } }).catch((e) => {
    if (e.code === 'blocked') throw verify();
    throw e;
  });
  const html = /^\s*</.test(r.text);
  if (html && /Just a moment|cf_chl_opt|challenge-platform|challenge-form|g-recaptcha|h-captcha/i.test(r.text)) throw verify();
  if (r.status === 401 || r.status === 403 || frontiersLogin(r.url) ||
    (html && /name=["']?emailAddress\b|id=["']?button-login\b|Log in with email|\/people\/login/i.test(r.text))) return null;
  if (r.status >= 400) throw new Error('Frontiers HTTP ' + r.status);
  let data;
  try { data = JSON.parse(r.text); } catch { throw invalid(); }
  if (!Array.isArray(data?.items)) throw invalid();
  return data;
}

export default {
  id: 'frontiers', label: 'Frontiers', credIds: ['frontiers'], openUrl: DASHBOARD,
  async enabled(ctx) {
    return !!(await ctx.getState()).connected;
  },
  async run(ctx) {
    await requireAccess('frontiers', B('请允许访问 Frontiers', 'Allow access to Frontiers'));
    const data = await frontiersProjects(ctx.request) || await ctx.signIn({
      ...(await loginPlan(ctx, 'frontiers')), url: DASHBOARD, label: 'Frontiers', maxAttempts: 1,
      atLogin: (tab) => tab.status === 'complete' && frontiersLogin(tab.url),
      ready: (_, tab) => SESSION_SITES.frontiers.pages.test(tab.url),
      check: () => frontiersProjects(ctx.request),
    });
    if (!data) throw needHuman(B('请登录一次 Frontiers', 'Sign in to Frontiers once'));
    return parseProjects(data, ctx.log);
  },
};

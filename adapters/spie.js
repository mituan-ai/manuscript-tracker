// AuthorHub 自己完成 OIDC 登录和静默续期。令牌、作者编号只在看板里使用。
import { requireAccess, SESSION_SITES, spieLogin } from '../lib/hosts.js';
import { readDashboardTab } from '../lib/worker.js';
import { needHuman, parseError } from '../lib/errors.js';
import { parseDate } from '../lib/normalize.js';
import { B } from '../lib/i18n.js';

const dashboard = 'https://authorhub.spie.org/dashboard';
const invalid = B('无法读取 SPIE 投稿列表', 'Could not read SPIE submissions');
const expired = () => needHuman(B('请登录一次 SPIE AuthorHub', 'Sign in to SPIE AuthorHub once'));

async function readSpie({ checkOnly, username } = {}) {
  if (location.origin !== 'https://authorhub.spie.org' || !/^\/dashboard\/?$/.test(location.pathname)) return null;
  const user = JSON.parse(localStorage.getItem('oidc.user:https://oauth.spie.org:d6a4ff5c-f8c0-490c-8f8c-12017a40c2d4'));
  if (!user?.access_token || user.expires_at * 1000 <= Date.now()) return { kind: 'waiting' };
  const profile = user.profile;
  if (!profile?.sub) return { kind: 'failed' };
  // 手动登录回跳时只核对身份，不把页面里的账号资料带回后台。
  if (checkOnly) return !username || [profile.spie_web_username, profile.email].some((v) => v?.toLowerCase() === username.toLowerCase());
  const url = new URL('/api/GeneralUserSubmission/GetSubmissionsByContact', location.origin);
  url.searchParams.set('contactId', profile.sub);
  const response = await fetch(url, {
    method: 'POST', headers: { Authorization: 'Bearer ' + user.access_token, 'Content-Type': 'application/json' },
    redirect: 'error', signal: AbortSignal.timeout(20000),
  });
  const status = response.status;
  if (status === 401) return { kind: 'login', status };
  const list = response.ok && await response.json();
  if (list?.status !== true || !Array.isArray(list.data)) return { kind: 'failed', status };
  const template = document.createElement('template');
  const rows = list.data.map((r) => {
    template.innerHTML = r.htmlTitle || '';
    const title = template.content.textContent.replace(/\s+/g, ' ').trim();
    const section = String(r.submissionStatus);
    const draft = section === '166000000' && r.dateSubmitted === null;
    // 草稿的 landing 链接已核实。正式稿 details 路径据前端推断，wizardType 暂沿用期刊的 js，未实测。
    const link = new URL(draft ? '/submission/landing' : '/dashboard/details', location.origin);
    link.search = new URLSearchParams({ journal: r.journalCode, trackingNumber: r.trackingNumber, wizardType: draft ? 'js' : r.wizardType || 'js' });
    return { draft, title, section, manuscriptId: r.trackingNumber, venue: r.journalTitle, status: r.pubStatus,
      dateSubmitted: r.dateSubmitted, lastActivity: r.lastActivity, url: r.journalCode && link.href };
  });
  return { kind: 'list', status, rows };
}

async function read(tabId, options = {}) {
  const [frame] = await chrome.scripting.executeScript({ target: { tabId }, func: readSpie, args: [options] });
  return frame?.result;
}

export async function spieSignedIn(tabId, username) {
  return await read(tabId, { checkOnly: true, username }).catch(() => false) === true;
}

function submission({ manuscriptId, title, venue, status, section, dateSubmitted, lastActivity, url }) {
  if (![manuscriptId, title, venue, status, url].every((s) => typeof s === 'string' && s.trim()) || !/^\d+$/.test(section))
    throw parseError(B('SPIE 稿件行缺少字段', 'Missing SPIE submission fields'));
  return { platform: 'spie', key: 'spie:' + manuscriptId, manuscriptId, title, venue, status, section, url,
    submittedAt: parseDate(dateSubmitted), updatedAt: parseDate(lastActivity) };
}

export default {
  id: 'spie', label: 'SPIE AuthorHub', credIds: ['spie'], openUrl: dashboard,
  async enabled(ctx) {
    return !!(await ctx.getState()).connected;
  },
  async run(ctx) {
    await requireAccess('spie', B('请允许访问 SPIE 投稿和登录网站', 'Allow access to SPIE AuthorHub and sign-in'));
    let retried = false;
    const result = await ctx.signIn({
      credId: 'spie', url: dashboard, label: 'SPIE AuthorHub', maxAttempts: 2, // 用户名、密码各提交一次
      opening: B('在后台标签页打开 SPIE 作者看板', 'Opening SPIE AuthorHub in a background tab'),
      atLogin: (tab) => spieLogin(tab.url),
      ready: (w, tab) => {
        if (w.page?.kind === 'missing-form') throw parseError(B('未认出 SPIE 登录表单', 'Unrecognised SPIE sign-in form'));
        return SESSION_SITES.spie.pages.test(tab.url);
      },
      timeoutError: (w) => needHuman(B('等待 SPIE 登录超时，请在标签页中登录', 'SPIE sign-in timed out. Sign in on the open tab.'), { keep: !!w.credId }),
      check: async (w) => {
        const page = await ctx.request(() => readDashboardTab(w.tabId, read, SESSION_SITES.spie.pages, invalid));
        if (!page || page.kind === 'waiting') return null;
        if (page.kind === 'login') {
          if (!w.credId || w.attempts || retried) throw expired();
          // 401 时重新打开看板，让网站自己走 SSO 或跳到两步登录页。
          retried = true;
          await chrome.tabs.update(w.tabId, { url: dashboard });
          return null;
        }
        if (page.kind !== 'list') throw parseError(invalid);
        return { items: page.rows.filter((r) => !r.draft).map(submission) };
      },
    });
    if (!result) throw expired();
    return result;
  },
};

// ACS Publishing Center 由 ChronosHub 提供作者看板。ACS 的 ScholarOne 站只供审稿人使用。
import { acsLogin, requireAccess, SESSION_SITES } from '../lib/hosts.js';
import { readDashboardTab } from '../lib/worker.js';
import { needHuman, parseError } from '../lib/errors.js';
import { parseDate, stageOf } from '../lib/normalize.js';
import { B } from '../lib/i18n.js';

const DASHBOARD = 'https://publish.acs.org/app/dashboard';
const LOGIN = 'https://publish.acs.org/app/login';

// 由 scripting.executeScript 在投稿页中执行。两个请求各用自己的认证方式，
// 令牌、会话号、用户信息和接口原文都留在页面里。手动登录只确认 users/me。
export async function readAcsDashboard(verifyOnly = false, timeout = 15000) {
  if (location.origin !== 'https://publish.acs.org' || !/^\/app\/(dashboard|home)\/?$/.test(location.pathname)) return null;
  const cookie = (name) => document.cookie.split(/;\s*/).find((s) => s.startsWith(name + '='))?.slice(name.length + 1) || '';
  // 给看板时间完成登录跳转或自行刷新过期令牌，不调用刷新接口。
  const deadline = Date.now() + timeout;
  let sid, token;
  for (;;) {
    const shop = cookie('e-shop');
    sid = new URLSearchParams(shop).get('CHRONOSPRODUCTION');
    token = cookie('platform_token');
    const expires = cookie('token_expires_at');
    if (sid && token && (!expires || Number(expires) > Date.now())) break;
    if (Date.now() >= deadline) {
      if (token && !sid) return { kind: 'fields', step: 'sessionid' };
      return { kind: 'login', step: 'platform_token' };
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  let step = 'users/me';
  const get = async (url, options) => {
    const r = await fetch(url, { ...options, cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(timeout) });
    if (r.type === 'opaqueredirect' || r.status === 401) throw { kind: 'login', step };
    const body = await r.text();
    if (/^\s*</.test(body) && /cf-turnstile|challenges\.cloudflare\.com|cf-chl-/i.test(body)) throw { kind: 'verification', step };
    if (!r.ok) throw { kind: 'failed', step, status: r.status };
    if (/^\s*</.test(body) && /login\.acs\.org|type=["']?password|\/app\/login/i.test(body)) throw { kind: 'login', step };
    return JSON.parse(body);
  };
  let data;
  try {
    const me = await get('/handlers/api/platform/users/me?sessionid=' + encodeURIComponent(sid), { credentials: 'same-origin' });
    const user = me?.value;
    if (!(typeof user === 'string' && user.trim()) && !Number.isSafeInteger(user)) return { kind: 'fields', step };
    if (verifyOnly) return { kind: 'signed-in' };
    step = 'AuthorDashboard';
    data = await get('https://api-platform-prod.chronoshub.io/Core/Author/AuthorDashboard/dashboard/acs/' + encodeURIComponent(user), {
      credentials: 'omit', headers: { Authorization: 'Bearer ' + token },
    });
  } catch (e) {
    if (e.kind) return e;
    return { kind: e.name === 'TimeoutError' ? 'timeout' : 'failed', step };
  }

  const lanes = data?.swimlanes;
  const keys = ['draft', 'inProcess', 'decisioned', 'accepted', 'published'];
  if (!Array.isArray(lanes) || !lanes.length) return { kind: 'fields', step: 'AuthorDashboard.swimlanes' };
  const rows = [];
  const truncated = [];
  const text = (...values) => values.find((v) => typeof v === 'string' && v.trim())?.trim() || '';
  function workflowTitle(workflows, flow) {
    if (!flow || !Array.isArray(workflows)) return '';
    return text(workflows.find((w) => text(w?.flow).toLowerCase() === flow)?.title);
  }

  function cardStatus(card, name, lane) {
    const { status, decisionType, documentStatus, transferInfo } = card;
    // 新版 AuthorCard 直接显示 label。缺少它时沿用旧版 Status 的标题规则。
    const inProcess = lane.key === 'inProcess';
    const label = text(card.label);
    if (inProcess && label) return label;
    const detail = text(documentStatus?.status);
    if (status === 'submitted' && detail) return detail;
    if (status === 'revisionsRequested')
      return decisionType === 'REJECT_WITH_RESUBMIT' ? 'Rejected: Option to Resubmit' : 'Revision Requested';
    if (status === 'revisionReceived')
      return detail || (documentStatus?.documentStatusName === 'Revised' ? 'Revision Received' : 'Resubmission Received');
    if (status === 'incompleteRevision')
      return documentStatus?.documentStatusName === 'Revised' ? 'Awaiting Revision' : 'Awaiting Resubmission';
    if (status === 'unsubmitted') {
      if (name === 'Revised') return 'Awaiting Corrected Revision';
      if (name === 'Resubmitted') return 'Awaiting Corrected Resubmission';
    }
    if (status === 'expired') {
      if (decisionType === 'REJECT') return 'Rejected';
      if (decisionType === 'REJECT_WITH_TRANSFER')
        return transferInfo?.transferStartedDatetime ? 'Transfer Offer Accepted' : 'Transfer Offer Declined';
      if (name === 'Withdrawn') return 'Withdrawn';
      return name === 'Revised' ? 'Revision Offer Expired' : 'Resubmission Offer Expired';
    }
    const raw = text(status);
    const flow = raw.toLowerCase();
    const title = workflowTitle(lane.workflows, flow) || workflowTitle(data.workflows, flow);
    if (title) return title;
    // 处理中保留 With Editor 等可读状态。裸工作流名回退到栏标题，缺失时由 toItem 补足。
    const bare = flow === 'submitted' || /^[a-z][\w-]*$/.test(raw);
    return text(inProcess && bare ? '' : raw, card.manuscriptStatus, card.statusName, card.decision, inProcess && lane.title);
  }

  // 日志只记录短枚举和日期形状，不写稿名、状态标题或日期原文。
  const code = (v) => !v ? '-' : typeof v === 'string' && /^[A-Za-z][A-Za-z_]{0,47}$/.test(v) ? v : '?';
  function shape(v) {
    if (typeof v === 'number') return 'number(' + String(v).length + ')';
    if (typeof v !== 'string') return typeof v;
    return v.slice(0, 40).replace(/\d/g, '9').replace(/[A-Z]/g, 'A').replace(/[^9A ./,:()+-]/g, 'a');
  }

  function cardDates(card, name) {
    const info = [`status=${code(card.status)} decisionType=${code(card.decisionType)} documentStatusName=${code(name)}`];
    const read = (key, value) => {
      if (value != null) info.push(key + '=' + shape(value));
      return typeof value === 'number' || typeof value === 'string' ? value : null;
    };
    const candidates = (key, ...aliases) => {
      const entry = Array.isArray(card.dates) && card.dates.find((d) => d?.key === key);
      return [read(key, card[key]), read('dates.' + key, entry?.value ?? entry?.date),
        ...aliases.map((k) => read(k, card[k]))].filter((v) => v != null);
    };
    const submitted = candidates('submittedDate', 'submissionDate', 'submittedAt');
    const updated = candidates('lastUpdatedDate');
    read('webPublishingDate', card.webPublishingDate);
    read('unsubmittedDate', card.unsubmittedDate);
    read('transferStartedDatetime', card.transferInfo?.transferStartedDatetime);
    return { submitted, updated, diagnostic: info.join(' ') };
  }

  let total = 0;
  for (const lane of lanes) {
    if (!keys.includes(lane?.key) || !Array.isArray(lane.cards)) return { kind: 'fields', step: 'swimlanes.key/cards' };
    if (lane.count != null && lane.count !== lane.cards.length) truncated.push(lane.key);
    total += lane.cards.length;
    if (lane.key === 'draft') continue;
    for (const card of lane.cards) {
      const id = card?.manuscriptNumber || card?.manuscriptId;
      const manuscriptId = Number.isSafeInteger(id) ? String(id) : text(id);
      const title = text(card?.title, card?.manuscriptTitle);
      const venue = text(card?.journalName, card?.journal?.name, card?.journal);
      const name = text(card?.documentStatusName, card?.documentStatus?.documentStatusName);
      const status = card && cardStatus(card, name, lane);
      if (!manuscriptId || !title || !venue || (!status && lane.key === 'decisioned')) {
        return { kind: 'card', step: lane.key, keys: card && typeof card === 'object' ? Object.keys(card) : [] };
      }
      rows.push({ lane: lane.key, manuscriptId, title, venue, status, ...cardDates(card, name) });
    }
  }
  // 分页可能同时影响分栏数和总数。保留已读卡片，不能把不完整的空响应当成零篇。
  if (truncated.length) return { kind: 'ready', rows, truncated };
  if (data.cardCount != null && data.cardCount !== total) return { kind: 'incomplete', step: 'AuthorDashboard.cardCount' };
  if (!rows.length && (data.cardCount !== total || !keys.every((key) => lanes.some((lane) => lane.key === key))))
    return { kind: 'fields', step: 'AuthorDashboard.cardCount/swimlanes' };
  return { kind: 'ready', rows };
}

export async function acsInTab(tabId, verifyOnly = false) {
  const [frame] = await chrome.scripting.executeScript({ target: { tabId }, func: readAcsDashboard, args: [verifyOnly] });
  return frame?.result;
}

function firstDate(values) {
  for (const v of values) {
    const date = parseDate(typeof v === 'string' && /^\d{10}(?:\d{3})?$/.test(v) ? Number(v) : v);
    if (date != null) return date;
  }
  return null;
}

function toItem({ lane, manuscriptId, title, venue, status, submitted, updated }) {
  // 显示和历史记录都按原状态文本走通用判定。仅在分栏已经明确阶段时补足状态。
  if (lane === 'published') status = 'Published';
  if (lane === 'accepted' && stageOf(status) !== 'accepted') status = 'Accepted';
  if (lane === 'inProcess' && (!status || /^(under consideration|in ?process)$/i.test(status))) status = 'Under Review';
  return { key: 'acs:' + manuscriptId, platform: 'acs', url: DASHBOARD, manuscriptId, title, venue, status,
    submittedAt: firstDate(submitted), ...(updated.length && { updatedAt: firstDate(updated) }) };
}

export default {
  id: 'acs',
  label: 'ACS Publishing Center',
  credIds: ['acs'],
  openUrl: DASHBOARD,
  async enabled(ctx) {
    return !!(await ctx.getState()).connected;
  },
  async run(ctx) {
    await requireAccess('acs', B('请允许访问 ACS 投稿和登录网站', 'Allow access to the ACS submission and login sites'));
    const result = await ctx.signIn({
      credId: 'acs', url: DASHBOARD, label: 'ACS', maxAttempts: 1,
      verificationError: () => needHuman(B('ACS：请在登录窗口里完成验证', 'ACS: finish verification in the sign-in window'), { keep: true }),
      timeoutError: (w) => !w.page && parseError(B('等待 ACS 作者看板或登录页超时', 'Timed out waiting for the ACS dashboard or sign-in page')),
      opening: B('在最小化窗口里打开 ACS 作者看板', 'Opening the ACS author dashboard in a minimized window'),
      atLogin: (tab) => acsLogin(tab.url),
      loginMessage: B('已到达 ACS ID 登录页', 'Reached the ACS ID sign-in page'),
      ready: (_, tab) => SESSION_SITES.acs.pages.test(tab.url || ''),
      check: async (w) => {
        const page = await readDashboardTab(w.tabId, acsInTab, SESSION_SITES.acs.pages, B('未能读取 ACS 投稿页', 'Could not read the ACS submission page'));
        if (!page) return null;
        const { step, kind } = page;
        if (kind === 'ready' || kind === 'verification') return page;
        if (kind === 'login') {
          if (w.loginReached || w.attempts || !w.credId) return page;
          w.loginReached = true;
          ctx.log(B('ACS 会话已过期，打开登录页（' + step + '）', 'Opening ACS sign-in after session expiry (' + step + ')'));
          if (!ctx.alive()) throw new Error('Cancelled');
          await chrome.tabs.update(w.tabId, { url: LOGIN });
          return null;
        }
        if (kind === 'timeout') throw parseError(B('ACS 请求超时（' + step + '）', 'ACS request timed out (' + step + ')'));
        if (kind === 'fields') throw parseError(B('ACS 接口缺少字段（' + step + '）', 'Missing ACS response fields (' + step + ')'));
        if (kind === 'incomplete') throw parseError(B('ACS 稿件数量不符（' + step + '）', 'Incomplete ACS list (' + step + ')'));
        if (kind === 'card') {
          const names = page.keys.join(', ');
          throw parseError(B('ACS 卡片缺少字段（' + step + '），已有键名 ' + names, 'Missing ACS card fields (' + step + '), keys ' + names));
        }
        const detail = step + (page.status ? ' HTTP ' + page.status : '');
        throw parseError(B('未能读取 ACS 接口（' + detail + '）', 'Could not read ACS response (' + detail + ')'));
      },
    });
    if (!result) throw needHuman(B('未登录，请使用 ACS ID 登录投稿中心', 'Sign in to the Publishing Center with your ACS ID'));
    if (result.kind === 'login') throw needHuman(B(`ACS 登录已过期，请重新登录（${result.step}）`, `Sign in to ACS again (${result.step})`));
    if (result.kind === 'verification') throw needHuman(B(`请在 ACS 投稿中心完成验证（${result.step}）`, `Complete verification at ACS Publishing Center (${result.step})`));
    for (const row of result.rows) ctx.log?.(row.lane + ' ' + row.diagnostic);
    const items = result.rows.map(toItem);
    if (!result.truncated) return { items };
    const warnings = result.truncated.map((key) => B(`ACS 的 ${key} 栏未查全`, `ACS returned an incomplete ${key} list`));
    return { items, warnings, checked: items.length > 0 };
  },
};

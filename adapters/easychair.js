import { EASYCHAIR, easychairLogin, requireAccess } from '../lib/hosts.js';
import { authRejected, needHuman, parseError } from '../lib/errors.js';
import { sleep, throwIfDown } from '../lib/http.js';
import { fetchViaTab } from '../lib/worker.js';
import { B } from '../lib/i18n.js';

const HOME = EASYCHAIR + '/my/conferences';
const LOGIN = EASYCHAIR + '/account/signin';
const expired = () => needHuman(B('请登录一次 EasyChair', 'Sign in to EasyChair once'));
const verify = () => needHuman(B('请在 EasyChair 完成人机验证', 'Complete the CAPTCHA on EasyChair'));
const timedOut = () => parseError(B('读取 EasyChair 页面超时', 'Timed out reading EasyChair'));
const limit = () => parseError(B('EasyChair 会议或稿件过多，未能全部读取', 'Too many EasyChair conferences or submissions to read in one check'));

// 首次遇到登录页时整次改由顶层标签页读取，以便使用浏览器已有的登录。中途再次过期就停止。
async function read(ctx, url, tabId) {
  let res, timer;
  try {
    res = tabId == null ? await ctx.request(url) : await ctx.request(() => Promise.race([
      fetchViaTab(tabId, url),
      new Promise((_, reject) => { timer = setTimeout(() => reject(timedOut()), 25000); }),
    ]));
  } catch (e) {
    if (e.code === 'blocked') throw verify();
    throw e;
  } finally {
    clearTimeout(timer);
  }
  const { status, text } = res;
  if (/g-recaptcha|h-captcha|cf-turnstile|challenge-form|cf_chl_opt|<title>Just a moment|<(?:iframe|input)[^>]*(?:src|name)=["'][^"']*captcha/i.test(text)) throw verify();
  if (status === 401 || easychairLogin(res.url)) return null;
  throwIfDown(res, 'EasyChair');
  if (status >= 400 || !text?.trim()) throw parseError(B('无法读取 EasyChair 页面（HTTP ' + status + '）', 'Could not read EasyChair (HTTP ' + status + ')'));
  const expected = new URL(url);
  const actual = URL.canParse(res.url) && new URL(res.url);
  // 登录后可能直接进入单个会议，欢迎页则仍按会议列表解析。
  const direct = url === HOME && actual?.pathname === '/conferences/overview' && actual.searchParams.get('a')?.trim();
  const match = actual && actual.origin === EASYCHAIR && !actual.username && !actual.password &&
    (direct || actual.pathname === expected.pathname || (url === HOME && actual.pathname === '/my/welcome')) &&
    [...expected.searchParams].every(([k, v]) => actual.searchParams.get(k) === v);
  const page = match ? await ctx.extract('easychairPage', text, direct ? res.url : url) : { kind: 'unknown' };
  if (page.kind === 'login') return null;
  if (direct && page.kind === 'overview') return { kind: 'conferences', ids: [direct], other: 0, board: page };
  if (['conferences', 'conference-list', 'overview', 'detail'].includes(page.kind)) return page;
  const name = expected.pathname.split('/').pop();
  const reason = page.field || page.kind;
  ctx.log('EasyChair ' + name + ' skipped=1 reason=' + reason, 'warn');
  try {
    const outline = await ctx.extract('failureOutline', text);
    await ctx.setState({ failure: { at: Date.now(), page: name, reason, outline } });
  } catch {
    ctx.log(B('未能保存 EasyChair 页面诊断', 'Could not save EasyChair diagnostics'), 'warn');
  }
  if (page.kind === 'role') throw needHuman(B('请在 EasyChair 切换到作者身份', 'Switch to the author role on EasyChair'));
  if (page.field) throw parseError(B('EasyChair 页面缺少字段 ' + page.field, 'Missing EasyChair field ' + page.field));
  throw parseError(B('未认出 EasyChair 页面 ' + name, 'Unrecognised EasyChair page ' + name));
}

async function collect(ctx, budget, tabId) {
  const next = async (path, params) => {
    if (++budget.requests > 60) throw limit();
    await sleep(750);
    return read(ctx, EASYCHAIR + path + (params ? '?' + new URLSearchParams(params) : ''), tabId);
  };
  let list = await read(ctx, HOME, tabId);
  if (list?.kind === 'conference-list') list = await next('/my/roles');
  if (!list) return null;
  ctx.log('EasyChair conferences total=' + (list.ids.length + list.other) + ' author=' + list.ids.length + ' skipped=' + list.other + ' nonAuthor=' + list.other);
  if (list.ids.length > 20) throw limit();
  const items = [];
  let drafts = 0;
  for (const a of list.ids) {
    const board = list.board || await next('/conferences/overview', { a });
    if (!board) return null;
    drafts += board.drafts;
    for (const row of board.rows) {
      const { number, title, submission } = row;
      let status = row.status;
      if (!status && submission) {
        const info = await next('/conferences/submission', { a, submission });
        if (!info) return null;
        if (info.draft) { drafts++; continue; }
        status = info.status;
      }
      const manuscriptId = board.venue + '#' + number;
      const url = submission ? EASYCHAIR + '/conferences/submission?' + new URLSearchParams({ a, submission })
        : EASYCHAIR + '/conferences/overview?' + new URLSearchParams({ a });
      items.push({ platform: 'easychair', key: 'easychair:' + manuscriptId, manuscriptId, venue: board.venue, title, status: status || 'Submitted', url });
    }
  }
  ctx.log('EasyChair submissions total=' + (items.length + drafts) + ' author=' + items.length + ' drafts=' + drafts + ' skipped=' + drafts);
  return { items };
}

export default {
  id: 'easychair', label: 'EasyChair', credIds: ['easychair'], openUrl: HOME,
  async enabled(ctx) {
    return !!(await ctx.getState()).connected;
  },
  async run(ctx) {
    await requireAccess('easychair', B('请允许访问 easychair.org', 'Allow access to easychair.org'));
    const budget = { requests: 0 };
    const result = await collect(ctx, budget) || await ctx.signIn({
      credId: 'easychair', url: LOGIN, label: 'EasyChair', maxAttempts: 1,
      timeoutError: () => needHuman(B('等待 EasyChair 登录超时', 'Timed out waiting for EasyChair sign-in')),
      ready(w) {
        if (w.page?.kind === 'missing-form') throw parseError(B('EasyChair 登录表单缺少字段', 'Missing EasyChair sign-in fields'));
        if (w.page?.kind === 'rejected' && !w.attempts) throw expired();
        if (w.page?.kind === 'rejected') throw authRejected(B('EasyChair 账号或密码错误', 'Incorrect EasyChair account or password'));
        return ['signed-in', 'other'].includes(w.page?.kind);
      },
      async check(w) {
        const data = await collect(ctx, budget, w.tabId);
        if (!data) throw expired();
        return data;
      },
    });
    if (!result) throw expired();
    if ((await ctx.getState()).failure) await ctx.setState({ failure: null });
    return result;
  },
};

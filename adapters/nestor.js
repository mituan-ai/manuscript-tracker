// NESTOR 直接返回作者看板 HTML。后台没带上会话时，在浏览器顶层打开同一看板，
// 登录后直接读取窗口里的页面，避免再发一次跨站请求又跳回登录页。
import { NESTOR, SESSION_SITES, nestorLogin, platformOrigins } from '../lib/hosts.js';
import { needCredential, needHuman, parseError } from '../lib/errors.js';
import { throwIfDown } from '../lib/http.js';
import { orcidPlan } from '../lib/orcid.js';
import { B } from '../lib/i18n.js';

const dashboard = ({ journal }) => NESTOR + (/^[a-z][\w-]{0,63}$/i.test(journal || '') ? '/' + journal : '') + '/dashboard';
const verification = () => needHuman(B('请在 NESTOR 网站完成人机验证', 'Complete the CAPTCHA on NESTOR'));
const expired = () => needHuman(B('未登录，请在 NESTOR 登录一次', 'Sign in to NESTOR once'));

async function read(ctx, { url, text, status }) {
  if (/captcha-delivery\.com|geo\.captcha|datadome.*(?:captcha|challenge)|(?:captcha|challenge).*datadome/i.test(text) ||
    (status === 403 && /datadome/i.test(text))) throw verification();
  if (status === 401 || nestorLogin(url)) return { kind: 'login' };
  if (status >= 400) {
    throwIfDown({ status }, 'NESTOR');
    throw parseError(B('无法读取 NESTOR 看板（HTTP ' + status + '）', 'Could not read the NESTOR dashboard (HTTP ' + status + ')'));
  }
  if (!text || !SESSION_SITES.nestor.pages.test(url)) throw parseError(B('未能读取 NESTOR 看板', 'Could not read the NESTOR dashboard'));
  return ctx.extract('nestorPage', text, url);
}

async function inWindow(ctx, url) {
  const plan = (await ctx.getCred('nestor')) ? null : await orcidPlan(ctx, 'nestor');
  const page = await ctx.signIn({
    credId: 'nestor', ...plan, url, label: 'NESTOR',
    timeoutError: () => needHuman(B('等待 NESTOR 登录或看板超时，请检查登录窗口', 'Timed out waiting for NESTOR sign-in or dashboard. Check the sign-in window.'), { keep: true }),
    atLogin: (tab) => nestorLogin(tab.url),
    ready: (w, tab) => {
      if (w.page?.kind === 'missing-form') throw parseError(B('NESTOR 登录表单缺少字段', 'Missing NESTOR sign-in fields'));
      return SESSION_SITES.nestor.pages.test(tab.url);
    },
    check: async (w) => {
      ctx.log(B('读取登录窗口中的作者看板', 'Reading the author dashboard in the sign-in window'));
      const tab = await chrome.tabs.sendMessage(w.tabId, { type: 'tracker:html' }).catch(() => null);
      if (!tab?.html) throw parseError(B('无法读取窗口中的 NESTOR 看板', 'Could not read the NESTOR dashboard in the window'));
      return read(ctx, { url: tab.url, text: tab.html, status: 200 });
    },
  });
  if (!page || page.kind === 'login') throw expired();
  return page;
}

export default {
  id: 'nestor',
  label: 'A&A NESTOR',
  credIds: ['nestor'],
  openUrlFor: dashboard,
  async enabled(ctx) {
    return !!(await ctx.getState()).connected;
  },
  async run(ctx) {
    if (!(await chrome.permissions.contains({ origins: platformOrigins('nestor') })))
      throw needCredential(B('请允许访问 nestor.aanda.org', 'Allow access to nestor.aanda.org'));
    const state = await ctx.getState();
    const url = dashboard(state);
    ctx.log(B('后台读取 NESTOR 作者看板', 'Requesting the NESTOR author dashboard'));
    const response = await ctx.request(url, { allowDown: true }).catch((e) => {
      if (e.code === 'blocked') throw verification();
      throw e;
    });
    let page = await read(ctx, response);
    if (page.kind === 'login') {
      ctx.log(B('后台返回登录页，改在窗口中读取', 'The background request reached sign-in. Trying the dashboard in a window.'));
      page = await inWindow(ctx, url);
    }
    if (page.kind === 'role') throw needHuman(B('请在 NESTOR 切换到作者身份', 'Switch to the Author or Coauthor role in NESTOR'));
    if (page.kind === 'journal') throw parseError(B('无法识别 NESTOR 期刊代码', 'Could not identify the NESTOR journal code'));
    if (page.kind === 'section') throw parseError(B('无法读取看板栏目 ' + page.section, 'Could not read dashboard section ' + page.section));
    if (page.kind === 'fields') {
      ctx.log(page.section + ' ' + page.shape, 'warn');
      const names = page.missing.join(', ');
      throw parseError(B(page.section + ' 稿件行缺少字段 ' + names, page.section + ' row missing fields ' + names));
    }
    if (page.kind !== 'dashboard') throw parseError(B('未认出 NESTOR 作者看板', 'Unrecognised NESTOR author dashboard'));
    if (page.journal !== state.journal) await ctx.setState({ journal: page.journal });
    return { items: page.rows.map((row) => ({
      ...row, platform: 'nestor', key: 'nestor:' + page.journal + ':' + row.manuscriptId, url: dashboard(page),
    })) };
  },
};

// Taylor & Francis Submission Portal 是单页应用。沿用登录窗口，在原标签页等卡片渲染，
// 只取稿件字段，不取登录令牌，也不把整页 HTML 传给后台。
import { SESSION_SITES, platformOrigins, tandfLogin } from '../lib/hosts.js';
import { orcidPlan } from '../lib/orcid.js';
import { needCredential, needHuman, parseError } from '../lib/errors.js';
import { B } from '../lib/i18n.js';

const DASHBOARD = 'https://rp.tandfonline.com/dashboard/';

// 由 scripting.executeScript 在看板里运行，不能依赖模块闭包。测试用虚构的 document。
export async function readDashboard(timeout = 20000, doc = document) {
  if (doc.location && doc.location.origin !== 'https://rp.tandfonline.com') return null;
  const clean = (el) => (el?.textContent || '').replace(/\s+/g, ' ').trim();
  const fields = ['SUBMISSION', 'TITLE', 'JOURNAL', 'STATUS'];
  const deadline = Date.now() + timeout;
  for (;;) {
    const list = doc.querySelector('app-submission-list');
    if (list?.querySelector('.submission-loading-failed')) return { kind: 'failed' };
    const cards = list ? [...list.querySelectorAll('app-submission')] : [];
    if (cards.length) {
      const rows = [];
      const missing = new Set();
      for (const card of cards) {
        const values = {};
        for (const label of card.querySelectorAll('label')) {
          const name = clean(label).replace(/:$/, '').trim().toUpperCase();
          const value = label.nextElementSibling;
          if (fields.includes(name) && value && !value.matches('label')) values[name] = clean(value);
        }
        for (const field of fields) if (!values[field]) missing.add(field);
        rows.push({ manuscriptId: values.SUBMISSION, title: values.TITLE, venue: values.JOURNAL, status: values.STATUS });
      }
      if (!missing.size) return { kind: 'ready', rows };
      if (Date.now() >= deadline) return { kind: 'fields', missing: [...missing] };
    } else if (list && (list.querySelector('.empty-submissions-list') ||
      [...list.querySelectorAll('p')].some((p) => /\byou currently have no submissions\b/i.test(clean(p))))) {
      return { kind: 'empty', rows: [] };
    }
    if (Date.now() >= deadline) return { kind: 'timeout' };
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

export async function dashboardInTab(tabId) {
  const [frame] = await chrome.scripting.executeScript({ target: { tabId }, func: readDashboard });
  return frame?.result;
}

export default {
  id: 'tandf',
  label: 'Taylor & Francis',
  credIds: ['tandf'],
  openUrl: DASHBOARD,
  async enabled(ctx) {
    return !!(await ctx.getState()).connected;
  },
  async run(ctx) {
    if (!(await chrome.permissions.contains({ origins: platformOrigins('tandf') })))
      throw needCredential(B('请允许访问 Taylor & Francis 投稿和登录网站', 'Allow access to the Taylor & Francis submission and login sites'));
    const plan = (await ctx.getCred('tandf')) ? null : await orcidPlan(ctx, 'tandf');
    let login = false;
    const result = await ctx.signIn({
      credId: 'tandf', ...plan, url: DASHBOARD, label: 'Taylor & Francis',
      opening: B('在最小化窗口里打开投稿看板', 'Opening the submission dashboard in a minimized window'),
      ready: (_, tab) => {
        if (!login && tandfLogin(tab.url)) {
          login = true;
          ctx.log(B('已到达投稿门户登录页', 'Reached the Submission Portal login page'));
        }
        return SESSION_SITES.tandf.pages.test(tab.url || '');
      },
      atLogin: (tab) => tandfLogin(tab.url),
      check: async (w) => {
        // 未登录时看板外壳会跳到账号站点，原页面的脚本随跳转结束，继续等登录。
        const page = await dashboardInTab(w.tabId).catch(() => null);
        if (!page) {
          const tab = await chrome.tabs.get(w.tabId);
          if (tab.status !== 'complete' || !SESSION_SITES.tandf.pages.test(tab.url || '')) return null;
          throw parseError(B('未能读取投稿看板', 'Could not read the submission dashboard'));
        }
        if (page.kind === 'fields') {
          const names = page.missing.join(', ');
          throw parseError(B(`稿件卡片缺少字段：${names}`, `Missing submission card fields: ${names}`));
        }
        if (page.kind === 'failed') throw new Error(B('投稿看板加载失败', 'The submission dashboard failed to load'));
        if (page.kind !== 'ready' && page.kind !== 'empty') throw parseError(B('等待稿件卡片超时', 'Timed out waiting for submission cards'));
        return page;
      },
    });
    if (!result) throw needHuman(B('未登录，请登录 Taylor & Francis 投稿门户', 'Sign in to the Taylor & Francis Submission Portal'));
    return { items: result.rows.map((row) => ({ ...row, key: `tandf:${row.manuscriptId}`, platform: 'tandf', url: DASHBOARD })) };
  },
};

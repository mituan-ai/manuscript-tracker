// 正式投稿在独立的作者列表中。后台会话失效时，改用登录窗口里的同源请求。
import { INDERSCIENCE, SESSION_SITES, requireAccess } from '../lib/hosts.js';
import { authRejected, needHuman, parseError } from '../lib/errors.js';
import { throwIfDown } from '../lib/http.js';
import { fetchViaTab, SIGN_IN_FAILED } from '../lib/worker.js';
import { B } from '../lib/i18n.js';

const LIST = INDERSCIENCE + '/track/index.php?mode=c';
const verify = () => needHuman(B('请在 Inderscience 完成人机验证', 'Complete verification on Inderscience'));

async function inWindow(tabId, url) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(B('读取 Inderscience 页面超时', 'Inderscience page timed out'))), 25000);
  });
  try {
    return await Promise.race([fetchViaTab(tabId, url), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function rememberFailure(ctx, text, reason) {
  try {
    const outline = await ctx.extract('failureOutline', text);
    await ctx.setState({ failure: { at: Date.now(), reason, outline } });
  } catch {
    ctx.log(B('未能保存页面诊断', 'Could not save page diagnostics'), 'warn');
  }
}

async function read(ctx, get, origin, detail) {
  // 列表和补读的详情都要与登录窗口同源，入库链接仍用 www。
  const url = (detail || LIST).replace(INDERSCIENCE, origin);
  const res = await get(url).catch((e) => {
    if (e.code === 'blocked') throw verify();
    throw e;
  });
  const { text, status } = res;
  if (/<iframe[^>]+_Incapsula_Resource|incapsula incident id|request unsuccessful.*incapsula|access denied.*imperva|powered by imperva|g-recaptcha|h-captcha/i.test(text) ||
      (status === 403 && /imperva|incapsula/i.test(text))) throw verify();
  if (status === 401) return null;
  throwIfDown(res, 'Inderscience');
  if (status >= 400) throw parseError(B('无法读取 Inderscience（HTTP ' + status + '）', 'Could not read Inderscience (HTTP ' + status + ')'));
  if (!text?.trim()) throw parseError(B('未能读取 Inderscience 页面', 'Could not read the Inderscience page'));
  const page = await ctx.extract('indersciencePage', text, res.url);
  if (page.kind === 'login') return null;
  if (page.counts) {
    const c = page.counts;
    ctx.log('Inderscience ' + Object.entries({ ...c, skipped: c.total - c.author }).map(([k, v]) => k + '=' + v).join(' '), c.missing ? 'warn' : 'info');
  }
  if (detail ? page.kind === 'detail' && page.submittedAt && res.url === url : page.kind === 'list') return page;
  const reason = page.kind === 'fields' || (page.kind === 'detail' && !page.submittedAt) ? 'fields' : 'unknown';
  await rememberFailure(ctx, text, reason);
  if (reason === 'fields') {
    const fields = page.missing?.join(', ') || 'submittedAt';
    throw parseError(B('Inderscience 稿件缺少字段 ' + fields, 'Missing Inderscience fields ' + fields));
  }
  throw parseError(B('未认出 Inderscience 投稿页面', 'Unrecognised Inderscience submission page'));
}

async function submissions(ctx, get, origin = INDERSCIENCE) {
  const page = await read(ctx, get, origin);
  if (!page) return null;
  const items = [];
  for (const { detail, ...row } of page.rows) {
    if (!row.submittedAt) {
      const info = await read(ctx, get, origin, detail);
      if (!info) return null;
      row.submittedAt = info.submittedAt;
    }
    items.push({ ...row, key: 'inderscience:' + row.manuscriptId, platform: 'inderscience',
      venue: /^([A-Z][A-Z0-9]+)-\d+$/i.exec(row.manuscriptId)?.[1] || 'Inderscience', url: detail || LIST });
  }
  return { items };
}

export default {
  id: 'inderscience', label: 'Inderscience', credIds: ['inderscience'], openUrl: LIST,
  async enabled(ctx) {
    return !!(await ctx.getState()).connected;
  },
  async run(ctx) {
    await requireAccess('inderscience', B('请允许访问 Inderscience', 'Allow access to Inderscience'));
    const readWww = () => submissions(ctx, (url) => ctx.request(url, { allowDown: true }));
    let checkedWww = false;
    const result = await readWww() || await ctx.signIn({
      credId: 'inderscience', url: INDERSCIENCE + '/index.php', label: 'Inderscience', maxAttempts: 1,
      timeoutError: () => parseError(B('等待 Inderscience 登录超时', 'Inderscience sign-in timed out')),
      ready: async (w) => {
        // 两个主机的会话独立。www 提交后可能跳回裸域登录页，先查一次 www 的作者列表。
        if (w.attempts && !checkedWww && ['login', 'rejected'].includes(w.page?.kind) &&
            SESSION_SITES.inderscience.pages.test(w.page.url) && new URL(w.page.url).origin !== INDERSCIENCE) return true;
        if (w.page?.kind === 'rejected' && w.attempts) throw authRejected();
        if (w.page?.kind === 'missing-form' || w.page?.kind === 'rejected') {
          const tab = await chrome.tabs.sendMessage(w.tabId, { type: 'tracker:html' }).catch(() => null);
          if (tab?.html) await rememberFailure(ctx, tab.html, 'login-form');
          throw parseError(B('未认出 Inderscience 登录表单', 'Unrecognised Inderscience sign-in form'));
        }
        return w.page?.kind === 'signed-in';
      },
      check: async (w) => {
        try {
          if (!SESSION_SITES.inderscience.pages.test(w.page?.url)) return SIGN_IN_FAILED;
          if (w.page.kind === 'login' || w.page.kind === 'rejected') {
            checkedWww = true;
            const result = await readWww();
            if (!result && w.page?.kind === 'rejected') throw authRejected();
            return result;
          }
          const origin = new URL(w.page.url).origin;
          return await submissions(ctx, (url) => ctx.request(() => inWindow(w.tabId, url)), origin) || SIGN_IN_FAILED;
        } catch (e) {
          if (e.code === 'need-human') e.keep = true;
          throw e;
        }
      },
    });
    if (!result) throw needHuman(B('请登录一次 Inderscience', 'Sign in to Inderscience once'));
    if ((await ctx.getState()).failure) await ctx.setState({ failure: null });
    return result;
  },
};

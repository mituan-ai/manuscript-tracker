import { DOVE, SESSION_SITES, requireAccess } from '../lib/hosts.js';
import { authRejected, needHuman, parseError } from '../lib/errors.js';
import { throwIfDown } from '../lib/http.js';
import { fetchViaTab, SIGN_IN_FAILED } from '../lib/worker.js';
import { B } from '../lib/i18n.js';

const LIST = DOVE + '/script_status.php';
const label = 'Dove Medical Press';
const verify = () => needHuman(B('请在 Dove Medical Press 完成验证', 'Complete verification on Dove Medical Press'), { keep: true });

async function submissions(ctx, tabId) {
  // 始终只读固定列表。块内按钮的 data-submission_id 只用作稿号。
  const res = await ctx.request(tabId == null ? LIST : () => fetchViaTab(tabId, LIST)).catch((e) => {
    if (e.code === 'blocked') throw verify();
    throw e;
  });
  if (res.status === 401) return null;
  throwIfDown(res, label);
  if (res.status >= 400) throw parseError(B('无法读取 Dove 稿件列表', 'Could not read the Dove manuscript list'));
  const page = await ctx.extract('dovePage', res.text, res.url);
  if (page.kind === 'login') return null;
  if (page.kind === 'verification') throw verify();
  if (page.kind === 'incomplete') throw parseError(B('Dove 稿件列表不完整', 'Incomplete Dove manuscript list'));
  if (page.kind === 'fields') {
    const { outline, labels, structure } = page;
    await ctx.setState({ failure: { at: Date.now(), reason: 'fields', outline, labels, structure } });
    const names = page.missing.join(', ');
    throw parseError(B('Dove 稿件缺少字段 ' + names, 'Missing Dove fields ' + names));
  }
  if (page.kind !== 'list') throw parseError(B('未认出 Dove 稿件列表', 'Unrecognised Dove manuscript list'));
  if ((await ctx.getState()).failure) await ctx.setState({ failure: null });
  return { items: page.rows.map((row) => ({ ...row, key: 'dove:' + row.manuscriptId, platform: 'dove', url: LIST })) };
}

export default {
  id: 'dove', label, credIds: ['dove'], openUrl: LIST,
  async enabled(ctx) {
    return !!(await ctx.getState()).connected;
  },
  async run(ctx) {
    await requireAccess('dove', B('请允许访问 Dove Medical Press', 'Allow access to Dove Medical Press'));
    const result = await submissions(ctx) || await ctx.signIn({
      credId: 'dove', url: DOVE + '/login.php', label, maxAttempts: 1,
      ready: (w) => {
        if (w.page?.kind === 'rejected' && w.attempts) throw authRejected();
        if (w.page?.kind === 'missing-form' || w.page?.kind === 'rejected')
          throw parseError(B('未认出 Dove 登录表单', 'Unrecognised Dove sign-in form'));
        return w.page?.kind === 'signed-in' && SESSION_SITES.dove.pages.test(w.page.url);
      },
      check: async (w) => await submissions(ctx, w.tabId) || SIGN_IN_FAILED,
    });
    if (!result) throw needHuman(B('请登录一次 Dove Medical Press', 'Sign in to Dove Medical Press once'));
    return result;
  },
};

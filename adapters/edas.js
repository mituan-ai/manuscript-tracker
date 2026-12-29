// 不带 past 的列表只含尚未结束的会议。每轮从当前会话取用户编号，不保存带编号的网址。
import { EDAS, requireAccess, SESSION_SITES } from '../lib/hosts.js';
import { needHuman, parseError } from '../lib/errors.js';
import { B } from '../lib/i18n.js';

const list = EDAS + '/listConferencesAuthor.php';
const unreadable = B('没能读出 EDAS 稿件列表，请在列表页点扩展图标反馈。', 'Could not read the EDAS submissions. Please report this from the list page.');

async function read(ctx, url) {
  const r = await ctx.request(url, { redirect: 'error' });
  const page = r.status === 200 && await ctx.extract('edasPage', r.text, url);
  if (r.status === 401 || page?.login) throw needHuman(B('登录已过期，请在 edas.info 重新登录并完成人机验证。',
    'Session expired. Sign in at edas.info again and complete verification.'));
  if (!page) throw parseError(unreadable);
  return page;
}

export default {
  id: 'edas', label: SESSION_SITES.edas.name, openUrl: list,
  async enabled(ctx) {
    return !!(await ctx.getState()).connected;
  },
  async run(ctx) {
    await requireAccess('edas', B('请允许访问 edas.info', 'Allow access to edas.info'));
    const { user } = await read(ctx, list);
    const { rows, missed } = await read(ctx, list + '?past=1&p=' + user);
    if (missed && !rows.length) throw parseError(unreadable);
    const items = rows.map(row => ({
      platform: 'edas', key: 'edas:' + row.manuscriptId, ...row, url: EDAS + '/showPaper.php?m=' + row.manuscriptId,
    }));
    return missed ? { items, warnings: [B('有些 EDAS 稿件未能读取，请在列表页点扩展图标反馈。',
      'Some EDAS submissions could not be read. Please report this from the list page.')] } : { items };
  },
};

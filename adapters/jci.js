import { JCI, JCI_LOGIN, requireAccess } from '../lib/hosts.js';
import { assertCredentialOrigin } from '../lib/http.js';
import { needHuman, parseError } from '../lib/errors.js';
import { B } from '../lib/i18n.js';

const LIST = JCI + '/controllers/ViewContextController.php?action=view&section=';

async function submissions(ctx) {
  const latest = new Map();
  for (const section of ['in-progress', 'history']) {
    const url = LIST + section;
    const res = await ctx.request(url);
    if (res.status === 401) return null;
    const page = await ctx.extract('jciPage', res.text, res.url);
    if (page.kind === 'login') return null;
    if (!res.ok || res.url !== url || page.kind !== 'list')
      throw parseError(B('无法读取 JCI 稿件列表', 'Could not read the JCI manuscript list'));
    // 详情链接只按 ms_id 定位。同版优先用进行中列表，修回后保留最新正式稿号。
    for (const row of page.rows) {
      if (!latest.has(row.id) || row.version > latest.get(row.id).version) latest.set(row.id, row);
    }
  }
  return { items: [...latest.values()].map(({ id, version, ...row }) => ({
    ...row, key: 'jci:' + id, platform: 'jci',
    url: JCI + '/controllers/manuscript/ManuscriptSubmissionController.php?action=summary&ms_id=' + id,
  })) };
}

export default {
  id: 'jci', label: 'JCI / JCI Insight', credIds: ['jci'], openUrl: LIST + 'in-progress',
  async enabled(ctx) {
    return !!(await ctx.getState()).connected;
  },
  async run(ctx) {
    await requireAccess('jci', B('请允许访问 www.the-jci.org', 'Allow access to www.the-jci.org'));
    const result = await submissions(ctx);
    if (result) return result;
    const cred = await ctx.getCred('jci');
    if (cred) {
      // jms.jci.org 的登录不建立投稿站会话。不跟随表单重定向，以重新读取两栏确认登录。
      assertCredentialOrigin('jci', JCI_LOGIN);
      await ctx.request(JCI_LOGIN, { redirect: 'manual', form: { username: cred.username, password: cred.password } });
      const retry = await submissions(ctx);
      if (retry) return retry;
    }
    throw needHuman(B('JCI 登录已过期，请在 www.the-jci.org 登录一次', 'JCI sign-in expired. Sign in at www.the-jci.org.'));
  },
};

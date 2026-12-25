import { OPTICA, requireAccess } from '../lib/hosts.js';
import { assertCredentialOrigin } from '../lib/http.js';
import { authRejected, needHuman, parseError } from '../lib/errors.js';
import { B } from '../lib/i18n.js';

const list = OPTICA + '/Author';
const login = OPTICA + '/Account/Login';
const expired = () => needHuman(B('登录已过期，请登录一次 Optica Prism', 'Session expired. Sign in to Optica Prism once.'));

async function read(ctx) {
  const res = await ctx.request(list);
  if (res.status === 401) return { kind: 'login' };
  if (res.status >= 400) throw parseError(B('无法读取 Optica 稿件列表', 'Could not read the Optica manuscript list'));
  return ctx.extract('opticaPage', res.text, res.url);
}

export default {
  id: 'optica', label: 'Optica Prism', credIds: ['optica'], openUrl: list,
  async enabled(ctx) {
    return !!(await ctx.getState()).connected;
  },
  async run(ctx) {
    await requireAccess('optica', B('请允许访问 Optica Prism', 'Allow access to Optica Prism'));
    let page = await read(ctx);
    if (page.kind === 'login') {
      const cred = await ctx.getCred('optica');
      if (!cred) throw expired();
      // /Author 通常已跳到登录表单，直接复用防伪令牌。
      if (!page.token) {
        const res = await ctx.request(login);
        page = await ctx.extract('opticaPage', res.text, res.url);
      }
      if (!page.token) throw parseError(B('未认出 Optica 登录表单', 'Unrecognised Optica sign-in form'));
      assertCredentialOrigin('optica', login);
      // 固定提交地址，不跟随可能转发密码的重定向。重读列表确认登录结果。
      const res = await ctx.request(login, {
        redirect: 'manual',
        form: { __RequestVerificationToken: page.token, UserName: cred.username, Password: cred.password, RememberMe: 'false', Command: 'Login' },
      });
      if (/invalid (?:user ?name|email|password|credentials)|(?:email|password) (?:is |are )?incorrect/i.test(res.text)) throw authRejected();
      page = await read(ctx);
      if (page.kind === 'login') throw expired();
    }
    if (page.kind !== 'list') throw parseError(B('未认出 Optica 稿件列表', 'Unrecognised Optica manuscript list'));
    return { items: page.rows.map((row) => ({ ...row, key: 'optica:' + row.manuscriptId, platform: 'optica' })) };
  },
};

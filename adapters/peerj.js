import { PEERJ, peerjLogin, requireAccess } from '../lib/hosts.js';
import { authRejected, needHuman, parseError } from '../lib/errors.js';
import { B } from '../lib/i18n.js';

const list = PEERJ + '/manuscripts/';
const invalid = () => parseError(B('无法读取完整的 PeerJ 稿件列表', 'Could not read the full PeerJ manuscript list'));
const expired = () => needHuman(B('请登录一次 PeerJ', 'Sign in to PeerJ once'));
const signedOut = (r) => r.status === 401 || peerjLogin(r.url) || /^\s*</.test(r.text) && /<form\b[^>]*\bid=["']pw-login["']/i.test(r.text);

async function submissions(ctx, r) {
  if (signedOut(r)) return null;
  if (!r.ok) throw invalid();
  const page = r.url.split(/[?#]/)[0];
  // 无稿会跳到新投稿页。列表页本身必须有能认出的稿件行。
  if (page === PEERJ + '/new/') return { items: [] };
  if (page !== list) throw invalid();
  const rows = await ctx.extract('peerjPage', r.text, r.url);
  if (!rows) throw invalid();
  return { items: rows.map(({ id, title, status }) => ({
    platform: 'peerj', key: 'peerj:' + id, manuscriptId: id, title, status, url: list + id + '/',
  })) };
}

export default {
  id: 'peerj', label: 'PeerJ', credIds: ['peerj'], openUrl: list,
  async enabled(ctx) {
    return !!(await ctx.getState()).connected;
  },
  async run(ctx) {
    await requireAccess('peerj', B('请允许访问 PeerJ', 'Allow access to PeerJ'));
    const result = await submissions(ctx, await ctx.request(list));
    if (result) return result;
    const cred = await ctx.getCred('peerj');
    if (!cred) throw expired();
    // 会话可能已恢复，登录页直接跳回列表时不再提交密码。
    let page = await ctx.request(PEERJ + '/login/');
    if (peerjLogin(page.url)) {
      const token = page.ok && await ctx.extract('peerjToken', page.text, page.url);
      if (!token) throw parseError(B('未认出 PeerJ 登录表单', 'Unrecognised PeerJ sign-in form'));
      // 与 OJS 一样不带密码跟随重定向，以重读列表为准。
      const login = await ctx.request(PEERJ + '/login_check', {
        redirect: 'manual', form: { _csrf_token: token, _username: cred.username, _password: cred.password },
      });
      if (/invalid credentials|bad credentials|invalid (?:email or )?password/i.test(login.text)) throw authRejected();
      page = await ctx.request(list);
    }
    const retry = await submissions(ctx, page);
    if (!retry) throw expired();
    return retry;
  },
};

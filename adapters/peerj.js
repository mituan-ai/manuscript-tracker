import { PEERJ, peerjLogin, requireAccess } from '../lib/hosts.js';
import { authRejected, needHuman, parseError } from '../lib/errors.js';
import { parseDate } from '../lib/normalize.js';
import { B } from '../lib/i18n.js';

const API = PEERJ + '/api/v2/articles';
const invalid = () => parseError(B('无法读取完整的 PeerJ 稿件列表', 'Could not read the full PeerJ manuscript list'));
const expired = () => needHuman(B('请登录一次 PeerJ', 'Sign in to PeerJ once'));
const signedOut = (r) => r.status === 401 || peerjLogin(r.url) || /^\s*</.test(r.text) && /<form\b[^>]*\bid=["']pw-login["']/i.test(r.text);

async function submissions(ctx) {
  const items = [], seen = new Set();
  let url = API, total;
  while (url) {
    const r = await ctx.request(url);
    // 未登录时列表也会返回 404，只有本人接口确认过期才续登。
    if (signedOut(r) || (r.status === 404 && signedOut(await ctx.request(PEERJ + '/api/users/me/')))) return null;
    if (!r.ok) throw invalid();
    let data;
    try { data = JSON.parse(r.text); } catch { throw invalid(); }
    const rows = data?.['hydra:member'];
    total ??= data?.['hydra:totalItems'];
    if (!Array.isArray(rows) || !Number.isSafeInteger(total) || total !== data['hydra:totalItems']) throw invalid();
    for (const row of rows) {
      const id = row?.id;
      if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) throw invalid();
      seen.add(id);
      const rev = row.currentRevision;
      if (rev?.status === 'new') continue;
      const status = rev?.statusLabel;
      if (typeof status !== 'string' || !status.trim() || typeof row.title !== 'string' || !row.title.trim()) throw invalid();
      // created 在草稿阶段就已存在，不能当作投稿日。
      items.push({
        platform: 'peerj', key: 'peerj:' + id, manuscriptId: String(id), title: row.title.trim(),
        status: status.trim(), updatedAt: parseDate(row.updated), url: PEERJ + '/manuscripts/' + id + '/',
      });
    }
    const next = data['hydra:view']?.['hydra:next'];
    if (!next) break;
    if (!rows.length || seen.size >= total || !URL.canParse(next, API)) throw invalid();
    url = new URL(next, API).href;
    if (!url.startsWith(API + '?')) throw invalid();
  }
  if (seen.size !== total) throw invalid();
  return { items };
}

export default {
  id: 'peerj', label: 'PeerJ', credIds: ['peerj'], openUrl: PEERJ + '/manuscripts/',
  async enabled(ctx) {
    return !!(await ctx.getState()).connected;
  },
  async run(ctx) {
    await requireAccess('peerj', B('请允许访问 PeerJ', 'Allow access to PeerJ'));
    const result = await submissions(ctx);
    if (result) return result;
    const cred = await ctx.getCred('peerj');
    if (!cred) throw expired();
    const page = await ctx.request(PEERJ + '/login/');
    const token = page.ok && peerjLogin(page.url) && await ctx.extract('peerjToken', page.text, page.url);
    if (!token) throw parseError(B('未认出 PeerJ 登录表单', 'Unrecognised PeerJ sign-in form'));
    // 与 OJS 一样不带密码跟随重定向，以重读列表为准。
    const login = await ctx.request(PEERJ + '/login_check', {
      redirect: 'manual', form: { _csrf_token: token, _username: cred.username, _password: cred.password },
    });
    if (/invalid credentials|bad credentials|invalid (?:email or )?password/i.test(login.text)) throw authRejected();
    const retry = await submissions(ctx);
    if (!retry) throw expired();
    return retry;
  },
};

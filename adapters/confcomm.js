// IEEE Conferences Community：两个学会各用自己的会话和账号，列表与登录接口相同。
import { CONFCOMM, SESSION_SITES, requireAccess } from '../lib/hosts.js';
import { authRejected, needHuman, parseError } from '../lib/errors.js';
import { assertCredentialOrigin } from '../lib/http.js';
import { parseDate } from '../lib/normalize.js';
import { B } from '../lib/i18n.js';

const invalid = () => parseError(B('未认出 Conferences Community 返回的数据', 'Unrecognised Conferences Community response'));
const signedOut = (r) => r.status === 403 || r.status === 401;
function data(r) {
  if (r.status !== 200) throw invalid();
  try { return JSON.parse(r.text); } catch { throw invalid(); }
}

function submissions(rows, platform, base) {
  if (!Array.isArray(rows)) throw invalid();
  return rows.filter((row) => row?.state !== 'draft').map((row) => {
    if (!/^[\w-]+$/.test(row?.id ?? '') || ![row.transaction, row.title, row.state, row.event].every((s) => typeof s === 'string' && s.trim()))
      throw invalid();
    // Current Manuscripts 的 Event 列和 CSV 导出都直接使用 event（会议代码）。
    const status = row.state.replaceAll('_', ' ');
    return {
      platform, key: platform + ':' + row.id, manuscriptId: row.transaction, title: row.title, venue: row.event,
      status: status[0].toUpperCase() + status.slice(1), submittedAt: parseDate(row.submissionDate),
      url: base + '/app/submissions/detail/' + row.id,
    };
  });
}

function confcomm(id) {
  const base = CONFCOMM[id];
  const label = SESSION_SITES[id].name;
  const expired = () => needHuman(B(`登录已过期，请登录一次 ${label}`, `Session expired. Sign in to ${label} again.`));
  return {
    id, label, credIds: [id], openUrl: base + '/app/submissions/current',
    async enabled(ctx) {
      return !!(await ctx.getState()).connected;
    },
    async run(ctx) {
      await requireAccess(id, B(`请允许访问 ${label}`, `Allow access to ${label}`));
      let papers = await ctx.request(base + '/papers');
      if (signedOut(papers)) {
        const cred = await ctx.getCred(id);
        if (!cred) throw expired();
        const login = base + '/auth/login';
        assertCredentialOrigin(id, login);
        // 成功时返回 302。禁止转发密码，用 /auth/me 确认续登的是所存账号。
        const res = await ctx.request(login, { json: { email: cred.username, password: cred.password }, redirect: 'manual' });
        if (signedOut(res)) throw authRejected();
        if (res.status >= 400) throw invalid();
        const me = await ctx.request(base + '/auth/me');
        if (signedOut(me)) throw expired();
        const email = data(me)?.email;
        if (typeof email !== 'string' || !email) throw invalid();
        if (email.toLowerCase() !== cred.username.toLowerCase()) throw expired();
        papers = await ctx.request(base + '/papers');
        if (signedOut(papers)) throw expired();
      }
      return { items: submissions(data(papers), id, base) };
    },
  };
}

export const eds = confcomm('eds');
export const ies = confcomm('ies');

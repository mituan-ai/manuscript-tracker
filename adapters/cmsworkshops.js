// 每篇用确认邮件里的 access password 查一次。会议名是路径的一部分，稿号只在本次会议内唯一。
import { getTrackIds, updateVault } from '../lib/vault.js';
import { CMSWORKSHOPS, cmsConference, requireAccess } from '../lib/hosts.js';
import { needCredential, parseError, TrackerError } from '../lib/errors.js';
import { throwIfDown } from '../lib/http.js';
import { parseDate } from '../lib/normalize.js';
import { B } from '../lib/i18n.js';

export function cmsId(line) {
  const m = /^(.+?)(?:\s+|\|)(\d+)$/.exec(line.trim());
  const conference = m && cmsConference(m[1]);
  return conference ? conference + '|' + m[2] : null;
}

const formUrl = (conference) => CMSWORKSHOPS + '/' + conference + '/Papers/FindPaperStatus.asp';
const unreadable = () => parseError(B('没能读出 cmsworkshops 稿件状态', 'Could not read the cmsworkshops paper status'));

export default {
  id: 'cmsworkshops',
  label: 'cmsworkshops',
  credIds: [],
  errorHints: { 'parse-error': { detail: 'message' } },
  async enabled() {
    return (await getTrackIds('cmsworkshops')).length > 0;
  },
  async run(ctx) {
    await requireAccess('cmsworkshops', B('请在账号页重新添加稿件，允许访问 cmsworkshops.com', 'Add the paper again on the Accounts tab to allow access to cmsworkshops.com.'));
    return checkCms(ctx, await getTrackIds('cmsworkshops'));
  },
};

export function cmsItem(id, row) {
  const [conference, manuscriptId] = id.split('|');
  if (row?.id !== manuscriptId || !row.status) throw unreadable();
  return { key: 'cmsworkshops:' + id, platform: 'cmsworkshops', venue: conference.replace(/(\d{4})$/, ' $1'),
    manuscriptId, title: row.title, status: row.status, submittedAt: parseDate(row.submitted), url: formUrl(conference) };
}

export async function checkCms(ctx, entries) {
  const items = [], errors = [];
  for (const { id, password, rejected } of entries) {
    try {
      if (cmsId(id) !== id) throw unreadable();
      const [conference, paper] = id.split('|');
      const incorrect = () => needCredential(B(`${conference}-${paper}：请核对稿件号和查询密码，重新添加`, `${conference}-${paper}: check the paper number and access password and add it again.`));
      if (rejected) throw incorrect();
      const url = formUrl(conference);
      const page = await ctx.request(url, { redirect: 'error' });
      const button = page.ok && await ctx.extract('cmsForm', page.text);
      if (!button) throw unreadable();
      const form = { PaperNum: paper, AccessCode: password, Action: 'FindPaper', FindPaperNum: button };
      let r = await ctx.request(url, { form, redirect: 'manual', allowDown: true });
      // Chrome 隐藏手动跳转的目标和状态码。只用 GET 读本会议的结果页，不让 307/308 转发密码。
      if (r.status === 0 || r.status === 302 || r.status === 303)
        r = await ctx.request(url.replace('FindPaperStatus', 'PaperStatus'), { redirect: 'error' });
      if (cmsConference(r.url) !== conference) throw unreadable();
      const data = await ctx.extract('webPage', r.text, r.url);
      // ICASSP 2027 对不存在的编号返回带 ADODB.Field 800a0bcd 的 HTTP 500。
      if (data.rejected) {
        // 只暂停这一篇。查询期间用户已经换了密码时，不影响新凭据。
        await updateVault((v) => {
          const old = v.track?.cmsworkshops?.find((x) => x.id === id);
          if (old?.password === password) old.rejected = true;
        }, { alive: ctx.alive });
        throw incorrect();
      }
      if (!throwIfDown(r).ok) throw unreadable();
      items.push(cmsItem(id, data.rows[0]));
    } catch (e) {
      if (!ctx.alive() || e.code === 'blocked') throw e;
      errors.push(e instanceof TrackerError ? e : new TrackerError('error', B('cmsworkshops 查询失败，稍后自动重试', 'cmsworkshops check failed. Will retry later.')));
    }
  }
  if (!items.length && errors.length) throw errors.find((e) => e.code === 'need-credential') || errors[0];
  return { items, warnings: errors.map((e) => e.message) };
}

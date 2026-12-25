// 每篇稿件的密码来自 Receipt of Manuscript 邮件。结果是回发页，没有可收藏的查询链接。
import { getTrackIds } from '../lib/vault.js';
import { requireAccess } from '../lib/hosts.js';
import { formWith } from '../lib/http.js';
import { needCredential, parseError, TrackerError } from '../lib/errors.js';
import { B } from '../lib/i18n.js';

const FORM = 'https://review.ieice.org/index_e.aspx';
const unreadable = () => parseError(B('没能读出 IEICE 稿件状态', 'Could not read the IEICE manuscript status'));

export default {
  id: 'ieice',
  label: 'IEICE',
  credIds: [],
  openUrl: FORM,

  async enabled() {
    return (await getTrackIds('ieice')).length > 0;
  },

  async run(ctx) {
    await requireAccess('ieice', B('请在账号页重新添加稿件，允许访问 review.ieice.org', 'Add the manuscript again on the Accounts tab to allow access to review.ieice.org.'));
    return checkIeice(ctx, await getTrackIds('ieice'));
  },
};

export async function checkIeice(ctx, entries) {
  const items = [], errors = [];
  for (const { id, password } of entries) {
    try {
      const page = await ctx.request(FORM);
      const pairs = await ctx.extract('ieiceForm', page.text);
      if (!pairs) throw unreadable();
      const form = formWith(pairs, { txtPaperId: id, txtPaperPass: password, btnGo: 'CHECK', TransInfo: 'state' });
      const r = await ctx.request(FORM, { form, redirect: 'error' });
      const data = await ctx.extract('ieicePage', r.text);
      if (data.rejected) throw needCredential(B(`${id}：请核对稿件号或密码，重新添加`, `${id}: check the manuscript ID or password and add it again.`));
      if (data.manuscriptId !== id || !data.status) throw unreadable();
      items.push({ key: 'ieice:' + id, platform: 'ieice', venue: 'IEICE', title: '', url: FORM, ...data });
    } catch (e) {
      if (!ctx.alive() || e.code === 'blocked') throw e;
      errors.push(e instanceof TrackerError ? e : new TrackerError('error', B('IEICE 查询失败，稍后自动重试', 'IEICE check failed. Will retry later.')));
    }
  }
  if (!items.length && errors.length) throw errors.find((e) => e.code === 'need-credential') || errors[0];
  return { items, warnings: errors.map((e) => e.message) };
}

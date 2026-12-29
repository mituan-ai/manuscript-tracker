import { requireAccess, SESSION_SITES } from '../lib/hosts.js';
import { B } from '../lib/i18n.js';

// 连接开关、期刊规则和权限与弹窗共用登记表。各站仅处理已授权后的查询。
export function sessionAdapter({ id, label = SESSION_SITES[id].name, access, run, ...options }) {
  const { validJournal } = SESSION_SITES[id];
  const permission = access || B('请允许访问 ' + label, 'Allow access to ' + label);
  return {
    id, label, ...options,
    async enabled(ctx) {
      const state = await ctx.getState();
      return !!state.connected && (!validJournal || Object.keys(state.sites || {}).some(validJournal));
    },
    async run(ctx) {
      await requireAccess(id, permission);
      return run.call(this, ctx);
    },
  };
}

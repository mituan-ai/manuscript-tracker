import { getElsevierIds, getTrackIds } from '../lib/vault.js';
import { requireAccess } from '../lib/hosts.js';
import { TrackerError } from '../lib/errors.js';
import { B } from '../lib/i18n.js';

// 用摘要关联 Elsevier、AMS 的专属查询链接和 Springer Nature 的卡片，稿件记录里不留原始入口。
export async function trackRef(id) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id));
  return Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('');
}

// Elsevier 的跟踪链接在库中单列，查询源已有固定权限。其他站按稿号类型申请权限。
export function trackedAdapter({ id, access, run, ...options }) {
  const entries = id === 'elsevier' ? getElsevierIds : () => getTrackIds(id);
  return {
    id, credIds: [], ...options,
    async enabled() {
      return (await entries()).length > 0;
    },
    async run(ctx) {
      if (id !== 'elsevier') await requireAccess(id, access);
      return run(ctx, await entries());
    },
  };
}

// 公开查询接口允许单篇网络失败，拦截与取消则立即结束本轮。
export function requestTracked(ctx, warnings, url, options) {
  return ctx.request(url, options).catch(e => {
    if (e.code === 'blocked' || !ctx.alive()) throw e;
    warnings.push(e.message);
    return null;
  });
}

// 带查询密码的表单不能回显原始异常。全部失败时优先提示用户核对稿号和密码。
export async function checkWithPasswords(ctx, entries, label, read) {
  const items = [], errors = [];
  for (const entry of entries) {
    try {
      items.push(await read(entry));
    } catch (e) {
      if (!ctx.alive() || e.code === 'blocked') throw e;
      errors.push(e instanceof TrackerError ? e : new TrackerError('error', B(label + ' 查询失败，稍后自动重试', label + ' check failed. Will retry later.')));
    }
  }
  if (!items.length && errors.length) throw errors.find(e => e.code === 'need-credential') || errors[0];
  return { items, warnings: errors.map(e => e.message) };
}

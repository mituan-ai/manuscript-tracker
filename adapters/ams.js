// AMS 没有作者账号。EditFlow 用邮件专属链接，录用后用两项编号查询生产进度。
import { trackRef } from './elsevier.js';
import { EDITFLOW, MSTRACK, requireAccess } from '../lib/hosts.js';
import { getTrackIds } from '../lib/vault.js';
import { parseDate } from '../lib/normalize.js';
import { formWith } from '../lib/http.js';
import { parseError, TrackerError } from '../lib/errors.js';
import { B } from '../lib/i18n.js';

// 未见作者链接实样。保留未知参数和路径里的密钥，排除公开选刊、登录和投稿入口。
export function editFlowLink(value) {
  if (!URL.canParse(value)) return null;
  const u = new URL(value);
  if (u.origin !== EDITFLOW || u.username || u.password || /\/(?:login|logout|submit_new|register|withdraw|delete)(?:[./]|$)/i.test(u.pathname)) return null;
  const keyed = [...u.searchParams].some(([k, v]) =>
    !/^(j|journal|lang|utm_.*)$/i.test(k) && (v.length >= 8 || v && /key|token|code|secret|auth/i.test(k) || !v && k.length >= 12));
  if (!keyed && !/\/[\w~-]{12,}\/?$/.test(u.pathname)) return null;
  u.hash = '';
  return u.href;
}

export function parseAmsEntries(text) {
  const ids = new Set();
  for (const line of String(text).split(/\r?\n/)) {
    const s = line.trim();
    const pair = /^([\w.-]{1,100})[|\s]+([\w.-]{1,100})$/.exec(s);
    const entry = pair ? pair[1] + '|' + pair[2] : editFlowLink(s);
    if (entry) ids.add(entry);
  }
  return [...ids];
}

const expired = () => new TrackerError('link-expired', B('AMS 链接已失效或要求登录，请重新打开投稿确认邮件里的链接', 'AMS link expired or requires sign-in. Reopen the link in your submission email.'));
const unreadable = () => parseError(B('没能读出 AMS 稿件状态，请打开稿件页反馈问题', 'Could not read the AMS status. Open the manuscript page to report this.'));
const unavailable = () => new TrackerError('error', B('AMS 查询失败，稍后自动重试', 'AMS check failed. Will retry later.'));

// 先读取查询页，沿用原表单的提交地址、方法和按钮值。编号不发往其他站点或重定向目的地。
async function production(ctx, entry) {
  const page = await ctx.request(MSTRACK);
  const form = await ctx.extract('amsForm', page.text, page.url || MSTRACK);
  if (!form) return { ...page, missingForm: true };
  const [customer_code, manid] = entry.split('|');
  const params = formWith(form.pairs, { customer_code, manid, track: form.track });
  if (form.post) return ctx.request(form.action, { form: params, redirect: 'error' });
  const url = new URL(form.action);
  url.search = params;
  return ctx.request(url.href, { redirect: 'error' });
}

// 网页可能把查询链接或密钥回显在某个字段里，只保留稿件文字。
function cleanFields(data, entry) {
  const parts = entry.startsWith('https://') ? new URL(entry) : null;
  const secrets = parts ? [
    ...[...parts.searchParams].filter(([k]) => !/^(j|journal|lang)$/i.test(k)).map(([k, v]) => v || k),
    ...parts.pathname.split('/').filter((s) => s.length >= 12),
  ] : [entry.split('|')[0]];
  const safe = (s) => s && !/https?:\/\//i.test(s) && !secrets.some((v) => v && (s === v || v.length >= 4 && s.includes(v))) ? s : '';
  return {
    venue: safe(data.journal) || 'AMS',
    manuscriptId: safe(data.manuscript) || (parts ? '' : entry.split('|')[1]),
    title: safe(data.title),
    status: safe(data.status || data.decision),
    submittedAt: parseDate(data.submitted),
    updatedAt: parseDate(data.updated),
    decidedAt: parseDate(data.decided),
  };
}

export default {
  id: 'ams',
  label: 'AMS',
  credIds: [],
  openUrl: MSTRACK,
  errorHints: { 'parse-error': { detail: 'message' } },

  async enabled() {
    return (await getTrackIds('ams')).length > 0;
  },

  async run(ctx) {
    await requireAccess('ams', B('请重新打开 AMS 稿件页，点扩展图标允许访问', 'Reopen your AMS manuscript page and click the extension icon to allow access.'));
    return checkAms(ctx, await getTrackIds('ams'));
  },
};

export async function checkAms(ctx, entries) {
  const items = [];
  const errors = [];
  let failure = null;
  for (const entry of entries) {
    const link = editFlowLink(entry);
    try {
      const r = link ? await ctx.request(link) : await production(ctx, entry);
      if (link && ([401, 403, 404, 410].includes(r.status) || /\/login(?:[./?#]|$)/i.test(r.url))) throw expired();
      if (!r.ok) throw unavailable();
      const data = r.missingForm ? {} : await ctx.extract('amsPage', r.text);
      if (link && data.expired) throw expired();
      const fields = cleanFields(data, entry);
      if (!fields.status) {
        failure = { at: Date.now(), outline: await ctx.extract('failureOutline', r.text) };
        throw unreadable();
      }
      const ref = await trackRef(entry);
      items.push({ platform: 'ams', key: 'ams:' + ref, trackRef: ref, ...fields });
    } catch (e) {
      if (!ctx.alive()) throw e;
      // 网络异常可能带有完整地址，不能直接写日志。
      errors.push(e instanceof TrackerError ? e : unavailable());
    }
  }
  await ctx.setState({ failure });
  if (!items.length && errors.length) throw errors.find((e) => e.code === 'link-expired') || errors[0];
  return { items, warnings: [...new Set(errors.map((e) => e.message))] };
}

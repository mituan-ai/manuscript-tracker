import { formWith } from '../lib/http.js';
import { B } from '../lib/i18n.js';

const statuses = { submitted: 'Submitted', withdrawn: 'Withdrawn', accept: 'Accepted', desk_reject: 'Desk rejected', reject: 'Rejected' };
const invalid = () => new Error(B('未能读取 HotCRP 作者列表', 'Could not read the HotCRP author list'));

async function list(ctx, home) {
  const url = home + 'api/papers?t=a&q=';
  const r = await ctx.request(url);
  if (r.status === 401) return null;
  if (!r.ok || r.url !== url) throw invalid();
  let data;
  try { data = JSON.parse(r.text); } catch { throw invalid(); }
  if (data?.ok !== true || !Array.isArray(data.papers)) throw invalid();
  const rows = [];
  for (const p of data.papers) {
    if (p?.status === 'draft' || p?.draft === true) continue;
    if (!Number.isSafeInteger(p?.pid) || p.pid <= 0 || typeof p.title !== 'string' || !p.title.trim() ||
        !Object.hasOwn(statuses, p.status)) throw invalid();
    // decision 是会议自定的名称，阶段以 paperexport 的枚举为准。
    rows.push({ id: String(p.pid), title: p.title.trim(), status: statuses[p.status],
      submitted: p.submitted_at > 0 ? p.submitted_at : null, updated: p.modified_at,
      url: home + 'paper/' + p.pid });
  }
  return rows;
}

export async function readHotcrp(ctx, page) {
  const home = page.url;
  let rows = await list(ctx, home);
  if (rows) return { rows };
  const cred = await ctx.getCred('hotcrp:' + page.site);
  if (!cred || page.failedLoginAt === cred.savedAt) return { rows: null };
  const r = await ctx.request(home);
  const pairs = r.ok && r.url === home && await ctx.extract('hotcrpForm', r.text, home);
  if (!pairs || (ctx.alive && !ctx.alive())) return { rows: null };
  await ctx.request(home + 'signin', {
    redirect: 'manual', form: formWith(pairs, { email: cred.username, password: cred.password }),
  });
  rows = await list(ctx, home);
  return { rows, failedLoginAt: rows ? null : cred.savedAt };
}

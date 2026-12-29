import { formWith } from '../lib/http.js';
import { B } from '../lib/i18n.js';

const statuses = { submitted: 'Submitted', withdrawn: 'Withdrawn', accept: 'Accepted', desk_reject: 'Desk rejected', reject: 'Rejected' };
const invalid = () => new Error(B('未能读取 HotCRP 作者列表', 'Could not read the HotCRP author list'));

// HotCRP 的 JsonResult 在部分 GET 请求中把 HTTP 错误码放进 JSON（3.0 用 status）。
async function api(ctx, home, path) {
  const url = home + 'api/' + path;
  const r = await ctx.request(url);
  if (r.status === 401) return { status: 401 };
  if (r.url !== url) throw invalid();
  if (!r.ok) return { status: r.status };
  let data;
  try { data = JSON.parse(r.text); } catch { throw invalid(); }
  if (data?.ok === false) return { status: data.status_code ?? data.status };
  if (data?.ok !== true) throw invalid();
  return { data };
}

// 空数组也会被 3.0 当成权限错误。用作者搜索和当前登录交叉确认，避免误报零篇。
async function legacyEmpty(ctx, home) {
  const search = await api(ctx, home, 'search?t=a&q=');
  if (search.status === 401) return null;
  if (!Array.isArray(search.data?.ids) || search.data.ids.length) throw invalid();
  const session = await api(ctx, home, 'status');
  if (session.status === 401 || session.data?.email === null) return null;
  if (typeof session.data?.email !== 'string' || !session.data.email || session.data.disabled) throw invalid();
  return [];
}

async function list(ctx, home) {
  // 3.0 的 Paper_API::run_get 在没有指定稿号时按 q 和 t 搜索，返回 result 数组。
  const current = await api(ctx, home, 'papers?t=a&q=');
  const legacy = current.status === 404;
  const { data, status } = legacy ? await api(ctx, home, 'paper?t=a&q=') : current;
  if (status === 401) return null;
  if (legacy && status === 403) return legacyEmpty(ctx, home);
  const papers = legacy ? data?.result : data?.papers;
  if (!Array.isArray(papers)) throw invalid();
  const rows = [];
  for (const p of papers) {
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

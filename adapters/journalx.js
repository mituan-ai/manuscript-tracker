// JournalX3 的修改和校样各有待办与历史两个列表。同稿先取明确的决定和待办，
// 其次取当前处理阶段，已完成的修改记录不能盖掉新一轮外审。
import { classicJournalX } from '../lib/journalx.js';
import { needHuman } from '../lib/errors.js';
import { B } from '../lib/i18n.js';

const folders = [
  ['newManuRejectList', '拒稿'],
  ['manuscriptModifyPublishList', '需要校样'],
  ['manuscriptModifiedPublishList', '已校样'],
  ['manuscriptModifyRejectEditList', '需要修改'],
  ['newManuDismissedList', '驳回重投', 'dismissed_time'],
  ['newManuList', '新投稿件', 'submission_time'],
  ['handlingManuList'],
  ['manuscriptModifiedRejectEditList', '已经修改'],
];

const invalid = () => new Error(B('未能读取作者稿件列表', 'Could not read the author manuscript list'));

// 文件夹和桌面都有可能跳回登录页。整轮作废，续登后从桌面重读一次。
async function classicRows(ctx, page) {
  async function read(url, name) {
    const r = await ctx.request(url);
    if (r.status === 401 || /\/(?:Login|authorLogOn)\.action(?:;|$)/.test(new URL(r.url).pathname) ||
        /<form\b[^>]*\bid=["']login_form["']/i.test(r.text)) return null;
    if (!r.ok || r.url.split('?')[0] !== url) throw invalid();
    const result = await ctx.extract(name, r.text, url);
    if (!result) throw invalid();
    return result;
  }
  const menu = await read(page.url, 'webPage');
  if (!menu || menu.login) return null;
  if (!menu.journalX) throw invalid();
  const rows = new Map();
  for (const url of menu.folders) {
    const list = await read(url, 'journalXList');
    if (!list) return null;
    for (const row of list) rows.set(row.id || row.title, row);
  }
  return [...rows.values()];
}

async function readClassic(ctx, page) {
  const rows = await classicRows(ctx, page);
  if (rows) return { rows };
  const credId = 'journalx:' + page.site;
  const credential = await ctx.getCred(credId);
  if (!credential || credential.rejected || page.failedLoginAt === credential.savedAt) return { rows: null };
  const manual = () => needHuman(B('请在期刊网站完成登录', 'Finish signing in on the journal site'));
  try {
    const signedIn = await ctx.signIn({
      site: page.site, credId, credential, label: page.journal, url: 'https://' + page.site + '/authorLogOn.action',
      maxAttempts: 1, timeoutMs: 45000, timeoutError: manual, verificationError: manual,
      ready: (w, tab) => w.page?.kind === 'author' && tab.url.split('?')[0] === page.url,
      check: () => true,
    });
    if (!signedIn) return { rows: null };
  } catch (e) {
    if (e.code === 'auth-rejected' || e.code === 'need-human') return { rows: null };
    throw e;
  }
  return { rows: await classicRows(ctx, page), failedLoginAt: credential.savedAt };
}

export async function readJournalX(ctx, page) {
  if (classicJournalX(page)) return readClassic(ctx, page);
  const base = new URL(page.url).origin + '/userInfo/author/';
  const rows = new Map();
  for (const [name, status, sort] of folders) {
    let offset = 0;
    for (;;) {
      const form = new URLSearchParams({ order: 'asc', offset, limit: 10 });
      // 实测 GET 的分页参数直接以 & 接在路径后，只有两个 POST 用 ?sort= 和表单。
      const r = sort ? await ctx.request(base + name + '?sort=' + sort, { form })
        : await ctx.request(base + name + '&' + form);
      if (/text\/html/i.test(r.contentType) || new URL(r.url).pathname === '/login') return { rows: null };
      let data;
      try { data = JSON.parse(r.text); } catch { throw invalid(); }
      if (!r.ok || data?.code !== 200 || !Array.isArray(data.rows) || !Number.isInteger(data.total) ||
          offset + data.rows.length > data.total || (!data.rows.length && offset < data.total)) throw invalid();
      for (const m of data.rows) {
        const manuId = String(m?.manuId ?? '').trim();
        if (!manuId) throw invalid();
        const id = String(m.manuNumber ?? '').trim();
        // 修改、校样页只有任务提交时间，原投稿日期从同稿的正处理记录补。
        const existing = rows.get(manuId);
        if (existing) {
          existing.submitted ||= m.submissionTime;
          existing.id ||= id;
          continue;
        }
        rows.set(manuId, {
          manuId, id,
          title: m.titleCnDisplay?.trim() || m.titleEnDisplay?.trim() || '',
          status: status || m.phaseName?.trim() || '正处理稿件',
          submitted: m.submissionTime,
          url: base + 'manuscriptDetailsView?statusflag=blank&returnbackType=blank&entrance=handlingManuList&manuId=' + encodeURIComponent(manuId) + '&handlingManu=true',
        });
      }
      offset += data.rows.length;
      if (offset >= data.total) break;
    }
  }
  return { rows: [...rows.values()] };
}

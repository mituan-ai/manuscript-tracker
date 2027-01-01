// JournalX3 的修改和校样各有待办与历史两个列表。同稿先取明确的决定和待办，
// 其次取当前处理阶段，已完成的修改记录不能盖掉新一轮外审。
import { classicJournalX, journalX3Page, journalXDiagnosticPath, journalXLogin } from '../lib/journalx.js';
import { needHuman } from '../lib/errors.js';
import { B } from '../lib/i18n.js';
import { pagination, jsonPage } from './pages.js';

// 云版作者端的录用接口确实拼作 acceptedg，和新投拒收分属不同列表。
const decisions = [['acceptedgManuList', '已录用'], ['rejectionManuList', '退稿']];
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

function saveClassicFailure(ctx, site, journalXFailure) {
  return ctx.updateState(st => {
    const page = st.pages?.[site];
    if (!page) return st;
    return { ...st, pages: { ...st.pages, [site]: { ...page, journalXFailure } } };
  });
}

// 文件夹和桌面都有可能跳回登录页。整轮作废，续登后从桌面重读一次。
async function classicRows(ctx, page) {
  async function read(url, name) {
    const r = await ctx.request(url);
    if (r.status === 401) return null;
    const final = new URL(r.url);
    if (/\/(?:Login|authorLogOn)\.action(?:;|$)/.test(final.pathname) ||
        /<form\b[^>]*\bid=["']login_form["']/i.test(r.text)) return null;
    async function fail(reason) {
      const requestPath = journalXDiagnosticPath(new URL(url).pathname);
      const finalPath = journalXDiagnosticPath(final.pathname);
      // 只有识别出桌面，才会继续请求文件夹。文件夹名只取请求中的已知操作名。
      const desktopRecognized = name === 'journalXList';
      const folder = /Author!(\w+)\.action$/.exec(requestPath)?.[1] || null;
      const failure = { reason, requestPath, finalPath, desktopRecognized, folder };
      ctx.log('JournalX ' + JSON.stringify(failure), 'warn');
      await saveClassicFailure(ctx, page.site, failure);
      throw invalid();
    }
    if (!r.ok) throw invalid();
    if (r.url.split('?')[0] !== url) return fail('path-mismatch');
    const result = await ctx.extract(name, r.text, url);
    if (!result) return fail('parse-failed');
    if (name === 'webPage' && !result.login && !result.journalX) return fail('desktop-unrecognized');
    return result;
  }
  const menu = await read(page.url, 'webPage');
  if (!menu || menu.login) return null;
  const rows = new Map();
  for (const url of menu.folders) {
    const list = await read(url, 'journalXList');
    if (!list) return null;
    for (const row of list) rows.set(row.id || row.title, row);
  }
  return [...rows.values()];
}

async function readClassic(ctx, page) {
  if (page.journalXFailure) await saveClassicFailure(ctx, page.site, null);
  const rows = await classicRows(ctx, page);
  if (rows) return { rows };
  const credId = 'journalx:' + page.site;
  const credential = await ctx.getCred(credId);
  if (!credential || credential.rejected || page.failedLoginAt === credential.savedAt) return { rows: null };
  const manual = () => needHuman(B('请在期刊网站完成登录', 'Finish signing in on the journal site'));
  try {
    const signedIn = await ctx.signIn({
      site: page.site, credId, credential, label: page.journal, url: journalXLogin(page.site),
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

async function readFolder(ctx, root, [name, status, sort], supplemental) {
  const base = root + '/userInfo/author/';
  const pages = pagination(invalid);
  const rows = [];
  for (;;) {
    const query = new URLSearchParams({ ...sort && { sort }, order: 'asc', offset: pages.offset, limit: 10 });
    const r = await ctx.request(base + name + '?' + query);
    const target = r.url.split(/[?#]/)[0];
    if (r.status === 401 || target === root + '/login') return null;
    if (/text\/html/i.test(r.contentType)) {
      if (!supplemental) return null;
      throw invalid();
    }
    if (!r.ok || target !== base + name) throw invalid();
    const data = jsonPage(r, invalid);
    if (data?.code !== 200 || !Array.isArray(data.rows)) throw invalid();
    for (const m of data.rows) {
      const manuId = String(m?.manuId ?? '').trim();
      if (!manuId) throw invalid();
      pages.add(manuId);
      rows.push({
        manuId, id: String(m.manuNumber ?? '').trim(),
        title: m.titleCnDisplay?.trim() || m.titleEnDisplay?.trim() || '',
        status: status || m.phaseName?.trim() || '正处理稿件',
        submitted: m.submissionTime,
        url: base + 'manuscriptDetailsView?statusflag=blank&returnbackType=blank&entrance=handlingManuList&manuId=' + encodeURIComponent(manuId) + '&handlingManu=true',
      });
    }
    if (pages.complete(data.total)) return rows;
  }
}

export async function readJournalX(ctx, page) {
  if (classicJournalX(page)) return readClassic(ctx, page);
  const { root } = journalX3Page(new URL(page.url));
  const rows = new Map();
  const conflicts = new Set();
  let warning;
  for (const folder of decisions) {
    try {
      const list = await readFolder(ctx, root, folder, true);
      if (!list) return { rows: null };
      for (const row of list) {
        // 栏内重复已由分页检查拦截。两栏同时出现时整篇留给上次记录，常规行也不能代替决定。
        if (rows.has(row.manuId)) {
          rows.delete(row.manuId);
          conflicts.add(row.manuId);
        } else rows.set(row.manuId, row);
      }
    } catch (e) {
      if (e.code === 'blocked' || e.name === 'AbortError' || ctx.alive?.() === false) throw e;
      warning = B('未能读取已录用和退稿', 'Could not read accepted and rejected manuscripts');
    }
  }
  // 只在补查缺栏时取本刊旧决定。已读到的决定仍优先，待校样也可正常更新。
  const previous = new Map();
  if (warning) {
    for (const it of await ctx.known()) {
      if (it.site === page.site && decisions.some(([, status]) => status === it.status)) previous.set(it.key, it.status);
    }
  }
  for (const folder of folders) {
    const list = await readFolder(ctx, root, folder, false);
    if (!list) return { rows: null };
    for (const row of list) {
      if (conflicts.has(row.manuId)) continue;
      const existing = rows.get(row.manuId);
      if (!existing) {
        const prior = previous.get(`web:${page.site}:${row.manuId}`);
        if (prior && row.status !== '需要校样') row.status = prior;
        rows.set(row.manuId, row);
        continue;
      }
      // 决定优先，保留待校样动作，同稿其他列表补齐稿号、标题和原投稿日期。
      if (existing.status === '已录用' && row.status === '需要校样') existing.status = row.status;
      existing.submitted ||= row.submitted;
      existing.id ||= row.id;
      existing.title ||= row.title;
    }
  }
  if (conflicts.size) warning = B('录用和退稿记录冲突，未更新冲突稿件', 'Conflicting decisions. Affected manuscripts were not updated.');
  return { rows: [...rows.values()], warning };
}

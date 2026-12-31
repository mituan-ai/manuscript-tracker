// JournalX3 的修改和校样各有待办与历史两个列表。同稿先取明确的决定和待办，
// 其次取当前处理阶段，已完成的修改记录不能盖掉新一轮外审。
import { classicJournalX, journalX3Page, journalXLogin } from '../lib/journalx.js';
import { needHuman } from '../lib/errors.js';
import { B } from '../lib/i18n.js';
import { pagination, jsonPage } from './pages.js';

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

// 工作桌面和稿件列表都是 bootstrap-table。跨刊桌面按刊号翻页，稿件按内部编号翻页。
async function readTable(key, readPage) {
  const pages = pagination(invalid);
  const rows = [];
  for (;;) {
    const data = await readPage(pages.offset);
    if (!data) return null;
    if (data.code !== 200 || !Array.isArray(data.rows)) throw invalid();
    for (const row of data.rows) {
      const id = String(row?.[key] ?? '').trim();
      if (!id) throw invalid();
      pages.add(id);
      rows.push(row);
    }
    if (pages.complete(data.total)) return rows;
  }
}

// 工作桌面「处理完成」下的已录用、退稿由服务器分别返回目标页，和新投稿的拒收不同。
// 只用本刊的站内跳转，不跟随跨刊登录，也不执行页面脚本。
async function completedFolders(read) {
  // 桌面 GET 会返回 HTTP 200 但业务报错，按页面配置用 POST 表单，每页 4 刊。
  const journals = await readTable('journalId', offset => read('/userInfo/common/userIndexAuthorManuList?version=' + Date.now(), {
    form: { order: 'asc', offset, limit: 4 },
  }));
  if (!journals) return null;
  const current = journals.filter(j => j.thisJournal === true);
  if (current.length !== 1) throw invalid();
  const { journalId, acceptedCount, rejectionCOunt, processingCompletedTotal } = current[0];
  if (![acceptedCount, rejectionCOunt].every(n => Number.isSafeInteger(n) && n >= 0) ||
      acceptedCount + rejectionCOunt !== processingCompletedTotal) throw invalid();

  const result = [];
  const seen = new Set(['draftList', ...folders.map(([name]) => name)]);
  for (const [type, count, status] of [[13, acceptedCount, '已录用'], [14, rejectionCOunt, '退稿']]) {
    if (!count) continue;
    const nav = await read('/userInfo/common/toAnotherjournal?' + new URLSearchParams({ type, journalId }));
    if (!nav) return null;
    const path = nav.data?.returnUrl;
    if (String(nav.status) !== '1' || typeof path !== 'string' || !/^\/userInfo\/author\/\w+$/.test(path)) throw invalid();
    const html = await read(path, { html: true });
    if (html === null) return null;
    const tables = [...html.matchAll(/\.bootstrapTable\s*\(\s*\{\s*url\s*:\s*GlobalVar\.contextPath\s*\+\s*['"]\/userInfo\/author\/(\w+List)(?:\?(?:sort=(\w+)&)?version=)?['"]/g)];
    if (tables.length !== 1) throw invalid();
    const [, name, sort] = tables[0];
    if (seen.has(name)) throw invalid();
    seen.add(name);
    result.push([name, status, sort, count]);
  }
  return result;
}

export async function readJournalX(ctx, page) {
  if (classicJournalX(page)) return readClassic(ctx, page);
  const { root } = journalX3Page(new URL(page.url));
  const author = '/userInfo/author/';
  async function read(path, { html, form } = {}) {
    const url = root + path;
    const r = await ctx.request(url, { form });
    const target = r.url.split(/[?#]/)[0];
    if (r.status === 401 || target === root + '/login') return null;
    if (!r.ok) throw invalid();
    if (!html && /text\/html/i.test(r.contentType)) {
      // 补查接口不存在时也可能返回首页，只有常规列表沿用 HTML 判过期。
      const route = path.split('?')[0];
      if (folders.some(([name]) => route === author + name)) return null;
      throw invalid();
    }
    if (target !== url.split('?')[0]) throw invalid();
    if (html) return r.text;
    const data = jsonPage(r, invalid);
    if (!data) throw invalid();
    return data;
  }

  const rows = new Map();
  async function readFolder([name, status, sort, count]) {
    const list = await readTable('manuId', offset => {
      const query = new URLSearchParams({ ...sort && { sort }, order: 'asc', offset, limit: 10 });
      return read(author + name + '?' + query);
    });
    if (!list) return false;
    if (count != null && count !== list.length) throw invalid();
    for (const m of list) {
      const manuId = String(m.manuId).trim();
      const id = String(m.manuNumber ?? '').trim();
      const title = m.titleCnDisplay?.trim() || m.titleEnDisplay?.trim() || '';
      // 决定优先，同稿其他列表可以补齐稿号、标题和原投稿日期。
      const existing = rows.get(manuId);
      if (existing) {
        if (existing.status === '已录用' && status === '需要校样') existing.status = status;
        existing.submitted ||= m.submissionTime;
        existing.id ||= id;
        existing.title ||= title;
        continue;
      }
      rows.set(manuId, {
        manuId, id, title,
        status: status || m.phaseName?.trim() || '正处理稿件',
        submitted: m.submissionTime,
        url: root + author + 'manuscriptDetailsView?statusflag=blank&returnbackType=blank&entrance=handlingManuList&manuId=' + encodeURIComponent(manuId) + '&handlingManu=true',
      });
    }
    return true;
  }

  // 有些部署没有可用的工作桌面。补查不完整时丢弃这部分结果，常规文件夹仍照常读取。
  let warning;
  try {
    const completed = await completedFolders(read);
    if (!completed) return { rows: null };
    for (const folder of completed) if (!await readFolder(folder)) return { rows: null };
  } catch (e) {
    if (e.code === 'blocked' || e.name === 'AbortError' || ctx.alive?.() === false) throw e;
    rows.clear();
    warning = B('未能读取已录用和退稿', 'Could not read accepted and rejected manuscripts');
  }
  for (const folder of folders) if (!await readFolder(folder)) return { rows: null };
  return { rows: [...rows.values()], warning };
}

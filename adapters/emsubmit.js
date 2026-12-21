// Submit your manuscript 的列表接口跨期刊，期刊代码只决定登录和打开哪个入口。
import { EM_CORE, EM_SUBMIT, EM_ID, emJournal, emJournalCode, SESSION_SITES, platformOrigins } from '../lib/hosts.js';
import { needCredential, needHuman } from '../lib/errors.js';
import { parseDate } from '../lib/normalize.js';
import { B } from '../lib/i18n.js';

const API = EM_CORE + '/core/v1/user/';
const dashboard = ({ journal }) => EM_SUBMIT + '/' + (emJournalCode(journal) || 'FOODCHEM') + '/submissions';
const headers = { Accept: 'application/json' };
const text = (s) => typeof s === 'string' ? s.trim() : '';
const date = (v) => typeof v === 'number' || typeof v === 'string' ? parseDate(v) : null;
const value = (v) => text(v) || text(v?.text) || text(v?.value);

function json(body) {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

// 直到 session 确认已登录才自动连接或确认手动登录。账号资料不写入平台状态。
export async function emSignedIn(request, journal) {
  if (!emJournalCode(journal)) return false;
  const r = await request(API + 'session/' + journal, { headers });
  if (!r.ok) return false;
  const id = json(r.text)?.userId;
  return !!text(id) || Number.isInteger(id) && id > 0;
}

// 正式稿的字段尚待实测。诊断只记字段名，不记内容、稿号或作者。
const fields = (obj) => obj && typeof obj === 'object'
  ? Object.keys(obj).filter((k) => /^[a-z][a-z0-9_]{0,39}$/i.test(k)).slice(0, 32).join(',') : '';

export function parseSubmissions(data, log) {
  const items = [];
  const warned = new Set();
  function warn(row) {
    const shape = '[' + fields(row) + '] metadata=[' + fields(row?.metadata) + ']';
    if (warned.has(shape)) return;
    warned.add(shape);
    log('Submit your manuscript ' + shape, 'warn');
  }
  if (!Array.isArray(data)) {
    warn(data);
    return items;
  }
  for (const row of data) {
    if (text(row?.status).toUpperCase() === 'INIT') continue;
    if (!row || !Object.hasOwn(row, 'submittedTime')) {
      warn(row);
      continue;
    }
    if (!row.submittedTime || typeof row.submittedTime === 'string' && !row.submittedTime.trim()) continue;
    const meta = row.metadata;
    const title = [meta?.title, meta?.manuscriptTitle, meta?.articleTitle, meta?.fullTitle, meta?.article?.title, meta?.manuscript?.title]
      .map(value).find(Boolean) || '';
    // 只认稿号格式，避免把其他系统的内部 ID 当成 EM 稿号。
    const number = [row, meta, row.em, meta?.manuscript].flatMap((o) => Object.values(o || {}))
      .map(text).find((v) => /^[a-z0-9][\w-]*-[a-z]-\d{2,4}-\d+(?:\.?R\d+)?$/i.test(v));
    const id = text(row.id) || number;
    const journal = emJournalCode(row.journal);
    const venue = text(row.journalTitle);
    const status = value(row.emStatus) || text(row.status);
    const submittedAt = date(row.submittedTime);
    const updatedAt = date(row.emUpdatedTime) || date(row.updatedTime);
    if (!id || !journal || !status || !submittedAt) {
      warn(row);
      continue;
    }
    if (!number || !title || !venue || !updatedAt) warn(row);
    // UUID 不随分配稿号而改变，避免下一次查询把同一篇当作新稿。
    items.push({ platform: 'emsubmit', key: 'emsubmit:' + id, manuscriptId: number || id,
      title, venue, status, submittedAt, updatedAt, url: dashboard({ journal }) });
  }
  return items;
}

async function read(ctx) {
  const r = await ctx.request(API + 'submissions', { headers });
  if (r.status === 401 || r.status === 403 || r.url?.startsWith(EM_ID + '/')) return null;
  if (!r.ok) throw new Error('Submit your manuscript HTTP ' + r.status);
  return { items: parseSubmissions(json(r.text), ctx.log) };
}

export default {
  id: 'emsubmit',
  label: B('Elsevier 新版投稿', 'Elsevier Submit your manuscript'),
  credIds: ['emsubmit'],
  openUrlFor: dashboard,
  async enabled(ctx) {
    return !!(await ctx.getState()).connected;
  },
  async run(ctx) {
    if (!(await chrome.permissions.contains({ origins: platformOrigins('emsubmit') })))
      throw needCredential(B('请允许访问 Elsevier 新版投稿和登录网站', 'Allow access to the Elsevier submission and sign-in sites'));
    const result = await read(ctx);
    if (result) return result;

    const url = dashboard(await ctx.getState());
    const journal = emJournal(url);
    let redirected = false;
    const page = await ctx.signIn({
      credId: 'emsubmit', url, label: 'Elsevier', maxAttempts: 1,
      ready: (_, tab) => SESSION_SITES.emsubmit.pages.test(tab.url),
      atLogin: (tab) => tab.status === 'complete' && tab.url?.startsWith(EM_ID + '/'),
      check: async (w) => {
        // 匿名也能停在 React 外壳。先让看板续登，仍未登录时走网站的 Sign in 入口一次。
        const result = await read(ctx);
        if (result) return result;
        if (redirected) return 'login';
        redirected = true;
        const query = new URLSearchParams({ provider: 'ELSEVIER', journalAcronym: journal, redirectUrl: EM_SUBMIT + '/' + journal + '/login-callback' });
        await chrome.tabs.update(w.tabId, { url: EM_ID + '/?' + query });
        return null;
      },
    });
    if (!page) throw needHuman(B('请登录 Elsevier 新版投稿服务', 'Sign in to Elsevier Submit your manuscript'));
    return page;
  },
};

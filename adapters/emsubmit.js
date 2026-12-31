// Submit your manuscript 的看板先核验本刊会话，再从同一份列表中分出本刊和其他期刊。
import { textField as text } from './pages.js';
import { sessionAdapter } from './session.js';
import { EM_CORE, EM_SUBMIT, EM_ID, emJournal, emJournalCode, SESSION_SITES } from '../lib/hosts.js';
import { requireWorkerTab, SIGN_IN_FAILED } from '../lib/worker.js';
import { needHuman } from '../lib/errors.js';
import { parseDate, resolveItems } from '../lib/normalize.js';
import { isActive } from '../lib/view.js';
import { B } from '../lib/i18n.js';

const API = EM_CORE + '/core/v1/user/';
const dashboard = ({ journal }) => EM_SUBMIT + '/' + (emJournalCode(journal) || 'FOODCHEM') + '/submissions';
const headers = { Accept: 'application/json' };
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

// 正式稿可能没有稿号。诊断只记字段名，不记内容、稿号或作者。
const fields = (obj) => obj && typeof obj === 'object'
  ? Object.keys(obj).filter((k) => /^[a-z][a-z0-9_]{0,39}$/i.test(k)).slice(0, 32).join(',') : '';

export function parseSubmissions(data, log, stats = {}) {
  const items = [];
  const warned = new Set();
  const count = (reason) => { stats[reason] = (stats[reason] || 0) + 1; };
  function warn(row) {
    const shape = '[' + fields(row) + '] metadata=[' + fields(row?.metadata) + ']';
    if (warned.has(shape)) return;
    warned.add(shape);
    log('Submit your manuscript ' + shape, 'warn');
  }
  if (!Array.isArray(data)) {
    count('invalidList');
    warn(data);
    return items;
  }
  for (const row of data) {
    if (text(row?.status).toUpperCase() === 'INIT') {
      count('init');
      continue;
    }
    if (!row || !Object.hasOwn(row, 'submittedTime')) {
      count('missingSubmittedTime');
      warn(row);
      continue;
    }
    if (!row.submittedTime || typeof row.submittedTime === 'string' && !row.submittedTime.trim()) {
      count('emptySubmittedTime');
      continue;
    }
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
      // 同一行有多处问题时只记第一处，跳过原因的条数之和与跳过数相等。
      count(!id ? 'missingId' : !journal ? 'invalidJournal' : !status ? 'missingStatus' : 'invalidSubmittedTime');
      warn(row);
      continue;
    }
    if (!title || !venue || !updatedAt) warn(row);
    // UUID 不随分配稿号而改变，避免下一次查询把同一篇当作新稿。
    items.push({ platform: 'emsubmit', key: 'emsubmit:' + id, manuscriptId: number || '',
      title, venue, status, submittedAt, updatedAt, url: dashboard({ journal }) });
  }
  return items;
}

async function readList(ctx) {
  const r = await ctx.request(API + 'submissions', { headers });
  if (r.status === 401 || r.status === 403 || r.url?.startsWith(EM_ID + '/')) return null;
  if (!r.ok) throw new Error('Submit your manuscript HTTP ' + r.status);
  const data = json(r.text);
  const reasons = {};
  const items = parseSubmissions(data, ctx.log, reasons);
  const drafts = (reasons.init || 0) + (reasons.emptySubmittedTime || 0);
  const total = Array.isArray(data) ? data.length : null;
  const skipped = total === null ? '?' : total - drafts - items.length;
  const stats = `total=${total ?? '?'} drafts=${drafts} skipped=${skipped} parsed=${items.length}`;
  const details = Object.entries(reasons).map(([reason, n]) => `${reason}=${n}`).join(' ');
  await ctx.log(`Submit your manuscript ${stats} ${details}`.trim());
  return items;
}

async function read(ctx) {
  const items = await readList(ctx);
  if (!items) return null;
  const known = await ctx.known?.() || [];
  const seen = new Set(items.map((it) => it.key));
  if (known.every((it) => seen.has(it.key))) return { items };
  const previous = resolveItems(Object.fromEntries(known.map((it) => [it.key, it])));
  const missing = previous.filter((it) => isActive(it) && !seen.has(it.key));
  if (!missing.length) return { items };

  // 只重试一次跨刊列表，不假设切换期刊能改变服务端范围。补读失败也保留已读结果。
  const journal = missing.map((it) => emJournal(it.url)).find(Boolean);
  if (journal && await emSignedIn(ctx.request, journal).catch(() => false)) {
    const retry = await readList(ctx).catch(() => null);
    // 同一批次的重复、冲突行仍交给后台 snapshot 统一处理。
    if (retry) items.push(...retry.filter((it) => !seen.has(it.key)));
  }
  const returned = new Set(items.map((it) => it.key));
  const n = missing.filter((it) => !returned.has(it.key)).length;
  if (!n) return { items };
  return { items, warnings: [B(`有 ${n} 篇在投稿件未查到，已保留上次记录，请确认登录的是投稿账号`,
    `${n} active submission${n === 1 ? ' was' : 's were'} not returned. Previous records kept. Check your submission account.`)] };
}

export default sessionAdapter({
  id: 'emsubmit',
  label: B('Elsevier 新版投稿', 'Elsevier Submit your manuscript'),
  credIds: ['emsubmit'],
  openUrlFor: dashboard,
  access: B('请允许访问 Elsevier 新版投稿和登录网站', 'Allow access to the Elsevier submission and sign-in sites'),
  async run(ctx) {
    const result = await read(ctx);
    if (result) return result;

    const url = dashboard(await ctx.getState());
    const journal = emJournal(url);
    const home = EM_SUBMIT + '/' + journal;
    let redirected = false;
    const page = await ctx.signIn({
      credId: 'emsubmit', url, label: 'Elsevier', maxAttempts: 1,
      ready: (_, tab) => {
        // 会话过期时，看板可能自行跳回本刊首页。只在续登标签页中检查这个落点。
        const address = tab.url?.split(/[?#]/, 1)[0];
        return SESSION_SITES.emsubmit.pages.test(tab.url) || address === home || address === home + '/';
      },
      atLogin: (tab) => tab.status === 'complete' && tab.url?.startsWith(EM_ID + '/'),
      check: async (w) => {
        // 匿名也能停在 React 外壳。先让看板续登，仍未登录时走网站的 Sign in 入口一次。
        const result = await read(ctx);
        if (result) return result;
        if (redirected) return SIGN_IN_FAILED;
        redirected = true;
        const query = new URLSearchParams({ provider: 'ELSEVIER', journalAcronym: journal, redirectUrl: EM_SUBMIT + '/' + journal + '/login-callback' });
        try {
          await chrome.tabs.update(w.tabId, { url: EM_ID + '/?' + query });
        } catch (e) {
          await requireWorkerTab(w);
          throw e;
        }
        return null;
      },
    });
    if (!page) throw needHuman(B('请登录 Elsevier 新版投稿服务', 'Sign in to Elsevier Submit your manuscript'));
    return page;
  },
});

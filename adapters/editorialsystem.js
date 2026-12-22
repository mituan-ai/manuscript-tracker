// Editorial System 账号跨刊通用，每本期刊的作者看板、稿号和稿件链接各自独立。
import { EDITORIAL_SYSTEM, esHome, esJournalCode, esJournal, requireAccess } from '../lib/hosts.js';
import { authRejected, needHuman, parseError } from '../lib/errors.js';
import { throwIfDown } from '../lib/http.js';
import { fetchViaTab, SIGN_IN_FAILED } from '../lib/worker.js';
import { B } from '../lib/i18n.js';

const id = 'editorialsystem';
const label = 'Editorial System';
const journals = (state) => Object.keys(state.sites || {}).filter(esJournalCode);
const verify = () => needHuman(B('请在 Editorial System 完成人机验证', 'Complete verification on Editorial System'));

async function read(ctx, url, tabId) {
  const response = await ctx.request(tabId ? () => fetchViaTab(tabId, url) : url, { allowDown: true }).catch((e) => {
    if (e.code === 'blocked') throw verify();
    throw e;
  });
  const { text, status } = response;
  if (status === 401) return null;
  throwIfDown(response, label);
  const page = await ctx.extract('editorialSystemPage', text, response.url);
  if (page.kind === 'verification') throw verify();
  if (page.kind === 'login' && esJournal(response.url) === esJournal(url)) return null;
  if (status >= 400) throw parseError(B('无法读取 Editorial System（HTTP ' + status + '）', 'Could not read Editorial System (HTTP ' + status + ')'));
  if (url === response.url && ['list', 'dashboard'].includes(page.kind)) return page;
  const outline = page.outline || await ctx.extract('failureOutline', text);
  await ctx.setState({ failure: { at: Date.now(), reason: page.kind, outline } });
  if (page.kind === 'fields') {
    const names = page.missing.join(', ');
    throw parseError(B('Editorial System 稿件缺少字段 ' + names, 'Missing Editorial System fields ' + names));
  }
  throw parseError(B('未认出 Editorial System 作者页面', 'Unrecognised Editorial System author page'));
}

async function submissions(ctx, code, tabId) {
  const home = esHome(code);
  const board = await read(ctx, home + 'dashboard/', tabId);
  if (!board) return null;
  const items = [];
  const incomplete = () => parseError(B('Editorial System 稿件列表不完整', 'Incomplete Editorial System manuscript list'));
  for (const queue of board.queues) {
    const urls = new Set([queue.url]);
    const rows = new Map();
    for (const url of urls) {
      const page = await read(ctx, url, tabId);
      if (!page) return null;
      if (page.count > queue.count) throw incomplete();
      for (const next of page.links) urls.add(next);
      for (const row of page.rows) {
        const seen = rows.get(row.manuscriptId);
        if (seen && seen.status !== row.status) throw incomplete();
        rows.set(row.manuscriptId, row);
      }
    }
    // 每个栏目独立核对，重复页不能补足缺少的稿件。
    if (rows.size !== queue.count) throw incomplete();
    for (const row of rows.values()) items.push({
      ...row, platform: id, site: code, venue: code.toUpperCase(), key: id + ':' + code + ':' + row.manuscriptId,
    });
  }
  return items;
}

async function query(ctx, code) {
  const result = await submissions(ctx, code) || await ctx.signIn({
    credId: id, site: code, label, url: esHome(code), maxAttempts: 1,
    ready(w) {
      if (w.page?.kind === 'rejected' && w.attempts) throw authRejected();
      if (['missing-form', 'rejected'].includes(w.page?.kind))
        throw parseError(B('未认出 Editorial System 登录表单', 'Unrecognised Editorial System sign-in form'));
      return w.page?.kind === 'signed-in' && esJournal(w.page.url) === code;
    },
    async check(w) {
      try {
        return await submissions(ctx, code, w.tabId) || SIGN_IN_FAILED;
      } catch (e) {
        if (e.code === 'need-human') e.keep = true;
        throw e;
      }
    },
  });
  if (!result) throw needHuman(B('请登录一次 Editorial System', 'Sign in to Editorial System once'));
  return result;
}

export default {
  id, label, credIds: [id],
  openUrlFor(state) {
    const code = journals(state)[0];
    return code ? esHome(code) : EDITORIAL_SYSTEM + '/';
  },
  async enabled(ctx) {
    const state = await ctx.getState();
    return !!state.connected && journals(state).length > 0;
  },
  async run(ctx) {
    await requireAccess(id, B('请允许访问 Editorial System', 'Allow access to Editorial System'));
    const state = await ctx.getState();
    const items = [], warnings = [];
    const ok = [];
    let failure;
    for (const code of journals(state)) {
      try {
        items.push(...await query(ctx, code));
        ok.push(code);
      } catch (e) {
        // 登录被拒或需要验证时停止，不能再用同一个账号尝试下一本刊。
        if (e.code !== 'parse-error') throw e;
        warnings.push(e.message);
        failure = e;
      }
    }
    if (!ok.length && failure) throw failure;
    await ctx.updateState((cur) => {
      const sites = { ...cur.sites };
      for (const code of ok) sites[code] = { journal: code.toUpperCase(), okAt: Date.now() };
      return { ...cur, sites, failure: failure ? cur.failure : null };
    });
    return failure ? { items, warnings } : { items };
  },
};

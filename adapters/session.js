import { requireAccess, SESSION_SITES } from '../lib/hosts.js';
import { authRejected, needHuman, parseError } from '../lib/errors.js';
import { B, prefixB } from '../lib/i18n.js';
import { SIGN_IN_FAILED } from '../lib/worker.js';

// 连接开关、期刊规则和权限与弹窗共用登记表。各站仅处理已授权后的查询。
export function sessionAdapter({ id, label = SESSION_SITES[id].name, access, run, ...options }) {
  const { validJournal } = SESSION_SITES[id];
  const permission = access || B('请允许访问 ' + label, 'Allow access to ' + label);
  return {
    id, label, ...options,
    async enabled(ctx) {
      const state = await ctx.getState();
      return !!state.connected && (!validJournal || Object.keys(state.sites || {}).some(validJournal));
    },
    async run(ctx) {
      await requireAccess(id, permission);
      return run.call(this, ctx);
    },
  };
}

// AME 和 SciCloud 共用账号。单刊过期时保留其他刊的结果，账号被拒或需要本人接手标签页时停下。
export async function queryJournals(ctx, id, query, label = code => code) {
  const state = await ctx.getState();
  const items = [], checked = {}, warnings = [], expired = [];
  let failure;
  for (const code of Object.keys(state.sites || {}).filter(SESSION_SITES[id].validJournal)) {
    try {
      const result = await query(code, state.sites[code]);
      items.push(...result.items);
      checked[code] = { ...result.site, okAt: Date.now() };
    } catch (e) {
      if (e.tabId || !['need-human', 'parse-error'].includes(e.code)) throw e;
      e.message = prefixB(label(code), e.message);
      warnings.push(e.message);
      if (e.code === 'need-human') expired.push(code);
      if (!failure || e.code === 'need-human') failure = e;
    }
  }
  await ctx.updateState(cur => ({ ...cur, sites: { ...cur.sites, ...checked }, expired }));
  if (failure && !Object.keys(checked).length) throw failure;
  return failure ? { items, warnings } : { items };
}

// 页面脚本上报登录后，仍须从该标签页重读完整列表。只有实际提交过的密码才可能被拒。
export async function readWithLoginTab(ctx, { credId, url, site, formName }, read) {
  const { name: label, pages, journalFromPage } = SESSION_SITES[credId];
  const result = await read() || await ctx.signIn({
    credId, url, site, label, maxAttempts: 1,
    ready(w) {
      const page = w.page;
      if (page?.kind === 'rejected' && w.attempts) throw authRejected();
      if (page?.kind === 'missing-form' || page?.kind === 'rejected') {
        const name = formName || label;
        throw parseError(B('未认出 ' + name + ' 登录表单', 'Unrecognised ' + name + ' sign-in form'));
      }
      return page?.kind === 'signed-in' && (site ? journalFromPage(page.url) === site : pages.test(page.url));
    },
    async check(w) {
      try {
        return await read(w.tabId) || SIGN_IN_FAILED;
      } catch (e) {
        if (e.code === 'need-human') e.keep = true;
        throw e;
      }
    },
  });
  if (!result) throw needHuman(B('请登录一次 ' + label, 'Sign in to ' + label + ' once'));
  return result;
}

// OJS 与 HotCRP 按刊或会议隔离账号。各自校验登录表单，不带密码跟随重定向，重读列表才算成功。
export async function readWithLoginForm(ctx, page, credId, read, prepare) {
  const rows = await read();
  if (rows) return { rows };
  const cred = await ctx.getCred(credId);
  if (!cred || page.failedLoginAt === cred.savedAt) return { rows: null };
  const login = await prepare(cred);
  if (!login || (ctx.alive && !ctx.alive())) return { rows: null };
  await ctx.request(login.url, { redirect: 'manual', form: login.form });
  const retry = await read();
  return { rows: retry, failedLoginAt: retry ? null : cred.savedAt };
}

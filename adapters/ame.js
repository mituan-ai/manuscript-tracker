// AME 统一登录，各刊的 OJS 会话和稿件列表各自独立。
import { ameJournal, ameJournalCode, ameLoginJournal, requireAccess } from '../lib/hosts.js';
import { needHuman, parseError } from '../lib/errors.js';
import { B, prefixB } from '../lib/i18n.js';
import { ameSubmittedAt } from '../lib/normalize.js';
import { readOjs2Lists } from './ojs.js';
import { SIGN_IN_FAILED } from '../lib/worker.js';

const id = 'ame';
const journals = (state) => Object.keys(state.sites || {}).filter(ameJournalCode);
const author = (code) => 'https://' + code + '.amegroups.org/author';
const invalid = () => parseError(B('未能读全 AME 稿件列表', 'Could not read the full AME manuscript list'));

async function submissions(ctx, code) {
  const active = author(code);
  const result = await readOjs2Lists(ctx, [active, active + '/index/completed'], {
    extractor: 'amePage', invalid, options: { redirect: 'manual' },
    // 会话过期时会跨站跳转，交给浏览器走单点登录。
    expired: (r) => [0, 302, 401].includes(r.status),
  });
  if (!result) return null;
  const journal = result.journal || code.toUpperCase();
  const items = result.rows.map(({ id: manuscriptId, title, status, submitted, url }) => ({
    key: id + ':' + code + ':' + manuscriptId, platform: id, site: code, venue: journal, url,
    manuscriptId, title, status, submittedAt: ameSubmittedAt(submitted, manuscriptId),
  }));
  return { journal, items };
}

async function query(ctx, code) {
  const result = await submissions(ctx, code) || await ctx.signIn({
    credId: id, site: code, label: 'AME', url: author(code), maxAttempts: 1,
    atLogin: (tab) => !!ameLoginJournal(tab.url),
    ready(w, tab) {
      if (w.page?.kind === 'missing-form') throw parseError(B('未认出 AME 登录表单', 'Unrecognised AME sign-in form'));
      return ameJournal(tab.url) === code;
    },
    // 归档页中途过期也从头重读，避免混入前一次会话的稿件。
    check: async () => await submissions(ctx, code) || SIGN_IN_FAILED,
  });
  if (!result) throw needHuman(B('请登录一次 AME', 'Sign in to AME once'));
  return result;
}

export default {
  id, label: 'AME', credIds: [id],
  openUrlFor(state) {
    const codes = journals(state);
    const code = codes.find((c) => state.expired?.includes(c)) || codes[0];
    return code && author(code);
  },
  async enabled(ctx) {
    const state = await ctx.getState();
    return !!state.connected && journals(state).length > 0;
  },
  async run(ctx) {
    await requireAccess(id, B('请允许访问 AME', 'Allow access to AME'));
    const items = [], checked = {}, warnings = [], expired = [];
    let failure;
    for (const code of journals(await ctx.getState())) {
      try {
        const result = await query(ctx, code);
        items.push(...result.items);
        checked[code] = { journal: result.journal, okAt: Date.now() };
      } catch (e) {
        // 账号被拒或需要本人验证时不再尝试下一刊。
        if (e.tabId || !['need-human', 'parse-error'].includes(e.code)) throw e;
        e.message = prefixB(code.toUpperCase(), e.message);
        warnings.push(e.message);
        if (e.code === 'need-human') expired.push(code);
        if (!failure || e.code === 'need-human') failure = e;
      }
    }
    await ctx.updateState((cur) => ({ ...cur, sites: { ...cur.sites, ...checked }, expired }));
    if (failure && !Object.keys(checked).length) throw failure;
    return failure ? { items, warnings } : { items };
  },
};

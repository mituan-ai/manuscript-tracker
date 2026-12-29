import { SCICLOUD, sciJournalCode, requireAccess } from '../lib/hosts.js';
import { assertCredentialOrigin, formWith } from '../lib/http.js';
import { needHuman, parseError } from '../lib/errors.js';
import { B, prefixB } from '../lib/i18n.js';

const id = 'scicloud';
const journals = (state) => Object.keys(state.sites || {}).filter(sciJournalCode);
const home = (code) => SCICLOUD + '/' + code;
const directory = SCICLOUD + '/Portal/main/journals';
const expired = () => needHuman(B('请登录 SciCloud 并完成验证', 'Sign in to SciCloud and complete verification'));
const invalid = () => parseError(B('未能读全 SciCloud 稿件列表', 'Could not read the full SciCloud manuscript list'));

// 不跟随降级到 HTTP 的 302。菜单跳转表示过期，文件夹跳转表示空夹。
async function read(ctx, url, form) {
  const res = await ctx.request(url, { redirect: 'manual', form });
  if (res.status === 0 || res.status === 302) return { kind: 'redirect' };
  if (res.status === 401 || (res.url !== url && /\/login\/index(?:[?#]|$)/.test(res.url))) return { kind: 'login' };
  if (!res.ok) throw invalid();
  const page = await ctx.extract('sciCloudPage', res.text, url);
  if (page.kind === 'verification') throw expired();
  if (page.kind !== 'login' && /\/author\/newSubmission(?:[?#]|$)/.test(res.url)) return { kind: 'redirect' };
  return page;
}

async function query(ctx, code, venue, retry = true) {
  async function renew() {
    const cred = retry && await ctx.getCred(id);
    if (!cred) throw expired();
    const page = await read(ctx, home(code) + '/login/index');
    if (!page.valid) throw parseError(B('未认出 SciCloud 登录表单', 'Unrecognised SciCloud sign-in form'));
    const auth = home(code) + '/webAuth';
    assertCredentialOrigin(id, auth);
    const result = await read(ctx, auth, { name: cred.username, password: cred.password, locale: 'zh-CN' });
    if (result.kind === 'login') throw expired();
    return query(ctx, code, venue, false);
  }

  const base = home(code) + '/author/';
  const menu = await read(ctx, base + 'authorLeftNavi');
  if (menu.kind === 'redirect' || menu.kind === 'login') return renew();
  if (menu.kind !== 'menu') throw invalid();
  const items = [];
  for (const { name, section, count } of menu.folders) {
    const url = base + name;
    const rows = new Map();
    let form, drafts = 0;
    for (let n = 1; rows.size + drafts < count; n++) {
      const page = await read(ctx, url, form);
      if (page.kind === 'login') return renew();
      if (page.kind === 'redirect') break;
      if (page.kind !== 'list') throw invalid();
      const before = rows.size;
      for (const row of page.rows) rows.set(row.manuscriptId, row);
      // 整页草稿没有新稿号。仅在表单确认是请求的这一页时，把草稿计入翻页进度。
      if (rows.size === before && !(page.drafts && page.fields.some(([k, v]) => k === 'pageNo' && +v === n))) break;
      drafts += page.drafts;
      form = formWith(page.fields, { pageNo: n + 1 });
    }
    for (const row of rows.values()) items.push({
      ...row, key: id + ':' + code + ':' + row.manuscriptId, platform: id, site: code, venue, url, section, status: row.status || section,
    });
  }
  return items;
}

export default {
  id, label: 'SciCloud', credIds: [id],
  async journalName(ctx, code) {
    try {
      const res = await ctx.request(directory, { redirect: 'manual' });
      if (res.ok) return await ctx.extract('sciCloudJournal', res.text, home(code)) || code;
    } catch { /* 目录不可用时仍可连接本刊。 */ }
    return code;
  },
  openUrlFor(state) {
    const codes = journals(state);
    const pending = codes.find((code) => state.expired?.includes(code));
    if (pending) return home(pending) + '/login/index';
    return codes.length ? home(codes[0]) + '/author/newSubmission' : directory;
  },
  async enabled(ctx) {
    const state = await ctx.getState();
    return !!state.connected && journals(state).length > 0;
  },
  async run(ctx) {
    await requireAccess(id, B('请允许访问 SciCloud', 'Allow access to SciCloud'));
    const items = [], checked = {}, warnings = [], pending = [];
    let failure;
    const state = await ctx.getState();
    for (const code of journals(state)) {
      try {
        items.push(...await query(ctx, code, state.sites[code].journal || code));
        checked[code] = { ...state.sites[code], okAt: Date.now() };
      } catch (e) {
        if (!['need-human', 'parse-error'].includes(e.code)) throw e;
        e.message = prefixB(code, e.message);
        warnings.push(e.message);
        if (e.code === 'need-human') pending.push(code);
        if (!failure || e.code === 'need-human') failure = e;
      }
    }
    await ctx.updateState((cur) => ({ ...cur, sites: { ...cur.sites, ...checked }, expired: pending }));
    if (failure && !Object.keys(checked).length) throw failure;
    return failure ? { items, warnings } : { items };
  },
};

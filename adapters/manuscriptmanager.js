import { sessionAdapter, queryJournals } from './session.js';
import { mmPage } from '../lib/hosts.js';
import { assertCredentialOrigin, throwIfDown } from '../lib/http.js';
import { needHuman, parseError } from '../lib/errors.js';
import { parseDate } from '../lib/normalize.js';
import { B } from '../lib/i18n.js';

const id = 'manuscriptmanager';
const expired = () => needHuman(B('请在期刊网站登录一次 ManuscriptManager', 'Sign in to ManuscriptManager on the journal site.'));
const invalid = () => parseError(B('未能读全 ManuscriptManager 稿件列表', 'Could not read the complete ManuscriptManager list.'));
const invalidLogin = () => parseError(B('未能读取 ManuscriptManager 登录结果', 'Could not read the ManuscriptManager sign-in result.'));

async function dashboard(ctx, url) {
  // 过期会重定向到 HTTP 登录页。manual 在浏览器里只返回状态 0，不跟随降级跳转。
  const r = await ctx.request(url, { redirect: 'manual' });
  if ([0, 301, 302, 303, 401].includes(r.status) || /\/login\.php(?:[?#]|$)/.test(r.url)) return null;
  return readList(ctx, r);
}

async function readList(ctx, r) {
  if (r.status !== 200 || !/<table\b[^>]*\bid=["']submissions-list["'][^>]*>.*?<\/tbody>\s*(?:<tfoot>.*?<\/tfoot>\s*)?<\/table>/is.test(r.text)) throw invalid();
  const list = await ctx.extract('mmList', r.text);
  if (!list) throw invalid();
  return list;
}

async function renew(ctx, code, entry) {
  const credId = id + ':' + code;
  const cred = await ctx.getCred(credId);
  if (!cred) throw expired();
  const stamp = credId + '@' + cred.savedAt;
  if ((await ctx.getState()).rejected?.[code] === stamp) throw expired();
  const login = await ctx.request(entry);
  const page = mmPage(login.url);
  if (page?.code !== code || page.page !== 'login' || login.status !== 200) throw expired();
  const fields = await ctx.extract('mmLogin', login.text);
  if (!fields) throw invalidLogin();
  const { dbName, debug, router, journal } = fields;
  const form = new FormData();
  for (const [key, value] of Object.entries({ email: cred.username, password: cred.password,
    dbName, 'context[dbName]': dbName, debug, 'context[debug]': debug, 0: router, 'routers[0]': router })) form.set(key, value);
  if (!ctx.alive()) throw expired();
  const url = new URL('router.php/login/auth', login.url).href;
  assertCredentialOrigin(credId, url);
  const auth = await ctx.request(url, { form, redirect: 'manual', allowDown: true });
  async function reject() {
    await ctx.updateState(st => ({ ...st, rejected: { ...st.rejected, [code]: stamp } }));
    throw expired();
  }
  if (auth.status === 429) return reject();
  throwIfDown(auth, 'ManuscriptManager');
  let result;
  try {
    result = JSON.parse(auth.text);
  } catch {
    throw invalidLogin();
  }
  if (![200, 401, 403].includes(auth.status)) throw invalidLogin();
  if (result?.rateLimited === true || result?.isAuthorized === false) return reject();
  if (auth.status !== 200 || result?.isAuthorized !== true) throw invalidLogin();
  const role = await ctx.request(new URL('role.php', login.url).href, { redirect: 'manual' });
  const author = role.status === 200 && await ctx.extract('mmAuthor', role.text);
  if (!author || !/^redirect\.php\?option=role&paramScreen=[^&]+$/.test(author)) throw invalidLogin();
  const dash = await ctx.request(new URL(author, login.url).href);
  const final = mmPage(dash.url);
  if (final?.code !== code || final.page !== 'authordash2') throw expired();
  return { version: final.version, journal, list: await readList(ctx, dash) };
}

// data-submission-id 每次请求都变。没有稿号时用标题和日期的摘要，避免长标题超过备份键长度。
async function fallbackKey(title, submitted) {
  const bytes = new TextEncoder().encode(title + '\n' + submitted);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return 'title:' + Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, '0')).join('');
}

async function readJournal(ctx, code, site) {
  const origin = 'https://' + code + '.manuscriptmanager.net';
  const entry = origin + '/' + code;
  let { version, journal } = site;
  let list = await dashboard(ctx, origin + '/sLib/' + version + '/authordash2.php');
  if (!list) ({ version, journal, list } = await renew(ctx, code, entry));
  journal = list.journal || journal || code;
  const items = [];
  const seen = new Set();
  for (const { submitted, ...row } of list.rows) {
    const key = id + ':' + code + ':' + (row.manuscriptId || await fallbackKey(row.title, submitted));
    if (seen.has(key)) throw invalid();
    seen.add(key);
    items.push({ ...row, platform: id, site: code, key, venue: journal, submittedAt: parseDate(submitted), url: entry });
  }
  return { items, site: { version, journal } };
}

export default sessionAdapter({
  id, credIds: [id], rejectsPerSite: true,
  run: ctx => queryJournals(ctx, id, (code, site) => readJournal(ctx, code, site)),
});

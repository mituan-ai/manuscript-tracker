// ProPub Submit 没有会话 Cookie。只读取作者和合著列表，不访问投稿、编辑或删除接口。
import { sessionAdapter } from './session.js';
import { jsonPage, pagination, textField as text } from './pages.js';
import { trackRef } from './tracked.js';
import { PROPUB, SITE_PERMISSION } from '../lib/hosts.js';
import { assertCredentialOrigin } from '../lib/http.js';
import { authRejected, needHuman, parseError } from '../lib/errors.js';
import { B } from '../lib/i18n.js';
import { serial } from '../lib/store.js';
import { parseDate } from '../lib/normalize.js';

const id = 'imrpress', origin = PROPUB[id];
const openUrl = origin + '/author/submitted-manuscripts';
const groups = ['Under_Processing', 'Accepted', 'Rejected'];
const first = { page: 1, size: 20, selectWord: '' };
// 前端登录前使用的公共签名参数，不能访问任何账号。
const anonymous = '9a8df1873a8a4757a3fa9356f2c27217';
const invalid = () => parseError(B('未能读全 IMR Press 稿件列表', 'Could not read the complete IMR Press manuscript list.'));
const invalidLogin = () => parseError(B('未能读取 IMR Press 登录结果', 'Could not read the IMR Press sign-in result.'));
const expired = () => needHuman(B('请在 IMR Press 网页上登录一次', 'Sign in on the IMR Press website.'));
const openTabs = () => chrome.tabs.query({ url: SITE_PERMISSION[id] });
const cachedToken = async () => (await chrome.storage.session.get('imrpressToken')).imrpressToken;

// 网页可能在后台查询途中重新登录。旧请求的 401 只能清掉自己用过的令牌。
function forgetToken(token) {
  return serial(async () => {
    if ((await cachedToken())?.token === token) await chrome.storage.session.remove('imrpressToken');
  });
}

async function api(request, token, path, json) {
  const url = origin + '/api/' + path;
  const login = path === 'grant/login';
  if (login) assertCredentialOrigin(id, url);
  const timestamp = String(Date.now()), nonce = crypto.randomUUID();
  const headers = {
    Authorization: 'Bearer ' + token, 'X-Timestamp': timestamp, 'X-Nonce': nonce,
    'X-Sign': await trackRef('propub' + timestamp + nonce + token),
  };
  // 同一账号只能有一个会话。签名后、发出密码前再看一次，防止查旧令牌期间新开了网页。
  if (login && (await openTabs()).length) throw expired();
  const r = await request(url, { json, headers, redirect: 'error', omitCookies: true });
  const failure = login ? invalidLogin : invalid;
  const body = jsonPage(r, failure);
  if (['A11015', 'A11016', 'A11017'].includes(body?.code)) {
    await forgetToken(token);
    throw expired();
  }
  if (r.status !== 200 || body?.code !== '200' || body.data == null) {
    // 尚无密码错误的真实样本。只认明确的凭证拒绝，不凭 HTTP 400 或签名失败停用账号。
    if (login && /(?:incorrect|invalid|wrong) (?:e-?mail|password|credentials)|(?:password|credentials).{0,25}(?:incorrect|invalid|wrong|not match)|密码(?:错误|不正确)/i.test(body?.msg)) {
      throw authRejected();
    }
    throw failure();
  }
  return body.data;
}

async function counts(request, entry, alive) {
  const { token } = entry;
  const previous = await cachedToken();
  const data = await api(request, token, 'manuData/getNum', { ...first, statusGroup: groups[0] });
  if (!groups.every(group => /^\d+$/.test(text(data[group])))) throw invalid();
  // 网页令牌不依赖保存密码，可在关闭标签页后继续使用。后台登录的令牌仍按账号保存时间隔离。
  if (previous?.token !== token) await serial(async () => {
    const current = await cachedToken();
    if ((alive && !alive()) || (current && current.token !== previous?.token)) return;
    await chrome.storage.session.set({ imrpressToken: entry });
  });
  return data;
}

async function pageToken(tab) {
  if (tab.discarded || tab.frozen) return;
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId: tab.id }, args: [origin, tab.url],
    func: (site, url) => location.origin === site && location.href === url && localStorage.getItem('manuscript-web-token-key'),
  }).catch(() => []);
  const token = text(frame?.result);
  return token !== anonymous && token;
}

// Vue 可能只加载了空壳。确认同一标签页已能读到作者分组，才记下刚提交的账号。
export async function imrSignedIn(request, tab, alive, passive) {
  const token = await pageToken(tab);
  if (!token || (passive && (await cachedToken())?.token === token)) return false;
  await counts(request, { token }, alive);
  return true;
}

function date(value) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text(value));
  return m ? parseDate(m[3] + '-' + m[2] + '-' + m[1]) : null;
}

async function submissions(ctx, entry) {
  const { token } = entry;
  const totals = await counts(ctx.request, entry, ctx.alive);
  const items = new Map();
  // 不传分组能否覆盖全部稿件尚未证实。草稿组不读，合著另查。
  for (const group of [...groups, null]) {
    const pages = pagination(invalid);
    for (let page = 1; ; page++) {
      const query = { ...first, page };
      if (group) query.statusGroup = group;
      const { list, total } = await api(ctx.request, token, group ? 'manuData/selectPage' : 'coAuthor/selectPage', query);
      if (!Array.isArray(list) || (group && total !== Number(totals[group])) ||
          list.length !== Math.min(first.size, total - pages.offset)) throw invalid();
      for (const row of list) {
        const manuscriptId = text(row?.manuscriptNo), section = text(row?.manuStatus), status = text(row?.status);
        if (!manuscriptId) throw invalid();
        pages.add(manuscriptId);
        if (section === 'UNCOMMITTED' || /^uncommitted$/i.test(status)) continue;
        // 同一篇不能同时出现在两个作者分组。合著列表可能重复列出作者稿。
        if (items.has(manuscriptId)) {
          const author = items.get(manuscriptId);
          if (group || author.status !== status) throw invalid();
          author.submittedAt ??= date(row.submitDate);
          continue;
        }
        let title = text(row.articleTitle);
        if (/[<&]/.test(title)) title = await ctx.extract('imrTitle', '<html><body>' + title + '</body></html>', openUrl);
        if (!title || !status) throw invalid();
        items.set(manuscriptId, {
          platform: id, key: id + ':' + manuscriptId, manuscriptId, title, status, section,
          submittedAt: date(row.submitDate), updatedAt: date(row.statusDate),
          url: openUrl + '?manuNo=' + encodeURIComponent(manuscriptId),
        });
      }
      if (pages.complete(total)) break;
    }
  }
  if (items.size) {
    const journals = await api(ctx.request, token, 'journal/getSelect');
    if (!Array.isArray(journals)) throw invalid();
    const names = new Map(journals.map(j => [text(j?.value).toUpperCase(), text(j?.name)]));
    for (const item of items.values()) {
      const code = /^[A-Z]+/i.exec(item.manuscriptId)?.[0];
      item.venue = names.get(code?.toUpperCase());
      if (!item.venue) throw invalid();
    }
  }
  return { items: [...items.values()] };
}

async function trySession(ctx, entry) {
  try {
    return await submissions(ctx, entry);
  } catch (e) {
    if (e.code !== 'need-human') throw e;
    return null;
  }
}

export default sessionAdapter({
  id, credIds: [id], openUrl,
  async run(ctx) {
    const tabs = await openTabs();
    for (const tab of tabs) {
      const token = await pageToken(tab);
      if (!token) continue;
      const result = await trySession(ctx, { token });
      if (result) return result;
      break; // 同源标签页共用 localStorage
    }
    const cached = await cachedToken();
    const cred = await ctx.getCred(id);
    if (cached && (cached.savedAt == null || cached.savedAt === cred?.savedAt)) {
      const result = await trySession(ctx, cached);
      if (result) return result;
    }
    if (tabs.length || !cred) throw expired();
    const login = await api(ctx.request, anonymous, 'grant/login', { email: cred.username, password: cred.password, code: '' });
    const token = text(login.token);
    if (!token || token === anonymous) throw invalidLogin();
    return submissions(ctx, { savedAt: cred.savedAt, token });
  },
});

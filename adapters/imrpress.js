// ProPub Submit 没有会话 Cookie。只读取作者和合著列表，不访问投稿、编辑或删除接口。
import { sessionAdapter } from './session.js';
import { jsonPage, pagination, textField as text } from './pages.js';
import { trackRef } from './tracked.js';
import { PROPUB, SITE_PERMISSION } from '../lib/hosts.js';
import { assertCredentialOrigin } from '../lib/http.js';
import { authRejected, needHuman, parseError } from '../lib/errors.js';
import { B } from '../lib/i18n.js';
import { parseDate } from '../lib/normalize.js';

const id = 'imrpress', origin = PROPUB[id];
const openUrl = origin + '/author/submitted-manuscripts';
const groups = ['Under_Processing', 'Accepted', 'Rejected'];
const first = { page: 1, size: 20, selectWord: '' };
// 前端登录前使用的公共签名参数，不能访问任何账号。
const anonymous = '9a8df1873a8a4757a3fa9356f2c27217';
const invalid = () => parseError(B('未能读全 IMR Press 稿件列表', 'Could not read the complete IMR Press manuscript list.'));
const invalidLogin = () => parseError(B('未能读取 IMR Press 登录结果', 'Could not read the IMR Press sign-in result.'));
const expired = () => needHuman(B('请保存 IMR Press 账号，或在网页上登录并保持页面打开', 'Save your IMR Press account or sign in and keep the site open.'));

async function api(request, token, path, json) {
  const url = origin + '/api/' + path;
  const login = path === 'grant/login';
  if (login) assertCredentialOrigin(id, url);
  const timestamp = String(Date.now()), nonce = crypto.randomUUID();
  const headers = {
    Authorization: 'Bearer ' + token, 'X-Timestamp': timestamp, 'X-Nonce': nonce,
    'X-Sign': await trackRef('propub' + timestamp + nonce + token),
  };
  const r = await request(url, { json, headers, redirect: 'error', omitCookies: true });
  const failure = login ? invalidLogin : invalid;
  const body = jsonPage(r, failure);
  if (body?.code === 'A11015' || body?.code === 'A11017') throw expired();
  if (r.status !== 200 || body?.code !== '200' || body.data == null) {
    // 尚无密码错误的真实样本。只认明确的凭证拒绝，不凭 HTTP 400 或签名失败停用账号。
    if (login && /(?:incorrect|invalid|wrong) (?:e-?mail|password|credentials)|(?:password|credentials).{0,25}(?:incorrect|invalid|wrong|not match)|密码(?:错误|不正确)/i.test(body?.msg)) {
      throw authRejected();
    }
    throw failure();
  }
  return body.data;
}

async function counts(request, token) {
  const data = await api(request, token, 'manuData/getNum', { ...first, statusGroup: groups[0] });
  if (!groups.every(group => /^\d+$/.test(text(data[group])))) throw invalid();
  return data;
}

async function pageToken(tab) {
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId: tab.id }, args: [origin, tab.url],
    func: (site, url) => location.origin === site && location.href === url && localStorage.getItem('manuscript-web-token-key'),
  }).catch(() => []);
  const token = text(frame?.result);
  return token !== anonymous && token;
}

// Vue 可能只加载了空壳。确认同一标签页已能读到作者分组，才记下刚提交的账号。
export async function imrSignedIn(request, tab) {
  const token = await pageToken(tab);
  if (!token) return false;
  await counts(request, token);
  return true;
}

function date(value) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text(value));
  return m ? parseDate(m[3] + '-' + m[2] + '-' + m[1]) : null;
}

async function submissions(ctx, token) {
  const totals = await counts(ctx.request, token);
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

export default sessionAdapter({
  id, credIds: [id], openUrl,
  async run(ctx) {
    const cred = await ctx.getCred(id);
    if (!cred) {
      const tabs = await chrome.tabs.query({ url: SITE_PERMISSION[id] });
      for (const tab of tabs) {
        if (tab.discarded || tab.frozen) continue;
        const token = await pageToken(tab);
        if (token) return submissions(ctx, token);
      }
      throw expired();
    }
    // 网页可能登录着另一个账号。只复用本次保存的账号自己取得的令牌，过期后从头读一遍。
    const { imrpressToken: cached } = await chrome.storage.session.get('imrpressToken');
    if (cached && cached.savedAt === cred.savedAt) {
      try {
        return await submissions(ctx, cached.token);
      } catch (e) {
        if (e.code !== 'need-human') throw e;
        await chrome.storage.session.remove('imrpressToken');
      }
    }
    const login = await api(ctx.request, anonymous, 'grant/login', { email: cred.username, password: cred.password, code: '' });
    const token = text(login.token);
    if (!token || token === anonymous) throw invalidLogin();
    if (!ctx.alive || ctx.alive()) await chrome.storage.session.set({ imrpressToken: { savedAt: cred.savedAt, token } });
    return submissions(ctx, token);
  },
});

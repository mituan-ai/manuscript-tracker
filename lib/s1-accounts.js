// 一个期刊可有多个作者账号。令牌属于会话，密码属于登录方式，资料邮箱不能唯一标识账号。
import { accountHash } from './accounts.js';

export const s1Session = page => page?.pairs?.find(([k]) => k === 'XIK_CUR_USER_ID')?.[1]?.trim();

export async function authorIdentity(site, page, allowSession = false) {
  const session = s1Session(page);
  if (page.kind !== 'dashboard' || !session || (!page.visitor && !allowSession)) return;
  const { email, userId, person } = page.visitor || {};
  return {
    person: person && await accountHash('s1-person:' + site, person),
    session: await accountHash('s1-session:' + site, session, true),
    email: email && await accountHash('s1-email:' + site, email),
    user: userId && await accountHash('s1-user:' + site, userId),
  };
}

export function identityChanged(a, b) {
  if (a?.person && b?.person) return a.person !== b.person;
  return !!(a && b && ((a.user && b.user && a.user !== b.user) ||
    (a.email && b.email && a.email !== b.email)));
}

// 同一份令牌上报和后台查询都从这里登记。没有站内编号或可靠登录名时只认这次会话。
// 仅在作者页上确认登录方式，不把访客邮箱当作可用的登录名。
export function observeAuthor(st, site, identity, login, { at = Date.now(), complete, temporary = false, expired = false } = {}) {
  if (!identity) return { state: st, owner: login };
  const authors = { ...st.authors?.[site] };
  const entries = Object.entries(authors);
  const same = entries.find(([, a]) => a.session === identity.session && !identityChanged(a, identity));
  const known = identity.person ? entries.find(([, a]) => a.person === identity.person)
    : identity.user && entries.find(([, a]) => a.user === identity.user);
  const previous = known || same;
  const id = identity.person || login?.accountId || previous?.[0] || identity.user ||
    Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, '0')).join('');
  const last = authors[id] || previous?.[1];
  if (previous && previous[0] !== id && (!previous[1].loginId || previous[1].loginId === login?.accountId)) delete authors[previous[0]];
  const renamed = last?.user && identity.user && last.user !== identity.user;
  const loginId = login?.accountId || (!renamed ? last?.loginId : undefined);
  const number = last?.number || 1 + Math.max(0, ...entries.map(([, a]) => a.number || 0));
  const row = { ...last, number, loginId, at, complete: complete === true, expired };
  for (const [field, value] of Object.entries(identity)) if (value) row[field] = value;
  // 临时轮换不能把用户正在用的账号标成过期。
  if (!temporary) for (const [key, other] of Object.entries(authors)) {
    if (key !== id && !other.loginId) authors[key] = { ...other, expired: true, complete: false };
  }
  authors[id] = row;
  const state = { ...st, authors: { ...st.authors, [site]: authors } };
  const owner = { ...login, accountId: id };
  if (loginId && loginId !== id) owner.loginId = loginId;
  return { state, owner, loginId };
}

// 页面退出登录或已换账号时，保留原稿件，只撤下该账号的“已读全”结论。
export function expireAuthor(st, site, token) {
  const id = token?.accountId;
  const author = st.authors?.[site]?.[id];
  if (!author || st.tokens?.[site]?.at !== token.at) return st;
  return { ...st, authors: { ...st.authors, [site]: { ...st.authors[site],
    [id]: { ...author, complete: false, expired: true } } } };
}

// 同一刊的密码只能在本人已认证、登录名吻合且没有指向另一人的历史绑定时确认。
export async function matchesAuthorLogin(st, site, identity, username, reported) {
  if (!username || (reported && reported.toLowerCase() !== username.trim().toLowerCase())) return false;
  if (!identity?.person) return true;
  const ids = await Promise.all(['scholarone', 'scholarone:' + site].map(scope => accountHash('login:' + scope, username)));
  return !Object.values(st.authors?.[site] || {}).some(row =>
    row.person && row.person !== identity.person && ids.includes(row.loginId));
}

// 新版站内编号、旧版按范围散列的登录名和临时会话均须尊重移除记录。
// 已知是另一位作者时不因合著稿同号而误拦。
export async function removedAuthor(st, site, identity, userId, login, removed) {
  if (!Object.keys(removed).length) return false;
  if (removed[login?.accountId] || removed[identity?.person] || removed[identity?.user]) return true;
  if (!identity) return false;
  for (const [id, entry] of Object.entries(removed)) {
    if (entry.id !== 'scholarone' && entry.id?.toLowerCase() !== 'scholarone:' + site) continue;
    if (entry.session === identity.session && (!identity.person || !entry.person || entry.person === identity.person)) return true;
    if (userId && await accountHash('login:' + entry.id, userId) === id) return true;
  }
  return Object.values(st.authors?.[site] || {}).some(row => removed[row.loginId] &&
    (identity.person ? row.person === identity.person : row.session === identity.session));
}

// 与作者表在同一个存储事务内改写所有队列的归属。稳定编号是主键，登录名只是可变的续登入口。
export async function authorPatch(before, after) {
  const changes = [];
  for (const [site, rows] of Object.entries(after.authors || {})) {
    const old = before.authors?.[site] || {};
    if (old === rows) continue;
    for (const [id, row] of Object.entries(rows)) {
      const prior = Object.keys(old).filter(k => !rows[k] && old[k].session === row.session);
      if (!prior.length && old[id]?.loginId === row.loginId && old[id]) continue;
      if (row.loginId && row.loginId !== id) prior.push(row.loginId);
      changes.push({ site, id, loginId: row.loginId, prior });
    }
  }
  if (!changes.length) return {};
  const { items = {}, removedItems = {}, accountLinks = {} } =
    await chrome.storage.local.get(['items', 'removedItems', 'accountLinks']);
  const patch = {};
  for (const { site, id, loginId, prior } of changes) {
    for (const key of [id, ...prior]) if (accountLinks[key]) {
      delete accountLinks[key];
      patch.accountLinks = accountLinks;
    }
    if (loginId && loginId !== id) {
      accountLinks[id] = { accountId: id, loginId };
      patch.accountLinks = accountLinks;
    }
    for (const [name, list] of Object.entries({ items, removedItems })) {
      for (const [key, item] of Object.entries(list)) {
        if (!key.startsWith('scholarone:' + site + ':') || !item.owners?.some(o => o.accountId === id || prior.includes(o.accountId))) continue;
        const others = item.owners.filter(o => o.accountId !== id && !prior.includes(o.accountId));
        item.owners = [...others, { accountId: id }];
        patch[name] = list;
      }
    }
  }
  return patch;
}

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
export function observeAuthor(st, site, identity, login, { at = Date.now(), complete, temporary = false } = {}) {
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
  if (previous && previous[0] !== id && !previous[1].loginId) delete authors[previous[0]];
  const renamed = last?.user && identity.user && last.user !== identity.user;
  const loginId = login?.accountId || (!renamed ? last?.loginId : undefined);
  const number = last?.number || 1 + Math.max(0, ...entries.map(([, a]) => a.number || 0));
  const row = { ...last, number, loginId, at, complete: complete === true, expired: false };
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

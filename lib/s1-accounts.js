// 令牌只证明会话，密码属于登录方式，资料邮箱不能唯一标识账号。
import { accountHash } from './accounts.js';
import { TrackerError } from './errors.js';
import { B } from './i18n.js';

// 新上报使旧查询失去写入资格，不代表登录失效。请求前与最终提交使用同一判据。
export function assertAuthorCurrent(token, started) {
  if (token?.observedAt > started)
    throw new TrackerError('site-open', B('作者页已更新，稍后重查', 'The Author Center changed. Will retry later.'));
}

// 用户中断只由该刊新确认的作者页解除。真正恢复失败或旧版停用沿用重新保存登录的流程。
export function resumeRotation(st, authorSite) {
  const required = st.rotationStop?.interrupted ? st.rotationStop.site : undefined;
  return st.rotationStopped && required === authorSite ? { ...st, rotationStopped: false, rotationStop: null } : st;
}

export const s1Session = page => page?.pairs?.find(([k]) => k === 'XIK_CUR_USER_ID')?.[1]?.trim();
const logins = (site, user) => user ? Promise.all(['scholarone', 'scholarone:' + site].map(scope => accountHash('login:' + scope, user))) : [];

function changed(a, b) {
  if (a?.person && b?.person) return a.person !== b.person;
  if (a?.user && b?.user) return a.user !== b.user;
  return a?.email && b?.email && a.email !== b.email;
}

// 每个入口只提供原始证据。首页和后续队列都与本次登录比对，不能因缺少 visitor 就跳过登录名校验。
export async function verifyAuthor(st, site, page, { token, pending, start, previous, passive, allowSession } = {}) {
  const raw = s1Session(page), { email, userId, person } = page.visitor || {};
  const session = raw && await accountHash('s1-session:' + site, raw, true);
  const identity = page.kind === 'dashboard' && session && (page.visitor || allowSession || token?.accountId) ? {
    session, person: person && await accountHash('s1-person:' + site, person),
    email: email && await accountHash('s1-email:' + site, email), user: userId && await accountHash('s1-user:' + site, userId),
  } : null;
  const { removedAccounts: removed = {}, accountLinks = {} } = await chrome.storage?.local?.get(['removedAccounts', 'accountLinks']) || {};
  const rows = st.authors?.[site] || {}, entries = Object.entries(rows);
  const expected = rows[token?.accountId], from = previous?.identity || expected;
  const same = !!raw && raw === s1Session(token);
  const ids = await logins(site, userId);
  const candidate = await logins(site, pending?.username || start?.submittedLogin);
  const drift = !!(from?.person && !identity?.person || changed(from, identity) || expected && !same ||
    previous && previous.raw !== raw && (previous.identity || previous.raw && raw));
  const other = entries.some(([, r]) => identity?.person && r.person && r.person !== identity.person && candidate.includes(r.loginId));
  const sameLogin = !other && (!userId || ids.some(id => candidate.includes(id))) &&
    (!pending || session && (!pending.session || pending.session === session)) && (!s1Session(start) || s1Session(start) === raw);
  // person 优先。只有本次登录已核实，才能用它升级另一会话中的临时归属。
  const prior = entries.find(([, r]) => identity?.person && r.person === identity.person) ||
    entries.find(([, r]) => identity && !changed(r, identity) &&
      (identity.user && r.user === identity.user || r.session === session || !r.person && sameLogin && candidate.includes(r.loginId)));
  const [oldId, last] = prior || [];
  const stale = passive && !(pending && sameLogin) && entries.some(([, r]) => r.retired?.includes(session));
  const renamed = identity?.user && last?.user && identity.user !== last.user;
  let login = start?.login || previous?.login || (same && !drift && !renamed ? token?.login : undefined);
  const bound = login?.accountId || previous?.loginId || (!renamed && last?.loginId);
  const mismatch = userId && bound && !ids.includes(bound);
  if (passive && mismatch) login = undefined;
  const restored = accountLinks[identity?.person]?.loginId;
  const loginId = (!mismatch && bound) || (!last && ids.includes(restored) && restored) || undefined;
  const blocked = pending?.blocked || [loginId, oldId, same && !drift && token?.accountId, identity?.person, identity?.user, ...ids, ...candidate].some(id => removed[id]) ||
    Object.values(removed).some(r => (r.session === session && session && (!r.person || !identity?.person || r.person === identity.person)) ||
      r.identities?.some(id => id === identity?.person || id === identity?.user));
  const key = identity?.person || last?.person;
  return { site, identity, raw, session, oldId, key, last, login, loginId, sameLogin, stale, blocked, drift,
    // 本刊首屏可独立证明新作者，不能把它当原账号的后续队列或还原证明。
    rediscovered: drift && !!identity && !!page.visitor && (!expected?.person || !!identity.person),
    canConfirm: sameLogin && page.kind === 'dashboard' && !!session,
    invalid: !passive && (mismatch || start?.submittedLogin && !sameLogin || previous && drift),
    current: same && !drift && token?.accountId, visitor: page.visitor };
}

// 提交前再比对用户页版本。稳定编号、迁移来源和登录对应表只用这一次核验的结果。
export async function commitAuthor(ctx, proof, { pairs, roleId, temporary, complete, expired, passive, at = Date.now(), confirm } = {}) {
  const { site, identity, last, oldId, blocked, invalid, stale } = proof;
  if (blocked || invalid || stale || !ctx.alive()) return;
  const login = confirm && proof.canConfirm ? await confirm() : proof.login;
  const loginId = login?.accountId || proof.loginId;
  const register = identity && ctx.settings.captureLogins;
  const id = register ? proof.key || loginId || oldId || identity.user ||
    Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, '0')).join('') : proof.current || undefined;
  const owner = id ? { ...login, accountId: id, ...(loginId && loginId !== id && { loginId }) } : login;
  const change = register && { site, id, loginId, prior: [oldId, loginId].filter(k => k && k !== id) };
  let result;
  await ctx.updateState(st => {
    const old = st.tokens?.[site];
    if (!ctx.alive()) return st;
    assertAuthorCurrent(old, ctx.s1Started);
    if (oldId && st.authors?.[site]?.[oldId]?.session !== last.session) return st;
    result = { owner, added: !old || !!id && id !== old.accountId, loginId };
    if (register) {
      const rows = { ...st.authors?.[site] };
      if (oldId !== id) delete rows[oldId];
      const number = last?.number || 1 + Math.max(0, ...Object.values(rows).map(a => a.number));
      const row = { ...last, number, loginId, at, complete: complete ?? last?.complete ?? false, expired: !!expired };
      if (last?.session && last.session !== identity.session) row.retired = [...(last.retired || []), last.session].slice(-16);
      for (const [k, v] of Object.entries(identity)) if (v) row[k] = v;
      if (!temporary) for (const [key, r] of Object.entries(rows)) {
        if (key !== id && !r.loginId) rows[key] = { ...r, expired: true, complete: false };
      }
      rows[id] = row;
      st = { ...st, authors: { ...st.authors, [site]: rows } };
    }
    if (temporary || !pairs?.length) return st;
    if (passive && register) {
      const resumed = resumeRotation(st, site);
      result.added ||= resumed !== st;
      st = resumed;
    }
    if (login) st = { ...st, confirmedLogins: { ...st.confirmedLogins, [login.accountId]: at } };
    // 用户页版本只用于拒绝迟到的写入。补查依据独立，续登不会被本轮过期事件挡住。
    const observedAt = passive ? at : old?.observedAt;
    const token = { pairs, roleId, login, at, observedAt, ...(id && { accountId: id }) };
    return { ...st, tokens: { ...st.tokens, [site]: token } };
  }, change);
  return result;
}

export function expireAuthor(st, site, token) {
  const id = token?.accountId, row = st.authors?.[site]?.[id];
  if (!row || st.tokens?.[site]?.at !== token.at) return st;
  return { ...st,
    authors: { ...st.authors, [site]: { ...st.authors[site], [id]: { ...row, complete: false, expired: true } } } };
}

export function syncAuthorLink(links, id, loginId) {
  if (loginId && loginId !== id) links[id] = { accountId: id, loginId };
  else delete links[id];
}

// 与作者表在同一事务中改写全部队列，换会话也使用核验时认定的旧键。
export async function authorPatch({ site, id, loginId, prior }) {
  const { items = {}, removedItems = {}, accountLinks = {} } =
    await chrome.storage.local.get(['items', 'removedItems', 'accountLinks']);
  const patch = { accountLinks };
  for (const key of prior) delete accountLinks[key];
  syncAuthorLink(accountLinks, id, loginId);
  for (const [name, list] of Object.entries({ items, removedItems })) {
    for (const [key, item] of Object.entries(list)) {
      if (!key.startsWith('scholarone:' + site + ':') || !item.owners?.some(o => prior.includes(o.accountId) || o.accountId === id && o.loginId)) continue;
      item.owners = [...item.owners.filter(o => o.accountId !== id && !prior.includes(o.accountId)), { accountId: id }];
      patch[name] = list;
    }
  }
  return patch;
}

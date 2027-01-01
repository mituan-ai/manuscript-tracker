import { s1SiteOfItem } from './normalize.js';

// 登录名按凭据范围散列。ReX 用本人编号，ScholarOne 优先用本刊 person_id。
export const supportsOwners = (id) => /^(?:ieee|scholarone(?::.+)?|emsubmit|em:.+)$/.test(id);
export const isAccountId = (s) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);

export async function accountHash(scope, value, exact = false) {
  const bytes = new TextEncoder().encode(scope + ':' + (exact ? value : value.trim().toLowerCase()));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, '0')).join('');
}

export async function loginOwner(id, username) {
  if (!supportsOwners(id) || !username?.trim()) return;
  return { accountId: await accountHash('login:' + id, username), shortName: username.trim().split('@')[0] };
}

// 仅用于跨会话稳定的 ReX userId，保留与旧版 rexOwners 相同的前缀。
export async function rexOwner(userId, login) {
  if (!userId) return login;
  const accountId = await accountHash('rex', userId);
  return login ? { accountId, loginId: login.accountId, shortName: login.shortName } : { accountId };
}

// 1.4 起保存的 ReX 归属已经是 rex:<userId> 的摘要，旧的可见性开关不再使用。
export function ownersOf(it) {
  if (it?.owners) return it.owners;
  return it?.platform === 'rex' && Array.isArray(it.rexOwners)
    ? it.rexOwners.filter(isAccountId).map((accountId) => ({ accountId })) : [];
}

export function mergeOwners(it, owners) {
  const byId = new Map(ownersOf(it).map((o) => [o.accountId, o]));
  for (const o of owners) byId.set(o.accountId, { ...byId.get(o.accountId), ...o });
  // 登录时暂时没有编号，后续查到编号后用它替代用户名归属。
  for (const o of byId.values()) if (o.loginId) byId.delete(o.loginId);
  if (byId.size) it.owners = [...byId.values()];
  delete it.rexHidden;
  delete it.rexOwners;
}

// 只有在确认登录成功或读到本人接口时才建立对应。借来的会话不能直接认作已保存账号。
export function linkedOwner(owner, links) {
  if (!owner) return;
  if (owner.loginId) links[owner.accountId] ||= owner;
  return links[owner.accountId] || owner;
}

// 按账号保存被删的独有稿键，重新添加时随账号的移除记录一起清除。旧记录只有凭据 id。
export const deletedKeys = (removed) => new Set(Object.values(removed).flatMap((entry) => entry.keys || []));

// 认得账号时只看账号，避免拦住另一位合著者。借来的匿名会话只能按记录键判断。
export function blockedRead(it, owner, removed, deleted = deletedKeys(removed)) {
  return owner ? !!(removed[owner.accountId] || removed[owner.loginId]) : deleted.has(it.key);
}

export const loginIdOf = (o, links) => links[o.accountId]?.loginId || o.loginId || o.accountId;

// 先按整份追踪列表判断是否需要标注账号。界面传入已保存的登录名，通知和旧稿沿用短名。
// 同一篇在各账号下各计一次，确认移除时仍只数独有稿。保留的旧稿不再显示已移除账号。
export function accountView({ items = {}, accountLinks = {}, removedAccounts = {}, 'state:scholarone': s1 }, usernames) {
  const counts = new Map(), readers = new Map(), papers = [];
  // 同刊的另一个作者账号可能刚登录、尚未收稿。只统计该站点已确认且未移除的账号。
  for (const [site, authors] of Object.entries(s1?.authors || {})) {
    const ids = new Set();
    for (const [key, row] of Object.entries(authors)) {
      const id = row.loginId || key;
      if (!removedAccounts[key] && !removedAccounts[id]) ids.add(id);
    }
    readers.set('scholarone:' + site, ids);
  }
  for (const [key, it] of Object.entries(items)) {
    const owners = ownersOf(it);
    if (!owners.length) continue;
    const scope = it.platform === 'scholarone' ? 'scholarone:' + s1SiteOfItem({ ...it, key }) : it.platform;
    if (!readers.has(scope)) readers.set(scope, new Set());
    const ids = new Set(), names = new Set();
    for (const o of owners) {
      const id = loginIdOf(o, accountLinks);
      if (removedAccounts[id] || removedAccounts[o.accountId]) continue;
      ids.add(id);
      readers.get(scope).add(id);
      const name = usernames?.get(id) || accountLinks[o.accountId]?.shortName || o.shortName;
      if (name) names.add(name);
    }
    for (const id of ids) {
      const c = counts.get(id) || { count: 0, exclusive: 0 };
      c.count++;
      if (ids.size === 1) c.exclusive++;
      counts.set(id, c);
    }
    if (names.size) papers.push({ key, scope, names });
  }
  const labels = new Map();
  for (const { key, scope, names } of papers)
    if (readers.get(scope).size > 1) labels.set(key, [...names].sort().join(' / '));
  return { labels, counts };
}

export function removeOwned(items, links, id, removePapers) {
  const deleted = [];
  for (const [key, it] of Object.entries(items)) {
    const owners = ownersOf(it);
    const keep = owners.filter((o) => loginIdOf(o, links) !== id);
    if (keep.length === owners.length) continue;
    if (keep.length) it.owners = keep;
    else if (removePapers) {
      deleted.push(key);
      delete items[key];
    }
  }
  return deleted;
}

// 经典 EM 作者菜单未确认有稳定编号。只关联本次浏览器会话中该刊已验证的登录，遇到登录页即清掉。
export async function emLogin(site) {
  const key = 'emLogin:' + site;
  return (await chrome.storage?.session?.get(key))?.[key];
}

export async function setEmLogin(site, owner) {
  const key = 'emLogin:' + site;
  if (owner) await chrome.storage?.session?.set({ [key]: owner });
  else await chrome.storage?.session?.remove(key);
}

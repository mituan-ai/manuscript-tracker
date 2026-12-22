// 网站编号和登录名分开散列。编号只在所属站点内比较，登录名只在对应的凭据范围内比较。
export const supportsOwners = (id) => /^(?:ieee|scholarone(?::.+)?|emsubmit|em:.+)$/.test(id);
export const isAccountId = (s) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);

async function hash(scope, value) {
  const bytes = new TextEncoder().encode(scope + ':' + value.trim().toLowerCase());
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, '0')).join('');
}

export async function loginOwner(id, username) {
  if (!supportsOwners(id) || !username?.trim()) return;
  return { accountId: await hash('login:' + id, username), shortName: username.trim().split('@')[0] };
}

export async function siteOwner(site, userId, login) {
  if (!userId) return login;
  const accountId = await hash(site, userId);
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

// 有移除记录且无法确认会话时，不能把未识别的同站稿件重新写入。
export function blockedRead(it, owner, removed) {
  if (owner) return !!(removed[owner.accountId] || removed[owner.loginId]);
  const scopes = Object.values(removed);
  if (!scopes.length) return false;
  if (it.platform === 'rex') return scopes.includes('ieee');
  if (it.platform === 'scholarone') return scopes.includes('scholarone') || scopes.includes('scholarone:' + it.site);
  if (it.platform === 'web' && it.site?.startsWith('editorialmanager.com/')) {
    return scopes.includes('em:' + it.site.split('/')[1]) || (it.emIdentity !== false && scopes.includes('emsubmit'));
  }
  return false;
}

export const loginIdOf = (o, links) => links[o.accountId]?.loginId || o.loginId || o.accountId;

export function exclusiveCount(items, links, id) {
  return Object.values(items).filter((it) => {
    const owners = ownersOf(it);
    return owners.length && owners.every((o) => loginIdOf(o, links) === id);
  }).length;
}

export function removeOwned(items, links, id, removePapers) {
  for (const [key, it] of Object.entries(items)) {
    const owners = ownersOf(it);
    const keep = owners.filter((o) => loginIdOf(o, links) !== id);
    if (keep.length === owners.length) continue;
    if (keep.length) it.owners = keep;
    else if (removePapers) delete items[key];
  }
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

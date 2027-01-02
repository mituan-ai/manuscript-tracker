// 账号和追踪列表用 AES-GCM 加密后保存在本地。不可导出的设备密钥保存在扩展的 IndexedDB。
// 凭据范围由 CRED_ID 限定。多账号在首条记录的 others 中保存其余账号，统一用 credentialRows 读取。

import { resumeRotation } from './s1-accounts.js';
import { hotcrpAccount } from './hotcrp.js';
import { withTimeout } from './timeout.js';
import { loginOwner, removeOwned, supportsOwners } from './accounts.js';
import { serial, log, getPlatformState } from './store.js';
import { mmCode, PXP_SITE, pxpNeedsGrant } from './hosts.js';
import { B } from './i18n.js';
import { journalXAccount } from './journalx.js';
import { ojsAccount } from './ojs.js';

const DB_NAME = 'submission-tracker-vault';

// 固定平台和期刊账号，按网站保存的账号另用各自的站点规则校验。
const ACCOUNT_ID = /^(scholarone(:(mc\d{1,4}\/)?[\w-]{1,64})?|ieee|paperplaza|css|ras|tcct|em:[a-z0-9][a-z0-9_-]{0,63}|emsubmit|wiley|mdpi|snapp|tandf|acs|openreview|nestor|frontiers|ssph|easychair|eds|ies|inderscience|editorialsystem|scicloud|dove|peerj|optica|jci|ijs|ame|science|spie|scholastica|imrpress|researchsquare|insticc|orcid|aip)$/;
export const CRED_ID = { test: (id) => typeof id === 'string' && (ACCOUNT_ID.test(id) || (id.startsWith('manuscriptmanager:') && mmCode(id.slice('manuscriptmanager:'.length))) || hotcrpAccount(id) || ojsAccount(id) || journalXAccount(id) || (id.startsWith('aip:') && PXP_SITE.test(id.slice(4)))) };
const STORE = 'keys';

const IDB_TIMEOUT = 5000;

// 打开请求不能取消。超时或受阻后即使后来成功，也不能留下连接阻止删除数据库。
async function databaseRequest(req) {
  try {
    return await withTimeout(new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new DOMException('IndexedDB blocked', 'InvalidStateError'));
    }), IDB_TIMEOUT);
  } catch (error) {
    req.onsuccess = () => req.result?.close();
    throw error;
  }
}

export async function deleteVaultDatabase() {
  await databaseRequest(indexedDB.deleteDatabase(DB_NAME));
  keyPromise = null;
}

async function openDb() {
  const req = indexedDB.open(DB_NAME, 1);
  req.onupgradeneeded = () => req.result.createObjectStore(STORE);
  const db = await databaseRequest(req);
  db.onversionchange = () => db.close();
  return db;
}

async function idb(db, mode, fn) {
  const tx = db.transaction(STORE, mode);
  try {
    return await withTimeout(new Promise((resolve, reject) => {
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('IndexedDB 事务被中止'));
    }), IDB_TIMEOUT);
  } catch (error) {
    try { tx.abort(); } catch {} // 已经结束的事务不能再次中止
    throw error;
  }
}

let keyPromise = null;
function deviceKey(create = false) {
  keyPromise ||= (async () => {
    const db = await openDb();
    try {
      let key = await idb(db, 'readonly', (s) => s.get('device'));
      if (!key && !create) throw new Error('Missing device key');
      if (!key) {
        key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
        await idb(db, 'readwrite', (s) => s.put(key, 'device'));
      }
      return key;
    } finally {
      db.close();
    }
  })();
  keyPromise.catch(() => (keyPromise = null));
  return keyPromise;
}

/** 分块转 Base64：一次把整个数组展开成参数，大文件会栈溢出。 */
export function toB64(buf) {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function read() {
  const { vault } = await chrome.storage.local.get('vault');
  if (!vault) return {};
  try {
    const key = await deviceKey();
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(vault.iv) }, key, fromB64(vault.ct));
    return JSON.parse(new TextDecoder().decode(plain));
  } catch (cause) {
    // 密钥被清理（浏览器回收存储、清理软件）后密文再也解不开：丢掉重来
    if (cause.message === 'Missing device key') {
      await chrome.storage.local.remove('vault');
      log(B('账号库', 'Accounts'), B('本机密钥已丢失：请从备份恢复，或重新登录并重新添加追踪链接和稿件号', 'The local key was lost: restore a backup, or sign in again and re-add tracking links and manuscript IDs'), 'warn');
      return {};
    }
    throw Object.assign(new Error('Cannot read the credential vault', { cause }), { code: 'vault-unreadable' });
  }
}

// 与稿件更新共用写队列。恢复、修改列表时把关联数据和密文一次提交。
export function updateVault(fn, { alive = () => true, replace = false } = {}) {
  return serial(async () => {
    const check = () => { if (!alive()) throw new Error('Cancelled'); };
    check();
    const v = await read().catch((e) => {
      if (replace && e.code === 'vault-unreadable') return {};
      throw e;
    });
    const patch = {};
    const out = (await fn(v, patch)) ?? v;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await deviceKey(true), new TextEncoder().encode(JSON.stringify(out)));
    check();
    await chrome.storage.local.set({ ...patch, vault: { v: 1, iv: toB64(iv), ct: toB64(ct) } });
    return out;
  });
}

export const readVault = () => serial(read);

// 只给本机界面显示，不能作为凭据或账号匹配依据。缺少登录名的页面不降级已见过的 User ID。
export async function rememberS1Label(site, owner, visitor, alive) {
  const { userId, email, displayEmail } = visitor || {};
  const label = userId || email || displayEmail;
  if (!owner || owner.loginId || !label) return;
  const id = owner.accountId;
  const saved = (await readVault()).s1Labels?.[id];
  if ((saved?.label === label && saved.isUserId === !!userId) || (saved?.isUserId && !userId)) return;
  await updateVault(async v => {
    const row = (await getPlatformState('scholarone')).authors?.[site]?.[id];
    if (!row || row.loginId || (!userId && v.s1Labels?.[id]?.isUserId)) return;
    v.s1Labels ||= {};
    v.s1Labels[id] = { label, isUserId: !!userId };
  }, { alive });
}

// 保存编辑时已在写队列内，不能再排队读取账号库。只取本机比对所需的登录名。
export async function usernamesForAbbreviation() {
  const { creds = {} } = await read();
  return Object.values(creds).flatMap(credentialRows).map((c) => c.username);
}

// 保留旧库的首条结构，其他账号按最近使用顺序排在 others。旧库第一次追加时自然升级。
export function credentialRows(entry) {
  if (!entry) return [];
  const { others = [], ...first } = entry;
  return [first, ...others];
}

export const packRows = ([first, ...others]) => others.length ? { ...first, others } : first;
export const sameLogin = (a, b) => a.username.trim().toLowerCase() === b.username.trim().toLowerCase();

// 站点不区分大小写，归属散列却依赖原存储键。查询和更新旧账号都保留该键。
export const s1CredentialIds = (creds, site) => Object.keys(creds).filter((k) => k.toLowerCase() === 'scholarone:' + site.toLowerCase());
export function s1Credentials(creds, site) {
  const rows = s1CredentialIds(creds, site).flatMap((id) => credentialRows(creds[id]).map((c) => ({ ...c, id })));
  return rows.sort((a, b) => b.savedAt - a.savedAt).filter((c, i) => rows.findIndex((x) => sameLogin(x, c)) === i);
}

export async function getCredentials(id, allowDefault) {
  const { creds = {} } = await readVault();
  const rows = (key) => credentialRows(creds[key]).map((c) => ({ ...c, id: key }));
  const list = id.startsWith('scholarone:') ? s1Credentials(creds, id.slice(11)) : rows(id);
  if (allowDefault && id.startsWith('scholarone:'))
    for (const c of rows('scholarone')) if (!list.some((x) => sameLogin(x, c))) list.push(c);
  return list;
}

/** ScholarOne 先找单站点账号，再找默认账号。 */
export async function getCredential(id, allowDefault = true) {
  if (id.startsWith('scholarone:')) return (await getCredentials(id, allowDefault))[0] || null;
  const { creds = {} } = await readVault();
  if (creds[id]) return { id, ...credentialRows(creds[id])[0] };
  // 通用的 aip 账号只给 AIP 期刊用：SIAM 是另一家出版社
  if (allowDefault && id.startsWith('aip:') && !pxpNeedsGrant(id.slice(4)) && creds.aip)
    return { id: 'aip', ...credentialRows(creds.aip)[0] };
  return null;
}

export async function setCredential(id, username, password, source = 'manual') {
  let saved = false;
  await updateVault(async (v, patch) => {
    if (id.startsWith('scholarone:'))
      id = s1Credentials(v.creds || {}, id.slice(11)).find((c) => sameLogin(c, { username }))?.id || id.toLowerCase();
    const login = await loginOwner(id, username);
    if (login) {
      const { removedAccounts = {} } = await chrome.storage.local.get('removedAccounts');
      if (removedAccounts[login.accountId]) {
        if (source !== 'manual') return;
        delete removedAccounts[login.accountId];
        patch.removedAccounts = removedAccounts;
      }
    }
    if (id === 'ieee' || id.startsWith('scholarone')) {
      const platform = id === 'ieee' ? 'rex' : 'scholarone';
      const state = await getPlatformState(platform);
      if (state.rotationStopped) patch['state:' + platform] = resumeRotation(state);
    }
    v.creds ||= {};
    const rows = login ? credentialRows(v.creds[id]) : [];
    const next = { username, password, savedAt: Math.max(Date.now(), (rows[0]?.savedAt || 0) + 1), source };
    v.creds[id] = packRows([next, ...rows.filter((c) => !sameLogin(c, next))]);
    if (id.startsWith('scholarone:')) for (const key of s1CredentialIds(v.creds, id.slice(11))) {
      if (key === id) continue;
      const keep = credentialRows(v.creds[key]).filter((c) => !sameLogin(c, next));
      if (keep.length) v.creds[key] = packRows(keep);
      else delete v.creds[key];
    }
    saved = true;
  });
  return saved;
}

// 用户主动移除与内部清理凭据分开。确认期间若这行换成了别人，不删除新账号。
export async function removeAccount(id, savedAt, removePapers, accountId) {
  let removed = false;
  await updateVault(async (v, patch) => {
    const rows = credentialRows(v.creds?.[id]);
    const owners = await Promise.all(rows.map((c) => loginOwner(id, c.username)));
    const index = accountId ? owners.findIndex((o) => o.accountId === accountId) : 0;
    const cred = rows[index];
    const s1 = id.startsWith('scholarone') && await getPlatformState('scholarone');
    const site = id.slice(11);
    const session = !cred && s1?.authors?.[site]?.[accountId];
    if (!cred && (!session || session.loginId)) return;
    if (savedAt != null && savedAt !== (cred?.savedAt ?? session.at)) return;
    const { items = {}, removedItems = {}, accountLinks = {}, removedAccounts = {} } =
      await chrome.storage.local.get(['items', 'removedItems', 'accountLinks', 'removedAccounts']);
    if (cred) accountId = owners[index].accountId;
    const keys = [
      ...removeOwned(items, accountLinks, accountId, removePapers),
      ...removeOwned(removedItems, accountLinks, accountId, removePapers),
    ];
    const linked = session ? [session] : Object.values(s1?.authors || {}).flatMap(rows =>
      Object.values(rows).filter(row => row.loginId === accountId));
    const identities = linked.flatMap(row => [row.user, row.person]).filter(Boolean);
    removedAccounts[accountId] = { id, keys, ...(identities.length && { identities }),
      ...(session && { session: session.session, person: session.person }) };
    for (const it of Object.values(removedItems)) if (!removedItems[it.removedWith]) delete it.removedWith;
    if (s1 && cred && s1.authors) {
      // 保留站内编号与已移除登录的关联，避免无密码回跳时复活这个账号。
      for (const [journal, token] of Object.entries(s1.tokens || {})) {
        if (s1.authors[journal]?.[token.accountId]?.loginId === accountId) delete s1.tokens[journal];
      }
      patch['state:scholarone'] = s1;
    }
    if (v.s1Labels) {
      delete v.s1Labels[accountId];
      for (const [key, link] of Object.entries(accountLinks)) if (link.loginId === accountId) delete v.s1Labels[key];
      if (!Object.keys(v.s1Labels).length) delete v.s1Labels;
    }
    if (session) {
      delete s1.authors[site][accountId];
      if (s1.tokens?.[site]?.accountId === accountId) delete s1.tokens[site];
      patch['state:scholarone'] = s1;
    } else {
      rows.splice(index, 1);
      if (rows.length) v.creds[id] = packRows(rows);
      else delete v.creds[id];
    }
    Object.assign(patch, { removedAccounts, items, removedItems });
    removed = true;
  });
  return removed;
}

export async function removeCredential(id) {
  if (id === 'imrpress') await chrome.storage.session.remove('imrpressToken');
  await updateVault((v) => {
    if (v.creds) delete v.creds[id];
  });
}

export async function getElsevierIds() {
  return (await readVault()).elsevier || [];
}

/** 其他凭编号查询的平台（IOP 稿件号、APS 稿件号|作者姓）。和 Elsevier 链接一样加密保存。 */
export async function getTrackIds(kind) {
  return (await readVault()).track?.[kind] || [];
}

/** 给界面用的账号摘要，不含密码。 */
export async function credentialSummary(vault) {
  const { creds = {}, elsevier = [], track = {} } = vault ?? await readVault();
  const out = {};
  for (const [id, entry] of Object.entries(creds)) {
    const rows = credentialRows(entry);
    out[id] = packRows(await Promise.all(rows.map(async (c) => ({
      username: c.username, savedAt: c.savedAt, source: c.source, ...(c.rejected && { rejected: true }),
      ...(supportsOwners(id) && { accountId: (await loginOwner(id, c.username)).accountId }),
    }))));
  }
  return { creds: out, elsevierCount: elsevier.length, trackCounts: Object.fromEntries(Object.entries(track).map(([k, v]) => [k, v.length])) };
}

export function clearVault() {
  return serial(async () => {
    await chrome.storage.local.remove('vault');
    await deleteVaultDatabase();
  });
}

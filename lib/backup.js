// 备份文件：把账号、设置、已连接的平台和稿件记录导出到一个用你自己的密码加密的文件，在别的电脑上恢复。
// 凭证库平时用本机生成、不能导出的密钥加密（lib/vault.js），换台电脑解不开，所以备份要用你设的密码另外加密。
// 文件格式（JSON）：{ format: 'mituan-backup', v: 1, kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations, salt }, iv, ct }
// 密码忘了就无法恢复：不保存密码，也没有找回的办法。
// 恢复的文件不可信（可能被改过，或来自别人）：这里只认格式对的内容，并按字段白名单重建，坏数据进不了存储。

import { deletedKeys, isAccountId, loginOwner, mergeOwners, ownersOf, removeOwned, supportsOwners } from './accounts.js';
import { syncAuthorLink } from './s1-accounts.js';
import { journalXFolder } from './journalx.js';
import { parseIds, passwordKinds } from './tracking.js';
import { INTERVALS } from './store.js';
import { IMR_STAGES, DOVE_SECTIONS, SCICLOUD_SECTIONS, isEndChoice, journalKey } from './normalize.js';
import { parseS1Site, s1ItemKey } from './hosts.js';
import { CRED_ID, toB64, fromB64, credentialRows, packRows, sameLogin } from './vault.js';

const BACKUP_FORMAT = 'mituan-backup';
export const MIN_PASSWORD = 8;
const ITERATIONS = 600000; // OWASP 2023 对 PBKDF2-SHA256 的建议
const MAX_ITERATIONS = 2000000; // 读别人的文件时的上限：再大就是想把浏览器卡住


async function deriveKey(password, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

class BackupError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code; // weak-password：密码太短；bad-file：不是备份文件或已损坏；bad-password：密码不对（或密文被改过）
  }
}

export const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

/** 把 data 加密成备份文件的文本。 */
export async function sealBackup(data, password) {
  if ((password || '').length < MIN_PASSWORD) throw new BackupError('weak-password', `备份密码至少 ${MIN_PASSWORD} 位`);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, ITERATIONS);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(data)));
  return JSON.stringify({ format: BACKUP_FORMAT, v: 1, kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: ITERATIONS, salt: toB64(salt) }, iv: toB64(iv), ct: toB64(ct) }, null, 1);
}

/** 解开备份文件；不是备份文件、密码不对时抛 BackupError。返回的是对象，内容仍要经过下面的清洗。 */
export async function openBackup(text, password) {
  const bad = () => new BackupError('bad-file', '不是 mituan 的备份文件，或者文件已损坏');
  let f, salt, iv, ct;
  try {
    f = JSON.parse(text);
    if (f?.format !== BACKUP_FORMAT || f.v !== 1 || f.kdf?.name !== 'PBKDF2' || f.kdf.hash !== 'SHA-256') throw 0;
    if (!Number.isInteger(f.kdf.iterations) || f.kdf.iterations < 100000 || f.kdf.iterations > MAX_ITERATIONS) throw 0;
    [salt, iv, ct] = [f.kdf.salt, f.iv, f.ct].map((x) => (typeof x === 'string' ? fromB64(x) : null));
    if (!salt || salt.length < 16 || iv?.length !== 12 || !ct || ct.length < 17) throw 0;
  } catch {
    throw bad();
  }
  let plain;
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await deriveKey(password || '', salt, f.kdf.iterations), ct);
  } catch {
    throw new BackupError('bad-password', '备份密码不对，或者文件已损坏');
  }
  try {
    const data = JSON.parse(new TextDecoder().decode(plain));
    if (isObj(data) && (!data.app || data.app === 'mituan') && (isObj(data.items) || isObj(data.vault))) return data;
  } catch {}
  throw bad();
}

const str = (x, max = 500) => (typeof x === 'string' && x.length <= max ? x : null);
const num = (x) => (Number.isFinite(x) && x >= 0 && x <= 8.64e15 ? x : null);
const own = (o, k) => isObj(o) && Object.hasOwn(o, k);

export const strArr = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string') : []);
function cleanOwner(o) {
  if (!isObj(o) || !isAccountId(o.accountId)) return null;
  const name = str(o.shortName, 300)?.split('@')[0];
  return { accountId: o.accountId, ...(isAccountId(o.loginId) && o.loginId !== o.accountId && { loginId: o.loginId }), ...(name && { shortName: name }) };
}

function cleanOwners(it) {
  const owners = ownersOf(it);
  return Array.isArray(owners) ? owners.map(cleanOwner).filter(Boolean) : [];
}

/** 备份里的凭证库：只认已知的账号 id、非空的用户名和密码，链接和稿件号按各平台的格式重新解析。 */
export function cleanVault(v) {
  const creds = {};
  for (const [id, entry] of Object.entries(isObj(v?.creds) ? v.creds : {})) {
    if (!CRED_ID.test(id) || !isObj(entry)) continue;
    const rows = [];
    const extra = supportsOwners(id) && Array.isArray(entry.others) ? entry.others : [];
    for (const c of [entry, ...extra]) {
      if (typeof c?.username !== 'string' || !c.username.trim() || typeof c.password !== 'string' || !c.password ||
          c.username.length >= 300 || c.password.length >= 300 || rows.some((r) => sameLogin(r, c))) continue;
      rows.push({ username: c.username.trim(), password: c.password, savedAt: num(c.savedAt) ?? 0, source: 'backup',
        ...(c.rejected === true && supportsOwners(id) && { rejected: true }) });
    }
    if (rows.length) creds[id] = packRows(rows);
  }
  const track = {};
  for (const kind of ['iop', 'aps', 'ams']) {
    const ids = parseIds(kind, strArr(v?.track?.[kind]).join('\n'));
    if (ids.length) track[kind] = ids;
  }
  for (const kind of passwordKinds) {
    if (!Array.isArray(v?.track?.[kind])) continue;
    const entries = new Map();
    for (const row of v.track[kind]) {
      const [id] = parseIds(kind, str(row?.id) || '');
      if (id && str(row.password)) entries.set(id, { id, password: row.password, ...(kind === 'cmsworkshops' && row.rejected === true && { rejected: true }) });
    }
    if (entries.size) track[kind] = [...entries.values()];
  }
  return { creds, elsevier: parseIds('elsevier', strArr(v?.elsevier).join('\n')), track };
}

export function cleanJournalAbbrs(source) {
  const out = {};
  if (!isObj(source)) return out;
  for (const [key, value] of Object.entries(source)) {
    if (!str(key, 1000) || key !== journalKey(key) || key === 'constructor' || key === 'prototype') continue;
    const abbr = str(value, 32)?.trim();
    if (abbr && !/[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(abbr)) out[key] = abbr;
  }
  return out;
}

/** 备份里的设置：逐项检查，认不出的不恢复。 */
export function cleanSettings(s) {
  const out = {};
  if (typeof s?.notify === 'boolean') out.notify = s.notify;
  if (typeof s?.reviews === 'boolean') out.reviews = s.reviews;
  if (typeof s?.captureLogins === 'boolean') out.captureLogins = s.captureLogins;
  for (const key of ['ratePrompted', 'ratedStore', 'starredGithub']) if (s?.[key] === true) out[key] = true;
  if (['auto', 'zh', 'en'].includes(s?.lang)) out.lang = s.lang;
  if (INTERVALS.includes(s?.interval)) out.interval = s.interval;
  const sites = strArr(s?.scholaroneSites).map(parseS1Site).filter(Boolean);
  if (sites.length) out.scholaroneSites = sites;
  const confids = (Array.isArray(s?.tcctConfids) ? s.tcctConfids : []).filter((x) => Number.isInteger(x) && x > 0);
  if (confids.length) out.tcctConfids = confids;
  return out;
}

/**
 * 把备份里的凭证库（已经过 cleanVault 清洗）并进本机的：同一个账号两边都有时
 * 保留保存时间更晚的，一样新时保留本机的；Elsevier 链接、IOP/APS 稿件号取并集。返回新的凭证库和从备份采用了几个账号。
 */
export function mergeVault(local, backup) {
  const creds = { ...(local.creds || {}) };
  let taken = 0, additional = 0;
  for (const [id, entry] of Object.entries(backup.creds)) {
    const rows = credentialRows(creds[id]);
    const adopted = new Set();
    for (const c of credentialRows(entry)) {
      const i = rows.findIndex((r) => !supportsOwners(id) || sameLogin(r, c));
      if (i >= 0 && rows[i].savedAt >= c.savedAt) continue;
      if (i >= 0) rows.splice(i, 1);
      rows.push(c);
      adopted.add(c);
    }
    rows.sort((a, b) => b.savedAt - a.savedAt);
    creds[id] = packRows(rows);
    if (adopted.delete(rows[0])) taken++;
    additional += adopted.size;
  }
  const track = { ...(local.track || {}) };
  for (const [k, ids] of Object.entries(backup.track)) {
    const old = own(track, k) ? track[k] : [];
    track[k] = passwordKinds.includes(k) ? [...new Map([...ids, ...old].map((x) => [x.id, x])).values()] : [...new Set([...old, ...ids])];
  }
  return { vault: { ...local, creds, elsevier: [...new Set([...(local.elsevier || []), ...backup.elsevier])], track }, taken, additional };
}

/** 一条稿件记录按白名单重建；不像稿件的返回 null。extra（审稿人统计等）不恢复，下次查询会重新取到。 */
function cleanItem(key, it, platforms) {
  if (!isObj(it) || !platforms.has(it.platform) || !key.startsWith(`${it.platform}:`) || key.length > 300) return null;
  const status = str(it.status);
  if (status == null) return null;
  const out = { key, platform: it.platform, status };
  mergeOwners(out, cleanOwners(it));
  if (it.platform === 'spie' && /^\d{9}$/.test(it.section)) out.section = String(it.section);
  if (it.platform === 'science' && it.section === 'To-do list') out.section = it.section;
  if (it.platform === 'dove' && Object.hasOwn(DOVE_SECTIONS, it.section)) out.section = it.section;
  if (it.platform === 'scicloud' && typeof it.section === 'string' && Object.hasOwn(SCICLOUD_SECTIONS, it.section)) out.section = it.section;
  if (it.platform === 'imrpress' && typeof it.section === 'string' && Object.hasOwn(IMR_STAGES, it.section)) out.section = it.section;
  if (it.platform === 'manuscriptmanager' && ['in-review', 'awaiting-revision', 'decided'].includes(it.section)) out.section = it.section;
  if (it.platform === 'nestor' && ['To-do list', 'In progress', 'Finished'].includes(it.section)) out.section = it.section;
  for (const k of ['venue', 'manuscriptId', 'title', 'site', 'resubmittedAs']) if (str(it[k], 1000) != null) out[k] = it[k];
  if (isObj(it.edits)) {
    const edits = Object.fromEntries(['title', 'venue'].filter((k) => str(it.edits[k], 1000)?.trim()).map((k) => [k, it.edits[k].trim()]));
    if (Object.keys(edits).length) out.edits = edits;
  }
  for (const k of ['submittedAt', 'updatedAt', 'decidedAt', 'publishedAt', 'firstSeenAt', 'lastSeenAt', 'lastChangedAt']) if (num(it[k]) != null) out[k] = it[k];
  if (['elsevier', 'ams'].includes(it.platform) && /^[a-f0-9]{64}$/.test(it.trackRef)) out.trackRef = it.trackRef;
  const unlinked = strArr(it.unlinked).filter((x) => x.length <= 300).slice(0, 50);
  if (unlinked.length) out.unlinked = unlinked; // 你点过「不是同一篇」的稿件
  const m = it.manualEnd;
  if (isObj(m) && isEndChoice(m.stage) && str(m.status) != null && num(m.at) != null) {
    out.manualEnd = { stage: m.stage, status: m.status, at: m.at };
    if (m.invalidated || m.status !== status) out.manualEnd.invalidated = true;
  }
  if (it.platform !== 'ams' && str(it.url, 2000) && URL.canParse(it.url)) {
    if (/^https:\/\//.test(it.url) || (it.platform === 'web' && journalXFolder(out.site, it.url))) out.url = it.url;
  }
  if (Array.isArray(it.people)) out.people = it.people.filter((p) => str(p?.role, 20) && str(p?.name, 200)).map((p) => ({ role: p.role, name: p.name })).slice(0, 20);
  out.history = (Array.isArray(it.history) ? it.history : [])
    .filter((h) => num(h?.at) != null && str(h.status) != null)
    .map((h) => ({
      at: h.at, status: h.status,
      ...(num(h.siteAt) != null && { siteAt: h.siteAt }),
      ...(str(h.from) != null && { from: h.from }),
      ...(h.initial === true && { initial: true }),
      ...(str(h.review, 100) != null && { review: h.review }),
      ...(str(h.reviewFrom, 100) != null && { reviewFrom: h.reviewFrom }),
    }))
    .slice(-60);
  if (!out.history.length) out.history = [{ at: out.firstSeenAt || Date.now(), status, initial: true }];
  return out;
}

// 同一篇只补归属，不覆盖本机状态或历史。
export function mergeItemOwners(local, backup) {
  for (const [key, it] of Object.entries(local)) {
    const other = backup?.[key];
    if (it.platform === other?.platform) mergeOwners(it, cleanOwners(other));
  }
}

// 备份中的删除键只能作用于该账号原本能读取的站点。
function keyPrefix(id) {
  if (id === 'ieee') return 'rex:';
  if (id === 'emsubmit') return 'web:editorialmanager.com/';
  if (id.startsWith('em:')) return 'web:editorialmanager.com/' + id.slice(3) + ':';
  return id + ':';
}

// 恢复是合并。本机已移除账号不能从旧备份带回，本机已重新添加的也不被旧备份移除。
export async function restoreAccounts(local, b, creds, incoming) {
  const accountLinks = { ...local.accountLinks };
  const removedAccounts = { ...local.removedAccounts };
  for (const [key, value] of Object.entries(isObj(b.accountLinks) ? b.accountLinks : {})) {
    const owner = cleanOwner(value);
    if (owner?.accountId === key && owner.loginId) accountLinks[key] ||= owner;
  }
  // 以本机已核验的绑定（含已解绑）校正旧备份，空设备待作者页确认登录名。
  for (const rows of Object.values(local['state:scholarone']?.authors || {}))
    for (const [id, row] of Object.entries(rows)) syncAuthorLink(accountLinks, id, row.loginId);
  for (const [key, entry] of Object.entries(isObj(b.removedAccounts) ? b.removedAccounts : {})) {
    const id = isObj(entry) ? entry.id : entry;
    if (!isAccountId(key) || !CRED_ID.test(id) || !supportsOwners(id)) continue;
    const saved = await Promise.all(credentialRows(creds?.[id]).map((c) => loginOwner(id, c.username)));
    if (saved.some((o) => o.accountId === key)) continue;
    const prefix = s1ItemKey(keyPrefix(id));
    const keys = strArr(entry.keys).map(s1ItemKey).filter((k) => k.length <= 300 && k.startsWith(prefix));
    if (!isObj(entry)) { removedAccounts[key] ||= id; continue; }
    const old = removedAccounts[key];
    const identities = id.startsWith('scholarone') && [...new Set([...(old?.identities || []), ...strArr(entry.identities),
      old?.person, entry.person, old?.user, entry.user].filter(isAccountId))];
    removedAccounts[key] = { id, keys: [...new Set([...(old?.keys || []), ...keys])],
      ...(identities?.length && { identities }), ...(old?.session && { session: old.session, person: old.person }) };
  }
  for (const [id, entry] of Object.entries(incoming)) {
    if (!supportsOwners(id)) continue;
    const keep = [];
    for (const c of credentialRows(entry))
      if (!removedAccounts[(await loginOwner(id, c.username)).accountId]) keep.push(c);
    if (keep.length) incoming[id] = packRows(keep);
    else delete incoming[id];
  }
  return { accountLinks, removedAccounts };
}

export function restoreItems(local, b, known, links) {
  const items = local.items || {};
  const removedItems = { ...local.removedItems };
  const existing = { ...items, ...removedItems };
  const paused = Object.fromEntries(Object.entries(isObj(b.removedItems) ? b.removedItems : {}).map(([k, it]) => [s1ItemKey(k), it]));
  const archived = newItems(existing, paused, known);
  const add = newItems({ ...removedItems, ...archived }, b.items, known);
  for (const id of Object.keys(local.removedAccounts || {})) {
    removeOwned(add, links, id, true);
    removeOwned(archived, links, id, true);
  }
  for (const key of deletedKeys(local.removedAccounts || {})) {
    if (!ownersOf(add[key]).length) delete add[key];
    if (!ownersOf(archived[key]).length) delete archived[key];
  }
  // 先过滤本机已删账号的稿件，组内主记录仍在才能隐藏其余来源。
  for (const [key, it] of Object.entries(archived)) {
    const group = s1ItemKey(str(paused[key].removedWith, 300) || '');
    if (group && Object.hasOwn(archived, group) && !paused[group].removedWith) it.removedWith = group;
  }
  mergeItemOwners(items, add);
  for (const key of Object.keys(items)) delete add[key];
  return { add, removedItems: { ...removedItems, ...archived } };
}

/** 备份里本机还没有的稿件记录（本机已有的不被旧备份覆盖）。platforms：认识的平台 id。 */
export function newItems(local, backup, platforms) {
  const out = {};
  for (const [key, it] of Object.entries(isObj(backup) ? backup : {})) {
    const k = s1ItemKey(key);
    if (Object.hasOwn(local, k)) continue;
    const clean = cleanItem(k, it, platforms);
    if (clean?.platform === 'scholarone' && clean.site) clean.site = clean.site.toLowerCase();
    if (clean) out[k] = clean;
  }
  return out;
}

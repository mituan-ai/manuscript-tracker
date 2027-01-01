// 收集本机备份、合并恢复和升级旧记录。文件加解密与字段校验见 backup.js。
import { migrateS1 } from '../adapters/scholarone.js';
import { hotcrpPage } from './hotcrp.js';
import { EJP_FAMILIES, ejpFamily, ejpItemSite, ejpCredFamily, ejpOff, peerConnected } from './ejp.js';
import { migrateEjp } from '../adapters/aip.js';
import { MSTRACK, parseS1Site, s1Sites, SESSION_SITES, pxpSite, PXP_SITE, emJournal, emJournalCode } from './hosts.js';
import { rekeyLegacy } from '../adapters/web.js';
import { journalXLabel } from './journalx.js';
import { ojsPage } from './ojs.js';
import { siteOf, listUrl, NATIVE_HOSTS, cut, sameOrigin } from './scan.js';
import { emSite, migrateEm } from './em.js';
import { mergeOwners } from './accounts.js';
import { readVault, updateVault } from './vault.js';
import { stripTrackingUrls } from './tracking.js';
import { mergeVault, cleanVault, cleanSettings, cleanJournalAbbrs, strArr, isObj, restoreAccounts, restoreItems } from './backup.js';
import { serial, getSettings, clearReviews } from './store.js';
import { FAMILY_CHOICES } from './view.js';
import { validUnit } from './pause.js';
import { ADAPTERS, byId, adapterOfCred } from './platforms.js';
import { syncWebScripts, syncLoginScripts } from './content-scripts.js';

// 升级与导入都要把旧入口的稿件合并到现有站点。改动和稿件一起写回。
function migrateSources(patch, web, aip, restoredSites) {
  const em = migrateEm(patch.items, web, restoredSites);
  const ejp = migrateEjp(patch.items, web, aip);
  if (em || ejp) patch['state:web'] = web;
  if (ejp) patch['state:aip'] = aip;
}

export function migrate() {
  return serial(async () => {
    const { settings, items = {}, removedItems = {}, removedAccounts = {}, 'state:scholarone': s1 = {}, 'state:rex': rexState = {},
      'state:web': web = {}, 'state:aip': aip = {} } = await chrome.storage.local.get(
      ['settings', 'items', 'removedItems', 'removedAccounts', 'state:scholarone', 'state:rex', 'state:web', 'state:aip']);
    migrateS1(items, removedItems, removedAccounts, s1, rexState);
    for (const it of Object.values(items)) if (it.platform === 'rex') mergeOwners(it, []);
    const patch = { items, removedItems, removedAccounts, 'state:scholarone': s1, 'state:rex': rexState };
    if (settings?.scholaroneSites) patch.settings = { ...settings, scholaroneSites: s1Sites(settings.scholaroneSites) };
    await stripTrackingUrls(items);
    migrateSources(patch, web, aip);
    await chrome.storage.local.set(patch);
  });
}

const sessionIds = Object.keys(SESSION_SITES);
const recordKeys = ['items', 'removedItems', 'removedAccounts', 'accountLinks', 'journalAbbrs', 'state:web', 'state:scholarone',
  ...sessionIds.map(id => 'state:' + id)];

/** 备份内容：账号、设置、已连接的平台、添加的网站和稿件记录。不含日志和各网站的登录会话（换台电脑本来就要重新登录）。 */
export async function collectBackup() {
  const stored = await chrome.storage.local.get(recordKeys);
  const { items = {}, removedItems = {}, removedAccounts = {}, accountLinks = {} } = stored;
  const sessions = {};
  for (const id of sessionIds) {
    const st = stored['state:' + id] || {};
    const sites = () => Object.fromEntries(Object.entries(st.sites || {}).filter(([, s]) => s.okAt)
      .map(([site, s]) => [site, { journal: s.journal }]));
    if (id === 'aip') {
      const offFamilies = ejpOff(st);
      if (st.connected || offFamilies.length) sessions.aip = {
        connected: !!st.connected, offFamilies, peerConnected: peerConnected(st), sites: sites(),
      };
    } else if (st.off) sessions[id] = { off: true };
    else if (st.connected) {
      const details = SESSION_SITES[id].journalFromPage ? { journals: Object.keys(st.sites || {}) }
        : id === 'yiigle' ? { journal: st.journal }
        : id === 'emsubmit' ? { journal: emJournalCode(st.journal) } : { sites: sites() };
      if (id === 'manuscriptmanager') details.versions = Object.fromEntries(details.journals.map(code => [code, st.sites[code].version]));
      sessions[id] = { connected: true, ...details };
    }
  }
  const pages = Object.values(stored['state:web']?.pages || {}).map(({ site, url, journal, more, family }) =>
    ({ site, url: listUrl(url), journal, more: (more || []).map(listUrl), family }));
  for (const it of [...Object.values(items), ...Object.values(removedItems)]) if (it.platform === 'web' && it.url) it.url = listUrl(it.url);
  const s1Families = stored['state:scholarone']?.families || {};
  // 推送地址和密钥仅供本机使用，换设备需重新授权。
  const { push, phones, ...settings } = await getSettings();
  const journalAbbrs = cleanJournalAbbrs(stored.journalAbbrs);
  // 登录会话的显示名和会话本身一样，只保留在本机。
  const { s1Labels, ...vault } = await readVault();
  return { app: 'mituan', version: chrome.runtime.getManifest().version, exportedAt: Date.now(), vault, settings, sessions, pages, s1Families, items, removedItems, removedAccounts, accountLinks, journalAbbrs };
}

function restoreEjp(st, src, creds, items) {
  // 本机主动断开的不从旧备份加回，备份中的断开也不能抹掉本机已有的连接。
  const sites = { ...st.sites };
  const used = new Set([...Object.keys(sites).map(ejpFamily), ...Object.keys(creds).map(ejpCredFamily)]);
  for (const it of Object.values(items)) if (it.platform === 'aip') used.add(ejpFamily(ejpItemSite(it)));
  if (peerConnected(st)) used.add('aip');
  const blocked = src.off ? EJP_FAMILIES : strArr(src.offFamilies);
  const localOff = ejpOff(st);
  const offFamilies = EJP_FAMILIES.filter((f) => localOff.includes(f) || (blocked.includes(f) && !used.has(f)));
  if (src.connected === true && !src.off && isObj(src.sites)) {
    for (const [site, data] of Object.entries(src.sites)) {
      if (PXP_SITE.test(site) && !sites[site] && !offFamilies.includes(ejpFamily(site)))
        sites[site] = { journal: cut(data?.journal || site, 120), addedAt: Date.now(), okAt: 1 };
    }
  }
  const peer = peerConnected(st) || (!offFamilies.includes('aip') && src.connected === true && peerConnected(src) === true);
  return { ...st, sites, off: false, offFamilies, peerConnected: peer, connected: peer || Object.keys(sites).length > 0 };
}

function restoreSessions(sessions, stored, patch, result) {
  for (const [id, def] of Object.entries(SESSION_SITES)) {
    const src = sessions?.[id];
    if (!src || id === 'aip') continue;
    const st = stored['state:' + id] || {};
    if (st.off) continue;
    if (src.off && !st.connected) patch[`state:${id}`] = { ...st, off: true, connected: false };
    if (src.connected !== true || src.off) continue;
    if (def.journalFromPage) {
      const sites = { ...st.sites };
      for (const code of strArr(src.journals).filter(def.validJournal)) {
        if (Object.hasOwn(sites, code)) continue;
        if (id === 'manuscriptmanager') {
          const version = src.versions?.[code];
          if (typeof version === 'string' && /^v\d+$/.test(version)) sites[code] = { journal: code, version };
        } else sites[code] = { journal: id === 'scicloud' ? code : code.toUpperCase() };
      }
      if (!Object.keys(sites).length) continue;
      st.sites = sites;
    }
    if (id === 'yiigle' && !st.journal) {
      if (typeof src.journal !== 'string' || !/^[\w-]{1,64}$/.test(src.journal)) continue;
      st.journal = src.journal;
    }
    if (!st.connected) result.platforms.push(def.name);
    patch[`state:${id}`] = { ...st, connected: true, off: false,
      ...(id === 'emsubmit' && !st.journal && { journal: emJournalCode(src.journal) }) };
  }
}

function restorePages(source, webState, off, patch, result) {
  const pages = { ...webState.pages };
  const restoredSites = new Map();
  const blockedPages = new Set();
  for (const p of Array.isArray(source) ? source : []) {
    if (!URL.canParse(p?.url)) continue;
    const u = new URL(p.url);
    const site = hotcrpPage(p) || ojsPage(p) ? p.site : siteOf(u.href);
    if (pxpSite(u.href) && off.includes(ejpFamily(u.hostname))) {
      blockedPages.add(site);
      continue;
    }
    if (!/^https?:$/.test(u.protocol) || NATIVE_HOSTS.test(u.hostname) || u.href.startsWith(MSTRACK) || emJournal(u.href) || Object.hasOwn(pages, site)) continue;
    // 旧备份没有添加时间，按备份顺序保留第一条的原站点键和本机标记。
    if (emSite(p.site) === site) restoredSites.set(site, p.site);
    pages[site] = { site, url: listUrl(u.href), journal: cut(p.journal || journalXLabel(site), 120), more: strArr(p.more).filter((x) => sameOrigin(x, u.origin)).map(listUrl).slice(0, 5), addedAt: Date.now(), ...(FAMILY_CHOICES.web.includes(p.family) && { family: p.family }) };
    result.pages++;
  }
  if (result.pages) patch['state:web'] = { ...webState, pages };
  return { restoredSites, blockedPages };
}

// 先生成完整变更，再将密文、设置和稿件一次提交。
export async function restoreBackup(b, alive, replace) {
  const backup = cleanVault(b.vault);
  const settings = cleanSettings(b.settings);
  settings.pausedChecks = strArr(b.settings?.pausedChecks).filter(unit => validUnit(unit, byId));
  const result = { accounts: 0, links: 0, platforms: [], pages: 0, items: 0, lang: settings.lang || null };
  await updateVault(async (v, patch) => {
    const count = (x) => (x.elsevier || []).length + Object.values(x.track || {}).flat().length;
    const stored = await chrome.storage.local.get(recordKeys);
    const disconnected = new Set(sessionIds.filter(id => stored['state:' + id]?.off));
    const { items = {} } = stored;
    Object.assign(patch, await restoreAccounts(stored, b, v.creds, backup.creds));
    const local = stored['state:aip'] || {};
    const srcEjp = b.sessions?.aip;
    const ejp = srcEjp ? restoreEjp(local, srcEjp, v.creds || {}, items) : local;
    if (srcEjp) {
      patch['state:aip'] = ejp;
      if (ejp.connected && !local.connected) result.platforms.push(SESSION_SITES.aip.name);
    }
    const off = ejpOff(ejp);
    for (const id of Object.keys(backup.creds))
      if (disconnected.has(adapterOfCred(id)) || off.includes(ejpCredFamily(id))) delete backup.creds[id];
    const merged = mergeVault(v, backup);
    result.accounts = merged.taken + merged.additional;
    result.links = count(merged.vault) - count(v);
    const cur = await getSettings();
    for (const k of ['scholaroneSites', 'tcctConfids', 'pausedChecks']) if (settings[k]) settings[k] = [...new Set([...cur[k], ...settings[k]])];
    patch.settings = { ...cur, ...settings, captureLogins: cur.captureLogins && (settings.captureLogins ?? true) };
    patch.journalAbbrs = { ...cleanJournalAbbrs(b.journalAbbrs), ...stored.journalAbbrs };

    restoreSessions(b.sessions, stored, patch, result);
    const webState = stored['state:web'] || {};
    const { restoredSites, blockedPages } = restorePages(b.pages, webState, off, patch, result);
    const chosen = Object.entries(isObj(b.s1Families) ? b.s1Families : {}).filter(([site, f]) => parseS1Site(site) === site && FAMILY_CHOICES.s1.includes(f)).slice(0, 500);
    if (chosen.length) {
      const st = stored['state:scholarone'] || {};
      patch['state:scholarone'] = { ...st, families: { ...Object.fromEntries(chosen), ...st.families } };
    }
    const known = new Set(ADAPTERS.map(a => a.id).filter(id => !disconnected.has(id)));
    known.add('elsevierCN'); // 只从手动查询页读取，不在后台调度列表中
    const { add, removedItems } = restoreItems(stored, b, known, patch.accountLinks);
    patch.removedItems = removedItems;
    await stripTrackingUrls(removedItems);
    for (const [key, it] of Object.entries(add)) {
      if (it.platform === 'aip' && off.includes(ejpFamily(ejpItemSite(it)))) delete add[key];
      if (it.platform === 'web' && blockedPages.has(it.site)) delete add[key];
      if (it.platform === 'web' && it.url) it.url = listUrl(it.url);
    }
    result.items = Object.keys(add).length;
    patch.items = { ...items, ...add };
    await stripTrackingUrls(patch.items);
    rekeyLegacy(patch.items);
    migrateSources(patch, patch['state:web'] || webState, ejp, restoredSites);
    return merged.vault;
  }, { alive, replace });
  if (settings.reviews === false) await serial(() => clearReviews());
  if (!alive()) throw new Error('Cancelled');
  await Promise.all([syncWebScripts(), syncLoginScripts()]).catch(() => { result.scriptError = true; });
  return result;
}

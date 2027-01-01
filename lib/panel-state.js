// 为面板和弹窗读取本地状态。隔离损坏的存储键，只向界面返回账号摘要。
import { scholaroneReadStatus } from '../adapters/scholarone.js';
import { trackRef } from '../adapters/elsevier.js';
import { ejpOff, peerConnected, ejpChecks } from './ejp.js';
import { backgroundAllowed, ELSEVIER_CN_QUERY, ejpConnectPermission, s1SiteKey, s1Sites, s1Ungranted, SITE_PERMISSION, SESSION_SITES, LOGIN_PERMISSION, queryOrigins, pxpNeedsGrant } from './hosts.js';
import { originPattern } from '../adapters/web.js';
import { manuscriptIdOf } from './em-match.js';
import { orcidInfo } from './orcid.js';
import { L } from './i18n.js';
import { accountView } from './accounts.js';
import { s1Credentials, credentialRows, sameLogin, credentialSummary, readVault } from './vault.js';
import { isObj } from './backup.js';
import { withTimeout } from './timeout.js';
import { DEFAULT_SETTINGS, getSettings } from './store.js';
import { STAGES, withWebFamilies } from './normalize.js';
import { familyOfS1, makeS1Clues } from './view.js';
import { ADAPTERS } from './platforms.js';
import { ieeeAccountHints } from './ieee-hints.js';

async function webPages({ pages = {} }) {
  return Promise.all(
    Object.values(pages)
      .sort((a, b) => a.addedAt - b.addedAt)
      .map(async (p) => {
        const host = new URL(p.url).hostname;
        if (!backgroundAllowed(p.url)) return { ...p, host, granted: false, pageOnly: true };
        return { ...p, host, granted: await chrome.permissions.contains({ origins: [originPattern(p.url)] }) };
      }),
  );
}

/** 密码被拒的期刊（ScholarOne、AIP 各期刊分开记）：只算现在仍在用被拒那个账号的（改了密码、删了账号的不算）。记号是「账号 id@保存时间」，和适配器里的一致。 */
export function rejectedSites(platform, rejected, creds) {
  return Object.entries(rejected || {}).filter(([site, stamp]) => {
    if (platform === 'scholarone') {
      if (!s1SiteKey(site)) return false;
      const rows = s1Credentials(creds, site);
      if (rows.length) return rows.some((c) => stamp === `${c.id}@${c.savedAt}`);
    }
    if (platform === 'aip' && pxpNeedsGrant(site) && !creds['aip:' + site]) return false;
    const id = creds[`${platform}:${site}`] ? `${platform}:${site}` : platform;
    return creds[id] && stamp === `${id}@${creds[id].savedAt}`;
  }).map(([site]) => site);
}

async function sessionView(id, st, creds) {
  if (!st.connected) return null;
  const sites = st.sites || {};
  const rejected = rejectedSites(id, st.rejected, creds);
  const session = {
    journals: Object.values(sites).filter(s => s.okAt).map(s => s.journal),
    sites: Object.entries(sites).map(([site, s]) => [site, s.journal || site]),
    expired: (st.expired || []).map(site => sites[site]?.journal || site),
    rejected,
  };
  if (id !== 'aip') return session;
  const connect = {}, loginPermissions = {};
  for (const [site, s] of Object.entries(sites)) {
    const expired = st.expired?.includes(site);
    if (!s.connectHost && !expired) continue;
    const origin = ejpConnectPermission(site, s.connectHost);
    if (!origin) continue;
    connect[site] = origin;
    if ((expired || creds['aip:' + site]) && !await chrome.permissions.contains({ origins: [origin] })) loginPermissions[site] = origin;
  }
  return { ...session, connect, loginPermissions, checks: ejpChecks(st, rejected), peerConnected: peerConnected(st) };
}

async function readState() {
  // 每个键只读一次，并行等待。坏键不能拖住其余数据，也不能把读取失败当成新安装。
  const storageErrors = [];
  const platforms = new Set(['aip', 'web', 'scholarone', 'rex', 'tcct', 'orcid', ...Object.keys(SESSION_SITES),
    ...ADAPTERS.filter((a) => a.openUrlFor).map((a) => a.id)]);
  const keys = ['items', 'journalAbbrs', 'platforms', 'removedItems', 'accountLinks', 'removedAccounts', 'settings',
    ...Array.from(platforms, (id) => 'state:' + id)];
  const read = async (key) => {
    try {
      const value = key === 'settings' ? await withTimeout(getSettings(), 5000)
        : (await withTimeout(chrome.storage.local.get(key), 5000))[key];
      if (value !== undefined && !isObj(value)) throw new Error('Invalid storage value');
      return [key, value || {}];
    } catch {
      storageErrors.push(key);
      return [key, key === 'settings' ? DEFAULT_SETTINGS : {}];
    }
  };
  let vaultErrorType;
  const [entries, vault] = await Promise.all([
    Promise.all(keys.map(read)),
    // 账号库还有写队列和解密，留出比单次 IndexedDB 请求更长的时间。
    withTimeout(readVault(), 7000).catch((error) => {
      const cause = error?.cause || error;
      vaultErrorType = /^[A-Za-z]{1,40}$/.test(cause?.name) ? cause.name : 'Error';
      return {};
    }),
  ]);
  return { all: Object.fromEntries(entries), vault, storageErrors, vaultErrorType };
}

export async function uiState() {
  const { all, vault, storageErrors, vaultErrorType } = await readState();
  const { settings, 'state:aip': journals, 'state:scholarone': s1, 'state:rex': rexState, 'state:tcct': tcctState } = all;
  const creds = await credentialSummary(vault);
  const ownSites = Object.keys(creds.creds).filter((k) => k.startsWith('scholarone:')).map((k) => k.slice(11).toLowerCase());
  const discovered = s1Sites([...(rexState.sites || []), ...Object.keys(s1.tokens || {}),
    ...Object.keys(s1.authors || {}).filter(site => Object.entries(s1.authors[site]).some(([id, a]) =>
      !all.removedAccounts[id] && !all.removedAccounts[a.loginId])), ...ownSites]);
  const clues = makeS1Clues({ rex: rexState, chosen: s1.families, manual: settings.scholaroneSites, items: all.items, names: s1.names });
  const defaultSites = [...new Set([...discovered, ...settings.scholaroneSites])]
    .filter((site) => !site.includes('/') && familyOfS1(site, clues).id === 'ieee');
  const accounts = Object.values(creds.creds).filter((c) => c.accountId).flatMap(credentialRows);
  const usernames = new Map(accounts.map((c) => [c.accountId, c.username]));
  // 无密码的作者账号独立显示，不伪装成可用于自动填表的凭据。
  const s1Sessions = {};
  for (const site of discovered) {
    for (const [accountId, row] of Object.entries(s1.authors?.[site] || {})) {
      if (row.loginId || all.removedAccounts?.[accountId]) continue;
      const group = s1Sessions[site] ||= [];
      const number = row.number || group.length + 1;
      const username = vault.s1Labels?.[accountId]?.label || L(`作者账号 ${number}`, `Author account ${number}`);
      usernames.set(accountId, username);
      group.push({ accountId, username, savedAt: row.at, expired: row.expired, complete: row.complete });
    }
  }
  const { labels, counts } = accountView(all, usernames);
  for (const row of Object.values(s1Sessions).flat())
    Object.assign(row, counts.get(row.accountId) || { count: 0, exclusive: 0 });
  const items = { ...all.items };
  for (const [key, label] of labels) items[key] = { ...items[key], accountLabel: label };
  for (const [id, entry] of Object.entries(creds.creds)) {
    if (!entry.accountId) continue;
    const st = id === 'ieee' ? rexState : id.startsWith('scholarone') ? s1 : all['state:web'];
    for (const c of [entry, ...(entry.others || [])]) {
      Object.assign(c, counts.get(c.accountId) || { count: 0, exclusive: 0 });
      c.confirmed = c.source === 'captured' || st.confirmedLogins?.[c.accountId] >= c.savedAt;
      if (st === s1) {
        // 与 getCredentials 一致，单刊已有同名登录时不再用默认账号查该刊。
        const sites = id === 'scholarone' ? defaultSites.filter((site) =>
          !s1Credentials(creds.creds, site).some((x) => sameLogin(x, c))) : [id.slice(11).toLowerCase()];
        const status = scholaroneReadStatus(s1, sites, { id, ...c });
        c.confirmed ||= status === 'ok';
        c.rejected = status === 'rejected';
      }
    }
  }
  return {
    items: withWebFamilies(items, all['state:web'].pages),
    ieeeHints: await ieeeAccountHints(all).catch(() => ({})),
    journalAbbrs: all.journalAbbrs,
    removedItems: Object.values(all.removedItems).filter((it) => !it.removedWith)
      .map((it) => ({ key: it.key, venue: it.edits?.venue || it.venue, manuscriptId: manuscriptIdOf(it),
        title: it.title, ...(it.edits?.title && { edits: { title: it.edits.title } }) })),
    platforms: all.platforms,
    settings,
    creds,
    storageErrors, vaultError: !!vaultErrorType, vaultErrorType,
    amsRefs: await Promise.all((vault.track?.ams || []).map(trackRef)),
    elsevierRefs: await Promise.all((vault.elsevier || []).map(trackRef)),
    discovered: {
      scholaroneSites: discovered,
      siteNames: rexState.siteNames || {},
      ieeeSites: s1Sites(rexState.sites),
      s1Families: s1.families || {},
      s1Names: s1.names || {},
      tcctConfids: tcctState.confids || [],
      s1Ungranted: await s1Ungranted(settings.scholaroneSites, discovered),
    },
    ejpOff: ejpOff(journals),
    // 已连接的平台；AIP 另外带上加进来的期刊和其中登录过期的期刊
    orcid: await orcidInfo(all['state:orcid'], vault.creds?.orcid),
    sessions: Object.fromEntries(await Promise.all(Object.keys(SESSION_SITES).map(async id =>
      [id, await sessionView(id, all['state:' + id], creds.creds)]))),
    // 你断开过的（打开它的页面时不会自动连上）
    sessionOff: Object.keys(SESSION_SITES).filter((k) => all['state:' + k].off),
    granted: Object.fromEntries(await Promise.all(Object.keys(SITE_PERMISSION).map(async (k) => [k, await chrome.permissions.contains({ origins: queryOrigins(k) })]))),
    loginGranted: Object.fromEntries(await Promise.all(Object.entries(LOGIN_PERMISSION).map(async ([k, o]) => [k, await chrome.permissions.contains({ origins: [o] })]))),
    s1Sessions,
    s1RotationStop: s1.rotationStopped ? { site: s1SiteKey(s1.rotationStop?.site), interrupted: !!s1.rotationStop?.interrupted } : null,
    s1Rejected: rejectedSites('scholarone', s1.rejected, creds.creds),
    web: await webPages(all['state:web']),
    // 错误提示只供界面使用，按状态从适配器恢复，避免更改已存的平台记录。
    // 手动来源也参加面板提示和反馈分类，后台调度只遍历 ADAPTERS。
    adapters: [...ADAPTERS.map((a) => ({ id: a.id, label: a.label, errorHints: a.errorHints, openUrl: a.openUrlFor ? a.openUrlFor(all['state:' + a.id]) : a.openUrl })),
      { id: 'elsevierCN', label: 'Elsevier China', openUrl: ELSEVIER_CN_QUERY }],
    stages: STAGES,
  };
}

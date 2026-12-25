import { PXP_SITE, isSiam, pxpNeedsGrant, pxpSite } from './hosts.js';

export const EJP_FAMILIES = ['aip', 'pnas', 'springer-nature', 'siam', 'agu', 'asm', 'gsa', 'other-publishers'];

export function ejpFamily(site) {
  if (!PXP_SITE.test(site)) return 'other-publishers';
  if (!pxpNeedsGrant(site)) return 'aip';
  if (site === 'www.pnascentral.org') return 'pnas';
  if (/^mts-[a-z0-9-]+\.nature\.com$/.test(site)) return 'springer-nature';
  if (isSiam(site)) return 'siam';
  if (site.endsWith('.agu.org')) return 'agu';
  // msubmit.net 有多家出版社共用，只归入能确认的租户。
  if (site === 'spectrum.msubmit.net' || site.endsWith('.asm.org')) return 'asm';
  if (/^(geology|gsabulletin|geosphere)\.msubmit\.net$/.test(site) || site.endsWith('.geosociety.org')) return 'gsa';
  return 'other-publishers';
}

export const ejpCredFamily = (id) => id === 'aip' ? 'aip' : id.startsWith('aip:') ? ejpFamily(id.slice(4)) : null;
export const ejpItemSite = (it) => it.site || it.extra?.site || pxpSite(it.url) || /^aip:([^:]+):/.exec(it.key)?.[1];
export const ejpHome = (site) => `https://${site}/cgi-bin/main.plex?form_type=home`;

// 旧版可能把工作页的标签标题（稿号，有时带 --WORKON--）记成了刊名。
export function ejpJournal(title) {
  const name = typeof title === 'string' && title.trim();
  return !name || /--WORKON--|^[a-z0-9_/-]*\d{3}(?:\.\d+)?(?=$|[\s_/-])/i.test(name) ? null : name;
}

// 旧版的 off 同时断开了所有期刊。首次重连一行后，其余行仍须主动连接。
export const ejpOff = (st) => st.off || (st.connected === false && st.off === undefined) ? EJP_FAMILIES : EJP_FAMILIES.filter((f) => st.offFamilies?.includes(f));
export const peerConnected = (st) => st.peerConnected ?? (!!st.connected && !Object.keys(st.sites || {}).length);

export function connectEjp(st, family) {
  return { ...st, connected: true, off: false, offFamilies: ejpOff(st).filter((f) => f !== family),
    peerConnected: family === 'aip' || peerConnected(st) };
}

export function disconnectEjp(st, family, creds, items) {
  const keep = (site) => ejpFamily(site) !== family;
  const retained = (map) => Object.fromEntries(Object.entries(map || {}).filter(([site]) => keep(site)));
  const sites = retained(st.sites);
  const peer = family !== 'aip' && peerConnected(st);
  for (const key of Object.keys(creds)) if (ejpCredFamily(key) === family) delete creds[key];
  for (const [key, it] of Object.entries(items)) if (it.platform === 'aip' && !keep(ejpItemSite(it))) delete items[key];
  return { ...st, sites, rejected: retained(st.rejected), expired: (st.expired || []).filter(keep), verify: (st.verify || []).filter(keep),
    off: false, connected: peer || Object.keys(sites).length > 0, peerConnected: peer, offFamilies: [...new Set([...ejpOff(st), family])] };
}

// 升级前的过期、验证和密码标记也按域名读；换过密码后旧的拒绝记录不能再提示。
export function ejpChecks(st, rejected) {
  return Object.fromEntries(Object.entries(st.sites || {}).map(([site, s]) => {
    const check = s.check || {};
    const expired = st.expired?.includes(site);
    let status = check.status;
    if (rejected.includes(site) && !check.windowId) status = 'auth-rejected';
    else if (!status || status === 'auth-rejected') status = expired || st.verify?.includes(site) ? 'need-human' : s.okAt ? 'ok' : 'idle';
    return [site, { ...check, site, status, lastOkAt: s.okAt, expired: !!expired, journal: s.journal || site }];
  }));
}

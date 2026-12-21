// Editorial Manager 的旧站和新版作者中心共用期刊、稿号。只归一站点键，实际访问仍用用户添加的网址。
import { fillDuplicateFields, workId } from './normalize.js';

export function emSite(site) {
  if (typeof site !== 'string') return null;
  const m = /^(?:(?:www|submit)\.)?editorialmanager\.com\/([^/]+)$/i.exec(site);
  return m ? 'editorialmanager.com/' + m[1].toLowerCase() : null;
}

// 有的列表不显示稿号。只有同刊、完整标题和投稿日期都一致，且只对应一个完整稿号时才补号。
function matchTitles(rows) {
  const numbered = new Map();
  const identity = (it) => it.title && it.submittedAt && JSON.stringify([it.site, it.title.trim().toLowerCase(), it.submittedAt]);
  for (const it of rows) {
    const id = identity(it);
    if (!id || !it.manuscriptId) continue;
    if (!numbered.has(id)) numbered.set(id, it);
    else if (numbered.get(id)?.key !== it.key) numbered.set(id, null);
  }
  return (it) => {
    const match = !it.manuscriptId && numbered.get(identity(it));
    return match ? { ...it, key: match.key, manuscriptId: match.manuscriptId } : it;
  };
}

function mergeStored(kept, other) {
  const out = fillDuplicateFields(kept, [other]);
  // 已读和手动结束以先添加的网站为准。两边都可能记有独有的历史。
  const history = [...(kept.history || []), ...(other.history || [])];
  out.history = history.sort((a, b) => a.at - b.at).filter((h, i) => {
    const last = history[i - 1];
    return !last || h.status !== last.status || (!h.initial && (h.at !== last.at || h.from !== last.from));
  });
  // 较晚的入口已读到更新的状态时，沿用该状态，免得下次查询重复提醒。
  const newer = other.updatedAt && kept.updatedAt ? other.updatedAt > kept.updatedAt : other.lastSeenAt > kept.lastSeenAt;
  if (other.status !== kept.status && newer) {
    for (const field of ['status', 'updatedAt', 'lastChangedAt', 'unseen']) out[field] = other[field];
    if (out.manualEnd) out.manualEnd = { ...out.manualEnd, invalidated: true };
  }
  return out;
}

// 升级、恢复备份和后续刷新共用。先迁移已有记录，再由 snapshot / applyResults 判断真正的变化。
export const isEmItem = (it) => it.platform === 'web' && !!emSite(it.site);

function canonicalRow(it, oldKey) {
  const site = emSite(it.site);
  const suffix = it.manuscriptId || oldKey.slice(('web:' + it.site + ':').length);
  const key = 'web:' + site + ':' + suffix;
  return key === it.key && site === it.site ? it : { ...it, key, site };
}

export function alignEmItems(all, incoming, preferred = new Map()) {
  const stored = [];
  for (const [oldKey, it] of Object.entries(all)) {
    if (!isEmItem(it)) continue;
    const row = canonicalRow(it, oldKey);
    stored.push({ oldKey, primary: it.site === preferred.get(row.site), row });
  }
  const rows = incoming.map((it) => isEmItem(it) ? canonicalRow(it, it.key) : it);
  const match = matchTitles([...stored.map((s) => s.row), ...rows.filter(isEmItem)]);
  const renamed = new Map();
  for (const { oldKey, row, primary } of stored) {
    const it = match(row);
    if (oldKey === it.key) continue;
    renamed.set(oldKey, workId(it));
    const other = all[it.key];
    all[it.key] = !other ? it : primary ? mergeStored(it, other) : mergeStored(other, it);
    delete all[oldKey];
  }
  // 无稿号时「不是同一篇」存的是记录键，补号或换站点后也要跟着改。
  if (renamed.size) for (const it of Object.values(all)) {
    if (it.unlinked) it.unlinked = [...new Set(it.unlinked.map((id) => renamed.get(id) || id))];
  }
  return rows.map((it) => isEmItem(it) ? match(it) : it);
}

export function migrateEm(items, web, restoredSites = new Map()) {
  const pages = web.pages || {};
  const preferred = new Map();
  for (const [oldSite, page] of Object.entries(pages).sort(([, a], [, b]) => a.addedAt - b.addedAt)) {
    const site = emSite(oldSite);
    if (!site) continue;
    if (site !== oldSite) delete pages[oldSite];
    if (preferred.has(site)) continue;
    preferred.set(site, restoredSites.get(site) || oldSite);
    pages[site] = { ...page, site, count: 0 };
  }
  alignEmItems(items, [], preferred);
  for (const it of Object.values(items)) if (it.platform === 'web' && preferred.has(it.site)) pages[it.site].count++;
  return preferred.size > 0;
}

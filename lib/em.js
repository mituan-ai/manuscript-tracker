// 已存 EM 记录的迁移与更新。新版和旧版各自刷新，旧的 submit 网页记录只用于迁移。
import { mergeOwners, ownersOf } from './accounts.js';
import { fillDuplicateFields, workId, manualEndOf } from './normalize.js';
import { emSite, emTitleDay, isEmItem, isSubmitWeb, isSubmitUrl, matchEmRows, emPairs } from './em-match.js';

export { emSite, isEmItem };

// 有的列表不显示稿号。只有同刊、完整标题和投稿日期都一致，且只对应一个完整稿号时才补号。
function matchTitles(rows) {
  const numbered = new Map();
  const identity = (it) => {
    const titleDay = emTitleDay(it);
    return titleDay && it.site + ':' + titleDay;
  };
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
  mergeOwners(out, ownersOf(other));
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
  const aligned = rows.map((it) => isEmItem(it) ? match(it) : it);
  absorbSubmitWeb(all, aligned, renamed);
  // 无稿号时「不是同一篇」存的是记录键，补号或换站点后也要跟着改。
  if (renamed.size) for (const it of Object.values(all)) {
    if (it.unlinked) it.unlinked = [...new Set(it.unlinked.map((id) => renamed.get(id) || id))];
  }
  return aligned;
}

// 升级时可能还没连接新版。没找到唯一对应项时保留原记录，下次任一来源查到后再合并。
function absorbSubmitWeb(all, incoming, renamed) {
  const archived = Object.values(all).filter(isSubmitWeb);
  if (!archived.length) return;
  const current = new Map(Object.entries(all));
  for (const it of incoming) current.set(it.key, it);
  const rows = [...current.values()];
  const live = emPairs(rows);
  const candidates = rows.filter((it) => it.platform === 'emsubmit' || (isEmItem(it) && !live.has(it)));
  for (const [old, target] of matchEmRows(archived, candidates)) {
    const prev = all[target.key];
    if (!prev) {
      // 留下旧状态供 applyResults 比较，避免把补录当成新稿，也不吞掉真实的状态变化。
      all[target.key] = { ...old, key: target.key, platform: target.platform, site: target.site,
        url: target.url, manuscriptId: target.manuscriptId };
    } else {
      const merged = mergeStored(prev, old);
      if (old.status === prev.status && (!old.unseen || !prev.unseen)) delete merged.unseen;
      const end = [prev, old].map(manualEndOf).filter((m) => m && m.status === merged.status)
        .sort((a, b) => b.at - a.at)[0];
      if (end) merged.manualEnd = end;
      all[target.key] = merged;
    }
    renamed.set(old.key, workId(target));
    delete all[old.key];
  }
}

export function migrateEm(items, web, restoredSites = new Map()) {
  const pages = web.pages || {};
  const preferred = new Map();
  let removed = false;
  for (const [oldSite, page] of Object.entries(pages).sort(([, a], [, b]) => a.addedAt - b.addedAt)) {
    if (isSubmitWeb({ platform: 'web', site: oldSite, url: page.url })) {
      delete pages[oldSite];
      removed = true;
      continue;
    }
    if (page.more?.some(isSubmitUrl)) {
      page.more = page.more.filter((url) => !isSubmitUrl(url));
      removed = true;
    }
    const site = emSite(oldSite);
    if (!site) continue;
    if (site !== oldSite) delete pages[oldSite];
    if (preferred.has(site)) continue;
    preferred.set(site, restoredSites.get(site) || oldSite);
    pages[site] = { ...page, site, count: 0 };
  }
  alignEmItems(items, [], preferred);
  for (const it of Object.values(items)) if (it.platform === 'web' && preferred.has(it.site)) pages[it.site].count++;
  return removed || preferred.size > 0;
}

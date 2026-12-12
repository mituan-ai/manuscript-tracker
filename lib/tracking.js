// 无需登录的追踪列表。普通稿件记录不保存私人链接或 APS 查询姓氏。
import { parseApsEntries, statusUrl } from '../adapters/aps.js';
import { parseIopIds } from '../adapters/iop.js';
import { parseTrackId, TRACK_LINK, trackRef } from '../adapters/elsevier.js';
import { getElsevierIds, getTrackIds, updateVault } from './vault.js';

// 管理表单、保存和恢复使用同一套编号解析，避免仅修改链接格式也提示删除。
export function parseIds(kind, text) {
  if (kind === 'elsevier') return [...new Set(text.split(/\s+/).map(parseTrackId).filter(Boolean))];
  return kind === 'aps' ? parseApsEntries(text) : parseIopIds(text);
}

// APS 的姓氏只用于查询。改正姓氏但保留稿号时不删除历史。
export function trackingKeys(kind, ids) {
  return new Set(ids.map((id) => kind === 'aps' ? id.split('|')[0] : id));
}

export async function stripTrackingUrls(items) {
  for (const it of Object.values(items)) {
    if (it.platform === 'elsevier' && it.url) {
      const id = parseTrackId(it.url);
      if (id) it.trackRef = await trackRef(id);
      delete it.url;
    }
    if (it.platform === 'aps') delete it.url;
  }
}

export async function trackingUrl(it) {
  if (it?.platform === 'elsevier') {
    for (const id of await getElsevierIds()) if (await trackRef(id) === it.trackRef) return TRACK_LINK + id;
  } else if (it?.platform === 'aps') {
    const entry = (await getTrackIds('aps')).find((x) => x.split('|')[0] === it.manuscriptId);
    if (entry) return statusUrl(...entry.split('|'));
  }
  return null;
}

export async function trackingLines(kind) {
  if (!['elsevier', 'aps', 'iop'].includes(kind)) return { ok: false };
  return { ok: true, lines: linesFor(kind, kind === 'elsevier' ? await getElsevierIds() : await getTrackIds(kind)) };
}

function linesFor(kind, ids) {
  return ids.map((x) => kind === 'elsevier' ? TRACK_LINK + x : x.replace('|', ' '));
}

export async function saveTracking(kind, msg, { alive, invalidate }) {
  if (!['elsevier', 'aps', 'iop'].includes(kind)) return { ok: false };
  const parse = (text) => parseIds(kind, text);
  const text = String(msg.text || '');
  const bad = kind === 'elsevier' && msg.append ? [] : text.split(/\n+/).filter((l) => l.trim() && !parse(l).length);
  const ids = parse(text);
  if (bad.length || (!ids.length && (msg.append || text.trim()))) return { ok: false, bad };

  let count;
  await updateVault(async (v, patch) => {
    const old = (kind === 'elsevier' ? v.elsevier : v.track?.[kind]) || [];
    if (!msg.append && JSON.stringify(msg.before) !== JSON.stringify(linesFor(kind, old)))
      throw Object.assign(new Error('List changed'), { code: 'stale' });
    const next = msg.append ? [...new Set([...old, ...ids])] : ids;
    count = msg.append ? next.length - old.length : next.length;
    if (kind === 'elsevier') v.elsevier = next;
    else v.track = { ...v.track, [kind]: next };
    if (msg.append) return;
    invalidate(kind);
    const { items = {}, platforms = {} } = await chrome.storage.local.get(['items', 'platforms']);
    const live = kind === 'elsevier' ? new Set(await Promise.all(ids.map(trackRef))) : trackingKeys(kind, ids);
    await stripTrackingUrls(items);
    for (const [key, it] of Object.entries(items)) {
      if (it.platform === kind && !live.has(kind === 'elsevier' ? it.trackRef : key.slice(kind.length + 1))) delete items[key];
    }
    patch.items = items;
    if (!next.length) patch.platforms = { ...platforms, [kind]: { status: 'disabled', running: false } };
  }, { alive });
  return { ok: true, count };
}

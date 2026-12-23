// 无需登录的追踪列表。普通稿件记录不保存私人链接或 APS 查询姓氏。
import { parseAmsEntries } from '../adapters/ams.js';
import { MSTRACK, platformOrigins } from './hosts.js';
import { parseApsEntries, statusUrl } from '../adapters/aps.js';
import { parseIopIds } from '../adapters/iop.js';
import { parseTrackId, TRACK_LINK, trackRef } from '../adapters/elsevier.js';
import { getElsevierIds, getTrackIds, updateVault } from './vault.js';
import { serial } from './store.js';
import { apsInputShape } from './report.js';

// 管理表单、保存和恢复使用同一套编号解析，避免仅修改链接格式也提示删除。
export function parseIds(kind, text) {
  if (kind === 'elsevier') return [...new Set(text.split(/\s+/).map(parseTrackId).filter(Boolean))];
  if (kind === 'ams') return parseAmsEntries(text);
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
    if (['aps', 'ams'].includes(it.platform)) delete it.url;
  }
}

export async function trackingUrl(it) {
  if (it?.platform === 'ams') {
    for (const entry of await getTrackIds('ams')) if (await trackRef(entry) === it.trackRef)
      return entry.startsWith('https://') ? entry : MSTRACK;
  } else if (it?.platform === 'elsevier') {
    for (const id of await getElsevierIds()) if (await trackRef(id) === it.trackRef) return TRACK_LINK + id;
  } else if (it?.platform === 'aps') {
    const entry = (await getTrackIds('aps')).find((x) => x.split('|')[0] === it.manuscriptId);
    if (entry) return statusUrl(...entry.split('|'));
  }
  return null;
}

export async function trackingLines(kind) {
  if (!['elsevier', 'aps', 'iop', 'ams'].includes(kind)) return { ok: false };
  return { ok: true, lines: linesFor(kind, kind === 'elsevier' ? await getElsevierIds() : await getTrackIds(kind)) };
}

function linesFor(kind, ids) {
  if (kind === 'elsevier') return ids.map((x) => TRACK_LINK + x);
  return ids.map((x) => x.startsWith('https://') ? x : x.replace('|', ' '));
}

export async function saveTracking(kind, msg, { alive, invalidate }) {
  if (!['elsevier', 'aps', 'iop', 'ams'].includes(kind)) return { ok: false };
  const parse = (text) => parseIds(kind, text);
  const text = String(msg.text || '');
  const bad = kind === 'aps' || (kind === 'elsevier' && msg.append) ? [] : text.split(/\n+/).filter((l) => l.trim() && !parse(l).length);
  const ids = kind === 'aps' ? parseApsEntries(text, bad) : parse(text);
  if (kind === 'aps' && bad.length) {
    const apsInputShapes = bad.slice(0, 12).map(apsInputShape);
    await serial(() => alive() && chrome.storage.local.set({ apsInputShapes }));
  }
  if (bad.length || (!ids.length && (msg.append || text.trim()))) return { ok: false, bad };

  let count;
  await updateVault(async (v, patch) => {
    const old = (kind === 'elsevier' ? v.elsevier : v.track?.[kind]) || [];
    if (!msg.append && JSON.stringify(msg.before) !== JSON.stringify(linesFor(kind, old)))
      throw Object.assign(new Error('List changed'), { code: 'stale' });
    if (kind === 'ams' && ids.some((id) => !old.includes(id)) && !await chrome.permissions.contains({ origins: platformOrigins(kind) }))
      throw Object.assign(new Error('AMS access required'), { code: 'permission' });
    const next = msg.append ? [...new Set([...old, ...ids])] : ids;
    count = msg.append ? next.length - old.length : next.length;
    if (kind === 'elsevier') v.elsevier = next;
    else v.track = { ...v.track, [kind]: next };
    if (kind === 'aps') patch.apsInputShapes = [];
    if (msg.append) return;
    invalidate(kind);
    const { items = {}, platforms = {} } = await chrome.storage.local.get(['items', 'platforms']);
    const privateRef = kind === 'elsevier' || kind === 'ams';
    const live = privateRef ? new Set(await Promise.all(ids.map(trackRef))) : trackingKeys(kind, ids);
    await stripTrackingUrls(items);
    for (const [key, it] of Object.entries(items)) {
      if (it.platform === kind && !live.has(privateRef ? it.trackRef : key.slice(kind.length + 1))) delete items[key];
    }
    patch.items = items;
    if (kind === 'ams') patch['state:ams'] = {};
    if (!next.length) patch.platforms = { ...platforms, [kind]: { status: 'disabled', running: false } };
  }, { alive });
  return { ok: true, count };
}

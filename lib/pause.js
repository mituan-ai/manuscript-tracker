// 暂停跟着实际查询来源走。同一张出版社卡可能有多个来源，同一刊的所有账号共用开关。
import { PXP_SITE, SESSION_SITES, s1SiteKey } from './hosts.js';

export function checkUnit(id, site) {
  if (!id || id === 'elsevierCN') return null; // 仅被动读取
  if (id === 'web' || id === 'scholarone' || id === 'aip' || SESSION_SITES[id]?.validJournal)
    return site ? id + ':' + site : null;
  return id;
}

export const isPaused = (settings, id, site) => !!settings?.pausedChecks?.includes(checkUnit(id, site));

export function validUnit(unit, adapters) {
  if (typeof unit !== 'string') return false;
  const id = unit.split(':', 1)[0];
  if (!Object.hasOwn(adapters, id)) return false;
  const site = unit.slice(id.length + 1);
  if (checkUnit(id, site) !== unit) return false;
  if (id === 'web') {
    // 根目录 OJS 的刊键在主机名后保留一个斜杠。
    return site.length <= 1024 && (/^[a-z0-9.-]+\/$/.test(site) || /^(?:http:\/\/)?[\w.-]+(?::\d+)?(?:\/[\w.%~-]+)*$/.test(site));
  }
  if (id === 'scholarone') return s1SiteKey(site) === site;
  if (id === 'aip') return PXP_SITE.test(site);
  return !site || SESSION_SITES[id].validJournal(site);
}

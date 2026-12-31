// 追踪面板各页共享最近一次从后台读取的状态。换页时保留表单和筛选。
import { send, esc, L, PLATFORM_LABEL } from './common.js';
import { DEFAULT_SETTINGS } from '../lib/store.js';
import { checkUnit } from '../lib/pause.js';
import { ejpItemSite } from '../lib/ejp.js';
import { s1SiteOfItem } from '../lib/normalize.js';

export let state = null;

export function itemUnit(it) {
  const id = it.platform;
  if (id === 'web' && state.web.some(w => w.site === it.site && w.pageOnly)) return null;
  const site = id === 'scholarone' ? s1SiteOfItem(it) : id === 'aip' ? ejpItemSite(it) : it.site;
  return checkUnit(id, site);
}

export const pausedText = () => L('已暂停自动查询', 'Automatic checks paused');

export function pauseButton(unit, showUnit = false) {
  if (!unit) return '';
  const paused = state.settings.pausedChecks.includes(unit);
  const action = paused ? L('恢复自动查询', 'Resume automatic checks') : L('暂停自动查询', 'Pause automatic checks');
  const id = unit.split(':', 1)[0];
  const site = unit.slice(id.length + 1);
  const name = id === 'web' ? site : [PLATFORM_LABEL[id] || id, site].filter(Boolean).join(' · ');
  const label = esc(action + ' · ' + name);
  return `<button type="button" class="sm ghost" data-pause="${esc(unit)}"${paused ? ' data-resume' : ''} title="${label}" aria-label="${label}">${showUnit ? label : action}</button>`;
}

export async function loadState() {
  const s = await send('ui:state');
  state = s?.items && s.ok !== false ? s : null;
  // 只替换了文件、还没重新加载扩展时，后台仍是旧代码，返回的设置会缺少新加的字段。
  if (state) state.settings = { ...DEFAULT_SETTINGS, ...state.settings };
}

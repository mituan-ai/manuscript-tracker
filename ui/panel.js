// 追踪面板各页共享最近一次从后台读取的状态。换页时保留表单和筛选。
import { send } from './common.js';
import { DEFAULT_SETTINGS } from '../lib/store.js';

export const IS_EDGE = /Edg\//.test(navigator.userAgent);

export let state = null;

export async function loadState() {
  const s = await send('ui:state');
  state = s?.items && s.ok !== false ? s : null;
  // 只替换了文件、还没重新加载扩展时，后台仍是旧代码，返回的设置会缺少新加的字段。
  if (state) state.settings = { ...DEFAULT_SETTINGS, ...state.settings };
}

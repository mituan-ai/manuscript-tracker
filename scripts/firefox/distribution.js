// 首发前暂用占位地址。确认 AMO 的 slug 后在此填写，官网和扩展共用。
export const AMO_SLUG = null;
export const STORE_REVIEW = { amo: `https://addons.mozilla.org/firefox/addon/${AMO_SLUG || 'manuscript-tracker'}/` };
export const storeOf = () => 'amo';
export const reviewLink = () => ({
  url: STORE_REVIEW.amo, icon: 'browsers/firefox.svg', label: ['去 Firefox 商店好评', 'Rate on Firefox Add-ons'],
});

export const browserHelp = () => ({
  pinInstructions: ['在扩展菜单中打开 mituan 旁的菜单，选择「固定到工具栏」。', 'Open the menu next to mituan in Extensions and choose “Pin to Toolbar”.'],
  settingsUrl: null,
  background: ['请保持浏览器运行，以便定时查询。', 'Keep the browser running for scheduled checks.'],
});

export async function isDev(temporary) {
  if (typeof temporary === 'boolean') return temporary;
  return (await chrome.management.getSelf()).installType === 'development';
}

// 官网和扩展共用 AMO 条目。
export const AMO_SLUG = 'manuscript-tracker';
export const STORE_REVIEW = { amo: `https://addons.mozilla.org/firefox/addon/${AMO_SLUG}/` };
export const storeOf = () => 'amo';
export const reviewLink = () => ({
  url: STORE_REVIEW.amo, icon: 'browsers/firefox.svg', label: ['去 Firefox 商店好评', 'Rate on Firefox Add-ons'],
});

// 反馈只带产品名和主版本。读不到浏览器信息时从 UA 提取同一字段。
export async function browserVersion(ua) {
  try {
    const runtime = globalThis.browser?.runtime || chrome.runtime;
    const info = await runtime.getBrowserInfo?.();
    const major = info?.version?.match(/^\d+/)?.[0];
    if (info?.name === 'Firefox' && major) return 'Firefox/' + major;
  } catch { /* 仍可生成反馈 */ }
  return ua.match(/\bFirefox\/\d+/)?.[0];
}

export const browserHelp = () => ({
  pinInstructions: ['在扩展菜单中打开 mituan 旁的菜单，选择「固定到工具栏」。', 'Open the menu next to mituan in Extensions and choose “Pin to Toolbar”.'],
  settingsUrl: null,
  background: ['请保持浏览器运行，以便定时查询。', 'Keep the browser running for scheduled checks.'],
});

export async function isDev(temporary) {
  if (typeof temporary === 'boolean') return temporary;
  return (await chrome.management.getSelf()).installType === 'development';
}

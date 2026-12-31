// 评分跟随安装来源，工具栏与系统设置跟随当前浏览器。
export const STORE_REVIEW = {
  edge: 'https://microsoftedge.microsoft.com/addons/detail/hkljgniplahnifceaoaehfkefbcilmpd',
  chrome: 'https://chromewebstore.google.com/detail/cgegoafnapldoacegnnapjbhpfnmjijo/reviews',
};

export const browserVersion = ua => (ua.match(/Edg\/\d+/) || ua.match(/Chrome\/\d+/))?.[0];

const usesEdge = ua => /Edg\//.test(ua);
export const storeOf = (updateUrl, ua = '') =>
  (updateUrl ? /microsoft|edge/.test(updateUrl) : usesEdge(ua)) ? 'edge' : 'chrome';

export function reviewLink(updateUrl = chrome.runtime.getManifest().update_url, ua = globalThis.navigator?.userAgent) {
  const store = storeOf(updateUrl, ua);
  const label = store === 'edge' ? ['去 Edge 商店好评', 'Rate on Edge Add-ons'] : ['去 Chrome 商店好评', 'Rate on the Chrome Web Store'];
  return { url: STORE_REVIEW[store], icon: `browsers/${store}.svg`, label };
}

export function browserHelp(ua = globalThis.navigator?.userAgent) {
  const edge = usesEdge(ua);
  return {
    pinInstructions: [
      '把 mituan 固定到工具栏：点浏览器<span class="nb">右上角的<span class="ki" data-ki="puzzle"></span>，</span>再点 mituan 投稿追踪<span class="nb">旁的<span class="ki" data-ki="toolbar"></span>。</span>',
      'Pin mituan to the toolbar: <span class="nb">click <span class="ki" data-ki="puzzle"></span></span> at the top right, <span class="nb">then <span class="ki" data-ki="toolbar"></span></span> next to mituan Manuscript Tracker.',
    ],
    toolbar: edge ? ['eye', '在工具栏中显示', 'Show in toolbar'] : ['pin', '固定', 'Pin'],
    settingsUrl: edge ? 'edge://settings/system' : 'chrome://settings/system',
    background: ['关闭窗口后仍要查询，请开启「关闭后继续运行后台扩展和应用」。', 'To keep checking after all windows close, turn on “Continue running background apps”.'],
  };
}

export const isDev = () => !chrome.runtime.getManifest().update_url;

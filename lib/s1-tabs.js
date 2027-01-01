// 关页事件没有网址。只在浏览器会话里记用户标签编号和服务器，不记投稿路径或链接参数。
import { S1_HOST } from './hosts.js';
import { serial } from './store.js';
import { isWorkerTab } from './worker.js';

const key = id => 's1Host:' + id;
export function userS1Server(tab) {
  if (!tab.url || isWorkerTab(tab.id)) return;
  const host = URL.canParse(tab.url) && new URL(tab.url).hostname;
  if (host && S1_HOST.test(host)) return host.split('.')[0];
}

// 同步登记本来就开着的页面。与关页串行，避免查询刚看到页面、编号还没记下时用户就关了。
export function s1Tabs(url = 'https://*.manuscriptcentral.com/*') {
  return serial(async () => {
    const tabs = await chrome.tabs.query({ url });
    const entries = {};
    for (const tab of tabs) {
      const host = userS1Server(tab);
      if (host) entries[key(tab.id)] = host;
    }
    if (Object.keys(entries).length) await chrome.storage?.session?.set?.(entries);
    return tabs;
  });
}

// 延后期间可能又打开了同服页面，也可能把原标签切到其他网站。
export function trackS1Tab(id, info, tab) {
  if (!info.url && info.status !== 'complete') return;
  const host = userS1Server(tab);
  return serial(() => host ? chrome.storage.session.set({ [key(id)]: host }) : chrome.storage.session.remove(key(id)));
}

export function takeS1Server(id) {
  return serial(async () => {
    const host = (await chrome.storage.session.get(key(id)))[key(id)];
    if (!host) return;
    await chrome.storage.session.remove(key(id));
    return host;
  });
}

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

// 返回刚离开的服务器。跳转完成和随后关页可能各报一次，只消费一次原来的登记。
export function updateS1Server(id, tab) {
  const next = tab && userS1Server(tab);
  return serial(async () => {
    const previous = (await chrome.storage.session.get(key(id)))[key(id)];
    if (previous === next) return;
    if (next) await chrome.storage.session.set({ [key(id)]: next });
    else await chrome.storage.session.remove(key(id));
    return previous;
  });
}

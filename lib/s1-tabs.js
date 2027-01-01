// 关页事件没有网址。只在浏览器会话里记用户标签编号和服务器，不记投稿路径或链接参数。
import { S1_HOST, s1SiteOf, s1Server, s1Pattern } from './hosts.js';
import { serial } from './store.js';
import { isWorkerTab } from './worker.js';
import { B } from './i18n.js';
import { TrackerError } from './errors.js';
import { withTimeout } from './timeout.js';
import { s1Session } from './s1-accounts.js';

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

export const DEFERRED = B('等你关闭这台服务器上的 ScholarOne 页面后再查', 'Will retry after you close the ScholarOne tabs on this server');

async function authorCenter(tab, site, session) {
  if (tab.pendingUrl || tab.status === 'loading' || tab.discarded || tab.frozen) return false;
  try {
    const matchSession = site === s1SiteOf(tab.url);
    if (matchSession && !session) return false;
    const reply = await withTimeout(chrome.tabs.sendMessage(tab.id, { type: 'tracker:s1Author', matchSession }, { frameId: 0 }), 2000);
    return matchSession ? reply?.session === session : reply === true;
  } catch {
    return false; // 未注入、休眠或正在跳转，无法确定角色。
  }
}

// 用户页面即开即关也会改变登录。轮换从第一次读 Cookie 到复核结束始终监听，命中后不可复位。
export function watchS1() {
  const rotation = {};
  const created = tab => {
    if (userS1Server(tab) || (tab.pendingUrl && userS1Server({ id: tab.id, url: tab.pendingUrl }))) rotation.interrupted = true;
  };
  const updated = (id, change, tab) => created({ ...tab, id, ...change });
  chrome.tabs.onCreated?.addListener(created);
  chrome.tabs.onUpdated?.addListener(updated);
  rotation.close = () => {
    chrome.tabs.onCreated?.removeListener?.(created);
    chrome.tabs.onUpdated?.removeListener?.(updated);
  };
  return rotation;
}

// 轮换和仅补轮换须全服空闲。其余请求限同服，只有原会话允许在本人作者页打开时读取。
export async function s1Gate(site, { rotation, scopes, author, session, after } = {}) {
  if (scopes?.size === 1 && scopes.has('rotation')) rotation ||= {};
  const tabs = (await s1Tabs(rotation ? undefined : s1Pattern(site))).filter(t => !isWorkerTab(t.id));
  if (rotation) {
    if (tabs.length || rotation.interrupted) {
      rotation.interrupted = true;
      throw new TrackerError('site-open', B('网站页面已打开，跳过轮换', 'Skipped account rotation while the site is open'));
    }
    return;
  }
  if (author) {
    const open = new Set(tabs.map(tab => s1SiteOf(tab.url)));
    const allowed = !tabs.length || open.has(site) && (await Promise.all(tabs.map(tab => authorCenter(tab, site, session)))).every(Boolean);
    const st = await author.getState(), token = st.tokens?.[site], latest = st.lastUserSite?.[s1Server(site)];
    const same = !session || !tabs.length && !s1Session(token) || s1Session(token) === session;
    const current = !tabs.length || (latest ? latest === site : open.size === 1 && open.has(site));
    if (same && current && !(token?.observedAt > author.s1Started)) {
      if (allowed) return;
      // 请求已结束，作者身份未切换但角色不再允许查询。只接收本次结果，不刷新令牌。
      if (after && open.has(site)) return false;
    }
  } else if (!tabs.length) return;
  throw new TrackerError('site-open', DEFERRED);
}

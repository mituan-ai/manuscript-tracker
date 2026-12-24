import { B, L } from './i18n.js';
import { originPattern } from './scan.js';
import { log } from './store.js';

// 在登录标签页里执行，提示条放在应用根节点之外，只把 SendKey 带回扩展。
export function readSendKey(notice) {
  if (location.origin !== 'https://sct.ftqq.com') return;
  if (notice && !document.getElementById('mituan-wechat-notice')) {
    const bar = document.createElement('div');
    bar.id = 'mituan-wechat-notice';
    bar.style.cssText = 'position:fixed;inset:0 0 auto;z-index:2147483647;background:#f6f7f8;color:#30343b;border-bottom:1px solid #ddd;font:13px/32px system-ui,sans-serif;text-align:center;white-space:nowrap;overflow-x:auto';
    bar.textContent = notice;
    document.documentElement.append(bar);
  }
  try {
    const key = JSON.parse(localStorage.SC2_SAVED || 'null')?.user?.sendkey;
    if (typeof key === 'string' && /^SCT\S+$/.test(key)) return key;
  } catch { /* 等页面写入完整的登录信息 */ }
}

export function removeWeChatNotice() {
  if (location.origin === 'https://sct.ftqq.com') document.getElementById('mituan-wechat-notice')?.remove();
}

export function pushTitle(lines) {
  if (lines.length > 1) return L(`${lines.length} 篇投稿状态有变化`, `${lines.length} manuscripts changed status`);
  // 服务号标题限 32 字，长标题保留期刊开头和最新状态。
  const chars = [...lines[0]];
  return chars.length > 32 ? chars.slice(0, 12).join('') + '…' + chars.slice(-19).join('') : lines[0];
}

export function sendWeChatTest(push) {
  return sendPush(push, L('mituan 投稿追踪：微信提醒已开启', 'mituan: WeChat alerts on'),
    L('稿件状态变化时会发到这里。可在插件设置里暂停或解除绑定。', 'Status changes will arrive here. Pause or unlink in the extension settings.'));
}

export const PUSH_OPTIONS = {
  bark: B('iPhone 通知', 'iPhone notifications'),
  ntfy: B('手机 App 通知', 'Phone app notifications'),
  wecom: B('企业微信群', 'WeCom group'),
  webhook: B('自定义地址', 'Custom URL'),
};

export function pushRequest({ kind, key }, title, text) {
  const json = (url, data) => ({ url, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  if (!kind) return { url: `https://sctapi.ftqq.com/${encodeURIComponent(key)}.send`, body: new URLSearchParams({ title, desp: text }) };
  const address = (host) => /^https?:\/\//i.test(key) ? key : `https://${host}/${encodeURIComponent(key)}`;
  if (kind === 'bark') return json(address('api.day.app'), { title, body: text });
  if (kind === 'ntfy') {
    const url = new URL(address('ntfy.sh'));
    url.searchParams.set('title', title);
    return { url: url.href, body: text };
  }
  if (kind === 'wecom' && new URL(key).origin === 'https://qyapi.weixin.qq.com')
    return json(key, { msgtype: 'text', text: { content: title + '\n' + text } });
  if (kind === 'webhook') return json(key, { title, text });
  throw new Error('Invalid push channel or address');
}

export function pushPermission(url) {
  const { protocol, hostname } = new URL(url);
  if (!/^https?:$/.test(protocol) || hostname.includes('*')) throw new Error('Invalid push host');
  return { origins: [originPattern(url)] };
}

export function sendPushes({ push, otherPush }, title, text) {
  return Promise.all([push, otherPush].map((channel) => sendPush(channel, title, text)));
}

export async function sendPush(push, title, text) {
  if (!push?.key) return false;
  if (!push.kind && (!push.on || !/^SCT\S+$/.test(push.key))) return false;
  let reason = B('发送失败', 'Send failed');
  try {
    const { url, ...init } = pushRequest(push, title, text);
    if (await chrome.permissions.contains(pushPermission(url))) {
      const res = await fetch(url, { method: 'POST', ...init, redirect: 'error', signal: AbortSignal.timeout(10000) });
      if (res.ok) return true;
      reason = 'HTTP ' + res.status;
    } else reason = B('未授权', 'Access denied');
  } catch { /* 异常信息可能含完整地址和密钥 */ }
  await log(PUSH_OPTIONS[push.kind] || B('微信提醒', 'WeChat alerts'), reason, 'error');
  return false;
}

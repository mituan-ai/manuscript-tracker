import { B, L } from './i18n.js';
import { getSettings, log } from './store.js';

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
  if (location.origin !== 'https://sct.ftqq.com') return;
  document.getElementById('mituan-wechat-notice')?.remove();
  return location.href;
}

export function pushTitle(lines) {
  if (lines.length > 1) return L(`${lines.length} 篇投稿状态有变化`, `${lines.length} manuscripts changed status`);
  // 服务号标题限 32 字，长标题保留期刊开头和最新状态。
  const chars = [...lines[0]];
  return chars.length > 32 ? chars.slice(0, 12).join('') + '…' + chars.slice(-19).join('') : lines[0];
}

export function sendWeChatTest(push, alive) {
  return sendPush(push, L('mituan 投稿追踪：微信提醒已开启', 'mituan: WeChat alerts on'),
    L('稿件状态变化时会发到这里。可在扩展设置里暂停或解除绑定。', 'Status changes will arrive here. Pause or unlink in the extension settings.'), alive);
}

export const PHONE_NAMES = {
  bark: B('苹果手机通知', 'iPhone notifications'),
  ntfy: B('安卓手机通知', 'Android notifications'),
};
const hosts = { wechat: 'sctapi.ftqq.com', bark: 'api.day.app', ntfy: 'ntfy.sh' };

export function barkKey(text) {
  const value = text.trim();
  // 裸 key 通常是 22 位短 UUID，不能把普通单词当作地址。
  const key = /^[\w-]{16,}$/.test(value) ? value
    : value.match(/https:\/\/api\.day\.app\/([\w-]+)(?=[/?#\s，。）」"']|$)/i)?.[1];
  // App 设置里的 Device Token 不是首页推送地址里的 key。
  if (key && !/^[a-f0-9]{64}$/i.test(key)) return key;
}

// ntfy App 把订阅名当标题显示：可读前缀 + 12 位随机字母数字（约 60 位熵，猜不到）。
export const ntfyTopic = () => 'mituan-' + [...crypto.getRandomValues(new Uint8Array(12))].map((n) => 'abcdefghijkmnpqrstuvwxyz23456789'[n % 32]).join('');

// 按 UTF-8 字节截断，尽量在整行处断开：ntfy 超过 4096 字节会转成附件，Bark 受苹果推送 4 KB 限制。
function clip(text, max) {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= max) return text;
  const head = new TextDecoder().decode(bytes.slice(0, max - 4)).replace(/\uFFFD$/, '');
  return (head.includes('\n') ? head.slice(0, head.lastIndexOf('\n')) : head) + '\n…';
}

export function pushPermission(kind) {
  return { origins: ['https://' + hosts[kind] + '/*'] };
}

export function pushRequest({ kind = 'wechat', key }, title, text) {
  const base = 'https://' + hosts[kind];
  const token = encodeURIComponent(key);
  switch (kind) {
    case 'wechat': return { url: base + '/' + token + '.send', body: new URLSearchParams({ title, desp: text }) };
    case 'bark': return { url: base + '/push', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ device_key: key, title, body: clip(text, 3000), group: 'mituan' }) };
    case 'ntfy': return { url: base + '/' + token + '?' + new URLSearchParams({ title }), body: clip(text, 4000) };
  }
}

export function hasPush({ push, phones }) {
  return [push, ...Object.keys(PHONE_NAMES).map((kind) => phones[kind])].some((channel) => channel?.on && channel.key);
}

export function sendPushes({ push, phones }, title, text, alive) {
  const channels = [push, ...Object.keys(PHONE_NAMES).map((kind) => ({ kind, ...phones[kind] }))];
  return Promise.all(channels.map((channel) => sendPush(channel, title, text, alive)));
}

export async function sendPush(push, title, text, alive) {
  return (await sendPushResult(push, title, text, alive)).sent;
}

export async function sendPushResult(push, title, text, alive) {
  if (!push?.on || !push.key || (!push.kind && !/^SCT\S+$/.test(push.key))) return { sent: false };
  const source = PHONE_NAMES[push.kind] || B('微信通知', 'WeChat notifications');
  let invalidAddress;
  let reason = B('发送失败', 'Send failed');
  try {
    const { url, ...init } = pushRequest(push, title, text);
    if (await chrome.permissions.contains(pushPermission(push.kind || 'wechat'))) {
      // 自动通知等待权限期间可能已解绑、换地址或断开平台。手动测试使用用户刚指定的目标。
      if (alive) {
        const settings = await getSettings();
        const current = push.kind ? settings.phones[push.kind] : settings.push;
        if (!alive() || !current?.on || current.key !== push.key) return { sent: false };
      }
      const res = await fetch(url, { method: 'POST', ...init, redirect: 'error', signal: AbortSignal.timeout(10000) });
      if (res.ok) {
        if (alive?.()) await log(source, B('发送成功', 'Sent'));
        return { sent: true };
      }
      if (push.kind === 'bark' && res.status === 400)
        invalidAddress = B('Bark 地址无效，请重新复制 App 首页的推送地址', "Invalid Bark address. Copy the push address from the app's home screen again");
      reason = invalidAddress || 'HTTP ' + res.status;
    } else reason = B('未授权', 'Access denied');
  } catch { /* 异常信息可能含完整地址和密钥 */ }
  if (!alive || alive()) await log(source, reason, 'error');
  return { sent: false, invalidAddress };
}

import { B, L } from './i18n.js';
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

export const PHONE_NAMES = {
  wecom: B('企业微信通知', 'WeCom notifications'),
  bark: B('苹果手机通知', 'iPhone notifications'),
  ntfy: B('安卓手机通知', 'Android notifications'),
};
const hosts = { wechat: 'sctapi.ftqq.com', bark: 'api.day.app', ntfy: 'ntfy.sh', wecom: 'qyapi.weixin.qq.com' };

export function barkKey(text) {
  const value = text.trim();
  // 裸 key 通常是 22 位短 UUID，不能把普通单词当作地址。
  if (/^[\w-]{16,}$/.test(value)) return value;
  return value.match(/https:\/\/api\.day\.app\/([\w-]+)(?=[/?#\s，。）」"']|$)/i)?.[1];
}

export function wecomKey(text) {
  return text.trim().match(/^https:\/\/qyapi\.weixin\.qq\.com\/cgi-bin\/webhook\/send\?key=([\w-]+)$/)?.[1];
}

// ntfy App 把订阅名当标题显示：可读前缀 + 12 位随机字母数字（约 60 位熵，猜不到）。
export const ntfyTopic = () => 'mituan-' + [...crypto.getRandomValues(new Uint8Array(12))].map((n) => 'abcdefghijkmnpqrstuvwxyz23456789'[n % 32]).join('');

// 按 UTF-8 字节截断，尽量在整行处断开：企业微信文本最长 2048 字节，ntfy 超过 4096 字节会转成附件，Bark 受苹果推送 4 KB 限制。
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
  const json = (url, data) => ({ url, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  switch (kind) {
    case 'wechat': return { url: base + '/' + token + '.send', body: new URLSearchParams({ title, desp: text }) };
    case 'bark': return json(base + '/push', { device_key: key, title, body: clip(text, 3000), group: 'mituan' });
    case 'ntfy': return { url: base + '/' + token + '?' + new URLSearchParams({ title }), body: clip(text, 4000) };
    case 'wecom': return json(base + '/cgi-bin/webhook/send?key=' + token, { msgtype: 'text', text: { content: clip(title + '\n' + text, 2048) } });
  }
}

export function hasPush({ push, phones }) {
  return [push, ...Object.values(phones)].some((channel) => channel.on && channel.key);
}

export function sendPushes({ push, phones }, title, text) {
  const channels = [push, ...Object.keys(PHONE_NAMES).map((kind) => ({ kind, ...phones[kind] }))];
  return Promise.all(channels.map((channel) => sendPush(channel, title, text)));
}

export async function sendPush(push, title, text) {
  if (!push?.on || !push.key || (!push.kind && !/^SCT\S+$/.test(push.key))) return false;
  let reason = B('发送失败', 'Send failed');
  try {
    const { url, ...init } = pushRequest(push, title, text);
    if (await chrome.permissions.contains(pushPermission(push.kind || 'wechat'))) {
      const res = await fetch(url, { method: 'POST', ...init, redirect: 'error', signal: AbortSignal.timeout(10000) });
      if (!res.ok) reason = 'HTTP ' + res.status;
      else if (push.kind !== 'wecom' || (await res.json()).errcode === 0) return true;
    } else reason = B('未授权', 'Access denied');
  } catch { /* 异常信息可能含完整地址和密钥 */ }
  await log(PHONE_NAMES[push.kind] || B('微信通知', 'WeChat notifications'), reason, 'error');
  return false;
}

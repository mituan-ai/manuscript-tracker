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

export function pushTitle(lines) {
  if (lines.length > 1) return L(`${lines.length} 篇投稿状态有变化`, `${lines.length} manuscripts changed status`);
  // 服务号标题限 32 字，长标题保留期刊开头和最新状态。
  const chars = [...lines[0]];
  return chars.length > 32 ? chars.slice(0, 12).join('') + '…' + chars.slice(-19).join('') : lines[0];
}

export function sendWeChatTest(push) {
  return sendPush(push, L('mituan 投稿追踪：微信提醒已开启', 'mituan Manuscript Tracker: WeChat alerts on'),
    L('稿件状态变化时会发到这里。可在插件设置里暂停或解除绑定。', 'Status changes will arrive here. Pause or unlink in the extension settings.'));
}

export async function sendPush(push, title, text) {
  if (!push?.on || !/^SCT\S+$/.test(push.key)) return false;
  let reason = B('发送失败', 'Send failed');
  try {
    if (await chrome.permissions.contains({ origins: ['https://sctapi.ftqq.com/*'] })) {
      const res = await fetch(`https://sctapi.ftqq.com/${encodeURIComponent(push.key)}.send`, {
        method: 'POST', body: new URLSearchParams({ title, desp: text }), redirect: 'error', signal: AbortSignal.timeout(10000),
      });
      if (res.ok) return true;
      reason = 'HTTP ' + res.status;
    } else reason = B('未授权', 'Access denied');
  } catch { /* 异常信息可能含完整地址和密钥 */ }
  await log(B('微信提醒', 'WeChat alerts'), reason, 'error');
  return false;
}

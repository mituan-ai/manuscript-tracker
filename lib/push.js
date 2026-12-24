import { B, L, prefixB } from './i18n.js';
import { originPattern } from './scan.js';
import { log } from './store.js';

// 在登录标签页里执行，只把 SendKey 带回扩展。
export function readSendKey() {
  if (location.origin !== 'https://sct.ftqq.com') return;
  try {
    const key = JSON.parse(localStorage.SC2_SAVED || 'null')?.user?.sendkey;
    if (typeof key === 'string' && /^(SCT|sctp)/.test(key)) return key;
  } catch { /* 等页面写入完整的登录信息 */ }
}

export function pushTitle(lines, kind) {
  if (lines.length > 1) return L(`${lines.length} 篇投稿状态有变化`, `${lines.length} manuscripts changed status`);
  // 服务号标题限 32 字，长标题保留期刊开头和最新状态。
  const chars = [...lines[0]];
  return kind === 'serverchan' && chars.length > 32 ? chars.slice(0, 12).join('') + '…' + chars.slice(-19).join('') : lines[0];
}

export function pushRequest({ kind, key }, title, text) {
  const json = (url, data) => ({ url, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  if (kind === 'serverchan') {
    const id = /^sctp(\d+)t/.exec(key)?.[1];
    const base = id ? `https://${id}.push.ft07.com/send` : 'https://sctapi.ftqq.com';
    return { url: `${base}/${encodeURIComponent(key)}.send`, method: 'POST', body: new URLSearchParams({ title, desp: text }) };
  }
  const address = (host) => /^https?:\/\//i.test(key) ? key : `https://${host}/${encodeURIComponent(key)}`;
  if (kind === 'bark') return json(address('api.day.app'), { title, body: text });
  if (kind === 'ntfy') {
    const url = new URL(address('ntfy.sh'));
    url.searchParams.set('title', title);
    return { url: url.href, method: 'POST', body: text };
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

export async function sendPush(push, title, text) {
  if (!push?.on || !push.kind || !push.key) return false;
  let reason = B('发送失败', 'Send failed');
  try {
    const { url, ...init } = pushRequest(push, title, text);
    if (await chrome.permissions.contains(pushPermission(url))) {
      const res = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(10000) });
      if (res.ok) return true;
      reason = 'HTTP ' + res.status;
    } else reason = B('未授权', 'Access denied');
  } catch { /* 异常信息可能含完整地址和密钥 */ }
  await log(B('手机推送', 'Push'), prefixB(push.kind, reason), 'error');
  return false;
}

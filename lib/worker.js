// 第 2 层：在最小化窗口里打开真实页面。
// 页面脚本（content/login.js）负责自动填表；之后同源请求也可以交给它代发，
// 用来绕开只拦截后台请求的 Cloudflare / AWS WAF。

import { needHuman, authRejected, blocked } from './errors.js';
import { B } from './i18n.js';
import { sleep, isChallenge } from './http.js';

/** tabId → 窗口任务 */
const workers = new Map();

export const getWorker = (tabId) => workers.get(tabId);
export const isWorkerTab = (tabId) => workers.has(tabId);

/** 打开最小化窗口并登记为工作窗口。site/credId 告诉页面脚本该用哪个账号。 */
export async function openWorker({ platform, credId, site, url, label }) {
  const win = await chrome.windows.create({ url, state: 'minimized', focused: false, type: 'normal' });
  const w = { platform, credId, site, label, windowId: win.id, tabId: win.tabs[0].id, attempts: 0, page: null, error: null };
  workers.set(w.tabId, w);
  return w;
}

/** 让工作窗口跳到新地址（例如下一个 ScholarOne 站点），并重置登录尝试次数。 */
export async function navigateWorker(w, url, patch = {}) {
  Object.assign(w, patch, { page: null, attempts: 0, error: null });
  await chrome.tabs.update(w.tabId, { url });
}

export async function closeWorker(w) {
  if (!w) return;
  workers.delete(w.tabId);
  await chrome.windows.remove(w.windowId).catch(() => {});
}

/** 留给你处理的窗口（等你验证时超时）用不着了（之后查成功了、断开了）：还最小化着、只有那一个标签页时关掉；你打开过、在里面另开了标签页的不动。 */
export async function closeHandedWindow(windowId) {
  const win = await chrome.windows.get(windowId, { populate: true }).catch(() => null);
  if (win?.state === 'minimized' && win.tabs?.length === 1) await chrome.windows.remove(windowId).catch(() => {});
}

/** 全部清除时关掉所有自动登录窗口。 */
export async function closeAllWorkers() {
  for (const w of [...workers.values()]) await closeWorker(w);
}

/**
 * 轮询直到 check() 返回非空值。
 * 超时：保留窗口交给用户（多半是需要人工的验证），抛出 need-human。
 */
export async function waitWorker(w, check, timeoutMs = 120000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await sleep(1500);
    // 调用扩展 API 也能让 service worker 保持运行
    const tab = await chrome.tabs.get(w.tabId).catch(() => null);
    if (!tab) {
      workers.delete(w.tabId);
      throw needHuman(B(`${w.label}：登录窗口被关了，请在网站上登录一次`, `${w.label}: the sign-in window was closed; sign in on the site once`));
    }
    if (w.error) {
      await closeWorker(w);
      throw w.error;
    }
    if (w.alive && !w.alive()) {
      await closeWorker(w);
      throw new Error(B(`${w.label}：查询已作废`, `${w.label}: the check was cancelled`));
    }
    const result = await check(w, tab);
    if (result) return result;
  }
  workers.delete(w.tabId);
  throw needHuman(B(`${w.label}：请在登录窗口里完成验证`, `${w.label}: finish the verification in the sign-in window`), { windowId: w.windowId });
}

/** 页面脚本上报当前页面。 */
export function onWorkerPage(tabId, page) {
  const w = workers.get(tabId);
  if (w) w.page = { ...page, at: Date.now() };
}

/** 页面脚本准备提交登录表单前询问。页面上已经有登录错误提示时，不再重试。 */
export function onWorkerAttempt(tabId, { error } = {}) {
  const w = workers.get(tabId);
  if (!w || (w.alive && !w.alive())) return false;
  if (error && w.attempts > 0) {
    w.error = authRejected(B(`${w.label}：${error}`, `${w.label}: ${error}`));
    return false;
  }
  // 提交两次还在登录页、又没有错误提示：多半是慢或要验证，不算密码错，不再提交，等超时把窗口交给你
  if (w.attempts >= 2) return false;
  w.attempts++;
  return true;
}

/** 让窗口里的页面脚本代发同源请求，返回与 request() 相同的结构。 */
export async function fetchViaTab(tabId, url, { form, method, headers } = {}) {
  const body = form ? new URLSearchParams(form).toString() : undefined;
  const res = await chrome.tabs.sendMessage(tabId, { type: 'tracker:fetch', url, method: method || (form ? 'POST' : 'GET'), body, headers });
  if (!res?.ok) throw new Error(B(`窗口内请求失败：${res?.error || '无响应'}`, `Request in the sign-in window failed: ${res?.error || 'no response'}`));
  if (isChallenge(res.res)) throw blocked(B(`${new URL(url).hostname} 在窗口内也返回了人机验证页`, `${new URL(url).hostname} returned a CAPTCHA page in the sign-in window as well`));
  return res.res;
}

/**
 * 会话过期时在最小化窗口里重新登录（IEEE Author Portal、Wiley、MDPI、AIP）：打开 url，浏览器自己走统一登录；
 * 停在登录页时由页面脚本用保存的账号填表（content/login.js）。
 * ready(w, tab)：窗口回到已登录的页面时为真，之后才调用 check(w) 在后台确认——登录途中后台去请求，
 * 会拿到新的匿名会话 Cookie，冲掉正在进行的登录。check 返回结果；返回 null 表示还没登上，接着等；抛出的错误原样抛出。
 * 没有账号时：窗口停在登录页（页面脚本报告，或 atLogin(tab) 认出）就放弃，关窗口，返回 null。
 * 被拒的账号不会反复试：background.js 的 stillRejected 在你更新账号前跳过定时查询。
 */
export async function signInWindow(ctx, { credId, url, label, ready, check, atLogin = () => false, timeoutMs = 120000 }) {
  const cred = credId ? await ctx.getCred(credId) : null; // 不给账号：只借浏览器里现成的登录
  ctx.log(cred ? B('登录已过期，在最小化窗口里自动登录', 'Signing in again in a minimized window') : B('在最小化窗口里尝试续登', 'Trying to renew sign-in in a minimized window'));
  if (ctx.alive && !ctx.alive()) throw new Error('Cancelled');
  const w = await openWorker({ platform: ctx.platform, credId: cred ? credId : null, url, label });
  w.alive = ctx.alive; // 断开平台、删除账号、全部清除后不再等
  try {
    const r = await waitWorker(
      w,
      async (_w, tab) => {
        // 页面加载完才算：刚打开时网址还是起始页，跳去登录页之前去请求会冲掉登录
        if (tab.status === 'complete' && (await ready(w, tab))) return (await check(w)) || null;
        return !cred && (w.page?.kind === 'login' || atLogin(tab)) ? 'login' : null;
      },
      cred ? timeoutMs : 60000,
    );
    return r === 'login' ? null : r;
  } catch (e) {
    // 没有账号时超时（多半是统一登录要你选账号）：不留窗口
    if (!cred && e.code === 'need-human') {
      await chrome.windows.remove(w.windowId).catch(() => {});
      return null;
    }
    throw e; // 有账号时超时：窗口留给你完成人机验证或两步验证
  } finally {
    if (isWorkerTab(w.tabId)) await closeWorker(w);
  }
}

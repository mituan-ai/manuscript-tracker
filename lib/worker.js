// 第 2 层：在最小化窗口里打开真实页面。
// 页面脚本（content/login.js）负责自动填表；之后同源请求也可以交给它代发，
// 用来绕开只拦截后台请求的 Cloudflare / AWS WAF。

import { needHuman, authRejected, blocked, parseError } from './errors.js';
import { B } from './i18n.js';
import { sleep, isChallenge } from './http.js';
import { updateVault, sameLogin } from './vault.js';
import { markOrcid } from './orcid.js';
import { serial } from './store.js';

/** tabId → 窗口任务 */
const workers = new Map();

export const getWorker = (tabId) => workers.get(tabId);
export const isWorkerTab = (tabId) => workers.has(tabId);

// 窗口编号在下次浏览器启动时可能指向别人。只认本次浏览器会话里交接的原标签，
// 不保存完整地址（授权回跳可能带令牌），也不在交接后的页面上继续自动填表。
async function handOver(w) {
  workers.delete(w.tabId);
  if (!chrome.storage?.session) return;
  const tab = await chrome.tabs.get(w.tabId).catch(() => null);
  if (tab?.windowId !== w.windowId) return;
  const origin = tab.url && new URL(tab.url).origin;
  const address = tab.url && await addressStamp(tab.url);
  await serial(async () => {
    const { handed = {} } = await chrome.storage.session.get('handed');
    handed[w.windowId] = { platform: w.platform, site: w.site, tabId: w.tabId, origin, address };
    await chrome.storage.session.set({ handed });
  });
}

// 用户可能在同一站点另开了页面。只在当前地址与交接时完全一致时自动收起。
async function addressStamp(url) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url));
  return Array.from(new Uint8Array(bytes)).join('.');
}

export async function handedTab(windowId, platform, site) {
  if (!windowId) return null;
  const { handed = {} } = await chrome.storage.session.get('handed');
  const entry = handed[windowId];
  if (!entry || (platform && entry.platform !== platform) || (site && entry.site !== site)) return null;
  const tab = await chrome.tabs.get(entry.tabId).catch(() => null);
  if (tab?.windowId !== windowId || (tab.url && entry.origin && new URL(tab.url).origin !== entry.origin)) return null;
  return tab;
}

export async function forgetHanded(windowId) {
  await serial(async () => {
    const { handed = {} } = await chrome.storage.session.get('handed');
    if (!handed[windowId]) return;
    delete handed[windowId];
    await chrome.storage.session.set({ handed });
  });
}

/** 打开最小化窗口并登记为工作窗口。site/credId 告诉页面脚本该用哪个账号；orcid：这次用 ORCID 登录（给哪个平台登录，见 lib/orcid.js）。 */
export async function openWorker({ platform, credId, site, url, label, maxAttempts = 2, orcid = null }) {
  // 同平台的查询由后台串行执行。跨轮仍在等本人时不再新开窗口，也不把新账号交给旧页。
  if (chrome.storage?.session) {
    const { handed = {} } = await chrome.storage.session.get('handed');
    for (const [id, entry] of Object.entries(handed)) {
      if (entry.platform !== platform || (platform === 'aip' && entry.site !== site)) continue;
      if (await handedTab(+id, platform)) throw needHuman(verificationPrompt(label), { windowId: +id });
      await forgetHanded(+id);
    }
  }
  const win = await chrome.windows.create({ url, state: 'minimized', focused: false, type: 'normal' });
  const w = { platform, credId, site, label, maxAttempts, orcid, windowId: win.id, tabId: win.tabs[0].id, attempts: 0, page: null, error: null };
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
  // 不连带关闭本人在工作窗口里新开的其他标签。
  if (chrome.tabs.remove) {
    const tab = await chrome.tabs.get(w.tabId).catch(() => null);
    if (tab?.windowId === w.windowId) await chrome.tabs.remove(w.tabId).catch(() => {});
  } else await chrome.windows.remove(w.windowId).catch(() => {});
}

/** 留给你处理的窗口（等你验证时超时）用不着了（之后查成功了、断开了）：还最小化着、只有那一个标签页时关掉；你打开过、在里面另开了标签页的不动。 */
export async function closeHandedWindow(windowId) {
  const tab = await handedTab(windowId);
  const { handed = {} } = await chrome.storage.session.get('handed');
  await forgetHanded(windowId);
  if (!tab?.url || tab.pendingUrl || handed[windowId]?.address !== await addressStamp(tab.url)) return;
  const win = await chrome.windows.get(windowId, { populate: true }).catch(() => null);
  if (win?.state === 'minimized' && win.tabs?.length === 1 && win.tabs[0].id === tab.id && win.tabs[0].url === tab.url)
    await chrome.tabs.remove(tab.id).catch(() => {});
}

/** 全部清除时关掉所有自动登录窗口。 */
export async function closeAllWorkers() {
  for (const w of [...workers.values()]) await closeWorker(w);
}

/**
 * 轮询直到 check() 返回非空值。
 * 超时：保留窗口交给用户（多半是需要人工的验证），抛出 need-human。
 */
export async function waitWorker(w, check, timeoutMs = 120000, timeoutError) {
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
  if (timeoutError) throw timeoutError(w);
  await handOver(w);
  throw needHuman(verificationPrompt(w.label), { windowId: w.windowId });
}

const verificationPrompt = (label) => B(`${label}：请在登录窗口里完成验证`, `${label}: finish the verification in the sign-in window`);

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
  // 达到上限仍在登录页：多半要验证，等用户处理，包括页面重新加载后的提交。
  if (w.attempts >= w.maxAttempts) return false;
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
 * 让工作窗口打开 url，等页面脚本报告加载好了，取回页面的 HTML，返回与 request() 相同的结构。
 * SIAM 用：Cloudflare 连窗口里页面代发的请求也拦（2026-12 在 Edge 和测试浏览器里实测 403），只放行正常打开的网页。
 * 过人机验证的中转页报告 kind 'between'，等它自己跳回来。
 */
export async function readViaTab(w, url, timeoutMs = 45000) {
  const want = new URL(url);
  const same = (u) => {
    const x = new URL(u);
    x.searchParams.delete('__cf_chl_rt_tk');
    return x.origin === want.origin && x.pathname === want.pathname && x.search === want.search;
  };
  w.page = null;
  await chrome.tabs.update(w.tabId, { url });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await sleep(700);
    const tab = await chrome.tabs.get(w.tabId).catch(() => null);
    if (!tab) throw needHuman(B(`${w.label}：窗口被关了`, `${w.label}: the window was closed`));
    if (tab.status !== 'complete' || !w.page || w.page.kind === 'between' || !same(w.page.url)) continue;
    const res = await chrome.tabs.sendMessage(w.tabId, { type: 'tracker:html' }).catch(() => null);
    if (res?.html) return { url: res.url, status: 200, ok: true, contentType: 'text/html', text: res.html };
  }
  throw blocked(B(`${want.hostname} 的页面在窗口里也没打开（可能要人机验证）`, `${want.hostname} did not open in the window either (it may need a CAPTCHA)`));
}

/** 看板跳转时页面脚本会随原页面消失。仅在原页面仍加载完成时报告读取失败。 */
export async function readDashboardTab(tabId, read, pages, message) {
  const page = await read(tabId).catch(() => null);
  if (page) return page;
  const tab = await chrome.tabs.get(tabId);
  if (tab.status !== 'complete' || !pages.test(tab.url || '')) return null;
  throw parseError(message);
}

/** check 已确认登录失败时结束等待，signInWindow 对调用方返回 null。 */
export const SIGN_IN_FAILED = Symbol('sign-in-failed');

/**
 * 会话过期时在最小化窗口里重新登录：打开 url，浏览器自己走统一登录；
 * 停在登录页时由页面脚本用保存的账号填表（content/login.js）。
 * ready(w, tab)：窗口回到已登录的页面时为真，之后才调用 check(w) 在后台确认——登录途中后台去请求，
 * 会拿到新的匿名会话 Cookie，冲掉正在进行的登录。check 返回结果；返回 null 表示还没登上，接着等；抛出的错误原样抛出。
 * 没有账号时：窗口停在登录页（页面脚本报告，或 atLogin(tab) 认出）就放弃，关窗口，返回 null。
 * 被拒的账号不会反复试：background.js 的 stillRejected 在你更新账号前跳过定时查询。
 * orcid：用 ORCID 登录（lib/orcid.js 的 orcidPlan 给出）。页面脚本在平台登录页上点「用 ORCID 登录」，到 orcid.org 用 ORCID 账号填表；
 * ORCID 密码被拒、要两步验证时记在 ORCID 状态里（不算这个平台的密码被拒），这次当作没登上（返回 null）。
 * ORCID 的授权页：需要手动授权的平台始终留给你。其他平台仅在这个窗口用保存的 ORCID 账号刚登上时自动授权。
 */
export async function signInWindow(ctx, {
  credId, orcid = null, site, connectHost, url, label, ready, check, atLogin = () => false, opening, loginMessage,
  maxAttempts, timeoutMs = 120000, timeoutError, verificationError, credential,
}) {
  if (credential && credential.id !== credId) throw new Error('Credential scope mismatch');
  const cred = credential || (credId ? await ctx.getCred(credId) : null); // 不给账号：只借浏览器里现成的登录
  if (cred?.rejected) throw authRejected();
  ctx.log(opening || (cred ? B('登录已过期，在最小化窗口里自动登录', 'Signing in again in a minimized window') : B('在最小化窗口里尝试续登', 'Trying to renew sign-in in a minimized window')));
  if (ctx.alive && !ctx.alive()) throw new Error('Cancelled');
  const w = await openWorker({ platform: ctx.platform, credId: cred ? credId : null, site, url, label, maxAttempts, orcid });
  w.credential = credential;
  w.connectHost = connectHost;
  w.alive = ctx.alive; // 断开平台、删除账号、全部清除后不再等
  // 停在 ORCID 的登录页（没允许访问 orcid.org 时读不到网址，只能等超时：授权页加载完后还要过一两秒才跳回，不能提前放弃）
  const atOrcid = (tab) => !!orcid && tab.status === 'complete' && /^https:\/\/orcid\.org\/signin/.test(tab.url || '');
  try {
    const r = await waitWorker(
      w,
      async (_w, tab) => {
        if (w.page?.kind === 'two-factor') {
          await markOrcid('twoFactor', cred);
          ctx.log(B('ORCID 要两步验证，不能自动登录', 'ORCID asks for two-factor verification; automatic sign-in is not possible'), 'warn');
          return SIGN_IN_FAILED;
        }
        if (w.page?.kind === 'verification')
          throw verificationError?.() || needHuman(B(`${label}：请在登录窗口里完成人机验证`, `${label}: complete the CAPTCHA in the sign-in window`), { keep: true });
        if (w.page?.kind === 'consent')
          throw needHuman(B(`${label}：请在 ORCID 窗口里确认授权`, `${label}: confirm access in the ORCID window`), { keep: true });
        // 页面加载完才算：刚打开时网址还是起始页，跳去登录页之前去请求会冲掉登录
        if (tab.status === 'complete') {
          if (loginMessage && !w.loginReached && atLogin(tab)) {
            w.loginReached = true;
            ctx.log(loginMessage);
          }
          if (await ready(w, tab)) return (await check(w)) || null;
        }
        return !cred && (w.page?.kind === 'login' || atLogin(tab) || atOrcid(tab)) ? SIGN_IN_FAILED : null;
      },
      cred ? timeoutMs : 60000,
      () => timeoutError?.(w) || needHuman(verificationPrompt(label), { keep: !!cred }),
    );
    return r === SIGN_IN_FAILED ? null : r;
  } catch (e) {
    if (e.code === 'need-human' && e.keep && isWorkerTab(w.tabId)) {
      await handOver(w);
      e.windowId = w.windowId;
      throw e;
    }
    // 新版和经典 EM 共用的密码只要被一边拒绝，两边都停用。更新过的密码不受影响。
    if (e.code === 'auth-rejected' && cred && (credential || credId === 'emsubmit' || credId.startsWith('em:'))) {
      await updateVault((v) => {
        const entry = v.creds?.[credId];
        const cur = entry && [entry, ...(entry.others || [])].find((c) => sameLogin(c, cred));
        if (cur && cur.savedAt === cred.savedAt) cur.rejected = true;
      }, { alive: ctx.alive });
    }
    // ORCID 密码被拒：记在 ORCID 上（账号页标红），这个平台这次按登录过期处理
    if (orcid && cred && e.code === 'auth-rejected') {
      await markOrcid('rejected', cred);
      ctx.log(B('ORCID 密码被拒绝，请在账号页更新', 'The ORCID password was rejected; update it on the Accounts page'), 'warn');
      return null;
    }
    // 没有账号时超时（多半是统一登录要你选账号）：不留窗口
    if (!cred && e.code === 'need-human' && !e.keep) {
      return null;
    }
    throw e; // 有账号时超时：窗口留给你完成人机验证或两步验证
  } finally {
    if (isWorkerTab(w.tabId)) await closeWorker(w);
  }
}

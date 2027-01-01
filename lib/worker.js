// 第 2 层：在后台标签页打开真实页面。
// 页面脚本（content/login.js）负责自动填表；之后同源请求也可以交给它代发，
// 用来绕开只拦截后台请求的 Cloudflare / AWS WAF。

import { needHuman, authRejected, blocked, parseError } from './errors.js';
import { B, prefixB } from './i18n.js';
import { sleep, isChallenge } from './http.js';
import { updateVault, sameLogin } from './vault.js';
import { markOrcid } from './orcid.js';
import { serial } from './store.js';

/** tabId → 查询任务 */
const workers = new Map();

export const getWorker = (tabId) => workers.get(tabId);
export const isWorkerTab = (tabId) => workers.has(tabId);

// 标签页编号在下次浏览器启动时可能指向别人。只认本次浏览器会话里交接的原标签页，
// 不保存完整地址（授权回跳可能带令牌），也不在交接后的页面上继续自动填表。
async function handOver(w) {
  workers.delete(w.tabId);
  if (!chrome.storage?.session) return;
  const tab = await chrome.tabs.get(w.tabId).catch(() => null);
  if (!tab) return;
  const origin = tab.url && new URL(tab.url).origin;
  const address = tab.url && await addressStamp(tab.url);
  await serial(async () => {
    const { handed = {} } = await chrome.storage.session.get('handed');
    handed[w.tabId] = { platform: w.platform, site: w.site, origin, address };
    await chrome.storage.session.set({ handed });
  });
}

// 用户可能在同一站点另开了页面。只在当前地址与交接时完全一致时自动收起。
async function addressStamp(url) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url));
  return Array.from(new Uint8Array(bytes)).join('.');
}

export async function handedInfo(tabId, platform, site) {
  if (!tabId) return null;
  const { handed = {} } = await chrome.storage.session.get('handed');
  const entry = handed[tabId];
  if (!entry || (platform && entry.platform !== platform) || (site && entry.site !== site)) return null;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || (tab.url && entry.origin && new URL(tab.url).origin !== entry.origin)) return null;
  return { tab, entry };
}

export async function handedTab(tabId, platform, site) {
  return (await handedInfo(tabId, platform, site))?.tab || null;
}

export function forgetHanded(tabId) {
  return serial(async () => {
    const { handed = {} } = await chrome.storage.session.get('handed');
    const entry = handed[tabId];
    if (!entry) return;
    delete handed[tabId];
    await chrome.storage.session.set({ handed });
    return entry;
  });
}

// 即使窗口已最小化，创建非活动标签页也不会还原它。没有普通窗口时才新建。
async function openBackgroundTab(url, beforeOpen) {
  const usable = (win) => win?.type === 'normal' && !win.incognito;
  const recent = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
  const win = usable(recent) ? recent : (await chrome.windows.getAll()).find(usable);
  if (beforeOpen) await beforeOpen(url);
  if (win) return chrome.tabs.create({ windowId: win.id, url, active: false });
  // Windows 上同时指定 focused: false 会让 Chrome 还原窗口并抢焦点。
  const created = await chrome.windows.create({ url, state: 'minimized', type: 'normal' });
  return created.tabs[0];
}

/** 登记工作标签页。site/credId 告诉页面脚本该用哪个账号；orcid：这次用 ORCID 登录（给哪个平台登录，见 lib/orcid.js）。 */
export async function openWorker({ platform, credId, site, url, label, maxAttempts = 2, orcid = null, beforeOpen }) {
  // 同平台的查询由后台串行执行。跨轮仍在等本人时不再开标签页，也不把新账号交给旧页。
  if (chrome.storage?.session) {
    const { handed = {} } = await chrome.storage.session.get('handed');
    for (const [id, entry] of Object.entries(handed)) {
      if (entry.platform !== platform || (platform === 'aip' && entry.site !== site)) continue;
      if (await handedTab(+id, platform)) throw needHuman(verificationPrompt(label), { tabId: +id });
      await forgetHanded(+id);
    }
  }
  const tab = await openBackgroundTab(url, beforeOpen);
  const w = { platform, credId, site, label, maxAttempts, orcid, tabId: tab.id, attempts: 0, page: null, error: null };
  workers.set(w.tabId, w);
  return w;
}

/** 让工作标签页跳到新地址（例如下一个 ScholarOne 站点），并重置登录尝试次数。 */
export async function navigateWorker(w, url, patch = {}) {
  Object.assign(w, patch, { page: null, attempts: 0, error: null });
  await chrome.tabs.update(w.tabId, { url });
}

export async function closeWorker(w) {
  // 交接时已从 workers 移除，查询的 finally 不再关闭交给用户的标签页。
  if (!w || !workers.delete(w.tabId)) return;
  await chrome.tabs.remove(w.tabId).catch(() => {});
}

/** 验证已不再需要时，只收起仍停在原地址、加载完成且未选中的标签页。 */
export async function closeHandedTab(tabId) {
  const entry = await forgetHanded(tabId);
  if (!entry?.address) return;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab?.url || tab.active || tab.status !== 'complete' || tab.pendingUrl) return;
  if (entry.address === await addressStamp(tab.url)) await chrome.tabs.remove(tabId).catch(() => {});
}

/** 全部清除时关掉所有自动登录标签页。 */
export async function closeAllWorkers() {
  for (const w of [...workers.values()]) await closeWorker(w);
}

// 轮询取得标签后，登录检查的异步请求期间仍可能关页。
export async function requireWorkerTab(w) {
  const tab = await chrome.tabs.get(w.tabId).catch(() => null);
  if (tab) return tab;
  if (getWorker(w.tabId) === w) workers.delete(w.tabId);
  const message = B('登录标签页被关了，请在网站上登录一次', 'The sign-in tab was closed. Sign in on the site once.');
  throw needHuman(w.label ? prefixB(w.label, message) : message);
}

/**
 * 轮询直到 check() 返回非空值。
 * 超时：保留标签页交给用户（多半是需要人工的验证），抛出 need-human。
 */
export async function waitWorker(w, check, timeoutMs = 120000, timeoutError) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await sleep(1500);
    // 调用扩展 API 也能让 service worker 保持运行
    const tab = await requireWorkerTab(w);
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
  throw needHuman(verificationPrompt(w.label), { tabId: w.tabId });
}

export const verificationPrompt = (label) => B(`${label}：请在登录标签页完成验证`, `${label}: finish verification in the sign-in tab`);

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
    w.error = w.platform === 'scholarone' ? authRejected() : authRejected(B(`${w.label}：${error}`, `${w.label}: ${error}`));
    return false;
  }
  // 达到上限仍在登录页：多半要验证，等用户处理，包括页面重新加载后的提交。
  if (w.attempts >= w.maxAttempts) return false;
  w.attempts++;
  return true;
}

/** 让标签页里的页面脚本代发同源请求，返回与 request() 相同的结构。 */
export async function fetchViaTab(tabId, url, { form, method, headers } = {}) {
  const body = form ? new URLSearchParams(form).toString() : undefined;
  const w = getWorker(tabId) || { tabId };
  let res;
  try {
    res = await chrome.tabs.sendMessage(tabId, { type: 'tracker:fetch', url, method: method || (form ? 'POST' : 'GET'), body, headers });
  } catch (e) {
    await requireWorkerTab(w);
    throw e;
  }
  if (!res?.ok) throw new Error(B(`标签页内请求失败：${res?.error || '无响应'}`, `Request in the sign-in tab failed: ${res?.error || 'no response'}`));
  if (isChallenge(res.res)) throw blocked(B(`${new URL(url).hostname} 在标签页里也要求人机验证`, `${new URL(url).hostname} also requires a CAPTCHA in the tab`));
  return res.res;
}

// SIAM 需要实际导航到目标页。等验证中转结束且网址匹配后才读取 HTML。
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
    if (!tab) throw needHuman(B(`${w.label}：标签页被关了`, `${w.label}: the tab was closed`));
    if (tab.status !== 'complete' || !w.page || w.page.kind === 'between' || !same(w.page.url)) continue;
    const res = await chrome.tabs.sendMessage(w.tabId, { type: 'tracker:html' }).catch(() => null);
    if (res?.html) return { url: res.url, status: 200, ok: true, contentType: 'text/html', text: res.html };
  }
  throw blocked(B(`${want.hostname} 的页面在标签页里也没打开（可能要人机验证）`, `${want.hostname} did not load in the tab (it may need a CAPTCHA)`));
}

/** 看板跳转时页面脚本会随原页面消失。仅在原页面仍加载完成时报告读取失败。 */
export async function readDashboardTab(tabId, read, pages, message) {
  const w = getWorker(tabId) || { tabId };
  const page = await read(tabId).catch(() => null);
  if (page) return page;
  const tab = await requireWorkerTab(w);
  if (tab.status !== 'complete' || !pages.test(tab.url || '')) return null;
  throw parseError(message);
}

/** check 已确认登录失败时结束等待，signInTab 对调用方返回 null。 */
export const SIGN_IN_FAILED = Symbol('sign-in-failed');

// 等标签页加载完成且 ready 确认回跳后才调用 check，避免匿名请求冲掉登录会话。
// check 返回空值时继续等待，返回 SIGN_IN_FAILED 时结束本次续登。
export async function signInTab(ctx, {
  credId, orcid = null, site, connectHost, url, label, ready, check, atLogin = () => false, opening, loginMessage,
  maxAttempts, timeoutMs = 120000, timeoutError, verificationError, credential,
}) {
  if (credential && credential.id !== credId) throw new Error('Credential scope mismatch');
  const cred = credential || (credId ? await ctx.getCred(credId) : null); // 不给账号：只借浏览器里现成的登录
  if (cred?.rejected) throw authRejected();
  ctx.log(opening || (cred ? B('登录已过期，在后台标签页重新登录', 'Signing in again in a background tab') : B('在后台标签页尝试续登', 'Trying to sign in again in a background tab')));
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
          throw verificationError?.() || needHuman(B(`${label}：请在登录标签页完成人机验证`, `${label}: complete the CAPTCHA in the sign-in tab`), { keep: true });
        if (w.page?.kind === 'consent')
          throw needHuman(B(`${label}：请在 ORCID 标签页确认授权`, `${label}: confirm access in the ORCID tab`), { keep: true });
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
      e.tabId = w.tabId;
      throw e;
    }
    // 只停用本次提交的账号，其他期刊和期间更新过的密码不受影响。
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
    // 没有账号时超时（多半是统一登录要你选账号）：不留标签页
    if (!cred && e.code === 'need-human' && !e.keep) {
      return null;
    }
    throw e; // 有账号时超时：标签页留给你完成人机验证或两步验证
  } finally {
    await closeWorker(w);
  }
}

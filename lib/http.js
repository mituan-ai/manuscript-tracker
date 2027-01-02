// 网络请求：带上浏览器里的 Cookie，按页面声明的编码解码。

import { classicCode, classicIdentityCode } from './em-login.js';
import { blocked } from './errors.js';
import { B } from './i18n.js';
import { backgroundAllowed, mmPage, PROPUB, SCICLOUD, sciJournalCode, ameLoginJournal, opticaLogin, CONFCOMM, FRONTIERS, DOVE, peerjLogin, JCI_LOGIN, ijsLogin, SCHOLASTICA_SIGN_IN, S1_HOST, pxpSite, pxpNeedsGrant, tandfLogin, scienceLogin, frontiersLogin, emLoginJournal, acsLogin, spieLogin, openreviewLogin, easychairLogin, insticcLogin, esHome, esJournal, nestorLogin } from './hosts.js';

/** 每个凭证只允许发往这些域名（ScholarOne、AIP 按服务器和期刊判断，见 credentialOriginOk）。 */
const CREDENTIAL_ORIGINS = {
  ieee: ['https://www.ieee.org', 'https://services10.ieee.org'],
  paperplaza: ['https://ifac-sms.org', 'https://ifac.papercept.net'],
  css: ['https://css.paperplaza.net'],
  ras: ['https://ras.papercept.net'],
  tcct: ['https://cms.amss.ac.cn'],
  // Wiley、MDPI、Springer Nature：只发往它们的登录页（AIP 是各期刊自己的网站，见 credentialOriginOk）
  wiley: ['https://wiley.scienceconnect.io'],
  mdpi: ['https://auth.mdpi.com'],
  snapp: ['https://idp-personal-authenticator.springernature.com', 'https://idp.springernature.com'],
  // 页面消息还会核对 ORCID 的回跳目标，见 page-messages.js。
  orcid: ['https://orcid.org'],
};

// 直接复用站点库的登录页判断。还要核对期刊或回跳地址的入口单独处理。
const LOGIN_PAGES = {
  acs: acsLogin, spie: spieLogin, openreview: openreviewLogin, science: scienceLogin,
  easychair: easychairLogin, insticc: insticcLogin, peerj: peerjLogin, optica: opticaLogin, ijs: ijsLogin,
  researchsquare: url => /^https:\/\/www\.researchsquare\.com\/login\/?(?:[?#]|$)/.test(url),
  nestor: nestorLogin, tandf: tandfLogin,
};

export function credentialOriginOk(credId, url, classicJournal) {
  if (Object.hasOwn(LOGIN_PAGES, credId)) return LOGIN_PAGES[credId](url);
  if (credId.startsWith('em:')) return classicCode(url) === credId.slice(3);
  if (credId === 'emsubmit' && classicJournal) return classicIdentityCode(url) === classicJournal;
  if (credId === 'emsubmit') return !!emLoginJournal(url);
  if (Object.hasOwn(FRONTIERS, credId)) return frontiersLogin(url, credId);
  if (Object.hasOwn(CONFCOMM, credId)) return url === CONFCOMM[credId] + '/auth/login';
  if (credId === 'editorialsystem') {
    const code = esJournal(url);
    return !!code && url.split('#')[0] === esHome(code);
  }
  if (credId === 'ame') return !!ameLoginJournal(url);
  if (credId === 'dove') return url === DOVE + '/login.php';
  if (credId === 'scicloud') {
    const code = url.split('/')[3];
    return sciJournalCode(code) && url === SCICLOUD + '/' + code + '/webAuth';
  }
  if (credId === 'jci') return url === JCI_LOGIN;
  if (credId.startsWith('manuscriptmanager:')) {
    const page = mmPage(url);
    return page?.page === 'router' && credId === 'manuscriptmanager:' + page.code && !/[?#]/.test(url);
  }
  if (Object.hasOwn(PROPUB, credId)) return url === PROPUB[credId] + '/api/grant/login';
  if (credId === 'scholastica') return url === SCHOLASTICA_SIGN_IN;
  if (credId === 'inderscience') return /^https:\/\/(?:www\.)?indersciencesubmissions\.com\/(?:(?:session\/)?index\.php)?(?:[?#]|$)/.test(url);
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  // 单个期刊的账号（scholarone:<站点>、aip:<网站>）只发往那本期刊所在的服务器、网站
  const [platform, site] = String(credId).split(/:(.*)/);
  if (platform === 'scholarone' && u.protocol === 'https:' && S1_HOST.test(u.hostname)) {
    if (!site) return true;
    // 网址是 <服务器>.manuscriptcentral.com/<期刊>/…：服务器和期刊都要对上（同一台服务器上的别的期刊也不发）
    const [server, journal] = site.includes('/') ? site.split('/') : ['mc', site];
    return u.hostname.split('.')[0] === server && u.pathname.split('/')[1]?.toLowerCase() === journal.toLowerCase();
  }
  // 通用的 aip 账号只用在 AIP 期刊上，不发往 SIAM
  if (platform === 'aip') {
    const journal = pxpSite(u.href);
    return !!journal && (site ? journal === site : !pxpNeedsGrant(journal));
  }
  return (CREDENTIAL_ORIGINS[platform] || []).includes(u.origin);
}

export function assertCredentialOrigin(credId, url) {
  if (!credentialOriginOk(credId, url)) throw new Error(B(`拒绝把 ${credId} 的凭证发往 ${new URL(url).origin}`, `Refused to send ${credId} credentials to ${new URL(url).origin}`));
}

/** 记录最近八次请求的状态和耗时。页面内请求传入执行函数，令牌只留在页面里。 */
export function trackedRequest(requests, signal) {
  return async (urlOrRead, opts) => {
    const started = Date.now();
    let status = 0;
    try {
      const response = typeof urlOrRead === 'function' ? await urlOrRead() : await request(urlOrRead, { ...opts, signal });
      status = response?.status || 0;
      return response;
    } catch (error) {
      status = Number(error.message?.match(/HTTP (\d{3})/)?.[1]) || 0;
      throw error;
    } finally {
      requests.push({ status, ms: Date.now() - started });
      if (requests.length > 8) requests.shift();
    }
  };
}

function toParams(input) {
  if (input instanceof URLSearchParams) return input;
  const p = new URLSearchParams();
  const entries = Array.isArray(input) ? input : Object.entries(input);
  for (const [k, v] of entries) if (v != null) p.append(k, String(v));
  return p;
}

/** 从表单字段对出发，用 overrides 覆盖（同名字段全部替换）。 */
export function formWith(pairs, overrides = {}) {
  const p = toParams(pairs);
  for (const [k, v] of Object.entries(overrides)) p.set(k, String(v));
  return p;
}

function decode(buf, contentType) {
  let charset = /charset=["']?([\w-]+)/i.exec(contentType || '')?.[1];
  if (!charset) {
    const head = new TextDecoder('latin1').decode(buf.slice(0, 4096));
    charset = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1];
  }
  try {
    return new TextDecoder(charset || 'utf-8').decode(buf);
  } catch {
    return new TextDecoder('utf-8').decode(buf);
  }
}

/**
 * @param {string} url
 * @param {{method?: string, form?: any, json?: object, headers?: object, timeoutMs?: number}} opts
 */
// 扩展的 service worker 里，fetch 超过 30 秒没有响应时整个 worker 会被浏览器终止，所以限时 25 秒（含读取正文）
/**
 * 带 Cookie 的请求。服务器出错（5xx、限流）时直接抛「暂时不可用」：那是对方的问题，不是没登录、也不是改版。
 * allowDown：逐条查询、要自己区分哪几条没查到的（Elsevier、IOP）设为 true。
 */
export async function request(url, { method, form, json, headers = {}, timeoutMs = 25000, allowDown = false, signal, redirect, omitCookies = false } = {}) {
  if (!backgroundAllowed(url)) throw new Error(B('不允许后台访问此网站（HTTP）', 'Background HTTP access is disabled'));
  const init = { method: method || (form || json ? 'POST' : 'GET'), credentials: omitCookies ? 'omit' : 'include', cache: 'no-store', headers: { ...headers } };
  if (redirect) init.redirect = redirect;
  if (form) init.body = form instanceof FormData ? form : toParams(form);
  if (json) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(json);
  }
  signal?.throwIfAborted();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  init.signal = signal ? AbortSignal.any([signal, ctrl.signal]) : ctrl.signal;
  let resp, buf;
  try {
    resp = await fetch(url, init);
    buf = await resp.arrayBuffer();
  } catch (e) {
    signal?.throwIfAborted();
    if (e?.name === 'AbortError') throw new Error(B(`${new URL(url).hostname} 超过 ${timeoutMs / 1000} 秒没有响应`, `${new URL(url).hostname} did not respond within ${timeoutMs / 1000} s`));
    throw e;
  } finally {
    clearTimeout(timer);
  }
  const text = decode(buf, resp.headers.get('content-type'));
  const res = { url: resp.url, status: resp.status, ok: resp.ok, contentType: resp.headers.get('content-type') || '', text };
  if (isChallenge(res)) throw blocked(B(`${new URL(url).hostname} 返回了人机验证页（HTTP ${res.status}）`, `${new URL(url).hostname} returned a CAPTCHA page (HTTP ${res.status})`));
  return allowDown ? res : throwIfDown(res, new URL(url).hostname);
}

/** 服务器出错、维护或限流：是那边的问题，不是没登录、也不是改版，下一轮自动重试。 */
export function isDown(r) {
  if (r.status >= 500 || r.status === 429 || r.status === 424) return true;
  // Snapp 和统一后台的停机页也会返回 404，普通的页面丢失仍交给适配器判断。
  if (r.status !== 404 || !/^https:\/\/(?:submission|link)\.springernature\.com\//i.test(r.url)) return false;
  return /\bThis Springer Nature application is currently unavailable\b/i.test(
    (r.text || '').replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '));
}

/** 服务器出错时抛出「暂时不可用」。name 省略时由调用方在前面加上是哪个网站。 */
export function throwIfDown(r, name = '') {
  if (!isDown(r)) return r;
  const message = B(`${name ? `${name} ` : ''}暂时不可用（HTTP ${r.status}），稍后自动重试`, `${name ? `${name} is t` : 'T'}emporarily unavailable (HTTP ${r.status}); it will be retried automatically`);
  throw Object.assign(new Error(message), { unavailable: true });
}

// 后台跟随登录跳转可能失败。只在原地址确认发生跳转时按未登录处理。
export async function signedOutOrThrow(e, url) {
  if (!(e instanceof TypeError) || !backgroundAllowed(url)) throw e;
  const redirected = await fetch(url, { credentials: 'include', cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(8000) }).then(
    (r) => r.type === 'opaqueredirect',
    () => false,
  );
  if (redirected) return null;
  throw e;
}

/** Cloudflare 的 "Just a moment" 页，或 AWS WAF 的 202 挑战。 */
export function isChallenge(res) {
  if (res.status === 202 && res.text.length < 2000 && /awswaf|challenge|^\s*$/i.test(res.text)) return true;
  if (res.status !== 403 && res.status !== 503 && res.status !== 429) return false;
  return /Just a moment|challenge-platform|cf_chl_opt|cf-browser-verification|AwsWafIntegration/i.test(res.text);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 经典 Editorial Manager 仍是 web 网站，期刊代码只用于限定登录范围。
import { EM_ID, LOGIN_PERMISSION, emJournalCode } from './hosts.js';

export const EM_CLASSIC = 'https://www.editorialmanager.com';
// URL 会自动去掉显式的 :443，先检查原始网址的域名边界。
function onOrigin(url, origin) {
  return typeof url === 'string' && url.slice(0, origin.length + 1).toLowerCase() === origin + '/' && URL.canParse(url);
}

export function classicCode(url) {
  if (!onOrigin(url, EM_CLASSIC)) return null;
  const u = new URL(url);
  if (u.origin !== EM_CLASSIC || u.username || u.password) return null;
  return /^\/([a-z0-9][\w-]{0,63})\//i.exec(u.pathname)?.[1].toLowerCase() || null;
}

export function classicPageCode(page) {
  const code = classicCode(page?.url);
  return code && page.site === 'editorialmanager.com/' + code ? code : null;
}

export const emOrigins = (identity) => [EM_CLASSIC + '/*', ...(identity === false ? [] : [LOGIN_PERMISSION.emsubmit])];
export const emAccount = (code, identity) => identity ? 'emsubmit' : 'em:' + code;
const callback = (code) => EM_CLASSIC + '/' + code + '/RequiredRegistrationQuestions.aspx';

export function classicLogin(code, identity) {
  if (!identity) return EM_CLASSIC + '/' + code + '/login.asp';
  // 与 login.asp 上 Continue with Elsevier 的 identityLogin() 入口一致。
  return EM_ID + '/?' + new URLSearchParams({ journalAcronym: code, redirectUrl: callback(code), embedded: 'true', provider: 'ELSEVIER' });
}

export function classicIdentityCode(url) {
  if (!onOrigin(url, EM_ID)) return null;
  const u = new URL(url);
  if (u.origin !== EM_ID || u.username || u.password || u.pathname !== '/') return null;
  const q = u.searchParams;
  const code = emJournalCode(q.get('journalAcronym'));
  if (!code || q.get('provider') !== 'ELSEVIER' || q.get('redirectUrl') !== callback(code)) return null;
  return ['journalAcronym', 'provider', 'redirectUrl'].every((k) => q.getAll(k).length === 1) ? code.toLowerCase() : null;
}

export function emIdentity(doc) {
  const fields = doc.querySelectorAll('input#hdnUseIdentityLogin');
  const value = fields.length === 1 && fields[0].value.toLowerCase();
  return value === 'true' ? true : value === 'false' ? false : null;
}

// 不带 Cookie 获取公开表单，避免识别账号类型时切换或重置当前期刊会话。识别不了就不填。
export async function readEmIdentity({ request, extract }, code) {
  const url = classicLogin(code, false);
  try {
    const r = await request(url, { omitCookies: true, redirect: 'manual' });
    if (r.ok && classicCode(r.url) === code) return await extract('emIdentity', r.text, r.url);
  } catch {}
  return null;
}

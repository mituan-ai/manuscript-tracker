import { loginIdOf, loginOwner } from './accounts.js';
import { authRejected, needCredential } from './errors.js';
import { S1_HOST } from './hosts.js';
import { B, mapB, prefixB } from './i18n.js';
import { scrub } from './report.js';

// 每个平台须在真机确认原登录能恢复后才能启用。没有界面设置。
// IEEE 的 auth.submission.researchexchange.com 不在权限内，无法还原登录，不能轮换。
export const ROTATION = { scholarone: false, em: false };

export const EM_HOSTS = ['www.editorialmanager.com', 'id.editorialmanager.com', 'submit.editorialmanager.com', 'core.submit.editorialmanager.com'];

async function siteOpen(ctx, platform) {
  const url = platform === 'em' ? 'https://*.editorialmanager.com/*' : 'https://*.manuscriptcentral.com/*';
  if (!(await chrome.tabs.query({ url })).length) return false;
  ctx.retryRotation = true;
  return true;
}

// 仅在原会话身份得到确认时更新。临时轮换、手填密码、恢复备份都不算登录成功。
export function confirmedLogin(state, loginId) {
  return loginId ? { ...state, confirmedLogins: { ...state.confirmedLogins, [loginId]: Date.now() } } : state;
}

// 续登与轮换独立。单账号仍可首次试登，多账号先找原登录，再按已确认的成功时间选择。
export async function renewalCredential(ctx, id, owner, rejected) {
  if (!ctx.getCreds) {
    const cred = await ctx.getCred(id);
    if (cred && (cred.rejected || rejected?.(cred, (await loginOwner(cred.id, cred.username))?.accountId))) throw authRejected();
    return cred && { id, ...cred };
  }
  const rows = await ctx.getCreds(id);
  if (!rows.length) return null;
  const state = await ctx.getState();
  const { removedAccounts = {}, accountLinks = {}, rexAccount } =
    await chrome.storage.local.get(['removedAccounts', 'accountLinks', 'rexAccount']);
  // 旧版顶层 rexAccount 是本人编号的摘要，需要经过已确认的登录名映射。
  const current = id === 'ieee' ? state.rexAccount || rexAccount : owner?.accountId;
  const preferred = current && loginIdOf({ accountId: current }, accountLinks);
  let latest, last = 0, denied = false;
  for (const cred of rows) {
    const { accountId } = await loginOwner(cred.id, cred.username);
    if (removedAccounts[accountId]) continue;
    if (cred.rejected || rejected?.(cred, accountId)) {
      denied = true;
      continue;
    }
    if (rows.length === 1 || accountId === preferred) return cred;
    const at = Math.max(state.confirmedLogins?.[accountId] || 0, cred.source === 'captured' ? cred.savedAt : 0);
    if (at > last) {
      latest = cred;
      last = at;
    }
  }
  if (latest) return latest;
  if (denied) throw authRejected();
  throw needCredential(B('请在网站登录一次', 'Sign in on the site once'));
}

// 只枚举这些主机能用的 Cookie（含有权限的父域、所有路径及分区），不碰同一父域的其他子站。
const matches = (host, c) => host === c.domain.replace(/^\./, '') || (!c.hostOnly && host.endsWith('.' + c.domain.replace(/^\./, '')));
const LOGIN_COOKIES = {
  scholarone: ['SESSION', 'AWSALB'],
  em: ['EMSessionID', 'EMIdentity', 'csrfToken', 'CurrentLang'],
};

async function cookies(hosts, menuUrl) {
  const domains = new Set(hosts.map((h) => h.split('.').slice(-2).join('.')));
  const all = [];
  for (const domain of domains) {
    const rows = await chrome.cookies.getAll({ domain, partitionKey: {} });
    all.push(...rows.filter((c) => hosts.some((host) => matches(host, c))));
  }
  // 只有 HTTPS 权限时 getAll 会漏掉非 Secure Cookie。经典 EM 的会话还可能只对当刊路径有效。
  const requests = [];
  for (const host of hosts) {
    const names = S1_HOST.test(host) ? LOGIN_COOKIES.scholarone : EM_HOSTS.includes(host) ? LOGIN_COOKIES.em : [];
    const root = 'https://' + host + '/';
    const urls = menuUrl?.startsWith(root) ? [root, menuUrl] : [root];
    for (const url of urls) for (const name of names)
      requests.push(chrome.cookies.get({ url, name, partitionKey: {} }));
  }
  const named = await Promise.all(requests);
  // 同一父域可能被多个主机读到。保留不同路径和分区的同名项。
  const unique = new Map();
  for (const c of [...all, ...named]) {
    if (!c) continue;
    const key = JSON.stringify([c.storeId, c.domain, c.hostOnly, c.path, c.name,
      c.partitionKey?.topLevelSite, c.partitionKey?.hasCrossSiteAncestor]);
    unique.set(key, c);
  }
  return [...unique.values()];
}

// remove 只有网址和名称，无法精确区分同名同路径的主机与父域。用相同属性写入已过期值。
function write(hosts, c, expire = false) {
  const { name, value, path, secure, httpOnly, sameSite, storeId, partitionKey } = c;
  const url = 'https://' + hosts.find((host) => matches(host, c)) + path;
  return chrome.cookies.set({
    url, name, value, path, secure, httpOnly, sameSite, storeId,
    ...(!c.hostOnly && { domain: c.domain }), ...(partitionKey && { partitionKey }),
    ...(expire ? { expirationDate: 1 } : !c.session && { expirationDate: c.expirationDate }),
  });
}

const signature = (rows) => rows.map((c) => JSON.stringify([c.name, c.value, c.domain, c.hostOnly, c.path, c.secure,
  c.httpOnly, c.sameSite, c.storeId, c.session, c.expirationDate, c.partitionKey?.topLevelSite, c.partitionKey?.hasCrossSiteAncestor])).sort().join('\n');

async function restore(hosts, saved, snapshot) {
  const current = await snapshot();
  const cleared = await Promise.allSettled(current.map((c) => write(hosts, c, true)));
  const written = await Promise.allSettled(saved.map((c) => write(hosts, c)));
  if ([...cleared, ...written].some((r) => r.status === 'rejected') || signature(await snapshot()) !== signature(saved))
    throw new Error('Cookie restore failed');
}

// 快照只留在内存里。请求、登录、读取或取消出错也必须关掉临时会话，最后用原站点复核。
export async function withCookies(hosts, read, verify, menuUrl) {
  const snapshot = () => cookies(hosts, menuUrl);
  const saved = await snapshot();
  try {
    for (const c of saved) await write(hosts, c, true);
    if ((await snapshot()).length) throw new Error('Cookie isolation failed');
    return await read();
  } finally {
    try {
      await restore(hosts, saved, snapshot);
      if (!await verify()) throw new Error('Session mismatch');
    } catch (cause) {
      // 即使复核本身改写了登录，也不能留下临时账号。尽力再次清理、还原，但仍按失败停用。
      await restore(hosts, saved, snapshot).catch(() => {});
      throw Object.assign(new Error('Session restore failed', { cause }), { restoreFailed: true });
    }
  }
}

// 网站可能在登录错误和页面标题中回显账号。拒绝登录时不用网站原文，其他错误也去掉凭据。
function rotationLog(site, error, credentials) {
  const cause = error.restoreFailed && error.cause || error;
  const code = cause.code || (error.restoreFailed ? 'restore-failed' : cause.name || 'error');
  const message = code === 'auth-rejected' ? authRejected().message : cause.message;
  const secrets = credentials.flatMap(({ username, password }) => [username, username?.split('@')[0], password])
    .filter(Boolean).flatMap((s) => [s, encodeURIComponent(s.toWellFormed())]);
  const pattern = new RegExp(secrets.sort((a, b) => b.length - a.length).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gi');
  const detail = mapB(message, (part) => scrub(part.replace(pattern, '…')).slice(0, 150));
  return prefixB(site, prefixB(code, detail));
}

export async function rotate(ctx, { platform, hosts, menuUrl, id, site, owner, rejected, read, verify, warnings }) {
  const results = [];
  if (!ROTATION[platform] || (await ctx.getState()).rotationStopped) return results;
  const { accountLinks = {}, removedAccounts = {} } = await chrome.storage.local.get(['accountLinks', 'removedAccounts']);
  const current = owner && loginIdOf(owner, accountLinks);
  const credentials = await ctx.getCreds(id);
  if (credentials.length < 2 && !owner) return results;
  for (const cred of credentials) {
    const login = await loginOwner(cred.id, cred.username);
    if (!login || current === login.accountId || removedAccounts[login.accountId]) continue;
    if (!ctx.alive()) break;
    try {
      if (cred.rejected || rejected?.(cred, login.accountId)) {
        await ctx.log(prefixB(site, B('另一个账号此前登录被拒，跳过', 'Skipped another account after a rejected sign-in')), 'info');
        continue;
      }
      if (await siteOpen(ctx, platform)) {
        await ctx.log(prefixB(site, B('网站页面已打开，跳过轮换', 'Skipped account rotation while the site is open')), 'info');
        break;
      }
      const result = await withCookies(hosts, async () => {
        if (!ctx.alive()) throw new Error('Cancelled');
        return read(cred, login);
      }, verify, menuUrl);
      results.push(result);
      const count = new Set(result.map((it) => it.key)).size;
      await ctx.log(prefixB(site, B(`另一个账号 ${count} 篇`, `Another account: ${count} manuscript${count === 1 ? '' : 's'}`)), 'info');
    } catch (e) {
      const message = e.restoreFailed
        ? B('未能确认原登录已恢复，已停止轮换账号', 'Original sign-in could not be verified. Account rotation stopped.')
        : B('另一个账号未能读取', 'Could not check another account');
      warnings.push(message);
      await ctx.log(rotationLog(site, e, credentials), e.restoreFailed ? 'error' : 'warn');
      if (e.restoreFailed) {
        await ctx.setState({ rotationStopped: true });
        break;
      }
    }
  }
  return results;
}

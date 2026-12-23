import { loginIdOf, loginOwner } from './accounts.js';
import { B } from './i18n.js';

// 每个平台须在真机确认原登录能恢复后才能启用。没有界面设置。
export const ROTATION = { scholarone: false, rex: false, em: false };

export const REX_HOSTS = ['ieee.submission.researchexchange.com', 'ieee-rex.scienceconnect.io', 'www.ieee.org', 'services10.ieee.org'];
export const EM_HOSTS = ['www.editorialmanager.com', 'id.editorialmanager.com', 'submit.editorialmanager.com', 'core.submit.editorialmanager.com'];

async function siteOpen(ctx, platform) {
  const url = platform === 'rex' ? REX_HOSTS.map((h) => 'https://' + h + '/*') :
    platform === 'em' ? 'https://*.editorialmanager.com/*' : 'https://*.manuscriptcentral.com/*';
  if (!(await chrome.tabs.query({ url })).length) return false;
  ctx.retryRotation = true;
  return true;
}

// 原会话失效后，单账号保持原续登流程。多个候选时，未开放轮换的平台等用户自己登录。
export async function canRenew(ctx, platform, id) {
  if (!ctx.getCreds || (await ctx.getCreds(id)).length < 2) return true;
  return ROTATION[platform] && !(await ctx.getState()).rotationStopped && !await siteOpen(ctx, platform);
}

// 只枚举这些主机能用的 Cookie（含有权限的父域、所有路径及分区），不碰同一父域的其他子站。
const matches = (host, c) => host === c.domain.replace(/^\./, '') || (!c.hostOnly && host.endsWith('.' + c.domain.replace(/^\./, '')));
async function cookies(hosts) {
  const domains = new Set(hosts.map((h) => h.split('.').slice(-2).join('.')));
  const all = [];
  for (const domain of domains) {
    const rows = await chrome.cookies.getAll({ domain, partitionKey: {} });
    all.push(...rows.filter((c) => hosts.some((host) => matches(host, c))));
  }
  return all;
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

async function restore(hosts, saved) {
  const current = await cookies(hosts);
  const cleared = await Promise.allSettled(current.map((c) => write(hosts, c, true)));
  const written = await Promise.allSettled(saved.map((c) => write(hosts, c)));
  if ([...cleared, ...written].some((r) => r.status === 'rejected') || signature(await cookies(hosts)) !== signature(saved))
    throw new Error('Cookie restore failed');
}

// 快照只留在内存里。请求、登录、读取或取消出错也必须关掉临时会话，最后用原站点复核。
export async function withCookies(hosts, read, verify) {
  const saved = await cookies(hosts);
  try {
    for (const c of saved) await write(hosts, c, true);
    if ((await cookies(hosts)).length) throw new Error('Cookie isolation failed');
    return await read();
  } finally {
    try {
      await restore(hosts, saved);
      if (!await verify()) throw new Error('Session mismatch');
    } catch {
      // 即使复核本身改写了登录，也不能留下临时账号。尽力再次清理、还原，但仍按失败停用。
      await restore(hosts, saved).catch(() => {});
      throw Object.assign(new Error('Session restore failed'), { restoreFailed: true });
    }
  }
}

export async function rotate(ctx, { platform, hosts, id, owner, read, verify, warnings }) {
  const results = [];
  if (!ROTATION[platform] || (await ctx.getState()).rotationStopped) return results;
  const { accountLinks = {}, removedAccounts = {} } = await chrome.storage.local.get(['accountLinks', 'removedAccounts']);
  const current = owner && loginIdOf(owner, accountLinks);
  const credentials = await ctx.getCreds(id);
  if (credentials.length < 2 && (!owner || (platform === 'rex' && current === owner.accountId))) return results;
  for (const cred of credentials) {
    const login = await loginOwner(cred.id, cred.username);
    if (cred.rejected || !login || current === login.accountId || removedAccounts[login.accountId]) continue;
    if (!ctx.alive()) break;
    try {
      if (await siteOpen(ctx, platform)) break;
      const result = await withCookies(hosts, async () => {
        if (!ctx.alive()) throw new Error('Cancelled');
        return read(cred, login);
      }, verify);
      results.push(result);
    } catch (e) {
      const message = e.restoreFailed
        ? B('未能确认原登录已恢复，已停止轮换账号', 'Original sign-in could not be verified. Account rotation stopped.')
        : B('另一个账号未能读取', 'Could not check another account');
      warnings.push(message);
      await ctx.log(message, e.restoreFailed ? 'error' : 'warn');
      if (e.restoreFailed) {
        await ctx.setState({ rotationStopped: true });
        break;
      }
    }
  }
  return results;
}

// 核对手动登录的站点和账号范围，按标签页暂存，确认成功后写入账号库。
import { ejpCredFamily, ejpOff } from './ejp.js';
import { mmPage, esJournal, s1SiteOf, S1_SITE, SESSION_SITES, pxpSite, orcidReturnOf, ameJournal, ameLoginJournal } from './hosts.js';
import { classicJournalX, journalXAccount, journalXLabel } from './journalx.js';
import { ojsPage } from './ojs.js';
import { cut } from './scan.js';
import { classicCode, classicPageCode, classicLoginCode, classicIdentityCode, emAccount, emOrigins, readEmIdentity } from './em-login.js';
import { noteOrcidUse } from './orcid.js';
import { extract } from './dom.js';
import { credentialOriginOk, request } from './http.js';
import { supportsOwners, loginOwner, setEmLogin } from './accounts.js';
import { resumeRotation } from './s1-accounts.js';
import { confirmedLogin } from './rotation.js';
import { s1Credentials, credentialRows, sameLogin, setCredential, readVault } from './vault.js';
import { getSettings, getPlatformState, updatePlatformState, setPlatformStatus, log } from './store.js';
import { isWorkerTab } from './worker.js';
import { B } from './i18n.js';
import { byId, adapterOfCred, clearNoSession, isIeeeS1Site } from './platforms.js';
import { guard, invalidate, retrySoonIfStuck, retrySoon } from './checks.js';

// 已添加的期刊才参与登录。页面上的账号类型只用于显示和手动登录，自动登录前重新读公开表单。
export async function identifyEm(page, identity) {
  const code = classicPageCode(page);
  if (!code || !await chrome.permissions.contains({ origins: emOrigins(false) })) return null;
  identity ??= await readEmIdentity({ request, extract }, code);
  if (typeof identity !== 'boolean') return null;
  if (page.emIdentity !== identity) await updatePlatformState('web', (st) => {
    const cur = st.pages?.[page.site];
    if (classicPageCode(cur) !== code) return st;
    return { ...st, pages: { ...st.pages, [page.site]: { ...cur, emIdentity: identity } } };
  });
  return { id: emAccount(code), identity };
}

export function emSender(sender) {
  const code = classicCode(sender.url) || classicIdentityCode(sender.url);
  // 只允许本刊自己的内嵌页面。统一登录只在顶层页面。
  if (!code || (sender.frameId && (classicCode(sender.url) !== code || classicCode(sender.tab.url) !== code))) return null;
  return code;
}

export async function ejpCredOff(id) {
  const family = id && ejpCredFamily(id);
  return family && ejpOff(await getPlatformState('aip')).includes(family);
}

export async function clearCaptures(match = () => true) {
  const pending = await chrome.storage.session.get(null);
  const keys = Object.keys(pending).filter(key => key.startsWith('capture:') && match(pending[key]));
  if (keys.length) await chrome.storage.session.remove(keys);
}

// AIP 按刊暂存。经典 EM 统一登录和新版投稿共用账号，第一步可能还只有用户名。
export function clearPending(id) {
  return clearCaptures(c => {
    if (c.platform === 'manuscriptmanager') return id === c.platform || id === c.platform + ':' + c.site;
    if (c.platform === 'aip') return id === 'aip:' + c.site;
    if (c.emSite) return (c.credential || 'emsubmit') === id;
    return c.platform === id;
  });
}

// 先在当前标签页暂存手动登录，经页面或接口核验后再加密保存。
export async function captureCredential(msg, sender) {
  if (isWorkerTab(sender.tab.id) || !(await getSettings()).captureLogins) return { ok: false };
  // 页面上手动登录用该期刊的账号标识核对。通用 aip 账号只允许发往 Peer X-Press。
  let credential = msg.platform === 'aip' ? `aip:${pxpSite(sender.url)}` : msg.platform;
  let emSite;
  if (msg.platform === 'em') {
    const code = emSender(sender);
    emSite = 'editorialmanager.com/' + code;
    const page = (await getPlatformState('web')).pages?.[emSite];
    if (!code || classicPageCode(page) !== code || typeof page.emIdentity !== 'boolean') return { ok: false };
    if (classicLoginCode(sender.url) === code) credential = emAccount(code);
    else if (page.emIdentity && classicIdentityCode(sender.url) === code) credential = 'emsubmit';
    else return { ok: false };
    if (!credentialOriginOk(credential, sender.url, code)) return { ok: false };
  } else if (msg.platform === 'dove') {
    // 两个登录入口都能记手动输入，自动填表只允许 login.php。
    if (sender.frameId || !/^https:\/\/www\.dovepress\.com\/login(?:_required)?\.php$/.test(sender.url)) return { ok: false };
  } else if (msg.platform === 'manuscriptmanager') {
    const page = mmPage(sender.url);
    if (sender.frameId || page?.page !== 'login') return { ok: false };
    credential += ':' + page.code;
  } else if (msg.platform === 'imrpress') {
    // Vue 跳转到登录页时，sender.url 仍可能是进入站点的地址。
    if (sender.frameId || !sender.url.startsWith('https://submit.imrpress.com/') ||
        !/^https:\/\/submit\.imrpress\.com\/login\/?(?:[?#]|$)/.test(sender.tab.url || sender.url)) return { ok: false };
  } else if (msg.platform === 'scholastica') {
    // 手动输入只认登录页，后台续登只向登录接口提交。
    if (sender.frameId || !/^https:\/\/app\.scholasticahq\.com\/login\/?(?:[?#]|$)/.test(sender.url)) return { ok: false };
  } else if (!credentialOriginOk(credential, sender.url)) return { ok: false };
  const def = SESSION_SITES[msg.platform];
  if (def) {
    const state = await getPlatformState(msg.platform);
    if (msg.platform === 'editorialsystem' && (sender.frameId || !Object.hasOwn(state.sites || {}, esJournal(sender.url)))) return { ok: false };
    if (state.off || (msg.platform === 'aip' && ejpOff(state).includes(ejpCredFamily(credential))) || (def.connectFirst && !def.autoConnect && !state.connected)) return { ok: false };
  }
  const key = `capture:${sender.tab.id}`;
  if (def?.twoStep || (emSite && credential === 'emsubmit')) {
    if (msg.username && !msg.password) {
      await chrome.storage.session.set({ [key]: { platform: msg.platform, emSite, username: msg.username, at: Date.now() } });
      return { ok: true };
    }
    if (!msg.username) {
      const staged = await pendingCapture(sender.tab.id);
      if (staged?.platform === msg.platform && staged.emSite === emSite && Date.now() - staged.at < 300000) msg.username = staged.username;
    }
  }
  if (!msg.username || !msg.password) return { ok: false };
  // ORCID 账号：只在你用 ORCID 登录支持的投稿网站时记下（为别的事登录 ORCID 不记）
  const orcid = msg.platform === 'orcid' ? orcidReturnOf(sender.url) : null;
  if (msg.platform === 'orcid' && (!orcid || await ejpCredOff(orcid))) return { ok: false };
  if (SESSION_SITES[orcid]?.connectFirst && !(await getPlatformState(orcid)).connected) return { ok: false };
  const site = msg.platform === 'scholarone' ? s1SiteOf(sender.url) : msg.platform === 'aip' ? pxpSite(sender.url)
    : msg.platform === 'manuscriptmanager' ? mmPage(sender.url).code
    : msg.platform === 'ame' ? ameLoginJournal(sender.url)
    : msg.platform === 'editorialsystem' ? esJournal(sender.url) : undefined;
  if (site === null) return { ok: false };
  // 已移除的账号连临时密码也不保留。仍需等作者页确认，以便拦住这个会话的稿件。
  const blocked = await removedLogin(credential, msg.username, site);
  const staged = { platform: msg.platform, ...(emSite && { emSite, credential }), site, orcid, journal: cut(msg.journal, 120), username: msg.username, ...(blocked ? { blocked } : { password: msg.password }), host: new URL(sender.url).host, at: Date.now() };
  await chrome.storage.session.set({ [key]: staged });
  return { ok: true, pending: true };
}

export async function pendingCapture(tabId) {
  const key = 'capture:' + tabId;
  return (await chrome.storage.session.get(key))[key] || null;
}

/**
 * platform：登录后打开的页面属于哪个平台。只认同一个平台记下的账号（IEEE 在 ieee.org 登录后会到 Author Portal；
 * AIP 要是同一本期刊）：同一个标签页转去了别的平台，不能当作刚才那次登录成功了。
 */
export async function settleCapture(tabId, url, platform, { loginForm, loginError, authorPage, reviewerPage, pending } = {}) {
  // 接口或看板验证期间可能提交了另一份账号。只确认请求发出时暂存的那次登录。
  if (pending === null) return;
  const c = await pendingCapture(tabId);
  if (!c || (pending && (c.at !== pending.at || c.username !== pending.username || c.password !== pending.password))) return;
  // ORCID：登录后同一个标签页到了授权页（还是 orcid.org），或回到了它在给登录的平台
  const same = c.platform === platform || (c.platform === 'ieee' && platform === 'rex') || (c.platform === 'orcid' && c.orcid?.split(':')[0] === platform);
  if (!same || (['aip', 'manuscriptmanager'].includes(c.platform) && new URL(url).host !== c.host)) return;
  if (platform === 'ame' && !loginError && ameJournal(url) !== c.site) return;
  if (platform === 'editorialsystem' && (esJournal(url) !== c.site || (!loginError && !loginForm && !authorPage))) return;
  if (platform === 'em') {
    const code = classicCode(url) || classicIdentityCode(url);
    if (!code || c.emSite !== 'editorialmanager.com/' + code) return;
    if (!loginError && !loginForm && (!(authorPage || reviewerPage) || !classicCode(url))) return;
  }
  const fresh = Date.now() - c.at < 5 * 60000;
  if (fresh && !loginError) {
    if (!c.password && !c.blocked) return;
    if (c.platform === 'orcid' && platform === 'orcid' && !/^\/oauth\//.test(new URL(url).pathname)) return;
    if (platform === 'scholarone' && (s1SiteOf(url) !== c.site || !authorPage)) return;
    if (SESSION_SITES[platform] && !SESSION_SITES[platform].pages.test(url)) return;
    if (platform === 'tcct' && !new URL(url).pathname.endsWith('/author.php')) return;
  }
  // 跳到了别的站的登录页（例如统一登录的中转），继续等
  if (fresh && loginForm && new URL(url).host !== c.host) return;
  await chrome.storage.session.remove('capture:' + tabId);
  // 又回到登录页，或出现登录错误页（PaperPlaza 密码错时是一个没有密码框的错误页），多半是密码错了；太久没有结果也丢弃
  if (!fresh || loginForm || loginError || !(await getSettings()).captureLogins) return;
  return saveCaptured(c);
}

/** 记下 ScholarOne 页面顶部的期刊名（登录页、作者中心都有）：没有稿件时也能据此判断是不是 IEEE 期刊。 */
export async function rememberS1Name(site, journal) {
  const name = cut(journal, 120);
  if (!name || !S1_SITE.test(site || '')) return;
  await updatePlatformState('scholarone', (st) => (st.names?.[site] === name ? st : { ...st, names: { ...st.names, [site]: name } }));
}

async function removedLogin(id, username, site) {
  if (!supportsOwners(id)) return;
  const { removedAccounts = {} } = await chrome.storage.local.get('removedAccounts');
  if (!Object.keys(removedAccounts).length) return;
  const ids = id === 'scholarone' ? ['scholarone:' + site, ...(!site.includes('/') && await isIeeeS1Site(site) ? [id] : [])] : [id];
  for (const key of ids) {
    const login = await loginOwner(key, username);
    if (login && removedAccounts[login.accountId]) return login;
  }
}

async function saveCaptured(c) {
  if (c.platform === 'orcid') return saveOrcid(c);
  const adapterId = c.emSite ? 'web' : adapterOfCred(c.platform);
  const alive = guard(adapterId);
  const { creds = {} } = await readVault();
  let id = c.platform;
  if (journalXAccount(id) && !classicJournalX((await getPlatformState('web')).pages?.[id.slice(9)])) return;
  if (id.startsWith('ojs:') && !ojsPage((await getPlatformState('web')).pages?.[id.slice(4)])) return;
  if (c.emSite) {
    const page = (await getPlatformState('web')).pages?.[c.emSite];
    const code = classicPageCode(page);
    if (!code || (c.credential === 'emsubmit' ? !page.emIdentity : emAccount(code) !== c.credential)) return;
    id = c.credential;
  }
  const blocked = c.blocked || await removedLogin(id, c.username, c.site);
  if (c.emSite) await setEmLogin(c.emSite, blocked || await loginOwner(id, c.username));
  if (blocked) return c.platform === 'scholarone' ? undefined : blocked;
  if (c.platform === 'scholarone') {
    // 默认的 ScholarOne 账号是 IEEE 期刊用的（在 IEEE 卡里）：别的出版社的期刊（Wiley、Taylor & Francis……）上的登录
    // 存成这本期刊自己的账号，免得没投过 IEEE 的人在 IEEE 卡里看到自己的账号
    await rememberS1Name(c.site, c.journal);
    const own = s1Credentials(creds, c.site);
    const saved = own.find((x) => sameLogin(x, c));
    const shared = !c.site.includes('/') && await isIeeeS1Site(c.site);
    // 仍按原范围保存。新增的单刊登录不覆盖默认账号，也不把它的密码发给其他刊。
    const knownDefault = credentialRows(creds.scholarone).some((x) => sameLogin(x, c) && x.password === c.password);
    if (!shared || saved || (!knownDefault && (creds.scholarone || own.length)))
      id = saved?.id || `scholarone:${c.site}`;
  } else if (['aip', 'manuscriptmanager'].includes(c.platform)) id = `${c.platform}:${c.site}`; // 各期刊账号分开：记在这本期刊上，不当通用账号
  const cur = creds[id];
  const changed = !cur || cur.rejected || cur.username !== c.username || cur.password !== c.password;
  // 写入前再看一次：这期间你断开了它、删了账号或全部清除，就不记了
  if (SESSION_SITES[c.platform] && ((await getPlatformState(c.platform)).off || await ejpCredOff(id))) return;
  if (!alive()) return;
  // 记下账号不发通知（不用你做什么），账号页里能看到
  if (changed) {
    invalidate(adapterId);
    if (id === 'emsubmit') invalidate(c.emSite ? 'emsubmit' : 'web');
    if (!await setCredential(id, c.username, c.password, 'captured')) return;
    await log(B('账号', 'Account'), B(`已记住 ${journalXLabel(id)} 的账号（来自你的手动登录）`, `Saved ${journalXLabel(id)} from manual sign-in`));
  }
  const login = await loginOwner(id, c.username);
  if (login) await updatePlatformState(id === 'emsubmit' ? 'web' : adapterId, (st) => {
    const next = confirmedLogin(st, login.accountId);
    if (id === 'ieee') next.rexAccount = login.accountId;
    if (c.platform === 'scholarone' && st.rotationRejected) {
      next.rotationRejected = { ...st.rotationRejected };
      delete next.rotationRejected[c.site + ':' + login.accountId];
    }
    return id === 'ieee' || c.platform === 'scholarone' ? resumeRotation(next) : next;
  });
  // 这个密码刚刚登录成功：之前"被拒"的记录作废
  await clearNoSession(adapterId);
  if (byId[adapterId]?.rejectsPerSite && c.site) await updatePlatformState(adapterId, (st) => {
    const { [c.site]: _, ...rejected } = st.rejected || {};
    return { ...st, rejected };
  });
  const { platforms = {} } = await chrome.storage.local.get('platforms');
  const p = platforms[adapterId] || {};
  if (p.rejectedStamp) await setPlatformStatus(adapterId, { rejectedStamp: null });
  if (changed || p.status !== 'ok') await retrySoon(adapterId === 'aip' ? id : adapterId, 1);
  return login;
}

// SIAM 在没有期刊密码时也可用 ORCID 登录。
export async function retryOrcidUsers() {
  const { usedBy = {} } = await getPlatformState('orcid');
  const platforms = Object.keys(usedBy).map(key => key.split(':')[0]);
  for (const id of new Set([...platforms, 'aip'])) await retrySoonIfStuck(id, 1);
}

/** 你用 ORCID 登录投稿网站时记下的 ORCID 账号。 */
async function saveOrcid(c) {
  const alive = guard('orcid');
  if (await ejpCredOff(c.orcid)) return;
  const cur = (await readVault()).creds?.orcid;
  if (!alive()) return;
  await noteOrcidUse(c.orcid);
  if (!cur || cur.username !== c.username || cur.password !== c.password) {
    await setCredential('orcid', c.username, c.password, 'captured');
    await log(B('账号', 'Account'), B('已记住 ORCID 账号（来自你的手动登录）', 'Saved the ORCID account from manual sign-in'));
  }
  await retryOrcidUsers();
}

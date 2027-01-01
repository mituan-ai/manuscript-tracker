// mituan 投稿追踪 · 后台事件、界面消息与清除流程。
import { cmsId, cmsItem } from './adapters/cmsworkshops.js';
import { validUnit } from './lib/pause.js';
import { journalXLabel } from './lib/journalx.js';
import { ejpCredFamily } from './lib/ejp.js';
import { backgroundAllowed, parseS1Site, PERMISSION, SITE_PERMISSION, SESSION_SITES, platformOrigins, connectionOrigins, ORCID_PERMISSION } from './lib/hosts.js';
import { extract } from './lib/dom.js';
import { request, formWith } from './lib/http.js';
import { supportsOwners } from './lib/accounts.js';
import { removeAccount, CRED_ID, setCredential, removeCredential, credentialSummary, clearVault } from './lib/vault.js';
import { saveTracking, trackingLines, trackingUrl } from './lib/tracking.js';
import { sealBackup, openBackup } from './lib/backup.js';
import { openPanel } from './ui/common.js';
import { isDev } from './lib/distribution.js';
import { serial, getSettings, saveSettings, getPlatformState, patchPlatformState, setPlatformStatus, applyResults, trackItem, markSeen, setManualEnd, setItemEdits, updateItems, clearLocal, clearReviews, log } from './lib/store.js';
import { closeAllWorkers, closeHandedTab, isWorkerTab } from './lib/worker.js';
import { stageOf, sameSubmission, duplicatePairs } from './lib/normalize.js';
import { L, B } from './lib/i18n.js';
import { platformEnabled, ADAPTERS, byId, credStamp, adapterOfCred, clearNoSession } from './lib/platforms.js';
import { uiState } from './lib/panel-state.js';
import { injectIntoOpenTabs, injectOnActivation, syncScriptsOnEvent, syncWebScripts, syncLoginScripts, syncCapture } from './lib/content-scripts.js';
import { migrate, collectBackup, restoreBackup } from './lib/restore.js';
import { syncLang, linkWeChat, cancelWeChatLink, updateBadge, forgetTabs, focusHandedTab, onNotificationClick } from './lib/notifications.js';
import { clearing, guard, grantCheckGuard, beginClear, endClear, invalidate, enqueue, busy, queueStatus, updating, reloadAfterChecks, runAll, runDue, tickMinutes, ensureAlarms, onAlarm, retryClosedS1Tab } from './lib/checks.js';
import { identifyEm, ejpCredOff, clearCaptures, clearPending, retryOrcidUsers } from './lib/login-capture.js';
import { addWebSite, removeWebSite, setSiteFamily } from './lib/web-sites.js';
import { connectSession, changeSession, noticeNatureSpd, onTabUpdated, sessionPageOf, sessionPage } from './lib/sessions.js';
import { onContentMessage } from './lib/page-messages.js';
import { trackS1Tab } from './lib/s1-tabs.js';

syncLang();
chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });
// 没被接住的程序异常记进日志（带调用栈），诊断报告里能看到
const logCrash = (where, e) => log(B('程序异常', 'Crash'), `${where}: ${e?.message || e}`, 'error', e?.stack || String(e));
self.addEventListener('error', (e) => logCrash('background', e.error || e.message));
self.addEventListener('unhandledrejection', (e) => logCrash('background', e.reason));

// 每次 service worker 启动都检查：闹钟丢了就补上；上次被终止时没跑完的平台不再显示"查询中"
ensureAlarms();
chrome.storage.local.get('platforms').then(async ({ platforms = {} }) => {
  for (const [id, p] of Object.entries(platforms)) if (p.running && !busy().includes(id)) await setPlatformStatus(id, { running: false });
});

/** 工具栏图标的提示里带上版本号；开发版另外标出来，和商店版同时装着时分得清。和扩展名称一样跟随浏览器语言。 */
async function initialize(temporary) {
  const m = chrome.runtime.getManifest();
  await chrome.action.setTitle({ title: `${chrome.i18n.getMessage('actionTitle')} ${m.version}${await isDev(temporary) ? chrome.i18n.getMessage('devSuffix') : ''}` });
  await ensureAlarms();
  await syncScriptsOnEvent();
}

// 下载可能早于面板打开。会话存储跨后台休眠保留，扩展重载后清空。
chrome.runtime.onUpdateAvailable?.addListener(({ version }) => chrome.storage.session.set({ pendingUpdate: version }));

chrome.runtime.onInstalled.addListener(async ({ reason, temporary }) => {
  // 第一次安装：马上打开追踪面板告诉用户装好了、下一步做什么（更新、重新加载时不打开）
  if (reason === 'install') openPanel('#welcome').catch(() => {});
  if (reason === 'update') await migrate();
  await initialize(temporary);
  await updateBadge();
  await injectIntoOpenTabs();
  // 安装前已打开的稿件页当作刚打开，页面脚本负责上报的除外
  for (const tab of await chrome.tabs.query({})) {
    const id = sessionPageOf(tab.url);
    if (id) await sessionPage(id, tab).catch(() => {});
  }
  chrome.alarms.create('installed', { delayInMinutes: 0.5 });
});

chrome.tabs.onActivated.addListener(injectOnActivation);
chrome.tabs.onUpdated.addListener(trackS1Tab);
chrome.tabs.onUpdated.addListener(onTabUpdated);
chrome.runtime.onStartup.addListener(async () => {
  await initialize();
  await forgetTabs();
  chrome.alarms.create('startup', { delayInMinutes: 0.5 });
});

chrome.alarms.onAlarm.addListener(onAlarm);
chrome.notifications.onClicked.addListener(onNotificationClick);
// 扩展更新、后台重启后也核对会话内的原标签页，不能用持久化的旧编号操作标签页。
forgetTabs();
chrome.tabs.onRemoved.addListener(forgetTabs);
chrome.tabs.onRemoved.addListener(retryClosedS1Tab);
chrome.tabs.onRemoved.addListener((tabId) => chrome.storage.session.remove([`capture:${tabId}`, 's1Login:' + tabId]));

/** 把 ScholarOne 站点加进要查询的列表。 */
const addS1Site = (site) => saveSettings((s) => (s.scholaroneSites.includes(site) ? {} : { scholaroneSites: [...s.scholaroneSites, site] }));

chrome.permissions.onAdded.addListener(async (p) => {
  const origins = p.origins || [];
  // 只补查授权时已启用的平台。脚本注册完成时，首次连接可能已经查过了。
  const own = Object.keys(SITE_PERMISSION).map((id) => [id, platformOrigins(id)]);
  const affected = own.filter(([id, patterns]) => byId[id] && patterns.some(x => origins.includes(x)));
  const enabled = affected.map(async ([id]) => {
    const needed = grantCheckGuard(id);
    return { id, needed, active: await platformEnabled(id) };
  });
  const [checks] = await Promise.all([Promise.all(enabled), syncScriptsOnEvent(p)]);
  for (const { id, needed, active } of checks) {
    if (active && needed()) enqueue(id, { reason: '允许访问后', afterAccess: true });
  }
  if (origins.some((o) => /manuscriptcentral\.com/.test(o))) enqueue('scholarone', { reason: '允许访问后' });
  if (origins.includes(ORCID_PERMISSION)) await retryOrcidUsers();
  const known = [...own.flatMap(([, patterns]) => patterns), ORCID_PERMISSION];
  if (origins.some((o) => !/manuscriptcentral\.com/.test(o) && !known.includes(o)) && await platformEnabled('web')) enqueue('web', { reason: '允许后台更新' });
});
chrome.permissions.onRemoved.addListener(syncScriptsOnEvent);

// ───────────────────────── 追踪面板与弹窗的消息 ─────────────────────────

async function onUiMessage(msg) {
  const alive = guard();
  switch (msg.type) {
    case 'ui:openPanel':
      await openPanel(msg.hash);
      return { ok: true };
    case 'ui:state':
      return { ...await uiState(), ...queueStatus() };
    case 'ui:reloadForUpdate': {
      const { pendingUpdate } = await chrome.storage.session.get('pendingUpdate');
      if (!pendingUpdate || await isDev() || !chrome.runtime.reload) return { ok: false };
      reloadAfterChecks();
      return { ok: true, waiting: busy().length > 0 };
    }
    case 'ui:crash':
      return logCrash(String(msg.where).slice(0, 40), { message: String(msg.message).slice(0, 300), stack: String(msg.stack || '') });
    case 'ui:refresh':
      if (updating) return { ok: false, code: 'updating', error: L('扩展即将更新，请稍后再查', 'Update pending. Try again later.') };
      if (msg.id) enqueue(msg.id, { reason: '手动', family: msg.family });
      else runAll('手动');
      return { ok: true };
    case 'ui:saveCred': {
      const id = String(msg.id || '');
      if (!CRED_ID.test(id) || !msg.username?.trim() || !msg.password) return { ok: false, error: L('参数不完整', 'Incomplete parameters') };
      if (id === 'orcid') {
        await setCredential(id, msg.username.trim(), msg.password, 'manual');
        await syncLoginScripts();
        await log(B('账号', 'Account'), B('已保存 ORCID 账号', 'Saved the ORCID account'));
        await retryOrcidUsers();
        return { ok: true };
      }
      if (msg.emSite || id.startsWith('em:')) {
        const site = msg.emSite || 'editorialmanager.com/' + id.slice(3);
        const page = (await getPlatformState('web')).pages?.[site];
        const journal = page && await identifyEm(page);
        if (!journal || (id !== journal.id && !(id === 'emsubmit' && journal.identity)) || !alive()) return { ok: false };
        invalidate('web');
        if (id === 'emsubmit') invalidate('emsubmit');
        await setCredential(id, msg.username.trim(), msg.password, 'manual');
        enqueue('web', { reason: '保存账号后验证', webSite: site });
        return { ok: true };
      }
      if (id === 'emsubmit') invalidate('web');
      if (id.startsWith('aip:') && await ejpCredOff(id)) return { ok: false };
      // 正在用旧密码查的那次作废：它被拒时不能把新密码记成「被拒」
      invalidate(adapterOfCred(id));
      await setCredential(id, msg.username.trim(), msg.password, 'manual');
      // Wiley、MDPI、AIP：填了账号就算连接上了；刚允许的登录页先注入页面脚本，再去查
      if (SESSION_SITES[id] && (await chrome.permissions.contains({ origins: connectionOrigins(id) }))) {
        await syncLoginScripts();
        if (id === 'aip') await connectSession(id, await chrome.tabs.query({ url: PERMISSION.aip }), null, { manual: true });
        else await patchPlatformState(id, { connected: true, off: false });
      }
      await log(B('账号', 'Account'), B(`已保存 ${journalXLabel(id)} 的账号`, `Saved ${journalXLabel(id)} account`));
      // 单个期刊的账号：把站点加进查询列表，否则没被自动发现的站点（例如 mc03 上的 JAS）永远不会被查询
      const site = /^scholarone:(.+)$/.exec(id)?.[1];
      if (site) await addS1Site(site);
      const adapterId = adapterOfCred(id);
      await clearNoSession(adapterId);
      enqueue(adapterId, { reason: '保存账号后验证', afterAccess: true, family: ejpCredFamily(id) });
      if (adapterId === 'rex') enqueue('scholarone', { reason: '保存账号后验证' });
      return { ok: true };
    }
    case 'ui:deleteCred': {
      const id = String(msg.id);
      if (!CRED_ID.test(id)) return { ok: false };
      // 多账号由 removeAccount 按登录名阻止回写，不影响该平台其他账号。
      const pid = adapterOfCred(id);
      invalidate(pid);
      if (id === 'emsubmit') invalidate('web');
      if (!supportsOwners(id)) await clearPending(id);
      else if (id === 'emsubmit' || id.startsWith('em:')) await clearCaptures(c => c.emSite && (c.credential || 'emsubmit') === id);
      if (id === 'orcid') {
        await removeCredential(id);
        await log(B('账号', 'Account'), B('已删除 ORCID 账号', 'Removed the ORCID account'));
        return { ok: true };
      }
      if (supportsOwners(id)) {
        if (!await removeAccount(id, msg.savedAt, msg.removePapers !== false, msg.accountId)) return { ok: false };
        if (pid === 'scholarone') await serial(() => clearReviews(id === pid ? pid : [id.slice(11).toLowerCase()]));
      } else await removeCredential(id);
      await log(B('账号', 'Account'), B(`已删除 ${journalXLabel(id)} 的账号`, `Removed ${journalXLabel(id)} account`));
      // 删掉了这个平台的最后一个账号、又不是靠连接查询的平台：当作不再用它，以后缺账号时不再提醒（见 runPlatform）
      if (!SESSION_SITES[pid] && !credStamp(byId[pid], (await credentialSummary()).creds)) await setPlatformStatus(pid, { lastOkAt: null });
      enqueue(pid, { reason: '删除账号后更新状态', family: ejpCredFamily(id) });
      return { ok: true };
    }
    case 'ui:linkWeChat':
      return linkWeChat(msg.key, alive);
    case 'ui:pauseCheck': {
      const { unit, paused } = msg;
      if (!validUnit(unit, byId) || typeof paused !== 'boolean') return { ok: false };
      await saveSettings(({ pausedChecks }) => {
        const next = new Set(pausedChecks);
        if (paused) next.add(unit);
        else next.delete(unit);
        return { pausedChecks: [...next] };
      });
      await updateBadge();
      return { ok: true };
    }
    case 'ui:saveSettings': {
      const patch = msg.patch || {};
      if (patch.push) await cancelWeChatLink();
      const next = await saveSettings((s) => ({
        ...patch,
        ...(patch.push && { push: { ...s.push, ...patch.push } }),
        ...(patch.phones && { phones: { ...s.phones, ...patch.phones } }),
      }));
      return { ok: true, settings: next };
    }
    case 'ui:trackItem':
      return { ok: await trackItem(msg.key, msg.restore === true) };
    case 'ui:manualEnd':
      return { ok: await setManualEnd(msg) };
    case 'ui:editItem':
      return setItemEdits(msg);
    case 'ui:unlink': {
      // 「不是同一篇」：这篇旧稿件不再和 msg.other（新稿件的 workId）关联。同一篇稿件在别的来源的记录也记上
      const other = String(msg.other || '').slice(0, 300);
      if (!other) return { ok: false };
      await updateItems((all) => {
        const old = all[msg.key];
        if (!old) return;
        const pairs = duplicatePairs(Object.values(all));
        for (const [k, it] of Object.entries(all)) {
          if (k === msg.key || ((old.manuscriptId || old.platform === 'emsubmit') && sameSubmission(it, old, pairs))) it.unlinked = [...new Set([...(it.unlinked || []), other])];
        }
      });
      return { ok: true };
    }
    case 'ui:getIds':
      return trackingLines(msg.kind);
    case 'ui:setElsevier':
    case 'ui:setIds': {
      const kind = msg.type === 'ui:setElsevier' ? 'elsevier' : msg.kind;
      const current = guard(kind);
      const result = await saveTracking(kind, msg, { alive, invalidate });
      // 结果页没有可重放的私人链接。先保存弹窗已读到的这篇，后台查询失败也能看到本次状态。
      if (result.ok && kind === 'cmsworkshops' && msg.append && msg.row)
        await applyResults([cmsItem(cmsId(msg.text), msg.row)], { firstRun: true, alive: current });
      if (alive() && result.ok) enqueue(kind, { reason: '更新追踪列表' });
      return result;
    }
    case 'ui:openTracked': {
      const it = (await chrome.storage.local.get('items')).items?.[msg.key];
      const url = await trackingUrl(it);
      if (!url || !alive()) return { ok: false };
      await chrome.tabs.create({ url });
      return { ok: true };
    }
    case 'ui:session':
      return changeSession(msg, alive);
    case 'ui:natureSpd':
      return noticeNatureSpd(msg.tabId, !!msg.connect);
    case 'ui:s1Add': {
      const site = parseS1Site(msg.site);
      if (!site) return { ok: false };
      await addS1Site(site);
      return { ok: true, site };
    }
    case 'ui:emAccount': {
      const page = (await getPlatformState('web')).pages?.[msg.site];
      return { ok: !!await identifyEm(page) };
    }
    case 'ui:webAdd':
      return addWebSite(msg, alive);
    case 'ui:setFamily': {
      // 网站、ScholarOne 期刊归哪家出版社：你选的为准，之后查询不再自动改它
      return { ok: await setSiteFamily(msg.kind === 's1' ? 's1' : 'web', String(msg.site), msg.family) };
    }
    case 'ui:webRemove':
      return removeWebSite(String(msg.site));
    case 'ui:markSeen':
      await markSeen(msg.versions || {});
      await updateBadge();
      return { ok: true };
    case 'ui:focusTab':
      await focusHandedTab(msg.tabId);
      return { ok: true };
    case 'ui:exportBackup':
      return { ok: true, text: await sealBackup(await collectBackup(), String(msg.password || '')) };
    case 'ui:importBackup': {
      const data = await openBackup(String(msg.text || ''), String(msg.password || ''));
      if (!alive()) throw new Error('Cancelled');
      for (const a of ADAPTERS) invalidate(a.id);
      const result = await restoreBackup(data, alive, msg.replace === true);
      if (alive()) runAll('从备份恢复');
      return { ok: true, ...result };
    }
    case 'ui:clearAll': {
      await Promise.allSettled([...messages]);
      await closeAllWorkers();
      const { handed = {} } = await chrome.storage.session.get('handed');
      await Promise.all(Object.keys(handed).map((id) => closeHandedTab(+id)));
      await Promise.all(Object.keys(await chrome.notifications.getAll()).map((id) => chrome.notifications.clear(id)));
      await clearVault();
      await clearLocal();
      // 收回为其他投稿网站授予的访问权限。逐个收回：和清单里的通配网址重叠的（例如 0.5.x 时单独允许过的
      // www.editorialmanager.com）收不回，整批一起收会全部失败
      const fixed = new Set(chrome.runtime.getManifest().host_permissions);
      for (const o of ((await chrome.permissions.getAll()).origins || []).filter((x) => !fixed.has(x))) await chrome.permissions.remove({ origins: [o] }).catch(() => {});
      await syncWebScripts();
      await syncLoginScripts();
      await chrome.storage.session.clear(); // 暂存中、还没确认的手动登录
      await chrome.alarms.clearAll();
      await ensureAlarms();
      await updateBadge();
      return { ok: true };
    }
  }
  return null;
}

// IEEE 普通看板的 hello 会单独请求本人接口，不经过查询队列。登录表单和工作页仍按原流程处理。
async function onPageMessage(msg, sender) {
  if (msg.type === 'tracker:hello' && msg.platform === 'rex' && !msg.loginForm && !msg.loginError &&
      !isWorkerTab(sender.tab.id) && (await getSettings()).pausedChecks.includes('rex')) return null;
  return onContentMessage(msg, sender);
}

const messages = new Set();
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg?.type || msg.target === 'offscreen') return false;
  const fromExtensionPage = sender.id === chrome.runtime.id && sender.url?.startsWith(chrome.runtime.getURL('ui/'));
  const handler = msg.type.startsWith('ui:') ? (fromExtensionPage ? onUiMessage : null) : msg.type.startsWith('tracker:') && sender.tab ? onPageMessage : null;
  if (!handler) return false;
  if (!fromExtensionPage && sender.url && !backgroundAllowed(sender.url)) {
    sendResponse(null);
    return false;
  }
  if (clearing) {
    sendResponse({ ok: false, code: 'clearing' });
    return false;
  }
  const clear = msg.type === 'ui:clearAll';
  if (clear) beginClear();
  const pending = handler(msg, sender);
  if (!clear) messages.add(pending);
  pending.finally(() => {
    messages.delete(pending);
    if (clear) endClear();
  }).then((result) => {
    sendResponse(result);
    if (clear) chrome.runtime.sendMessage({ type: 'data-cleared' }).catch(() => {});
  }, (e) => sendResponse({ ok: false, error: String(e?.message || e), code: e?.code }));
  return true;
});

chrome.storage.onChanged.addListener((changes) => {
  if (changes.items) updateBadge();
  if (changes.settings) {
    syncLang();
    const enabled = changes.settings.newValue?.captureLogins ?? true;
    if (enabled !== (changes.settings.oldValue?.captureLogins ?? true)) syncCapture(enabled);
    if (tickMinutes(changes.settings.newValue?.interval) !== tickMinutes(changes.settings.oldValue?.interval)) return ensureAlarms();
  }
});

// 调试用：在扩展的 service worker 控制台里可以直接调用
globalThis.tracker = { runPlatform: enqueue, runAll, runDue, enqueue, stageOf, extract, request, formWith };

// 桌面通知、推送绑定和角标，处理点击通知及验证标签页交接。
import { isPaused } from './pause.js';
import { ejpChecks } from './ejp.js';
import aip from '../adapters/aip.js';
import { ejpConnectPermission } from './hosts.js';
import { sleep } from './http.js';
import { accountView } from './accounts.js';
import { credentialSummary } from './vault.js';
import { withTimeout } from './timeout.js';
import { openPanel, reviewChange } from '../ui/common.js';
import { serial, getSettings, saveSettings, log } from './store.js';
import { handedInfo, handedTab, forgetHanded, verificationPrompt } from './worker.js';
import { resolveItems, withWebFamilies, canNotify, stageChange, stageSource } from './normalize.js';
import { familyOf, s1ProblemFamily, ACCOUNT_LABEL, PLATFORM_NAME, needsYou, problems } from './view.js';
import { L, B, loc, setLang, resolveLang } from './i18n.js';
import { hasPush, pushTitle, readSendKey, removeWeChatNotice, sendPushes, sendWeChatTest } from './push.js';
import { uiState, rejectedSites } from './panel-state.js';

// 后台生成的文字（通知、平台状态）跟随设置里的语言：auto = 浏览器界面语言
export const syncLang = async () => setLang(resolveLang((await getSettings()).lang));

let linkAttempt = 0;

export function cancelWeChatLink() {
  linkAttempt++;
  return chrome.storage.session.remove('wechatLink');
}

export async function linkWeChat(key, alive) {
  if (key !== undefined && !/^SCT\S+$/.test(key)) return;
  const attempt = ++linkAttempt;
  const cancelled = () => !alive() || attempt !== linkAttempt;
  let tabId, documentId, bindingUrl;
  if (!key) {
    await saveSettings({ push: { on: true, key: '' } });
    if (cancelled()) return;
    await chrome.storage.session.set({ wechatLink: 'waiting' });
    const tab = await chrome.tabs.create({ url: 'https://sct.ftqq.com/login/' }).catch(() => null);
    if (!tab) return chrome.storage.session.set({ wechatLink: 'manual' });
    tabId = tab.id;
    const end = Date.now() + 5 * 60_000;
    for (;;) {
      await sleep(2000);
      if (cancelled() || Date.now() >= end) break;
      try {
        const notice = L('mituan 投稿追踪：扫码后自动完成绑定', 'mituan Manuscript Tracker: scan to finish linking');
        const [frame] = await withTimeout(chrome.scripting.executeScript({ target: { tabId }, func: readSendKey, args: [notice] }), 2000);
        key = frame?.result;
        if (key) {
          documentId = frame.documentId;
          bindingUrl = (await chrome.tabs.get(tabId).catch(() => null))?.url;
          break;
        }
      } catch {
        // 登录跳转中也可能暂时无法读取。
        if (!await chrome.tabs.get(tabId).catch(() => null)) break;
      }
    }
  }
  const push = { on: true, key };
  let frame;
  try {
    if (cancelled()) return;
    if (!key) return chrome.storage.session.set({ wechatLink: 'manual' });
    await saveSettings({ push });
    if (tabId && !cancelled()) await openPanel('#settings').catch(() => {});
  } finally {
    // 取消、保存失败或转手动输入时也清理提示条，保留页面。
    if (tabId) [frame] = await withTimeout(chrome.scripting.executeScript({ target: { tabId }, func: removeWeChatNotice }), 2000).catch(() => []);
  }
  // 打开面板期间用户可能已把扫码页用于别的事。只收起仍在原文档、原地址的后台页。
  if (!cancelled() && bindingUrl && documentId && frame?.documentId === documentId && frame.result === bindingUrl) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!cancelled() && tab?.url === bindingUrl && tab.status === 'complete' && tab.active === false && !tab.pendingUrl)
      await chrome.tabs.remove(tabId).catch(() => {});
  }
  if (cancelled()) return;
  const sent = await sendWeChatTest(push, () => !cancelled());
  // 扫码时设置页可能已关闭，重新打开后也能拿到结果。
  if (!cancelled()) await chrome.storage.session.set({ wechatLink: sent ? 'sent' : 'failed' });
}

const desktopSource = B('桌面通知', 'Desktop notifications');

function unsupportedInteraction(message) {
  return /(?:unexpected property|unsupported (?:option|property)):?\s*['"]?requireInteraction\b/i.test(message)
    || /\brequireInteraction['"]?\s*(?::\s*unexpected property|(?:is )?(?:not supported|unsupported))\b/i.test(message);
}

async function desktop(id, options, alive) {
  const notice = { type: 'basic', iconUrl: 'icons/128.png', priority: 2, ...options };
  try {
    try {
      await chrome.notifications.create(id, notice);
    } catch (e) {
      // 仅在接口明确拒绝常驻选项时重试，其他创建失败沿用原日志。
      if (!('requireInteraction' in notice) || !unsupportedInteraction(e?.message) || !alive()) throw e;
      const { requireInteraction, ...basic } = notice;
      await chrome.notifications.create(id, basic);
    }
    if (alive()) await log(desktopSource, B('创建成功', 'Created'));
  } catch {
    // 系统错误可能包含通知编号和正文，不能写进诊断。
    if (alive()) await log(desktopSource, B('创建失败', 'Could not create notification'), 'error');
  }
}

export async function notifyChanges(changes, alive) {
  if (!changes.length) return;
  // 每次变化发没发通知都记一笔：用户说「没收到通知」时，诊断报告里能看到原因
  const settings = await getSettings();
  const { notify } = settings;
  if (!alive()) return;
  if (!notify && !hasPush(settings))
    return log(B('通知', 'Notify'), B(`${changes.length} 处变化，通知已关闭`, `${changes.length} changes, notifications off`));
  // 和列表一样：同一篇稿件在两处都有时（IEEE Author Portal 和 ScholarOne、通用识别和专门支持的平台）只按一处通知；
  // 已经重投、交了修改稿的旧记录不再通知（它的变化你不用处理，新的那条才是当前进度）
  const all = await chrome.storage.local.get(['items', 'accountLinks', 'removedAccounts', 'state:web']);
  const items = withWebFamilies(all.items, all['state:web']?.pages);
  const shown = new Map(resolveItems(items).filter(canNotify).map((i) => [i.key, i.manuscriptId]));
  const total = changes.length;
  changes = changes.filter((c) => shown.has(c.item.key));
  const dup = total - changes.length;
  if (!alive()) return;
  await log(B('通知', 'Notify'), B(`${total} 处变化，待通知 ${changes.length} 处${dup ? `，${dup} 处重复或已结束` : ''}`, `${total} changes, ${changes.length} eligible${dup ? `, ${dup} duplicate or ended` : ''}`));
  if (!changes.length || !alive()) return;
  setLang(resolveLang(settings.lang));
  const lines = changes.map((c) => {
    const it = c.item;
    const head = `${it.venue || it.platform} ${shown.get(it.key) || ''}`.trim();
    if (c.type === 'new') return L(`新稿件 ${head}：${it.status}`, `New manuscript ${head}: ${it.status}`);
    if (c.from === it.status) {
      const last = it.history?.at(-1);
      const stages = stageChange(last, stageSource(it));
      if (stages) return L(`${head}：${stages}`, `${head}: ${stages}`);
      const detail = reviewChange(last?.reviewFrom, last?.review, { countsOnly: true });
      return detail ? `${head} · ${detail}` : L(`${head}：审稿进度有变化（${it.status}）`, `${head}: review progress changed (${it.status})`);
    }
    return L(`${head}：${c.from} → ${it.status}`, `${head}: ${c.from} → ${it.status}`);
  });
  const n = changes.length;
  const { labels } = accountView(all);
  const names = [...new Set(changes.filter(c => c.item.platform !== 'scholarone').map(c => labels.get(c.item.key)).filter(Boolean))];
  const mobile = pushTitle(lines);
  const subject = n === 1 ? L('投稿状态有变化', 'Manuscript status changed') : mobile;
  const title = names.length ? subject + ' · ' + names.join(' / ') : subject;
  const target = n === 1 ? encodeURIComponent(changes[0].item.key) : '';
  await Promise.all([
    sendPushes(settings, mobile, lines.join('\n'), alive),
    notify && desktop(`changes:${Date.now()}:${target}`, {
      title,
      message: lines.slice(0, 4).join('\n') + (lines.length > 4 ? L(`\n……等 ${lines.length} 条`, `\n…and ${lines.length - 4} more`) : ''),
    }, alive),
  ]);
}

export async function notifyAttention(adapter, e, alive) {
  const settings = await getSettings();
  const { notify } = settings;
  if (!alive() || (!notify && !hasPush(settings))) return;
  setLang(resolveLang(settings.lang));
  const title = e.action?.title || (e.code === 'auth-rejected' ? L(`${ACCOUNT_LABEL[adapter.id]}的密码被拒绝`, `${ACCOUNT_LABEL[adapter.id]}: password rejected`) : L(`${PLATFORM_NAME[adapter.id]}需要你处理`, `${PLATFORM_NAME[adapter.id]} needs you`));
  const detail = e.action?.detail || loc(e.message || '');
  const family = notify && !e.tabId && adapter.id === 'scholarone' ? s1ProblemFamily(await uiState(), e.code).id : e.action?.family || familyOf(adapter.id).id;
  const id = e.tabId ? `tab:${e.tabId}` : `account:${family}:${Date.now()}`;
  if (!alive()) return;
  await Promise.all([
    sendPushes(settings, title, detail + L('\n请到电脑上处理。', '\nPlease handle this on your computer.'), alive),
    notify && desktop(id, {
      title,
      message: detail + (e.tabId ? L('\n点击切到该标签页。', '\nClick to switch to the tab.') : L('\n点击打开追踪面板处理。', '\nClick to open the dashboard.')),
      requireInteraction: !!e.tabId,
    }, alive),
  ]);
}

export async function journalActions(st, items, settings) {
  if (!st.connected) return [];
  const rejected = Object.keys(st.rejected || {}).length
    ? rejectedSites('aip', st.rejected, (await credentialSummary().catch(() => ({ creds: {} }))).creds) : [];
  const connect = Object.fromEntries(Object.entries(st.sites || {}).map(([site, s]) => [site, ejpConnectPermission(site, s.connectHost)]));
  const session = { checks: ejpChecks(st, rejected), connect };
  return problems({ items, settings, sessions: { aip: session }, adapters: [aip], running: [], platforms: {} }).filter((p) => p.level === 'action');
}

export async function updateBadge() {
  const stored = await chrome.storage.local.get(['items', 'platforms', 'state:aip', 'state:web', 'settings']);
  const { platforms = {}, 'state:aip': journals = {} } = stored;
  const items = withWebFamilies(stored.items, stored['state:web']?.pages);
  const unseen = resolveItems(items).filter((i) => i.unseen && canNotify(i)).length;
  const attention = Object.entries(platforms).some(([id, p]) => id !== 'aip' && !isPaused(stored.settings, id) &&
    needsYou(id, p, items)) || (await journalActions(journals, items, stored.settings)).length;
  await chrome.action.setBadgeBackgroundColor({ color: attention && !unseen ? '#dc2626' : '#2b50c0' });
  await chrome.action.setBadgeText({ text: unseen ? String(unseen) : attention ? '!' : '' });
}

/** 关闭验证标签页或重启浏览器后，清掉对应的验证提示。 */
export async function forgetTabs(removed) {
  if (removed && !await forgetHanded(removed)) return;
  const changed = await serial(async () => {
    const { platforms = {}, 'state:aip': st } = await chrome.storage.local.get(['platforms', 'state:aip']);
    let dirty = false;
    async function clean(p, id, site) {
      if (!p?.tabId && !p?.windowId) return;
      if (removed && p.tabId !== removed) return;
      const info = !removed && await handedInfo(p.tabId, id, site);
      if (info) {
        if (id === 'scholarone' && p.verification?.site !== info.entry.site) {
          p.verification = { site: info.entry.site, message: verificationPrompt('ScholarOne ' + info.entry.site) };
          dirty = true;
        }
        return;
      }
      if (id === 'scholarone') delete p.verification;
      delete p.windowId; // 升级前的窗口编号只能丢弃，不能当作标签页编号。
      p.tabId = null;
      if (p.status === 'need-human') {
        p.message = null;
        if (id === 'scholarone') p.status = 'skipped';
      }
      dirty = true;
    }
    for (const [id, p] of Object.entries(platforms)) await clean(p, id);
    for (const [site, journal] of Object.entries(st?.sites || {})) await clean(journal.check, 'aip', site);
    if (dirty) await chrome.storage.local.set({ platforms, ...(st && { 'state:aip': st }) });
    return dirty;
  });
  if (changed) await updateBadge();
}

export async function focusHandedTab(tabId) {
  const tab = await handedTab(tabId);
  if (!tab) {
    await forgetTabs();
    return openPanel();
  }
  try {
    const { windowId } = await chrome.tabs.update(tabId, { active: true });
    const { state } = await chrome.windows.get(windowId);
    await chrome.windows.update(windowId, state === 'minimized' ? { state: 'normal', focused: true } : { focused: true });
  } catch {
    return openPanel();
  }
}

export async function onNotificationClick(id) {
  try {
    await chrome.notifications.clear(id);
  } catch {
    await log(desktopSource, B('清除失败', 'Could not clear notification'), 'error');
  }
  const [kind, target, key] = id.split(':');
  if (kind === 'tab') return focusHandedTab(Number(target));
  if (kind === 'account') return openPanel('#accounts/' + target);
  return openPanel(key ? '#ms=' + key : '#all');
}

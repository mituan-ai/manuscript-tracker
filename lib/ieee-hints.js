import { journalKey, resolveItems } from './normalize.js';
import { s1SiteKey } from './hosts.js';
import { isPaused } from './pause.js';

export function mailKey(value) {
  const email = typeof value === 'string' && value.trim().toLowerCase();
  return email && email.length <= 254 && /^[^\s<>@"\\]+@[^\s<>@"\\]+\.[^\s<>@"\\]+$/.test(email) ? email : null;
}

// 邮箱只进扩展的会话存储，不挂在稿件、登录令牌或平台状态上。查询失败也要撤下旧提示。
export async function beginAccountCheck(ctx) {
  const store = chrome.storage.session;
  if (!store?.set) return;
  if (ctx.platform === 'rex') {
    ctx.contacts = {};
    await store.remove('ieeeContacts');
  } else if (ctx.platform === 'scholarone') {
    const profiles = ctx.retryDeferred ? (await store.get('s1Profiles')).s1Profiles || {} : {};
    for (const { site, scope } of ctx.retryDeferred || []) if (scope !== 'reviews') delete profiles[site];
    ctx.profiles = profiles;
    await store.set({ s1Profiles: profiles });
  }
}

export async function finishAccountCheck(ctx, result) {
  if (ctx.contacts) await chrome.storage.session.set({ ieeeContacts: ctx.contacts });
  if (ctx.profiles) {
    for (const { site, scope } of result.deferred || []) if (scope !== 'reviews') delete ctx.profiles[site];
    await chrome.storage.session.set({ s1Profiles: ctx.profiles });
  }
}

export async function ieeeAccountHints({ items, settings, platforms, 'state:rex': rex, 'state:scholarone': s1, removedAccounts = {} }) {
  if (!settings.captureLogins || !rex?.sites?.length || isPaused(settings, 'rex') || settings.pausedChecks.includes('scholarone') ||
      !['ok', 'partial'].includes(platforms.rex?.status) || !['ok', 'partial'].includes(platforms.scholarone?.status) ||
      platforms.rex.running || platforms.scholarone.running) return {};
  const { ieeeContacts, s1Profiles } = await chrome.storage.session.get(['ieeeContacts', 's1Profiles']);
  if (!ieeeContacts || !s1Profiles) return {};
  const hints = {};
  for (const it of resolveItems(items)) {
    const contact = ieeeContacts[it.key];
    if (!contact || it.platform !== 'rex' || it.extra?.eeoSystem !== 'S1M' || contact.id !== it.manuscriptId ||
        !['submitted', 'reviewing'].includes(it.stage)) continue;
    const site = s1SiteKey(rex.siteOf?.[it.extra.journalId]?.site);
    const profile = s1Profiles[site];
    if (!site || !profile?.emails?.length || profile.incomplete || !rex.sites.includes(site) || isPaused(settings, 'scholarone', site) ||
        profile.at < it.firstSeenAt || profile.venue !== journalKey(it.venue) ||
        profile.emails.includes(contact.email)) continue;
    const outstanding = Object.entries(s1?.authors?.[site] || {}).some(([id, row]) =>
      !removedAccounts[id] && !removedAccounts[row.loginId] &&
      (row.expired || !row.complete || row.at > profile.at || !profile.accounts?.includes(id)));
    if (outstanding) continue;
    hints[it.key] = { site, submitted: contact.email };
  }
  return hints;
}

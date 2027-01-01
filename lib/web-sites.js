// 用户添加的网站。合并弹窗与页面识别出的稿件，维护列表地址、出版社和移除时的清理。
import { hotcrpPage, hotcrpSite } from './hotcrp.js';
import { backgroundAllowed, MSTRACK, parseS1Site, pxpSite, emJournal } from './hosts.js';
import web, { toItems, originPattern } from '../adapters/web.js';
import { classicJournalX, journalXLabel, journalXSite } from './journalx.js';
import { qinyunPage } from './qinyun.js';
import { ojs2Route, ojsListPath, ojsPage, ojsSite } from './ojs.js';
import { siteOf, listUrl, isJournalX, NATIVE_HOSTS, cut, sameOrigin } from './scan.js';
import { classicCode, classicPageCode } from './em-login.js';
import { isReviewerHub } from './reviews.js';
import { isSubmitUrl } from './em-match.js';
import { extract } from './dom.js';
import { emLogin, setEmLogin } from './accounts.js';
import { removeCredential } from './vault.js';
import { serial, getPlatformState, updatePlatformState, setPlatformStatus, snapshot, applyResults, deleteItems, clearReviews, log } from './store.js';
import { isWorkerTab } from './worker.js';
import { FAMILY_CHOICES } from './view.js';
import { L, B } from './i18n.js';
import { syncWebScripts } from './content-scripts.js';
import { notifyChanges, updateBadge } from './notifications.js';
import { guard, invalidate, enqueue, busy } from './checks.js';
import { identifyEm, clearCaptures, clearPending } from './login-capture.js';

/** 网站、ScholarOne 期刊改归哪张卡（你选的为准）。网站不存在时返回 false。 */
export async function setSiteFamily(kind, site, family) {
  if (!FAMILY_CHOICES[kind]?.includes(family)) return false;
  if (kind === 's1') {
    if (parseS1Site(site) !== site) return false;
    await updatePlatformState('scholarone', (cur) => ({ ...cur, families: { ...cur.families, [site]: family } }));
    return true;
  }
  const st = await updatePlatformState('web', cur => {
    if (!Object.hasOwn(cur.pages || {}, site)) return cur;
    return { ...cur, pages: { ...cur.pages, [site]: { ...cur.pages[site], family } } };
  });
  return Object.hasOwn(st.pages || {}, site);
}

// 只有弹窗能新建站点。本人打开的其他列表页和同源文件夹最多保留五个。
async function mergeWebRows(site, rows, { url, journal, family, first = false, create = true, folders, alive }) {
  url = listUrl(url);
  const clean = rows.slice(0, 300).map((r) => ({
    id: cut(r.id, 40), title: cut(r.title, 400), status: cut(r.status, 200),
    submitted: cut(r.submitted, 40) || null, updated: cut(r.updated, 40) || null, journal: cut(r.journal, 120) || null,
  })).filter((r) => r.status && (r.id || r.title));
  // OJS 3 的空看板和单稿页只提供入口。等接口返回后再更新查询状态和篇数。
  const ojsBoard = !clean.length && ojsPage({ site, url }) && !ojs2Route(new URL(url));
  const st = await updatePlatformState('web', (cur) => {
    if (!alive()) return cur;
    const pages = { ...(cur.pages || {}) };
    const prev = pages[site];
    if (!prev && !create) return cur;
    const page = prev ? { ...prev } : { site, url, journal: journal || journalXLabel(site), addedAt: Date.now(), more: [], ...(FAMILY_CHOICES.web.includes(family) && { family }) };
    if (journal) page.journal = journal;
    const origin = new URL(page.url).origin;
    if (url !== page.url && sameOrigin(url, origin) && !page.more?.includes(url)) page.more = [...(page.more || []), url].slice(-5);
    if (Array.isArray(folders) && sameOrigin(url, origin)) {
      const links = folders.map(String).filter(f => sameOrigin(f, origin)).map(listUrl);
      page.more = [...new Set([...(page.more || []), ...links])].slice(-5);
    }
    pages[site] = ojsBoard ? page : { ...page, status: 'ok', message: null, lastOkAt: Date.now(), count: prev?.count ?? clean.length };
    return { ...cur, pages };
  });
  const page = st.pages?.[site];
  if (!page || !alive()) return null;
  if (ojsBoard) return page;
  // 手动读取的每篇稿件应打开它所在的文件夹，不能都指向首次添加的列表。
  const visible = toItems(backgroundAllowed(url) ? page : { ...page, url }, clean, classicPageCode(page) && await emLogin(site));
  // 新版 OJS 可见表格不含日期，点图标时保留接口上次读到的日期。
  if (ojsPage(page)) for (const it of visible) {
    if (!it.submittedAt) delete it.submittedAt;
    if (!it.updatedAt) delete it.updatedAt;
  }
  const changes = await applyResults(snapshot(visible), { firstRun: first, alive });
  const { items = {} } = await chrome.storage.local.get('items');
  const count = Object.values(items).filter((it) => it.platform === 'web' && it.site === site).length;
  await updatePlatformState('web', (cur) => {
    const p = cur.pages?.[site];
    return !alive() || !p || p.count === count ? cur : { ...cur, pages: { ...cur.pages, [site]: { ...p, count } } };
  });
  if (!alive()) return null; // 写入期间作废：刚写的稿件会被随后排队的删除清掉
  await notifyChanges(changes, alive);
  if (!alive()) return null;
  if (!busy().includes('web')) await setPlatformStatus('web', { status: 'ok', message: null, lastRunAt: Date.now(), lastOkAt: Date.now() });
  await updateBadge();
  return page;
}

/** 你打开已添加网站的页面时，页面脚本把页面交过来识别。 */
export async function onWebPage(msg, sender) {
  if (!sender.url || isSubmitUrl(sender.url) || emJournal(sender.url) || pxpSite(sender.url) || isWorkerTab(sender.tab.id)) return { ok: false };
  // 识别期间你移除了网站或全部清除：结果不再写回
  const alive = guard('web');
  const site = siteOf(sender.url);
  const page = (await getPlatformState('web')).pages?.[site];
  if (!page || new URL(page.url).origin !== new URL(sender.url).origin) return { ok: false };
  const scan = await extract('webPage', String(msg.html || ''), sender.url);
  // 自动识别只认作者页：同一网站上你作为审稿人、编辑看到的稿件不是你的
  if (!scan.rows.length || scan.notAuthor) return { ok: true, rows: 0 };
  const merged = await mergeWebRows(site, scan.rows, { url: sender.url, create: false, alive });
  return { ok: !!merged, rows: merged ? scan.rows.length : 0 };
}

export async function addWebSite(msg, alive) {
  const u = new URL(String(msg.url));
  if (!/^https?:$/.test(u.protocol) || NATIVE_HOSTS.test(u.hostname) || u.href.startsWith(MSTRACK) || emJournal(u.href) || pxpSite(u.href)) return { ok: false, error: L('这个网站不需要这样添加', 'This site does not need to be added this way') };
  const ojs = msg.ojs && msg.ojs === ojsSite(u.href);
  const hotcrp = msg.hotcrp && hotcrpSite(u.href);
  const qinyun = qinyunPage(u.href);
  const site = hotcrp || qinyun?.site || (ojs ? msg.ojs : siteOf(u.href));
  if (ojs) {
    const route = ojs2Route(u);
    if (route) u.href = route.author;
    else {
      u.pathname = ojsListPath(u) || u.pathname;
      u.search = u.hash = '';
    }
  }
  const first = !(await getPlatformState('web')).pages?.[site];
  if (!backgroundAllowed(u.href)) {
    if (!Array.isArray(msg.rows) || !msg.rows.length) return { ok: false };
    if (journalXSite(u.href)) u.search = '';
    const page = await mergeWebRows(site, msg.rows, { url: u.href, journal: cut(msg.journal, 120), first, alive });
    return { ok: !!page, first, journal: page?.journal };
  }
  const review = isReviewerHub(u.href) || (msg.review && classicCode(u.href));
  // 这几类网站的稿件数以后台读到的列表为准，连接时不把桌面空表记为查询成功。
  if (review || hotcrp || qinyun || (msg.journalX && isJournalX(u.href))) {
    const journal = cut(msg.journal, 120) || journalXLabel(site);
    await updatePlatformState('web', (cur) => {
      if (!alive()) return cur;
      const url = isReviewerHub(u.href) ? u.origin + '/' : qinyun?.home || u.origin + u.pathname;
      const page = { journal, addedAt: Date.now(), ...cur.pages?.[site], site, url };
      if (review && !page.family && FAMILY_CHOICES.web.includes(msg.family)) page.family = msg.family;
      return { ...cur, pages: { ...cur.pages, [site]: page } };
    });
    if (journalXSite(u.href) || classicCode(u.href)) await syncWebScripts();
    // 从 Reviewer Login 连接时等同刊主菜单确认，避免在手动登录过程中抢先续登。
    if (review && msg.reviewLogin && classicCode(u.href)) return { ok: alive(), first, journal };
    if (alive() && await chrome.permissions.contains({ origins: [originPattern(u.href)] }))
      enqueue('web', { reason: review ? '连接审稿网站' : hotcrp ? '打开 HotCRP 会议页' : qinyun ? '打开勤云作者页' : '打开 JournalX 作者页' });
    return { ok: alive(), first, journal };
  }
  const page = await mergeWebRows(site, Array.isArray(msg.rows) ? msg.rows : [], { url: u.href, folders: msg.folders, journal: cut(msg.journal, 120), family: msg.family, first, alive });
  if (!page || !alive()) return { ok: false };
  if (first) await log(web.label, B(`已添加 ${page.journal}（${u.hostname}）`, `Added ${page.journal} (${u.hostname})`));
  await syncWebScripts();
  if (ojs && (first || !msg.rows?.length) && await chrome.permissions.contains({ origins: [originPattern(page.url)] }))
    enqueue('web', { reason: '打开 OJS 看板' });
  if (classicPageCode(page) && page.emIdentity == null) await identifyEm(page);
  return { ok: true, first, journal: page.journal };
}

export async function removeWebSite(site) {
  const page = (await getPlatformState('web')).pages?.[site];
  if (!page) return { ok: false };
  invalidate('web');
  const code = classicPageCode(page);
  await updatePlatformState('web', (cur) => {
    const { [site]: _, ...pages } = cur.pages || {};
    return { ...cur, pages };
  });
  if (code || isReviewerHub(page.url)) await serial(() => clearReviews([site]));
  if (code) {
    await clearCaptures(c => c.emSite === site);
    await setEmLogin(site, null);
    await removeCredential('em:' + code);
  }
  const kind = hotcrpPage(page) ? 'hotcrp' : ojsPage(page) ? 'ojs' : classicJournalX(page) ? 'journalx' : null;
  if (kind) {
    const id = kind + ':' + site;
    await clearPending(id);
    await removeCredential(id);
  }
  await deleteItems((k) => k.startsWith(`web:${site}:`));
  await syncWebScripts();
  const pattern = originPattern(page.url);
  const remaining = Object.values((await getPlatformState('web')).pages || {});
  if (backgroundAllowed(page.url) && !remaining.some(p => originPattern(p.url) === pattern)) await chrome.permissions.remove({ origins: [pattern] }).catch(() => {});
  await log(web.label, B(`已移除 ${page.journal}`, `Removed ${page.journal}`));
  return { ok: true };
}

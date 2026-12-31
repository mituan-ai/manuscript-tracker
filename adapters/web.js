// 其他期刊和会议：你在稿件列表页点扩展图标添加的网站（Editorial Manager 等），通用识别，未逐一实测。
// 后台带着浏览器里的登录状态重新打开这些页面并识别稿件；经典 EM、JournalX 经典版、OJS 和 HotCRP 支持按站点记账号和续登。
// 需要你允许扩展访问该网站，否则只在你打开页面、点扩展图标时更新。

import { hotcrpPage } from '../lib/hotcrp.js';
import { emLogin, loginOwner, setEmLogin } from '../lib/accounts.js';
import { renewalCredential, confirmedLogin } from '../lib/rotation.js';
import { EM_CLASSIC, classicCode, classicPageCode, classicLogin, emAccount, emOrigins, readEmIdentity } from '../lib/em-login.js';
import { needHuman, parseError } from '../lib/errors.js';
import { sleep } from '../lib/http.js';
import { openWorker, waitWorker, closeWorker } from '../lib/worker.js';
import { saveReviews } from '../lib/store.js';
import { REVIEWER_HUB, isReviewerHub, emReviewTable } from '../lib/reviews.js';
import { isSubmitUrl } from '../lib/em-match.js';
import { parseDate } from '../lib/normalize.js';
import { isCbpt, isJournalX, originPattern } from '../lib/scan.js';
import { ivyspringJournal, publisherOfPage } from '../lib/hosts.js';
import { isEditorialManager } from '../lib/view.js';
import { B, prefixB } from '../lib/i18n.js';
import { ojsPage } from '../lib/ojs.js';
import { readJournalX } from './journalx.js';
import { qinyunPage } from '../lib/qinyun.js';
import { readQinyun } from './qinyun.js';
import { readHotcrp } from './hotcrp.js';
import { readOjs } from './ojs.js';
import { pagination } from './pages.js';

export { originPattern };

/** 升级时把旧算法算出的键换成新键（只影响没有稿件号、标题里有非 ASCII 字符的稿件）。直接改 all。 */
export function rekeyLegacy(all) {
  for (const [k, it] of Object.entries(all)) {
    if (it.platform !== 'web' || it.manuscriptId || !it.title || k !== titleKey(it.site, it.title, legacyHash)) continue;
    const key = titleKey(it.site, it.title);
    if (key !== k && !all[key]) all[key] = { ...it, key };
    if (key !== k) delete all[k];
  }
}


const hashBy = (drop) => (s) => {
  let h = 5381;
  for (const c of s.toLowerCase().replace(drop, '')) h = ((h << 5) + h + c.charCodeAt(0)) | 0;
  return (h >>> 0).toString(36);
};
// 只按字母、数字算（含中文）。0.8.1 及以前用 \W，把中文全删掉了：没有稿件号的中文标题稿件都算成同一个键，互相覆盖
const hash = hashBy(/[^\p{L}\p{N}_]+/gu);
const legacyHash = hashBy(/\W+/g);
const titleKey = (site, title, h = hash) => `web:${site}:t${h(title)}`;

/** 页面上识别出的行 → 稿件。同一网站多个页面里的同一篇稿件，键相同。 */
export function toItems(page, rows, owner) {
  return rows.map((r) => ({
    // JournalX3 新投时还没有稿号，分配稿号后仍是同一篇。
    key: r.manuId || r.id ? `web:${page.site}:${r.manuId || r.id}` : titleKey(page.site, r.title),
    platform: 'web',
    ...(owner && { owner }),
    site: page.site,
    venue: r.journal || page.journal,
    manuscriptId: r.id || '',
    title: r.title,
    status: r.status,
    ...(!r.manuId || r.submitted ? { submittedAt: parseDate(r.submitted) } : {}),
    updatedAt: parseDate(r.updated),
    url: r.url || page.url,
  }));
}

/**
 * 打开一个页面并识别。是文件夹菜单页时，再打开里面的稿件文件夹；稿件在有 src 的同源框架里时，
 * 顺着框架打开一层。done：本轮已经打开过的网址。
 */
async function scan(ctx, url, done, depth = 0, findPublisher = false) {
  const skipped = { rows: [], tables: 0, skipped: true };
  if (isSubmitUrl(url)) return skipped;
  done.add(url);
  const r = await ctx.request(url);
  if (isSubmitUrl(r.url)) return skipped;
  const p = await ctx.extract('webPage', r.text, r.url);
  if (p.notAuthor) return { ...skipped, authorRoleRequired: p.authorRoleRequired };
  let truncated = p.truncated;
  const rows = [...p.rows];
  const publisher = findPublisher ? publisherOfPage(r.text) : null; // 只看最外层的页面：内层框架里没有页头页脚
  let tables = p.tables;
  let menu = p.menu;
  let login = p.login;
  let missed = false; // 菜单上写着有稿件的文件夹，打开后没认出列表（多半是登录过期）：这一轮不算数，免得当成 0 篇
  for (const f of p.folders.filter((x) => !done.has(x.url) && !isSubmitUrl(x.url))) {
    done.add(f.url);
    await sleep(500);
    const result = await ctx.request(f.url);
    if (isSubmitUrl(result.url)) continue;
    const sub = await ctx.extract('webPage', result.text, result.url);
    if (sub.notAuthor) continue;
    truncated ||= sub.truncated;
    rows.push(...sub.rows);
    tables += sub.tables;
    if (!sub.tables && !sub.rows.length) missed = true;
    login ||= sub.login;
  }
  if (!rows.length && !tables && depth === 0)
    for (const fr of p.frames.filter((x) => !done.has(x))) {
      await sleep(500);
      const sub = await scan(ctx, fr, done, 1);
      if (sub.skipped) continue;
      truncated ||= sub.truncated;
      rows.push(...sub.rows);
      tables += sub.tables;
      menu ||= sub.menu;
      login ||= sub.login;
      missed ||= sub.missed;
    }
  return { rows, tables, menu, login, missed, publisher, truncated };
}

// 每轮先完成所有网站的会话读取。再逐刊打开、关闭标签页并重读，避免换刊时冲掉上一刊的会话。
async function renew(ctx, page, status, previous) {
  const site = classicPageCode(page);
  const identity = await readEmIdentity(ctx, site);
  if (identity == null) return false;
  status.emIdentity = identity;
  // 按刊账号只填本刊表单。仅在缺少按刊账号时走 Identity，旧统一账号仍可续登，否则借会话。
  const local = await renewalCredential(ctx, emAccount(site), previous);
  const useIdentity = identity && !local;
  if (!local && !identity) return false;
  if (useIdentity && !await chrome.permissions.contains({ origins: emOrigins(true) })) return false;
  const cred = useIdentity ? await renewalCredential(ctx, 'emsubmit', previous) : local;
  const id = cred?.id || null;
  if (identity && local && page.failedLoginAt && page.failedLoginAt === local.savedAt) return false;
  // 需要本人处理时沿用网站行的打开入口，关掉本轮工作标签页再查下一刊。
  const manual = () => needHuman(B('请在期刊网站完成登录', 'Finish signing in on the journal site'));
  return ctx.signIn({
    site, credId: id, credential: cred, url: classicLogin(site, useIdentity), label: page.journal, maxAttempts: 1,
    verificationError: manual, timeoutError: manual, timeoutMs: 45000,
    ready: (w, tab) => w.page?.kind === 'author' && classicCode(tab.url) === site,
    check: async (w) => {
      const owner = w.attempts && cred ? await loginOwner(id, cred.username) : null;
      await setEmLogin(page.site, owner);
      if (owner) await ctx.updateState((st) => confirmedLogin(st, owner.accountId));
      return true;
    },
  }).catch(error => {
    // 本刊拒绝不代表其他期刊也拒绝这份凭据。
    if (identity && local && error.code === 'auth-rejected') status.failedLoginAt = local.savedAt;
    throw error;
  });
}

const emRoot = (page) => EM_CLASSIC + '/' + new URL(page.url).pathname.split('/')[1] + '/';

async function hubReviews(ctx, page) {
  const tasks = [];
  for (const [status, order, sort] of [['Invited', 'Descending', 'startDate'], ['InProgress', 'Ascending', 'dueDate']]) {
    const invited = status === 'Invited';
    const queue = REVIEWER_HUB + '/reviewer/reviews/' + (invited ? 'invitations' : 'in-progress');
    const pages = pagination(() => parseError(B('未能读全审稿任务', 'Could not read the full list of review tasks')));
    for (;;) {
      if (!ctx.alive()) return;
      const query = new URLSearchParams({ limit: 10, offset: pages.offset, status, order, sort });
      const r = await ctx.request(REVIEWER_HUB + '/api/v1/sessionUser/reviews?' + query, { redirect: 'manual' });
      if (r.status === 401) return 'expired';
      if (!r.ok) return;
      const { reviewCount, reviews } = JSON.parse(r.text);
      if (!Array.isArray(reviews)) return;
      for (const { id: reviewId, manuscript, journal, dueDate, revision } of reviews) {
        const reviewKey = String(reviewId ?? '');
        const id = manuscript?.number || reviewKey;
        const url = invited ? manuscript?.emInvitationsUrl : manuscript?.emAssignmentsUrl;
        const code = classicCode(url);
        // 按任务编号核对翻页。接口没有编号时，稿号须和所属期刊一起比。
        pages.add(reviewKey || JSON.stringify([code || journal?.title, id]));
        if (!id) continue;
        if (!invited && !Number.isFinite(dueDate)) return;
        tasks.push({ id, journal: journal.title, acronym: journal.acronym,
          url: code ? url : queue, revision: revision > 0, due: dueDate ?? null, invited });
      }
      if (pages.complete(reviewCount)) break;
    }
  }
  await saveReviews(ctx, page.site, tasks);
  return 'ok';
}

async function emReviews(ctx, page) {
  const root = emRoot(page), current = root + 'reviewer_current.asp', invitations = root + 'Reviewer_NewInvitations.aspx';
  const r = await ctx.request(current, { redirect: 'manual' });
  const assigned = r.ok && await ctx.extract('emCurrent', r.text, r.url);
  if (!assigned || !ctx.alive()) return;
  const w = await openWorker({ platform: 'web', url: invitations, label: page.journal });
  w.alive = ctx.alive;
  try {
    const pending = await waitWorker(w, async (_, tab) => {
      if (tab.status !== 'complete') return;
      if (tab.url !== invitations && tab.url !== root + 'Default.aspx') throw new Error('EM redirect');
      // 顶层可能先跳到同刊外壳，邀请框架和表格会稍后才出现。
      const frames = await chrome.scripting.executeScript({
        target: { tabId: w.tabId, allFrames: true }, func: emReviewTable, args: [invitations],
      });
      return frames.find(frame => frame.result)?.result;
    }, 15000, () => new Error('EM timeout'));
    const tasks = [];
    for (const [rows, invited, url] of [[assigned, false, current], [pending, true, invitations]]) {
      for (const { id, date } of rows) {
        const due = parseDate(date);
        if (!id || (!invited && due == null)) return;
        tasks.push({ id, journal: page.journal, url, revision: /R\d+$/i.test(id), due, invited });
      }
    }
    await saveReviews(ctx, page.site, tasks);
    return true;
  } finally {
    await closeWorker(w);
  }
}

export default {
  id: 'web',
  label: B('其他投稿网站', 'Other sites'),
  credIds: ['em', 'ojs', 'journalx', 'hotcrp'],
  openUrl: null,

  async enabled(ctx) {
    return Object.values((await ctx.getState()).pages || {}).some((page) =>
      isReviewerHub(page.url) ? ctx.settings.reviews : !isSubmitUrl(page.url));
  },

  async run(ctx) {
    const pages = Object.values((await ctx.getState()).pages || {}).filter((page) => !isSubmitUrl(page.url) && (!ctx.webSites || ctx.webSites.has(page.site)));
    const items = [];
    const warnings = [];
    const supplemental = new Map();
    const status = {};
    const expired = [];
    async function read(page, retry = false) {
      const hub = isReviewerHub(page.url);
      if (hub && !ctx.settings.reviews) return;
      if (ctx.reviewChecks && (hub || classicPageCode(page))) ctx.reviewChecks[page.site] = false;
      if (!(await chrome.permissions.contains({ origins: [originPattern(page.url)] }))) {
        if (!hub) status[page.site] = { status: 'no-permission' };
        return;
      }
      try {
        if (hub) {
          const result = await hubReviews(ctx, page);
          if (ctx.reviewChecks) ctx.reviewChecks[page.site] = result === 'ok';
          if (result) status[page.site] = result === 'ok' ? { status: 'ok', lastOkAt: Date.now() } : { status: result };
          return;
        }
        const ivy = ivyspringJournal(page.url);
        if (ivy) {
          const url = new URL('/ms/status', page.url).href;
          const r = await ctx.request(url);
          const p = r.ok && ivyspringJournal(r.url) === ivy && await ctx.extract('ivyspringPage', r.text, r.url);
          if (p.login) status[page.site] = { status: 'expired' };
          else if (p.rows) {
            status[page.site] = { status: 'ok', lastOkAt: Date.now(), count: p.rows.length };
            items.push(...toItems({ ...page, journal: ivy, url }, p.rows));
          } else throw new Error(B('没能读出稿件状态，请打开状态页反馈问题', 'Could not read the status. Open the status page to report this.'));
          return;
        }
        const reader = hotcrpPage(page) ? readHotcrp : isJournalX(page.url) ? readJournalX
          : qinyunPage(page.url) ? readQinyun : ojsPage(page) && readOjs;
        if (reader) {
          const { rows, failedLoginAt, warning } = await reader(ctx, page);
          if (warning) {
            supplemental.set(page.site, prefixB(page.journal, warning));
            if (!rows.length) {
              status[page.site] = { status: 'error', message: warning };
              return;
            }
          }
          status[page.site] = rows ? { status: 'ok', lastOkAt: Date.now(), count: rows.length, failedLoginAt: null }
            : { status: 'expired', failedLoginAt: failedLoginAt ?? page.failedLoginAt };
          if (warning) status[page.site].message = warning;
          if (rows) items.push(...toItems(page, rows));
          else ctx.log(prefixB(page.journal, B('登录已过期，请在网页上登录', 'Sign-in expired. Sign in on the website.')));
          return;
        }
        const rows = [];
        let tables = 0;
        let menu = false;
        let login = false;
        let authorRoleRequired = false;
        let missed = false;
        const done = new Set();
        // 经典 EM 的外壳由脚本设置框架地址，more 也只记得添加时的文件夹。
        // 每轮直接读当前作者菜单，保留原路径的刊代码大小写，账号和稿件仍用原来的键。
        const journal = classicPageCode(page);
        // 腾云每个文件夹都带本轮菜单，不再重读添加时记下的旧文件夹。
        const urls = journal ? [emRoot(page) + 'AuthorMainMenu.aspx'] : isCbpt(page.site) ? [page.url] : [page.url, ...(page.more || [])].slice(0, 6);
        const findPublisher = !page.family && isEditorialManager(page.url);
        let publisher = null;
        for (const url of urls) {
          if (done.has(url)) continue;
          const r = await scan(ctx, url, done, 0, findPublisher && url === urls[0]);
          if (r.skipped) {
            if (journal && r.authorRoleRequired) {
              authorRoleRequired = true;
              break;
            }
            if (journal && ctx.settings?.reviews) break;
            if (url === urls[0]) throw new Error(B('请打开作者投稿列表', 'Open your author dashboard'));
            continue;
          }
          if (r.truncated) warnings.push(prefixB(page.journal, B('列表较长，可能未查全', 'Long list, results may be incomplete')));
          publisher ||= r.publisher;
          rows.push(...r.rows);
          tables += r.tables;
          menu ||= r.menu;
          login ||= r.login;
          missed ||= r.missed;
          await sleep(600);
        }
        // 作者菜单要求登录时，审稿会话仍可能有效。两个审稿队列均可读才确认。
        const reviewed = journal && ctx.settings?.reviews && await emReviews(ctx, page).catch(() => false);
        if (journal && ctx.settings?.reviews) {
          if (ctx.reviewChecks) ctx.reviewChecks[page.site] = !!reviewed;
          if (reviewed) supplemental.delete(page.site);
          else supplemental.set(page.site, prefixB(page.journal, B('审稿任务未更新', 'Review tasks could not be refreshed')));
        }
        if (authorRoleRequired) {
          status[page.site] = { status: 'author-role', message: B('EM 当前是审稿人身份，在网页右上角切回 Author 后继续查询。', 'Switch from Reviewer to Author at the top right of EM to resume checks.') };
          return;
        }
        // 菜单明确有稿件但文件夹没读全：保留已读到的稿件，不报零篇或重复登录。
        if (journal && missed) {
          const message = B('部分稿件文件夹未能读取', 'Some manuscript folders could not be read');
          if (!rows.length) throw new Error(message);
          warnings.push(prefixB(page.journal, message));
        } else if ((!tables && !menu) || missed) {
          if (reviewed) {
            // 不用审稿成功覆盖作者计数和时间，也不为纯审稿人切换角色。
            status[page.site] = page.lastOkAt || page.count != null
              ? { status: 'expired', message: B('请重新登录作者账号', 'Sign in again as an author') }
              : { status: 'review-only' };
            return;
          }
          // 打开的是登录页或别的页面：多半是登录过期了
          status[page.site] = { ...status[page.site], status: 'expired' };
          if (!retry && journal && !(ctx.settings?.reviews && !page.lastOkAt && page.count == null)) {
            expired.push({ page, previous: await emLogin(page.site) });
            await setEmLogin(page.site, null);
            return;
          }
          ctx.log(B(`${page.journal}：${login ? '登录已过期' : '没有识别到稿件列表'}，等你再打开一次`, `${page.journal}: ${login ? 'sign-in expired' : 'list not found'}. Open the site again.`));
          return;
        }
        items.push(...toItems(page, rows, journal && await emLogin(page.site)));
        status[page.site] = { ...status[page.site], status: 'ok', lastOkAt: Date.now(), count: new Set(rows.map((r) => r.id || r.title)).size };
        // 认不出的记为「其他出版社」，以后不再识别；写回时只补空的，你选过的不改
        if (findPublisher) status[page.site].family = publisher || 'other-publishers';
        ctx.log(B(`${page.journal}：${status[page.site].count} 篇`, `${page.journal}: ${status[page.site].count} manuscripts`));
      } catch (e) {
        // Reviewer Hub 只报告本地生成的分页错误，不记录可能含审稿信息的响应原文。
        if (hub && e.code !== 'parse-error') return;
        status[page.site] = { status: 'error', message: e.message };
        warnings.push(prefixB(page.journal, e.message));
        ctx.log(prefixB(page.journal, e.message), 'error');
      }
    }
    for (const page of pages) {
      // 同组还有网站查成功时，整组会按分钟档再查。上次过期的站点单独等一小时，避免反复开窗续登。
      if (ctx.scheduled && ctx.settings.interval < 60 && page.status === 'expired' && Date.now() - page.lastRunAt < 3600000) continue;
      await read(page);
    }
    for (const { page, previous } of expired) {
      if (ctx.alive && !ctx.alive()) break;
      try {
        if (await renew(ctx, page, status[page.site], previous)) {
          await read(page, true);
          continue;
        }
      } catch (e) {
        // 网站可能把用户名写在错误里，登录过程不记录原文。
        if (e.code === 'auth-rejected') {
          ctx.log(prefixB(page.journal, B('密码被拒绝', 'Password rejected')), 'warn');
          continue;
        }
      }
      ctx.log(prefixB(page.journal, B('请在期刊网站完成登录', 'Finish signing in on the journal site')));
    }
    // 查询期间你可能添加或移除了网站：只更新还在的
    await ctx.updateState((st) => {
      const next = { ...(st.pages || {}) };
      for (const [site, { family, ...s }] of Object.entries(status))
        if (next[site]) next[site] = { ...next[site], message: null, lastRunAt: Date.now(), ...s, ...(family && !next[site].family && { family }) };
      return { ...st, pages: next };
    });
    const reviewOnly = pages.length > 0 && pages.every(p => status[p.site]?.status === 'review-only');
    return { items, warnings, supplementalWarnings: [...supplemental.values()],
      skipped: reviewOnly || (pages.length === 1 && isReviewerHub(pages[0].url) && !['ok', 'error'].includes(status[pages[0].site]?.status)),
      checked: Object.values(status).some((s) => s.status === 'ok'), note: pages.length ? B(`${pages.length} 个网站`, `${pages.length} site${pages.length > 1 ? 's' : ''}`) : B('还没有添加网站', 'No sites added yet') };
  },
};

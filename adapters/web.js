// 其他期刊和会议：你在稿件列表页点扩展图标添加的网站（Editorial Manager 等），通用识别，未逐一实测。
// 后台带着浏览器里的登录状态重新打开这些页面并识别稿件；经典 EM 和 OJS 支持按刊记账号和续登。
// 需要你允许扩展访问该网站，否则只在你打开页面、点扩展图标时更新。

import { emLogin, loginOwner, setEmLogin } from '../lib/accounts.js';
import { EM_HOSTS, ROTATION, rotate, renewalCredential, confirmedLogin } from '../lib/rotation.js';
import { EM_CLASSIC, classicCode, classicPageCode, classicLogin, emAccount, emOrigins, readEmIdentity } from '../lib/em-login.js';
import { needHuman } from '../lib/errors.js';
import { sleep } from '../lib/http.js';
import { isSubmitUrl } from '../lib/em-match.js';
import { parseDate } from '../lib/normalize.js';
import { originPattern } from '../lib/scan.js';
import { publisherOfPage } from '../lib/hosts.js';
import { isEditorialManager } from '../lib/view.js';
import { B, prefixB } from '../lib/i18n.js';
import { ojsPage } from '../lib/ojs.js';
import { readOjs } from './ojs.js';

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
    key: r.id ? `web:${page.site}:${r.id}` : titleKey(page.site, r.title),
    platform: 'web',
    ...(owner && { owner }),
    site: page.site,
    venue: r.journal || page.journal,
    manuscriptId: r.id || '',
    title: r.title,
    status: r.status,
    submittedAt: parseDate(r.submitted),
    updatedAt: parseDate(r.updated),
    url: page.url,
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
  if (p.notAuthor) return { rows: [], tables: 0, skipped: true };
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

// 每轮先完成所有网站的会话读取。再逐刊开窗、关窗并重读，避免换刊时冲掉上一刊的会话。
async function renew(ctx, page, status, { credential, previous } = {}) {
  const site = classicPageCode(page);
  const identity = await readEmIdentity(ctx, site);
  if (identity == null) return false;
  status.emIdentity = identity;
  if (identity && !await chrome.permissions.contains({ origins: emOrigins(true) })) return false;
  const id = emAccount(site, identity);
  if (credential && credential.id !== id) return false;
  const cred = credential || await renewalCredential(ctx, id, previous);
  if (cred?.rejected || (!identity && !cred)) return false;
  // 需要本人处理时沿用网站行的打开入口，关掉本轮工作窗口再查下一刊。
  const manual = () => needHuman(B('请在期刊网站完成登录', 'Finish signing in on the journal site'));
  return ctx.signIn({
    site, credId: cred ? id : null, credential: cred, temporary: !!credential, url: classicLogin(site, identity), label: page.journal, maxAttempts: 1,
    verificationError: manual, timeoutError: manual, timeoutMs: 45000,
    ready: (w, tab) => w.page?.kind === 'author' && classicCode(tab.url) === site,
    check: async (w) => {
      if (credential) {
        if (!w.attempts) throw new Error('Unconfirmed sign-in');
        return true;
      }
      const owner = w.attempts && cred ? await loginOwner(id, cred.username) : null;
      await setEmLogin(page.site, owner);
      if (owner) await ctx.updateState((st) => confirmedLogin(st, owner.accountId));
      return true;
    },
  });
}

const authorMenu = (page) => EM_CLASSIC + '/' + new URL(page.url).pathname.split('/')[1] + '/AuthorMainMenu.aspx';

async function rotateEm(ctx, page, status, warnings) {
  const code = classicPageCode(page);
  const identity = status.emIdentity ?? page.emIdentity ?? await readEmIdentity(ctx, code);
  if (identity == null) return [];
  const url = authorMenu(page);
  const groups = await rotate(ctx, {
    platform: 'em', hosts: EM_HOSTS, menuUrl: url, site: page.site, id: emAccount(code, identity), owner: await emLogin(page.site), warnings,
    read: async (cred, login) => {
      if (!await renew(ctx, page, {}, { credential: cred })) throw new Error('Sign-in failed');
      const result = await scan(ctx, url, new Set());
      if (result.login || result.missed || (!result.menu && !result.tables)) throw new Error('Missing author menu');
      if (result.truncated) warnings.push(prefixB(page.journal, B('列表较长，可能未查全', 'Long list, results may be incomplete')));
      return toItems(page, result.rows, login);
    },
    verify: async () => {
      const r = await ctx.request(url);
      if (classicCode(r.url) !== code) return false;
      const p = await ctx.extract('webPage', r.text, r.url);
      return !p.notAuthor && !p.login && !!(p.menu || p.tables);
    },
  });
  return groups.flat();
}

export default {
  id: 'web',
  label: B('其他投稿网站', 'Other sites'),
  credIds: ['em', 'ojs'],
  openUrl: null,

  async enabled(ctx) {
    return Object.values((await ctx.getState()).pages || {}).some((page) => !isSubmitUrl(page.url));
  },

  async run(ctx) {
    const pages = Object.values((await ctx.getState()).pages || {}).filter((page) => !isSubmitUrl(page.url));
    const items = [];
    const warnings = [];
    const status = {};
    const expired = [];
    async function read(page, retry = false) {
      if (!(await chrome.permissions.contains({ origins: [originPattern(page.url)] }))) {
        status[page.site] = { status: 'no-permission' };
        return;
      }
      try {
        if (ojsPage(page)) {
          const { rows, failedLoginAt } = await readOjs(ctx, page);
          status[page.site] = rows ? { status: 'ok', lastOkAt: Date.now(), count: rows.length, failedLoginAt: null }
            : { status: 'expired', failedLoginAt: failedLoginAt ?? page.failedLoginAt };
          if (rows) items.push(...toItems(page, rows));
          return;
        }
        const rows = [];
        let tables = 0;
        let menu = false;
        let login = false;
        let missed = false;
        const done = new Set();
        // 经典 EM 的外壳由脚本设置框架地址，more 也只记得添加时的文件夹。
        // 每轮直接读当前作者菜单，保留原路径的刊代码大小写，账号和稿件仍用原来的键。
        const journal = classicPageCode(page);
        const urls = journal ? [authorMenu(page)] : [page.url, ...(page.more || [])].slice(0, 6);
        const findPublisher = !page.family && isEditorialManager(page.url);
        let publisher = null;
        for (const url of urls) {
          if (done.has(url)) continue;
          const r = await scan(ctx, url, done, 0, findPublisher && url === urls[0]);
          if (r.skipped) {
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
        // 菜单明确有稿件但文件夹没读全：保留已读到的稿件，不报零篇或重复登录。
        if (journal && missed) {
          const message = B('部分稿件文件夹未能读取', 'Some manuscript folders could not be read');
          if (!rows.length) throw new Error(message);
          warnings.push(prefixB(page.journal, message));
        } else if ((!tables && !menu) || missed) {
          // 打开的是登录页或别的页面：多半是登录过期了
          status[page.site] = { ...status[page.site], status: 'expired' };
          if (!retry && journal) {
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
        status[page.site] = { status: 'error', message: e.message };
        warnings.push(prefixB(page.journal, e.message));
        ctx.log(prefixB(page.journal, e.message), 'error');
      }
    }
    async function otherAccounts(page) {
      const st = status[page.site];
      if (!ROTATION.em || st?.status !== 'ok' || !classicPageCode(page) || !ctx.alive()) return;
      items.push(...await rotateEm(ctx, page, st, warnings));
      st.count = new Set(items.filter((it) => it.site === page.site).map((it) => it.key)).size;
    }
    for (const page of pages) await read(page);
    // 先核对有效的原会话，避免另一刊续登后才给原账号做快照。
    for (const page of pages) await otherAccounts(page);
    for (const { page, previous } of expired) {
      if (ctx.alive && !ctx.alive()) break;
      try {
        if (await renew(ctx, page, status[page.site], { previous })) {
          await read(page, true);
          await otherAccounts(page);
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
        if (next[site]) next[site] = { ...next[site], message: null, ...s, ...(family && !next[site].family && { family }) };
      return { ...st, pages: next };
    });
    return { items, warnings, retryLater: !!ctx.retryRotation, checked: Object.values(status).some((s) => s.status === 'ok'), note: pages.length ? B(`${pages.length} 个网站`, `${pages.length} site${pages.length > 1 ? 's' : ''}`) : B('还没有添加网站', 'No sites added yet') };
  },
};

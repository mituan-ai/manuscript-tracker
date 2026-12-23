import { openReport } from "./feedback.js";
// 弹窗：一眼看到各期刊里进行中的稿件和未读结果。账号、全部稿件和设置在追踪面板里。
import { watchUnread, send, showReadError, esc, ago, prepareItems, isActive, showInPopup, groupByJournal, problems, lastCheckedAt, msRow, journalHead, ICON, openPanel, openIssue, BRAND, footerHtml, L, localizeAttrs, setHtml, onlyLogs, hasConnection, isEditorialManager, familyById, ACCOUNT_LABEL } from './common.js';
import { editFlowLink, parseAmsEntries } from '../adapters/ams.js';
import { amsPage } from '../lib/extract.js';
import { trackRef } from '../adapters/elsevier.js';
import { ejpFamily } from '../lib/ejp.js';
import { isNatureSpd } from '../lib/nature.js';
import { pagesSummary, pagePlatform } from '../lib/report.js';
import { classicCode, emOrigins } from '../lib/em-login.js';
import { scanPage, siteOf, originPattern, NATIVE_HOSTS } from '../lib/scan.js';
import { MSTRACK, S1_HOST, s1SiteOf, s1NeedsGrant, s1Pattern, SESSION_SITES, UNSUPPORTED_SITES, publisherOfPage, platformOrigins, connectionOrigins, sessionSiteOf, esJournal, pxpSite, pxpNeedsGrant, pxpPattern, isSiam, ORCID_PERMISSION } from '../lib/hosts.js';
import { ojsSite } from '../lib/ojs.js';

const $ = (s) => document.querySelector(s);

/** 要你动手的提示：验证码窗口去窗口；需要登录的直接打开那个网站；密码被拒去账号页改密码。 */
function alertHtml(p, s) {
  const url = p.openUrl || s.adapters.find((a) => a.id === p.id)?.openUrl;
  const btn = p.windowId
    ? `<button class="sm" data-window="${Number(p.windowId)}">${L('打开窗口', 'Open window')}</button>`
    : p.fix === 'open' && url
      ? `<a class="button sm" href="${esc(url)}" target="_blank">${L('去登录', 'Sign in')}</a>`
      : `<button class="sm" data-panel="#accounts/${esc(p.family)}">${p.fix === 'password' ? L('更新密码', 'Update password') : L('去处理', 'Fix')}</button>`;
  // 弹窗只显示要你动手的问题（level 都是 action）
  return `<div class="banner"><span class="ico">!</span><div class="grow"><b>${esc(p.title)}</b>${p.detail ? `<div class="small">${esc(p.detail)}</div>` : ''}</div>${btn}</div>`;
}

const observeList = watchUnread($('#list'));
let displayed;

async function render() {
  const s = await send('ui:state');
  if (!s?.items || s.ok === false) {
    displayed = null;
    $('#refresh').classList.remove('spin');
    $('#refresh').disabled = false;
    here('');
    setHtml($('#summary'), '');
    setHtml($('#alerts'), '');
    showReadError($('#list'));
    return;
  }
  const running = s.running.length > 0;
  $('#refresh').classList.toggle('spin', running);
  $('#refresh').disabled = running;

  // 只提示要你动手的；暂时失败的会自动重试，在追踪面板里能看到
  setHtml($('#alerts'), problems(s).filter((p) => p.level === 'action').map((p) => alertHtml(p, s)).join(''));

  if (s.vaultError) setHtml($('#alerts'), `<button data-panel="#settings">${L('账号库无法读取，请到设置恢复备份', 'Cannot read accounts. Restore a backup in Settings.')}</button>`);
  if (s.storageErrors?.length) showReadError($('#alerts'));
  const all = prepareItems(s.items);
  const shown = all.filter(showInPopup);
  const counts = {};
  for (const { stage } of shown) counts[stage] = (counts[stage] || 0) + 1;
  displayed = { state: s, counts };
  const active = all.filter(isActive).length;
  const groups = groupByJournal(shown);
  // 摘要只数进行中的：未读结果也列在下面，但不算进「几本期刊」
  const journals = groupByJournal(all.filter(isActive)).length;
  const checked = lastCheckedAt(s);
  setHtml(
    $('#summary'),
    all.length
    ? `<span>${L(`<b>${active}</b> 篇进行中${journals ? ` · ${journals} 本期刊` : ''}`, `<b>${active}</b> in progress${journals ? ` · ${journals} journal${journals === 1 ? '' : 's'}` : ''}`)}</span><span class="when">${running ? L('正在查询…', 'Checking…') : checked ? L(`${ago(checked)}查询`, `Checked ${ago(checked)}`) : ''}</span>`
      : '',
  );

  if (!all.length && s.storageErrors?.length) return setHtml($('#list'), '');
  if (!all.length) {
    setHtml(
      $('#list'),
      hasConnection(s)
      ? `<div class="card welcome"><b>${running ? L('正在查询你的稿件…', 'Checking your manuscripts…') : L('还没有查到稿件', 'No manuscripts found yet')}</b><p>${running ? L('首次查询通常需要几十秒。', 'The first check can take up to a minute.') : L('点右上角的刷新按钮立即查询。', 'Click the refresh button at the top right to check now.')}</p></div>`
      : `<div class="card welcome"><img src="logo.svg" alt=""><b>${L('连接投稿账号，开始自动追踪', 'Connect your accounts to start tracking')}</b>
          <p>${L('选你投稿的出版社，连接一次就自动追踪；状态有变化时通知你。', 'Pick your publisher and connect once; it is tracked automatically and you are notified of changes.')}</p>
          <button class="primary" data-panel="#accounts">${L('连接投稿账号', 'Connect accounts')}</button>
          <p class="small">${L('其他网站：在稿件列表页点此图标添加。', 'Other sites: click this icon on the manuscript list.')}</p></div>`,
    );
    return;
  }
  if (!groups.length) {
    setHtml($('#list'), `<div class="card welcome"><b>${L('没有进行中的稿件', 'No manuscripts in progress')}</b><p>${L(`全部 ${all.length} 篇稿件可在追踪面板中查看。`, `All ${all.length} manuscript${all.length === 1 ? '' : 's'} can be viewed in the dashboard.`)}</p><button class="sm" data-panel="#all">${L('查看全部稿件', 'View all manuscripts')}</button></div>`);
    return;
  }
  setHtml(
    $('#list'),
    groups.map((g) => `<section class="journal">${journalHead(g)}${g.items.map((it) => msRow(it, { compact: true })).join('')}</section>`).join('') +
    `<div class="more"><a href="#" data-panel="#all">${L(`查看全部 ${all.length} 篇稿件`, `View all ${all.length} manuscript${all.length === 1 ? '' : 's'}`)}</a></div>`,
  );
  observeList(s.items);
}

// ───────── 当前页面：其他投稿网站的稿件列表、Elsevier 追踪页 ─────────
// 点扩展图标时浏览器临时允许读取当前页面（activeTab），不需要事先授权任何网站。

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const here = (html) => ($('#here').innerHTML = html);
const slim = (title, sub, ico = '✓') => here(`<div class="card here slim"><span class="ico">${ico}</span><div class="grow"><b>${title}</b>${sub ? `<div class="small">${sub}</div>` : ''}</div></div>`);

/** 当前页和同源框架（Editorial Manager 的稿件菜单在 iframe 里）的 HTML。浏览器自带页面、扩展商店等不允许读取时抛错。 */
async function readFrames(tab) {
  const res = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: () => ({ html: document.documentElement.outerHTML, url: location.href }) });
  const origin = new URL(tab.url).origin;
  return res.map((r) => r.result).filter((r) => r?.url && /^https?:/.test(r.url) && new URL(r.url).origin === origin);
}

// 没认出稿件、或这里的平台读不出稿件列表时：发送诊断报告，附上本页结构（先看内容再发）
const saveFailed = () => slim(L('未能保存，请重试', 'Could not save. Please try again.'), '', '!');
const reportLink = () => `<a href="#" data-report>${L('反馈问题', 'Report a problem')}</a>`;
function bindReport(s, tab, platform) {
  const feedback = $('#footer [data-panel="#feedback"]');
  if (feedback && (platform || s.web.some((w) => w.site === siteOf(tab.url) || w.site === ojsSite(tab.url)))) {
    feedback.removeAttribute('data-panel');
    feedback.dataset.report = 'auto';
  }
  document.addEventListener('click', async (e) => {
    const link = e.target.closest('[data-report]');
    if (!link) return;
    e.preventDefault();
    const snapshot = displayed;
    if (!snapshot) return openIssue();
    const frames = await readFrames(tab).catch(() => []);
    const pages = pagesSummary(frames, (html) => new DOMParser().parseFromString(html, 'text/html'));
    openReport({ state: snapshot?.state || s, pages, category: link.dataset.report || 'missing', platform,
      context: { from: 'popup', shown: snapshot?.counts || {}, url: tab.url } });
  });
}

async function readTab(tabId, func, args = []) {
  const [r] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  return r?.result;
}

function uniqueRows(rows) {
  const seen = new Set();
  return rows.filter((r) => {
    const k = r.id || r.title.toLowerCase();
    return !seen.has(k) && seen.add(k);
  });
}

async function detectHere(s) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
  if (!tab?.url || !/^https?:/.test(tab.url)) return; // 没有 activeTab 时看不到网址
  const host = new URL(tab.url).hostname;
  const sid = sessionSiteOf(tab.url);
  const matched = pagePlatform(tab.url);
  const platform = matched === 'web' ? '' : matched;
  bindReport(s, tab, platform);
  if (platform === 'ams') return amsHere(s, tab);
  if (isNatureSpd(tab.url)) {
    // 网站访问被限制时，点图标才有 activeTab 权限读取总页。只申请缺少的站点。
    const result = await send('ui:natureSpd', { tabId: tab.id });
    if (!result?.origins) return;
    const { origins, off } = result;
    const tracked = () => slim(L('已追踪 Nature 期刊', 'Tracking Nature journals'));
    if (!origins.length && !off) return tracked();
    here(`<div class="card here">
      <div class="here-head"><span class="ico">${ICON.search}</span><b>${L('追踪你的 Nature 稿件', 'Track your Nature manuscripts')}</b></div>
      <button class="primary" id="hereSession" type="button">${origins.length ? L('允许并追踪', 'Allow and track') : L('重新连接', 'Reconnect')}</button>
    </div>`);
    $('#hereSession').addEventListener('click', async () => {
      if (origins.length && !await chrome.permissions.request({ origins }).catch(() => false))
        return slim(L('未授权，暂时无法添加期刊', 'Access denied. No journals added.'), '', '!');
      const r = await send('ui:natureSpd', { tabId: tab.id, connect: true });
      return r?.origins?.length === 0 ? tracked() : saveFailed();
    });
    return;
  }
  const status = (id) => id === 'aip' ? s.sessions.aip?.checks?.[host]?.status : s.platforms[id]?.status;
  const newJournal = sid === 'editorialsystem' && !s.sessions?.[sid]?.sites.some(([code]) => code === esJournal(tab.url));
  if (!newJournal && platform && status(platform) === 'parse-error')
    return slim(L('没能读出稿件列表', "Couldn't read the manuscript list"), L(`打开稿件列表后，${reportLink()}`, `Open the manuscript list, then ${reportLink()}`), '!');
  if (host === 'track.authorhub.elsevier.com') return elsevierHere(s, tab.url);
  if (S1_HOST.test(host)) {
    // ScholarOne（IEEE 以外的出版社也一样）：登录后进入作者中心，就会记下会话、开始自动查询
    const site = s1SiteOf(tab.url);
    if (!site) return;
    const pattern = s1Pattern(site);
    const allowed = !s1NeedsGrant(site) || (await chrome.permissions.contains({ origins: [pattern] }));
    const known = s.discovered.scholaroneSites.includes(site) || s.settings.scholaroneSites.includes(site);
    if (known && allowed) return slim(L('该期刊已在追踪', 'This journal is being tracked'));
    if (allowed) return slim(L('进入该期刊的作者中心后开始追踪', 'Tracking starts when you open the Author Center'), L('登录后打开 Author Center 即可。', 'Sign in and open the Author Center.'), 'i');
    // mc03、mc04 等服务器：要你允许一次访问（例如 IEEE/CAA JAS 在 mc03 上）
    here(`<div class="card here">
      <div class="here-head"><span class="ico">${ICON.search}</span><div class="grow"><b>${L('追踪这个 ScholarOne 期刊', 'Track this ScholarOne journal')}</b><div class="small">${L(`需要允许访问 ${esc(host)}`, `Allow access to ${esc(host)}`)}</div></div></div>
      <button class="primary" id="hereS1" type="button">${L('允许并追踪', 'Allow and track')}</button>
    </div>`);
    $('#hereS1').addEventListener('click', () => {
      chrome.permissions.request({ origins: [pattern] }).then(
        async (ok) => {
          if (!ok) return slim(L('未授权，暂时无法追踪这个期刊', 'Not allowed; this journal cannot be tracked yet'), '', '!');
          await send('ui:s1Add', { site });
          // 给当前页面补上页面脚本：你已在作者中心时，马上就能记下会话
          await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content/login.js'] }).catch(() => {});
          slim(L('已开始追踪这个期刊', 'Now tracking this journal'), L('登录后打开 Author Center 即可。', 'Sign in and open the Author Center.'));
        },
        () => {},
      );
    });
    return;
  }
  if (sid) {
    const { name: platformName, injectLogin, loginObserver } = SESSION_SITES[sid];
    const family = sid === 'aip' && ejpFamily(host);
    const name = family ? family === 'other-publishers' ? host : familyById(family).name : platformName;
    const site = L(...SESSION_SITES[sid].site);
    const pxp = sid === 'aip' && pxpSite(tab.url);
    // SIAM 大多用 ORCID 登录：同一个确认框里一起允许 orcid.org（记下 ORCID 账号、过期时自动登录）
    const origins = pxp && pxpNeedsGrant(pxp) ? [pxpPattern(pxp), ...(isSiam(pxp) ? [ORCID_PERMISSION] : [])] : platformOrigins(sid);
    const required = connectionOrigins(sid, origins[0]);
    const allowed = await chrome.permissions.contains({ origins: required });
    if (!newJournal && s.sessions?.[sid] && allowed && !s.ejpOff?.includes(family)) {
      // AIP 按期刊加：这本期刊还没加进来（连接之前就打开的）就加上；在等你登录的，马上再查
      if (sid === 'aip') {
        const r = await send('ui:aipSite', { url: tab.url, journal: tab.title });
        if (r?.added && pxpNeedsGrant(pxp)) await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content/login.js'] }).catch(() => {});
        if (r?.added) return slim(L('已加入这本期刊，正在查询', 'Journal added; checking now'));
        if (r?.checking) return slim(L('正在重新查询这本期刊', 'Checking this journal again'));
      }
      // 上次没查成（登录过期或被拦截）：你现在打开了这个网站，马上再查一次
      const st = status(sid);
      if (['need-human', 'blocked'].includes(st) && !s.running.includes(sid)) {
        await send('ui:refresh', { id: sid });
        return slim(L(`正在重新查询 ${name}`, `Checking ${name} again`), st === 'blocked' ? '' : L('还没登录的话，先在这里登录', "Sign in here first if you haven't"), 'i');
      }
      return slim(L(`${name} 已在追踪`, `${name} is being tracked`));
    }
    here(`<div class="card here">
      <div class="here-head"><span class="ico">${ICON.search}</span><div class="grow"><b>${L(`追踪你的 ${name} 稿件`, `Track your ${name} manuscripts`)}</b></div></div>
      <button class="primary" id="hereSession" type="button">${L(`连接 ${name}`, `Connect ${name}`)}</button>
    </div>`);
    $('#hereSession').addEventListener('click', () => {
      chrome.permissions.request({ origins }).then(
        async (ok) => {
          // 登录页（auth.mdpi.com）不允许也照样连接，只是记不下账号
          if (!ok && !(await chrome.permissions.contains({ origins: required }))) return slim(L(`没有允许访问，连接不上 ${name}`, `Access not allowed; ${name} is not connected`), '', '!');
          const r = await send('ui:session', { id: sid, connect: true, url: tab.url, journal: tab.title });
          if (!r?.ok) return saveFailed();
          // 给当前页补上登录脚本，连接后不用刷新就能记下账号。
          if (injectLogin?.(host)) {
            const target = { tabId: tab.id };
            if (loginObserver) await chrome.scripting.executeScript({ target, world: 'MAIN', files: [loginObserver] }).catch(() => {});
            await chrome.scripting.executeScript({ target, files: ['content/login.js'] }).catch(() => {});
          }
          slim(L(`已连接 ${name}`, `${name} connected`), r?.checking ? L('正在查询', 'Checking now') : L(`登录 ${site} 后开始查询`, `Checking starts once you sign in at ${site}`));
        },
        () => {},
      );
    });
    return;
  }
  if (NATIVE_HOSTS.test(host)) {
    // 已有专门支持，连上就会自动更新；要填账号、还没填的，指到账号页
    const need = ACCOUNT_HOSTS.find(([re]) => re.test(host));
    if (need && platform && !s.creds.creds[need[1]]) {
      const fam = familyById(need[2]);
      here(`<div class="card here">
        <div class="here-head"><span class="ico">${ICON.search}</span><div class="grow"><b>${L(`追踪这个网站上的稿件`, `Track your manuscripts on this site`)}</b><div class="small">${L(`在这里登录一次，或在追踪面板「${esc(fam.name)}」中填写${esc(ACCOUNT_LABEL[platform])}。`, `Sign in here once, or add your ${esc(ACCOUNT_LABEL[platform])} under ${esc(fam.name)} in the dashboard.`)}</div></div></div>
        <button class="primary" type="button" data-panel="#accounts/${need[2]}">${L('去填写', 'Add it')}</button>
      </div>`);
    }
    return;
  }

  const parse = (html, url = tab.url) => scanPage(new DOMParser().parseFromString(html || '', 'text/html'), url);
  const frames = await readFrames(tab).catch(() => []);
  if (!frames.length) return;
  const scans = frames.map((f) => ({ ...parse(f.html, f.url), url: f.url }));
  const scan = scans.find((x) => x.url === tab.url) || scans[0]; // 最外层页面：期刊名取它的
  if (scan.notAuthor) return slim(L('这里只追踪自己的投稿', 'Only your own submissions are tracked'), L('请打开作者稿件列表。', 'Open your author dashboard.'), 'i');
  if (scan.ojs) return offerWeb(s, tab, scan.journal, scan.rows, scan.truncated, [], frames, scan.ojs);
  let rows = uniqueRows(scans.flatMap((x) => x.rows));
  const folderList = scans.flatMap((x) => x.folders);
  let truncated = scans.some((x) => x.truncated);
  if (!rows.length && folderList.length) {
    // 文件夹菜单页：在页面里打开各个稿件文件夹（同源请求，用的是你当前的登录）
    const pages = await readTab(tab.id, (urls) => Promise.all(urls.map((u) => fetch(u, { credentials: 'include' }).then(async (r) => ({ url: r.url, html: await r.text() })).catch(() => null))), [folderList.map((f) => f.url)]).catch(() => []);
    const lists = (pages || []).filter(Boolean).map((page) => parse(page.html, page.url));
    truncated ||= lists.some((x) => x.truncated);
    rows = uniqueRows(lists.flatMap((x) => x.rows));
  }
  const tracked = s.web.find((w) => w.site === siteOf(tab.url));
  if (!rows.length) {
    // Editorial Manager：多半是还没进作者主菜单，或者还没有已提交的稿件
    if (isEditorialManager(tab.url) && !tracked)
      return slim(L('本页没有认出稿件列表', 'No manuscript list found on this page'), L(`请在作者主菜单（Author Main Menu）上点扩展图标。已经在了？${reportLink()}`, `Click the extension icon on the Author Main Menu. Already there? ${reportLink()}`), 'i');
    // 已知暂不支持的投稿系统（又不是你已经在追踪的网站）：说清楚，免得以为是没识别对。
    const known = !s.web.some((w) => w.site === siteOf(tab.url)) && UNSUPPORTED_SITES.find((x) => x.host.test(host));
    if (known) {
      return slim(L(`暂不支持 ${esc(known.name)} 的投稿系统`, `${esc(known.name)} submissions are not supported yet`), `<a href="#" data-report="support">${L('申请支持这个网站','Request support for this site')}</a>`, 'i');
    }
    // 在追踪的网站、或看起来是投稿网站的稿件页：没认出来就可以发报告
    if (tracked || /manuscript|submission|稿件|投稿/i.test(`${tab.title} ${tab.url}`))
      slim(L('本页没有认出稿件列表', 'No manuscript list found on this page'), reportLink(), 'i');
    return;
  }

  return offerWeb(s, tab, scan.journal, rows, truncated, folderList.map((f) => f.url), frames);
}

async function offerWeb(s, tab, journalName, rows, truncated, folders = [], frames = [], ojs) {
  const tracked = s.web.find((w) => w.site === (ojs || siteOf(tab.url)));
  const limit = truncated || rows.length > 300 ? L('列表较长，可能未查全。', 'Long list. Some entries may be missing.') : '';
  rows = rows.slice(0, 300);
  if (tracked) {
    // 已在追踪：顺手用当前页面更新
    const saved = await send('ui:webAdd', { url: tab.url, rows, folders, ojs });
    if (!saved?.ok) return saveFailed();
    grantPatterns = classicCode(tracked.url) ? emOrigins(tracked.emIdentity) : [originPattern(tracked.url)];
    const grant = tracked.granted ? '' : ` · <a href="#" id="hereGrant">${L('允许后台更新', 'Allow background updates')}</a>`;
    return slim(L(`正在追踪「${esc(tracked.journal)}」`, `Tracking ${esc(tracked.journal)}`), L(`已根据本页更新 ${rows.length} 篇稿件`, `Updated ${rows.length} manuscript${rows.length === 1 ? '' : 's'} from this page`) + grant + limit);
  }
  // Editorial Manager 上的期刊：选它属于哪家出版社（从页面上指向出版社网站的链接认出来的为默认，认不出就是「其他出版社」）
  const em = isEditorialManager(tab.url);
  const emFamily = em ? publisherOfPage((frames.find((f) => f.url === tab.url) || frames[0]).html) || 'other-publishers' : null;
  here(`<div class="card here">
    <div class="here-head"><span class="ico">${ICON.search}</span><div class="grow"><b>${L(`本页识别到 ${rows.length} 篇稿件`, `${rows.length} manuscript${rows.length === 1 ? '' : 's'} found on this page`)}</b><div class="small">${L('追踪后，状态有变化会出现在这里并通知你', 'Once tracked, status changes appear here and you are notified')}</div></div></div>
    <label>${L('期刊名称', 'Journal name')}<input id="hereJournal" maxlength="120" value="${esc(journalName)}"></label>
    ${em ? `<label>${L('出版社', 'Publisher')}<select id="hereFamily">${EM_FAMILIES.map((id) => `<option value="${id}"${id === emFamily ? ' selected' : ''}>${esc(familyById(id).name)}</option>`).join('')}</select></label>` : ''}
    <button class="primary" id="hereAdd" type="button">${L('追踪这些稿件', 'Track these manuscripts')}</button>
    <div class="small faint">${limit || L('状态以投稿网站为准。', 'The site itself is authoritative.')}</div>
  </div>`);
  $('#hereAdd').addEventListener('click', () => {
    const journal = $('#hereJournal').value.trim();
    const saved = send('ui:webAdd', { url: tab.url, journal, rows, folders, ojs, family: em ? $('#hereFamily').value : undefined });
    // 后台更新要能访问这个网站：权限请求必须在点击的同一时刻发起
    const name = esc(journal || journalName);
    const started = L(`已开始追踪「${name}」`, `Now tracking ${name}`);
    const granted = chrome.permissions.request({ origins: classicCode(tab.url) ? emOrigins() : [originPattern(tab.url)] }).catch(() => false);
    Promise.all([saved, granted]).then(([r, ok]) => {
      if (!r?.ok) return saveFailed();
      slim(started, ok ? L('之后自动更新。', 'It will be updated automatically.') : L('只在你打开此页、点扩展图标时更新。', 'Updates only when you open this page and click the extension icon.'));
    }).catch(saveFailed);
  });
  $('#hereJournal').addEventListener('keydown', (e) => e.key === 'Enter' && $('#hereAdd').click());
}

let grantPatterns = null; // 「允许后台更新」要请求的网站

// Editorial Manager 期刊能归到的出版社
const EM_FAMILIES = ['elsevier', 'springer-nature', 'other-publishers'];
// 要填账号的平台：网站 → [账号 id, 所在的卡]（账号的叫法用 ACCOUNT_LABEL，和账号页一致）
const ACCOUNT_HOSTS = [
  [/^(ifac-sms\.org|ifac\.papercept\.net)$/i, 'paperplaza', 'paperplaza'],
  [/^publishingportal\.ieee\.org$/i, 'ieee', 'ieee'],
  [/^css\.paperplaza\.net$/i, 'css', 'css'],
  [/^ras\.papercept\.net$/i, 'ras', 'ras'],
];

async function amsHere(s, tab) {
  let entry = editFlowLink(tab.url);
  let customer = '', article = '';
  if (tab.url.startsWith(MSTRACK)) {
    // POST 的编号可能只回显在结果表、隐藏字段或表单当前值里。
    const page = await readTab(tab.id, (url) => location.href === url && ({
      html: document.body.outerHTML,
      customer: document.querySelector('[name=customer_code]')?.value,
      article: document.querySelector('[name=manid]')?.value,
    }), [tab.url]).catch(() => null);
    const data = page && amsPage(new DOMParser().parseFromString(page.html, 'text/html'));
    const q = new URL(tab.url).searchParams;
    customer = data?.customer || page?.customer || q.get('customer_code') || '';
    article = data?.article || page?.article || q.get('manid') || '';
    [entry] = parseAmsEntries(customer + '|' + article);
  } else if (!entry) return;
  const tracked = entry && s.amsRefs.includes(await trackRef(entry));
  const granted = s.granted.ams;
  if (tracked && granted && s.platforms.ams?.status === 'parse-error')
    return slim(L('没能读出 AMS 稿件状态', 'Could not read the AMS status'), reportLink(), '!');
  if (tracked && granted) return slim(L('这篇 AMS 稿件已在追踪', 'This AMS manuscript is being tracked'));
  here(`<div class="card here">
    <b>${L('AMS 期刊', 'AMS journals')}</b>
    ${entry ? '' : `<input id="amsCustomer" placeholder="AMS ID" value="${esc(customer)}"><input id="amsArticle" placeholder="Article ID" value="${esc(article)}">`}
    <button class="primary" id="hereAdd" type="button">${tracked ? L('允许后台更新', 'Allow background updates') : L('跟踪这篇稿件', 'Track this manuscript')}</button>
  </div>`);
  $('#hereAdd').addEventListener('click', async () => {
    const text = entry || parseAmsEntries($('#amsCustomer').value.trim() + '|' + $('#amsArticle').value.trim())[0];
    if (!text) return $('#amsCustomer').focus();
    if (!granted && !await chrome.permissions.request({ origins: platformOrigins('ams') }).catch(() => false))
      return slim(L('没有允许访问，无法追踪', 'Access denied. Cannot track this manuscript.'), '', '!');
    const r = await send('ui:setIds', { kind: 'ams', text, append: true });
    if (!r?.ok) return saveFailed();
    slim(L('已开始追踪这篇 AMS 稿件', 'Now tracking this AMS manuscript'));
  });
}

async function elsevierHere(s, url) {
  const id = UUID.exec(url)?.[0]?.toLowerCase();
  if (!id) return;
  if (s.elsevierRefs.includes(await trackRef(id))) return slim(L('这篇 Elsevier 稿件已在追踪', 'This Elsevier manuscript is being tracked'));
  here(`<div class="card here">
    <div class="here-head"><span class="ico">${ICON.search}</span><div class="grow"><b>${L('这是一篇 Elsevier 稿件的追踪页', 'This is an Elsevier manuscript tracking page')}</b><div class="small">${L('追踪后会定期查询审稿进度，不需要登录', 'Once tracked, review progress is checked regularly; no sign-in needed')}</div></div></div>
    <button class="primary" id="hereAdd" type="button">${L('追踪这篇稿件', 'Track this manuscript')}</button>
  </div>`);
  $('#hereAdd').addEventListener('click', async () => {
    const r = await send('ui:setElsevier', { text: url, append: true });
    if (!r?.ok) return saveFailed();
    slim(L('已开始追踪这篇 Elsevier 稿件', 'Now tracking this Elsevier manuscript'), L('正在查询，结果将显示在下方。', 'Checking; results will appear below.'));
  });
}

$('#here').addEventListener('click', (e) => {
  if (e.target.id !== 'hereGrant') return;
  e.preventDefault();
  chrome.permissions.request({ origins: grantPatterns }).then((ok) => ok && slim(L('已允许后台更新', 'Background updates allowed'), L('该网站的稿件将在后台自动更新。', 'Manuscripts on this site will be updated in the background.')), () => {});
});

document.title = L('mituan · 投稿追踪', 'mituan · Manuscript Tracker');
localizeAttrs();
$('#home').href = BRAND.homepage;
$('#refresh').innerHTML = ICON.refresh;
$('#panel').innerHTML = `${ICON.panel}${L('追踪面板', 'Dashboard')}`;
$('#footer').innerHTML = footerHtml();
$('#refresh').addEventListener('click', async () => {
  $('#refresh').classList.add('spin');
  $('#refresh').disabled = true;
  await send('ui:refresh');
  render();
});
$('#panel').addEventListener('click', () => openPanel().then(() => window.close()));
document.body.addEventListener('click', (e) => {
  const p = e.target.closest('[data-panel]');
  if (p) {
    e.preventDefault();
    const hash = p.dataset.panel;
    const opening = hash === '#feedback' && !displayed ? openIssue() : openPanel(hash);
    return opening.then(() => window.close());
  }
  const w = e.target.closest('[data-window]');
  if (w) return send('ui:focusWindow', { windowId: Number(w.dataset.window) }).then(() => window.close());
  const row = e.target.closest('.ms[data-key]');
  if (row) {
    e.preventDefault();
    openPanel(`#ms=${encodeURIComponent(row.dataset.key)}`).then(() => window.close());
  }
});

let timer;
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'checks-finished') render();
});
chrome.storage.onChanged.addListener((changes) => {
  if (onlyLogs(changes)) return; // 运行日志不影响弹窗的内容，见追踪面板里的说明
  clearTimeout(timer);
  timer = setTimeout(render, 300);
});

render().then(() => displayed && detectHere(displayed.state)).catch(() => {});

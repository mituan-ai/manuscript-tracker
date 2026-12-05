// 弹窗：一眼看到各期刊里进行中、以及 30 天内刚有结果的稿件。账号、全部稿件和设置在追踪面板里。
import { send, esc, ago, prepareItems, isActive, isRecentResult, groupByJournal, problems, lastCheckedAt, msRow, journalHead, ICON, openPanel, BRAND, footerHtml, L, localizeAttrs, setHtml, onlyLogs, hasConnection, requestMail, requestIssue, isEditorialManager, familyById } from './common.js';
import { scanPage, siteOf, originPattern, NATIVE_HOSTS } from '../lib/scan.js';
import { S1_HOST, s1SiteOf, s1NeedsGrant, s1Pattern, PERMISSION, SESSION_SITES, UNSUPPORTED_SITES, publisherOfPage } from '../lib/hosts.js';

const $ = (s) => document.querySelector(s);

/** 要你动手的提示：验证码窗口去窗口；需要登录的直接打开那个网站；密码被拒去账号页改密码。 */
function alertHtml(p, s) {
  const url = s.adapters.find((a) => a.id === p.id)?.openUrl;
  const btn = p.windowId
    ? `<button class="sm" data-window="${Number(p.windowId)}">${L('打开窗口', 'Open window')}</button>`
    : p.fix === 'open' && url
      ? `<a class="button sm" href="${esc(url)}" target="_blank">${L('去登录', 'Sign in')}</a>`
      : `<button class="sm" data-panel="#accounts/${esc(p.family)}">${L('更新密码', 'Update password')}</button>`;
  return `<div class="banner${p.level === 'warn' ? ' warn' : ''}"><span class="ico">!</span><div class="grow"><b>${esc(p.title)}</b>${p.level === 'action' && p.detail ? `<div class="small">${esc(p.detail)}</div>` : ''}</div>${p.level === 'action' ? btn : ''}</div>`;
}

async function render() {
  const s = await send('ui:state');
  if (!s) return;
  const running = s.running.length > 0;
  $('#refresh').classList.toggle('spin', running);
  $('#refresh').disabled = running;

  // 只提示要你动手的；暂时失败的会自动重试，在追踪面板里能看到
  setHtml($('#alerts'), problems(s).filter((p) => p.level === 'action').map((p) => alertHtml(p, s)).join(''));

  const all = prepareItems(s.items);
  const shown = all.filter((it) => isActive(it) || isRecentResult(it));
  const active = all.filter(isActive).length;
  const groups = groupByJournal(shown);
  // 摘要只数进行中的：近期有结果的稿件也列在下面，但不算进「几本期刊」
  const journals = groupByJournal(all.filter(isActive)).length;
  const checked = lastCheckedAt(s);
  setHtml(
    $('#summary'),
    all.length
    ? `<span>${L(`<b>${active}</b> 篇进行中${journals ? ` · ${journals} 本期刊` : ''}`, `<b>${active}</b> in progress${journals ? ` · ${journals} journal${journals === 1 ? '' : 's'}` : ''}`)}</span><span class="when">${running ? L('正在查询…', 'Checking…') : checked ? L(`${ago(checked)}查询`, `Checked ${ago(checked)}`) : ''}</span>`
      : '',
  );

  if (!all.length) {
    setHtml(
      $('#list'),
      hasConnection(s)
      ? `<div class="card welcome"><b>${running ? L('正在查询你的稿件…', 'Checking your manuscripts…') : L('还没有查到稿件', 'No manuscripts found yet')}</b><p>${running ? L('首次查询通常需要几十秒。', 'The first check can take up to a minute.') : L('点右上角的刷新按钮立即查询。', 'Click the refresh button at the top right to check now.')}</p></div>`
      : `<div class="card welcome"><img src="logo.svg" alt=""><b>${L('连接投稿账号，开始自动追踪', 'Connect your accounts to start tracking')}</b>
          <p>${L('选择你投稿的平台，按提示连接一次。扩展会定时查询审稿状态，有变化时通知你。', 'Choose where you submit and connect it once. Review status is checked on a schedule and you’re notified of changes.')}</p>
          <button class="primary" data-panel="#accounts">${L('连接投稿账号', 'Connect accounts')}</button>
          <p class="small">${L('也可以直接在投稿网站登录一次，或在稿件列表页点击此图标添加。', 'Or sign in on the submission website once, or click this icon on a manuscript list page.')}</p></div>`,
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
}

// ───────── 当前页面：其他投稿网站的稿件列表、Elsevier 追踪页 ─────────
// 点扩展图标时浏览器临时允许读取当前页面（activeTab），不需要事先授权任何网站。

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const here = (html) => ($('#here').innerHTML = html);
const slim = (title, sub, ico = '✓') => here(`<div class="card here slim"><span class="ico">${ico}</span><div class="grow"><b>${title}</b>${sub ? `<div class="small">${sub}</div>` : ''}</div></div>`);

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
  if (host === 'track.authorhub.elsevier.com') return elsevierHere(s, tab.url);
  if (S1_HOST.test(host)) {
    // ScholarOne（IEEE 以外的出版社也一样）：登录后进入作者中心，就会记下会话、开始自动查询
    const site = s1SiteOf(tab.url);
    if (!site) return;
    const pattern = s1Pattern(site);
    const allowed = !s1NeedsGrant(site) || (await chrome.permissions.contains({ origins: [pattern] }));
    const known = s.discovered.scholaroneSites.includes(site) || s.settings.scholaroneSites.includes(site);
    if (known && allowed) return slim(L('该期刊已在追踪', 'This journal is being tracked'));
    if (allowed) return slim(L('进入该期刊的作者中心后开始追踪', 'Tracking starts when you open the Author Center'), L('登录后打开 Author Center 即可，之后会自动查询。', 'Sign in and open the Author Center; it is checked automatically from then on.'), 'i');
    // mc03、mc04 等服务器：要你允许一次访问（例如 IEEE/CAA JAS 在 mc03 上）
    here(`<div class="card here">
      <div class="here-head"><span class="ico">${ICON.search}</span><div class="grow"><b>${L('追踪这个 ScholarOne 期刊', 'Track this ScholarOne journal')}</b><div class="small">${L(`它在 ${esc(host)} 上，需要你允许扩展访问这个网站`, `It is on ${esc(host)}; allow the extension to access this site`)}</div></div></div>
      <button class="primary" id="hereS1" type="button">${L('允许并追踪', 'Allow and track')}</button>
    </div>`);
    $('#hereS1').addEventListener('click', () => {
      chrome.permissions.request({ origins: [pattern] }).then(
        async (ok) => {
          if (!ok) return slim(L('未授权，暂时无法追踪这个期刊', 'Not allowed; this journal cannot be tracked yet'), '', '!');
          await send('ui:s1Add', { site });
          // 给当前页面补上页面脚本：你已在作者中心时，马上就能记下会话
          await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content/login.js'] }).catch(() => {});
          slim(L('已开始追踪这个期刊', 'Now tracking this journal'), L('登录后打开 Author Center，之后会自动查询；也可以在追踪面板的账号页填写账号。', 'Sign in and open the Author Center and it is checked automatically from then on; you can also add the account on the Accounts tab.'));
        },
        () => {},
      );
    });
    return;
  }
  const sid = Object.keys(SESSION_SITES).find((k) => SESSION_SITES[k].host.test(host));
  if (sid) {
    const { name } = SESSION_SITES[sid];
    const site = L(...SESSION_SITES[sid].site);
    if (s.sessions?.[sid] && s.granted?.[sid]) {
      // AIP 按期刊加：这本期刊还没加进来（连接之前就打开的）就加上；在等你登录的，马上再查
      if (sid === 'aip') {
        const r = await send('ui:aipSite', { url: tab.url, journal: tab.title });
        if (r?.added) return slim(L('已加入这本 AIP 期刊', 'This AIP journal was added'), L('正在查询，结果会出现在稿件列表里。', 'Checking now; results will appear in the manuscript list.'));
        if (r?.checking) return slim(L('正在重新查询这本 AIP 期刊', 'Checking this AIP journal again'), L('确认你已在这个网站登录。', 'Make sure you are signed in on this site.'), 'i');
      }
      // 上次没查成（登录过期或被拦截）：你现在打开了这个网站，马上再查一次
      const st = s.platforms[sid]?.status;
      if (['need-human', 'blocked'].includes(st) && !s.running.includes(sid)) {
        await send('ui:refresh', { id: sid });
        return slim(L(`正在重新查询 ${name}`, `Checking ${name} again`), L(`上次没有查到；确认你已登录 ${site}。`, `The last check failed; make sure you are signed in to ${site}.`), 'i');
      }
      return slim(L(`${name} 已在追踪`, `${name} is being tracked`));
    }
    here(`<div class="card here">
      <div class="here-head"><span class="ico">${ICON.search}</span><div class="grow"><b>${L(`追踪你的 ${name} 稿件`, `Track your ${name} manuscripts`)}</b><div class="small">${L(`借用这个浏览器里的 ${name} 登录，不用填密码`, `Uses your ${name} sign-in in this browser; no password needed`)}</div></div></div>
      <button class="primary" id="hereSession" type="button">${L(`连接 ${name}`, `Connect ${name}`)}</button>
    </div>`);
    $('#hereSession').addEventListener('click', () => {
      chrome.permissions.request({ origins: [PERMISSION[sid]] }).then(
        async (ok) => {
          if (!ok) return slim(L(`未授权，暂时无法追踪 ${name}`, `Not allowed; ${name} cannot be tracked yet`), '', '!');
          const r = await send('ui:session', { id: sid, connect: true, url: tab.url, journal: tab.title });
          slim(L(`已连接 ${name}`, `${name} connected`), r?.checking ? L('正在查询，结果会出现在稿件列表里。', 'Checking now; results will appear in the manuscript list.') : L(`登录 ${site} 后会自动开始查询。`, `Checking starts once you sign in at ${site}.`));
        },
        () => {},
      );
    });
    return;
  }
  if (NATIVE_HOSTS.test(host)) {
    // 已有专门支持，连上就会自动更新；要填账号、还没填的，指到账号页
    const need = ACCOUNT_HOSTS.find(([re]) => re.test(host));
    if (need && !s.creds.creds[need[1]]) {
      const fam = familyById(need[2]);
      here(`<div class="card here">
        <div class="here-head"><span class="ico">${ICON.search}</span><div class="grow"><b>${L(`追踪这个网站上的稿件`, `Track your manuscripts on this site`)}</b><div class="small">${L(`在追踪面板「${esc(fam.name)}」卡里填写${esc(need[3][0])}，之后自动查询。`, `Add your ${esc(need[3][1])} on the ${esc(fam.name)} card in the dashboard; it is checked automatically from then on.`)}</div></div></div>
        <button class="primary" type="button" data-panel="#accounts/${fam.id}">${L('去填写', 'Add it')}</button>
      </div>`);
    }
    return;
  }

  const parse = (html, url = tab.url) => scanPage(new DOMParser().parseFromString(html || '', 'text/html'), url);
  let frames;
  try {
    // 所有同源框架都读：Editorial Manager 的稿件菜单在 iframe 里
    const res = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: () => ({ html: document.documentElement.outerHTML, url: location.href }) });
    const origin = new URL(tab.url).origin;
    frames = res.map((r) => r.result).filter((r) => r?.url && /^https?:/.test(r.url) && new URL(r.url).origin === origin);
  } catch {
    return; // 浏览器自带页面、扩展商店等不允许读取
  }
  if (!frames.length) return;
  const scans = frames.map((f) => ({ ...parse(f.html, f.url), url: f.url }));
  const scan = scans[0]; // 最外层页面：期刊名取它的
  let rows = uniqueRows(scans.flatMap((x) => x.rows));
  const folderList = scans.flatMap((x) => x.folders);
  if (!rows.length && folderList.length) {
    // 文件夹菜单页：在页面里打开各个稿件文件夹（同源请求，用的是你当前的登录）
    const pages = await readTab(tab.id, (urls) => Promise.all(urls.map((u) => fetch(u, { credentials: 'include' }).then((r) => r.text(), () => ''))), [folderList.map((f) => f.url)]).catch(() => []);
    rows = uniqueRows((pages || []).flatMap((h, i) => parse(h, folderList[i].url).rows));
  }
  const tracked = s.web.find((w) => w.site === siteOf(tab.url));
  if (!rows.length) {
    // Editorial Manager：多半是还没进作者主菜单，或者还没有已提交的稿件
    if (isEditorialManager(tab.url) && !tracked)
      return slim(L('本页没有认出稿件列表', 'No manuscript list found on this page'), L('在 Editorial Manager 登录后打开作者主菜单（Author Main Menu），有已提交的稿件时再点扩展图标。', 'Sign in to Editorial Manager and open the Author Main Menu, then click the extension icon once you have a submitted manuscript.'), 'i');
    // 已知暂不支持的投稿系统（又不是你已经在追踪的网站）：说清楚，免得以为是没识别对。
    // 邮件里只带网站首页；期刊名请用户自己填（页面上猜出来的可能是稿件标题）
    const known = !s.web.some((w) => w.site === siteOf(tab.url)) && UNSUPPORTED_SITES.find((x) => x.host.test(host));
    if (known) {
      const site = new URL(tab.url).origin;
      const [gh, mail] = [esc(requestIssue({ site })), esc(requestMail({ site }))];
      slim(L(`暂不支持 ${esc(known.name)} 的投稿系统`, `${esc(known.name)} submissions are not supported yet`), L(`需要追踪这里的稿件？<a href="${gh}" target="_blank">在 GitHub 提需求</a>或<a href="${mail}">发邮件</a>告诉我们`, `Need to track manuscripts here? <a href="${gh}" target="_blank">Request it on GitHub</a> or <a href="${mail}">email us</a>`), 'i');
    }
    return;
  }

  const folders = folderList.map((f) => f.url);
  if (tracked) {
    // 已在追踪：顺手用当前页面更新
    await send('ui:webAdd', { url: tab.url, rows, folders });
    grantPattern = originPattern(tab.url);
    const grant = tracked.granted ? '' : ` · <a href="#" id="hereGrant">${L('允许后台更新', 'Allow background updates')}</a>`;
    return slim(L(`正在追踪「${esc(tracked.journal)}」`, `Tracking ${esc(tracked.journal)}`), L(`已根据本页更新 ${rows.length} 篇稿件`, `Updated ${rows.length} manuscript${rows.length === 1 ? '' : 's'} from this page`) + grant);
  }
  // Editorial Manager 上的期刊：选它属于哪家出版社（从页面上指向出版社网站的链接认出来的为默认，认不出就是「其他出版社」）
  const em = isEditorialManager(tab.url);
  const emFamily = em ? publisherOfPage((frames.find((f) => f.url === tab.url) || frames[0]).html) || 'other-publishers' : null;
  here(`<div class="card here">
    <div class="here-head"><span class="ico">${ICON.search}</span><div class="grow"><b>${L(`本页识别到 ${rows.length} 篇稿件`, `${rows.length} manuscript${rows.length === 1 ? '' : 's'} found on this page`)}</b><div class="small">${L('追踪后，状态有变化会出现在这里并通知你', 'Once tracked, status changes appear here and you are notified')}</div></div></div>
    <label>${L('期刊名称', 'Journal name')}<input id="hereJournal" maxlength="120" value="${esc(scan.journal)}"></label>
    ${em ? `<label>${L('出版社', 'Publisher')}<select id="hereFamily">${EM_FAMILIES.map((id) => `<option value="${id}"${id === emFamily ? ' selected' : ''}>${esc(familyById(id).name)}</option>`).join('')}</select></label>` : ''}
    <button class="primary" id="hereAdd" type="button">${L('追踪这些稿件', 'Track these manuscripts')}</button>
    <div class="small faint">${L('无需密码，借用你在这个网站的登录。状态以投稿网站为准。', 'No password needed; it uses your sign-in on this site. The site itself is authoritative.')}</div>
  </div>`);
  $('#hereAdd').addEventListener('click', () => {
    const journal = $('#hereJournal').value.trim();
    send('ui:webAdd', { url: tab.url, journal, rows, folders, family: em ? $('#hereFamily').value : undefined });
    // 后台更新要能访问这个网站：权限请求必须在点击的同一时刻发起
    const name = esc(journal || scan.journal);
    const started = L(`已开始追踪「${name}」`, `Now tracking ${name}`);
    chrome.permissions.request({ origins: [originPattern(tab.url)] }).then(
      (ok) => slim(started, ok ? L('之后会在后台自动更新。', 'It will be updated in the background.') : L('未授权访问该网站：仅在你打开此页面并点击扩展图标时更新。', 'Site access not allowed: it is updated only when you open this page and click the extension icon.')),
      () => slim(started, L('仅在你打开此页面并点击扩展图标时更新。', 'It is updated only when you open this page and click the extension icon.')),
    );
  });
  $('#hereJournal').addEventListener('keydown', (e) => e.key === 'Enter' && $('#hereAdd').click());
}

let grantPattern = null; // 「允许后台更新」要请求的网站

// Editorial Manager 期刊能归到的出版社
const EM_FAMILIES = ['elsevier', 'springer-nature', 'other-publishers'];
// 要填账号的平台：网站 → [账号 id, 所在的卡, 账号的叫法（中、英）]
const ACCOUNT_HOSTS = [
  [/^(ifac-sms\.org|ifac\.papercept\.net)$/i, 'paperplaza', 'societies', ['PaperPlaza 账号', 'PaperPlaza account']],
  [/^css\.paperplaza\.net$/i, 'css', 'ieee', ['IEEE CSS 的 PaperCept 账号', 'IEEE CSS PaperCept account']],
  [/^ras\.papercept\.net$/i, 'ras', 'ieee', ['IEEE RAS 的 PaperCept 账号', 'IEEE RAS PaperCept account']],
];

function elsevierHere(s, url) {
  const id = UUID.exec(url)?.[0]?.toLowerCase();
  if (!id) return;
  if (s.elsevierIds.some((x) => id.startsWith(x.replace('…', '')))) return slim(L('这篇 Elsevier 稿件已在追踪', 'This Elsevier manuscript is being tracked'));
  here(`<div class="card here">
    <div class="here-head"><span class="ico">${ICON.search}</span><div class="grow"><b>${L('这是一篇 Elsevier 稿件的追踪页', 'This is an Elsevier manuscript tracking page')}</b><div class="small">${L('追踪后会定期查询审稿进度，不需要登录', 'Once tracked, review progress is checked regularly; no sign-in needed')}</div></div></div>
    <button class="primary" id="hereAdd" type="button">${L('追踪这篇稿件', 'Track this manuscript')}</button>
  </div>`);
  $('#hereAdd').addEventListener('click', async () => {
    await send('ui:setElsevier', { text: url, append: true });
    slim(L('已开始追踪这篇 Elsevier 稿件', 'Now tracking this Elsevier manuscript'), L('正在查询，结果将显示在下方。', 'Checking; results will appear below.'));
  });
}

$('#here').addEventListener('click', (e) => {
  if (e.target.id !== 'hereGrant') return;
  e.preventDefault();
  chrome.permissions.request({ origins: [grantPattern] }).then((ok) => ok && slim(L('已允许后台更新', 'Background updates allowed'), L('该网站的稿件将在后台自动更新。', 'Manuscripts on this site will be updated in the background.')), () => {});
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
    return openPanel(p.dataset.panel).then(() => window.close());
  }
  const w = e.target.closest('[data-window]');
  if (w) return send('ui:focusWindow', { windowId: Number(w.dataset.window) }).then(() => window.close());
  const row = e.target.closest('.ms[data-key]');
  if (row) openPanel(`#ms=${encodeURIComponent(row.dataset.key)}`).then(() => window.close());
});

let timer;
chrome.storage.onChanged.addListener((changes) => {
  if (onlyLogs(changes)) return; // 运行日志不影响弹窗的内容，见追踪面板里的说明
  clearTimeout(timer);
  timer = setTimeout(render, 300);
});

render().then(() => {
  // 入场动画只在打开时播放一次；之后内容更新时卡片不再重新浮现
  setTimeout(() => document.documentElement.classList.add('settled'), 700);
  setTimeout(() => send('ui:markSeen'), 2500);
});
send('ui:state').then((s) => s && detectHere(s)).catch(() => {});

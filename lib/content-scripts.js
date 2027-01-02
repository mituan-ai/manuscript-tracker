// 按已授予的主机权限注册页面脚本，给已打开的页面补注入并同步记账号开关。
import { hotcrpPage } from './hotcrp.js';
import { backgroundAllowed, ELSEVIER_CN, FRONTIERS, SITE_PERMISSION, SESSION_SITES, LOGIN_PERMISSION, platformOrigins, pxpSite, PXP_SITE, pxpNeedsGrant, pxpPattern, ORCID_PERMISSION, SIAM_PERMISSION, MSUBMIT_PERMISSION, ivyspringJournal } from './hosts.js';
import { originPattern } from '../adapters/web.js';
import { classicJournalX, journalXRoot } from './journalx.js';
import { qinyunPage } from './qinyun.js';
import { ojs2Route, ojsBase, ojsPage } from './ojs.js';
import { isJournalX } from './scan.js';
import { EM_CLASSIC } from './em-login.js';
import { isReviewerHub } from './reviews.js';
import { isSubmitUrl } from './em-match.js';
import { sleep } from './http.js';
import { getPlatformState, log } from './store.js';
import { isWorkerTab } from './worker.js';
import { B } from './i18n.js';
import { clearCaptures } from './login-capture.js';

/** 安装或更新后，给已经打开的平台页面补上页面脚本：你已登录的 ScholarOne 页面可以马上提供会话令牌。 */
const STATIC_MATCHES = chrome.runtime.getManifest().content_scripts.flatMap((c) => c.matches);

export function injectInto(tabId) {
  // 页面脚本自带防重复；休眠中的标签页注入会一直挂起，所以限时
  const run = chrome.scripting.executeScript({ target: { tabId }, files: ['content/login.js'] }).catch(() => {});
  return Promise.race([run, sleep(5000)]);
}

export async function injectIntoOpenTabs() {
  const tabs = await chrome.tabs.query({ url: STATIC_MATCHES });
  await Promise.all(tabs.filter((t) => !t.discarded && !t.frozen).map((t) => injectInto(t.id)));
}

// 休眠的标签页等你切回去时再补
export async function injectOnActivation({ tabId }) {
  const tabs = await chrome.tabs.query({ url: STATIC_MATCHES });
  if (tabs.some(t => t.id === tabId) && !isWorkerTab(tabId)) injectInto(tabId);
}

/** 动态注册的页面脚本：matches 为空时注销。排成一队，免得同时注册同一个 id 报错。 */
let scriptChain = Promise.resolve();
function syncScript(def, { background = false } = {}) {
  const run = async () => {
    for (const retry of [false, true]) {
      try {
        const [cur] = await chrome.scripting.getRegisteredContentScripts({ ids: [def.id] });
        if (!def.matches.length) return cur && await chrome.scripting.unregisterContentScripts({ ids: [def.id] });
        return await (cur ? chrome.scripting.updateContentScripts([def]) : chrome.scripting.registerContentScripts([def]));
      } catch (e) {
        // 在队列内重试一次，避免旧配置覆盖后来的权限变更。
        if (!retry) { await sleep(300); continue; }
        if (!background) throw e; // 手动操作和备份恢复需要向界面报告失败
        await log(B('页面脚本', 'Content script'), `${def.id}: ${e?.message || e}`, 'warn');
      }
    }
  };
  return (scriptChain = scriptChain.then(run, run));
}

// 安装、启动和权限事件没有调用方接收错误。单个脚本注册失败时，继续其余注册和调度。
export async function syncScriptsOnEvent({ origins = [] } = {}) {
  await syncWebScripts({ background: true });
  await syncLoginScripts({ background: true });
  await syncElsevierCN({ background: true, inject: origins.includes(SITE_PERMISSION.elsevierCN) });
}

// Vue 从查询页跳到结果页时不重新加载文档，脚本要从入口开始观察。
async function syncElsevierCN(options) {
  const allowed = await chrome.permissions.contains({ origins: [SITE_PERMISSION.elsevierCN] });
  const matches = allowed ? [ELSEVIER_CN + '*'] : [];
  const js = ['content/elsevier-cn.js'];
  await syncScript({ id: 'elsevier-cn', matches, js, runAt: 'document_idle' }, options);
  if (!allowed || !options?.inject) return;
  for (const tab of await chrome.tabs.query({ url: matches })) {
    if (!tab.discarded && !tab.frozen)
      chrome.scripting.executeScript({ target: { tabId: tab.id }, files: js }).catch(() => {});
  }
}

export async function granted(patterns) {
  const allowed = await Promise.all(patterns.map(o => chrome.permissions.contains({ origins: [o] })));
  return patterns.filter((_, i) => allowed[i]);
}

/** 你添加的网站：允许后台更新的，注入识别脚本。 */
export async function syncWebScripts(options) {
  const pages = Object.values((await getPlatformState('web')).pages || {}).filter(p => backgroundAllowed(p.url));
  // GEMS 同一页可能有多种身份，不能用只含表格的页面快照更新。
  const matches = await granted([...new Set(pages.filter((p) => !pxpSite(p.url) && !isSubmitUrl(p.url) && !ivyspringJournal(p.url) && !isReviewerHub(p.url)
    && !isJournalX(p.url) && !qinyunPage(p.url) && !hotcrpPage(p)).map((p) => originPattern(p.url)))]);
  await syncScript({ id: 'web-capture', matches, js: ['content/capture.js'], runAt: 'document_idle', allFrames: true }, options);
  const classic = matches.filter((o) => o === EM_CLASSIC + '/*');
  await syncScript({ id: 'em-login', matches: classic, js: ['content/login.js'], runAt: 'document_idle', allFrames: true }, options);
  const journals = pages.filter(classicJournalX);
  const allowed = await granted([...new Set(journals.map((p) => originPattern(p.url)))]);
  const journalX = journals.filter((p) => allowed.includes(originPattern(p.url)))
    .flatMap((p) => ['authorLogOn.action', 'Login.action', 'author/Author.action'].map((path) => journalXRoot(p.site) + '/' + path + '*'));
  await syncScript({ id: 'journalx-login', matches: journalX, js: ['content/login.js'], runAt: 'document_idle' }, options);
  const ojs = pages.filter((p) => ojsPage(p) && matches.includes(originPattern(p.url)))
    .flatMap((p) => ojs2Route(new URL(p.url))?.match ||
      ['login', 'dashboard', 'submissions'].map((path) => ojsBase(p.site) + '/' + path + '*'));
  await syncScript({ id: 'ojs-login', matches: [...new Set(ojs)], js: ['content/ojs.js'], runAt: 'document_idle' }, options);
}

// eJournalPress 只给已授权的期刊注入。SIAM 和 msubmit 的通配权限来自清单，其他站点逐个申请。
export async function syncLoginScripts(options) {
  const { sites } = await getPlatformState('aip');
  const journals = Object.keys(sites || {}).filter((site) => PXP_SITE.test(site) && pxpNeedsGrant(site)).map(pxpPattern);
  const sameSite = ['nestor', 'easychair', 'editorialsystem', 'dove', 'peerj', 'optica', 'ijs', 'manuscriptmanager', 'scholastica', 'imrpress', 'researchsquare', 'insticc', 'inderscience', 'science'];
  const matches = await granted([...new Set([...Object.values(LOGIN_PERMISSION), ...sameSite.flatMap(platformOrigins),
    ORCID_PERMISSION, SIAM_PERMISSION, MSUBMIT_PERMISSION, ...journals])]);
  await syncScript({ id: 'login-extra', matches, js: ['content/login.js'], runAt: 'document_idle' }, options);
  // 只有登录页能看到密码被拒的响应，在网站保存 fetch 引用前开始监听。
  await syncScript({ id: 'science-response', matches: matches.includes(SITE_PERMISSION.science) ? [SITE_PERMISSION.science.slice(0, -1) + 'scc/*'] : [],
    js: [SESSION_SITES.science.loginObserver], world: 'MAIN', runAt: 'document_start' }, options);
  const oaePages = await granted([SITE_PERMISSION.oae]);
  await syncScript({ id: 'oae-response', matches: oaePages.flatMap((o) => ['author_manuscript', 'co_authored_manscripts'].map((path) => o.slice(0, -1) + path)),
    js: ['content/oae.js'], world: 'MAIN', runAt: 'document_start' }, options);
  const logins = Object.keys(FRONTIERS).map((id) => LOGIN_PERMISSION[id]).filter((o) => matches.includes(o));
  await syncScript({ id: 'frontiers-response', matches: logins.map((o) => o.slice(0, -1) + 'people/login*'),
    js: [SESSION_SITES.frontiers.loginObserver], world: 'MAIN', runAt: 'document_start' }, options);
}

export async function syncCapture(enabled) {
  if (!enabled) await clearCaptures();
  const [dynamic] = await chrome.scripting.getRegisteredContentScripts({ ids: ['login-extra'] });
  const tabs = await chrome.tabs.query({ url: [...STATIC_MATCHES, ...(dynamic?.matches || [])] });
  for (const tab of tabs) chrome.tabs.sendMessage(tab.id, { type: 'tracker:captureSetting', enabled }).catch(() => {});
}

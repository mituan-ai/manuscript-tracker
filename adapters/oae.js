import { requireAccess, SESSION_SITES } from '../lib/hosts.js';
import { openWorker, navigateWorker, waitWorker, closeWorker } from '../lib/worker.js';
import { needHuman, parseError } from '../lib/errors.js';
import { parseDate } from '../lib/normalize.js';
import { B } from '../lib/i18n.js';

const home = 'https://www.oaecenter.com';
const main = home + '/author_manuscript';
const co = home + '/co_authored_manscripts';
const invalid = () => parseError(B('无法读取完整的 OAE 稿件列表', 'Could not read the complete OAE manuscript list'));
const login = () => needHuman(B('请在网页上登录 OAE 后点扩展图标', 'Sign in to OAE on the website, then click the extension icon'));

// 在工作页取走一次响应。翻页交给 Element UI，沿用网站自己的请求头。
function readPage(url) {
  if (location.origin + location.pathname !== url) return null;
  const data = window.__trackerOae;
  if (!data) return null;
  if (data.code === 200 && data.page * data.page_size < data.total) {
    const next = document.querySelector('.el-pagination .btn-next:not([disabled])');
    if (!next) return null;
    delete window.__trackerOae;
    next.click();
  }
  return data;
}

const clean = (v) => typeof v === 'string' ? v.trim() : '';
async function list(w, url) {
  const items = [], seen = new Set();
  let total;
  for (let n = 1; ; n++) {
    const data = await waitWorker(w, async (_, tab) => {
      if (tab.status !== 'complete') return;
      if (/^https:\/\/www\.oaecenter\.com\/index(?:[/?#]|$)/.test(tab.url)) throw login();
      if (!tab.url?.startsWith(url)) return;
      const [frame] = await chrome.scripting.executeScript({ target: { tabId: w.tabId }, world: 'MAIN', func: readPage, args: [url] });
      return frame?.result;
    }, 30000, invalid);
    if (data.code === 401 || data.code === 403) throw login();
    const { page, page_size: size, rows } = data;
    total ??= data.total;
    if (data.code !== 200 || page !== n || !Number.isSafeInteger(total) || total < 0 || total !== data.total ||
        !Number.isSafeInteger(size) || size <= 0 || !Array.isArray(rows) || rows.length !== Math.min(size, total - seen.size)) throw invalid();
    for (const row of rows) {
      const id = row.id, manuscriptId = clean(row.serial_id), status = clean(row.status);
      if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) throw invalid();
      seen.add(id);
      if (!manuscriptId && /^Uncompleted( Manuscript)?$/i.test(status)) continue;
      const title = clean(row.title), venue = clean(row.venue);
      if (!manuscriptId || !status || !title || !venue) throw invalid();
      items.push({
        platform: 'oae', key: 'oae:' + id, manuscriptId, title, venue, status,
        submittedAt: parseDate(row.submission_at || null), updatedAt: parseDate(row.updated_at || row.operated_at || null),
        url: home + '/author_manuscript_view?mid=' + id,
      });
    }
    if (seen.size === total) return items;
  }
}

export default {
  id: 'oae', label: SESSION_SITES.oae.name, openUrl: main,
  async enabled(ctx) {
    return !!(await ctx.getState()).connected;
  },
  async run(ctx) {
    await requireAccess('oae', B('请允许访问 OAE', 'Allow access to OAE'));
    const w = await openWorker({ platform: 'oae', label: this.label, url: main + '#tracker-oae' });
    w.alive = ctx.alive;
    try {
      const items = await list(w, main);
      await navigateWorker(w, co + '#tracker-oae');
      // 跨列表同稿由后台 snapshot 统一按更新时间去重并检查状态冲突。
      return { items: items.concat(await list(w, co)) };
    } finally {
      await closeWorker(w);
    }
  },
};

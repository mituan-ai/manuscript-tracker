// 中华医学会杂志社作者中心。ids 只留在作者页，跨刊列表按页补全状态名。
import { YIIGLE, yiigleJournal, requireAccess, SESSION_SITES, SITE_PERMISSION } from '../lib/hosts.js';
import { readDashboardTab } from '../lib/worker.js';
import { needHuman, parseError } from '../lib/errors.js';
import { parseDate } from '../lib/normalize.js';
import { B } from '../lib/i18n.js';

const invalid = B('无法读全中华系列杂志稿件列表', 'Could not read all CMA submissions');
const expired = () => needHuman(B('请在网页上登录中华医学会杂志社作者中心，打开「我的稿件」', 'Sign in to the CMA author center and open My Manuscripts'));
const home = (journal, node = 2) => YIIGLE + (journal ? '/myManuscript/' + encodeURIComponent(journal) + '/a' + node : '/');

// 在作者中心的隔离环境运行，不引用模块变量。
async function readPage(journal, probe) {
  if (location.origin !== 'https://author.medpress.yiigle.com' || !location.pathname.startsWith('/myManuscript/' + journal + '/')) return null;
  const ids = sessionStorage.getItem('ids');
  if (!ids) return { kind: 'waiting' };
  const headers = { ids, 'j-id': journal, 'j-ids': '', 'X-Requested-With': 'XMLHttpRequest' };
  const login = { kind: 'login' };
  const unavailable = Symbol();
  async function api(path, body, optional = false) {
    const res = await fetch(location.origin + '/we-api/contributing-article/article/' + path, {
      redirect: 'manual', signal: AbortSignal.timeout(15000), headers,
      ...(body && { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    if (res.type === 'opaqueredirect' || [307, 401, 403].includes(res.status)) throw login;
    if (optional && [400, 404, 405].includes(res.status)) return unavailable;
    const json = res.ok && await res.json();
    if (json?.status === 401 || json?.status === 403) throw login;
    // 空账号的五栏菜单没有「我参与的」，请求第 7 栏却会返回 HTTP 200、业务码 -1。
    // 只在菜单各栏均为零且统计也为空时确认该栏不适用。
    if (optional && json?.status === -1 && !rows.length && !location.pathname.endsWith('/a7')) {
      const emptyMenu = [...document.querySelectorAll('.el-menu--inline')].some(menu =>
        menu.innerText.replace(/\s/g, '') === '已提交(0)待修改(0)草稿(0)已发表(0)已退稿(0)');
      if (emptyMenu) {
        const counts = await api('nodes');
        if (Array.isArray(counts) && !counts.length) return unavailable;
      }
    }
    if (json?.status !== 0) throw new Error('Invalid response');
    return json.data;
  }
  async function names(path, values) {
    if (!values.length) return [];
    try {
      const data = await api(path, values);
      return Array.isArray(data) ? data : [];
    } catch (e) {
      if (e === login) throw e;
      return [];
    }
  }
  async function addStatus(rows, node) {
    const journals = [...new Set(rows.map(r => r.submittedJournalId).filter(v => v != null))];
    const config = await names('status/detail', journals);
    const editing = [];
    for (const row of rows) {
      const cfg = config.find(c => String(c?.journalId) === String(row.submittedJournalId));
      const group = cfg?.statusDetailList?.find(g => g.statusDetailList?.some(s => s.status === row.status));
      if (group?.name) row.statusName = group.name;
      if (node !== 7 && cfg?.useEditorStatus) editing.push(row);
    }
    const states = await names('editing/status', editing.map(r => r.id));
    for (const row of editing) {
      // 前端按稿件 id 发请求，返回项却按 extention（原拼写）匹配。
      const match = states.find(s => s?.id != null && String(s.id) === String(row.extention));
      if (match?.name) row.editorStatusName = match.name;
    }
  }
  const rows = [];
  const failed = { kind: 'failed' };
  try {
    for (const node of probe ? [2] : [0, 2, 3, 4, 5, 7]) {
      let count = 0;
      for (let page = 1; ; page++) {
        const optional = node === 7 && page === 1;
        const data = await api('list/new?nodeType=' + node + '&title=&page=' + page + '&size=20', null, optional);
        if (data === unavailable) break;
        if (!Array.isArray(data?.content) || !Number.isSafeInteger(data.totalElements) ||
            data.number !== page - 1 || typeof data.last !== 'boolean') return failed;
        count += data.content.length;
        if (count > data.totalElements || data.last !== (count === data.totalElements) || (!data.last && !data.content.length)) return failed;
        if (probe) return { kind: 'list' };
        if (node !== 0) {
          if (data.content.some(r => !r?.id || !['string', 'number'].includes(typeof r.id))) return failed;
          await addStatus(data.content, node);
          for (const { id, articleNo, submittedJournalName, titleCn, titleEn, editorStatusName, statusName, submittedTime, modifyTime } of data.content)
            rows.push({ node, id, articleNo, submittedJournalName, titleCn, titleEn, status: editorStatusName || statusName, submittedTime, modifyTime });
        }
        if (data.last) break;
      }
    }
    return { kind: 'list', rows, status: 200 };
  } catch (e) {
    return e === login ? login : failed;
  }
}

async function read(tabId, journal, probe = false) {
  const [frame] = await chrome.scripting.executeScript({ target: { tabId }, func: readPage, args: [journal, probe] });
  return frame?.result;
}

export async function yiigleSignedIn(tab) {
  const journal = yiigleJournal(tab.url);
  return (await read(tab.id, journal, true).catch(() => null))?.kind === 'list';
}

const sections = { 2: '已提交', 3: '待修改', 4: '已发表', 5: '已退稿', 7: '我参与的' };
function submissions(page, journal) {
  if (page.kind === 'login') throw expired();
  if (page.kind !== 'list') throw parseError(invalid);
  const items = new Map();
  const clean = s => typeof s === 'string' ? s.replace(/<[^>]+>/g, '').trim() : '';
  for (const row of page.rows) {
    const key = 'yiigle:' + row.id;
    if (items.has(key)) continue;
    const section = sections[row.node];
    const title = clean(row.titleCn) || clean(row.titleEn);
    if (!title) throw parseError(invalid);
    items.set(key, { key, platform: 'yiigle', title, venue: row.submittedJournalName || '',
      manuscriptId: String(row.articleNo || ''), status: row.status?.trim() || section, section,
      submittedAt: parseDate(row.submittedTime), updatedAt: parseDate(row.modifyTime),
      url: home(journal, row.node) });
  }
  return { items: [...items.values()] };
}

export default {
  id: 'yiigle', label: '中华系列杂志', openUrlFor: st => home(st.journal),
  async enabled(ctx) {
    return !!(await ctx.getState()).connected;
  },
  async run(ctx) {
    await requireAccess('yiigle', B('请允许访问中华医学会杂志社作者中心', 'Allow access to the CMA author center'));
    const { journal } = await ctx.getState();
    if (!journal) throw expired();
    const pages = SESSION_SITES.yiigle.pages;
    const check = async ({ tabId }) => {
      const page = await ctx.request(() => readDashboardTab(tabId, id => read(id, journal), pages, invalid));
      return !page || page.kind === 'waiting' ? null : submissions(page, journal);
    };
    const tabs = await chrome.tabs.query({ url: SITE_PERMISSION.yiigle });
    const available = tabs.filter(t => yiigleJournal(t.url) === journal && t.status === 'complete');
    const tab = available.find(t => t.active) || available[0];
    if (tab) {
      const result = await check({ tabId: tab.id });
      if (result) return result;
    }
    // 没有打开的列表时只借现有会话，不填表、不处理滑块。
    const result = await ctx.signIn({
      url: home(journal), label: '中华系列杂志', opening: B('打开中华系列杂志稿件列表', 'Opening CMA submissions'),
      ready: (_, tab) => yiigleJournal(tab.url) === journal,
      atLogin: tab => tab.status === 'complete' && (!tab.url || tab.url.startsWith(YIIGLE + '/oauth/authorize')),
      timeoutError: expired, check,
    });
    if (!result) throw expired();
    return result;
  },
};

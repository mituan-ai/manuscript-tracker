import { B } from '../lib/i18n.js';
import { qinyunDataUrl } from '../lib/qinyun.js';
import { pagination } from './pages.js';

const invalid = () => new Error(B('未能读取勤云稿件列表', 'Could not read the Qinyun manuscript list'));
const clean = value => String(value ?? '').replace(/<\/?[a-z][^>]*>/gi, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim();

// 两个 jqGrid 的隐藏列不同。数组按本次 colModel 取列，对象直接按同名字段读取。
function manuscript(row, columns, modify) {
  const cells = row.cell ?? row;
  const field = name => clean(cells[Array.isArray(cells) ? columns.indexOf(name) : name]);
  const id = field('real_file_no');
  const status = modify ? '待修改' : field('func_status');
  if (!id || !status) throw invalid();
  return { id, title: field('title'), status, submitted: field('send_time') };
}

export async function readQinyun(ctx, page) {
  const { origin, searchParams } = new URL(page.url);
  const jid = searchParams.get('jid');
  const rows = new Map();
  for (const [name, menu] of [['query', 102], ['modify', 101]]) {
    // 每轮只从列表模板取当前接口参数和列名，不执行页面脚本，也不复用上次的令牌。
    const ui = await ctx.request(`${origin}/ajax/author/${name}_article_list_ui.aspx?my_menu_id=${menu}&jid=${jid}`);
    if (!ui.text.trim() || ui.status === 401 || ui.url === origin + '/' || /<input\b[^>]*\btype=["']?password/i.test(ui.text)) return { rows: null };
    const data = qinyunDataUrl(ui.text, origin, name);
    if (!ui.ok || data?.searchParams.get('jid') !== jid) throw invalid();
    const model = /\bcolModel["']?\s*:\s*\[([^\]]*)\]/.exec(ui.text)?.[1] || '';
    const columns = [...model.matchAll(/\bname["']?\s*:\s*["'](\w+)["']/g)].map(m => m[1]);
    const pages = pagination(invalid);
    for (let n = 1; ; n++) {
      const r = await ctx.request(data.href, { form: { _search: false, nd: Date.now(), rows: 20, page: n, sidx: '', sord: 'asc' } });
      // 过期时接口可能返回 HTTP 200 和空正文。两栏都读完才更新这本刊。
      if (r.status === 401 || /^\s*(?:<|$)/.test(r.text)) return { rows: null };
      let list;
      try { list = JSON.parse(r.text); } catch { throw invalid(); }
      const entries = list?.rows ?? [];
      if (!r.ok || !/^\d+$/.test(list?.records) || !/^\d+$/.test(list.total) || +list.page !== n || !Array.isArray(entries)) throw invalid();
      if (n === 1 && +list.records === 0 && +list.total === 0 && !entries.length) break;
      if (!entries.length || n > +list.total) throw invalid();
      for (const entry of entries) {
        const row = manuscript(entry, columns, name === 'modify');
        pages.add(row.id);
        const existing = rows.get(row.id);
        if (!existing) rows.set(row.id, row);
        else if (name === 'modify') existing.status = row.status;
      }
      if (pages.complete(+list.records) !== (n === +list.total)) throw invalid();
      if (n === +list.total) break;
    }
  }
  return { rows: [...rows.values()] };
}

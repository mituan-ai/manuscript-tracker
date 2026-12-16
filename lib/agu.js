// AGU Advances 的 GEMS 桌面可能同时列出作者、审稿人和编辑任务。
// 每次都从作者区重新找链接，存储和打开稿件只使用固定首页。
import { B } from './i18n.js';
import { sleep } from './http.js';

export const AGU_ORIGIN = 'https://advances-submit.agu.org';
export const AGU_HOME = AGU_ORIGIN + '/cgi-bin/main.plex?form_type=home';
export const isAgu = (url) => URL.canParse(url) && new URL(url).origin === AGU_ORIGIN;

const MAX_FOLDERS = 6;
const MAX_DETAILS = 30;
const formOf = (url) => new URL(url).searchParams.get('form_type');
const unrecognised = () => new Error(B('没有认出 GEMS 作者稿件，请在作者页发送诊断报告', 'Could not read GEMS submissions. Send a diagnostic report from the author page.'));

export async function readAgu(ctx) {
  const open = async (url) => {
    if (url !== AGU_HOME) await sleep(350);
    if (!ctx.alive()) throw new Error(B('查询已取消', 'Check cancelled'));
    const r = await ctx.request(url);
    if (!isAgu(r.url) || r.status === 401) return { login: true };
    // 按最终地址解析（不带 form_type 时按原地址）：跳到编辑工作台等页面时，没有作者区就读不出东西
    const at = formOf(r.url) ? r.url : url;
    const page = await ctx.extract('aguPage', r.text || '<html></html>', at);
    if (page.login) return page;
    if (!r.ok) throw new Error('HTTP ' + r.status);
    // 稿件详情必须还是要打开的那一篇
    const ms = (u) => new URL(u).searchParams.get('ms_id');
    if (formOf(url) === 'view_ms' && (formOf(at) !== 'view_ms' || (ms(r.url) && ms(r.url) !== ms(url)))) throw unrecognised();
    return page;
  };
  const home = await open(AGU_HOME);
  if (home.login) return home;
  if (!home.author) throw unrecognised();
  const details = new Map();
  const rows = new Map();
  const collect = (page) => {
    for (const m of page.manuscripts) details.set(m.msId, m.url);
    // 同一篇在几处都有时逐项合并，空的字段不覆盖已有的
    for (const row of page.rows) rows.set(row.id, { ...rows.get(row.id), ...Object.fromEntries(Object.entries(row).filter(([, v]) => v)) });
  };
  collect(home);
  let truncated = home.folders.length > MAX_FOLDERS || home.truncated;
  for (const url of home.folders.slice(0, MAX_FOLDERS)) {
    const folder = await open(url);
    if (folder.login) return folder;
    // 读不出稿件的文件夹（刚被移空或认不出）跳过，记为未查全；一篇都没读到时最后统一报错
    truncated ||= folder.truncated || (!folder.rows.length && !folder.manuscripts.length);
    collect(folder);
  }
  for (const url of [...details.values()].slice(0, MAX_DETAILS)) {
    const page = await open(url);
    if (page.login) return page;
    const d = page.detail;
    if (page.draft) {
      if (d?.id) rows.delete(d.id); // 表格里先收到的同一篇草稿也去掉
      continue;
    }
    if (!d?.id || !d.status) throw unrecognised();
    // 详情页的状态最新；它没有的字段（标题、日期）保留表格里读到的
    const row = rows.get(d.id) || {};
    rows.set(d.id, { ...row, id: d.id, title: d.title || row.title || '', status: d.status, submitted: d.submitted || row.submitted });
  }
  // 未识别到任何入口时，不能把改版、空桌面或只看到了草稿误报为刷新成功。
  if (!rows.size) throw unrecognised();
  return { rows: [...rows.values()], truncated: truncated || details.size > MAX_DETAILS };
}

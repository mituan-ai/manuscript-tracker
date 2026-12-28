import { L } from './i18n.js';

export const qinyunHint = () => L('请在网页上登录，扩展会自动恢复查询。', 'Sign in on the website to resume automatic checks.');

// 列表是作者中心里的页签，脚本中的相对路径以站点根目录为准。只认这两种本地列表接口。
export function qinyunDataUrl(source, origin, name) {
  const path = /\burl["']?\s*:\s*["'](\/?ajax\/author\/(?:query|modify)_article_list_data\.aspx\?[^"']+)["']/.exec(source)?.[1];
  if (!path) return;
  const u = new URL(path, origin);
  if (u.pathname === `/ajax/author/${name}_article_list_data.aspx` && u.searchParams.get('op_type') === 'list') return u;
}

// 扫描当前页时核对作者菜单或厂商标记。独立打开的 jqGrid 页面只有脚本里带 jid。
// 已连接的期刊和备份只保留作者入口，不保存 psu、guid 和列表的 current_url。
export function qinyunPage(url, doc) {
  const route = /^https:\/\/[^/?#]+\/(?:mainx|ajax\/author\/(query|modify)_article_list_ui)\.aspx(?:[?#]|$)/.exec(url);
  if (!route || doc?.querySelector('input[type=password]')) return;
  const u = new URL(url);
  let jid = u.searchParams.get('jid');
  const list = route[1];
  if (!list) {
    if (u.searchParams.get('login_flag') !== 'author') return;
    if (doc && !doc.querySelector('[href*="ajax/author/query_article_list_ui.aspx"], [onclick*="ajax/author/query_article_list_ui.aspx"], #Menu_query_article_list_ui')
        && !/北京勤云科技|技术支持\s*[：:]?\s*勤云/.test(doc.body?.textContent)) return;
  } else if (doc) {
    const script = Array.from(doc.querySelectorAll('script'), s => s.textContent).join('\n');
    const code = qinyunDataUrl(script, u.origin, list)?.searchParams.get('jid');
    if (jid && jid !== code) return;
    jid = code;
  }
  if (!/^[\w-]{1,64}$/.test(jid || '')) return;
  return { site: u.host + '/' + jid, jid, home: u.origin + '/mainx.aspx?jid=' + jid + '&login_flag=author',
    login: u.origin + '/' + jid + '/author/login' };
}

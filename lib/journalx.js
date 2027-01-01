// JournalX3 有的装在域名根下，有的装在 /webm 等目录。只从已知页面取目录，保留大小写。
export function journalX3Page(u) {
  if (u.protocol !== 'https:') return;
  const path = /^((?:\/[\w.-]+)*)\/userInfo\/(?:common\/userMain|author\/(?:drafts|newManus|newManuDismisseds|newManuRejects|manuscriptRejectEdits|manuscriptPublishs|handlingManus|manuscriptDetailsView))$/.exec(u.pathname);
  if (!path) return;
  const root = u.origin + path[1];
  return { prefix: path[1], root, home: root + '/userInfo/common/userMain' };
}

// 已连接的网站只保存工作桌面地址。
export const journalX3Desktop = page => !!page?.url && URL.canParse(page.url) && journalX3Page(new URL(page.url))?.home === page.url;

// 经典版按安装目录分刊，保留大小写和 www。HTTPS 沿用旧键，HTTP 保留协议，避免共用账号。
export function journalXSite(url) {
  const match = /^(https?):\/\/([a-z0-9.-]+\/[Jj]ournalx_[\w-]+)\/(?:author\/Author(?:!\w+)?|authorLogOn|Login)\.action(?:[;?#]|$)/.exec(url);
  if (match) return match[1] === 'http' ? 'http://' + match[2] : match[2];
}
export const journalXRoot = (site) => site.startsWith('http://') ? site : 'https://' + site;
export const journalXHome = (site) => journalXRoot(site) + '/author/Author.action';
export const journalXLogin = (site) => journalXRoot(site) + '/authorLogOn.action';
export const classicJournalX = (page) => !!page?.site && page.site === journalXSite(page.url) && page.url === journalXHome(page.site);
export const journalXAccount = (id) => /^journalx:(?:http:\/\/)?[a-z0-9.-]+\/[Jj]ournalx_[\w-]+$/.test(id);
export const journalXLabel = (key) => key.replace(/^(journalx:)?http:\/\//, '$1');

// 经典版可能在路径里带 ;jsessionid。跳到其他页面时也不要记录编号、邮箱或长令牌。
export function journalXDiagnosticPath(path) {
  return path.split(/[?#]/, 1)[0].replace(/;[^/]*/g, '').replace(/[^/]+/g, part =>
    /^(?:[Jj]ournalx_[\w-]{1,64}|Author!\w{1,24}\.action|[a-zA-Z._-]{1,24})$/.test(part) ? part : '…');
}

// 三个修改列表的实测页标题都是“需要修改稿件”，三个校样列表都是“看校样稿件”。
// 退稿、驳回重投、未入库退稿归入本次投稿被拒。最新投稿和编辑部处理中优先看本刊状态。
export const classicFolders = {
  submited: '', disposing: '',
  revise: '需要修改', reviseFinish: '需要修改', reviseUnFinish: '需要修改',
  proof: '看校样', proofFinish: '看校样', proofUnFinish: '看校样',
  accepted: '已经录用', reject: '经审理后退稿', disallow: '驳回重投', webmanureject: '未入库退稿',
};

// 桌面链接和备份里的稿件链接只认本刊已知的文件夹，不从查询参数取文件夹名。
export function journalXFolder(site, url) {
  if (!site || journalXSite(url) !== site) return false;
  const name = /^\/author\/Author!(\w+)\.action$/.exec(url.slice(journalXRoot(site).length))?.[1];
  return Object.hasOwn(classicFolders, name);
}

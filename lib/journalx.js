// 经典版按安装目录分刊，保留大小写和 www。密码只给本刊的作者登录页。
export const journalXSite = (url) => /^https:\/\/([a-z0-9.-]+\/[Jj]ournalx_[\w-]+)\/(?:author\/Author(?:!\w+)?|authorLogOn|Login)\.action(?:[;?#]|$)/.exec(url)?.[1];
export const journalXHome = (site) => 'https://' + site + '/author/Author.action';
export const classicJournalX = (page) => !!page?.site && page.site === journalXSite(page.url) && page.url === journalXHome(page.site);
export const journalXAccount = (id) => /^journalx:[a-z0-9.-]+\/[Jj]ournalx_[\w-]+$/.test(id);

// 三个修改列表的实测页标题都是“需要修改稿件”，三个校样列表都是“看校样稿件”。
// 退稿、驳回重投、未入库退稿归入本次投稿被拒。最新投稿和编辑部处理中优先看本刊状态。
export const classicFolders = {
  submited: '', disposing: '',
  revise: '需要修改', reviseFinish: '需要修改', reviseUnFinish: '需要修改',
  proof: '看校样', proofFinish: '看校样', proofUnFinish: '看校样',
  accepted: '已经录用', reject: '经审理后退稿', disallow: '驳回重投', webmanureject: '未入库退稿',
};

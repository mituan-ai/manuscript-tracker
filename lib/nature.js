// Nature 跨刊账户总页只用于发现期刊，稿件仍由 eJournalPress 适配器从各刊主页查询。
export const NATURE_SPD = 'https://mts-spd.nature.com/apps/spd.plex';
export const isNatureSpd = (url) => url?.split(/[?#]/, 1)[0] === NATURE_SPD;

/** 在当前标签页的顶层执行。注入前可能发生跳转，所以在这里再核对一次页面。 */
export function readNatureSites(expected) {
  if (location.href.split(/[?#]/, 1)[0] !== expected || !document.querySelector('a.logoff[href]') ||
      document.querySelector('input[type=password]')) return [];
  const sites = new Set();
  // Review(s) 也有同样的列表结构。只看 Manuscript(s) 区稿号的链接，不传回带会话参数的原网址。
  for (const list of document.querySelectorAll('h3.sub-heading + ul.manuscript')) {
    if (!/^Manuscripts?\b/i.test(list.previousElementSibling.textContent.trim())) continue;
    for (const a of list.querySelectorAll('dl.manuscript-details dd.manuscript-no a[href]')) {
      const href = a.getAttribute('href');
      if (!/^https:\/\//i.test(href) || !URL.canParse(href)) continue;
      const u = new URL(href);
      if (u.protocol !== 'https:' || u.port || u.username || u.password || u.pathname !== '/cgi-bin/main.plex' ||
          !/^mts-[a-z0-9-]{0,58}[a-z0-9]\.nature\.com$/.test(u.hostname) || u.hostname === 'mts-spd.nature.com' ||
          u.searchParams.getAll('form_type').includes('logout')) continue;
      sites.add(u.hostname);
    }
  }
  return [...sites];
}

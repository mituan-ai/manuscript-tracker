// 同一主机可按目录安装多个会议。保留根目录末尾的 /，与通用网站键区分。
export function hotcrpSite(url) {
  if (!URL.canParse(url)) return null;
  const u = new URL(url);
  return u.protocol === 'https:' && !u.port && /^[a-z0-9.-]+$/.test(u.host) &&
    /^\/(?:[\w.-]+\/)*$/.test(u.pathname) && url === u.origin + u.pathname ? u.host + u.pathname : null;
}

export const hotcrpPage = (p) => !!p?.site && p.site === hotcrpSite(p.url);
export const hotcrpAccount = (id) => id.startsWith('hotcrp:') && hotcrpSite('https://' + id.slice(7)) === id.slice(7);

export function hotcrpHome(doc, url) {
  const link = doc.querySelector('#h-site.header-site-home h1 a[href], #h-site.header-site-page a[href]');
  if (!link || ![...doc.querySelectorAll('script:not([src])')].some((s) => /\bhotcrp\.onload\./.test(s.textContent))) return null;
  const href = link.getAttribute('href');
  if (!URL.canParse(href, url)) return null;
  const home = new URL(href, url).href;
  return hotcrpSite(home) && url.startsWith(home) ? { hotcrp: home, journal: link.textContent.trim() } : null;
}

// OJS 一台服务器可以托管多本期刊，保留安装目录、index.php 和区分大小写的期刊路径。
export const AUTHOR = 65536;
export function ojsSite(url) {
  if (!URL.canParse(url)) return null;
  const u = new URL(url);
  if (u.protocol !== 'https:' || u.port || u.username || u.password || !/^[a-z0-9.-]+$/.test(u.hostname)) return null;
  const path = /^((?:\/[\w.-]+)+)\/(?:dashboard\/mySubmissions|submissions(?:\/index)?)\/?$/.exec(u.pathname);
  if (path) return u.host + path[1];
  const route = ojs2Route(u);
  return route?.page === 'author' ? route.site : null;
}

export const ojsPage = (p) => !!p?.site && p.site === ojsSite(p.url);
export const ojsAccount = (id) => typeof id === 'string' && id.startsWith('ojs:') &&
  ojsSite('https://' + id.slice(4) + '/submissions') === id.slice(4);

export function ojsUser(doc) {
  for (const script of doc.querySelectorAll('script:not([src])')) {
    const data = /\bpkp\.currentUser\s*=\s*(\{[^\n]*?\})\s*;/.exec(script.textContent);
    if (!data) continue;
    try { return JSON.parse(data[1]); } catch { return null; }
  }
  return null;
}

// 只向固定地址提交密码，拒绝其他表单、跨刊跳转和需要本人验证的页面。
export function ojsToken(doc, url) {
  const form = doc.querySelector('form#login[method=post]');
  if (!form || new URL(form.getAttribute('action'), url).href !== url + '/signIn' ||
      !form.querySelector('[name=username]') || !form.querySelector('input[type=password][name=password]') ||
      form.querySelector('.g-recaptcha, [name=captcha], altcha-widget, [name=altcha]')) return null;
  return form.querySelector('input[name=csrfToken]')?.getAttribute('value') || null;
}

// 两种路由使用同一个刊键。只保留安装目录和刊代码，不保存 source、排序等参数。
export function ojs2Route(u) {
  const m = /^((?:\/[\w.-]+)*\/index\.php)(?:\/([\w.-]+)\/(author|login|user)(?:\/(index|signIn)(?:\/(active|completed))?)?\/?)?$/.exec(u.pathname);
  if (!m) return null;
  const [, root, code, pathPage, pathOp, pathList] = m;
  const q = u.searchParams;
  const journal = code || q.get('journal');
  if (!journal || !/^[\w.-]+$/.test(journal) || /^\.{1,2}$/.test(journal)) return null;
  const page = pathPage || q.get('page');
  const op = code ? pathOp : q.get('op');
  const list = code ? pathList : q.get('path[]');
  // JEI 的排序链接会重复同一组参数，不能接受前后指向不同刊或角色的链接。
  if (q.getAll('journal').some((v) => v !== journal) || q.getAll('page').some((v) => v !== page) ||
      q.getAll('op').some((v) => v !== op)) return null;
  if (!['author', 'login', 'user'].includes(page) || (op && op !== 'index' && !(page === 'login' && op === 'signIn')) ||
      (list && !['active', 'completed'].includes(list))) return null;
  const base = u.origin + root + (code ? '/' + journal + '/' : '?journal=' + journal + '&page=');
  return { site: u.host + root + '/' + journal, page, author: base + 'author',
    archive: base + (code ? 'author/index/completed' : 'author&op=index&path%5B%5D=completed'),
    login: base + 'login', signIn: base + (code ? 'login/signIn' : 'login&op=signIn'),
    match: u.origin + root + (code ? '/' + journal + '/*' : '*') };
}

export const ojs2Document = (doc) => /^Open Journal Systems 2\./i.test(doc.querySelector('meta[name=generator]')?.getAttribute('content'));

export function ojs2Login(doc, url) {
  const route = ojs2Route(new URL(url));
  const form = doc.querySelector('form#signinForm[method=post]');
  return !!(route && ojs2Document(doc) && form && new URL(form.getAttribute('action'), url).href === route.signIn &&
    form.querySelector('input[name=username]') && form.querySelector('input[type=password][name=password]') &&
    !form.querySelector('.g-recaptcha, .h-captcha, .cf-turnstile, [name*=captcha i], iframe[src*=captcha i]'));
}

// OJS 一台服务器可以托管多本期刊，保留安装目录、index.php 和区分大小写的期刊路径。
export const AUTHOR = 65536;
export function ojsSite(url) {
  if (!URL.canParse(url)) return null;
  const u = new URL(url);
  if (u.protocol !== 'https:' || u.port || u.username || u.password || !/^[a-z0-9.-]+$/.test(u.hostname)) return null;
  const path = /^((?:\/[\w.-]+)+)\/(?:dashboard\/mySubmissions|submissions(?:\/index)?)\/?$/.exec(u.pathname);
  return path ? u.host + path[1] : null;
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

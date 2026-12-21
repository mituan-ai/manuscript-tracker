// 只监听本站登录 PUT 的响应码。页面脚本只收到拒绝信号，不读取正文或令牌。
(() => {
  if (location.origin !== 'https://cts.sciencemag.org' || !/^\/scc\/?$/.test(location.pathname) || window.__trackerScience) return;
  window.__trackerScience = true;
  const login = (method, url) => method?.toUpperCase() === 'PUT' &&
    new URL(url, location.href).href === location.origin + '/scc/api/security/login';
  const check = (r) => {
    if (r.status === 401) document.dispatchEvent(new Event('tracker:science-rejected'));
  };
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    const result = open.apply(this, arguments);
    if (login(method, url)) this.addEventListener('loadend', () => check(this), { once: true });
    return result;
  };
  const fetch = window.fetch;
  window.fetch = function (input, init) {
    const result = fetch.apply(this, arguments);
    if (login(init?.method || input?.method, input?.url || input)) result.then(check).catch(() => {});
    return result;
  };
})();

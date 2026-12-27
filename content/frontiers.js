// 运行在登录页的主环境，早于网站脚本。只读本次登录被拒的错误码，不接触请求正文。
(() => {
  const ssph = location.origin === 'https://www.ssph-journal.org';
  if ((!ssph && location.origin !== 'https://www.frontiersin.org') || !/^\/people\/login\/?$/.test(location.pathname) || window.__trackerFrontiers) return;
  window.__trackerFrontiers = true;
  const endpoint = '/api/onboarding-ui/v1/session/login';
  function login(method, url) {
    if (method?.toUpperCase() !== 'POST') return false;
    const u = new URL(url, location.href);
    return u.origin === location.origin && u.pathname === endpoint;
  }
  function rejected(data) {
    if (data?.Code === 6) document.dispatchEvent(new Event('tracker:frontiers-rejected'));
    if (ssph && data?.Code === 66) document.dispatchEvent(new Event('tracker:ssph-link-account'));
  }

  const fetch = window.fetch;
  window.fetch = function (input, init) {
    const result = fetch.apply(this, arguments);
    if (login(init?.method || input?.method, input?.url || input)) {
      result.then((r) => r.status === 412 && r.clone().json().then(rejected)).catch(() => {});
    }
    return result;
  };

  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    const result = open.apply(this, arguments);
    if (login(method, url)) this.addEventListener('loadend', () => {
      if (this.status !== 412) return;
      try { rejected(this.responseType === 'json' ? this.response : JSON.parse(this.responseText)); } catch {}
    }, { once: true });
    return result;
  };
})();

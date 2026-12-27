// 仅在扩展工作页借用 MESAS 自己的请求。签名、令牌和作者资料均不传给后台。
(() => {
  if (location.origin !== 'https://www.oaecenter.com' || location.hash !== '#tracker-oae') return;
  const co = location.pathname === '/co_authored_manscripts';
  const path = co ? '/manuscript/manage/co_authored/index' : '/manuscript/manage';
  function matches(url) {
    const u = new URL(url, location.href);
    return u.origin === 'https://api.oaecenter.com' && u.pathname === path &&
      (co || u.searchParams.get('tag') === 'TAG_ONE') && !u.searchParams.get('title') && !u.searchParams.get('serial_id');
  }
  function receive(status, body) {
    let code = status;
    try {
      const json = typeof body === 'string' ? JSON.parse(body) : body;
      if (status === 200) code = json.code;
      if (code === 200) {
        const { page, page_size, total, list } = co ? json.data : json.data.list;
        const rows = list.map(({ id, title, serial_id, journal, status, submission_at, updated_at, operated_at }) =>
          ({ id, title, serial_id, venue: journal?.name, status, submission_at, updated_at, operated_at }));
        window.__trackerOae = { code, page, page_size, total, rows };
        return;
      }
    } catch {}
    window.__trackerOae = { code: code === 200 ? null : code };
  }

  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    const result = open.apply(this, arguments);
    if (matches(url)) this.addEventListener('loadend', () => receive(this.status, this.response), { once: true });
    return result;
  };
  const fetch = window.fetch;
  window.fetch = function (input) {
    const result = fetch.apply(this, arguments);
    if (matches(input.url || input)) result.then(async (r) => receive(r.status, await r.clone().text())).catch(() => receive(0));
    return result;
  };
})();

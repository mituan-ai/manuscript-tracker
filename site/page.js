// 构建时接在共用的 theme.js 后，在 head 里同步执行。中文网址不读回旧的英文偏好。
(() => {
  const html = document.documentElement;
  if (location.pathname.startsWith('/zh/')) {
    html.lang = 'zh-CN';
    html.dataset.lang = 'zh';
    return;
  }
  // 禁用本地存储时，菜单选择保存在本条历史记录中。
  const pref = history.state?.mtLang;
  const lang = pref === 'en' || pref === 'zh' ? pref : html.dataset.lang;
  if (lang === 'zh') {
    html.hidden = true;
    const url = new URL(location.href);
    url.pathname = '/zh' + url.pathname;
    location.replace(url);
  } else {
    html.lang = html.dataset.lang = 'en';
  }
})();

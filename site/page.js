// build-site.sh 把这段接在官网的 theme.js 后。中文网址优先于偏好，但不覆盖用户保存的选择。
(() => {
  const html = document.documentElement;
  if (location.pathname.startsWith('/zh/')) {
    html.lang = 'zh-CN';
    html.dataset.lang = 'zh';
    return;
  }
  const lang = history.state?.mtLang;
  if (lang === 'en' || lang === 'zh') {
    html.dataset.lang = lang;
    html.lang = lang === 'zh' ? 'zh-CN' : 'en';
  }
  // 原网址仍按偏好原地切换，沿用静态页面的标题和简介。
  const desc = document.querySelector('meta[name="description"]');
  const titleEn = document.title;
  const descEn = desc.content;
  const apply = () => {
    const zh = html.dataset.lang === 'zh';
    document.title = zh ? html.dataset.titleZh : titleEn;
    desc.content = zh ? html.dataset.descriptionZh : descEn;
    document.querySelector('meta[property="og:title"]').content = document.title;
    document.querySelector('meta[property="og:description"]').content = desc.content;
  };
  document.addEventListener('langchange', apply);
  apply();
})();

// 隐私政策、状态解读等内页：顶栏的主题和语言切换在 controls.js（与首页共用），这里只按语言换页面标题（写在 <html data-title-zh / data-title-en>）。
(() => {
  const d = document.documentElement.dataset;
  const apply = () => { document.title = (d.lang === 'zh' ? d.titleZh : d.titleEn) || document.title; };
  document.addEventListener('langchange', apply);
  apply();
})();

// 官网的三个公开统计标识。未填好时不向对应服务发请求。
(() => {
  const baidu = 'BAIDU_TONGJI_ID';
  const ga4 = 'GA4_MEASUREMENT_ID';
  const clarity = 'CLARITY_PROJECT_ID';

  function load(src) {
    const script = document.createElement('script');
    script.async = true;
    script.src = src;
    document.head.append(script);
  }

  if (/^[0-9a-f]{32}$/.test(baidu)) {
    window._hmt = window._hmt || [];
    load('https://hm.baidu.com/hm.js?' + baidu);
  }
  if (/^G-[A-Z0-9]+$/.test(ga4)) {
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag('js', new Date());
    window.gtag('config', ga4);
    load('https://www.googletagmanager.com/gtag/js?id=' + ga4);
  }
  if (/^[a-z0-9]+$/.test(clarity)) {
    window.clarity = window.clarity || function () {
      (window.clarity.q = window.clarity.q || []).push(arguments);
    };
    load('https://www.clarity.ms/tag/' + clarity);
  }
})();

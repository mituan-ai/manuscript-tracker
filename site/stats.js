// 官网的三个公开统计标识。未填好时不向对应服务发请求。
(() => {
  // 英文入口按偏好跳转中文时，只统计最终显示的页面。
  if (document.documentElement.hidden) return;
  const baidu = '0234a8707ce4b3c111a1e3c6df5f670a';
  const ga4 = 'G-5M7LTPN3J5';
  const clarity = 'zzhy6ff3wc';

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

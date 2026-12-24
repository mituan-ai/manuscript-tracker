// mituan 投稿追踪 · 通用识别的页面脚本
// 只注册在你添加过、并允许扩展访问的投稿网站上。页面里出现表格时交给扩展识别，顺手更新这个期刊的稿件状态。
// 不读取、不保存任何密码。

(() => {
  // 同源框架里也运行：Editorial Manager 把稿件菜单放在 iframe 里
  let sameOrigin = window.top === window;
  try {
    sameOrigin ||= window.top.location.origin === location.origin;
  } catch {}
  if (!sameOrigin || window.__mituanCapture) return;
  window.__mituanCapture = true;
  const HINT = /status|stage|decision|状态|进度|阶段/i;
  let last = '';
  let sent = 0;

  function check() {
    if (sent >= 5) return;
    const cmt = location.hostname === 'cmt3.research.microsoft.com' && document.querySelector('#authorSubmissionsList');
    // 腾云同名稿件弹窗也有“稿号、当前阶段”，只传作者列表和识别角色、文件夹所需的标题。
    const cbpt = location.hostname.endsWith('.cbpt.cnki.net');
    const scope = cbpt ? document.querySelector('.workTable_main') : cmt || document;
    if (!scope) return;
    const grids = [...scope.querySelectorAll('table, [role=table], [role=grid]')];
    if (!grids.length || (!cmt && !grids.some((g) => HINT.test(g.textContent)))) return;
    // 内容没变就不重复发送（单页应用会反复改动页面）
    const sig = grids.map((g) => g.textContent).join('\n');
    if (sig === last) return;
    last = sig;
    sent++;
    // 仅取识别所需的标题和表格。嵌入框架还带上外层工作台标题，避免误收审稿任务。
    const headings = (d) => [d.title, ...[...d.querySelectorAll('h1, h2, .title')].map((el) => el.textContent)].join(' ');
    const title = document.createElement('h1');
    title.textContent = cbpt ? document.querySelector('h1')?.textContent : headings(document) + (window === top ? '' : ' ' + headings(top.document));
    let tables = grids.filter((g) => !g.parentElement.closest('table, [role=grid], [role=table]')).map((g) => g.outerHTML).join('');
    if (cmt) {
      const conference = document.createElement('span');
      conference.id = 'conferenceDropdownMenuButton';
      conference.textContent = document.getElementById(conference.id)?.textContent || '';
      tables = conference.outerHTML + '<div id="authorSubmissionsList">' + tables + '</div>';
    }
    if (cbpt) {
      const folder = document.createElement('h2');
      folder.textContent = document.querySelector('h2')?.textContent || '';
      tables = folder.outerHTML + tables;
    }
    const html = title.outerHTML + tables;
    chrome.runtime.sendMessage({ type: 'tracker:webpage', html }).then((r) => {
      if (!r?.ok) mo.disconnect();
    }).catch(() => mo.disconnect());
  }

  let timer;
  const mo = new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(check, 1500);
  });
  mo.observe(document.documentElement, { childList: true, characterData: true, subtree: true });
  check();
  setTimeout(() => mo.disconnect(), 60000);
})();

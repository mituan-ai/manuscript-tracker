// 在隔离环境中等 Vue 渲染查询结果。只读公开显示的字段，不接触表单、请求和令牌。
(() => {
  if (location.origin !== 'https://webapps.elsevier.cn') return;
  if (globalThis.mituanElsevierCN) return globalThis.mituanElsevierCN();

  const field = key => document.querySelector(`[data-cy="details-${key}"]`);
  const text = node => node?.textContent.trim() || '';
  // 桌面版和移动版的 e-cell 都把值放在右侧。进度和更新时间在桌面版单独渲染。
  const value = key => text(field(key)?.lastElementChild);
  function count(key) {
    // 人数有变化时最后一个数字是新值。保留页面给出的 5+ 等下界，忽略脚注星号。
    const spans = field('amount-' + key)?.lastElementChild?.querySelectorAll('span') || [];
    return Array.from(spans, text).filter(s => /^\d+\+?$/.test(s)).at(-1);
  }

  let timer, failure, last;
  function read() {
    clearTimeout(timer);
    if (location.pathname !== '/st-wechat/manuscript-status') {
      clearTimeout(failure);
      last = failure = null;
      return;
    }
    const manuscriptNumber = value('manuscriptnumber');
    const journalName = value('journalname');
    const status = value('manuscript-status');
    if (!manuscriptNumber || !journalName || !status) {
      last = null;
      if (!failure) failure = setTimeout(() => {
        failure = null;
        if (location.pathname === '/st-wechat/manuscript-status' && !document.querySelector('[data-cy^="details-"]'))
          chrome.runtime.sendMessage({ type: 'tracker:elsevierCN', failed: true }).catch(() => {});
      }, 15000);
      return;
    }
    clearTimeout(failure);
    failure = null;
    const detail = { manuscriptNumber, journalName, status, manuscriptTitle: text(field('manuscript-title')),
      lastUpdated: value('manuscript-lastUpdated'), submissionDate: value('history-submissiondate'),
      reviewersInvited: count('reviewersInvited'), reviewersAccepted: count('reviewersAccepted'), reviewersCompleted: count('reviewersCompleted') };
    const snapshot = JSON.stringify(detail);
    if (snapshot === last) return;
    last = snapshot;
    // 已打开的标签页在撤权后仍可能留有脚本。后台拒收时，允许下次授权补读同一页。
    const retry = () => { if (last === snapshot) last = null; };
    chrome.runtime.sendMessage({ type: 'tracker:elsevierCN', detail }).then(r => { if (!r?.ok) retry(); }, retry);
  }

  // 不依赖整页导航。切换稿件和窄屏布局时，等同一次渲染的字段一起就绪。
  const observer = new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(read, 150);
  });
  globalThis.mituanElsevierCN = read;
  observer.observe(document, { childList: true, subtree: true, characterData: true });
  read();
})();

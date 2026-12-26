import { L, esc, rateUrl, send, setHtml, STORE_REVIEW } from './common.js';

/** 只在稿件页使用。点击后先收起，避免等待保存时被其他存储变化重新画出来。 */
export function bindRate(box) {
  let dismissed = false;
  let midnight;
  function dismiss() {
    dismissed = true;
    box.hidden = true;
    clearTimeout(midnight);
    send('ui:saveSettings', { patch: { ratePrompted: true } });
  }
  box.addEventListener('click', (e) => { if (e.target.closest('[data-rate]')) dismiss(); });
  box.addEventListener('auxclick', (e) => { if (e.button === 1 && e.target.closest('a')) dismiss(); });

  return function renderRate(state, issues) {
    clearTimeout(midnight);
    const now = Date.now();
    const url = !dismissed && rateUrl(state, chrome.runtime.getManifest().update_url, now, issues);
    box.hidden = !url;
    if (!url) return;
    const label = url === STORE_REVIEW.edge ? L('在 Edge 加载项商店评分', 'Rate on Edge Add-ons') : L('在 Chrome 应用商店评分', 'Rate on the Chrome Web Store');
    setHtml(box, `${L('评分能帮更多同行找到它，', 'Ratings help other researchers find it. ')}<a href="${esc(url)}" target="_blank" rel="noopener" data-rate>${label}</a><button type="button" class="link" data-rate>${L('不再提示', 'Don’t ask again')}</button>`);
    const day = new Date(now).toDateString();
    const days = state.rate?.days || [];
    if (!days.includes(day)) {
      // 后台写入期间也可能重绘或跨过零点，当前面板先记住今天。
      state.rate = { ...state.rate, days: [...days, day] };
      send('ui:rateShown', { day });
    }

    // 面板可能一直开着。按本机的下一个零点重算，切到其他页签后不计天数。
    midnight = setTimeout(() => {
      if (!box.closest('[hidden]')) renderRate(state, issues);
    }, new Date(now).setHours(24, 0, 0, 0) - now);
  };
}

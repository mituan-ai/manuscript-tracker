// offscreen 文档：service worker 里没有 DOMParser，HTML 解析放在这里做。
import { parseHtml } from './lib/extract.js';

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== 'offscreen') return false;
  sendResponse(parseHtml(msg.name, msg.html, msg.url));
  return false;
});

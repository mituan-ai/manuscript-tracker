// 适配器测试共用：被测模块加载前就要有的 chrome 桩，和伪造的 fetch 响应（只有 lib/http.js 用到的字段）。
globalThis.chrome = { permissions: { contains: async () => true } };

// 适配器共用一个普通窗口。工作标签页的编号与窗口编号分开。
export function mockWorkerTab(t, tabId, { onCreate, ...methods } = {}) {
  chrome.windows = { getLastFocused: async () => ({ id: 1, type: 'normal' }) };
  chrome.tabs = {
    create: async (opts) => { onCreate?.(opts); return { id: tabId }; },
    remove: async () => {},
    ...methods,
  };
  t.after(() => { delete chrome.windows; delete chrome.tabs; });
}

export const response = (url, status, body = '', type = 'text/html') => ({
  url,
  status,
  ok: status >= 200 && status < 300,
  type: 'basic',
  headers: { get: () => type },
  arrayBuffer: async () => new TextEncoder().encode(body).buffer,
});

// 适配器测试共用：被测模块加载前就要有的 chrome 桩，和伪造的 fetch 响应（只有 lib/http.js 用到的字段）。
globalThis.chrome = { permissions: { contains: async () => true } };

export const response = (url, status, body = '', type = 'text/html') => ({
  url,
  status,
  ok: status >= 200 && status < 300,
  type: 'basic',
  headers: { get: () => type },
  arrayBuffer: async () => new TextEncoder().encode(body).buffer,
});

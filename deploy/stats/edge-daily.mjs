// 复用专用 Chrome 的 Partner Center 登录态。只传日期、安装数，浏览器凭据留在本机。
import { spawnSync } from "node:child_process";

const product = "15ef34d6-806d-4673-a2c5-2f250d106974";
const extension = "hkljgniplahnifceaoaehfkefbcilmpd";
const origin = "https://partner.microsoft.com";
const precheck = process.argv.includes("--precheck");
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date());
const dayMs = 86400000;
let phase = "加载 Playwright";
let root, targetId;

function validate(report, storeId) {
  const rows = report.Value;
  if (!Array.isArray(rows) || !rows.length || rows.length !== report.TotalCount || report["@nextLink"]) {
    throw new Error();
  }
  const counts = new Map();
  for (const { date, applicationId, userCount } of rows) {
    if (applicationId !== storeId || typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        new Date(date).toISOString().slice(0, 10) !== date || date > today || counts.has(date) ||
        !Number.isSafeInteger(userCount) || userCount < 0 || userCount >= 1e12) {
      throw new Error();
    }
    counts.set(date, userCount);
  }
  return counts;
}

async function readInstalls() {
  const { chromium } = await import("playwright-core");
  phase = "连接专用 Chrome";
  const browser = await chromium.connectOverCDP("http://127.0.0.1:9222", { timeout: 30000 });
  root = await browser.newBrowserCDPSession();
  const context = browser.contexts()[0];
  if (!context.pages().length) throw new Error();
  const next = context.waitForEvent("page", { timeout: 10000 }).catch(() => null);
  ({ targetId } = await root.send("Target.createTarget", { url: "about:blank", background: true }));
  const page = await next;
  if (!page) throw new Error();
  // 其他任务可能同时开页。未确认目标就重试，不导航或关闭别人的页面。
  const session = await context.newCDPSession(page);
  if ((await session.send("Target.getTargetInfo")).targetInfo.targetId !== targetId) throw new Error();
  phase = "打开 Partner Center 分析页，请检查登录状态";
  const path = "/en-us/dashboard/microsoftedge/" + product + "/analytics";
  const [identity] = await Promise.all([
    page.waitForResponse(r => {
      const url = new URL(r.url());
      return url.origin === origin && url.pathname.endsWith("/microsoftedge/api/" + product + "/overview/identity");
    }, { timeout: 30000 }),
    page.goto(origin + path, { waitUntil: "domcontentloaded", timeout: 30000 }),
  ]);
  phase = "核对扩展身份";
  const { crxId, storeId } = await identity.json();
  const url = new URL(page.url());
  if (url.origin !== origin || url.pathname !== path || crxId !== extension ||
      typeof storeId !== "string" || !/^[A-Z0-9]{12}$/.test(storeId)) {
    throw new Error();
  }

  phase = "读取 Partner Center 成功安装";
  // 3 months 按周聚合。改取逐日值，向前留 7 天更新延迟，并从月初开始以便和 All time 月报核对。
  const start = new Date(Date.parse(today) - 97 * dayMs).toISOString().slice(0, 8) + "01";
  const [daily, monthly] = await page.evaluate(async ({ id, start }) => {
    const query = new URLSearchParams({
      applicationId: id, orderBy: "date asc", groupBy: "date",
    });
    const api = "/analytics/api/vnext/edgeaddons/dailyInstalls?" + query;
    const from = start.slice(5, 7) + "/01/" + start.slice(0, 4);
    return Promise.all([api + "&startDate=" + encodeURIComponent(from), api + "&aggregationLevel=month"].map(async endpoint => {
      const response = await fetch(endpoint, { redirect: "error", signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw new Error();
      return response.json();
    }));
  }, { id: storeId, start });

  phase = "校验逐日安装与累计安装";
  const dates = validate(daily, storeId);
  const months = validate(monthly, storeId);
  const sum = (rows, from = "") => [...rows].reduce((n, [date, count]) => date >= from ? n + count : n, 0);
  const total = sum(months);
  if (sum(months, start) !== sum(dates) || total <= 0 || total >= 1e12) throw new Error();
  const last = [...dates.keys()].sort().at(-1);
  const since = new Date(Date.parse(last) - (last === today ? 90 : 89) * dayMs).toISOString().slice(0, 10);
  return { total, daily: Object.fromEntries([...dates].filter(([date]) => date >= since)) };
}

function fail() {
  // 不输出原始异常、页面内容和请求地址。
  console.error("Edge 统计失败：" + phase);
  process.exit(precheck ? 0 : 1);
}

async function closeTab() {
  if (targetId) {
    await root.send("Target.closeTarget", { targetId });
    targetId = undefined;
  }
}

// Orca 预检上限 120 秒，留出关闭标签和退出的时间。
const timeout = setTimeout(async () => {
  setTimeout(fail, 2000);
  await closeTab().catch(() => {});
  fail();
}, 105000);

async function sync() {
  let data;
  try {
    data = await readInstalls();
  } finally {
    await closeTab();
  }
  phase = "上传到 DMIT";
  // 以服务用户写 0600 临时文件并原子替换。传输中断时保留上一份。
  const remote = `cd /srv/mt-stats && runuser -u mt-stats -- python3 -B -c 'import json,sys
from stats import HISTORY,atomic_write
atomic_write(HISTORY/"edge-daily.json", json.dumps(json.load(sys.stdin)))'`;
  const result = spawnSync("ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=7", "dmit", remote],
    { input: JSON.stringify(data), timeout: 12000, killSignal: "SIGKILL" });
  if (result.status !== 0) throw new Error();
  return data;
}

for (let attempt = 0; attempt < 2; attempt++) {
  try {
    const data = await sync();
    clearTimeout(timeout);
    if (!precheck) console.log("Edge 已同步，累计安装 " + data.total + "，截至 " + Object.keys(data.daily).sort().at(-1));
    process.exit(precheck ? 1 : 0);
  } catch {
    if (attempt || targetId) fail();
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
}

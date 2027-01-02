"""生成投稿追踪私人看板。日志中不记录请求和响应正文。"""

import argparse
import csv
import fcntl
import html
import json
import os
import re
import sys
import tempfile
import time as clock
import xml.etree.ElementTree as ET
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, time, timedelta, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

BEIJING = ZoneInfo("Asia/Shanghai")
DAY = timedelta(days=1)
CONFIG = Path("/etc/mt-stats")
HISTORY = Path("/var/lib/mt-stats")
PAGE = Path("/var/www/mt-stats/index.html")
PORT = 8771
CHROME_ID = "cgegoafnapldoacegnnapjbhpfnmjijo"
EDGE_ID = "hkljgniplahnifceaoaehfkefbcilmpd"
CHROME = "https://chromewebstore.google.com/detail/" + CHROME_ID + "?hl=zh-CN"
EDGE = "https://microsoftedge.microsoft.com/addons/getproductdetailsbycrxid/" + EDGE_ID
EDGE_PUBLISHER = "https://microsoftedge.microsoft.com/addons/searchbypublishername?" + urlencode({
    "hl": "zh-CN", "gl": "CN", "filteredCategories": "Edge-Extensions", "pgNo": 1, "publisherName": "mituan"
})
REPO = "https://api.github.com/repos/mituan-ai/manuscript-tracker"
ISSUES = "https://api.github.com/search/issues?" + urlencode({
    "q": "repo:mituan-ai/manuscript-tracker-feedback is:issue is:open", "per_page": 1
})
SITE = "https://tracker.eonmaze.com/"
PROPERTY = "sc-domain:eonmaze.com"
ENGINES = {"google": "谷歌收录页数与近 28 天展示页数取较大值", "bing": "必应收录", "baidu": "百度收录"}
SEARCH = ("google_indexed", "bing_indexed", "baidu_indexed", "google_28d_impressions",
          "google_28d_clicks", "bing_28d_impressions", "bing_28d_clicks")


def fetch(url, *, token=None, data=None, form=False):
    headers = {"User-Agent": "mt-stats/1.0"}
    if data is not None:
        headers["Content-Type"] = "application/x-www-form-urlencoded" if form else "application/json"
        data = (urlencode(data) if form else json.dumps(data)).encode()
    req = Request(url, data=data, headers=headers)
    if token:
        req.add_unredirected_header("Authorization", "Bearer " + token)
    with urlopen(req, timeout=15) as response:
        body = response.read(5_000_001)
    if len(body) > 5_000_000:
        raise ValueError("响应过大")
    return body.decode("utf-8")


def api(url, **kwargs):
    return json.loads(fetch(url, **kwargs))


def count(value):
    if type(value) is not int or not 0 <= value < 10**12:
        raise ValueError("无效计数")
    return value


def version(value):
    if isinstance(value, str) and re.fullmatch(r"v?[0-9]{1,5}(?:\.[0-9]{1,5}){1,3}", value):
        return value.removeprefix("v")


def rating(value, number):
    if number and type(value) in (int, float) and 0 < value <= 5:
        return round(value, 1)


def chrome():
    # 只读当前扩展标题下的摘要，避免误取底部推荐扩展的评分。
    page = fetch(CHROME)
    summary, end, _ = page.partition("</h1>")[2].partition("</section>")
    if not end or CHROME_ID + "/reviews" not in summary:
        raise ValueError("未找到商店摘要")
    users = re.search(r">([0-9,]+)\s*(?:</span>\s*<span[^>]*>)?\s*(?:位)?用户</span>", summary)
    votes = re.search(r">([0-9,]+)\s*个评分</a>", summary)
    stars = re.search(r'aria-label="平均评分为 ([0-9](?:\.[0-9]+)?) 星', summary)
    release = re.search(r">版本</div>\s*<div[^>]*>([^<]+)</div>", page)
    n = count(int(votes[1].replace(",", ""))) if votes else None
    return dict(chrome_users=count(int(users[1].replace(",", ""))) if users else None,
                chrome_rating_count=n, chrome_rating=rating(float(stars[1]), n) if stars else None,
                chrome_version=version(release[1]) if release else None)


def publisher_rating():
    product = next(item for item in api(EDGE_PUBLISHER)["extensionList"] if item["crxId"] == EDGE_ID)
    n = count(product["noOfRatings"])
    return n, rating(product.get("averageRating"), n)


def edge():
    data = api(EDGE)
    if data["crxId"] != EDGE_ID:
        raise ValueError("扩展不匹配")
    n = count(data["ratingCount"])
    return dict(edge_active_installs=count(data["activeInstallCount"]), edge_rating_count=n,
                edge_rating=rating(data.get("averageRating"), n), edge_version=version(data.get("version")))


def edge_rating(data, previous):
    # 详情页可能暂报 0。发布者列表只用于评分，活跃安装仍以详情接口为准。
    n, stars = data.get("edge_rating_count"), data.get("edge_rating")
    listing = attempt("Edge 评分", publisher_rating)
    if listing and (n is None or listing[0] > n or (listing[0] == n and listing[1] is not None)):
        n, stars = listing
    if stars is None and previous.get("edge_rating_count") is not None:
        n = max(n or 0, previous["edge_rating_count"])
    return {"edge_rating_count": n, "edge_rating": stars}


def github():
    return {"github_stars": count(api(REPO)["stargazers_count"]),
            "release": version(api(REPO + "/releases/latest")["tag_name"]), "feedback": feedback()}


def feedback():
    result = api(ISSUES, token=(CONFIG / "github-feedback-token").read_text().strip())
    if result["incomplete_results"]:
        raise ValueError("查询不完整")
    return count(result["total_count"])


def source_name(source):
    source = source.lower().removeprefix("www.")
    if source.startswith("ext_") or source in {"app-launcher", "chromewebstore.google.com", "chrome.google.com"}:
        return "商店内"
    if source in {"chatgpt.com", "chat.openai.com", "gemini.google.com", "claude.ai", "perplexity.ai",
                  "copilot.microsoft.com", "chat.deepseek.com", "l.meta.ai", "sider.ai", "doubao.com", "kimi.com"}:
        return "AI 助手"
    return {"google": "Google 搜索", "google.com": "Google 搜索", "github.com": "GitHub",
            "tracker.eonmaze.com": "官网", "(direct)": "直接访问", "bing": "必应",
            "cn.bing.com": "必应", "baidu": "百度"}.get(source, "其他")


def google_token(config):
    return api("https://oauth2.googleapis.com/token", form=True,
               data={**config, "grant_type": "refresh_token"})["access_token"]


def edge_history(today):
    path = HISTORY / "edge-daily.json"
    report = json.loads(path.read_bytes())
    total = count(report["total"])
    daily = {date.fromisoformat(day): count(n) for day, n in report["daily"].items()}
    if not daily or max(daily) > today or sum(daily.values()) > total:
        raise ValueError("Edge 安装数据异常")
    end = max((d for d in daily if d < today), default=None)
    return {"edge_total": total, "edge_total_end": str(max(daily)),
            "edge_end": str(end) if end else None,
            "edge_installs": [daily.get(end - i * DAY) for i in range(89, -1, -1)] if end else []}


def ga4(until):
    config = json.loads((CONFIG / "ga4.store.json").read_text())
    prop = config.pop("property_id")
    token = google_token(config)

    def query(start, end, dimensions=()):
        return api(f"https://analyticsdata.googleapis.com/v1beta/properties/{prop}:runReport", token=token, data={
            "dateRanges": [{"startDate": str(start), "endDate": str(end)}],
            "dimensions": [{"name": k} for k in dimensions],
            "metrics": [{"name": "eventCount"}],
            "dimensionFilter": {"filter": {"fieldName": "eventName", "stringFilter": {
                "matchType": "EXACT", "value": "install_success"}}},
            "limit": 100000,
        })

    # 累计单独查完整历史，包含今天已上报的事件，不受 Edge 截止日影响。
    row, = query("2015-08-14", "today")["rows"]
    return chrome_window(until, query) | {"chrome_total": count(int(row["metricValues"][0]["value"]))}


def chrome_window(until, query):
    # 属性按当地时间分桶。多取边界各一天，按北京时间区分累计和完整日。
    start = until - 90 * DAY
    report = query(start - DAY, until, ("date", "hour", "sessionSource"))
    zone = ZoneInfo(report["metadata"]["timeZone"])
    rows = report.get("rows", [])
    if len(rows) != report.get("rowCount", 0):
        raise ValueError("报表不完整")
    daily, by_day = Counter(), {}
    for row in rows:
        day, hour, source = (d["value"] for d in row["dimensionValues"])
        local = datetime.strptime(day + hour, "%Y%m%d%H").replace(tzinfo=zone)
        bj = local.astimezone(BEIJING).date()
        if start <= bj <= until:
            n = count(int(row["metricValues"][0]["value"]))
            daily[bj] += n
            by_day.setdefault(bj, Counter())[source_name(source)] += n
    # 累计可含今日。逐日统计只到北京昨天，没返回记录的日期保持缺失。
    end = max((d for d in daily if d < until), default=None)
    sources = Counter()
    if end:
        for d, counts in by_day.items():
            if end - 6 * DAY <= d <= end:
                sources.update(counts)
    other = sources.pop("其他", 0)
    top = dict(sources.most_common(5))
    other += sum(sources.values()) - sum(top.values())
    if other:
        top["其他"] = other
    return {"chrome_total_end": str(max(daily)) if daily else None,
            "chrome_end": str(end) if end else None, "sources": top,
            "installs": [daily.get(end - i * DAY) for i in range(89, -1, -1)] if end else []}


def site(today):
    token_file = CONFIG / "cloudflare.mt-stats.json"
    if not token_file.exists():
        return None
    cf = json.loads(token_file.read_text())
    end = datetime.combine(today, time.min, BEIJING).astimezone(timezone.utc)
    query = """query($account: string, $start: Time, $end: Time) {
      viewer { accounts(filter: {accountTag: $account}) {
        rumPageloadEventsAdaptiveGroups(limit: 1, filter: {
          datetime_geq: $start, datetime_lt: $end, requestHost: "tracker.eonmaze.com"
        }) { sum { visits } }
      } }
    }"""
    result = api("https://api.cloudflare.com/client/v4/graphql", token=cf["api_key"],
                 data={"query": query, "variables": {"account": cf["account_id"],
                       "start": (end - 7 * DAY).strftime("%Y-%m-%dT%H:%M:%SZ"),
                       "end": end.strftime("%Y-%m-%dT%H:%M:%SZ")}})
    if result.get("errors"):
        raise ValueError("统计请求失败")
    groups = result["data"]["viewer"]["accounts"][0]["rumPageloadEventsAdaptiveGroups"]
    return count(groups[0]["sum"]["visits"]) if groups else 0


def google_rows(today, token, **options):
    url = f"https://www.googleapis.com/webmasters/v3/sites/{quote(PROPERTY, safe='')}/searchAnalytics/query"
    result = api(url, token=token, data={
        "startDate": str(today - 28 * DAY), "endDate": str(today - DAY), "dataState": "all",
        "dimensionFilterGroups": [{"filters": [{
            "dimension": "page", "operator": "includingRegex", "expression": "^" + re.escape(SITE)
        }]}],
        **options,
    })
    return result.get("rows", [])


def google_traffic(today, token):
    rows = google_rows(today, token, dimensions=["date"])
    # 站点无报表时保留最近一次观测。明确返回的 0 仍是有效值。
    if not rows:
        return {}
    return {"google_search_end": max(row["keys"][0] for row in rows),
            "google_28d_impressions": sum(count(row["impressions"]) for row in rows),
            "google_28d_clicks": sum(count(row["clicks"]) for row in rows)}


def google_impression_pages(today, token):
    pages = set()
    limit = 25000
    offset = 0
    while True:
        rows = google_rows(today, token, dimensions=["page"], rowLimit=limit, startRow=offset)
        pages.update(row["keys"][0] for row in rows if row["impressions"] > 0)
        if len(rows) < limit:
            return len(pages)
        offset += len(rows)


def google_index(today, token):
    sitemap = ET.fromstring(fetch(SITE + "sitemap.xml"))
    urls = {node.text.strip() for node in sitemap.findall("{*}url/{*}loc")}
    if not urls or not all(url.startswith(SITE) for url in urls):
        raise ValueError("站点地图异常")
    indexed = 0
    for url in sorted(urls):
        result = api("https://searchconsole.googleapis.com/v1/urlInspection/index:inspect",
                     token=token, data={"siteUrl": PROPERTY, "inspectionUrl": url})
        verdict = result["inspectionResult"]["indexStatusResult"]["verdict"]
        if verdict not in {"PASS", "NEUTRAL", "FAIL"}:
            raise ValueError("未知收录状态")
        indexed += verdict == "PASS"
    # 近 28 天有展示的网址可能已不在当前索引中。两项取较大值，不相加。
    return {"google_indexed": max(indexed, google_impression_pages(today, token))}


def google_search(today, full):
    # 逐页检查收录要半分钟以上，只在定时任务里做，打开页面时沿用上次结果。
    token = google_token(json.loads((CONFIG / "gsc.tracker.json").read_text()))
    data = google_traffic(today, token)
    if full:
        data |= attempt("谷歌收录", lambda: google_index(today, token)) or {}
    return data


def bing_stats(method):
    key = json.loads((CONFIG / "bing-webmaster.default.json").read_text())["api_key"]
    params = urlencode({"siteUrl": SITE, "apikey": key})
    rows = api(f"https://ssl.bing.com/webmaster/api.svc/json/{method}?{params}")["d"]
    for row in rows:
        stamp = re.fullmatch(r"/Date\(([0-9]+)\)/", row["Date"])[1]
        yield datetime.fromtimestamp(int(stamp) / 1000, BEIJING).date(), row


def bing_index():
    day, latest = max(bing_stats("GetCrawlStats"), key=lambda item: item[0])
    return {"bing_indexed": count(latest["InIndex"]), "bing_index_end": str(day)}


def bing_traffic(today):
    rows = {day: row for day, row in bing_stats("GetRankAndTrafficStats") if today - 28 * DAY <= day < today}
    if not rows:
        return {}
    return {"bing_search_end": str(max(rows)),
            "bing_28d_impressions": sum(count(row["Impressions"]) for row in rows.values()),
            "bing_28d_clicks": sum(count(row["Clicks"]) for row in rows.values())}


def attempt(name, load):
    try:
        return load()
    except Exception as exc:
        # 不打印异常正文或请求地址，里面可能有令牌和私有内容。
        print(name, type(exc).__name__, getattr(exc, "code", ""), file=sys.stderr)


def loaders(today, full):
    return {
        "Chrome 商店": chrome, "Edge 商店": edge, "GA4": lambda: ga4(today),
        "Edge 安装": lambda: edge_history(today), "GitHub": github,
        "Cloudflare": lambda: {"visits": site(today)}, "谷歌搜索": lambda: google_search(today, full),
        "必应搜索": lambda: bing_index() | bing_traffic(today),
    }


def collect(today, previous, full=True):
    """并行拉取各数据源，只返回成功的部分和成功的来源名。"""
    jobs = loaders(today, full)
    with ThreadPoolExecutor(len(jobs)) as pool:
        futures = {name: pool.submit(attempt, name, load) for name, load in jobs.items()}
    fresh, ok = {}, []
    for name, future in futures.items():
        if future.result() is not None:
            fresh.update(future.result())
            ok.append(name)
    if "Edge 商店" in ok:
        fresh |= edge_rating(fresh, previous)
    return fresh, ok


def atomic_write(path, content, mode=0o600):
    f = tempfile.NamedTemporaryFile(dir=path.parent, delete=False, mode="w", encoding="utf-8")
    tmp = Path(f.name)
    try:
        with f:
            f.write(content)
        tmp.chmod(mode)
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def snapshots(until):
    return [p for p in sorted(HISTORY.glob("????-??-??.json"), reverse=True) if p.stem <= str(until)]


def read_day(day):
    path = HISTORY / f"{day}.json"
    return json.loads(path.read_text()) if path.exists() else {}


def save(day, data):
    atomic_write(HISTORY / f"{day}.json", json.dumps(data, ensure_ascii=False) + "\n")


def merged(today):
    # 每天只存当天拿到的值。展示时逐项向前沿用最近一次，值为 null 也算拿到。
    data, observed = {}, {}
    for path in reversed(snapshots(today)):
        snapshot = json.loads(path.read_text())
        data |= snapshot
        observed.update(dict.fromkeys(snapshot, path.stem))
    data["_observed"] = observed
    return data


def import_history(stream):
    for row in csv.DictReader(stream):
        day = date.fromisoformat(row["date"])
        keys = ("edge_active_installs", "edge_rating_count", "github_stars", *SEARCH)
        data = {k: count(int(row[k])) for k in keys if row.get(k)}
        if data:
            save(day, data | read_day(day))


def update(now, full=True):
    today = now.date()
    with open(HISTORY / ".lock", "w") as lock:
        # 定时任务和打开页面可能同时刷新，串行写快照。
        fcntl.flock(lock, fcntl.LOCK_EX)
        previous = merged(today)
        fresh, ok = collect(today, previous, full)
        fetched = previous.get("fetched", {}) | dict.fromkeys(ok, now.isoformat(timespec="minutes"))
        save(today, read_day(today) | fresh | {"fetched": fetched})
        failed = [name for name in loaders(today, full) if name not in ok]
        page = render(now, merged(today), failed)
        atomic_write(PAGE, page, 0o644)
    return page, ok


def number(n):
    return f"{n:,}" if n is not None else "—"


def users(data):
    if data.get("chrome_users") is not None and data.get("edge_active_installs") is not None:
        return data["chrome_users"] + data["edge_active_installs"]


def installed(data):
    if data.get("chrome_total") is not None and data.get("edge_total") is not None:
        return data["chrome_total"] + data["edge_total"]


def versus(today, current, measure):
    """优先与一周前比，没有一周前的记录就与之前最近一天比。"""
    if current is None:
        return ""
    for days in (7, 1):
        for path in snapshots(today - days * DAY):
            old = measure(json.loads(path.read_text()))
            if old is not None:
                day = date.fromisoformat(path.stem)
                label = {today - 7 * DAY: "较上周", today - DAY: "较昨天"}.get(day, f"较 {day.month}/{day.day}")
                return delta(label, current - old)
    return ""


def delta(label, diff, text=None):
    if not diff:
        return f'<span class="delta">{label}持平</span>'
    arrow = "up" if diff > 0 else "down"
    return f'<span class="delta {arrow}">{label} {text or f"{diff:+,}"}</span>'


def weekly(daily):
    if len(daily) < 14 or None in daily[-14:]:
        return ""
    current, last = sum(daily[-7:]), sum(daily[-14:-7])
    if current == last:
        return delta("比前 7 天", 0)
    if last and current > 2 * last:
        return delta("是前 7 天的", 1, f"{(current + last // 2) // last:,} 倍")
    diff = current - last
    amount = f"{abs(diff) / last:,.0%}" if last else f"{abs(diff):,}"
    if amount == "0%":
        amount = "不到 1%"
    return delta("比前 7 天", diff, f"{'多' if diff > 0 else '少'} {amount}")


def install_series(data, end):
    # 按真实日期对齐两列，旧快照没有独立截止日时沿用原共同截止日。
    series = {}
    for name, key in (("Chrome", "installs"), ("Edge", "edge_installs")):
        stamp = data.get(name.lower() + "_end", data.get("install_end"))
        lag = min(90, (end - date.fromisoformat(stamp)).days) if stamp else 90
        values = data.get(key) or []
        series[name] = ([None] * 90 + values + [None] * lag)[-90:]
    return series


def trend(daily):
    if not daily:
        return []
    first = next((i for i, n in enumerate(daily) if n), len(daily))
    days = min(90, max(30, len(daily) - first))
    return daily[-days:]


def ticks(peak):
    # 取 1、2、5 倍的整齐刻度，最多四格。
    step = 1
    while step * 4 < peak:
        step = step * 5 // 2 if str(step)[0] == "2" else step * 2
    return [step * k for k in range(1, -(-peak // step) + 1)]


W, LEFT, TOP, BASE = 360, 30, 6, 124


def chart(series, end):
    if not any(n is not None for column in series.values() for n in column):
        return '<p class="empty">还没有新装数据</p>'
    # 柱高只堆叠已知部分，缺报用底纹标记，提示框不显示不完整的合计。
    daily = trend([sum(n for n in day if n is not None) for day in zip(*series.values(), strict=True)])
    days = len(daily)
    series = {name: values[-days:] for name, values in series.items()}
    start = end - (days - 1) * DAY
    marks = ticks(max(max(daily), 1))
    scale = (BASE - TOP) / marks[-1]
    step = (W - LEFT) / days
    values = "|".join(",".join("" if n is None else str(n) for n in v) for v in series.values())
    parts = [f'<svg class="chart" viewBox="0 0 {W} 140" tabindex="0" role="img" '
             f'aria-label="{start.month}/{start.day} 至 {end.month}/{end.day} 每日新装，底纹表示缺报" '
             f'data-start="{start}" data-names="{",".join(series)}" data-values="{values}" '
             f'data-x0="{LEFT}" data-w="{W - LEFT}">']
    for value in [0, *marks]:
        y = BASE - value * scale
        parts.append(f'<path class="grid" d="M{LEFT} {y:.1f}H{W}"/>'
                     f'<text x="{LEFT - 5}" y="{y + 3.5:.1f}" text-anchor="end">{value:,}</text>')
    parts.append(f'<rect class="hover" x="{LEFT}" y="{TOP}" width="{step:.2f}" height="{BASE - TOP}"/>')
    width = max(.8, step * .7)
    for i in range(days):
        x, y = LEFT + i * step + (step - width) / 2, BASE
        if any(column[i] is None for column in series.values()):
            parts.append(f'<rect class="gap" x="{x:.2f}" y="{TOP}" width="{width:.2f}" height="{BASE - TOP}"/>')
        for name, column in series.items():
            if column[i]:
                h = max(1, column[i] * scale)
                y -= h
                parts.append(f'<rect class="{name}" x="{x:.2f}" y="{y:.2f}" width="{width:.2f}" height="{h:.2f}"/>')
                y -= .8
    for tick, align in enumerate(("start", "middle", "middle", "end")):
        i = round(tick * (days - 1) / 3)
        d = start + i * DAY
        x = LEFT if align == "start" else W if align == "end" else LEFT + (i + .5) * step
        parts.append(f'<text x="{x:.1f}" y="138" text-anchor="{align}">{d.month}/{d.day}</text>')
    return '<div class="plot">' + "".join(parts) + '</svg><div class="tip" hidden></div></div>'


def sources_list(sources):
    if not sources:
        return '<p class="empty">暂无来源数据</p>'
    total, top = sum(sources.values()) or 1, max(sources.values()) or 1
    return '<ul class="sources">' + "".join(
        f'<li><span>{html.escape(label)}</span><i style="--w:{n / top:.3f}"></i>'
        f'<b>{number(n)}</b><small>{n / total:.0%}</small></li>' for label, n in sources.items()
    ) + "</ul>"


def md(day):
    return f"{day.month}/{day.day}"


def asof(stamp, today, days=1):
    if not stamp:
        return '<span class="late">日期未知</span>'
    end = date.fromisoformat(stamp)
    label = f"{md(end - (days - 1) * DAY)}–{md(end)}" if days > 1 else md(end)
    if today - end > 2 * DAY:
        return f'<span class="late">{label} · 过期</span>'
    return label


def store_row(data, name, today):
    key = name.lower()
    metric = "chrome_users" if key == "chrome" else "edge_active_installs"
    stars, reviews = data.get(key + "_rating"), data.get(key + "_rating_count")
    if stars:
        score = f'★ {stars:.1f}<small>{number(reviews)} 人</small>'
    else:
        score = f'<small>{number(reviews)} 人评分</small>' if reviews else '<small>暂无</small>'
    public, latest = data.get(key + "_version"), data.get("release")
    release = ""
    if public and latest:
        def parts(v):
            return tuple(map(int, (v.split(".") + ["0"] * 3)[:4]))
        if parts(latest) > parts(public):
            release = f'<em>GitHub 已发布 {html.escape(latest)}</em>'
    store_date = asof(data["_observed"].get(metric), today)
    total_date = asof(data.get(key + "_total_end"), today)
    return (f'<tr><th><i class="{name}"></i>{name}<small>{store_date}</small></th><td>{number(data.get(metric))}</td>'
            f'<td>{number(data.get(key + "_total"))}<small class="date">{total_date}</small></td><td>{score}</td>'
            f'<td>{html.escape(public or "—")}{release}</td></tr>')


def more(data, today):
    observed = data["_observed"]
    rows = []
    if data.get("visits") is not None:
        end = date.fromisoformat(observed["visits"]) - DAY
        rows.append(("官网访问", asof(str(end), today, 7), number(data["visits"])))
    for engine, name in (("google", "谷歌"), ("bing", "必应")):
        shown, clicks = data.get(f"{engine}_28d_impressions"), data.get(f"{engine}_28d_clicks")
        if shown is not None:
            stamp = data.get(engine + "_search_end")
            note = asof(stamp, today)
            if stamp:
                start = date.fromisoformat(observed[engine + "_28d_impressions"]) - 28 * DAY
                note = f"{md(start)}–{note}"
            rows.append((f"{name}搜索", note, f'<small>展示</small>{number(shown)}<small>点击</small>{number(clicks)}'))
    for engine, name in ENGINES.items():
        key = engine + "_indexed"
        if data.get(key) is not None:
            stamp = data.get(engine + "_index_end", observed[key])
            rows.append((name, asof(stamp, today), number(data[key])))
    for label, key in (("GitHub 星标", "github_stars"), ("待处理反馈", "feedback")):
        rows.append((label, asof(observed.get(key), today), number(data.get(key))))
    return "".join(f"<div><dt>{label}<small>{note}</small></dt><dd>{value}</dd></div>" for label, note, value in rows)


def moment(stamp, now):
    t = datetime.fromisoformat(stamp)
    return f"{t:%H:%M}" if t.date() == now.date() else f"{t.month}/{t.day} {t:%H:%M}"


STYLE = """
:root{color-scheme:light dark;--bg:#fff;--ink:#152c32;--sub:#5a6f75;--line:#e3eaeb;--soft:#f1f6f6;
 --chrome:#008a78;--edge:#6d79d6;--up:#00796b;--down:#b4472f;--gold:#a8600b;--notice:#fff1d9}
@media(prefers-color-scheme:dark){:root{--bg:#101b1f;--ink:#ecf5f5;--sub:#9fb4b8;--line:#263a40;
 --soft:#172a2f;--chrome:#30b39b;--edge:#858ef5;--up:#5fd6bd;--down:#ff9c85;--gold:#ffc876;--notice:#3e2d17}}
*{box-sizing:border-box}
body{margin:0 auto;max-width:620px;padding:16px 20px 28px;background:var(--bg);color:var(--ink);
 font:14px/1.5 system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums}
header{position:relative;display:flex;align-items:center;justify-content:space-between;padding-bottom:12px;font-size:16px}
header b{display:flex;align-items:center;gap:8px}
header b:before{content:"";background:var(--chrome);width:15px;height:16px;
 clip-path:polygon(0 100%,0 65%,24% 65%,24% 100%,38% 100%,38% 34%,62% 34%,62% 100%,76% 100%,76% 0,100% 0,100% 100%)}
#status{font-size:12px;color:var(--sub)}
.refreshing header:after{content:"";position:absolute;left:0;bottom:0;height:2px;width:30%;background:var(--chrome);
 border-radius:2px;animation:slide 1.1s ease-in-out infinite alternate}
@keyframes slide{to{transform:translateX(233%)}}
@media(prefers-reduced-motion:reduce){.refreshing header:after{animation:none;width:100%;opacity:.5}}
.refreshing main{opacity:.6;transition:opacity .2s}
.stale{margin:0 0 10px;padding:7px 10px;border-radius:8px;background:var(--notice);font-size:12px}
.stale p{margin:0}
.late{display:inline-block;font-weight:600;color:var(--gold);background:var(--notice);padding:0 4px;border-radius:4px}
.kpis{display:grid;grid-template-columns:repeat(2,1fr);gap:14px 4px;margin:6px 0 20px}
.kpis div:nth-child(even){border-left:1px solid var(--line);padding-left:14px}
.kpis small,th small,.date{display:block;font-size:12px;color:var(--sub);font-weight:400}
.kpis h2{margin:0;font-size:13px;font-weight:500;color:var(--sub)}
.kpis b{display:block;font-size:34px;font-weight:650;letter-spacing:-.03em;line-height:1.15;margin:2px 0 3px}
.delta{font-size:12px;color:var(--sub)}
.delta:before{display:inline-block;width:1em;font-size:9px;vertical-align:1px}
.up:before{content:"▲";color:var(--up)}.down:before{content:"▼";color:var(--down)}
section{margin:0 0 22px}
section>h2{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 10px;margin:0 0 8px;font-size:15px;font-weight:650}
section>h2 span{font-size:12px;font-weight:400;color:var(--sub)}
.legend{margin-left:auto;display:flex;gap:12px}
i.Chrome,i.Edge{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:5px}
.Chrome{fill:var(--chrome);background:var(--chrome)}.Edge{fill:var(--edge);background:var(--edge)}
.plot{position:relative}
svg{display:block;width:100%;overflow:visible;touch-action:pan-y;outline-offset:4px;border-radius:4px}
.gap{fill:var(--sub);opacity:.14}
.grid{stroke:var(--line);stroke-width:.6}
text{font-size:8.5px;fill:var(--sub)}
.hover{fill:var(--ink);opacity:0}.hover.on{opacity:.07}
.tip{position:absolute;top:0;min-width:116px;padding:8px 10px;border-radius:8px;background:var(--bg);
 border:1px solid var(--line);box-shadow:0 4px 14px rgb(0 0 0/.12);font-size:12px;pointer-events:none;z-index:1}
.tip .day{color:var(--sub)}.tip .sum{font-size:18px;font-weight:650;line-height:1.3}
.tip .sum small{font-size:12px;font-weight:400;color:var(--sub);margin-left:4px}
.tip p{display:flex;align-items:center;gap:6px;margin:2px 0 0}
.tip p i{width:10px;height:2px;border-radius:1px}.tip p b{margin-left:auto;padding-left:12px}
table{width:100%;border-collapse:collapse}
th,td{padding:7px 0;text-align:right;white-space:nowrap;border-bottom:1px solid var(--line)}
thead th{padding-top:0;font-size:12px;font-weight:400;color:var(--sub)}
th:first-child{text-align:left;font-weight:600}
td small:not(.date){margin-left:5px;font-size:12px;color:var(--sub)}
dd small{margin:0 3px 0 10px;font-weight:400;font-size:12px;color:var(--sub)}
em{display:block;font-style:normal;font-size:11px;color:var(--gold)}
.sources{list-style:none;margin:0;padding:0}
.sources li{display:grid;grid-template-columns:6.6em 1fr 3.4em 2.6em;align-items:center;gap:8px;line-height:1.9}
.sources i{height:6px;border-radius:3px;background:var(--chrome);width:calc(var(--w)*100%);min-width:2px}
.sources b{text-align:right;font-weight:600}.sources small{text-align:right;color:var(--sub);font-size:12px}
dl{display:grid;grid-template-columns:1fr 1fr;gap:0 24px;margin:0}
dl div{display:flex;justify-content:space-between;align-items:baseline;padding:7px 0;border-bottom:1px solid var(--line)}
dt small{display:block;font-size:12px;color:var(--sub)}
dd{margin:0;font-weight:600;text-align:right}
.empty{margin:0;padding:16px;text-align:center;color:var(--sub)}
@media(max-width:540px){text{font-size:9.5px}body{padding:12px 14px 24px}.kpis b{font-size:clamp(23px,7.6vw,30px)}
 .kpis div:nth-child(even){padding-left:9px}dl{grid-template-columns:1fr}dt small{display:inline;margin-left:6px}td,th{font-size:13px}
 th small,.date{font-size:11px}.date .late,th .late{white-space:normal}}
@media(max-width:359px){dt small{display:block;margin-left:0}td small:not(.date){display:block}}
"""


def render(now, data, failed=()):
    today = now.date()
    series = install_series(data, today - DAY)
    cards = []
    for name, key in (("Chrome", "installs"), ("Edge", "edge_installs")):
        daily = data.get(key) or []
        stamp = data.get(name.lower() + "_end", data.get("install_end"))
        span = asof(stamp, today, 7)
        if name == "Chrome":
            chrome_span = span
            if None in daily[-7:]:
                chrome_span += ' <span class="late">有缺报</span>'
        value = number(sum(daily[-7:])) if len(daily) >= 7 and None not in daily[-7:] else "缺报"
        cards.append(f'<div><h2><i class="{name}"></i>{name} 7 天新装</h2><small>{span}</small>'
                     f'<b>{value}</b>{weekly(daily)}</div>')
    fetched = data.get("fetched", {})
    stale = "".join(
        f"<p>{name} 未能刷新，显示{f' {moment(fetched[name], now)} ' if name in fetched else '上次'}的数据</p>"
        for name in failed)
    updated = f"{md(today)} {now:%H:%M}"
    observed = data["_observed"]
    users_date = [observed.get(k) for k in ("chrome_users", "edge_active_installs")]
    user_stamp = asof(users_date[0], today) if users_date[0] == users_date[1] else "日期见下表"
    totals = "　".join(f'<i class="{name}"></i>' + asof(data.get(name.lower() + "_total_end"), today)
                      for name in ("Chrome", "Edge"))
    return f"""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>投稿追踪 · 统计</title><style>{STYLE}</style><script src="app.js" defer></script></head>
<body>
<header><b>投稿追踪</b><span id="status" data-failed="刷新失败，显示 {updated} 的数据">北京时间 {updated} 更新</span></header>
<main>
{f'<div class="stale">{stale}</div>' if stale else ''}
<div class="kpis">
<div><h2>在用</h2><small>{user_stamp} · 两店相加，未去重</small><b>{number(users(data))}</b>{versus(today, users(data), users)}</div>
<div><h2>累计安装</h2><small>{totals}</small><b>{number(installed(data))}</b>{versus(today, installed(data), installed)}</div>
{"".join(cards)}
</div>
<section><h2>每日新装<span class="legend">灰底表示有缺报</span></h2>{chart(series, today - DAY)}</section>
<section><table><thead><tr><th></th><th>在用</th><th>累计安装</th><th>评分</th><th>版本</th></tr></thead>
<tbody>{store_row(data, "Chrome", today)}{store_row(data, "Edge", today)}</tbody></table></section>
<section><h2>Chrome 新装来源<span>近 7 天 · {chrome_span}</span></h2>{sources_list(data.get("sources"))}</section>
<section><dl>{more(data, today)}</dl></section>
</main></body></html>"""


def serve():
    cache = {"at": -60.0, "page": b""}

    class Refresh(BaseHTTPRequestHandler):
        def do_POST(self):
            if self.path != "/refresh":
                return self.send_error(404)
            # 连续打开或多个标签页时 30 秒内复用同一次结果。
            if clock.monotonic() - cache["at"] > 30:
                result = attempt("按需刷新", lambda: update(datetime.now(BEIJING), full=False))
                if result is None:
                    return self.send_error(502)
                cache.update(at=clock.monotonic(), page=result[0].encode())
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(cache["page"])))
            self.end_headers()
            self.wfile.write(cache["page"])

        def log_message(self, *args):
            pass

    HTTPServer(("127.0.0.1", PORT), Refresh).serve_forever()


def offline_check():
    from unittest.mock import patch

    def fake_fetch(url, **kwargs):
        if url == CHROME:
            raise TimeoutError
        if url == EDGE:
            return "�乱码"
        if url == EDGE_PUBLISHER:
            return json.dumps({"extensionList": [{"crxId": EDGE_ID, "noOfRatings": 1, "averageRating": 5}]})
        if url == REPO:
            return '{"stargazers_count": 42}'
        return '{"tag_name": "<script>bad()</script>"}'

    now = datetime(2026, 12, 27, 9, tzinfo=BEIJING)
    today = now.date()
    with tempfile.TemporaryDirectory() as tmp, patch.multiple(
        sys.modules[__name__], HISTORY=Path(tmp), PAGE=Path(tmp) / "index.html", fetch=fake_fetch,
        feedback=lambda: 0, site=lambda day: None, google_search=lambda day, full: {},
        bing_index=lambda: {}, bing_traffic=lambda day: {},
        ga4=lambda day: {"installs": [0] * 89 + [3], "sources": {"<测试>": 3}, "chrome_total": 9,
                         "chrome_end": str(day - DAY), "chrome_total_end": str(day)},
    ):
        save(today - 8 * DAY, {"chrome_users": 60, "edge_active_installs": 30, "bing_indexed": 2})
        save(today - DAY, {"google_indexed": 0, "chrome_users": 75, "edge_active_installs": 30,
                           "fetched": {"Chrome 商店": "2026-12-26T21:30"}})
        page, ok = update(now)
        data = merged(today)
        # Chrome 超时、Edge 乱码：沿用昨天的值并注明，评分仍取发布者列表。
        assert "Chrome 商店" not in ok and "Edge 商店" not in ok and "GA4" in ok
        assert "Chrome 商店 未能刷新，显示 12/26 21:30 的数据" in page and "Edge 商店 未能刷新，显示上次的数据" in page
        assert data["chrome_users"] == 75 and "chrome_users" not in read_day(today)
        assert "较 12/19 +15" in page and data["chrome_total"] == 9 and data.get("edge_total") is None
        assert data["github_stars"] == 42 and data["release"] is None and data["google_indexed"] == 0
        row = store_row(dict(data, chrome_version="1.7.6", release="1.7.7"), "Chrome", today)
        assert "1.7.6" in row and "GitHub 已发布 1.7.7" in row and "审核中" not in row, row
        assert "谷歌收录页数与近 28 天展示页数取较大值" in page, more(data, today)
        assert data["fetched"]["GA4"] == "2026-12-27T09:00+08:00" and PAGE.read_text() == page
        assert "Chrome 7 天新装" in page and "近 7 天 · 12/20–12/26" in page
        assert "12/19 · 过期" in page and "两店相加，未去重" in page
        assert "<script>" not in page and "&lt;测试&gt;" in page and 'data-values="' in page
        for lag in (-1, 0, 2, 7, 8):
            end = today - (lag + 1) * DAY
            (HISTORY / "edge-daily.json").write_text(json.dumps({"daily": {str(end - DAY): 4, str(end): 2},
                                                                 "total": 6}))
            page, _ = update(now)
            sample = merged(today)
            assert sample["chrome_end"] == str(today - DAY) and "近 7 天 · 12/20–12/26" in page
            assert sample["edge_end"] == str(min(today - DAY, end))
            assert sample["edge_total"] == 6 and "<b>15</b>" in page and "<b>缺报</b>" in page
            assert ('<span class="late">' in asof(sample["edge_end"], today)) == (lag > 1)
            series = install_series(sample, today - DAY)
            assert series["Chrome"][-2:] == [0, 3] and '<rect class="gap"' in page
            assert series["Edge"][-1] == (None if lag > 0 else 4 if lag < 0 else 2)
            assert weekly(series["Edge"]) == ""
        # GA4 刷新失败也要推进 Edge，Chrome 旧数据仍与原日期对齐。
        (HISTORY / "edge-daily.json").write_text(json.dumps({"daily": {str(today): 7}, "total": 13}))
        with patch(__name__ + ".ga4", side_effect=TimeoutError):
            page, _ = update(now + DAY)
        sample = merged(today + DAY)
        assert "chrome_end" not in read_day(today + DAY) and sample["edge_total"] == 13
        series = install_series(sample, today)
        assert series["Chrome"][-2:] == [3, None] and series["Edge"][-2:] == [None, 7]
        assert "GA4 未能刷新" in page and "近 7 天 · 12/20–12/26" in page

    def report(*args):
        return {"metadata": {"timeZone": "America/Los_Angeles"}, "rowCount": 4, "rows": [
            {"dimensionValues": [{"value": d}, {"value": h}, {"value": "google"}], "metricValues": [{"value": n}]}
            for d, h, n in [("20261225", "07", "10"), ("20261225", "08", "1"),
                            ("20270101", "07", "2"), ("20270101", "08", "5")]]}

    window = chrome_window(date(2027, 1, 2), report)
    assert window["installs"][-7:] == [1, None, None, None, None, None, 2]
    assert window["sources"] == {"Google 搜索": 3} and window["chrome_total_end"] == "2027-01-02"
    assert asof(window["chrome_end"], date(2027, 1, 2), 7) == "12/26–1/1"
    assert weekly([37] + [0] * 12 + [1243]).endswith("是前 7 天的 34 倍</span>")
    assert "比前 7 天 多 100%" in weekly([10] + [0] * 12 + [20])
    assert ticks(1881) == [500, 1000, 1500, 2000] and ticks(3) == [1, 2, 3] and ticks(1) == [1]
    assert len(trend([0] * 43 + [1] * 47)) == 47 and len(trend([1] * 90)) == 90
    print("离线检查通过")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="离线模拟请求超时和乱码")
    mode.add_argument("--import-history", action="store_true", help="只从标准输入导入历史 CSV")
    mode.add_argument("--serve", action="store_true", help=f"在 127.0.0.1:{PORT} 接受打开页面时的刷新")
    args = parser.parse_args()
    if args.check:
        offline_check()
    elif args.import_history:
        import_history(sys.stdin)
    elif args.serve:
        serve()
    else:
        now = datetime.now(BEIJING)
        _, ok = update(now)
        print(f"{now:%Y-%m-%d %H:%M} 已更新 {len(ok)}/{len(loaders(now.date(), True))} 个来源")


if __name__ == "__main__":
    main()

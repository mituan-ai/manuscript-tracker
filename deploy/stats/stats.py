"""生成投稿追踪私人看板。日志中不记录请求和响应正文。"""

import argparse
import csv
import html
import json
import os
import re
import sys
import tempfile
import xml.etree.ElementTree as ET
from collections import Counter
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

BEIJING = ZoneInfo("Asia/Shanghai")
DAY = timedelta(days=1)
CONFIG = Path("/etc/mt-stats")
HISTORY = Path("/var/lib/mt-stats")
PAGE = Path("/var/www/mt-stats/index.html")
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
ENGINES = {"google": "谷歌", "bing": "必应", "baidu": "百度"}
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


def edge_rating(today, data):
    # 详情页可能暂报 0。发布者列表只用于评分，活跃安装仍以详情接口为准。
    n, stars = data.get("edge_rating_count"), data.get("edge_rating")
    listing = attempt("Edge 评分", publisher_rating)
    if listing and (n is None or listing[0] > n or (listing[0] == n and listing[1] is not None)):
        n, stars = listing
    if stars is None:
        previous = latest_values(today, read_day(today), ("edge_rating_count",))
        if "edge_rating_count" in previous:
            n = max(n or 0, previous["edge_rating_count"])
    return {"edge_rating_count": n, "edge_rating": stars}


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
    if not path.exists():
        return {}
    report = json.loads(path.read_bytes())
    total = count(report["total"])
    daily = {date.fromisoformat(day): count(n) for day, n in report["daily"].items()}
    if not daily or max(daily) > today or sum(daily.values()) > total:
        raise ValueError("Edge 安装数据异常")
    end = min(max(daily), today - DAY)
    result = {"edge_total": total}
    # Partner Center 通常晚几天。若落后超过一周，趋势和来源回到 Chrome 的最新完整日。
    if today - DAY - end <= 7 * DAY:
        result["install_end"] = end.isoformat()
        result["edge_installs"] = [daily.get(end - i * DAY, 0) for i in range(89, -1, -1)]
    return result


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

    def lifetime():
        # 单独查完整历史，包含今天已上报的事件，不受 Edge 截止日影响。
        row, = query("2015-08-14", "today")["rows"]
        return count(int(row["metricValues"][0]["value"]))

    data = attempt("Chrome 新装", lambda: chrome_window(until, query)) or {}
    data["chrome_total"] = attempt("Chrome 累计", lifetime)
    return data


def chrome_window(until, query):
    # 属性按当地时间分桶。多取边界各一天，按北京时间截取 [start, until)。
    start = until - 90 * DAY
    report = query(start - DAY, until, ("date", "hour", "sessionSource"))
    zone = ZoneInfo(report["metadata"]["timeZone"])
    rows = report.get("rows", [])
    if len(rows) != report.get("rowCount", 0):
        raise ValueError("报表不完整")
    daily, sources = [0] * 90, Counter()
    for row in rows:
        day, hour, source = (d["value"] for d in row["dimensionValues"])
        local = datetime.strptime(day + hour, "%Y%m%d%H").replace(tzinfo=zone)
        bj = local.astimezone(BEIJING).date()
        if start <= bj < until:
            n = count(int(row["metricValues"][0]["value"]))
            daily[(bj - start).days] += n
            if bj >= until - 7 * DAY:
                sources[source_name(source)] += n
    other = sources.pop("其他", 0)
    top = dict(sources.most_common(5))
    other += sum(sources.values()) - sum(top.values())
    if other:
        top["其他"] = other
    return {"installs": daily, "sources": top}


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
    rows = google_rows(today, token)
    # 站点无报表时保留最近一次观测。明确返回的 0 仍是有效值。
    if not rows:
        return {}
    row, = rows
    return {"google_28d_impressions": count(row["impressions"]), "google_28d_clicks": count(row["clicks"])}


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


def google_search(today):
    token = google_token(json.loads((CONFIG / "gsc.tracker.json").read_text()))
    traffic = attempt("谷歌流量", lambda: google_traffic(today, token))
    indexed = attempt("谷歌收录", lambda: google_index(today, token))
    return (traffic or {}) | (indexed or {})


def bing_stats(method):
    key = json.loads((CONFIG / "bing-webmaster.default.json").read_text())["api_key"]
    params = urlencode({"siteUrl": SITE, "apikey": key})
    rows = api(f"https://ssl.bing.com/webmaster/api.svc/json/{method}?{params}")["d"]
    for row in rows:
        stamp = re.fullmatch(r"/Date\(([0-9]+)\)/", row["Date"])[1]
        yield datetime.fromtimestamp(int(stamp) / 1000, BEIJING).date(), row


def bing_index():
    _, latest = max(bing_stats("GetCrawlStats"), key=lambda item: item[0])
    return {"bing_indexed": count(latest["InIndex"])}


def bing_traffic(today):
    rows = [row for day, row in bing_stats("GetRankAndTrafficStats") if today - 28 * DAY <= day < today]
    if not rows:
        return {}
    return {"bing_28d_impressions": sum(count(row["Impressions"]) for row in rows),
            "bing_28d_clicks": sum(count(row["Clicks"]) for row in rows)}


def attempt(name, load):
    try:
        return load()
    except Exception as exc:
        # 不打印异常正文或请求地址，里面可能有令牌和私有内容。
        print(name, type(exc).__name__, getattr(exc, "code", ""), file=sys.stderr)


def collect(today):
    data = attempt("Edge 安装", lambda: edge_history(today)) or {}
    data.setdefault("install_end", (today - DAY).isoformat())
    until = date.fromisoformat(data["install_end"]) + DAY
    for name, load in [
        ("Chrome", chrome), ("Edge", edge),
        ("Edge 评分人数", lambda: edge_rating(today, data)),
        ("GA4", lambda: ga4(until)),
        ("GitHub", lambda: {"github_stars": count(api(REPO)["stargazers_count"])}),
        ("Release", lambda: {"release": version(api(REPO + "/releases/latest")["tag_name"])}),
        ("反馈", lambda: {"feedback": feedback()}),
        ("官网", lambda: {"visits": site(today)}),
        ("谷歌", lambda: google_search(today)),
        ("必应收录", bing_index), ("必应流量", lambda: bing_traffic(today)),
    ]:
        data.update(attempt(name, load) or {})
    return data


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


def snapshot(day):
    return HISTORY / f"{day}.json"


def read_day(day):
    path = snapshot(day)
    return json.loads(path.read_text()) if path.exists() else {}


def save(day, data):
    atomic_write(snapshot(day), json.dumps(data, ensure_ascii=False) + "\n")


def import_history(stream):
    for row in csv.DictReader(stream):
        day = date.fromisoformat(row["date"])
        keys = ("edge_active_installs", "edge_rating_count", "github_stars", *SEARCH)
        data = {k: count(int(row[k])) for k in keys if row.get(k)}
        if data:
            save(day, data | read_day(day))


def latest_values(today, data, keys):
    # 每项独立向前找，0 也是有效值。搜索旧值只用于展示，不记录成新观测。
    values = {k: data[k] for k in keys if data.get(k) is not None}
    if len(values) < len(keys):
        for path in sorted(HISTORY.glob("????-??-??.json"), reverse=True):
            if path.stem >= str(today):
                continue
            previous = json.loads(path.read_text())
            for k in keys:
                if k not in values and previous.get(k) is not None:
                    values[k] = previous[k]
            if len(values) == len(keys):
                break
    return values


def change(today, key, current):
    if current is not None:
        old = read_day(today - 7 * DAY).get(key)
        label = "较上周"
        if old is None:
            label = "较上次"
            old = latest_values(today, {}, (key,)).get(key)
        if old is not None:
            delta = current - old
            return f"{label} {delta:+,}" if delta else f"{label}持平"
    return "较上周 —"


def number(n):
    return f"{n:,}" if n is not None else "—"


def users(data):
    chrome_users, edge_installs = data.get("chrome_users"), data.get("edge_active_installs")
    if chrome_users is not None and edge_installs is not None:
        return chrome_users + edge_installs


def combined_users(today, data):
    current = users(data)
    last = users(read_day(today - 7 * DAY))
    if current is None or last is None:
        return number(current), "较上周 —"
    delta = current - last
    return number(current), f"较上周 {delta:+,}" if delta else "较上周持平"


def install_series(data):
    series = {name: data[k] for name, k in (("Chrome", "installs"), ("Edge", "edge_installs")) if data.get(k)}
    return series, [sum(pair) for pair in zip(*series.values(), strict=True)]


def headline(daily):
    if not daily:
        return "—", ""
    current, last = sum(daily[-7:]), sum(daily[-14:-7])
    if current == last:
        return number(current), "与前 7 天持平"
    if last and current > 2 * last:
        multiple = (current + last // 2) // last
        return number(current), f"是前 7 天的 {number(multiple)} 倍"
    diff = abs(current - last)
    amount = f"{diff / last:,.0%}" if last else number(diff)
    if amount == "0%":
        amount = "不到 1%"
    return number(current), f"比前 7 天{'多' if current > last else '少'} {amount}"


def trend(daily):
    if not daily:
        return []
    first = next((i for i, n in enumerate(daily) if n), len(daily))
    days = min(90, max(30, len(daily) - first))
    return daily[-days:]


def chart(daily, series, end):
    if not daily:
        return '<div class="empty">—</div>'
    days = len(daily)
    start = end - (days - 1) * DAY
    step = 348 / days
    peak = max(daily)
    scale = max(1, peak)
    parts = [f'<svg viewBox="0 0 350 108" role="img" aria-label="近 {days} 天每日新装">']
    for y in (16, 51, 86):
        parts.append(f'<path class="grid" d="M1 {y}H349"/>')
    for i, value in enumerate(daily):
        if not value:
            continue
        d = start + i * DAY
        counts = [(name, values[i - days]) for name, values in series.items()]
        detail = " · ".join(f"{name} {number(n)}" for name, n in counts)
        parts.append(f'<g><title>{d.month}/{d.day} 新装 {number(value)}（{detail}）</title>')
        y = 86
        for name, n in counts:
            if n:
                h = max(1, n * 70 / scale)
                y -= h
                parts.append(f'<rect x="{1 + (i + .125) * step:.1f}" y="{y:.1f}" width="{step * .75:.1f}" '
                             f'height="{h:.1f}" class="{name}"/>')
        parts.append('</g>')
    if peak:
        i = daily.index(peak)
        d = start + i * DAY
        x = min(309, max(41, 1 + (i + .5) * step))
        parts.append(f'<text class="peak" x="{x:.1f}" y="11" text-anchor="middle">'
                     f'{d.month}/{d.day} · {number(peak)}</text>')
    for tick, align in enumerate(("start", "middle", "middle", "end")):
        i = round(tick * (days - 1) / 3)
        d = start + i * DAY
        x = 1 + (i + .5) * step
        parts.append(f'<text x="{x:.1f}" y="103" text-anchor="{align}">{d.month}/{d.day}</text>')
    return "".join(parts) + "</svg>"


def source_rows(sources):
    if not sources:
        return '<div class="empty">—</div>'
    top = max(sources.values()) or 1
    return "".join(
        f'<div class="source"><span>{html.escape(label)}</span>'
        f'<meter min="0" max="{top}" value="{n}" aria-label="{html.escape(label)}"></meter>'
        f'<b>{number(n)}</b></div>' for label, n in sources.items()
    )


def store(data, today, name, metric, title):
    key = name.lower()
    value = data.get(metric)
    public, latest = data.get(key + "_version"), data.get("release")
    pending = ""
    if public and latest:
        def parts(v):
            return tuple(map(int, (v.split(".") + ["0"] * 3)[:4]))
        if parts(latest) > parts(public):
            pending = '<small>审核中</small>'
    stars = data.get(key + "_rating")
    reviews = data.get(key + "_rating_count")
    score = f'<span class="star">★</span> {f"{stars:.1f}" if stars else "—"} · {number(reviews)} 人评分'
    if key == "edge" and stars is None and reviews is not None:
        score = f"{number(reviews)} 人评分" if reviews else "暂无评分"
    total = data.get(key + "_total")
    cumulative = f'<div class="meta">累计安装 {number(total)}</div>' if total is not None else ""
    return f"""<section>
<h2>{name} {title}</h2>
<div class="current"><b>{number(value)}</b> <span>{change(today, metric, value)}</span></div>
{cumulative}
<div class="meta">{score}</div>
<div class="meta">版本 {html.escape(public or "—")} {pending}</div>
</section>"""


def site_summary(today, data):
    values = latest_values(today, data, SEARCH)
    overview, traffic = [], []
    if data.get("visits") is not None:
        overview.append(f'7 天访问 <b>{number(data["visits"])}</b>')
    indexed = []
    for engine, name in ENGINES.items():
        key = engine + "_indexed"
        if key in values:
            indexed.append(f"{name} <b>{number(values[key])}</b>")
        metrics = []
        for field, label in [("impressions", "展示"), ("clicks", "点击")]:
            key = f"{engine}_28d_{field}"
            if key in values:
                metrics.append(f"{label} <b>{number(values[key])}</b>")
        if metrics:
            traffic.append(name + "，".join(metrics))
    if indexed:
        overview.append("收录 " + " / ".join(indexed))
    lines = [" · ".join(overview)] if overview else []
    if traffic:
        lines.append("近 28 天 · " + " · ".join(traffic))
    return '<div class="site">官网 ' + "<br>".join(lines) + "</div>" if lines else ""


STYLE = """
:root{color-scheme:light dark;--bg:#fff;--ink:#152c32;--sub:#526970;--line:#e1eaeb;
 --accent:#00796f;--edge:#6d79d6;--tint:#eff7f6;--gold:#ac620c;--notice:#fff2db}
@media(prefers-color-scheme:dark){
 :root{--bg:#101b1f;--ink:#ecf5f5;--sub:#a7bbbf;--line:#2c4046;--accent:#64dfc6;
 --edge:#969fff;--tint:#1a2d32;--gold:#ffca7b;--notice:#432f18}}
*{box-sizing:border-box}
body{margin:0 auto;max-width:580px;padding:20px;background:var(--bg);color:var(--ink);
 font:14px/1.45 system-ui,"Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums}
header,h2,.installs,.breakdown,.social{display:flex;align-items:center;justify-content:space-between;gap:6px}
header{margin-bottom:13px;font-size:16px}
header b{display:flex;align-items:center;gap:8px}
header b:before{content:"";background:var(--accent);width:15px;height:16px;
 clip-path:polygon(0 100%,0 65%,24% 65%,24% 100%,38% 100%,38% 34%,62% 34%,62% 100%,76% 100%,76% 0,100% 0,100% 100%)}
time,h2 span,.current span,.meta,.social,.site,.summary span,.installs span{font-size:12px;color:var(--sub);font-weight:400}
h1,h2{margin:0;font-size:15px;font-weight:650}
.summary{display:grid;grid-template-columns:1fr 1fr;margin:0 0 12px;font-size:15px;font-weight:650}
.summary span{margin-left:5px}
.summary b{display:block;font-size:38px;letter-spacing:-.035em;line-height:1.18}
.summary>div{padding-left:15px}
.installs{margin-top:13px;font-weight:650}
.installs b{font-size:21px}
.breakdown{flex-wrap:wrap;font-size:13px;color:var(--sub)}
.breakdown b{color:var(--accent);font-weight:600}
.stores{display:grid;grid-template-columns:1fr 1fr;background:var(--tint);border-radius:15px;padding:10px 0}
.stores section{padding-left:15px}
.stores section+section{border-left:1px solid var(--line)}
.stores h2{font-size:14px}
.current{display:flex;align-items:baseline;gap:8px;margin:3px 0 4px;flex-wrap:wrap}
.current b{font-size:25px;line-height:1.25}
.meta{line-height:1.6}
.star,small{color:var(--gold)}
small{background:var(--notice);padding:2px 5px;margin-left:3px;border-radius:5px;font-size:11px;font-weight:600}
.trend,.sources{margin:13px 0}
.legend{display:flex;gap:12px;align-items:center}
.legend i{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:4px}
.Chrome{fill:var(--accent);background:var(--accent)}.Edge{fill:var(--edge);background:var(--edge)}
svg{display:block;width:100%;margin-top:5px}
.grid{stroke:var(--line)}
text{font-size:11px;fill:var(--sub)}.peak{font-weight:650;fill:var(--ink)}
.sources h2{margin-bottom:6px}
.source{display:grid;align-items:center;grid-template-columns:6.2em 1fr 3em;gap:9px;line-height:1.85}
.source b{text-align:right;font-weight:600}
meter{appearance:none;width:100%;height:6px;background:var(--tint);border:none;border-radius:8px}
meter::-webkit-meter-bar{background:var(--tint);border:none}
meter::-webkit-meter-optimum-value{background:var(--accent);border-radius:8px}
meter::-moz-meter-bar{background:var(--accent);border-radius:8px}
.social,.site{border-top:1px solid var(--line);padding:11px 0}
.social{justify-content:space-around;font-size:14px}
.social b{color:var(--ink);font-size:17px;margin-left:5px}
.site{padding-bottom:0;text-align:center;font-size:clamp(11px,3.4vw,14px);line-height:1.8}
.site b{color:var(--ink)}
.empty{text-align:center;color:var(--sub);padding:16px}
@media(max-width:370px){body{padding:14px}.stores section,.summary>div{padding-left:9px}.current{gap:4px}
 .breakdown,.legend{font-size:12px;gap:4px}.installs b{font-size:19px}.summary b{font-size:34px}}
"""


def render(now, data):
    today = now.date()
    end = date.fromisoformat(data["install_end"])
    series, daily = install_series(data)
    active, delta = combined_users(today, data)
    cumulative = None
    if data.get("chrome_total") is not None and data.get("edge_total") is not None:
        cumulative = data["chrome_total"] + data["edge_total"]
    total, comparison = headline(daily)
    prefix = next(iter(series)) + " " if len(series) == 1 else ""
    detail = "" if prefix else " · ".join(f"{name} {number(sum(values[-7:]))}" for name, values in series.items())
    cutoff = f"截至 {end.month}/{end.day}" if end < today - DAY else ""
    legend = "".join(f'<span><i class="{name}"></i>{name}</span>' for name in series)
    shown = trend(daily)
    period = f"近 {len(shown)} 天" if shown else ""
    return f"""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>投稿追踪 · 统计</title><style>{STYLE}</style></head>
<body>
<header><b>投稿追踪</b><time>{now:%m 月 %d 日 %H:%M} 更新</time></header>
<main>
<div class="summary">
<h1>在用 <span>{delta}</span><b>{active}</b></h1>
<div>累计安装<b>{number(cumulative)}</b></div>
</div>
<div class="stores">
{store(data, today, "Chrome", "chrome_users", "每周用户")}
{store(data, today, "Edge", "edge_active_installs", "活跃安装")}
</div>
<div class="installs"><div>{prefix}近 7 天新装 <b>{total}</b></div><span>{cutoff}</span></div>
<div class="breakdown">{detail}<b>{comparison}</b></div>
<section class="trend"><h2>每日新装 <span class="legend">{legend}<span>{period}</span></span></h2>
{chart(shown, series, end)}</section>
<section class="sources"><h2>Chrome 新装来源 <span>近 7 天</span></h2>
{source_rows(data.get("sources"))}</section>
<div class="social"><span>GitHub 星标 <b>{number(data.get('github_stars'))}</b></span>
<span>待处理反馈 <b>{number(data.get('feedback'))}</b></span></div>
{site_summary(today, data)}
</main></body></html>"""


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
        sys.modules[__name__], HISTORY=Path(tmp), fetch=fake_fetch, feedback=lambda: 0,
        site=lambda day: None, google_search=lambda day: {}, bing_index=lambda: {}, bing_traffic=lambda day: {},
        ga4=lambda day: {"installs": [0] * 89 + [3], "sources": {"<测试>": 3}},
    ):
        save(today - 7 * DAY, {"chrome_users": 70, "edge_active_installs": 30, "bing_indexed": 2})
        save(today - DAY, {"google_indexed": 0})
        assert combined_users(today, {"chrome_users": 80, "edge_active_installs": 40}) == ("120", "较上周 +20")
        assert combined_users(today, {"edge_active_installs": 40}) == ("—", "较上周 —")
        assert latest_values(today, {}, SEARCH) == {"google_indexed": 0, "bing_indexed": 2}
        data = collect(now.date())
        page = render(now, data)
        assert "Chrome 近 7 天新装" in page and "截至" not in page
        for lag in (-1, 0, 2, 7, 8):
            end = today - (lag + 1) * DAY
            days = {str(end - DAY): 4, str(end): 2}
            (HISTORY / "edge-daily.json").write_text(json.dumps({"daily": days, "total": 6}))
            sample = data | edge_history(today)
            markup = render(now, sample)
            if lag > 7:
                assert "edge_installs" not in sample and "Chrome 近 7 天新装" in markup
            else:
                assert sample["install_end"] == str(min(today - DAY, end))
                assert sum(sample["edge_installs"]) == (4 if lag < 0 else 6)
                assert 'class="Edge"' in markup
            assert ("截至" in markup) == (0 < lag <= 7)
    assert headline([37] + [0] * 12 + [1243])[1] == "是前 7 天的 34 倍"
    assert headline([10] + [0] * 12 + [20])[1] == "比前 7 天多 100%"
    assert "近 30 天" in page and "点击" not in page and "7 天访问" not in page
    assert len(trend([0] * 43 + [1] * 47)) == 47 and len(trend([1] * 90)) == 90
    assert data.get("chrome_users") is None and data.get("edge_active_installs") is None
    assert data["edge_rating_count"] == 1 and data["edge_rating"] == 5
    assert page.count('class="current"><b>—</b>') == 2
    assert "GitHub 星标 <b>42</b>" in page and "待处理反馈 <b>0</b>" in page
    assert "<script" not in page and "&lt;测试&gt;" in page and "<svg" in page
    print("离线检查通过")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="离线模拟请求超时和乱码")
    mode.add_argument("--import-history", action="store_true", help="只从标准输入导入历史 CSV")
    args = parser.parse_args()
    if args.check:
        offline_check()
        return
    if args.import_history:
        import_history(sys.stdin)
        return
    now = datetime.now(BEIJING)
    today = now.date()
    # 保留本日导入的搜索数据，展示时再补齐较早的值。
    data = {k: v for k, v in read_day(today).items() if k in SEARCH}
    data.update(collect(today))
    page = render(now, data)
    save(today, data)
    atomic_write(PAGE, page, 0o644)
    print(f"{now:%Y-%m-%d %H:%M} 已更新，趋势 {len(trend(install_series(data)[1]))} 天")


if __name__ == "__main__":
    main()

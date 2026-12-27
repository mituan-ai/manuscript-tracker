"""生成投稿追踪私人看板。日志中不记录请求和响应正文。"""

import argparse
import csv
import html
import json
import os
import re
import sys
import tempfile
from collections import Counter
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from urllib.parse import urlencode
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
REPO = "https://api.github.com/repos/mituan-ai/manuscript-tracker"
ISSUES = "https://api.github.com/search/issues?" + urlencode({
    "q": "repo:mituan-ai/manuscript-tracker-feedback is:issue is:open", "per_page": 1
})
SEARCH = ("google_indexed", "bing_indexed", "baidu_indexed", "google_28d_impressions")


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


def edge():
    data = api(EDGE)
    if data["crxId"] != EDGE_ID:
        raise ValueError("扩展不匹配")
    n = count(data["ratingCount"])
    return dict(edge_active_installs=count(data["activeInstallCount"]), edge_rating_count=n,
                edge_rating=rating(data.get("averageRating"), n), edge_version=version(data.get("version")))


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


def ga4(today):
    config = json.loads((CONFIG / "ga4.store.json").read_text())
    prop = config.pop("property_id")
    auth = api("https://oauth2.googleapis.com/token", form=True,
               data={**config, "grant_type": "refresh_token"})
    # 属性按当地时间分桶。多取边界各一天，小时转为北京时间后只保留昨天为止的完整日。
    start = today - 90 * DAY
    report = api(f"https://analyticsdata.googleapis.com/v1beta/properties/{prop}:runReport",
                 token=auth["access_token"], data={
                     "dateRanges": [{"startDate": str(start - DAY), "endDate": str(today)}],
                     "dimensions": [{"name": k} for k in ("date", "hour", "sessionSource")],
                     "metrics": [{"name": "eventCount"}],
                     "dimensionFilter": {"filter": {"fieldName": "eventName", "stringFilter": {
                         "matchType": "EXACT", "value": "install_success"}}},
                     "limit": 100000,
                 })
    zone = ZoneInfo(report["metadata"]["timeZone"])
    rows = report.get("rows", [])
    if len(rows) != report.get("rowCount", 0):
        raise ValueError("报表不完整")
    daily, sources = [0] * 90, Counter()
    for row in rows:
        day, hour, source = (d["value"] for d in row["dimensionValues"])
        local = datetime.strptime(day + hour, "%Y%m%d%H").replace(tzinfo=zone)
        bj = local.astimezone(BEIJING).date()
        if start <= bj < today:
            n = count(int(row["metricValues"][0]["value"]))
            daily[(bj - start).days] += n
            if bj >= today - 7 * DAY:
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


def collect(today):
    data = {}
    for name, load in [
        ("Chrome", chrome), ("Edge", edge),
        ("GA4", lambda: ga4(today)),
        ("GitHub", lambda: {"github_stars": count(api(REPO)["stargazers_count"])}),
        ("Release", lambda: {"release": version(api(REPO + "/releases/latest")["tag_name"])}),
        ("反馈", lambda: {"feedback": feedback()}),
        ("官网", lambda: {"visits": site(today)}),
    ]:
        try:
            data.update(load())
        except Exception as exc:
            # 各数据源独立失败，错误正文可能含凭据或私有内容。
            print(name, type(exc).__name__, getattr(exc, "code", ""), file=sys.stderr)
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


def change(today, key, current):
    if current is not None:
        old = read_day(today - 7 * DAY).get(key)
        label = "较上周"
        if old is None:
            label = "较上次"
            for path in sorted(HISTORY.glob("????-??-??.json"), reverse=True):
                if path.stem < str(today):
                    old = json.loads(path.read_text()).get(key)
                    if old is not None:
                        break
        if old is not None:
            delta = current - old
            return f"{label} {delta:+,}" if delta else f"{label}持平"
    return "较上周 —"


def number(n):
    return f"{n:,}" if n is not None else "—"


def headline(daily):
    if not daily:
        return "—", ""
    current, last = sum(daily[-7:]), sum(daily[-14:-7])
    if current == last:
        return number(current), "与前 7 天持平"
    diff = abs(current - last)
    amount = f"{diff / last:,.0%}" if last else number(diff)
    if amount == "0%":
        amount = "不到 1%"
    return number(current), f"比前 7 天{'多' if current > last else '少'} {amount}"


def chart(daily, today):
    if not daily:
        return '<div class="empty">—</div>'
    peak = max(daily)
    scale = max(1, peak)
    parts = ['<svg viewBox="0 0 350 108" role="img" aria-label="近 90 天 Chrome 每日新装">']
    for y in (16, 51, 86):
        parts.append(f'<path class="grid" d="M1 {y}H349"/>')
    for i, value in enumerate(daily):
        if value:
            h = max(1, value * 70 / scale)
            d = today - (90 - i) * DAY
            parts.append(f'<rect x="{i * 3.88 + 1:.1f}" y="{86 - h:.1f}" width="2.85" '
                         f'height="{h:.1f}" rx="1" class="{"recent" if i >= 83 else "bar"}">'
                         f'<title>{d.month}/{d.day} 新装 {number(value)}</title></rect>')
    if peak:
        i = daily.index(peak)
        d = today - (90 - i) * DAY
        x = min(309, max(41, i * 3.88 + 2))
        parts.append(f'<text class="peak" x="{x:.1f}" y="11" text-anchor="middle">'
                     f'{d.month}/{d.day} · {number(peak)}</text>')
    for offset, x, align in [(90, 1, "start"), (60, 118, "middle"), (30, 235, "middle"), (1, 349, "end")]:
        d = today - offset * DAY
        parts.append(f'<text x="{x}" y="103" text-anchor="{align}">{d.month}/{d.day}</text>')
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
    reviews = number(data.get(key + "_rating_count"))
    return f"""<section>
<h2>{name} {title}</h2>
<div class="current"><b>{number(value)}</b> <span>{change(today, metric, value)}</span></div>
<div class="meta"><span class="star">★</span> {f'{stars:.1f}' if stars else '—'} · {reviews} 人评分</div>
<div class="meta">版本 {html.escape(public or "—")} {pending}</div>
</section>"""


STYLE = """
:root{color-scheme:light dark;--bg:#fff;--ink:#152c32;--sub:#526970;--line:#e1eaeb;
 --accent:#00796f;--past:#80b9b5;--tint:#eff7f6;--gold:#ac620c;--notice:#fff2db}
@media(prefers-color-scheme:dark){
 :root{--bg:#101b1f;--ink:#ecf5f5;--sub:#a7bbbf;--line:#2c4046;--accent:#64dfc6;
 --past:#467f7e;--tint:#1a2d32;--gold:#ffca7b;--notice:#432f18}}
*{box-sizing:border-box}
body{margin:0 auto;max-width:580px;padding:20px;background:var(--bg);color:var(--ink);
 font:14px/1.45 system-ui,"Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums}
header,h2,.summary,.social,.site{display:flex;align-items:center;justify-content:space-between;gap:6px}
header{margin-bottom:18px;font-size:16px}
header b{display:flex;align-items:center;gap:8px}
header b:before{content:"";background:var(--accent);width:15px;height:16px;
 clip-path:polygon(0 100%,0 65%,24% 65%,24% 100%,38% 100%,38% 34%,62% 34%,62% 100%,76% 100%,76% 0,100% 0,100% 100%)}
time,h2 span,.current span,.meta,.social,.site{font-size:12px;color:var(--sub);font-weight:400}
h1,h2{margin:0;font-size:15px;font-weight:650}
.summary{justify-content:start;gap:14px;margin:1px 0 14px;color:var(--accent);font-weight:600}
.summary b{font-size:44px;letter-spacing:-.04em;line-height:1.15;color:var(--ink)}
.stores{display:grid;grid-template-columns:1fr 1fr;background:var(--tint);border-radius:15px;padding:13px 0}
.stores section{padding-left:15px}
.stores section+section{border-left:1px solid var(--line)}
.stores h2{font-size:14px}
.current{display:flex;align-items:baseline;gap:8px;margin:3px 0 4px;flex-wrap:wrap}
.current b{font-size:25px;line-height:1.25}
.meta{line-height:1.7}
.star,small{color:var(--gold)}
small{background:var(--notice);padding:2px 5px;margin-left:3px;border-radius:5px;font-size:11px;font-weight:600}
.trend,.sources{margin:16px 0}
svg{display:block;width:100%;margin-top:5px}
.grid{stroke:var(--line)}.bar{fill:var(--past)}.recent{fill:var(--accent)}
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
.social b,.site b{color:var(--ink);font-size:17px}
.social b{margin-left:5px}
.site{padding-bottom:0;text-align:center;font-size:clamp(10px,3vw,13px)}
.site b{display:block;font-size:15px;margin-top:3px}
.empty{text-align:center;color:var(--sub);padding:16px}
@media(max-width:370px){body{padding:14px}.stores section{padding-left:9px}.current{gap:4px}.summary{gap:8px;font-size:13px}}
"""


def render(now, data):
    today = now.date()
    daily = data.get("installs")
    total, comparison = headline(daily)
    indexed = " / ".join(number(data.get(k)) for k in SEARCH[:3])
    return f"""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>投稿追踪 · 统计</title><style>{STYLE}</style></head>
<body>
<header><b>投稿追踪</b><time>{now:%m 月 %d 日 %H:%M} 更新</time></header>
<main>
<h1>Chrome 近 7 天新装</h1>
<div class="summary"><b>{total}</b> {comparison}</div>
<div class="stores">
{store(data, today, "Chrome", "chrome_users", "每周用户")}
{store(data, today, "Edge", "edge_active_installs", "活跃安装")}
</div>
<section class="trend"><h2>每日新装 <span>Chrome · 近 90 天</span></h2>
{chart(daily, today)}</section>
<section class="sources"><h2>新装来源 <span>Chrome · 近 7 天</span></h2>
{source_rows(data.get("sources"))}</section>
<div class="social"><span>GitHub 星标 <b>{number(data.get('github_stars'))}</b></span>
<span>待处理反馈 <b>{number(data.get('feedback'))}</b></span></div>
<div class="site"><span>官网 7 天访问<b>{number(data.get('visits'))}</b></span>
<span>谷歌 / 必应 / 百度收录<b>{indexed}</b></span>
<span>谷歌 28 天展示<b>{number(data.get('google_28d_impressions'))}</b></span>
<span>点击<b>—</b></span></div>
</main></body></html>"""


def offline_check():
    from unittest.mock import patch

    def fake_fetch(url, **kwargs):
        if url == CHROME:
            raise TimeoutError
        if url == EDGE:
            return "�乱码"
        if url == REPO:
            return '{"stargazers_count": 42}'
        return '{"tag_name": "<script>bad()</script>"}'

    now = datetime(2026, 12, 27, 9, tzinfo=BEIJING)
    with patch.multiple(sys.modules[__name__], fetch=fake_fetch, feedback=lambda: 0,
                        site=lambda day: None, ga4=lambda day: {"installs": [0] * 89 + [3],
                                                              "sources": {"<测试>": 3}}):
        data = collect(now.date())
        page = render(now, data)
    assert data.get("chrome_users") is None and data.get("edge_active_installs") is None
    assert page.count('class="current"><b>—</b>') == 2
    assert "GitHub 星标 <b>42</b>" in page and "待处理反馈 <b>0</b>" in page
    assert "<script" not in page and "&lt;测试&gt;" in page and "<svg" in page
    print("离线检查通过，Chrome 与 Edge 留空，GitHub 星标 42，反馈 0，趋势 90 天，HTML 已转义")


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
    # 仅沿用本日手工采集的搜索数据，实时来源失败时留空。
    data = {k: v for k, v in read_day(today).items() if k in SEARCH}
    data.update(collect(today))
    page = render(now, data)
    save(today, data)
    atomic_write(PAGE, page, 0o644)
    print(f"{now:%Y-%m-%d %H:%M} 已更新，趋势 {len(data.get('installs', []))} 天")


if __name__ == "__main__":
    main()

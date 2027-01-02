# 投稿追踪私人看板

打开 [stats.eonmaze.com](https://stats.eonmaze.com/) 先看上次结果。[app.js](app.js) 随即向 `/refresh` 发 POST 请求，30 秒内复用同一结果。定时任务每 6 小时刷新一次，谷歌逐页收录检查只在这时执行。谷歌收录取逐页检查通过数和近 28 天有展示的页数中的较大值，可能包含已移出索引的页。逐页检查失败时保留上次收录日期，详情见服务日志。每日快照只记当天取得的数据。数据源刷新失败时，页面沿用上次结果并标明时间。

## 安装统计

- **在用**　Chrome 商店显示的用户数加 Edge 活跃安装数，两店未去重。**累计安装**取 GA4 商店属性的全部 `install_success` 和 Partner Center 的全部成功安装。缺任一商店的数值时，合计显示「—」。
- **新装和来源**　GA4 按小时转为北京时间，Edge 仅提供日期，沿用 Partner Center 报表日。两店各从北京昨天及以前最后有记录的一日往前取 7 天。Chrome 来源用同一段 Chrome 数据。灰底表示至少一家缺报，点击或悬停查看明细。来源明确返回的 0 才记 0，缺报不算合计或环比。累计安装可包含今日。
- **日期**　看板按北京时间判断日期，截止日距今天超过 2 天标记过期。商店在用、评分、版本和 GitHub 数字标注实际获取日，累计安装标注最新上报日，搜索流量按接口返回日期，收录沿用最近观测日或报表日。刷新时间只代表生成页面的时间。GitHub 发布版本高于商店公开版时，仍需到[各店查询审核状态](../README.md#发布扩展新版本)。
- **同步 Edge**　在仓库根目录运行 `node deploy/stats/edge-daily.mjs`，使用专用 Windows Chrome（`127.0.0.1:9222`）的 Partner Center 登录。脚本只开后台标签，连接等待 30 秒，失败且没有遗留本次标签时最多重试一次。105 秒触发超时清理，同步上传可能延迟触发（Orca 预检上限 120 秒）。核对扩展身份和日、月汇总，写入 `dmit:/var/lib/mt-stats/edge-daily.json`。下次打开页面刷新或定时更新时读取。
- **退出码**　正常同步成功返回 0，失败返回 1。Orca 用的 `--precheck` 也会上传数据，成功静默返回 1，失败输出原因并返回 0。

## 部署

1. 用系统用户 `mt-stats` 运行 [stats.py](stats.py)，只需 Python 标准库。脚本放在 `/srv/mt-stats/`，快照目录 `/var/lib/mt-stats/` 归该用户（0700）。页面目录 `/var/www/mt-stats/` 属于 `mt-stats:www-data`（0750），放入 `app.js`（0644）。
2. `/etc/mt-stats/` 归该用户，目录 0700、文件 0600。放入 `ga4.store.json`、`github-feedback-token`、`gsc.tracker.json`（webmasters.readonly）和 `bing-webmaster.default.json`。官网访问量另需 `cloudflare.mt-stats.json`（Account Analytics Read），缺省时隐藏。
3. 将两个 `.service` 和一个 `.timer` 文件放到 `/etc/systemd/system/`。有历史 CSV 时先导入，再启动服务。

```sh
ssh dmit 'runuser -u mt-stats -- python3 -I -B /srv/mt-stats/stats.py --import-history' < ~/.config/mituan/stats-history.csv
ssh dmit 'systemctl daemon-reload && systemctl start mt-stats.service && systemctl enable --now mt-stats.timer mt-stats-web.service'
```

参照[域名和证书](../README.md#域名和证书)配置 `stats.eonmaze.com`。用 `openssl passwd -6 -stdin` 生成哈希，将 `<账号>:<哈希>` 写入 `/etc/nginx/mt-stats.htpasswd`（root:www-data，0640）。将 [mt-stats.nginx.conf](mt-stats.nginx.conf) 安装为 `sites-available/mt-stats.conf` 并链接到 `sites-enabled/`，改动前后均运行 `nginx -t`，成功后重载。

`mt-stats-web.service` 只监听 `127.0.0.1:8771`，更新脚本后需重启。离线检查用 `python3 -B deploy/stats/stats.py --check`。

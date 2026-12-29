# 投稿追踪私人看板

打开 [stats.eonmaze.com](https://stats.eonmaze.com/) 先看上次结果。[app.js](app.js) 随即向 `/refresh` 发 POST 请求，30 秒内复用同一结果。定时任务每 6 小时刷新一次，谷歌逐页收录检查只在这时执行。每日快照只记当天取得的数据。数据源刷新失败时，页面沿用上次结果并标明时间。

## 安装统计

- **在用**　Chrome 商店显示的用户数加 Edge 活跃安装数。**累计安装**取 GA4 商店属性的全部 `install_success` 和 Partner Center 的全部成功安装。缺任一商店的数值时，合计显示「—」。
- **新装和来源**　GA4 按小时转为北京时间。7 天新装、30 至 90 天趋势和 Chrome 来源均截至 Edge 最新日期和昨天中较早的一天。Edge 日报缺失或比昨天落后超过 7 天时，这三项只展示截至昨天的 Chrome 数据。累计安装不受这个截止日影响。
- **同步 Edge**　在仓库根目录运行 `node deploy/stats/edge-daily.mjs`，使用专用 Windows Chrome（`127.0.0.1:9222`）的 Partner Center 登录。脚本核对扩展身份和日、月汇总，写入 `dmit:/var/lib/mt-stats/edge-daily.json`。下次打开页面刷新或定时更新时读取。
- **退出码**　正常同步成功返回 0，失败返回 1。Orca 用的 `--precheck` 也会上传数据，成功静默返回 1，失败输出原因并返回 0。

## 部署

1. 用系统用户 `mt-stats` 运行 [stats.py](stats.py)，只需 Python 标准库。脚本放在 `/srv/mt-stats/`，快照目录 `/var/lib/mt-stats/` 归该用户（0700）。页面目录 `/var/www/mt-stats/` 属于 `mt-stats:www-data`（0750），放入 `app.js`（0644）。
2. `/etc/mt-stats/` 归该用户，目录 0700、文件 0600。放入 `ga4.store.json`、`github-feedback-token`、`gsc.tracker.json`（webmasters.readonly）和 `bing-webmaster.default.json`。官网访问量另需 `cloudflare.mt-stats.json`（Account Analytics Read），缺省时隐藏。
3. 将两个 `.service` 和一个 `.timer` 文件放到 `/etc/systemd/system/`。有历史 CSV 时先导入，再启动服务。

```sh
ssh dmit 'runuser -u mt-stats -- python3 -I -B /srv/mt-stats/stats.py --import-history' < ~/.config/mituan/stats-history.csv
ssh dmit 'systemctl daemon-reload && systemctl start mt-stats.service && systemctl enable --now mt-stats.timer mt-stats-web.service'
```

参照[域名和证书](../README.md#域名和证书)配置 `stats.eonmaze.com`。登录信息在本机 `~/.config/credentials/mt-stats.default.json`。用 `openssl passwd -6 -stdin` 生成哈希，将 `<账号>:<哈希>` 写入 `/etc/nginx/mt-stats.htpasswd`（root:www-data，0640）。将 [mt-stats.nginx.conf](mt-stats.nginx.conf) 安装为 `sites-available/mt-stats.conf` 并链接到 `sites-enabled/`，改动前后均运行 `nginx -t`，成功后重载。

`mt-stats-web.service` 只监听 `127.0.0.1:8771`，更新脚本后需重启。离线检查用 `python3 -B deploy/stats/stats.py --check`。

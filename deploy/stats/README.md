# 投稿追踪私人看板

[stats.eonmaze.com](https://stats.eonmaze.com/) 打开时先显示上次生成的页面，`app.js` 随即请求 `/refresh`，由常驻的 `mt-stats-web.service`（只听 127.0.0.1:8771）并行现拉各数据源并返回新页面，30 秒内的重复请求复用同一结果。拉不到的项沿用最近一次的值，页面注明是哪一次的数据。逐页检查谷歌收录要半分钟以上，只由每 6 小时的定时任务完成，定时任务也兜底刷新其他数据。每天的快照只记当天拿到的值。在用人数为 Chrome 每周用户加 Edge 活跃安装。累计安装取 GA4 商店属性的全部 install_success 和 Partner Center 的全部成功安装。

本机运行 `node deploy/stats/edge-daily.mjs`，复用专用 Chrome（127.0.0.1:9222）的 Partner Center 登录态。脚本核对扩展身份及逐日和月度汇总，向 DMIT 原子写入 `/var/lib/mt-stats/edge-daily.json`，由下一次定时更新读取。正常运行成功退出 0、失败退出 1。Orca 预检加 `--precheck`，成功静默退出 1、失败输出一行原因并退出 0。

GA4 按小时转为北京时间。近 7 天新装、30 至 90 天趋势和 Chrome 来源均截至 Edge 最新日期与昨天中较早的一天。缺少 Edge 数据或比昨天落后超过 7 天时，这三项只展示截至昨天的 Chrome 数据。

- 系统用户 `mt-stats` 运行 `/srv/mt-stats/stats.py`，只用 Python 3 标准库。快照目录 `/var/lib/mt-stats` 为 700，页面目录 `/var/www/mt-stats` 为 `mt-stats:www-data`、750。
- `/etc/mt-stats/` 归该用户，目录 700、文件 600。放 `ga4.store.json`、`github-feedback-token`、`gsc.tracker.json`（仅 webmasters.readonly）、`bing-webmaster.default.json` 和可选的 `cloudflare.mt-stats.json`（仅 Account Analytics Read）。缺少只读令牌时隐藏官网访问量。
- 三个 systemd 文件放入 `/etc/systemd/system/`，`app.js` 放入 `/var/www/mt-stats/`（644）。更新 `stats.py` 后要重启 `mt-stats-web.service`。首次导入和启动用以下命令。

```sh
ssh dmit 'runuser -u mt-stats -- python3 -I -B /srv/mt-stats/stats.py --import-history' < ~/.config/mituan/stats-history.csv
ssh dmit 'systemctl daemon-reload && systemctl start mt-stats.service && systemctl enable --now mt-stats.timer mt-stats-web.service'
```

域名沿用 report 的代理、8443 回源规则及 ACME webroot。登录信息在本机 `~/.config/credentials/mt-stats.default.json`，服务器仅存 `openssl passwd -6 -stdin` 生成的哈希，放在 `/etc/nginx/mt-stats.htpasswd`（root:www-data，640）。安装 `mt-stats.nginx.conf` 为 `sites-available/mt-stats.conf` 并链接到 `sites-enabled/`，改动前后均运行 `nginx -t`，成功后重载。

在仓库根目录运行 `python3 -B deploy/stats/stats.py --check` 可离线检查超时、乱码降级与 HTML 转义。

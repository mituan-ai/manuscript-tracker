# 投稿追踪私人看板

[stats.eonmaze.com](https://stats.eonmaze.com/) 由 DMIT 每 6 小时生成一次，同日覆盖。两店合计为 Chrome 每周用户加 Edge 活跃安装。GA4 按小时转为北京时间，图中显示截至昨天的 30 至 90 天 Chrome 新装。搜索数据逐项沿用最近一次观测，谷歌收录按官网 sitemap 逐页检查，必应取最新 InIndex，百度沿用 CSV。

- 系统用户 `mt-stats` 运行 `/srv/mt-stats/stats.py`，只用 Python 3 标准库。快照目录 `/var/lib/mt-stats` 为 700，页面目录 `/var/www/mt-stats` 为 `mt-stats:www-data`、750。
- `/etc/mt-stats/` 归该用户，目录 700、文件 600。放 `ga4.store.json`、`github-feedback-token`、`gsc.tracker.json`（仅 webmasters.readonly）、`bing-webmaster.default.json` 和可选的 `cloudflare.mt-stats.json`（仅 Account Analytics Read）。缺少只读令牌时隐藏官网访问量。
- 两个 systemd 文件放入 `/etc/systemd/system/`。首次导入和启动用以下命令。

```sh
ssh dmit 'runuser -u mt-stats -- python3 -I -B /srv/mt-stats/stats.py --import-history' < ~/.config/mituan/stats-history.csv
ssh dmit 'systemctl daemon-reload && systemctl start mt-stats.service && systemctl enable --now mt-stats.timer'
```

域名沿用 report 的代理、8443 回源规则及 ACME webroot。登录信息在本机 `~/.config/credentials/mt-stats.default.json`，服务器仅存 `openssl passwd -6 -stdin` 生成的哈希，放在 `/etc/nginx/mt-stats.htpasswd`（root:www-data，640）。安装 `mt-stats.nginx.conf` 为 `sites-available/mt-stats.conf` 并链接到 `sites-enabled/`，改动前后均运行 `nginx -t`，成功后重载。

在仓库根目录运行 `python3 -B deploy/stats/stats.py --check` 可离线检查超时、乱码降级与 HTML 转义。

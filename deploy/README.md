# 扩展发布与服务部署

本机命令在仓库根目录运行。官网、反馈服务和[私人统计看板](stats/README.md)分别部署在 `dmit`。

## 本地开发与测试

- 扩展是 Manifest V3，无需构建。开启浏览器的开发者模式，点「加载解压缩的扩展」，选择仓库根目录。文件改动后点「重新加载」。
- WSL 下用 `npm run deploy` 同步开发副本到 `%USERPROFILE%\Extensions\mituan-dev`。首次加载该目录，之后可用 `npm run e2e:reload` 在专用 Windows Chrome（`127.0.0.1:9222`）重载。开发版保留 `manifest.json` 的 `key`，ID 固定为 `dohmncmimffpejlgnfellofohdnngppm`。
- 用 `npm ci` 安装测试依赖，`npm test` 跑单元测试。真实页面只放在本机 `test/fixtures.local/`，缺样本时只跳过依赖它的用例（全部缺失时跳过 13 项）。新样本要加回归用例。勿提交样本或指向样本的软链接。
- `npm run test:browser` 在隔离的浏览器里跑离线回归。可用 `CHROME_BIN` 指定 Chrome for Testing 可执行文件。
- 要单独查询 ScholarOne，在扩展的 service worker 控制台执行 `tracker.runPlatform('scholarone')`。这会访问投稿网站，结果见「设置 → 运行日志」。

## 发布扩展新版本

1. 更新 `manifest.json` 的版本号、两份 README 的版本徽章和 [triage.py](triage.py) 的 `CURRENT_VERSION`。运行 `npm test`，提交并推送。发布扩展前，将 `report.py` 和 `triage.py` 一起同步到服务器，重启 `mt-report`，确认服务既能接收只含 `journal` 和 `abbr` 的简称建议，也能接收普通反馈。
2. 标题和简短说明随包更新。提交前用[双语商店文案](../docs/promotion/商店文案.md)核对各语言的详细说明，发布脚本不会填写该字段。商店详情、截图和隐私声明分别在 [Edge Partner Center](https://partner.microsoft.com/dashboard/microsoftedge/overview) 和 [Chrome 开发者后台](https://chrome.google.com/webstore/devconsole) 更新。Edge 送审说明取自 [publish-stores.mjs](../scripts/publish-stores.mjs) 的 `NOTES`，提交前核对。
3. 按下方[自动发布](#自动发布)步骤送审。只打包用 `npm run package`，生成的 `dist/manuscript-tracker-<版本>.zip` 已去掉 `key`。
4. 提交审核后打 tag，写 GitHub Release，再[更新官网](#更新官网)。

### 自动发布

在 `~/.config/mituan/stores.env` 填写以下字段，权限设为 `0600`。可用 `MITUAN_STORES_ENV` 指定路径。注释独占一行，凭据不入库。

```ini
EDGE_PRODUCT_ID=15ef34d6-806d-4673-a2c5-2f250d106974
EDGE_CLIENT_ID=
EDGE_API_KEY=
CHROME_PUBLISHER_ID=
CHROME_ITEM_ID=cgegoafnapldoacegnnapjbhpfnmjijo
CHROME_SERVICE_ACCOUNT=~/.config/mituan/chrome-service-account.json
```

- 在 Partner Center 的「Microsoft Edge → 发布 API」创建凭据。API key 到期前在同一页续期。
- 在 Google Cloud Console 启用 Chrome Web Store API，创建不分配角色的服务账号，下载 JSON 密钥。在 Chrome 开发者后台的 Account 页添加该账号邮箱。
- 运行 `npm run publish:stores -- --check` 检查打包和凭据，不上传。Chrome 会查询线上状态，Edge 只检查字段是否已填，有效性在上传时确认。
- 运行 `npm run publish:stores` 依次上传并提交 Edge、Chrome。只发一个商店时追加 `-- --edge` 或 `-- --chrome`。Edge 状态在 Partner Center 查看，Chrome 用 `npm run publish:stores -- --status`。
- Chrome 已有本版草稿时用 `npm run publish:stores -- --chrome --submit-only` 提交现有包。要撤回正在审核的 Chrome 提交，用 `npm run publish:stores -- --chrome --cancel`。

## 更新官网

安装项目依赖后，只生成文件用 `npm run build:site`，构建并发布用 `npm run deploy:site`。

- [build-site.sh](../scripts/build-site.sh) 读取扩展版本，检查中文标题字体，并在线探测两个商店的扩展 ID。商品页可用才显示安装按钮，首次上架后需重新部署。按钮能用不代表本次更新已过审。
- [site-pages.mjs](../scripts/site-pages.mjs) 把首页、状态解读总页和各篇[详解](../docs/promotion/seo-维护.md)、隐私政策各生成英文和中文两版，分别放在 `dist/site/` 和 `dist/site/zh/`。站点地图的日期来自各源文件的 Git 提交。根目录的 `<密钥>.txt` 供 IndexNow 核验，内容是文件名中的 32 位十六进制密钥。
- [deploy-site.sh](../scripts/deploy-site.sh) 默认上传到 `dmit:/var/www/manuscript-tracker.new`，再整体替换站点目录。可用 `SITE_HOST`、`SITE_DIR` 指定主机和目录。发布成功后不留旧版，回滚需从旧提交重新发布。

## 域名和证书

1. 在 Cloudflare 将站点 A / AAAA 记录指向服务器，开启代理，SSL 模式设为 Full。443 已占用，官网的 Origin Rule 用 `(http.host eq "tracker.eonmaze.com" and ssl)` 回源到 8443。反馈服务和统计看板按各自域名配置同样的规则。保留 `and ssl`，让 HTTP 验证仍走 80。
2. 首次签发证书时，先让 nginx 的 80 端口提供 `/var/www/acme` 下的 ACME 验证文件，再运行 `certbot certonly --webroot -w /var/www/acme -d tracker.eonmaze.com`。其他站点替换域名。配置 certbot 自动续期，续期后用 deploy hook 重载 nginx。
3. 将 [nginx.conf](nginx.conf) 放到 `/etc/nginx/sites-available/manuscript-tracker.conf`，链接到 `sites-enabled/`。运行 `nginx -t && systemctl reload nginx` 后发布页面。

## 反馈接收与处理

[report.py](report.py) 将原文、截图和邮箱存到 `/var/lib/mt-report/<编号>.json`，90 天后清理。后台依次创建公开和[私有 Issue](https://github.com/mituan-ai/manuscript-tracker-feedback/issues)，再发 ntfy 通知。回执最多等 6 秒获取公开 Issue 编号。已有报告编号就表示已收件。GitHub 或 ntfy 失败时，5 分钟后重试。

- 公开 Issue 只写类型、平台和版本。私有 Issue 含说明和诊断摘要，字段见 [triage.py](triage.py)。通知优先打开私有 Issue，未建成时打开需登录的报告详情。
- 处理完在公开 Issue 留下可公开的答复，再关闭两边的 Issue。扩展按公开 Issue 的开关状态显示「已收到」或「已处理」，关闭后可读最后一页中仓库所有者的末条评论（最多 1000 字符）。查询结果缓存 10 分钟。
- 收到删除请求时，按报告编号删除服务器上的 `<编号>.*` 和对应的两条 Issue。服务器定时清理不删除 GitHub 记录。

### 部署反馈服务

1. 将 `report.py`、`triage.py` 放到 `/srv/mt-report/`，将 [report.service](report.service) 放到 `/etc/systemd/system/mt-report.service`。服务只监听 `127.0.0.1:8795`。
2. 在 `/etc/systemd/system/mt-report.service.d/` 建立 `notify.conf` 和 `github.conf`（root，0600），分别在 `[Service]` 下设 `Environment=NOTIFY_URL=...` 和 `Environment=GITHUB_TOKEN=...`。使用 fine-grained token，只授予 `manuscript-tracker` 和 `manuscript-tracker-feedback` 的 Issues 读写权限。本机副本为 `~/.config/mituan/github-feedback-token`，到期前续期并替换。
3. 详情页使用账号 `mituan`，密码在操作机 `~/.config/mt-feedback/password`。用 `openssl passwd -6 -stdin` 生成哈希，将 `mituan:<哈希>` 写入 `/etc/nginx/mt-report.htpasswd`（root:www-data，0640）。
4. 先为 `report.eonmaze.com` 配好[域名和证书](#域名和证书)。确认 nginx 有 `snippets/cloudflare-realip.conf`，将 [report.nginx.conf](report.nginx.conf) 安装为 `sites-available/mt-report.conf` 并链接到 `sites-enabled/`。运行 `nginx -t && systemctl reload nginx`。
5. 运行 `systemctl daemon-reload && systemctl restart mt-report`，首次部署再运行 `systemctl enable mt-report`。未登录访问详情页应返回 401。本地离线检查用 `python3 -B deploy/test_feedback.py`。

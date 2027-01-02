# 扩展发布与服务部署

本机命令在仓库根目录运行。官网、反馈服务和[私人统计看板](stats/README.md)分别部署在 `dmit`。

## 本地开发与测试

- 在 Chrome 或 Edge 中开启开发者模式，点「加载解压缩的扩展」，选择仓库根目录。文件改动后点「重新加载」。
- WSL 下用 `npm run deploy` 同步开发副本到 `%USERPROFILE%\Extensions\mituan-dev`。首次加载该目录，之后可用 `npm run e2e:reload` 在专用 Windows Chrome（`127.0.0.1:9222`）重载。开发版保留 `manifest.json` 的 `key`，ID 固定为 `dohmncmimffpejlgnfellofohdnngppm`。
- 用 `npm ci` 安装测试依赖，`npm test` 跑单元测试。真实页面只放在本机 `test/fixtures.local/`，缺样本跳过的用例见测试输出。其中的 `manuscriptmanager/` 子目录一旦存在就要备齐[整套样本](../test/manuscriptmanager.test.mjs)。新样本要加回归用例，勿提交样本或指向它的软链接。
- 成批离线回归由维护者在 AutoDL 上运行 `npm run test:browser`，可用 `CHROME_BIN` 指定 Chrome for Testing。
- Firefox 桌面版需运行 `npm run package -- --firefox`，生成 `dist/manuscript-tracker-<版本>-firefox.zip`。在 WSL 用 `npm run test:firefox` 自动打包并跑 Windows 无头离线测试，`FIREFOX_BIN` 和 `GECKODRIVER` 可指定 Windows 路径。差异见 [Firefox 架构](../docs/firefox-architecture.md)。
- 要单独查询 ScholarOne，在 Chrome 或 Edge 的扩展 service worker 控制台执行 `tracker.runPlatform('scholarone')`。这会访问投稿网站，结果见「设置 → 运行日志」。

## 发布扩展新版本

1. 先用 `npm run publish:stores -- --status` 查 Chrome，在 [Partner Center](https://partner.microsoft.com/dashboard/microsoftedge/overview) 查 Edge。上一版仍有一家未上架时，改动并入待发版，不升号、不重复送审。
2. 发新版时同步更新 `manifest.json`、两份 README 的版本徽章和 [triage.py](triage.py) 的 `CURRENT_VERSION`。运行 `npm test`。改了官网文字时再运行 `python3 -I scripts/make-font-sc.py --check`。提交并推送，核实远端后打 tag。用 `npm run package` 生成已移除 `key` 的 `dist/manuscript-tracker-<版本>.zip`，随 GitHub Release 发布。
3. 备份并[更新反馈服务](#部署反馈服务)，确认普通反馈和只含 `journal`、`abbr` 的简称建议都能收件。再[部署并核实官网](#更新官网)。
4. 对照[双语商店文案](../docs/promotion/商店文案.md)，在 [Chrome 开发者后台](https://chrome.google.com/webstore/devconsole) 和 Partner Center 分语言保存详情，核对 Edge 搜索词、两店截图和隐私声明。标题和简述随包更新。核对 [Edge 送审说明](../scripts/publish-stores.mjs) 的 `NOTES` 后按下节检查并分别送审。上架后核对公开版本和双语页面。

### 自动发布

在 `~/.config/mituan/stores.env` 填写以下字段，权限设为 `0600`。可用 `MITUAN_STORES_ENV` 指定路径。注释独占一行，凭据不入库。

```ini
EDGE_PRODUCT_ID=15ef34d6-806d-4673-a2c5-2f250d106974
EDGE_CLIENT_ID=
EDGE_API_KEY=
CHROME_PUBLISHER_ID=
CHROME_ITEM_ID=cgegoafnapldoacegnnapjbhpfnmjijo
CHROME_SERVICE_ACCOUNT=/path/to/service-account.json
AMO_API_KEY=
AMO_API_SECRET=
```

- 在 Partner Center 的「Microsoft Edge → 发布 API」创建凭据。API key 到期前在同一页续期。
- 在 Google Cloud Console 启用 Chrome Web Store API，创建不分配角色的服务账号，下载 JSON 密钥。在 Chrome 开发者后台的 Account 页添加该账号邮箱。
- 运行 `npm run publish:stores -- --check` 检查打包和凭据，不上传。Chrome 会查询线上状态，Edge 只检查字段是否已填，有效性在上传时确认。
- 分别用 `npm run publish:stores -- --chrome` 和 `npm run publish:stores -- --edge` 送审。不带参数会依次提交 Edge、Chrome，不含 Firefox。
- Chrome 已有本版草稿时用 `npm run publish:stores -- --chrome --submit-only` 提交现有包。要撤回正在审核的 Chrome 提交，用 `npm run publish:stores -- --chrome --cancel`。
- Firefox 单独用 `npm run publish:stores -- --firefox --check` 检查专包、文案、web-ext lint 和 AMO 身份，用 `npm run publish:stores -- --firefox --status` 查询公开版与本版状态。确认可提交后运行 `npm run publish:stores -- --firefox`。
- [AMO 脚本](../scripts/firefox/amo.mjs)首发读取[Firefox 双语条目](../docs/promotion/商店文案.md#firefox)并写入隐私链接。更新只提交新版本，附同版 Release 链接。两者都读取[审核说明](../docs/firefox-amo-notes.md)和[许可](../LICENSE)。保留配置旁的版本记录，请求结果不明时先查状态。

## 更新官网

在保留符号链接的工作树中安装依赖后，只生成文件用 `npm run build:site`，构建并发布用 `npm run deploy:site`。

- [build-site.sh](../scripts/build-site.sh) 读取扩展版本，检查中文标题字体，填入三家商店的固定链接，不联网检查上架状态。发布前分别核实可安装版本。
- [site-pages.mjs](../scripts/site-pages.mjs) 把首页、状态解读总页和各篇[详解](../docs/promotion/seo-维护.md)、隐私政策各生成英文和中文两版，分别放在 `dist/site/` 和 `dist/site/zh/`。站点地图的日期来自各源文件的 Git 提交。根目录的 `<密钥>.txt` 供 IndexNow 核验，内容是文件名中的 32 位十六进制密钥。
- [deploy-site.sh](../scripts/deploy-site.sh) 默认上传到 `dmit:/var/www/manuscript-tracker.new`，再整体替换站点目录。可用 `SITE_HOST`、`SITE_DIR` 指定主机和目录。发布成功后不留旧版，回滚需从旧提交重新发布。

## 域名和证书

1. 在 Cloudflare 将站点 A / AAAA 记录指向服务器，开启代理，SSL 模式设为 Full。443 已占用，官网的 Origin Rule 用 `(http.host eq "tracker.eonmaze.com" and ssl)` 回源到 8443。反馈服务和统计看板按各自域名配置同样的规则。保留 `and ssl`，让 HTTP 验证仍走 80。
2. 首次签发证书时，先让 nginx 的 80 端口提供 `/var/www/acme` 下的 ACME 验证文件，再运行 `certbot certonly --webroot -w /var/www/acme -d tracker.eonmaze.com`。其他站点替换域名。配置 certbot 自动续期，续期后用 deploy hook 重载 nginx。
3. 将 [nginx.conf](nginx.conf) 放到 `/etc/nginx/sites-available/manuscript-tracker.conf`，链接到 `sites-enabled/`。运行 `nginx -t && systemctl reload nginx` 后发布页面。

## 反馈接收与处理

[report.py](report.py) 将原文、截图和邮箱存到 `/var/lib/mt-report/<编号>.json`，自收件起 90 天后清理。后台依次创建公开和[私有 Issue](https://github.com/mituan-ai/manuscript-tracker-feedback/issues)，再发 ntfy 通知。回执最多等 6 秒获取公开 Issue 编号。已有报告编号就表示已收件。GitHub 或 ntfy 失败时，5 分钟后重试。

- 公开 Issue 只写类型、平台和版本。私有 Issue 含说明和诊断摘要，字段见 [triage.py](triage.py)。通知优先打开私有 Issue，未建成时打开需登录的报告详情。
- 处理完在公开 Issue 留下可公开的答复，再关闭两边的 Issue。扩展按公开 Issue 的开关状态显示「已收到」或「已处理」，关闭后可读最后一页中仓库所有者的末条评论（最多 1000 字符）。查询结果缓存 10 分钟。
- 收到删除请求时，按报告编号删除服务器上的 `<编号>.*` 和对应的两条 Issue。服务器定时清理不删除 GitHub 记录。

### 部署反馈服务

1. 将 `report.py`、`triage.py` 放到 `/srv/mt-report/`，将 [report.service](report.service) 放到 `/etc/systemd/system/mt-report.service`。服务只监听 `127.0.0.1:8795`。
2. 在 `/etc/systemd/system/mt-report.service.d/` 建立 `notify.conf` 和 `github.conf`（root，0600），分别在 `[Service]` 下设 `Environment=NOTIFY_URL=...` 和 `Environment=GITHUB_TOKEN=...`。使用 fine-grained token，只授予 `manuscript-tracker` 和 `manuscript-tracker-feedback` 的 Issues 读写权限。令牌到期前续期并替换。
3. 详情页用 `openssl passwd -6 -stdin` 生成哈希，将 `mituan:<哈希>` 写入 `/etc/nginx/mt-report.htpasswd`（root:www-data，0640）。
4. 先为 `report.eonmaze.com` 配好[域名和证书](#域名和证书)。确认 nginx 有 `snippets/cloudflare-realip.conf`，将 [report.nginx.conf](report.nginx.conf) 安装为 `sites-available/mt-report.conf` 并链接到 `sites-enabled/`。运行 `nginx -t && systemctl reload nginx`。
5. 运行 `systemctl daemon-reload && systemctl restart mt-report`，首次部署再运行 `systemctl enable mt-report`。未登录访问详情页应返回 401。本地离线检查用 `python3 -B deploy/test_feedback.py`。

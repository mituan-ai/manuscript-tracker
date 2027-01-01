# 投稿状态解读页维护

官网入口是[中文总页](https://tracker.eonmaze.com/zh/status.html)和[英文总页](https://tracker.eonmaze.com/status.html)。沿用现有静态站和发布流程。只处理有新资料或需要纠正的内容，没有变动时不用重发站点地图。

## 本地新增的双语详解（待发布）

- Editorial Manager · [Submitted to Journal](../../site/status-editorial-manager-submitted-to-journal.html) · [Editor Invited](../../site/status-editorial-manager-editor-invited.html)
- ScholarOne · [Awaiting Reviewer Selection](../../site/status-scholarone-reviewer-selection.html) · [Awaiting Reviewer Scores](../../site/status-scholarone-reviewer-scores.html) · [Awaiting EIC Decision](../../site/status-scholarone-eic-decision.html)

## 新增或修订

1. 搜索 `site/status*.html`，已有相同问题就原址修订，保留总页旧锚点。先看出版商、投稿系统和期刊自己的说明，确认涉及哪本刊、哪个入口、哪一轮。不要从停留天数推断接收率。具体天数要写清起止、工作日或自然日和适用刊物。没公布统一时限就写建议何时再查。
2. 参照 [With Editor](../../site/status-with-editor.html)，在 `site/` 新建 `status-英文短名.html`，短名只用小写英文字母、数字和连字符。每篇有两个 `article`，分别设 `data-l="zh"` 和 `data-l="en"`。各写一个 h1、第一段直接回答问题，接着用 h2 分段，说明作者现在是否要操作、通常等多久、超时找谁。末段用 `p class="sources"` 放可公开访问的依据，不要放私人稿件链接或账号信息。
3. 在 [总页](../../site/status.html) 的 `.guide-links` 加一个相对链接。正文内链也写相对地址。构建会沿用总页的顶栏、文末插件入口和页脚，按 h1 和首段生成标题、简介和 Article 结构化数据，自动生成英文根路径、中文 `/zh/`、canonical、三条 hreflang、站点地图和统计脚本。
4. 先执行以下命令。字体缺字时，使用带 fonttools 和 brotli 的 Python，按 [字体脚本](../../scripts/make-font-sc.py) 指定的思源宋体源文件重新生成，连同 `site/font/chars.txt` 和 `MituanSerifSC.woff2` 一起核对。不要为省字改标题。

```sh
npm ci
python3 -I scripts/make-font-sc.py --check
npm run build:site
node scripts/check-site.mjs
npm test
git diff --check
```

## 部署和收录

1. 复查本次变更和主分支，确认线上没有更新的版本或他人的未合入内容。提交后再按[官网部署说明](../../deploy/README.md#更新官网)执行 `npm run deploy:site`。构建按 Git 提交日期写 lastmod，发布时整体替换站点目录。回滚从之前核实过的提交重建。
2. 执行 `node scripts/check-site.mjs --live`，逐页核对 HTTP 200、标题、描述、语言、canonical、hreflang、结构化数据、总页入口和内链。只在专用 Windows Chrome 通过 CDP 抽查手机宽度、明暗主题、语言切换和安装入口。缓存尚未刷新先比对源站，别在旧页面上提交收录。
3. 在 [Google Search Console](https://search.google.com/search-console/sitemaps?resource_id=sc-domain%3Aeonmaze.com) 选 `eonmaze.com` 网域资源，只提交 `https://tracker.eonmaze.com/sitemap.xml`。复查这一行的读取时间、状态和发现数。不要改同一资源下的其他站点。
4. 在[百度站长普通收录](https://ziyuan.baidu.com/linksubmit/index?site=https%3A%2F%2Ftracker.eonmaze.com)核对所选站点是 `https://tracker.eonmaze.com`。站点地图额度为零时用普通链接提交。从上线前后的 sitemap 比较 loc 和 lastmod，筛出本次确实变动的双语网址，每行一条，按页面实际配额分批。接口和手动提交共享额度，同一批只用一种。已有成功回执的地址不要重复提交。
5. 在维护记录中分开记下部署结果、两家回执、发现数和实际收录状态。提交成功后等搜索引擎抓取，后续再查看索引报告。遇到账号验证、配额或异常时只记录未完成部分和继续步骤，需本人操作的加到[待用户手动](待用户手动.md)。

## 两店说明与版本

维护任务先复查 `npm run publish:stores -- --status` 和 [Partner Center](https://partner.microsoft.com/dashboard/microsoftedge/overview)。若上一版仍有一家未上架，把本次文案并到下一版，不升版、不撤回、不重复送审。两店都上架后按原发版流程操作。

[商店文案](商店文案.md)给出可粘贴的两个语言版本。打包前核对 `_locales` 的标题和短说明，欢迎页和工具栏仍用原名。分别在两店后台保存中英文详情，Edge 同时填搜索词。确认两种语言都保存后再由原发布流程送审。前台上架后核对两种语言的显示内容。详见 [Chrome 更新说明](https://developer.chrome.com/docs/webstore/update)、[Edge 商店字段](https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/publish-extension)和 [Edge 更新审核](https://learn.microsoft.com/en-us/microsoft-edge/extensions/update/update-extension)。

## 2026-12-31 上线记录（北京时间）

9 篇详解的中英文页均已上线。Google Search Console 重新读取 [sitemap](https://tracker.eonmaze.com/sitemap.xml) 成功，发现 24 个网址。实际收录待查。百度站点地图配额为 0，普通收录已接收 9 个中文新页和英文 Under Review 页，当日剩余额度为 0。

下次维护在百度普通收录额度恢复后，只补交下面 8 个英文新页。先核对是否已有后续回执，按剩余额度提交，成功后从这份待办删掉相应网址，无需用户操作。

```text
https://tracker.eonmaze.com/status-ae-recommendation.html
https://tracker.eonmaze.com/status-chinese-journals.html
https://tracker.eonmaze.com/status-decision-in-process.html
https://tracker.eonmaze.com/status-ieee.html
https://tracker.eonmaze.com/status-mdpi.html
https://tracker.eonmaze.com/status-required-reviews-completed.html
https://tracker.eonmaze.com/status-springer.html
https://tracker.eonmaze.com/status-with-editor.html
```

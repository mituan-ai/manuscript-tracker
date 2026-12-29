<p align="center">
  <img src="assets/readme/hero.svg" width="100%" alt="mituan 投稿追踪：所有投稿，一处追踪。自动查询 IEEE、Elsevier 等投稿系统的稿件状态，状态一变就通知你。">
</p>

<p align="center">
  <b>简体中文</b> · <a href="README.en.md">English</a>
</p>

<p align="center">
  <a href="https://tracker.eonmaze.com/">官网</a> ·
  <a href="https://tracker.eonmaze.com/status.html">投稿状态解读</a> ·
  <a href="https://microsoftedge.microsoft.com/addons/detail/hkljgniplahnifceaoaehfkefbcilmpd">Edge 加载项</a> ·
  <a href="https://chromewebstore.google.com/detail/cgegoafnapldoacegnnapjbhpfnmjijo">Chrome 应用商店</a> ·
  <a href="#安装">安装</a> ·
  <a href="#支持范围">支持范围</a> ·
  <a href="https://github.com/mituan-ai/manuscript-tracker/issues/new/choose">反馈问题</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-1.6.7-2b50c0" alt="版本 1.6.7">
  <img src="https://img.shields.io/badge/Edge%20%7C%20Chrome-Manifest%20V3-9c7633" alt="Edge 和 Chrome，Manifest V3">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-PolyForm%20Strict%201.0.0-596070" alt="许可证 PolyForm Strict 1.0.0"></a>
</p>

<p align="center">
  <img src="assets/readme/showcase.png" width="100%" alt="扩展界面：左边是追踪面板，按期刊列出稿件，展开的 TPAMI 稿件显示状态时间线；右边是工具栏弹窗，列出进行中的稿件和所处阶段。">
  <br><sub>左：追踪面板 · 右：工具栏弹窗。截图里的稿件号、标题和人名均为虚构。</sub>
</p>

**mituan 投稿追踪**是一个 Edge / Chrome 扩展。它把各投稿系统的稿件状态汇总到一处。无需注册，查询在本机完成，账号加密保存在浏览器中。界面有简体中文和英文两种，默认跟随系统语言，可在「设置」里切换。

## 核心功能

- **自动登录，后台查询**：按平台提示填写账号或在投稿网站上登录。之后扩展在后台定时查询，不用开着投稿网页。登录过期时，支持自动登录的平台可以用已保存的账号重新登录。
- **按期刊组织**：每本期刊一张卡片，标出每篇稿件所处的阶段：已投稿、编辑处理、审稿中、待决定、需修改、接收或拒稿。每篇稿件都有状态时间线，记录可导出为 Markdown。
- **变化即通知**：状态一变就发桌面通知，也可推送到微信或手机。图标上显示未读数。
- **一键添加其他网站**：在其他投稿网站的稿件列表页点扩展图标，识别到稿件时会出现「追踪这些稿件」。

如果它帮你省了时间，欢迎[在 GitHub 点个 Star](https://github.com/mituan-ai/manuscript-tracker)。

## 支持范围

**IEEE**（TPAMI、TII、ICRA、CDC）、**Elsevier**、**Springer Nature**、**Science**、**Cell Press**、**PLOS**、**Frontiers**、**Wiley**、**MDPI**、**Taylor & Francis**、**ACS**、**PNAS**、**OpenReview**（ICLR、NeurIPS、ICML、TMLR）、**IOP**、**AIP**、**APS**、**Sage**、**Oxford**、**Cambridge**、**IFAC**（Automatica、Control Engineering Practice、IFAC World Congress、IFAC SYSID）。

还支持 The BMJ、Wolters Kluwer、AMS、SIAM、AGU、ASM、GSA、A&A、Inderscience、Editorial System、Dove Medical Press、Ivyspring（IJMS、Theranostics 等）、PeerJ、Optica、JCI（含 JCI Insight）、玛格泰克（地理学报、机械工程学报等）、TCCT（中国控制会议）、EasyChair、IEEE EDS/IES 会议、SciELO 和 Duke UP。

**测试中**　知网采编平台（`*.cbpt.cnki.net`）、科学出版社 SciCloud、中华系列杂志、勤云（中国软科学）、电工技术学报（玛格泰克 JournalX3）、IEICE、SPIE、OAE Publishing、SSPH+（International Journal of Public Health 等）、AME、Scholastica、OJS 2.x（Journal of Environmental Informatics 等）、Tech Science Press IJS（CMC 等）、cmsworkshops（ICASSP 等）、HotCRP、EDAS（IEEE ISIT 等）

### 连接方式

Sage、Oxford、Cambridge、The BMJ、SciELO 和 Duke UP 仅支持使用 ScholarOne 的期刊。PLOS、Cell Press 和 Wolters Kluwer 仅支持使用 Editorial Manager 的期刊。

| 投稿系统 | 怎么连接 |
| --- | --- |
| IEEE Author Portal、ScholarOne、Elsevier 新版投稿、Springer Nature、Wiley、MDPI、AIP | 登录后打开作者中心或稿件列表 |
| Editorial Manager | 在作者主菜单点扩展图标 |
| PaperCept、IFAC PaperPlaza、TCCT | 在「账号」页填写账号 |
| IEEE EDS/IES 会议 | 登录后点扩展图标，或在「账号」页填写账号 |
| IOP、APS | 填稿件号，APS 还需前三位作者之一的姓 |
| IEICE | 填写「Receipt of Manuscript」邮件里的稿件号和密码 |
| cmsworkshops | 填会议代码（如 ICASSP2027）或 Paper Status 网址、稿件号和确认邮件里的查询密码。也可在结果页点扩展图标，只填查询密码 |
| EDAS（测试中） | 在 edas.info 登录后点扩展图标，选「追踪这些稿件」。每次登录都要人机验证，扩展不保存账号、不自动续登 |
| Elsevier 追踪链接、AMS | 打开投稿邮件中的链接，点扩展图标。AMS 录用后也可填写 AMS ID 和 Article ID |
| Ivyspring | 登录各刊网站，在稿件状态页点扩展图标 |
| 玛格泰克 | 新版打开工作桌面或作者文件夹，经典版打开作者首页。点扩展图标，允许后台更新以读取各文件夹 |
| 勤云 | 每次登录都要验证码。在网页上登录后，在作者中心或稿件列表点扩展图标，选「追踪这些稿件」，允许后台更新 |
| 科学出版社 SciCloud | 在各刊作者页点扩展图标 |
| AME | 在期刊的作者列表页点扩展图标，授权后打开其他刊的作者列表即可添加 |
| OJS 2.x（测试中） | 在作者稿件列表页点扩展图标 →「追踪这些稿件」，按刊记住登录 |
| OAE Publishing MESAS | 在 www.oaecenter.com 登录后点扩展图标连接 |
| Scholastica | 在 app.scholasticahq.com 登录后点扩展图标连接，授权后打开已登录的页面即可自动连接 |
| 知网采编平台、OJS 3 等以表格列出稿件的网站 | 在稿件列表页点扩展图标 |
| SPIE AuthorHub、PeerJ、Optica Prism、JCI 等平台 | 在投稿网站的作者页点扩展图标 |

没有你投稿的期刊？在「设置 → 反馈问题」中选「申请支持新网站」，或通过 [GitHub](https://github.com/mituan-ai/manuscript-tracker/issues/new?template=journal.yml) 或[邮件](mailto:mituan@eonmaze.com?subject=%E5%B8%8C%E6%9C%9B%E6%94%AF%E6%8C%81%EF%BC%9A%EF%BC%88%E6%9C%9F%E5%88%8A%E5%90%8D%E7%A7%B0%EF%BC%89&body=%E4%BD%A0%E5%A5%BD%EF%BC%8C%E6%88%91%E5%B8%8C%E6%9C%9B%20mituan%20%E6%8A%95%E7%A8%BF%E8%BF%BD%E8%B8%AA%E6%94%AF%E6%8C%81%E4%B8%8B%E9%9D%A2%E7%9A%84%E6%9C%9F%E5%88%8A%E3%80%82%0A%0A%E6%9C%9F%E5%88%8A%E5%90%8D%E7%A7%B0%EF%BC%9A%0A%E5%87%BA%E7%89%88%E7%A4%BE%EF%BC%9A%0A%E6%8A%95%E7%A8%BF%E7%BD%91%E7%AB%99%E7%BD%91%E5%9D%80%EF%BC%88%E7%99%BB%E5%BD%95%E9%A1%B5%E6%88%96%E9%A6%96%E9%A1%B5%E5%8D%B3%E5%8F%AF%EF%BC%8C%E4%B8%8D%E7%94%A8%E8%B4%B4%E7%A8%BF%E4%BB%B6%E9%A1%B5%EF%BC%89%EF%BC%9A%0A%0A%E6%88%91%E7%9A%84%E7%A8%BF%E4%BB%B6%E5%9C%A8%E8%BF%99%E4%B8%AA%E7%BD%91%E7%AB%99%E4%B8%8A%E7%9A%84%E6%83%85%E5%86%B5%EF%BC%88%E6%9C%89%E5%87%A0%E7%AF%87%E3%80%81%E5%9C%A8%E5%93%AA%E4%B8%AA%E6%A0%8F%E7%9B%AE%E3%80%81%E7%8E%B0%E5%9C%A8%E6%98%AF%E4%BB%80%E4%B9%88%E7%8A%B6%E6%80%81%EF%BC%89%EF%BC%9A%0A%0A%E5%9C%A8%E7%A8%BF%E4%BB%B6%E5%88%97%E8%A1%A8%E9%A1%B5%E7%82%B9%E5%B7%A5%E5%85%B7%E6%A0%8F%E4%B8%8A%E7%9A%84%20mituan%20%E5%9B%BE%E6%A0%87%E5%90%8E%EF%BC%8C%E5%BC%B9%E7%AA%97%E9%87%8C%E5%86%99%E4%BA%86%E4%BB%80%E4%B9%88%EF%BC%9A%0A%0A%E7%A8%BF%E4%BB%B6%E5%88%97%E8%A1%A8%E9%A1%B5%E7%9A%84%E6%88%AA%E5%9B%BE%EF%BC%88%E8%AF%B7%E9%81%AE%E4%BD%8F%E7%A8%BF%E4%BB%B6%E6%A0%87%E9%A2%98%E3%80%81%E5%A7%93%E5%90%8D%E5%92%8C%E7%A8%BF%E4%BB%B6%E7%BC%96%E5%8F%B7%EF%BC%89%EF%BC%9A%0A)告诉我们。

## 安装

从浏览器的扩展商店安装，之后会自动更新。

- **Edge**：打开 [Edge 加载项](https://microsoftedge.microsoft.com/addons/detail/hkljgniplahnifceaoaehfkefbcilmpd)，点「获取」→「添加扩展」。
- **Chrome**：打开 [Chrome 应用商店](https://chromewebstore.google.com/detail/cgegoafnapldoacegnnapjbhpfnmjijo)，点「添加至 Chrome」→「添加扩展程序」。打不开的话（例如在中国大陆），可以改用 Edge 浏览器安装。
- **Brave、Vivaldi、Opera**：一般可以直接从 Chrome 应用商店安装。

装好后浏览器会自动打开写着「安装成功」的页面，在那里选择出版社、「会议」或「更多平台」，按提示连接。

## 使用

点击工具栏上的 mituan 图标，打开「追踪面板」。在[支持范围](#支持范围)中找到投稿系统，按表中的方式连接。

- 在「账号 → 添加平台」中按出版社、会议或中文期刊选择平台。需要**填写账号**时，填好后点「保存」或「保存并验证」。
- 将投稿确认邮件里的 **Elsevier 追踪链接**粘贴到「账号」页，或打开链接，点扩展图标，选择「追踪这篇稿件」。
- 打开 Editorial Manager 的作者主菜单或其他网站的**稿件列表**，点扩展图标。识别到稿件后，选择「追踪这些稿件」。浏览器可能会询问是否允许访问该网站。

默认每 4 小时查一次，在「设置」里最快可调到每 10 分钟一次。点工具栏图标可查看进行中的稿件和未读结果。在追踪面板里点「不再追踪」不会删除稿件，可在「设置」最下方展开已移除的稿件列表，逐篇点「恢复」。

扩展可在你登录时记下账号（可在设置里关闭）。ScholarOne、IEEE Author Portal 和 Editorial Manager（含 Elsevier 新版投稿）可以保存多个账号。只有 ScholarOne 会轮流查询，其他平台只查当前账号，保留其他账号的上次结果。通过通用识别添加的网站（Editorial Manager、OJS 和玛格泰克经典版除外）不保存密码，登录过期后需重新登录。对直接列出稿件的网站，未授权后台访问时也可打开列表、点扩展图标更新。

## 账号与隐私

- **加密存储**：账号密码用 AES-GCM 加密后存在浏览器的扩展存储里。密钥由浏览器生成，不可导出，只存在本机。
- **只发往所属平台**：账号只发往所属平台的登录地址（见 `lib/http.js` 的 `credentialOriginOk`）。IEICE 的查询密码只发往 `review.ieice.org`。cmsworkshops 的查询密码只发往 `cmsworkshops.com` 上对应会议的查询页。
- **只读**：只打开查看状态需要的页面，不会提交、修改或撤回任何稿件。
- **本机查询**：浏览器直接访问投稿平台。只有你提交反馈时，扩展才把说明和诊断信息发给 mituan，诊断可预览或取消，详见[隐私说明](https://tracker.eonmaze.com/privacy.html)。
- **不反复试密码**：密码被平台拒绝一次后，扩展会停止自动重试，等你更新密码，以免账号被锁定或触发验证码。
- **加密备份**：「设置 → 备份与恢复」里的「导出」生成一个用你设定的密码加密的文件，可在其他电脑上恢复账号和记录。密码无法找回。
- **一键清除**：「设置」里的「全部清除」会删除所有账号、密钥和记录；卸载扩展也会一并删除。

## 常见问题

<details>
<summary><b>要一直开着投稿网站吗？</b></summary>

不用。要在关掉所有窗口后继续查询，到扩展「设置 → 后台查询」点「打开设置」，再手动开启浏览器的「关闭后继续运行后台扩展和应用」。浏览器完全退出或关机期间不查询，下次启动时补查。

</details>

<details>
<summary><b>ScholarOne 动不动就掉线？</b></summary>

同一服务器上的 ScholarOne 期刊站点共用一个会话，从书签或地址栏打开任何一个站点首页，都会让这些站点全部退出登录。扩展会先打开所有要登录站点的登录页，再逐个提交账号，让各站点同时保持登录。你最近 10 分钟用过 ScholarOne，或者正停在 ScholarOne 页面上时，扩展只查不需要重新登录的期刊，重新登录推迟到稍后，不打断你。

</details>

<details>
<summary><b>为什么会自动打开投稿网站？</b></summary>

有些网站需要打开网页才能登录或查询。扩展会在后台打开标签页，不切走你正在看的页面。没有普通窗口时，才会新开最小化窗口。查询完成后标签页会自动关闭。需要你验证时，扩展会保留标签页并通知你。

</details>

<details>
<summary><b>通知会不会太多？</b></summary>

第一次查询只记录，不发通知。之后新出现的稿件，只有投稿时间在 30 天内的才会提醒。同一篇稿件同时出现在 ScholarOne 和 IEEE Author Portal 时只通知一次。扩展识别出修改稿或重投的新稿后，旧稿会标为「已修回」或「已重投」，不再提醒。

</details>

<details>
<summary><b>有油猴（Tampermonkey）脚本版吗？</b></summary>

没有。油猴脚本只在你打开对应网页时运行，做不到关掉网页后的后台查询、自动登录和桌面通知，而这些正是这个工具最有用的地方。安装扩展和安装油猴脚本一样简单。

</details>

<details>
<summary><b>遇到问题怎么反馈？</b></summary>

在追踪面板「设置 → 反馈问题」中提交。查不到稿件时，打开投稿网站的稿件列表，点扩展图标反馈。如有回复，可在「查看进度」里点「已处理」阅读。

mituan@eonmaze.com

</details>

## 开发

纯 JavaScript（Manifest V3），不需要构建，改完在扩展页点「重新加载」即可。各平台的验证情况见[平台覆盖清单](docs/platform-coverage.md)。

```text
background.js        调度、通知、消息处理
adapters/            各投稿系统的适配器和通用网页识别
content/login.js     在后台标签页自动填表，在你的标签页里记下登录
content/capture.js   你打开已添加的网站时，顺手识别稿件
lib/scan.js          通用识别：在任意页面里找稿件表格
lib/vault.js         账号加密存储
lib/http.js          请求、域名白名单、拦截检测
lib/extract.js       页面解析（在 offscreen 文档里用 DOMParser 运行）
lib/worker.js        管理登录和查询用的后台标签页
lib/store.js         稿件合并、状态历史、设置
lib/normalize.js     状态归类、日期
lib/view.js          界面用的稿件视图：按期刊归并、筛选、问题提示
ui/                  弹窗和追踪面板
site/                官网（产品介绍与安装教程）
deploy/              官网的 nginx 配置与部署步骤
```

```bash
npm install          # 安装测试依赖 linkedom 和 playwright-core
npm test             # 解析器、通用识别、状态归类、合并逻辑、RSA 加密
npm run test:browser # 隔离浏览器离线回归，可用 CHROME_BIN 指定 Chrome for Testing 路径
npm run deploy       # 开发用：复制到 Windows 目录（WSL 下），在扩展页点「重新加载」
npm run package      # 打包成上传到扩展商店的 dist/manuscript-tracker-<版本>.zip（去掉 manifest 里的 key）
npm run build:site   # 生成官网到 dist/site/
npm run deploy:site  # 发布官网到服务器，首次部署见 deploy/README.md
```

解析器测试用的真实页面放在 `test/fixtures.local/`，含个人投稿数据，已加入 `.gitignore`；没有这些样本时，相关测试会自动跳过。在扩展的 service worker 控制台里可以用 `tracker.runPlatform('scholarone')` 手动运行一个平台，运行日志在「设置 → 运行日志」里。

## 许可

本项目采用 [PolyForm Strict 1.0.0](LICENSE) 许可。个人学习和研究，以及高校、科研机构、公益组织等非商业用途，都可以免费使用。不允许修改、再分发或任何商业用途。

<p align="center"><sub>由 <a href="https://mituan-ai.github.io/">谜团 mituan</a> 出品 · <a href="https://tracker.eonmaze.com/">tracker.eonmaze.com</a></sub></p>

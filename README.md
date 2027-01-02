<p align="center">
  <img src="assets/readme/hero.svg" width="100%" alt="mituan 投稿追踪。自动查询 IEEE、Elsevier 等投稿系统的稿件状态，状态一变就通知你。">
</p>

<p align="center">
  <b>简体中文</b> · <a href="README.en.md">English</a>
</p>

<p align="center">
  <a href="https://tracker.eonmaze.com/zh/">官网</a> ·
  <a href="https://tracker.eonmaze.com/zh/status.html">投稿状态解读</a> ·
  <a href="#安装">安装</a> ·
  <a href="#支持范围">支持范围</a> ·
  <a href="#反馈问题">反馈问题</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-1.7.7-2b50c0" alt="版本 1.7.7">
  <img src="https://img.shields.io/badge/Edge%20%7C%20Chrome%20%7C%20Firefox-Manifest%20V3-9c7633" alt="Edge、Chrome 和 Firefox，Manifest V3">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-PolyForm%20Strict%201.0.0-596070" alt="许可证 PolyForm Strict 1.0.0"></a>
</p>

<p align="center">
  <img src="assets/readme/showcase.png" width="100%" alt="追踪面板按期刊列出稿件，展开 TPAMI 的稿件可见状态时间线。工具栏弹窗显示进行中的稿件和当前阶段。">
  <br><sub>左侧为追踪面板，右侧为工具栏弹窗。截图里的稿件号、标题和人名均为虚构。</sub>
</p>

**mituan 投稿追踪** 在 Edge、Chrome 和 Firefox 里定时查询各投稿网站，稿件状态变化时通知你。无需注册 mituan 账号，查询在本机完成。

## 安装

- 打开 [Edge 加载项](https://microsoftedge.microsoft.com/addons/detail/hkljgniplahnifceaoaehfkefbcilmpd)，点「获取」→「添加扩展」。
- 在 Chrome 或其他兼容的 Chromium 浏览器打开 [Chrome 应用商店](https://chromewebstore.google.com/detail/cgegoafnapldoacegnnapjbhpfnmjijo)，点「添加至 Chrome」→「添加扩展程序」。商店打不开时可用 Edge。
- Firefox 版上架后，用 Firefox 桌面版（140 及以上）打开 [Firefox 附加组件](https://addons.mozilla.org/firefox/addon/manuscript-tracker/)，点「添加到 Firefox」→「添加」。

在「安装成功」页选出版社、「会议」或「更多平台」，按提示连接。

以后点工具栏上的 mituan 图标，打开「追踪面板」。在「账号 → 添加平台」连接其他网站，在「设置 → 语言」切换简体中文和英文。

商店版会自动更新。在 Edge 和 Chrome 中，也可以在「设置」里点「检查更新」。新版下载好后，点「重新加载并更新」。如果正在查询，扩展会等查询结束再重载。

## 支持范围

按期刊或会议使用的投稿系统查下表。在作者页连接时，先登录，再点工具栏上的 mituan 图标，按提示选「连接」或「追踪这些稿件」，允许访问相应网站。

找不到自己的投稿系统时，可以在稿件列表页点图标试试。如果页面直接列出稿件，没有授权后台更新也能重新打开列表，点图标更新。Firefox 遇到仅支持 HTTP 的网站时，只能这样手动更新。

### 支持

| 投稿系统 | 怎么连接 |
| --- | --- |
| ScholarOne（IEEE、Wiley、Taylor & Francis 等） | 登录期刊网站，打开作者中心（Author Center）。Sage、Oxford、Cambridge、The BMJ、SciELO 和 Duke UP 仅限使用 ScholarOne 的期刊 |
| IEEE Author Portal、Wiley 作者看板、MDPI、AIP | 登录后打开作者看板或稿件列表。AIP 每刊单独登录 |
| Springer Nature | 登录后打开 Your submissions。旧版 Nature MTS 可打开跨刊账号页，或在期刊网站点图标 |
| Editorial Manager 经典版（Elsevier、Springer 等） | 在作者主菜单（Author Main Menu）点图标。PLOS、Cell Press 和 Wolters Kluwer 仅限使用此系统的期刊 |
| Elsevier 新版投稿、邮件追踪链接 | 新版登录后打开 Submissions。有追踪链接时无需登录，粘贴到「账号 → Elsevier」，或打开链接点图标，选「追踪这篇稿件」 |
| IEEE PaperCept | 在「账号」页的「会议」组填写账号。TAC、CDC、ACC 选 IEEE CSS，RA-L、ICRA、IROS 选 IEEE RAS |
| IFAC PaperPlaza、TCCT | 在「账号」页的「会议」组填对应账号。Automatica、IFAC 世界大会和 SYSID 选 IFAC PaperPlaza，CCC、CCDC 选 TCCT |
| IEEE EDS / IES 会议 | 登录后点图标，或在「账号」页填对应学会的账号 |
| OpenReview（ICLR、NeurIPS、ICML、TMLR）、EasyChair | 在 `openreview.net` 或 `easychair.org` 登录后点图标 |
| IOP、APS | 在「账号」页填稿件号。APS 还需前三位作者之一的姓，如 `LL12345 Smith`，也可粘贴查询网址 |
| AMS | 打开 EditFlow 邮件链接点图标。录用后也可填 AMS ID 和 Article ID |
| Science、Frontiers、ACS、Taylor & Francis 新门户、PeerJ、Optica Prism、JCI / JCI Insight、A&A NESTOR | 登录后在作者看板点图标 |
| PNAS、SIAM、AGU、ASM、GSA、Inderscience、Editorial System、Dove Medical Press、Ivyspring | 在各刊的作者页面或稿件状态页点图标。Editorial System 请用英文界面 |
| 玛格泰克（地理学报、机械工程学报等） | 新版在工作桌面或作者文件夹点图标，经典版在作者首页点图标。若有提示，允许后台更新 |
| Microsoft CMT、OJS 3.4 / 3.5 | 在作者稿件列表页点图标 |

### 测试中

| 投稿系统 | 怎么连接 |
| --- | --- |
| Elsevier 中国稿件查询 | 在「账号 → Elsevier」允许访问，或在[查询页](https://webapps.elsevier.cn/st-wechat/manuscript-query)点图标。无需登录，每次更新都需手动输入稿号、通讯作者姓名并完成验证 |
| 知网采编平台、科学出版社 SciCloud | 在各刊的作者稿件列表页点图标 |
| 中华系列杂志 | 登录作者中心，打开「我的稿件」后点图标 |
| 勤云（中国软科学）、玛格泰克 JournalX3（电工技术学报） | 勤云在作者中心或稿件列表点图标，电工技术学报在工作桌面或作者文件夹点图标。允许后台更新 |
| SPIE AuthorHub、SSPH+、AME、OJS 2.x（Journal of Environmental Informatics 等） | 在作者看板或稿件列表页点图标。SSPH+ 账号在「Frontiers」下管理 |
| OJS 3.3 | 在作者稿件列表或单篇稿件页点图标，允许后台更新 |
| Tech Science Press IJS（CMC 等） | 打开 Submitted 列表，点图标 |
| OAE Publishing、EDAS（IEEE ISIT 等） | 分别在 `www.oaecenter.com`、`edas.info` 登录并完成验证，再点图标。过期后需重新登录 |
| ManuscriptManager | 在[Annals, Academy of Medicine, Singapore](https://aams.manuscriptmanager.net/aams)等期刊登录，选 Author，在作者主页点图标。各刊分别连接、保存账号 |
| IMR Press（ProPub Submit） | 登录[投稿网站](https://submit.imrpress.com/author/submitted-manuscripts)后点图标连接。各刊共用一个账号，扩展优先沿用网页登录。可在「账号 → IMR Press」保存账号，登录过期且已关闭所有 IMR 投稿页面时自动续登 |
| Scholastica | 在 `app.scholasticahq.com` 登录后点图标 |
| Research Square | 登录后在 [My Articles](https://www.researchsquare.com/home) 点图标连接。可保存本站邮箱和密码尝试续登。Springer Nature 统一登录需本人完成 |
| INSTICC Primoris | 登录后在[作者主页](https://www.insticc.org/Primoris/person/author/AuthorsHome.aspx)点图标连接。可在「账号」页保存账号以便自动续登 |
| HotCRP | 在会议网站点图标，允许后台更新。可在面板填写本地账号。使用联合登录时，在网站登录后再点图标 |
| IEICE | 在「账号」页填 Receipt of Manuscript 邮件里的稿件号和密码 |
| cmsworkshops（ICASSP 等） | 在「账号」页填会议代码（如 `ICASSP2027`）或 Paper Status 网址，再填稿件号和邮件里的查询密码。在结果页点图标只需填查询密码 |

## 查看和管理

- **看进度**　点图标查看进行中的稿件和未读结果。点右上角刷新按钮立即查询。打开「追踪面板」，按期刊展开稿件查看时间线。
- **编辑**　展开稿件点「编辑」，可在本机改标题、期刊名和同刊共用的简称，清空即可恢复自动值。只有在简称建议弹窗点「发送」，刊名和简称才会发往 report.eonmaze.com（90 天后删除），并写入仅 mituan 可见、可长期保留的 GitHub 私有工单。
- **看审稿任务**　开启「设置 → 审稿追踪」（实验功能），再点弹窗顶部的「审稿追踪」。ScholarOne、Frontiers、MDPI 沿用已连接的账号。经典 Editorial Manager 和 Elsevier Reviewer Hub 在审稿人页面或期刊登录页点图标连接。
- **定时查询**　在「设置 → 查询频率」调整，默认每 4 小时一次，最短 10 分钟。无需一直开着投稿页。Edge 和 Chrome 如需在关闭所有窗口后继续查询，在「设置 → 后台查询」点「打开设置」，开启浏览器的后台运行选项。请保持 Firefox 运行。某个平台或期刊不想定时查，在「账号」的平台卡片或展开的稿件里点「暂停自动查询」，记录照常保留。
- **收通知**　首次查询只记录稿件。在「设置」可开关桌面通知，也可设置微信、苹果手机或安卓手机通知。微信和手机通知通过第三方服务发送。
- **停止追踪**　展开稿件点「不再追踪」可保留记录。在「设置」底部展开已移除的稿件，点「恢复」即可继续追踪。
- **导出记录**　在「设置 → 导出投稿记录」点「复制」或「下载」，保存为 Markdown。

## 账号与隐私

账号密码加密保存在本机浏览器里。扩展只读取状态，不提交、修改或撤回稿件。详见[隐私政策](https://tracker.eonmaze.com/zh/privacy.html)。

- **登录**　可在「设置」关闭「记住登录的账号」。查询时自动打开的标签页一般会自行关闭。遇到验证码时，请在该页完成验证。密码被拒后，到「账号」更新密码。
- **多个账号**　ScholarOne、IEEE Author Portal 和 Editorial Manager（含 Elsevier 新版投稿）可保存多个账号。关掉所有 ScholarOne 标签页后，扩展可轮流查询该系统的账号。其余系统只查当前账号，保留其他账号的上次结果。
- **换电脑**　在「设置 → 备份与恢复」点「导出」，设好备份密码。在新电脑点「恢复」，选择文件并输入密码。密码无法找回，微信和手机通知需重新设置。
- **清除数据**　在「设置 → 清除全部数据」点「全部清除」。卸载扩展也会删除本机账号和记录。

## 反馈问题

- 查不到稿件时，在网站的稿件列表页点图标，选「反馈问题」。提交前可预览或取消附带诊断信息。截图请遮住标题、姓名和稿件号。
- 要添加新网站，在「账号」页底部点「申请支持新网站」，填写投稿网址。也可通过 [GitHub](https://github.com/mituan-ai/manuscript-tracker/issues/new?template=journal.yml) 或[邮件][request]申请。
- 其他问题可在「设置 → 反馈问题」点「提交反馈」，或[在 GitHub 提交](https://github.com/mituan-ai/manuscript-tracker/issues/new/choose)。扩展内提交后可点「查看进度」。如有回复，点「已处理」阅读。

[平台覆盖与验证](docs/platform-coverage.md) · [开发、测试和发布](deploy/README.md) · [在 GitHub 点 Star](https://github.com/mituan-ai/manuscript-tracker)

## 许可

本项目采用 [PolyForm Strict 1.0.0](LICENSE) 许可。个人学习和研究，以及高校、科研机构、公益组织等非商业用途，都可以免费使用。不允许修改、再分发或任何商业用途。

<p align="center"><sub>由 <a href="https://mituan-ai.github.io/">谜团 mituan</a> 出品 · <a href="https://tracker.eonmaze.com/zh/">tracker.eonmaze.com</a></sub></p>

[request]: mailto:mituan@eonmaze.com?subject=%E5%B8%8C%E6%9C%9B%E6%94%AF%E6%8C%81%EF%BC%9A%EF%BC%88%E6%9C%9F%E5%88%8A%E5%90%8D%E7%A7%B0%EF%BC%89&body=%E4%BD%A0%E5%A5%BD%EF%BC%8C%E6%88%91%E5%B8%8C%E6%9C%9B%20mituan%20%E6%8A%95%E7%A8%BF%E8%BF%BD%E8%B8%AA%E6%94%AF%E6%8C%81%E4%B8%8B%E9%9D%A2%E7%9A%84%E6%9C%9F%E5%88%8A%E3%80%82%0A%0A%E6%9C%9F%E5%88%8A%E5%90%8D%E7%A7%B0%EF%BC%9A%0A%E5%87%BA%E7%89%88%E7%A4%BE%EF%BC%9A%0A%E6%8A%95%E7%A8%BF%E7%BD%91%E7%AB%99%E7%BD%91%E5%9D%80%EF%BC%88%E7%99%BB%E5%BD%95%E9%A1%B5%E6%88%96%E9%A6%96%E9%A1%B5%E5%8D%B3%E5%8F%AF%EF%BC%8C%E4%B8%8D%E7%94%A8%E8%B4%B4%E7%A8%BF%E4%BB%B6%E9%A1%B5%EF%BC%89%EF%BC%9A%0A%0A%E6%88%91%E7%9A%84%E7%A8%BF%E4%BB%B6%E5%9C%A8%E8%BF%99%E4%B8%AA%E7%BD%91%E7%AB%99%E4%B8%8A%E7%9A%84%E6%83%85%E5%86%B5%EF%BC%88%E6%9C%89%E5%87%A0%E7%AF%87%E3%80%81%E5%9C%A8%E5%93%AA%E4%B8%AA%E6%A0%8F%E7%9B%AE%E3%80%81%E7%8E%B0%E5%9C%A8%E6%98%AF%E4%BB%80%E4%B9%88%E7%8A%B6%E6%80%81%EF%BC%89%EF%BC%9A%0A%0A%E5%9C%A8%E7%A8%BF%E4%BB%B6%E5%88%97%E8%A1%A8%E9%A1%B5%E7%82%B9%E5%B7%A5%E5%85%B7%E6%A0%8F%E4%B8%8A%E7%9A%84%20mituan%20%E5%9B%BE%E6%A0%87%E5%90%8E%EF%BC%8C%E5%BC%B9%E7%AA%97%E9%87%8C%E5%86%99%E4%BA%86%E4%BB%80%E4%B9%88%EF%BC%9A%0A%0A%E7%A8%BF%E4%BB%B6%E5%88%97%E8%A1%A8%E9%A1%B5%E7%9A%84%E6%88%AA%E5%9B%BE%EF%BC%88%E8%AF%B7%E9%81%AE%E4%BD%8F%E7%A8%BF%E4%BB%B6%E6%A0%87%E9%A2%98%E3%80%81%E5%A7%93%E5%90%8D%E5%92%8C%E7%A8%BF%E4%BB%B6%E7%BC%96%E5%8F%B7%EF%BC%89%EF%BC%9A%0A

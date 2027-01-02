# 平台与期刊覆盖清单

最后更新：2026-12-30

维护网站、扩展和商店介绍时，以本表为准。按投稿系统核对期刊。对外只用「支持」「测试中」「适配中」。

## 一、支持和测试中

表中未标「测试中」的系统归入「支持」。同一出版社可能用多套系统。

验证情况只供维护者参考。✅ 表示真实在审稿件跑通，🔶 表示核实过接口或页面，⚠️ 表示样本有限，对外点名这些期刊前要复核。空列表、草稿和续登都不能证明能读全正式稿件。补充样本后按[本地开发与测试](../deploy/README.md#本地开发与测试)加回归用例。

| 投稿系统 | 代表期刊、会议或入口 | 验证情况 |
| --- | --- | --- |
| IEEE ScholarOne、IEEE Author Portal | TPAMI、TNNLS、TII、TMI、TPWRS、T-ASE、TCYB 等 | ✅ 在审稿件及续登已实测。ScholarOne 多账号轮换实测两轮，Author Portal 稿件按账号显示仅离线验证 |
| ScholarOne 其他服务器（mc03、mc04…） | mc03 的 IEEE/CAA JAS，mc04 的 SciELO、Duke UP 等 | ⚠️ 未用真实稿件验证 |
| 其他出版社的 ScholarOne 期刊 | Wiley、Taylor & Francis、Sage、Oxford、Cambridge、The BMJ 等使用 ScholarOne 的期刊 | ⚠️ Sage 登录（`SAGE_LOGIN`）仅离线验证 |
| IEEE PaperCept | TAC、L-CSS、CDC、ACC、RA-L、ICRA、IROS | ⚠️ 仅核实入口，未用真实账号验证 |
| IFAC PaperPlaza | Automatica、IFAC 世界大会等 | ✅ |
| IEEE EDS / IES Conferences Community | EDTM 等。`confcomm.ieee-eds.org`、`confcomm.ieee-ies.org` 各用自己的账号和会话 | 🔶 EDS 实测登录、空列表、过期 403 和续登。IES 只核实未登录 403。两站非空列表、IES 续登仅离线验证（#88） |
| TCCT 会议系统 | CCDC、CCC | ✅ |
| EDAS（测试中） | IEEE ISIT 等会议及期刊，[EDAS](https://edas.info/) | 🔶 实测授权后自动连接、空列表、过期和恢复。非空表按表头推断，稿件字段和状态仅离线验证（#242） |
| INSTICC Primoris（测试中） | [会议作者主页](https://www.insticc.org/Primoris/person/author/AuthorsHome.aspx) | 🔶 真机验证续登可恢复会话，已核实连接和空列表。首访跳转后重取列表仅离线验证，正式稿按表头推断，行结构待反馈（#293） |
| HotCRP（测试中） | `hotcrp.com` 及自建会议站 | 🔶 3.5 测试站实测联合登录、草稿、刷新和过期。正式稿状态和日期据 `paperexport.php` 推断，本地账号续登和自建站未实测（#217） |
| OpenReview | ICLR、NeurIPS、ICML、TMLR | 🔶 实测登录和空列表。字段依据 [API v2 定义](https://api2.openreview.net/docs/api.yml) |
| Elsevier 新版投稿 | Food Chemistry 等，`submit.editorialmanager.com` | 🔶 实测草稿和列表接口，已有 Elsevier 会话时能续登。保存账号后的密码登录、正式稿字段仅离线验证 |
| Elsevier Track your submission | Pattern Recognition、Neural Networks、Applied Energy、Water Research 等 | 🔶 用官方示例稿件核实 |
| Elsevier 中国稿件查询（测试中） | [稿号和通讯作者姓名](https://webapps.elsevier.cn/st-wechat/manuscript-query) | ⚠️ 仅离线验证。每次更新需在查询页手动查询并完成验证码，不自动续查（#249） |
| Editorial Manager（经典版） | Elsevier、Springer 等，PLOS、Cell Press、Wolters Kluwer 限使用此系统的期刊 | 🔶 实测作者菜单、文件夹和已有会话下的查询。记账号和密码续登仅离线验证 |
| MDPI | MDPI 期刊，含共同作者稿件 | 🔶 本人稿件实测。共同作者只核实了空列表 |
| Taylor & Francis 新投稿门户 | 使用 `rp.tandfonline.com` 的期刊 | ⚠️ 依据用户提供的看板结构，未用真实账号 |
| ACS Publishing Center | 使用 `publish.acs.org` 的 ACS 期刊 | 🔶 Edge 实测手动登录和空列表。稿件卡片字段仅用模拟数据验证 |
| Science | Science 系列 6 刊，`cts.sciencemag.org` | 🔶 实测登录、草稿、记账号和续登。正式稿仅离线验证 |
| Frontiers | Frontiers 期刊 | 🔶 项目接口和登录表单已核实。缺正式稿样本 |
| SSPH+（测试中） | International Journal of Public Health 等，[SSPH+ 作者中心](https://myfrontiers.ssph-journal.org/overview) | 🔶 已核实登录、空列表、草稿和过期响应。正式稿和扩展续登仅离线验证（#192） |
| EasyChair | 使用 EasyChair 的会议 | 🔶 实测登录、空列表、超时跳转 `/account/signin_timeout` 和续登。非空表据 #66 离线验证 |
| 科学出版社 SciCloud（测试中） | 中国科学：信息科学、科学通报等，`www.scicloudcenter.com` | 🔶 中文界面实测登录、刊名、菜单、空列表、草稿、过期跳转和续登。首页全是草稿时，有下一页就继续读取。翻页、正式稿和英文列表仅离线验证（#179、#254） |
| Editorial System | Psychiatria Polska 等（波兰 editorialsystem.com） | 🔶 实测英文版登录、看板计数和四个空列表。非空列表与续登仅离线验证 |
| PeerJ | PeerJ 期刊 | 🔶 实测登录、空列表、草稿、续登和删账号后过期。正式稿仅离线验证（#142） |
| Optica Prism | Optica 期刊，`prism.optica.org` | 🔶 实测登录、空列表、草稿和续登（#162）。正式稿状态据用户反馈离线核对（#253、#256），列表完整性未实测 |
| Dove Medical Press | Dove 期刊 | 🔶 实测空列表、登录和过期跳转。非空列表和续登仅离线验证 |
| OAE Publishing MESAS（测试中） | OAE 旗下期刊，`www.oaecenter.com` | 🔶 实测网页登录、草稿、刷新和清除会话后提示登录。正式稿与详情链接据草稿和反馈截图推断，分页、合著行和自然过期未实测（#208） |
| SPIE AuthorHub（测试中） | SPIE 期刊与会议，`authorhub.spie.org` | 🔶 实测登录、空列表、草稿、两步密码续登。正式稿仅离线验证（#167） |
| AME（测试中） | Translational Lung Cancer Research、Translational Pediatrics 等（`*.amegroups.org`） | 🔶 两刊在投和归档空表结构相同，另有 TLCR 草稿和登录页样本。正式稿、日期补年和续登仅离线验证。TP 缺稿未复现，解析失败时记录栏位、页码和原因（#201、#202、#279） |
| Tech Science Press IJS（测试中） | Computers, Materials & Continua（CMC）等，[Submitted](https://ijs.tspsubmission.com/page/index.html#/v2/home/submitted) | 🔶 实测草稿、刷新、记账号和续登。正式稿字段据前端推断，翻页仅离线验证（#218） |
| ManuscriptManager（测试中） | [Annals, Academy of Medicine, Singapore](https://aams.manuscriptmanager.net/aams) 等，`*.manuscriptmanager.net` | 🔶 aams 有登录、空表、草稿和过期样本。扩展续登和正式稿仅离线验证，稿号位置、各分类标签和 v4 作者页待核实（#247） |
| IMR Press（ProPub Submit，测试中） | [Submitted Manuscripts](https://submit.imrpress.com/author/submitted-manuscripts)，同一账号覆盖 23 本刊 | 🔶 开发版实测授权、保存账号、空列表、弹窗识别和断开清令牌。另有草稿和合著空表样本。正式稿与合著字段、作者端状态文字、翻页和共用网页令牌仅离线验证（#267） |
| Research Square（测试中） | 预印本和 Springer Nature In Review，[My Articles](https://www.researchsquare.com/home) | 🔶 实测连接、仅有私有草稿时显示 0 篇、登出后用邮箱和密码自动续登。正式稿、最新进展和翻页仅离线验证。Springer Nature 统一登录需本人完成（#295） |
| Scholastica（测试中） | [Scholastica](https://app.scholasticahq.com/) 上的期刊 | 🔶 实测连接、空列表、草稿、记账号和续登。正式稿字段据前端推断，缺单篇页和群投样本（#239） |
| JCI / JCI Insight | The Journal of Clinical Investigation、JCI Insight，`www.the-jci.org` | 🔶 实测登录、空列表、草稿和续登。正式稿仅离线验证 |
| Inderscience Submissions | Inderscience 期刊 | 🔶 实测登录、空列表、草稿和跳转到裸域后的续登。正式稿仅离线验证 |
| A&A NESTOR | Astronomy & Astrophysics，`nestor.aanda.org` | ⚠️ 实测登录、续登、空看板和草稿。正式稿件按[作者指南](https://doc.nestor-edp.org/books/user-guide/page/what-is-the-status-of-my-article)模拟 |
| Wiley 作者看板 | Advanced Science 等 Research Exchange 期刊，含录用后出版进度 | 🔶 真实账号和一份草稿核实，无在审稿件 |
| Springer Nature（Snapp 和统一后台） | BMC、Nature 系列（含 Nature MTS）、Scientific Reports、迁入 Snapp 的 Springer 期刊 | ⚠️ Snapp 空列表和登录跳转已核实。详情页和统一后台卡片缺实样 |
| AIP Publishing（Peer X-Press） | JAP、APL 等，每刊一个站，如 `jap.peerx-press.org` | ⚠️ 已核实主页、草稿详情和登录页。Live Manuscripts 据 APL 作者说明处理 |
| IOP Publishing | IOP 期刊，Track My Article | 🔶 已核实查询接口和阶段表。当前 [IOP_STAGES](../adapters/iop.js) 有 18 项 |
| IEICE（测试中） | IEICE 期刊，`review.ieice.org` | ⚠️ 表单和错误页已核实，成功页仅据诊断结构离线验证（#147） |
| cmsworkshops（测试中） | ICASSP 等会议 | ⚠️ 公开表单和错误页已核实，成功页据 2020 年打印件模拟（#145） |
| AMS | 美国数学会期刊，EditFlow 和录用后生产进度 | ⚠️ 无实样 |
| APS | Physical Review 系列 | ⚠️ 已核实表单和未查到稿件的页面，缺成功页样本 |
| SIAM（eJournalPress） | SIAM 各刊，如 `simax.siam.org` | ⚠️ 已核实主页、草稿详情和登录页。用户截图中正式稿只有 `status_details` 链接 |
| AGU GEMS（eJournalPress） | AGU 各刊（`*-submit.agu.org`） | ⚠️ 详情页按用户提供的结构，未用真实账号 |
| ASM、PNAS、GSA 等 eJournalPress 期刊 | `*.msubmit.net`、`www.pnascentral.org` 等的 `/cgi-bin/main.plex` | 🔶 Edge 实测 ASM 空列表和 CONNECT 续登、PNAS 连接和读取。GSA 无真实账号 |
| Microsoft CMT | `cmt3.research.microsoft.com` 作者控制台 | ⚠️ 据[作者说明](https://cmt3.research.microsoft.com/docs/help/author/author-notification.html)识别 Status 列，仅离线验证 |
| Ivyspring | IJMS、Theranostics、IJBS、Journal of Cancer 等，`/ms/status` | 🔶 已核实登录和空列表。非空详情据 #160 的截图推断，缺 HTML 样本 |
| OJS 2.x（测试中） | Journal of Environmental Informatics（JEI，`www.jeionline.org`）等 | 🔶 JEI 2.4.3.0 查询式列表实测空表、草稿、刷新和续登。多页列表、正式稿状态、日期补年和路径式列表仅离线验证（#205） |
| OJS 3.3（测试中） / 3.4 / 3.5 | ELCVIA、Information & Culture 等自建站期刊 | 🔶 3.3 的作者列表和单稿工作流入口仅据脱敏页面结构和 PKP 源码离线验证（#287）。实测 3.5.0.6 空列表和仅读者身份的账号。正式稿和续登仅离线验证 |
| 知网腾云采编系统（测试中） | `*.cbpt.cnki.net`，见下方三刊入口 | ⚠️ 仅有脱敏页面结构和离线测试，缺真实在审稿 |
| 玛格泰克 JournalX3（2021 期刊群版） | 地理学报（自建域名）、机械工程学报、运筹与管理等（`*.manuscriptcloud.com`） | 🔶 三刊实测登录、空列表和过期，后两刊还核实了 8 个常规文件夹、已录用和退稿的空列表及重登后恢复。非空列表仅离线验证（#41、#173、#178、#180） |
| 中华医学会杂志社作者中心（测试中） | 中华系列杂志（`author.medpress.yiigle.com`） | ⚠️ 仅实测五栏空列表。稿件行仅离线验证，跨刊状态、日期和翻页据前端推断（#215） |
| 玛格泰克 JournalX3 子路径部署（测试中） | 电工技术学报（`dgjsauthor.cast.org.cn/webm`） | ⚠️ 已核实登录页和未登录跳转（#195）。用户诊断确认可读在审稿。按同平台接口补查已录用和退稿，本刊这两个列表仍待实测（#276） |
| 玛格泰克 JournalX 经典版（本地部署） | 《煤炭转化》（HTTPS）、《电子与信息学报》（HTTP）等自建站期刊 | 🔶 前者实测登录、13 个文件夹（12 个空、1 个有草稿）、过期和续登，正式稿仅离线验证（#134）。后者仅离线验证作者中心识别、13 个空文件夹、过期、记账号和续登流程（#252）。《科技进步与对策》的每稿一表布局按脱敏结构离线验证（#262），《中国科技论坛》仅确认 HTTP 登录地址符合经典版规则，未见登录后页面（#263） |
| 勤云（测试中） | 《中国软科学》（`www.cssm.com.cn`） | 🔶 实测连接、两栏空列表、过期和网页重登后恢复。非空列表、翻页和状态仅离线验证（#233） |
| 其他用表格列出稿件的网站 | 部分中文期刊采编系统 | ⚠️ 通用识别，未逐站核对 |

**审稿任务**　默认关闭，支持 ScholarOne、经典 Editorial Manager、Elsevier Reviewer Hub、Frontiers 和 MDPI。经典 EM 可在期刊登录页点扩展图标连接，再用 Reviewer Login 登录。EM 和 Reviewer Hub 已实测空列表，Frontiers 见过已结束的审稿，MDPI 依据公开截图。五家都缺真实的邀请和在审样本（#225）。

### 官网示例的公开依据

以下链接只核对投稿入口。更新示例时，先确认期刊仍使用表中的系统。

- **Cell Press**　使用 Editorial Manager 的有 [Cell](https://www.editorialmanager.com/cell/)、[Joule](https://www.editorialmanager.com/joule/)、[Cell Reports](https://www.editorialmanager.com/cell-reports/)、[iScience](https://www.editorialmanager.com/iscience/)。
- **Cambridge、Sage、Oxford**　可从 ScholarOne 登录页核对出版社。Cambridge [JFM](https://mc.manuscriptcentral.com/jfm)、[Robotica](https://mc.manuscriptcentral.com/robotica)、[Data-Centric Engineering](https://mc.manuscriptcentral.com/dce)、[The ANZIAM Journal](https://mc.manuscriptcentral.com/anziam)。Sage [Sage Open](https://mc.manuscriptcentral.com/sageopen)、[JOM](https://mc.manuscriptcentral.com/jom)、[Organization Studies](https://mc.manuscriptcentral.com/orgstudies)、[JOME](https://mc.manuscriptcentral.com/jome)。Oxford [Bioinformatics](https://mc.manuscriptcentral.com/bioinformatics)、[Brain](https://mc.manuscriptcentral.com/brain)、[Systematic Biology](https://mc.manuscriptcentral.com/systbiol)、[MNRAS](https://mc.manuscriptcentral.com/mnras)。
- **IFAC**　[Automatica](https://ifac-sms.org/conferences/scripts/start.pl) 要求登录 IFAC 工作区，未确认 EM 入口。[Control Engineering Practice](https://www.editorialmanager.com/conengprac/) 的 [EM 作者说明](https://www.editorialmanager.com/conengprac/mainpage.html)指向 Elsevier。[IFAC World Congress](https://ifac2026.org/pages/GuideToAuthors.html) 和 [IFAC SYSID](https://conferences.ifac-control.org/sysid2027/participate/) 指向 PaperPlaza，[现用入口为 IFAC SMS](https://ifac-control.org/about-ifac/ifac-papercept-is-now-ifac-sms/)。
- **知网**　[中国矿业大学学报](https://zgkd.cbpt.cnki.net/EditorD2N/index.aspx?t=1)（[投稿须知](https://kdxb.cumt.edu.cn/tgxz.htm)）、[清华大学学报（哲学社会科学版）](https://qhdz.cbpt.cnki.net/index.aspx?t=1)（[投稿须知](https://qhdz.cbpt.cnki.net/EditorH3N/PromptPageInfo.aspx?t=v&c=1)）、[中国电化教育](https://zdjy.cbpt.cnki.net/index.aspx?t=1)（[投稿须知](https://zdjy.cbpt.cnki.net/EditorAN/PromptPageInfo.aspx?t=v&c=1)）均已核实作者工作中心。
- **勤云**　[中国软科学](https://www.cssm.com.cn/)页脚标明由北京勤云科技发展有限公司提供技术支持，[作者登录页](https://www.cssm.com.cn/zgrkx/author/login)的刊代码是 `zgrkx`。

## 二、适配中

用户申请的新投稿网站都安排适配。适配期间保留反馈单，版本上架后回复并关单。当前没有单列的适配中平台。

## 三、对外呈现在哪里

- **官网**　`site/index.html` 的 `#support` 有 19 张出版社和平台卡、1 张中文期刊卡，下方有 21 个标识。21 项「测试中」里，电工技术学报、知网采编平台、科学出版社 SciCloud 在中文卡内标注，其余 18 项在 `.tiers`（含 HotCRP、EDAS 和 INSTICC Primoris）。
- **顶部滚动带**　`.logo-set` 使用支持区的 36 个图标，`site/site.js` 复制一组用于滚动。增减卡片或标识时，核对 `site/site.css` 各宽度的网格是否排满，以及 `scripts/e2e/offline.mjs` 的双语名单、数量和排版断言。
- **首次引导**　`ui/account-forms.js` 的 `#picks` 取 `lib/view.js` 中 `FAMILIES` 的 12 家主要出版社（`main`），包括 IEEE、Elsevier、Springer Nature、Science、Frontiers、Wiley、MDPI、Taylor & Francis、ACS、PNAS、AIP、APS。
- **账号 → 添加平台**　`lib/view.js` 的 `ADD_GROUPS` 分出版社、会议、中文期刊三组。出版社组以这 12 家开头。`ADD_GUIDES` 的 10 格只显示添加方法。悬停标记由 `ui/account-forms.js` 的 `TESTING` 控制，其中列出 16 个独立入口。SSPH+ 归在 Frontiers 下，电工技术学报归在玛格泰克下，OJS 和 HotCRP 从网站添加。
- **反馈问题**　`ui/feedback.js` 的 `platformOptions` 按接入方式展开主要出版社，另列「会议」「更多平台」，再按可用适配器筛选。反馈分类见 [triage.py](../deploy/triage.py)。
- **用户说明**　[中文](../README.md#支持范围)和[英文](../README.en.md#supported-platforms)同步更新分组、期刊限制和连接方法。涉及联网、权限或存储时核对 [隐私政策](../site/privacy.html)。[商店介绍](../deploy/README.md#发布扩展新版本)在两个商店后台维护。

## 四、外部网站的非显而易见事实

### 登录和会话

- **ScholarOne**　在同一服务器上打开任一刊的登录页，会让其他刊一起掉线。先打开全部登录页再逐刊提交，可以同时保持登录。仅从正常菜单和作者中心采集导航及会话字段。同服另一刊的旧令牌请求也会使用户刚登录的会话失效。同服打开的用户页面全是作者中心时，只查最近从用户页面采集令牌且作者页仍打开的那一刊，其他刊等关页后补查。令牌不可用时，等同服页面关闭后再续登，不读取已打开标签里的稿件。只要有审稿、登录、投稿、修改稿或无法识别的页面，即使在后台，同服各刊也会暂停查询。续登和审稿查询要等同服所有用户页面关闭。作者查询部分推迟时记为部分完成，全部推迟时记为跳过。日志按刊记录，面板和弹窗按服务器提示推迟原因。同服最后一张用户页面关闭或跳转离开该服务器后，立即补查该服推迟的期刊。未能及时补查的，推迟满 15 分钟后的首次定时检查再试。常规查询仍按原周期运行。轮换账号可能改写父域 Cookie，所有 ScholarOne 页面关闭后再轮换。同一账号重新登录后 `XIK_CUR_USER_ID` 也会变，不能据此认人。ORCID 按刊开放，TII、TNNLS 的登录页没有按钮。
- **IEEE Author Portal**　与 Wiley 的 `submission.wiley.com` 同用 ReX。本人接口的 `userId` 跨会话稳定。Keycloak 的登录 Cookie 在 `auth.submission.researchexchange.com`，超出扩展的默认权限。登录后可能跳回上次请求的接口，直接显示 JSON。
- **经典 Editorial Manager**　各刊可选本站账号或 Elsevier 统一登录，公开表单的 `hdnUseIdentityLogin` 能区分。部分期刊的 ORCID 弹窗会请求 `logUserOut=true` 并回调 `window.opener.authenticateOrcid`，尚未接入。
- **Elsevier 新版投稿**　未登录也可能打开看板外壳，续登后有时回到本刊首页。会话按刊确认，稿件列表跨刊，正式稿可能只有内部编号。
- **Wiley**　登录期间发后台请求可能拿到新匿名 Cookie，覆盖正在恢复的会话。作者看板含录用后的出版进度，`submission.wiley.com` 缺这部分。看板和 ScholarOne 的刊名、完整稿号（含修订号）都相同时，只显示 ScholarOne 的记录。看板接口返回 206 或带 `affectedSystem`、`errorMessage` 时结果不全，未登录时会跳到 `/dashboard/error`。完整读取看板后，若有进行中的稿件没找到，扩展会提示缺少的篇数并保留上次状态。
- **Springer Nature**　Snapp 的 `idp_session` 过期后，后台请求续不上，在网页里还能借统一登录恢复。统一后台的卡片可能没有链接或稿号，也可能链接到 Snapp、Nature MTS 或经典 Editorial Manager。任一入口返回 HTTP 404 且正文明确提示 Springer Nature 应用暂不可用时，按 503 的规则自动重试。只有两个列表都读全却为空、还有进行中的旧稿时，才提示核对投稿账号。
- **eJournalPress**　登录页和作者首页网址相同。SIAM 的 Cloudflare 会拦截后台请求和页面代发请求（403），直接打开网页却能读取。部分 `msubmit.net` 期刊经 CONNECT 登录，能借已有会话，`/login/join` 需本人确认。
- **Frontiers 和 SSPH+**　两个域名的账号分开。登录返回 412 时，Code 6 表示密码错误，SSPH+ 的 Code 66 表示需本人在网站关联账号。SSPH+ 项目接口对空账号返回 204，过期返回 401。
- **A&A NESTOR**　登录时可能遇到 DataDome 验证，To-do list 列出待作者处理的事项。
- **Inderscience**　未登录时常从 www 跳到裸域，两边会话独立，途中可能有 Imperva 验证。
- **Taylor & Francis**　投稿门户和登录页使用不同域名，看板由浏览器渲染。
- **HotCRP**　同一个主机可按目录部署多个会议。能用联合登录的账号未必设了本站密码。3.0 的 `api/papers` 返回 404 时，改用 `api/paper` 搜索本人稿件。两种接口在 HTTP 200 正文里返回 401 都按登录过期处理。2.x 没有可替代的接口，仍报读取失败。
- **ManuscriptManager**　每刊独立注册和登录。入口用 `https://<code>.manuscriptmanager.net/<code>`，由网站跳到带 `paramScreen` 的登录页。直接开 `login.php` 会报链接失效。aams、jaapl 用 `sLib/v5`，jus、jgar 用 `sLib/v4`，按实际网址取版本。登录页隐藏的 `dbName`、`debug` 和 `router[0]` 要连同 context 和 routers 字段一起以 multipart 提交给同刊 `router.php/login/auth`。成功后会更换只对本刊主机有效的会话 Cookie `PHPSESSID`，再从 `role.php` 选 Author。限流后不重试。过期时页面可能跳到 HTTP 登录页，后台不跟随，XHR 则返回 401。
- **IMR Press（ProPub Submit）**　各刊统一登录，没有会话 Cookie。Vue 路由只返回空壳。登录接口 `POST /api/grant/login` 使用前端的匿名令牌签名，登录后网页将 `data.token` 存入 localStorage 的 `manuscript-web-token-key`。请求带 `Authorization: Bearer <token>`、毫秒 `X-Timestamp`、每次新生成的 `X-Nonce` 和 `X-Sign = sha256_hex("propub" + timestamp + nonce + token)`。签名不符或重放 nonce 返回 400 S00005，401 A11015、A11016、A11017 表示令牌失效。同一账号只允许一个会话，重新登录会挤掉旧会话（A11016）。扩展优先用网页令牌，其次用本机扩展会话存储中的令牌，关页后仍可沿用。只有令牌不可用、已保存账号且没有打开本站页面时才后台登录。首次登录会跳到 `/visitor` 补资料，补齐前能否直接查列表尚未验证。

### 作者页和状态

- **ScholarOne**　仅由 IEEE Author Portal 发现的期刊，没有令牌或可用账号时跳过。这些期刊若也被手动添加，则按刊提示，其他期刊成功时照常按原周期查询。已进入作者看板后，空账号的侧栏可能只有说明和邮件。状态行出现 `a resubmission has been submitted` 表示作者已经重投。
- **经典 Editorial Manager**　`Default.aspx`、`default2.aspx` 可能只有一个未设 `src` 的框架。文件夹计数可能在链接旁的 `span`，所有计数为零时会话仍可能有效。审稿邀请页的固定列和滚动列分表渲染。
- **转投**　Elsevier 的 `Transfer Pending` 表示本刊已拒，Springer 的同名状态含义未确认。Springer 的 `To transfer - action needed` 表示本刊已拒、待作者选刊。
- **MDPI**　列表接口要求同时提供 `susy-auth-token` 和 `susy-csrf-token`，缺一返回 403。无头浏览器也可能拿到 CDN 的 403。共同作者稿件只见于 Co-Authored Manuscripts 网页。主列表翻页时遇到重复页或总数变化，报读取失败。
- **Springer Nature Snapp**　空列表显示 No records found。草稿不在列表里，实测访问草稿详情返回 500。正式稿详情地址 `/submission-details/<uuid>` 来自第三方扩展 `doctorqing/manuscript-tracker`。
- **eJournalPress**　稿件可能直接列在作者主页，也可能在 Manuscripts 文件夹里。新版工作台按角色分区，草稿详情带 Continue Partial Submission。Nature MTS 跨刊账号的分刊入口在 `mts-spd.nature.com/apps/spd.plex` 的 Manuscripts 区。
- **ACS**　作者看板在 `publish.acs.org`，`acs.manuscriptcentral.com` 用于审稿。登录页有隐藏的风险检测字段，不能仅凭这些字段判定需要人机验证。
- **OpenReview**　会议名后跟 Submission 时，作者可能已能看到正式评审。空列表响应可能只有 `notes`，没有 `count`。
- **EasyChair**　新版会议列表可能不列角色，`/my/roles` 可核对。行颜色不能用来判断决定。
- **Microsoft CMT**　决定公布前可能没有 Status 列，Track 是投稿方向。
- **ManuscriptManager**　`authordash2.php` 的 `table#submissions-list` 一次返回全部稿件。DataTables 在浏览器里分页、填左栏计数和空表文案。原始空表有完整表头、空表体及空计数节点。渲染后各计数为零，表内显示 No data available in table。按 `data-monitor-category` 排除 drafts，区分 in-review、awaiting-revision 和 decided，用首列 `span.label` 显示状态。首列还藏有撤稿提示，不能据此判撤稿。`data-submission-id` 每次加载都变，按刊用稿号或标题与日期的摘要去重。列表已有状态，无需带 CSRF 和上下文请求详情。
- **IMR Press（ProPub Submit）**　`manuData/getNum` 的分组计数是字符串。按 Under_Processing、Accepted、Rejected 分别读取 `manuData/selectPage`，合著另读 `coAuthor/selectPage`。从第 1 页开始，逐组核对计数与总数，跳过 Incomplete_Submission 和 UNCOMMITTED 草稿。稿号前缀对应 `journal/getSelect` 的 `value`，状态日期 `statusDate` 按日/月/年读。详情是弹窗，链接用 `/author/submitted-manuscripts?manuNo=<稿号>`。流程枚举来自编辑端，返修后仍可能沿用原稿号。**严禁调用 `POST /api/manuData/submit`，分步保存草稿和正式投稿共用这个写接口。**
- **EDAS**　默认列表不含已结束的会议。表里的截止日不能当作投稿日期。
- **INSTICC Primoris**　登录后进入 `PersonalPage.aspx`，`ReturnUrl` 不生效，须另开 `AuthorsHome.aspx`。`GET /primoris/api/login` 未登录返回 401，登录后返回 200，正文需解码两次 JSON。续登后首次访问作者页会先跳到 `Default.aspx?c=1`，复核会话仍有效后再读一次作者页。只有作者页明确显示 “You have no Papers submitted!” 且稿件区为空才记 0 篇。新版投稿向导没有保存草稿的步骤，最终提交才创建稿件，扩展不调用向导或创建接口。`papers/find` 未实测，正式稿结构待用户从列表页反馈。
- **Editorial System**　[账号跨刊通用](https://www.editorialsystem.com/ppen/register/)，看板和稿号按刊独立。目前只识别英文栏目名。空列表可能没有 `(0)`，退修列表只有退修日和截止日。
- **PeerJ**　与 Taylor & Francis 门户独立。稿件页跳到 `/new/` 表示无稿，跳到 `/login` 表示登录过期。决定用词参考[审稿流程研究第 8 页](https://peerj.com/articles/11999.pdf#page=8)。
- **Dove Medical Press**　稿号可能只出现在撤稿按钮上，不要跟随操作链接。[完整状态码](https://www.dovepress.com/author-guidelines/submission-status)中 `1e`、`1ec`、`1ee` 含义不同，Rejected 分组内也有 Withdrawn。
- **Ivyspring**　#160 截图中 `valid` 伴随 `Received on`，只能确认已投稿。未见状态码表，阶段依据 [IJMS 投稿说明](https://medsci.org/ms/submit?submissiontype=new)、[出版伦理](https://medsci.org/ms/ethics)和 [Journal of Cancer 题录](https://jcancer.org/v09p2571.htm)。
- **玛格泰克**　JournalX3 云版拒绝扩展对工作桌面计数接口的 POST。直接用 GET 查询八个常规列表及已录用（`acceptedgManuList`）、退稿（`rejectionManuList`）。同一文件夹翻页时遇到重复页或总数变化，报读取失败。经典版多个文件夹共用「需要修改稿件」或「看校样稿件」标题。《生态科学》的读取失败原因待核实，经典版反馈报告已区分跳转路径不符、解析失败和作者桌面未识别（#294）。
- **中华系列杂志**　空账号的作者中心只显示五栏。请求隐藏的「我参与的」栏会返回 HTTP 200 和业务码 `-1`。同一栏翻页时遇到重复页或总数变化，报读取失败。
- **勤云**　同一主机按 `jid` 分刊。空账号的列表返回 `records=0`，会话过期可能返回 HTTP 200 空正文。「待修改稿件」要求作者交回修改稿，「拟录用」还没有最终决定。同一栏翻页时遇到重复页或总数变化，报读取失败。
- **OJS**　2.x 列表日期可能只有月日，AME 的稿号能补年份。PKP 2.4 用 `submissionsPage` 翻页。首次连接和后台查询都逐页核对在投和归档列表，行数与页脚总数不符时报读取失败。3.3 和 3.4 的队列混有其他角色，按本人编号查询后逐篇核对作者身份。3.5 对没有作者身份的已登录读者也返回 401（`user.authorization.roleBasedAccessDenied`）。3.x 的日期不带时区。3.x 翻页时遇到重复页或总数变化，报读取失败。
- **cmsworkshops**　[ICASSP](https://cmsworkshops.com/ICASSP2027/Papers/FindPaperStatus.asp) 和 [FOCAPO-CPC](https://cmsworkshops.com/FOCAPOCPC2027/Papers/FindPaperStatus.asp) 的表单均向本页 POST，按钮值分别为 Find Paper 和 Find Submission。[ICASSP 2020 公开打印件第 1 页](https://www.omicas.co/sites/default/files/2022-07/Anexo%20P4_O2_A5%20Ponencia.pdf#page=1)显示结果地址为同目录的 `PaperStatus.asp`，Paper Status 为 PENDING 时 Technical Committee Review 可已在进行。录用、拒稿、撤稿的含义见[作者指南](https://cmsworkshops.com/ICASSP2027/papers/paper_kit.php)。成功页的 HTML、跳转方式和终态原文待核实。

## 五、跨平台规则

- **账号**　只有 ScholarOne 轮流读取。续登和轮换分开处理，临时切换账号不能改变上次确认的登录。经典 EM 作者菜单没有用户编号，借到的会话不能直接归给已保存账号。删除账号后，身份不明的会话只过滤已知移除的稿件键，避免漏掉同站其他稿件。见 [accounts.js](../lib/accounts.js) 和 [rotation.js](../lib/rotation.js)。
- **会话还原**　只有 HTTPS 权限时，`cookies.getAll` 可能漏掉非 Secure Cookie。ScholarOne 要按服务器和名称补取 `SESSION`、`AWSALB`。还原失败后停止轮换。
- **稿件合并**　同题可能是另一次投稿，缺稿号时尤其要核对来源和候选是否唯一。Elsevier 各入口见 [em-match.js](../lib/em-match.js)，Springer Nature 统一后台见 [snlink.js](../lib/snlink.js)，IEEE 跨系统稿件和重投关系见 [normalize.js](../lib/normalize.js)。
- **密码被拒**　平台明确拒绝后等用户更新密码，ScholarOne 和 eJournalPress 按刊区分。只停在登录页，没有错误提示，不能认定密码错。

## 六、ORCID 登录

[orcid.js](../lib/orcid.js) 优先使用平台账号。共用的 ORCID 凭证只发往 `https://orcid.org`，通常须有该平台的 ORCID 登录记录。SIAM 按刊处理，期刊密码缺失或被拒时也可借用已有 ORCID 会话。Taylor & Francis、Frontiers、NESTOR 的授权由本人确认。

2026-12-20 在 Edge 实测了 SIAM、MDPI、Springer Nature 和 Wiley 的完整流程。AIP Peer X-Press、AGU GEMS、IEEE Author Portal、PaperCept 和 TCCT 的登录页未见 ORCID 入口。

| 平台 | 登录入口 | 回跳地址及限制 |
| --- | --- | --- |
| SIAM | 各刊 `/cgi-bin/main.plex?form_type=sso_site_redirect&site_nm=orcid` | 回同刊 `/cgi-bin/main.plex?code=…&state=…` |
| MDPI | `auth.mdpi.com/login` 的「Login with your ORCID iD」 | `auth.mdpi.com/orcid/login` → `susy.mdpi.com/user/myprofile?authAll=true`。仅核实已关联账号 |
| Springer Nature | `#login-via-orcid-url` → `idp-google-authenticator.nature.com/orcid/pre-auth` | `idp-external-authenticator.springernature.com/orcid/post-auth` → `your-submissions`。授权页停留数分钟后 `state` 可能失效 |
| Wiley | `wiley.scienceconnect.io` 的 `button[aria-label="ORCID button"]` | `scienceconnect.io/proxy/api/oauth/2/orcid/callback` → 作者看板。带 `prompt=login`，已有 ORCID 会话也要重输密码 |
| Taylor & Francis | `accounts.taylorfrancis.com` 的 `#orcidBtn` | `api.taylorfrancis.com/v2/auth/user/auth/orcid/callback`，未用真实账号验证 |
| Frontiers | `www.frontiersin.org/people/login` 的「Continue with ORCID」 | 回跳主机 `identityprovider.frontiersin.org`，完整流程待实测 |
| A&A NESTOR | `nestor.aanda.org/redirect/orcid/auth` | 回跳地址未实测 |

# 平台与期刊覆盖清单

「支持哪些期刊」的唯一底稿，供网站、扩展、README 和宣传文案取用。按投稿系统接入，表里只列代表期刊。实现细节以代码为准，这里只记读代码不易知道的事。

最后更新：2026-12-29

**对外只说三种：支持、测试中、适配中。**「验证情况」只给自己看，用来决定宣传时点不点名、出问题先查哪里，不出现在网站和扩展里。

## 一、支持和测试中

| 投稿系统 | 代表期刊 / 会议 | 用户怎么连接 | 验证情况（自用） |
| --- | --- | --- | --- |
| IEEE ScholarOne、IEEE Author Portal | TPAMI、TNNLS、TII、TMI、TPWRS、T-ASE、TCYB 等绝大多数 IEEE 期刊 | 填一次 ScholarOne 账号，或在投稿网站登录一次 | ✅ 真实在审稿件及续登已验证；ScholarOne 多账号轮换 Edge 真机两轮通过。Author Portal 按账号显示仅离线 |
| ScholarOne 其他服务器（mc03、mc04…） | IEEE/CAA JAS；mc04 上的 SciELO 系、Duke UP 期刊 | 打开一次作者中心，或在 IEEE 卡「高级」里添加 | ⚠️ 代码与 mc 相同，没用真实稿件跑过 |
| 其他出版社的 ScholarOne 期刊 | Wiley、Taylor & Francis、Sage、Oxford、Cambridge、The BMJ 等仍用 ScholarOne 的期刊 | 打开一次作者中心 | ⚠️ Sage 登录（SAGE_LOGIN）仅离线验证 |
| IEEE PaperCept | TAC、L-CSS、CDC、ACC、RA-L、ICRA、IROS | 填一次账号（PIN 与 IFAC 不通用） | ⚠️ 与 IFAC PaperPlaza 同一套，入口页已核实 |
| IFAC PaperPlaza | Automatica、IFAC 世界大会等 | 填一次账号 | ✅ |
| IEEE EDS / IES Conferences Community | EDTM 等会议（confcomm.ieee-eds.org、confcomm.ieee-ies.org） | 登录后点扩展图标连接，或填写账号并自动续登 | 🔶 EDS 真实账号核实登录、空列表、过期 403 和自动续登。IES 仅核实未登录 403，续登仅离线验证。两站非空列表均仅离线验证（#88） |
| TCCT 会议系统 | CCDC、CCC | 填一次账号 | ✅ |
| EDAS（测试中） | IEEE ISIT 等会议 | 在 [edas.info](https://edas.info/) 登录后点扩展图标连接。每次登录都要人机验证，不记账号、不自动续登 | 🔶 真实稿件列表样本只有空列表。测试账号真机核实授权后自动连接、空列表 0 篇、会话失效报过期、恢复后重查成功（#242）。按表头推断非空稿件表，字段和状态仅用合成样本离线验证。读取全部稿件（含已结束的会议），截止日期不算投稿日期（#242） |
| HotCRP（测试中） | hotcrp.com 各会议及自建站 | 在会议网站点扩展图标 →「追踪这些稿件」。本地账号可按会议填写并续登，联合登录请在网页登录后再点图标 | 🔶 适配器仅离线验证。依据 3.5 测试站首页、稿件页、草稿、匿名 401 和登录表单样本，正式稿状态、日期按源码 paperexport.php 推断。未验证真实续登及自建站 |
| OpenReview | ICLR、NeurIPS、ICML、TMLR | 在 openreview.net 点扩展图标连接 | 🔶 真实账号仅核实登录和空列表；字段依据 [API v2 定义](https://api2.openreview.net/docs/api.yml) |
| Elsevier 新版投稿 | Food Chemistry 等使用 `submit.editorialmanager.com` 的期刊 | 登录后打开 Submissions 自动连接，跨刊查询 | 🔶 草稿和接口已核实，续登 Edge 实测；正式稿字段仅离线 |
| Elsevier Track your submission | Pattern Recognition、Neural Networks、Applied Energy、Water Research 等 | 粘贴确认邮件里的追踪链接，不用登录 | 🔶 用官方示例稿件核实 |
| Editorial Manager（经典版） | 大部分 Elsevier 期刊、Springer、PLOS、Cell Press、Wolters Kluwer 等 | 在作者主菜单点扩展图标 →「追踪这些稿件」；按刊记账号并续登 | 🔶 菜单和文件夹页真实核对，借已有登录 Edge 实测；记账号、密码续登仅离线 |
| MDPI | 全部 MDPI 期刊，含共同作者的稿件 | 登录后打开稿件列表自动连接，记账号并续登 | 🔶 自己的稿件真实跑通；⚠️ 共同作者稿件无样本 |
| Taylor & Francis 新投稿门户 | 使用 `rp.tandfonline.com` 的期刊 | 在门户点扩展图标连接 | ⚠️ 依据用户提供的看板结构，未用真实账号 |
| ACS Publishing Center | 使用 `publish.acs.org` 的 ACS 期刊 | 点扩展图标连接 | 🔶 Edge 验证手动登录和空列表；卡片字段为模拟 |
| Science | Science 系列 6 刊 | 在 cts.sciencemag.org 点扩展图标连接 | 🔶 登录、草稿列表、记账号和续登 Edge 实测；正式稿件仅离线 |
| Frontiers | Frontiers 期刊 | 在 My Frontiers 点扩展图标连接 | 🔶 项目接口和登录表单已核实；作者已投稿件无实样 |
| SSPH+（测试中） | International Journal of Public Health 等 | 首次在 [SSPH+ 作者中心](https://myfrontiers.ssph-journal.org/overview) 点扩展图标授权，已授权时打开看板自动连接，账号在 Frontiers 卡片中单独管理 | 🔶 已核实登录、空列表、草稿和过期响应，正式稿件与扩展续登仅离线验证（#192） |
| EasyChair | 使用 EasyChair 的会议 | 在 easychair.org 点扩展图标连接 | 🔶 登录、空列表、超时页 `/account/signin_timeout`、续登 Edge 实测；作者表格参考 #66，非空列表仅离线 |
| 科学出版社 SciCloud（测试中） | 中国科学：信息科学、科学通报等 | 在 www.scicloudcenter.com 各刊作者页点扩展图标连接，可填写邮箱和密码续登 | 🔶 真实账号核实登录、刊名、菜单、空列表、草稿行、过期跳转和自动续登，正式稿件仅离线验证（#179） |
| Editorial System | Psychiatria Polska 等（波兰 editorialsystem.com） | 在各刊作者列表页点扩展图标连接 | 🔶 Edge 真实空账号核实英文版登录、看板计数和四个空列表；非空列表与续登仅离线 |
| PeerJ | PeerJ 期刊 | 在 peerj.com 点扩展图标连接，记账号并续登 | 🔶 真实账号核实登录、空列表、草稿行、自动续登和删除账号后的过期判断，正式稿件仅离线验证（#142） |
| Optica Prism | Optica 期刊 | 在 prism.optica.org 点扩展图标连接 | 🔶 真实账号核实登录、空列表、草稿行和自动续登，正式稿件仅离线验证（#162） |
| Dove Medical Press | Dove 期刊 | 在稿件状态页点扩展图标连接 | 🔶 空列表、登录、过期跳转 Edge 实测；非空列表、续登仅离线 |
| OAE Publishing MESAS（测试中） | OAE 旗下期刊 | 每次登录都要验证，在 www.oaecenter.com 登录后点扩展图标连接 | 🔶 仅离线验证主列表草稿、空合著列表和错误响应。正式稿字段、详情链接按草稿结构和反馈截图推断，分页、合著行、工作页监听及自然过期未实测 |
| SPIE AuthorHub（测试中） | SPIE 期刊与会议 | 在 authorhub.spie.org 点扩展图标连接，可填写 SPIE 用户名和密码续登 | 🔶 真实账号核实登录、空列表、草稿行和两步密码续登，正式稿件仅离线验证（#167） |
| AME（测试中） | Translational Lung Cancer Research 等（`*.amegroups.org`） | 在作者列表页点扩展图标，授权后打开其他刊的作者列表即可添加，记账号并续登 | 🔶 真实样本有空列表、草稿和登录页，正式稿、月日补年及自动续登仅离线验证（#201、#202） |
| Tech Science Press IJS（测试中） | Computers, Materials & Continua（CMC）等 | 登录后在 ijs.tspsubmission.com 点扩展图标，授权后打开 [Submitted](https://ijs.tspsubmission.com/page/index.html#/v2/home/submitted) 自动连接，记账号并续登 | 🔶 侦察已核实登录、空列表、草稿及匿名响应。正式稿字段依前端代码推断，翻页、记账号和续登仅离线验证（#218） |
| Scholastica（测试中） | 使用 Scholastica 的期刊 | 在 [Scholastica](https://app.scholasticahq.com/) 登录后点扩展图标授权。已授权时打开单篇稿件等页面自动连接，可记邮箱和密码续登 | 🔶 真实稿件列表样本只有空列表和草稿。已提交稿件字段仅从前端代码推断，未拿到单篇页和群投样本。群投和未知类型提示未读全。测试账号真机核实连接、空列表、草稿不计、记账号和过期后同源续登（#239） |
| JCI / JCI Insight | The Journal of Clinical Investigation、JCI Insight | 在 www.the-jci.org 点扩展图标连接，可填写 JCI 用户名和密码续登 | 🔶 真实账号核实登录、空列表、草稿行和自动续登，正式稿件仅离线验证 |
| Inderscience Submissions | Inderscience 期刊 | 在投稿网站点扩展图标连接 | 🔶 登录、空列表、草稿行、跳裸域后续登 Edge 实测；正式稿件仅离线 |
| A&A NESTOR | Astronomy & Astrophysics | 在 nestor.aanda.org 点扩展图标连接 | ⚠️ 登录、续登、空看板和草稿行已核实；正式稿件按[作者指南](https://doc.nestor-edp.org/books/user-guide/page/what-is-the-status-of-my-article)模拟 |
| Wiley 作者看板 | Advanced Science 等 Research Exchange 期刊，含录用后出版进度 | 登录后打开作者看板自动连接，记账号并续登 | 🔶 真实账号和一份草稿核实，无在审稿件 |
| Springer Nature（Snapp 和统一后台） | BMC、Nature 系列（含 Nature MTS）、Scientific Reports、迁入 Snapp 的 Springer 期刊 | 打开任一来源的 Your submissions 自动连接 | ⚠️ Snapp 空列表和登录跳转已核实；详情页和统一后台卡片无实样 |
| AIP Publishing（Peer X-Press） | JAP、APL 等，每刊一个站（jap.peerx-press.org…） | 登录一次投稿的期刊网站即自动加入 | ⚠️ 主页、草稿详情、登录页已核实；「Live Manuscripts」按 APL 作者说明处理 |
| IOP Publishing | 全部 IOP 期刊 | 填稿件号（如 JPCM-123456），不用登录 | 🔶 接口和 19 个阶段名已核实 |
| IEICE（测试中） | IEICE 期刊（review.ieice.org） | 填「Receipt of Manuscript」邮件里的稿件号和密码 | ⚠️ 表单和错误页已核实，结果页依据用户诊断结构，仅离线验证（#147） |
| cmsworkshops（测试中） | ICASSP 等会议 | 填会议代码或 Paper Status 网址、稿件号和确认邮件里的查询密码。也可在结果页点扩展图标后填查询密码 | ⚠️ 公开表单和错误页已核实，结果页按 ICASSP 2020 打印件模拟，未用真实稿件验证（#145） |
| AMS | 美国数学会期刊 | 打开 EditFlow 确认邮件链接或生产进度页，点扩展图标。录用后也可填 AMS ID 和 Article ID | ⚠️ 无实样 |
| APS | Physical Review 系列 | 填稿件号（可带修改稿后缀，如 `R1`、`A`）和前三位作者之一的姓，顺序不限；也可粘贴查询网址 | ⚠️ 查询表单和「查不到」页已核实，查到时的结果页没有样本 |
| SIAM（eJournalPress） | SIAM 各刊（simax.siam.org…） | 在期刊网站点扩展图标连接 | ⚠️ 主页、草稿详情、登录页已核实；投出稿件只有 status_details 链接（依据用户截图） |
| AGU GEMS（eJournalPress） | AGU 各刊（`*-submit.agu.org`） | 在期刊网站点扩展图标连接 | ⚠️ 详情页按用户提供的结构，未用真实账号 |
| ASM、PNAS、GSA 等 eJournalPress 期刊 | `*.msubmit.net`、`www.pnascentral.org` 等的 `/cgi-bin/main.plex` | 在期刊网站点扩展图标连接 | 🔶 ASM 零稿件主页和经 CONNECT 续登、PNAS 连接和读取 Edge 实测；GSA 无真实账号 |
| Microsoft CMT | `cmt3.research.microsoft.com` 作者控制台 | 在稿件列表页点扩展图标 →「追踪这些稿件」 | ⚠️ 按 [Status 列](https://cmt3.research.microsoft.com/docs/help/author/author-notification.html)读状态，缺列记为 Submitted，仅离线 |
| Ivyspring | IJMS、Theranostics、IJBS、Journal of Cancer | 每刊手动登录后在 `/ms/status` 点扩展图标追踪，验证码由本人填写 | 🔶 登录和空账号已真实核实；有稿件的详情块依据 #160 用户截图，未获真实 HTML |
| OJS 2.x（测试中） | Journal of Environmental Informatics（`www.jeionline.org`）等 | 作者列表页点扩展图标 →「追踪这些稿件」，按刊记账号并用本站表单续登 | 🔶 JEI 2.4.3.0 的查询式空表、草稿和登录页有样本，正式稿状态、月日补年、路径式和续登仅离线验证。未实测翻页，页脚总数不符时报告读取失败（#205） |
| OJS 3.4 / 3.5 | Information & Culture 等自建站期刊 | 在作者看板点扩展图标 →「追踪这些稿件」，按刊记住登录 | 🔶 Edge 实测 3.5.0.6 空列表 200、仅读者身份返回 401 按零篇处理；正式稿件和续登仅离线 |
| 知网腾云采编系统（测试中） | `*.cbpt.cnki.net`，如《清华大学学报（哲学社会科学版）》《中国矿业大学学报》《中国电化教育》 | 在作者工作中心打开稿件列表，点扩展图标 →「追踪这些稿件」 | ⚠️ 依据脱敏页面结构和离线测试，未经真实在审稿验证 |
| 玛格泰克 JournalX3（2021 期刊群版） | 地理学报（自建域名）、机械工程学报、运筹与管理等（`*.manuscriptcloud.com`） | 每次登录都要验证码，请在网页上登录后，在工作桌面或作者文件夹点扩展图标，允许后台更新以读取各文件夹 | 🔶 地理学报真实账号核实登录、作者文件夹空列表和过期跳转；机械工程学报、运筹与管理真实账号在扩展里核实连接、8 个作者列表空列表、过期判断和网页重新登录后一分钟内恢复；云版拒绝扩展 POST，列表统一用 GET；非空列表仅离线验证（#41 #173 #178 #180） |
| 中华医学会杂志社作者中心（测试中） | 中华系列杂志（`author.medpress.yiigle.com`） | 每次登录需要滑块验证，请在网页上登录后打开「我的稿件」，点扩展图标连接 | ⚠️ 仅空列表实测，稿件行仅离线验证。多刊状态映射、日期和翻页按前端代码推断（#215） |
| 玛格泰克 JournalX3 子路径部署（测试中） | 电工技术学报（`dgjsauthor.cast.org.cn/webm`） | 在网页上登录后，在工作桌面、作者文件夹或稿件详情页点扩展图标，允许后台更新 | ⚠️ 已核实登录页和未登录时的跳转，注册需要手机号，登录后的页面识别和列表读取仅离线验证（#195） |
| 玛格泰克 JournalX 经典版（本地部署） | 《煤炭转化》等自建站期刊（`/Journalx_<刊>/`） | 在作者首页点扩展图标 →「追踪这些稿件」，允许后台更新，按刊记账号并续登 | 🔶 真实账号核实登录、13 个文件夹（12 个空列表、1 个草稿列表）、过期跳转和自动续登，正式稿件仅离线验证（#134） |
| 勤云（测试中） | 《中国软科学》（`www.cssm.com.cn`） | 每次登录都要验证码。在网页上登录后，在作者中心或稿件列表点扩展图标 →「追踪这些稿件」，允许后台更新 | 🔶 测试账号在专用 Chrome 里核实扩展连接、两栏空列表读取（0 篇）、退出后报过期、网页重新登录后一分钟内恢复。非空列表、翻页和状态映射仅离线验证（#233） |
| 其他用表格列出稿件的网站 | 部分中文期刊采编系统 | 在稿件列表页点扩展图标 →「追踪这些稿件」 | ⚠️ 通用识别，未逐一核对；识别不到时不显示 |

图例：✅ 真实在审稿件跑通；🔶 接口或页面已核实，缺真实在审稿件；⚠️ 没用真实稿件跑过。宣传时 ✅ 和 🔶 可以点名期刊；⚠️ 点名要慎重，出问题优先查这些。

### 对外分组

**IEEE**（TPAMI、TII、ICRA、CDC）、**Elsevier**、**Springer Nature**、**Science**、**Cell Press**、**PLOS**、**Frontiers**、**Wiley**、**MDPI**、**Taylor & Francis**、**ACS**、**PNAS**、**OpenReview**（ICLR、NeurIPS、ICML、TMLR）、**IOP**、**AIP**、**APS**、**Sage**、**Oxford**、**Cambridge**、**IFAC**（Automatica、Control Engineering Practice、IFAC World Congress、IFAC SYSID）。

还支持 The BMJ、Wolters Kluwer、AMS、SIAM、AGU、ASM、GSA、A&A、Inderscience、Editorial System、Dove Medical Press、Ivyspring（IJMS、Theranostics 等）、PeerJ、Optica、JCI（含 JCI Insight）、玛格泰克（地理学报、机械工程学报等）、TCCT（中国控制会议）、EasyChair、IEEE EDS/IES 会议、SciELO 和 Duke UP。

**测试中**　知网采编平台、科学出版社 SciCloud、中华系列杂志、勤云（中国软科学）、电工技术学报（玛格泰克 JournalX3）、IEICE、SPIE、OAE Publishing、SSPH+（International Journal of Public Health 等）、AME、Scholastica、OJS 2.x（Journal of Environmental Informatics 等）、Tech Science Press IJS（CMC 等）、cmsworkshops（ICASSP 等）、EDAS（IEEE ISIT 等）

Sage、Oxford、Cambridge、The BMJ、SciELO 和 Duke UP 限使用 ScholarOne 的期刊。PLOS、Cell Press 和 Wolters Kluwer 限使用 Editorial Manager 的期刊。

官网示例的核实依据（只核对公开入口）：

- **Cell Press**　EM 页面的刊名和 Cell Press 链接：[Cell](https://www.editorialmanager.com/cell/)、[Joule](https://www.editorialmanager.com/joule/)、[Cell Reports](https://www.editorialmanager.com/cell-reports/)、[iScience](https://www.editorialmanager.com/iscience/)
- **Cambridge、Sage、Oxford**　ScholarOne 登录页的刊名和出版社链接：Cambridge [JFM](https://mc.manuscriptcentral.com/jfm)、[Robotica](https://mc.manuscriptcentral.com/robotica)、[Data-Centric Engineering](https://mc.manuscriptcentral.com/dce)、[The ANZIAM Journal](https://mc.manuscriptcentral.com/anziam)；Sage [Sage Open](https://mc.manuscriptcentral.com/sageopen)、[JOM](https://mc.manuscriptcentral.com/jom)、[Organization Studies](https://mc.manuscriptcentral.com/orgstudies)、[JOME](https://mc.manuscriptcentral.com/jome)；Oxford [Bioinformatics](https://mc.manuscriptcentral.com/bioinformatics)、[Brain](https://mc.manuscriptcentral.com/brain)、[Systematic Biology](https://mc.manuscriptcentral.com/systbiol)、[MNRAS](https://mc.manuscriptcentral.com/mnras)
- **IFAC**　[Automatica](https://ifac-sms.org/conferences/scripts/start.pl) 投稿页要求登录 IFAC 工作区，未确认 EM 入口。[Control Engineering Practice](https://www.editorialmanager.com/conengprac/) 的 EM [作者说明](https://www.editorialmanager.com/conengprac/mainpage.html)指向 Elsevier 主页。[IFAC World Congress](https://ifac2026.org/pages/GuideToAuthors.html) 和 [IFAC SYSID](https://conferences.ifac-control.org/sysid2027/participate/) 指向 PaperPlaza，[现用入口为 IFAC SMS](https://ifac-control.org/about-ifac/ifac-papercept-is-now-ifac-sms/)。
- **知网采编平台（测试中）**　[清华大学学报（哲学社会科学版）](https://qhdz.cbpt.cnki.net/index.aspx?t=1)的[投稿须知](https://qhdz.cbpt.cnki.net/EditorH3N/PromptPageInfo.aspx?t=v&c=1)指定通过该平台上传 Word 稿件，不收纸质或邮箱投稿。[中国矿业大学学报](https://zgkd.cbpt.cnki.net/EditorD2N/index.aspx?t=1)（EI、CSCD）的[官网投稿须知](https://kdxb.cumt.edu.cn/tgxz.htm)要求登录本刊网站投稿，官网的「投稿登录」即指向该平台。[中国电化教育](https://zdjy.cbpt.cnki.net/index.aspx?t=1)的[投稿须知](https://zdjy.cbpt.cnki.net/EditorAN/PromptPageInfo.aspx?t=v&c=1)第 7 条确认该站为唯一官网，要求实名注册投稿。三刊均已核实作者工作中心登录页，官网现列《中国矿业大学学报》。
- **勤云（测试中）**　[中国软科学](https://www.cssm.com.cn/)页脚标明由北京勤云科技发展有限公司提供技术支持，[作者登录页](https://www.cssm.com.cn/zgrkx/author/login)的刊代码是 `zgrkx`。

## 二、适配中

2026-12-25 起，用户申请的网站一律适配，不再判暂不支持。适配中的单保持打开，发版上架后回复关单。

| 平台 | 覆盖范围 | 对用户怎么说 | 进展与要点（自用） |
| --- | --- | --- | --- |
| HotCRP | 各类会议 | 不对外提 | 通用识别够用 |
| 微信小程序查询、Hindawi | — | 不对外提 | 扩展接不了；Hindawi 已并入 Wiley |

弹窗里的「暂不支持」提示来自 `lib/hosts.js` 的 `UNSUPPORTED_SITES`（当前为空）。

## 三、对外呈现在哪里

改了这份清单，同步改这几处：

- 官网 `site/index.html` 的 `#support`：19 张出版社和平台卡（带代表期刊）和 1 张「中文期刊」卡（玛格泰克下的电工技术学报、知网采编平台、科学出版社 SciCloud 标测试中），4 列正好排满；下方 21 个「还支持」标识（PNAS 及其余还支持的平台，会议系统排最后，每行 7 个、窄屏 3 个）；末尾一行测试中（中华系列杂志、勤云（中国软科学）、IEICE、SPIE、OAE Publishing、SSPH+、AME、Scholastica、OJS 2.x（Journal of Environmental Informatics 等）、Tech Science Press IJS（CMC 等）、cmsworkshops、EDAS），一句怎么申请新网站。卡片或标识增减时保持各断点排满。
- 扩展首次引导、账号页「添加平台」和反馈下拉框共用 `lib/view.js` 的 12 家主要出版社：IEEE、Elsevier、Springer Nature、Science、Frontiers、Wiley、MDPI、Taylor & Francis、ACS、PNAS、AIP、APS。「添加平台」按 `ADD_GROUPS` 分「出版社」「会议」「中文期刊」三组全部显示，Sage、Oxford、Cambridge、PLOS、Cell Press、Wolters Kluwer、The BMJ、知网采编、玛格泰克、勤云是只给添加步骤的格子（`ADD_GUIDES`）。悬停时标「测试中」的平台由 `ui/options.js` 的 `TESTING` 指定。反馈下拉框其余按「会议」和「更多平台」分组。
- `README.md`、`README.en.md`（官网分组、连接方法、期刊限制）。
- 商店介绍 `dist/chrome-store/listing.md`、`dist/edge-store/listing.md`（含权限说明，适配中清单与网站一致）。
- 隐私政策 `site/privacy.html` 里列的平台。

反馈入口：追踪面板「设置 → 反馈问题」（`ui/feedback.js`），服务端见 [部署说明](../deploy/README.md)。

## 四、外部网站的非显而易见事实

- **ScholarOne**（`adapters/scholarone.js`）：会话 Cookie 按服务器分（mc 与 mc03 互不影响），同一服务器上打开任何登录页都会让所有站点掉线，所以先用令牌查完，再把所有登录页一起打开、逐个提交。用户 10 分钟内用过 ScholarOne 时只推迟重新登录。登录按首页选 `LOGIN` 或 `SAGE_LOGIN`。按期刊开启 ORCID，TII、TNNLS 登录页没有按钮。重新登录后 `XIK_CUR_USER_ID` 会变（Edge 实测），不能当账号标识。已进作者看板、侧栏只有说明和邮件入口时按零篇处理。状态行写有 `a resubmission has been submitted` 时旧稿记为已重投。
- **IEEE Author Portal（ReX）**（`adapters/rex.js`）：与 Wiley 投稿系统 `submission.wiley.com` 同一套。本人标识取 `/api/rex/v2/user` 的 `userId`。登录 Cookie 由 Keycloak 放在 `auth.submission.researchexchange.com`，扩展无该主机权限，无法保存和还原会话。
- **经典 Editorial Manager**（`adapters/web.js`、`lib/em-login.js`、`lib/scan.js`）：`Default.aspx`、`default2.aspx` 可能只有一个未设 src 的框架，要读同源 iframe；文件夹数字在旁边的 span 里；全是 0 篇的菜单不算登录过期。公开登录页的 `hdnUseIdentityLogin` 决定用本刊账号还是共用的 Elsevier 统一登录（`emsubmit`）。部分期刊用 `DotNetPopUps/OrcidPopUp.aspx?authenticate=1` 弹窗做 ORCID（回调 `window.opener.authenticateOrcid`，会请求 `logUserOut=true`），未接入。
- **Elsevier 新版投稿**（`adapters/emsubmit.js`）：自动连接时用 `user/session/<期刊>` 确认登录。定时查询直接从 `user/submissions` 跨刊读取，跳过 INIT 和草稿。已知在投稿件缺失时，核实缺稿期刊的会话后最多补查一次，仍缺则提示并保留上次记录。续登可能跳回本刊首页而非列表。正式稿可能只有内部编号。`Author Agrees to Transfer` 算已转投，`Transfer Pending` 算本刊拒稿（Springer 的待转投含义不同）。
- **MDPI**（`adapters/mdpi.js`）：先从 `/user/my_manuscripts/status` 取 `susy_csrf_token`，再从 `/user/ajax/get_api_jwt` 取令牌，调 `/restapi/my_manuscript/list?status_type=…` 时必须带 `susy-auth-token: Bearer …` 和 `susy-csrf-token`，缺一返回 403。CDN 拦无头浏览器（403「Access Denied」）。共同作者稿件没有接口。
- **Wiley**（`adapters/wiley.js`）：读 `authors.wiley.com/dashboard/api/v2/cards`（带 Cookie，一次全量）；206 或带 `affectedSystem`/`errorMessage` 表示部分缺失。未登录时 302 到 `/dashboard/error`。`UAXD_SESSION` 几小时失效；续登打开 `/dashboard/api/v1/auth/login?returnUrl=…`，`wiley.scienceconnect.io` 记得用户时约 7 秒直接跳回。不用 `submission.wiley.com`：它不含录用后的出版阶段。登录途中后台请求会拿到新的匿名会话 Cookie 冲掉登录，必须等标签页回到已登录页面。
- **Springer Nature Snapp**（`adapters/snapp.js`）：`submission.springernature.com/your-submissions` 服务器渲染，会话在 `idp_session`，后台请求续不上、真实页面里能，所以续登时打开后台标签页。未登录经 `idp.springernature.com` 跳到 `idp-personal-authenticator.springernature.com`（只有邮箱框）。空列表 `.c-submissions-list` 里是「No records found」。草稿不在列表里，草稿详情页返回 500。详情页 `/submission-details/<uuid>`（地址来自第三方扩展 doctorqing/manuscript-tracker）。
- **Springer Nature 统一后台**（`adapters/snapp.js`、`lib/snlink.js`，与 Snapp 同一轮读取，一边失败保留另一边）：`link.springernature.com/home/submissions` 的卡片可能没有链接；链接指向 Snapp、Nature MTS 或经典 Editorial Manager 时，同刊、完整标题相同且双方各只有一条才合并，保留原投稿系统的稿号和状态。经典 Editorial Manager 还须主机名相同，不含新版投稿。
- **eJournalPress**（AIP、SIAM、AGU、ASM、PNAS、GSA、Nature MTS；`adapters/aip.js`、`lib/extract.js` 的 `pxpPage`）：主页和登录页同一网址 `/cgi-bin/main.plex?form_type=home`，只靠 Cookie。稿件可能直接列在作者主页，也可能在名称含 Manuscripts 的文件夹里。新版工作台按角色区分任务，只跟进作者区计数大于零的稿件文件夹。草稿带「Continue Partial Submission」。Nature MTS 的分刊从 `mts-spd.nature.com/apps/spd.plex` 的 Manuscripts 区发现。**SIAM** 的 Cloudflare 拦后台请求和页面代发请求（Edge 实测 403），不拦正常打开的网页，所以在后台标签页逐页打开（`lib/worker.js` 的 `readViaTab`）。**ASM 等 msubmit** 期刊通过 CONNECT（`*.scienceconnect.io`）登录，登录页有本刊 CONNECT 入口时直接打开借现有会话；不借用 Wiley 密码，`/login/join` 授权由本人确认。
- **ACS**（`adapters/acs.js`）：页面内用 `e-shop` 中的会话编号查 `users/me`，再用 `platform_token` 查 ChronosHub 的 `AuthorDashboard`；不读审稿站 `acs.manuscriptcentral.com`。登录页的隐藏风险检测字段不算人机验证。
- **Science**（`adapters/science.js`）：用 `/scc` 下的 TOKEN 请求 `/scc/api/article/tasks/external`，只收 author；登录确认用 `/scc/api/security/user/info`。
- **Frontiers**（`adapters/frontiers.js`）：需要 `myfrontiers`、`ebhub-api`、`www` 三个子域；读 `GET /v2/projects` 只收 `authoring`。登录接口返回 HTTP 412 且 Code 为 6 表示密码错误。SSPH+ 在 `ssph-journal.org` 下单独授权和保存账号，项目接口 204 表示零篇，401 表示会话过期。登录返回 412、Code 66 时需本人在网站完成账号关联。
- **EasyChair**（`adapters/easychair.js`）：从 `/my/conferences` 选作者身份会议，新版列表不列角色时到 `/my/roles` 确认。读取 `/conferences/overview`，缺状态时查稿件详情。行颜色不代表决定。
- **Editorial System**（`adapters/editorialsystem.js`）：账号跨刊通用（见[注册提示](https://www.editorialsystem.com/ppen/register/)），看板和稿号按刊独立。按 `/<刊>/dashboard/` 栏目计数，只查非空的四个作者列表（`/<刊>/author/` 下 `sent/`、`final/`、`coauthored/`、`withdrawn/`）。**栏目名只认英文**（`lib/hosts.js` 的 `ES_LISTS`），波兰语等界面会报「未认出作者页面」。空列表可能没有 `(0)`。退修列表只有退修日和截止日，没有投稿日。
- **PeerJ**（`adapters/peerj.js`）：独立于 T&F 门户。读 `/manuscripts/` 列表页，跳到 `/new/` 表示无稿，跳到 `/login` 表示登录过期。跳过 `Not Submitted` 草稿，按页面状态标签的完整文本归类，大小修、接收和拒稿的含义参考 [PeerJ 审稿流程研究第 8 页](https://peerj.com/articles/11999.pdf#page=8)，正式稿标签尚未实测。
- **Dove Medical Press**（`adapters/dove.js`、`lib/dove.js`）：跨刊读 `script_status.php`，按页面总数核对。稿号只从撤稿按钮上取，绝不跟随操作链接。按[完整状态码](https://www.dovepress.com/author-guidelines/submission-status)归类，Rejected 组中注明 Withdrawn 的算已撤回。标题在左列链接里，表格是相邻单元格成对的字段。自动登录只提交到本站 `login.php`。
- **Ivyspring**（`adapters/web.js`、`lib/extract.js`）：#160 截图里 `valid` 伴随 `Received on`，只确认已投稿。其余阶段参考 [IJMS 投稿说明](https://medsci.org/ms/submit?submissiontype=new)、[出版伦理](https://medsci.org/ms/ethics)和 [Journal of Cancer 论文题录](https://jcancer.org/v09p2571.htm)中的收稿、审稿、修回、拒稿、撤稿、接收和出版流程。未见状态码表，仅匹配明确的完整英文词组，其他保留 unknown。
- **Inderscience**（`adapters/inderscience.js`）：没有会话时常跳到不带 www 的裸域登录，两个主机各有会话，所以要两个权限，登录后用 www 的 `/track/index.php?mode=c` 确认。有 Imperva 验证。
- **A&A NESTOR**（`adapters/nestor.js`）：有 DataDome 验证。To-do list 算待作者处理。
- **Taylor & Francis**（`adapters/tandf.js`）：看板在浏览器里渲染，需打开后台标签页读取；登录在 `accounts.taylorfrancis.com`。`Revision Incomplete`、`Submission Returned to Author` 算需修改。
- **OpenReview**（`adapters/openreview.js`）：须在网站页面内带会话查 `api2` 的 `/notes`，按 `openreview.user` 的 `profile.id` 筛作者，`invitations` 含 `/-/Submission` 结尾项的才是投稿；状态取 `content.venue.value`，「会议名 + Submission」算已投稿。
- **勤云**（`adapters/qinyun.js`）：按主机和 `jid` 分刊。每轮从两张 jqGrid 的脚本取 `current_url` 和 `colModel`，只向本站对应的列表接口 POST。空账号返回 `records=0`，会话过期可能返回 HTTP 200 空正文。以「稿件查询」的稿号、标题和投稿时间为准，「待修改稿件」要求作者交回修改稿，同号覆盖为需修改。其余只按 `func_status` 的完整文字归类，待编辑部处理按已投稿，初审按编辑处理，外审按审稿中，拟录用等未定措辞保留未识别。没有真实非空行样本。
- **OJS 2.x**（`lib/scan.js`、`adapters/ojs.js`）：按刊读 Active 和 Archive，排除草稿。月日取不晚于今天的最近一次，仅 AME 优先使用稿号年份并走统一登录。
- **OJS 3**（`adapters/ojs.js`、`lib/ojs.js`）：3.5 用 `_submissions/assigned?assignedWithRoles[]=作者`；3.4 的 `_submissions` 是混合队列，要从本刊看板取本人编号再逐篇核角色。3.5 对无作者身份的已登录读者返回 401 `user.authorization.roleBasedAccessDenied`，按零篇处理，不当登录过期。日期不带时区，按期刊日历日显示。
- **APS**（`adapters/aps.js`）：公开表单 `authors.aps.org/Submissions/status/?accode=…&author=…`。
- **cmsworkshops**（`adapters/cmsworkshops.js`）：[ICASSP](https://cmsworkshops.com/ICASSP2027/Papers/FindPaperStatus.asp) 和 [FOCAPO-CPC](https://cmsworkshops.com/FOCAPOCPC2027/Papers/FindPaperStatus.asp) 的表单均向本页 POST，按钮值分别为 Find Paper 和 Find Submission。[ICASSP 2020 公开打印件第 1 页](https://www.omicas.co/sites/default/files/2022-07/Anexo%20P4_O2_A5%20Ponencia.pdf#page=1)显示结果地址为同目录的 `PaperStatus.asp`，Paper Status 为 PENDING 时 Technical Committee Review 可已在进行。录用、拒稿、撤稿的含义见[作者指南](https://cmsworkshops.com/ICASSP2027/papers/paper_kit.php)。当前成功页的 HTML、跳转方式和终态原文仍待核实。

## 五、跨平台规则

- **多账号**（`lib/accounts.js`、`lib/rotation.js`）：ScholarOne、IEEE Author Portal、经典 EM 和 Elsevier 新版投稿都能保存多个账号。**只有 ScholarOne 自动轮流读取**（`ROTATION`），这是定死的范围，不再扩展到其他平台。其他平台只读当前登录的账号，其他账号保留上次结果。IEEE 因 Keycloak Cookie 在无权限主机而做不到（见 ReX）。
- **轮换的 Cookie 处理**：默认权限下 `cookies.getAll` 会漏掉非 Secure Cookie，要另用 HTTPS 地址按名称补取；在当刊 `mc*.manuscriptcentral.com` 补取 `SESSION`、`AWSALB`；还原失败时写 `rotationStopped` 停止轮换。
- **稿件归属**：ScholarOne 用本次确认的登录名，ReX 用 `userId`，经典 EM 作者菜单没有用户编号，按刊记录本次确认的登录。认不出的会话不猜归属。
- **合并**（`lib/normalize.js`）：Elsevier 追踪链接、经典 EM 与新版投稿：同刊同稿号合并；缺稿号时按同刊、完整标题、本地投稿日相差至多一天双向唯一匹配，保留新版记录，显示正式稿号。IEEE Author Portal 与 ScholarOne 的完整稿号相同，刊名只差 IEEE 或联合主办机构前缀时也合并。IEEE Author Portal 无稿号修改稿与同刊同题、仍在修改的 ScholarOne 原稿唯一配对时合并，保留 ScholarOne 稿号与状态。标题只差标点、空格、连字符视为同题，编号、单字母、`+`、`#` 仍区分。
- **密码被拒**：记账号指纹，换密码前不再试；ScholarOne、AIP 按期刊记。自动登录提交两次仍停在登录页且无错误提示时不算被拒。
- **界面超时**（`ui/common.js`、`lib/vault.js`）：只有读取状态和追踪列表限时 10 秒，超时显示「重新加载插件」；扩展存储读取和账号库（IndexedDB）事务限时 5 秒。存储损坏时「全部清除」仍可绕过队列清空并重载。

## 六、ORCID 登录

`lib/orcid.js`；共用的 `orcid` 凭证只发往 `https://orcid.org`。2026-12-20 Edge 实测通过 SIAM、MDPI、Springer Nature、Wiley。

| 平台 | 登录入口 | 回跳地址及限制 |
| --- | --- | --- |
| SIAM | 各刊 `/cgi-bin/main.plex?form_type=sso_site_redirect&site_nm=orcid` | 回同刊 `/cgi-bin/main.plex?code=…&state=…` |
| MDPI | `auth.mdpi.com/login` 的「Login with your ORCID iD」 | `auth.mdpi.com/orcid/login` → `susy.mdpi.com/user/myprofile?authAll=true`。仅核实已关联账号 |
| Springer Nature | `#login-via-orcid-url` → `idp-google-authenticator.nature.com/orcid/pre-auth` | `idp-external-authenticator.springernature.com/orcid/post-auth` → `your-submissions`。授权页停留数分钟后 `state` 可能失效 |
| Wiley | `wiley.scienceconnect.io` 的 `button[aria-label="ORCID button"]` | `scienceconnect.io/proxy/api/oauth/2/orcid/callback` → 作者看板。带 `prompt=login`，已有 ORCID 会话也要重输密码 |
| Taylor & Francis | `accounts.taylorfrancis.com` 的 `#orcidBtn` | `api.taylorfrancis.com/v2/auth/user/auth/orcid/callback`，未用真实账号验证 |
| Frontiers | `www.frontiersin.org/people/login` 的「Continue with ORCID」 | 回跳主机 `identityprovider.frontiersin.org`，完整流程待实测 |
| A&A NESTOR | `nestor.aanda.org/redirect/orcid/auth` | 回跳地址未实测 |

AIP Peer X-Press、AGU GEMS、IEEE Author Portal、PaperCept 和 TCCT 的登录页没有 ORCID 入口。只在平台记入过 ORCID 使用（`usedBy`）且没有平台密码时用已保存的 ORCID；SIAM 例外：按刊记录、不要求 `usedBy`，期刊密码被拒时也可改用 ORCID，没有 ORCID 账号时可借浏览器已有的 ORCID 会话。Taylor & Francis、Frontiers、NESTOR 的授权由本人确认。

## 七、升级验证情况

用真实稿件跑一次，把页面样本放进 `test/fixtures.local/`（不入库），在测试里加用例。APS 尤其需要一份查到稿件时的结果页；Editorial System、Dove、OJS 需要非空列表。

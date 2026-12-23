# 平台与期刊覆盖清单

这份清单是「支持哪些期刊」的唯一底稿，供网站、扩展、README 和宣传文案取用。扩展按投稿系统接入，同一系统上的期刊都能用，所以表里列的是代表期刊，不是全部。

最后更新：2026-12-21（1.3.1）

**对外只说两种：支持、暂不支持。**「验证情况」一列只给自己看，用来决定宣传时点不点名、出问题先查哪里，不出现在网站和扩展里。

## 一、支持

| 投稿系统 | 代表期刊 / 会议 | 用户怎么连接 | 验证情况（自用） |
| --- | --- | --- | --- |
| IEEE ScholarOne、IEEE Author Portal | TPAMI、TNNLS、TII、TMI、TPWRS、T-ASE、TCYB 等绝大多数 IEEE 期刊 | 填一次 ScholarOne 账号，或在投稿网站登录一次 | ✅ 真实在审稿件及浏览器续登已验证。Author Portal 同时显示各账号已读到的正式稿，跳过草稿。合著稿可归多个账号。仅由它发现且无登录方式的 ScholarOne 站点静默跳过。换账号和跳过逻辑已离线验证 |
| ScholarOne 其他服务器（mc03、mc04…） | IEEE/CAA JAS；mc04 上的 SciELO 系、Duke UP 期刊 | 登录后打开一次该期刊的作者中心；或在 IEEE 卡片的「高级」里添加站点，单刊账号在 ScholarOne 账号处填写 | ⚠️ 代码和 mc 上的同一套，没用真实稿件跑过 |
| 其他出版社的 ScholarOne 期刊 | Wiley、Taylor & Francis、Sage、Oxford、Cambridge、The BMJ 等仍用 ScholarOne 的期刊 | 打开一次该期刊的作者中心 | ⚠️ 自动登录按首页选择 LOGIN 或 SAGE_LOGIN，Sage 仅做过离线验证 |
| IEEE PaperCept | TAC、TCST、L-CSS、CDC、ACC（控制系统学会）；RA-L、T-RL、ICRA、IROS、CASE（机器人与自动化学会） | 填一次 PaperCept 账号（PIN 和 IFAC 的不通用） | ⚠️ 和 IFAC PaperPlaza 同一套，入口页已核实，没用真实稿件跑过 |
| IFAC PaperPlaza | Automatica、IFAC 世界大会等 | 填一次账号 | ✅ 真实稿件跑通 |
| TCCT 会议系统 | CCDC、CCC | 填一次账号 | ✅ 真实稿件跑通 |
| OpenReview | ICLR、NeurIPS、ICML、TMLR | 在 openreview.net 点扩展图标连接，允许访问网站和接口。可记住邮箱密码，验证码由本人填写 | 🔶 真实账号仅核实登录和空列表。稿件字段依据 [API v2 接口定义](https://api2.openreview.net/docs/api.yml)，分页、状态和续登用模拟数据测试 |
| Elsevier 新版投稿（Submit your manuscript） | Food Chemistry 等使用 `submit.editorialmanager.com` 新版投稿的期刊 | 登录后打开 Submissions，自动连接并跨刊查询。可保存 Elsevier 账号，旧版稿件单独添加 | 🔶 Food Chemistry 草稿和接口已核实，会话过期后借 Elsevier 登录自动续登已在 Edge 实测。正式稿字段和保存账号登录仅用离线模拟数据验证 |
| Elsevier Track your submission | Pattern Recognition、Neural Networks、Applied Energy、Water Research 等 | 粘贴投稿确认邮件里的追踪链接，不用登录 | 🔶 接口用官方示例稿件核实，没有真实在审稿件 |
| Editorial Manager | 大部分 Elsevier 期刊、Springer、PLOS、Cell Press、Wolters Kluwer 等 | 登录后在作者主菜单点扩展图标 →「追踪这些稿件」。已添加的期刊可记住登录并自动续登，独立账号按刊保存，统一登录与新版投稿共用账号，也可借用已有登录 | 🔶 菜单和文件夹页用真实账号核对过，缺审稿中稿件的样本。Food Chemistry 经典版已实测无保存账号时借已有登录进入作者菜单。记账号、密码续登和后台从外壳改读菜单仅离线模拟验证 |
| MDPI | Sensors、Applied Sciences、Remote Sensing、IJMS、Energies 等全部 MDPI 期刊，包括你作为共同作者的稿件 | 登录后打开稿件列表自动连接，可记住账号并自动续登 | 🔶 自己的稿件：接口和扩展后台查询用真实账号跑通；⚠️ 共同作者的稿件：页面没有接口，没有稿件时的页面已核实，有稿件时没有样本，按稿件号（如 jcm-4360823）识别，认不出时提示用户反馈 |
| Taylor & Francis 新投稿门户 | 使用 `rp.tandfonline.com` 的期刊 | 在投稿门户点扩展图标连接，一次允许访问投稿和登录网站。可以保存邮箱密码，也可用 ORCID 自动登录，授权由本人确认 | ⚠️ 依据用户提供的看板结构和公开登录页实现，卡片和登录流程用模拟数据测试，未用真实账号验证 |
| ACS Publishing Center | 使用 `publish.acs.org` 的 ACS 期刊 | 点扩展图标连接，一次允许投稿和登录网站。可保存 ACS ID 和密码，人机验证由本人完成 | 🔶 测试账号已在 Edge 验证手动登录和扩展读取空列表。自动续登修正仅离线测试。卡片字段按接口结构和常见命名模拟，未用真实稿件验证 |
| Science | Science、Science Advances、Science Immunology、Science Robotics、Science Signaling、Science Translational Medicine | 在 cts.sciencemag.org 点扩展图标连接 | 🔶 真实账号核实了登录表单、密码错误、用户接口和草稿列表；2026-12-22 在 Edge 实测手动登录记账号和过期后最小化窗口自动续登。正式稿件和待作者处理仅离线验证 |
| Frontiers | Frontiers 期刊 | 在 My Frontiers 点扩展图标连接 | 🔶 真实账号核实了项目接口、登录表单，以及用身份字段排除草稿和审稿任务的依据。作者已投稿件未见实样，字段和阶段按接口结构与前端枚举模拟 |
| EasyChair | 使用 EasyChair 的会议 | 在 easychair.org 点扩展图标连接 | 🔶 真实账号核实了登录表单、空会议列表、登录超时页（`/account/signin_timeout`）、手动登录记账号和过期自动续登（2026-12-22 Edge）。作者表格参考 #66 的脱敏页面骨架。非空会议列表、单篇决定和密码错误仅用合成数据离线验证 |
| Editorial System | Psychiatria Polska 等 | 在各刊作者列表页点扩展图标连接 | 🔶 已在 Edge 用真实空账号核实英文版登录表单、看板计数、四个作者列表路径和已投空页。非空栏目链接、稿件行、日期、分页、记账号与续登仍需真机核对 |
| Dove Medical Press | Dove Medical Press 期刊 | 在稿件状态页点扩展图标连接 | 🔶 真实账号核实了空列表、登录表单和会话过期跳转（2026-12-22 Edge）。块内结构未实测，非空列表、记账号、自动续登和错密仅用合成页面离线验证 |
| Inderscience Submissions | Inderscience 期刊 | 在投稿网站点扩展图标连接 | 🔶 真实账号核实了用户名登录、空列表、草稿行、状态说明、手动登录记账号，以及没有会话时跳到不带 www 的站点后自动续登（2026-12-22 Edge）。正式稿件、详情日期和错密仅用合成页面离线验证 |
| A&A NESTOR | Astronomy & Astrophysics（A&A） | 在 nestor.aanda.org 点扩展图标连接，允许访问本站。可保存邮箱密码或用 ORCID，授权由本人确认 | ⚠️ 真实账号核实了邮箱登录、自动续登、空看板和未提交的草稿行。正式稿件按[作者指南](https://doc.nestor-edp.org/books/user-guide/page/what-is-the-status-of-my-article)和空看板结构模拟，ORCID 回跳地址待实测 |
| Wiley 作者看板 | Advanced Science、Advanced Functional Materials、Laser & Photonics Reviews 等在 Wiley 投稿系统（Research Exchange）上的期刊，录用后的出版进度也在 | 登录一次、打开作者看板就自动连接，记住账号、过期自动登录 | 🔶 接口用真实账号和一份草稿核实，没有在审稿件 |
| Springer Nature（Snapp 和统一后台） | BMC、Nature 系列（含 Nature MTS）、Scientific Reports、迁入 Snapp 的 Springer 期刊 | 打开任一来源的 Your submissions 自动连接，共用账号和续登 | ⚠️ Snapp 空列表和登录跳转用真实账号核实，详情页参考用户截图和第三方扩展。统一后台空页用真实页面离线核对，有稿件的卡片仅按脱敏骨架离线验证 |
| AIP Publishing（Peer X-Press） | Journal of Applied Physics、Applied Physics Letters 等，每本期刊一个网站（jap.peerx-press.org…） | 登录一次你投稿的期刊网站，这本期刊就自动加入，记住账号、过期自动登录 | ⚠️ 主页、草稿详情页、登录页用真实账号核实；投出后的「Live Manuscripts」文件夹没见过，按 APL 作者说明处理 |
| IOP Publishing | JPCM、Nanotechnology、MLST、PMB 等全部 IOP 期刊 | 填稿件号（如 JPCM-123456），不用登录 | 🔶 接口和 19 个阶段名称已核实，没有真实在审稿件 |
| AMS | 美国数学会期刊 | 打开 EditFlow 投稿确认邮件链接，或录用后用 AMS ID 和 Article ID 查到生产进度，再点扩展图标 | ⚠️ 作者页和生产结果页未见实样，按标签和表格解析 |
| APS | PRL、PRX、PRA–PRE、PR Applied 等 Physical Review 系列 | 填稿件号和作者姓，不用登录 | ⚠️ 查询表单和「查不到」页已核实，查到时的结果页没有样本 |
| SIAM（eJournalPress） | SIAM 各期刊，每本期刊一个网站（simax.siam.org…），和 AIP 共用 `adapters/aip.js` | 登录期刊网站后点扩展图标连接，可按期刊保存账号 | ⚠️ 主页、草稿详情页、登录页用真实账号核实；投出的稿件在「Live Manuscripts」文件夹里，只有 status_details 链接（依据用户截图） |
| AGU GEMS（eJournalPress） | AGU 各期刊（`*-submit.agu.org`） | 在期刊网站点扩展图标连接，按期刊允许访问，可保存该刊账号并自动登录 | ⚠️ 详情页按用户提供的结构测试。旧版 AGU Advances 迁移、刷新及自动登录用模拟数据验证，未用真实账号 |
| ASM、PNAS、GSA 等 eJournalPress 期刊 | `*.msubmit.net`、`www.pnascentral.org` 及其他独立子域名的 `/cgi-bin/main.plex` | 在期刊网站点扩展图标连接，按期刊保存账号，登录过期时自动登录 | 🔶 ASM 的零稿件主页和会话过期后经 CONNECT 自动续登已在 Edge 实测；PNAS 连接和读取已在 Edge 实测。未用 GSA 真实账号 |
| Microsoft CMT | `cmt3.research.microsoft.com` 作者控制台 | 在稿件列表页点扩展图标 →「追踪这些稿件」 | ⚠️ 通用网站读取 Paper ID 和标题，按 [Status 列](https://cmt3.research.microsoft.com/docs/help/author/author-notification.html)读取状态，无此列时记为 Submitted。仅离线验证 |
| OJS 3.4 / 3.5 | Information & Culture 等自建站期刊 | 在作者看板点扩展图标 →「追踪这些稿件」，按网站授权，按期刊记住登录 | 🔶 Edge 实测 3.5.0.6 作者空列表返回 200，仅有读者身份时接口返回角色拒绝（401），按零篇处理。正式稿件和续登仅离线验证。该刊启用人机验证，需要本人登录 |
| 其他用表格列出稿件的网站 | 部分中文期刊采编系统 | 在稿件列表页点扩展图标 →「追踪这些稿件」 | ⚠️ 通用识别，未逐一核对；识别不到时不显示 |

图例：✅ 真实在审稿件跑通；🔶 接口或页面已核实，缺真实在审稿件；⚠️ 没用真实稿件跑过。

宣传时：✅ 和 🔶 可以点名期刊；⚠️ 的点名要慎重，出了问题优先查这些。

### 对外分组

**IEEE**（TPAMI、TII、ICRA、CDC）、**Elsevier**、**Springer Nature**、**Science**、**Cell Press**、**PLOS**、**Frontiers**、**Wiley**、**MDPI**、**Taylor & Francis**、**ACS**、**PNAS**、**OpenReview**（ICLR、NeurIPS、ICML、TMLR）、**IOP**、**AIP**、**APS**、**Sage**、**Oxford**、**Cambridge**、**IFAC**（Automatica、Control Engineering Practice、IFAC World Congress、IFAC SYSID）。

还支持 The BMJ、Wolters Kluwer、AMS、SIAM、AGU、ASM、GSA、A&A、Inderscience、Editorial System、Dove Medical Press、TCCT（中国控制会议）、EasyChair、SciELO 和 Duke UP。

**暂不支持**　知网、玛格泰克

Sage、Oxford、Cambridge、The BMJ、SciELO 和 Duke UP 限使用 ScholarOne 的期刊。PLOS、Cell Press 和 Wolters Kluwer 限使用 Editorial Manager 的期刊。

官网示例的核实依据如下。核对公开入口不代表已用真实稿件验证。

- **Cell Press**　用 curl 跟随重定向，核对 Editorial Manager 页面中的刊名和 Cell Press 链接。[Cell](https://www.editorialmanager.com/cell/)、[Joule](https://www.editorialmanager.com/joule/)、[Cell Reports](https://www.editorialmanager.com/cell-reports/)、[iScience](https://www.editorialmanager.com/iscience/)
- **Cambridge**　通过 r.jina.ai 读取 ScholarOne 登录页，核对刊名和 Cambridge 的 Journal Home 链接。[Journal of Fluid Mechanics](https://mc.manuscriptcentral.com/jfm)、[Robotica](https://mc.manuscriptcentral.com/robotica)、[Data-Centric Engineering](https://mc.manuscriptcentral.com/dce)、[The ANZIAM Journal](https://mc.manuscriptcentral.com/anziam)
- **IFAC**　[Automatica](https://ifac-sms.org/conferences/scripts/start.pl) 的投稿页要求登录 IFAC 工作区，未确认 Editorial Manager 入口。[Control Engineering Practice](https://www.editorialmanager.com/conengprac/) 的 Editorial Manager [作者说明](https://www.editorialmanager.com/conengprac/mainpage.html)指向 Elsevier 期刊主页。[IFAC World Congress](https://ifac2026.org/pages/GuideToAuthors.html) 和 [IFAC SYSID](https://conferences.ifac-control.org/sysid2027/participate/) 的投稿指南均指向 IFAC PaperPlaza，[现用入口为 IFAC SMS](https://ifac-control.org/about-ifac/ifac-papercept-is-now-ifac-sms/)。

Sage 和 Oxford 已核对 ScholarOne 登录页刊名和出版社链接，未用真实稿件验证。

- **Sage**　[Sage Open](https://mc.manuscriptcentral.com/sageopen)、[Journal of Management](https://mc.manuscriptcentral.com/jom)、[Organization Studies](https://mc.manuscriptcentral.com/orgstudies)、[Journal of Management Education](https://mc.manuscriptcentral.com/jome)
- **Oxford**　[Bioinformatics](https://mc.manuscriptcentral.com/bioinformatics)、[Brain](https://mc.manuscriptcentral.com/brain)、[Systematic Biology](https://mc.manuscriptcentral.com/systbiol)、[MNRAS](https://mc.manuscriptcentral.com/mnras)

## 二、暂不支持

| 平台 | 覆盖范围 | 对用户怎么说 | 原因与要做需要什么（自用） |
| --- | --- | --- | --- |
| 知网腾云、玛格泰克、勤云 | 大量中文期刊 | 暂不支持；表格形式的稿件页可以试试点扩展图标 | 每本期刊一个子域名，登录常带验证码；需要一本有稿件的期刊账号 |
| HotCRP | 各类会议 | 不对外提 | 通用识别够用 |
| 微信小程序查询、Hindawi | — | 不对外提 | 扩展接不了；Hindawi 已并入 Wiley |

## 三、对外呈现在哪里

改了这份清单，下面几处要一起改：

- 官网 `site/index.html` 的 `#support` 按上述顺序展示 20 格代表期刊和会议，下方列出 13 个标识。末行放暂不支持的网站、申请入口和邮箱。
- 扩展首次引导、账号页「添加平台」和反馈下拉框共用 `lib/view.js` 的 12 家主要出版社，依次为 IEEE、Elsevier、Springer Nature、Science、Frontiers、Wiley、MDPI、Taylor & Francis、ACS、PNAS、AIP、APS。其余入口按「会议」和「更多平台」分组。
- `README.md`、`README.en.md` 采用官网分组，并列出连接方法和期刊限制。
- 商店介绍 `dist/chrome-store/listing.md`、`dist/edge-store/listing.md`（含权限说明，「暂不支持」清单要和网站一致）。
- 隐私政策 `site/privacy.html` 里列的平台。

## 四、用户怎么反馈

在追踪面板「设置 → 反馈问题」中提交。查不到某个网站的稿件时，请在该网站的稿件列表页点扩展图标后反馈。入口共用 `ui/feedback.js`。服务端和私有工单见 [部署说明](../deploy/README.md)。

## 五、实现备注（给后续开发）

- 缺账号或权限（`need-credential`）：`background.js` 的 `runPlatform` 统一处理。从没查成功过的平台记为「未配置」并设 `noSession`（IEEE、TCCT 的 `enabled` 据此不再去试，你没用的平台不会被访问）；查成功过的、并且这个平台还有在审稿件时，算要你动手的问题（`lib/view.js` 的 `needsYou`：问题横幅、图标「!」，刚出现时通知一次；没有在审稿件的只在账号页卡片里说）。打开该平台页面、填写或记下账号时清掉 `noSession`；删掉一个平台的最后一个账号时清掉 `lastOkAt`，当作不再用它。
- 密码被拒：只有一个账号的平台记 `rejectedStamp`（账号指纹），换账号之前定时查询跳过它（`stillRejected`）。ScholarOne、AIP 按期刊记在平台状态的 `rejected` 里（`rejectsPerSite`），只跳过那本期刊，其他期刊照查；账号页在那本期刊的账号旁标红。自动登录提交两次还停在登录页、又没有错误提示时，不算密码被拒，窗口留给你。
- 服务器出错（5xx、限流）：`lib/http.js` 的 `request` 直接抛「暂时不可用」，不当成没登录或改版；逐条查询的 Elsevier、IOP 用 `allowDown` 自己区分。
- 弹窗、自动识别和后台刷新不收审稿人、编辑工作台上的表格（`scanPage` 的 `notAuthor`）。
- 所有「读-改-写」本地存储的操作（稿件、平台状态、设置、日志、全部清除）都排在 `lib/store.js` 的同一个队列里；作废的查询（断开、全部清除之后）不再写平台状态。
- 权限：清单保留专用平台和常用投稿系统的访问权限。尚未接入的系统通过 activeTab 手动识别。其他网站沿用已有「允许后台更新」入口，拒绝或撤销授权后仍可手动刷新。
- ScholarOne 站点标识：mc 上是 `tii`，其他服务器是 `mc03/ieee-jas`。旧数据都是 mc 上的，不需要迁移。会话按服务器分，某个站点需要重新登录时，只顺带重登同一台服务器上的站点。状态行明确写有 `a resubmission has been submitted` 时，旧稿记为已重投，即使暂时没找到新稿。关联后续投稿时，标题仅有标点、空格或连字符差异视为同题，仍区分编号、单字母、`+` 和 `#`。
- 0.5.x 时 mc03、PaperCept、MDPI 还没有专门支持，用户可能把它们加成了「其他投稿网站」。升级后不做迁移：同一篇稿件在通用识别和专门支持的平台都有时，`hideDuplicates`（`lib/normalize.js`）只显示、只通知专门支持的那一条。
- PaperCept 三个站点共用 `adapters/paperplaza.js` 的 `makePaperPlaza`，账号 id 分别是 `paperplaza`、`css`、`ras`。
- MDPI 由 `adapters/mdpi.js` 处理。登录过期时，`listPage` 返回 null，`signInWindow` 在最小化窗口打开稿件页。`auth.mdpi.com` 的会话仍有效时直接跳回，否则使用已保存的账号。浏览器限制登录站访问时，已有 MDPI 账号的用户需先恢复权限。先打开 `/user/my_manuscripts/status` 取页面里的 `susy_csrf_token`，再从 `/user/ajax/get_api_jwt` 取令牌，然后带 `susy-auth-token: Bearer …` 和 `susy-csrf-token` 请求头调 `/restapi/my_manuscript/list?status_type=…`，少了这两个头会返回 403。MDPI 的 CDN 会拦无头浏览器（403「Access Denied」），扩展里提示「被拦截」，在 MDPI 页面上点扩展图标会马上重试。
- Editorial Manager：`lib/scan.js` 的 `framesOf`（跟进同源 iframe）、`countAfter`（文件夹数字在旁边的 span 里）、`menuLike`（全是 0 篇的菜单不算登录过期）；弹窗读取所有同源框架。经典版的 `Default.aspx` 和 `default2.aspx` 可能只提供一个未设置 src 的框架。`adapters/web.js` 每轮按原刊代码直接读取 `AuthorMainMenu.aspx` 和菜单中当前有稿件的文件夹，忽略添加时记下的旧文件夹。先读完所有已加入网站，再逐刊续登并重读。按公开登录页的 `hdnUseIdentityLogin` 选择本刊账号或共用的 `emsubmit`。只在同刊作者菜单确认手动登录成功，验证码、条款或资料页交给本人处理。
- Elsevier 新版投稿由 `adapters/emsubmit.js` 处理。打开 `/<期刊>/submissions` 时先查 `user/session/<期刊>`，登录后从 `user/submissions` 读取所有期刊的稿件，跳过 INIT 和未提交的草稿。连接时只请求投稿站、core 接口站和 id 登录站，现有 `*.editorialmanager.com` 权限已覆盖。过期后在最小化窗口打开上次的期刊，未知时以 FOODCHEM 为入口。续登窗口从列表跳回本刊首页时也检查会话，仍未登录就只跳一次登录入口。首页不触发自动连接。仅在 EM Identity 指向该刊新版投稿回调的 Elsevier 登录表单使用保存的账号。正式稿可能只有内部编号，单缺稿号不警告。`Author Agrees to Transfer` 算已转投，`Transfer Pending` 算本刊拒稿。
- 同刊同稿号的追踪链接和经典 EM 网页与新版合并显示。缺稿号时，经典网页和 Track 各自与新版按同刊、完整标题相同、本地投稿日相差至多一天双向唯一匹配。保留新版记录和状态，显示经典网页或 Track 提供的正式稿号，补入 Track 的审稿人数。升级或恢复备份时移除 submit 域名的通用网站配置，匹配到的旧记录合并历史和仍然有效的手动结束标记，同一状态任一来源已读就保留已读。暂时匹配不到的记录保留在面板，不再刷新，后续新版或旧版查到时再次匹配。
- ACS Publishing Center 由 `adapters/acs.js` 处理。连接时申请 `publish.acs.org` 和 `login.acs.org` 两个可选权限。最小化窗口打开[作者看板](https://publish.acs.org/app/dashboard)，等网页刷新登录凭据。页面内用 `e-shop` 中的会话编号查询 `users/me`，再用 `platform_token` 查询 ChronosHub 的 `AuthorDashboard`，不读取审稿站 `acs.manuscriptcentral.com`。手动登录后用用户接口确认成功才保存账号。自动登录只点一次可见的提交按钮，隐藏的风险检测字段不算人机验证。出现可见的验证框才请用户处理，密码被拒则停止重试。分栏数量与返回的卡片数不符时提示该栏未查全，已读稿件保留。草稿跳过，已接收和已发表都算接收，处理中没有细分状态时按审稿中，其余按卡片状态判定。缺稿号、标题、期刊或决定栏状态时报错，诊断列出卡片键名，不带值。
- Science 由 `adapters/science.js` 处理。只申请 `cts.sciencemag.org` 可选权限。用 `/scc` 下的 TOKEN 请求 `/scc/api/article/tasks/external`，只收 author，跳过未投出的草稿。修回、重投、校样和未完成转投标志都表示待作者处理，保留原状态。手动登录用 `/scc/api/security/user/info` 确认账号。密码被拒后停止重试。
- Frontiers 由 `adapters/frontiers.js` 处理。连接时一起申请 `myfrontiers.frontiersin.org`、`ebhub-api.frontiersin.org` 和 `www.frontiersin.org`。后台读取 `GET /v2/projects`，只收 `authoring`，按 `status` 文字或 `stage` 枚举判断阶段。会话失效时打开最小化看板。登录接口返回 HTTP 412 且 Code 为 6 时停止使用该密码。
- EasyChair 只申请 `https://easychair.org/*`。从 `/my/conferences` 选择作者身份的会议，再读 `/conferences/overview` 和必要的单篇页。不按行颜色推断决定。每次最多 20 个作者会议，会议和单篇页合计最多 60 次请求，相邻请求间隔至少 750 毫秒。超限报错，保留上次结果。
- Editorial System 由 `adapters/editorialsystem.js` 处理，只申请 `https://www.editorialsystem.com/*`。按[注册提示](https://www.editorialsystem.com/ppen/register/)和[用户协议](https://www.editorialsystem.com/User-agreement/)共用平台账号，逐刊连接。按 `/<刊>/dashboard/` 的栏目计数，只查非空的已投、最终决定、共同作者和撤稿列表，优先用栏目链接，缺链接时分别用 `/<刊>/author/` 下的 `sent/`、`final/`、`coauthored/` 和 `withdrawn/`。排除草稿、编辑和审稿任务。逐栏核对分页合并后的稿号数，不符时报列表不完整。已登录的空列表可没有 `(0)`。退修日只记作状态更新日。缺字段的诊断只留标签结构。
- Dove Medical Press 只申请 `https://www.dovepress.com/*`，跨刊读取 `script_status.php`，按页面总数核对稿件块。只取撤稿按钮上的编号，不跟随操作链接。优先按[完整状态码](https://www.dovepress.com/author-guidelines/submission-status)归类，无法识别时按分组判断，Rejected 组中注明 Withdrawn 的仍算已撤回。缺稿号或标题时仅保存出错块的标签结构。手动登录看到退出链接才记账号，自动登录只提交到本站 `login.php`。
- Inderscience 由 `adapters/inderscience.js` 处理。申请 `https://www.indersciencesubmissions.com/*` 和 `https://indersciencesubmissions.com/*` 两个可选权限：没有会话时网站常跳到不带 www 的站点，在那里登录后两个主机都有会话。读取作者已投稿列表 `/track/index.php?mode=c`，缺投稿日期时只跟随本站只读详情链接。草稿和审稿任务不收。登录后用页面上的登录身份和退出链接确认会话，遇到 Imperva 验证交给用户。
- A&A NESTOR 由 `adapters/nestor.js` 处理。只申请 `https://nestor.aanda.org/*` 可选权限。期刊代码来自用户打开的登录页或稿件页，未知时从 `/dashboard` 进入。后台先读 `/<期刊代码>/dashboard`，收到登录页后在最小化窗口打开看板，直接读取窗口里的页面。遇到 DataDome 验证交给本人。To-do list 算待作者处理，In progress 按状态归类，Finished 保留明确的接收、拒稿等结果，否则标为已结束。未提交的草稿跳过。三栏都明确为空或只有草稿时返回零篇。正式稿件从详情链接编号或行内稿号、状态文字识别，缺稿号或状态会报错，日志记录所在栏和不含文字的标签结构。
- Taylor & Francis 新投稿门户由 `adapters/tandf.js` 处理。连接时申请 `rp.tandfonline.com` 和 `accounts.taylorfrancis.com` 的可选权限。后台用最小化窗口打开 [投稿看板](https://rp.tandfonline.com/dashboard/)，登录过期时在投稿门户跳转到的统一登录页填表。手动登录后回到看板，等列表出现再确认门户账号。看板在浏览器里渲染后按每张卡的 SUBMISSION、TITLE、JOURNAL、STATUS 标签读取。`Revision Incomplete` 和 `Submission Returned to Author` 算需修改。只有出现明确的空列表提示才记为零篇，加载失败、等待超时或字段缺失都会报错。
- Wiley：`adapters/wiley.js`。读 `authors.wiley.com/dashboard/api/v2/cards`（带 Cookie，一次返回全部），草稿不追踪，稿件的键用不变的 `submissionId`；206 或带 `affectedSystem`/`errorMessage` 时结果不全，拿到的照常更新并提示部分没查到。没登录时 cards 302 到 `/dashboard/error`。`UAXD_SESSION` 是会话 Cookie，几个小时就失效。过期时 `lib/worker.js` 的 `signInWindow` 在最小化窗口里打开 `/dashboard/api/v1/auth/login?returnUrl=…`：`wiley.scienceconnect.io` 还记得你时直接跳回看板（2026-12 实测 7 秒，不用密码），停在登录页时 `content/login.js` 用保存的 Wiley 账号先填邮箱、再填密码。投稿系统本身是 `submission.wiley.com`（ReX 租户 1，`api/dashboard/1/submissions/_search`，和 IEEE 同一套），没有用，因为它不含录用后的出版阶段。MDPI、Wiley、AIP、Springer Nature 共用 `lib/hosts.js` 的 `SESSION_SITES`：你打开登录后的稿件页（`pages`）时自动连接（`connectSession`，ScholarOne 打开作者中心自动加入的同一思路），你断开过的记 `off`、不再自动连上；账号在登录页手动登录时自动记下（`content/login.js` 的 `FORMS` 统一填表和记账号，两步登录先记邮箱），账号页的同一格只是备用的手动填写（`wiley`、`mdpi`、`aip`、`snapp`）；会话过期时用 `signInWindow` 自动登录；登录途中后台不去请求（会拿到新的匿名会话 Cookie，冲掉正在进行的登录），窗口回到已登录的页面才确认。
- eJournalPress（AIP、SIAM、AGU、GSA 等）由 `adapters/aip.js` 和 `lib/extract.js` 的 `pxpPage` 统一处理。
  - Nature MTS（`mts-*.nature.com`）走 eJournalPress。`lib/nature.js` 从跨刊账户页 `mts-spd.nature.com/apps/spd.plex` 的 Manuscripts 区发现分刊，忽略审稿区和链接里的会话参数。`adapters/aip.js` 从各刊主页查询稿件。
  - AGU 主页只读作者任务区。横向表格能补充详情缺失的标题和日期。每刊最多打开 6 个文件夹，AGU 最多 30 个详情，其他期刊最多 60 个。旧版通用识别添加的 AGU Advances 在升级和恢复备份时移入期刊列表，去掉临时链接。
  - 除 Peer X-Press 专用域名外，按 HTTPS 子域名及 `/cgi-bin/main.plex` 路径识别。`*.msubmit.net` 已有清单权限，AGU 等站点仅申请该刊域名。页面登录脚本按已授权站点动态注册。
  - ASM 等期刊通过 CONNECT 登录。msubmit 登录页有本刊 CONNECT 入口时，最小化窗口直接打开该入口，借现有会话回到作者页。其他 msubmit 或已检测到 CONNECT 跳转的期刊仍从本刊主页续登。若需要填表，在账号页允许访问登录子域并为该刊填写账号。能识别登录主机时只申请该主机，msubmit 跳转目标不可见时可允许 `https://*.scienceconnect.io/*`。仅在本刊工作窗口使用该刊的账号，不借用 Wiley 密码，不采集普通 CONNECT 标签页的账号。`/login/join` 的授权由本人确认。
  - 读取：主页 `/cgi-bin/main.plex?form_type=home`（只靠 Cookie，登录页和主页同一个网址）→ 文字里带 Manuscripts 的文件夹（只跟一层）→ 稿件的 `view_ms` 或 `status_details` 页里的 Current Stage。只跟同一网站 `/cgi-bin/main.plex` 下的链接，`form_type` 像操作的不跟。有「Continue Partial Submission」的是草稿。文件夹名写着有稿件、却一篇也没认出来时报改版，日志里记下各页的链接种类。
  - 期刊列表：记在平台状态 `sites` 里，页面脚本看到已登录的期刊页面时由 `noticeSession` → `addAipSite` 加入。`okAt` 是最近一次读成功的时间；读成功过、后来遇到登录页的记进 `expired`，被人机验证拦下的记进 `verify`。
  - 登录：和其他平台共用 `signInWindow`。账号按期刊记在 `aip:<网站>`（登录时自动记下，或在账号页按期刊填写）；通用的 `aip` 账号只用于 AIP 期刊。密码被拒记在 `rejected[网站]`，换密码前不再试。
  - SIAM：`*.siam.org/cgi-bin/main.plex`，仅在网站访问受限时按期刊申请权限。Cloudflare 常拦后台请求、也拦窗口里页面代发的请求（2026-12-20 在 Edge 实测 403），不拦正常打开的网页：被拦时在最小化窗口里逐页打开期刊页面、由页面脚本交回 HTML 读取（`lib/worker.js` 的 `readViaTab`）。页面脚本通过退出链接、作者区或稿件详情表识别已登录状态，人机验证页和 ORCID 跳转页报 `between`。
- Springer Nature Snapp：`adapters/snapp.js` 加 `lib/extract.js` 的 `snappPage`。列表页 `submission.springernature.com/your-submissions` 由服务器渲染，只靠 Cookie。登录在会话 Cookie `idp_session` 里：后台请求续不上，真实页面里能（2026-12 实测），所以过期时走 `signInWindow`；登录页先填邮箱（`#login-email`），下一页填密码（密码页结构还没实测）；没登录时经 `idp.springernature.com` 跳到 `idp-personal-authenticator.springernature.com` 的登录页（只有邮箱框，没有密码框，所以按最终域名判断）；没有稿件时 `.c-submissions-list` 里是「No records found」。草稿不在列表里，草稿的详情页返回 500，所以至今没见过有稿件时的列表。详情页 `/submission-details/<uuid>`（地址来自第三方扩展 doctorqing/manuscript-tracker）都按文字找、限定在各自那一节：状态取「Current status」之后、下一节之前的第一个标题，备选「Progress so far」后面列表里带 `aria-current` 的一步（这一节只列走过的步骤，没有标记时取最后一项）；Title、Type、Journal 在「Your submission」之后找。列表页既不是空列表、又找不到详情页链接时报改版，不当成 0 篇；有下一页时提示只查了第一页；单篇详情页出错不影响其他稿件。拿到第一份真实稿件后，核对列表页的链接和详情页。
- Springer Nature 统一后台与 Snapp 在同一轮查询中读取。一边失败时保留另一边的结果。`link.springernature.com/home/submissions` 的稿件卡片有标题、期刊、状态就读取，没有链接也保留。原有 HTTPS 卡片沿用旧键。按入口域名、期刊和完整标题区分稿件，同刊同题再看链接，仍分不清时按组内顺序编号。链接不访问、不入库，只保存统一后台地址。来源不明时不与原投稿系统合并。页面标注的篇数和读到的篇数不符时，警告日志只记两个数量。入口指向 Snapp 或 Nature MTS 的卡片，分别与 Snapp 详情或 AIP 平台记录按同期刊、完整标题双向唯一匹配，匹配后显示原投稿系统的记录。
- OpenReview 由 `adapters/openreview.js` 处理。连接时一次申请 openreview.net 和 api2.openreview.net。最小化窗口从网站页面带登录会话查询 `/notes`，按 `openreview.user` 中的 `profile.id` 筛作者，按全部作品数翻页，只保留 `invitations` 里有以 `/-/Submission` 结尾的投稿。状态取 `content.venue.value`，会议名后接 `Conference Submission` 或 `Submission` 算已投稿，撤稿、拒稿和盲审等标签仍按原规则处理。稿号用会议名加编号，内部按作品 id 跟踪。空列表允许没有 count，缺字段或分页不完整报错。账号在「学会与会议」里填写，也可在连接后手动登录让扩展记住。会话过期只自动提交一次，遇到验证留窗口给本人。
- 弹窗里的「暂不支持」提示：`lib/hosts.js` 的 `UNSUPPORTED_SITES`（当前为空）；中文期刊系统各用各的域名，不在里面。只在没识别到稿件、又不是已添加的网站时显示；邮件模板只带网站首页，期刊名留给用户填（页面上猜出来的可能是稿件标题）。
- 稿件归属与移除（离线验证）：同一记录键只保留一份，合并读到它的账号。IEEE Author Portal 翻页前后核对本人接口 `/api/rex/v2/user` 的 `userId`，兼容旧版 `rexOwners`。ScholarOne 只用本次登录确认的默认或单刊登录名。Edge 实测 4 本刊重新登录后 `XIK_CUR_USER_ID` 全部变化，仅用于核对同刊会话，不能作为账号标识。经典 EM 作者菜单还没有可确认的用户编号，按刊记录本次会话已确认的独立或统一登录。稳定编号或登录名转小写后按来源做 SHA-256 摘要。短名取邮箱前缀或用户名。无法识别的会话不猜归属，旧稿也不自动算在已保存账号下。
- 账号页移除上述账号时默认同时删独有稿，共享稿保留。取消勾选会保留最后一次记录。能认出的已移除账号不写入稿件、不通知、不再记住密码，手动重新添加同一账号后解除。借用浏览器登录且认不出账号时，只跳过移除账号时实际删除的独有稿件键。其他稿件正常更新，不补归属。因此被移除账号新投的稿件可能出现，可逐篇选择「不再追踪」。这些删除键随账号移除记录备份，不计入设置中的已移除篇数，重新添加该账号即清除。其他平台仅删除凭据。所有平台均可在详情选择「不再追踪」，按键保留最后的本地记录，同版已合并来源一起移出列表和通知，在设置底部逐篇恢复。
- 多账号：ScholarOne 默认账号、单刊账号、IEEE Author Portal、经典 EM 单刊及统一登录都能保存多个登录名。旧凭据继续使用，新增登录后保留旧账号，同名更新密码。账号页可以逐个移除，备份按范围和登录名合并。只有 ScholarOne 会自动轮流读取多个账号。IEEE、经典 EM 和其他平台只读当前登录的账号，其他账号的稿件保留上次结果，在网站上切换账号后再查询就会更新。
- 账号页单账号保留原控件，展开后可点「+ 添加账号」。多个账号按行列出脱敏登录名、状态点、篇数和移除按钮。红点表示密码被拒，绿点表示有成功登录或读到稿件的记录，灰点表示仅保存。ScholarOne 只要有一刊读取成功就显示绿点，读到零篇也算成功。只有该账号适用的站点全部拒绝才显示红点。轮换读取成功的记录只用于显示，不改变续登选择。合著稿在每个所属账号下各计一篇，移除确认框只数独有稿，没有独有稿时只显示标题和按钮。
- 稿件列表和通知标题仅在同一平台有至少两个未移除账号读到在追踪的稿件时显示短名。ScholarOne 按站点分别判断。合著稿列出各自短名，仍只显示一份。面板和弹窗仍按期刊分组，短名放在每篇稿件的状态行末尾。
- 续登不受轮换开关或暂停标记影响。会话失效时先按 ScholarOne 本刊令牌、ReX 本人编号与登录名的对应关系或经典 EM 本刊登录记录匹配原账号。匹配不到时用最近确认登录成功的账号，跳过已移除或密码被拒的账号。多个账号都没有成功记录时等用户登录，单账号仍可直接续登。新版 EM 与经典版共用统一登录凭据，新版看板不参加轮换。
- IEEE Author Portal（ReX）只读当前登录的账号，其他账号保留上次结果。现有权限无法读取 `auth.submission.researchexchange.com` 上的 Keycloak 登录 Cookie，无法完整恢复原会话，因此不提供轮换。自动续登照常。
- 轮换时先读原会话，有相关页面开着就等下次。换号前在内存里保存 Cookie。默认权限下 `getAll` 会漏掉非 Secure Cookie，另用 HTTPS 地址按名称补取，合并去重后按域、路径、分区清空。读取完毕或中途出错都清掉临时 Cookie、还原并逐项核对。每读完一个其他账号，日志记下站点和篇数（含零篇），因页面打开或此前登录被拒而跳过时记录原因，均不写用户名。轮换时其他账号被某刊拒绝，首次只记日志，之后跳过该刊的这份登录，不因此报「部分没查到」。网络、解析和恢复失败仍逐刊记录原因，同一句警告每轮只显示一次。恢复或复核失败时在 `state:scholarone` 写入 `rotationStopped`，重新添加账号或确认手动登录后清除。
  - ScholarOne 在当刊的 `mc*.manuscriptcentral.com` 主机补取 `SESSION`、`AWSALB`，还原后用原令牌复查同刊会话。已进入作者看板、会话和作者角色明确且侧栏只有说明、邮件等非稿件入口时，即使没有稿件表也按零篇处理。Edge 真机连续查询两次，TII 的另一账号读到 0 篇，其余 3 刊因此前登录被拒而跳过。第二次查询沿用原会话读到 4 刊共 19 篇，无需重新登录。
- 备份与恢复：`lib/backup.js`（PBKDF2-SHA256 60 万次派生 AES-GCM 密钥加密，格式 `mituan-backup` v1）和 `background.js` 的 `collectBackup`、`restoreBackup`。备份含凭证库、设置、已连接的平台（AIP 带期刊）、添加的网站、稿件记录及其归属、已移除账号和已移除稿件，不含日志、会话和 ScholarOne 令牌。文件不可信：文件头（哈希、迭代次数 10 万到 200 万、各段编码和长度）严格校验，内容按白名单重建（`cleanVault`、`cleanSettings`、`newItems`）。恢复是合并：同一账号保留保存时间更晚的（一样新时保留本机的），链接和稿件号取并集，本机已有的稿件不被覆盖；恢复前作废正在进行的查询，设置、密文与稿件一次提交。本机已断开的平台保持断开，关闭的登录捕获不会被恢复操作开启。
- 升级验证情况：用真实稿件跑一次，把页面样本放进 `test/fixtures.local/`（不入库），在测试里加用例。APS 尤其需要一份查到稿件时的结果页。

### 扩展账号页的分卡

已连接的账号显示在「我的平台」。其余入口分为「添加平台」「会议」和「更多平台」。同一投稿系统可以服务多家出版社。

- ScholarOne：默认账号放在 IEEE 卡，填写时可选填期刊网址来保存单刊账号。「高级」保留站点管理和授权。已有单刊账号直接按原站点显示在所属出版社的列表里，刊代码紧跟在脱敏登录名后，无需重填。每本期刊归哪张卡，先看用户的选择，再看能不能认出是 IEEE 的（Author Portal 现在或以前发现的站点、期刊名或站点名含 IEEE）。期刊名来自稿件，或登录页、作者中心顶部的期刊名，没有稿件也有。知道期刊名而不是 IEEE 的归「其他出版社」；不知道期刊名的，在 IEEE 卡「高级」里加的留在 IEEE 卡，其余归「其他出版社」。后台记住手动登录的账号时用同一套规则：IEEE 期刊的存成默认账号，其他期刊的单独存在该站点上（显示在那本期刊的那一行，可以删除），不会变成 IEEE 的默认账号。
- Editorial Manager：添加时弹窗里选出版社，默认按页面上指向出版社网站的链接识别（只认 Elsevier、Springer Nature，认不准就归「其他出版社」）。后台只在没有归属时补一次，不改用户选过的。
- 账号页上的每个网站和 ScholarOne 期刊旁边都有下拉框，可以改归属。
- PaperCept 账号只放在 IEEE 卡。「会议」里的 PaperCept 入口直接展开对应表单。

防遗漏：稿件页不受分卡影响；每张卡有「没看到你的稿件？」提示，连上但没稿件时自动展开；诊断信息带各网站的归属和状态。`test/view.test.mjs` 检查每个查询平台都有卡、每个接入块都在某张卡上、旧链接 `#accounts/<旧 id>` 都能跳到现在的卡。

### ORCID 登录

`lib/orcid.js` 用 `state:orcid` 记录登录状态。共用的 `orcid` 凭证只发往 `https://orcid.org`。2026-12-20 在 Edge 实测通过 SIAM、MDPI、Springer Nature 和 Wiley 的 ORCID 登录。

| 平台 | 登录入口 | 回跳地址及限制 |
| --- | --- | --- |
| SIAM | 各刊 `/cgi-bin/main.plex?form_type=sso_site_redirect&site_nm=orcid` | 回到同刊 `/cgi-bin/main.plex?code=…&state=…` |
| MDPI | `auth.mdpi.com/login` 上的「Login with your ORCID iD」指向 `orcid.org/oauth/authorize` | `auth.mdpi.com/orcid/login` → `susy.mdpi.com/user/myprofile?authAll=true`。仅核实已关联账号 |
| Springer Nature | `#login-via-orcid-url` → `idp-google-authenticator.nature.com/orcid/pre-auth` | `idp-external-authenticator.springernature.com/orcid/post-auth` → 网关 → `submission.springernature.com/your-submissions`。授权页停留数分钟后 `state` 可能失效 |
| Wiley | `wiley.scienceconnect.io` 的 `button[aria-label="ORCID button"]` → `scienceconnect.io/proxy/api/oauth/2/orcid/start` | `scienceconnect.io/proxy/api/oauth/2/orcid/callback` → `authors.wiley.com/dashboard`。带 `prompt=login`，已有 ORCID 会话也要重新输入密码 |
| Taylor & Francis | `accounts.taylorfrancis.com` 的 `#orcidBtn` | `api.taylorfrancis.com/v2/auth/user/auth/orcid/callback`，未用真实账号验证 |
| Frontiers | `www.frontiersin.org/people/login` 的「Continue with ORCID」 | 按客户端标识和回跳主机 `identityprovider.frontiersin.org` 识别，完整授权流程待实测 |
| A&A NESTOR | `nestor.aanda.org/redirect/orcid/auth` | 回跳地址未实测。`orcidReturnOf` 只接受 NESTOR 本站带 `/orcid` 路径段的地址 |

ScholarOne 按期刊开启 ORCID，TII 和 TNNLS 登录页未见按钮。部分 Editorial Manager 期刊通过 `DotNetPopUps/OrcidPopUp.aspx?authenticate=1` 弹窗登录，回调 `window.opener.authenticateOrcid`。弹窗代码会请求带 `logUserOut=true` 的 ORCID 状态接口。扩展未接入这两种流程。AIP Peer X-Press、AGU GEMS、IEEE Author Portal、PaperCept 和 TCCT 的登录页未见 ORCID 入口。

- 在平台点击 ORCID 入口或打开对应的 ORCID 登录页时，扩展将平台记入 `usedBy`。通常只在该平台已记入 `usedBy` 且没有平台密码时使用已保存的 ORCID 账号。SIAM 按期刊记录，不要求已有 `usedBy` 记录，期刊密码被拒时也可改用 ORCID。没有可用的 ORCID 账号时，SIAM 可借用浏览器已有的 ORCID 会话。
- SIAM、MDPI 直接打开固定链接，其他平台由 `content/login.js` 点击入口。`workerOrcid` 只在 `orcidReturnOf` 确认 `redirect_uri` 指回本次查询的平台后填表。手动登录时，同一标签页进入授权页或返回该平台后才保存账号。
- Taylor & Francis、Frontiers 和 NESTOR 的授权由本人确认。其他平台仅在当前窗口刚用已保存的 ORCID 账号登录后自动确认，借用已有会话时由本人确认。
- ORCID 密码被拒或需要两步验证时，`rejected` 或 `twoFactor` 记录 ORCID 账号指纹。账号页标红 ORCID，平台显示登录过期，更新账号后恢复。
- `orcid.org`、`auth.mdpi.com` 和 `*.siam.org` 是必需权限。浏览器限制网站访问时才显示「允许」。`syncLoginScripts` 按已允许的网站注入页面脚本。权限恢复后，因 ORCID 登录过期而暂停的平台会在一分钟后重查。

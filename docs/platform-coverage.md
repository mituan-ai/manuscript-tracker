# 平台与期刊覆盖清单

这份清单是「支持哪些期刊」的唯一底稿，供网站、扩展、README 和宣传文案取用。扩展按投稿系统接入，同一系统上的期刊都能用，所以表里列的是代表期刊，不是全部。

最后更新：2026-12-04（随 0.8.1 发布：加入 Wiley 作者看板、AIP Publishing 和 Springer Nature Snapp）

**对外只说两种：支持、暂不支持。**「验证情况」一列只给自己看，用来决定宣传时点不点名、出问题先查哪里，不出现在网站和扩展里。

## 一、支持

| 投稿系统 | 代表期刊 / 会议 | 用户怎么连接 | 验证情况（自用） |
| --- | --- | --- | --- |
| IEEE ScholarOne、IEEE Author Portal | TPAMI、TNNLS、TII、TMI、TPWRS、T-ASE、TCYB 等绝大多数 IEEE 期刊 | 填一次 ScholarOne 账号，或在投稿网站登录一次 | ✅ 真实在审稿件跑通 |
| ScholarOne 其他服务器（mc03、mc04…） | IEEE/CAA JAS；mc04 上的 SciELO 系、Duke UP 期刊 | 登录后打开一次该期刊的作者中心；或在 IEEE 卡片的「高级」里添加站点、单独填账号 | ⚠️ 代码和 mc 上的同一套，没用真实稿件跑过 |
| 其他出版社的 ScholarOne 期刊 | Wiley、Taylor & Francis、SAGE、OUP、CUP、The BMJ 等仍用 ScholarOne 的期刊 | 打开一次该期刊的作者中心 | ⚠️ 同上 |
| IEEE PaperCept | TAC、TCST、L-CSS、CDC、ACC（控制系统学会）；RA-L、T-RL、ICRA、IROS、CASE（机器人与自动化学会） | 填一次 PaperCept 账号（PIN 和 IFAC 的不通用） | ⚠️ 和 IFAC PaperPlaza 同一套，入口页已核实，没用真实稿件跑过 |
| IFAC PaperPlaza | Automatica、IFAC 世界大会等 | 填一次账号 | ✅ 真实稿件跑通 |
| TCCT 会议系统 | CCDC、CCC | 填一次账号 | ✅ 真实稿件跑通 |
| Elsevier Track your submission | Pattern Recognition、Neural Networks、Applied Energy、Water Research 等 | 粘贴投稿确认邮件里的追踪链接，不用登录 | 🔶 接口用官方示例稿件核实，没有真实在审稿件 |
| Editorial Manager | 大部分 Elsevier 期刊、Springer、PLOS、Cell Press、Wolters Kluwer 等 | 登录后在作者主菜单点扩展图标 →「追踪这些稿件」 | 🔶 菜单和文件夹页用真实账号核对过，缺审稿中稿件的样本 |
| MDPI | Sensors、Applied Sciences、Remote Sensing、IJMS、Energies 等全部 MDPI 期刊，包括你作为共同作者的稿件 | 账号页点「连接 MDPI」，保持浏览器登录 MDPI | 🔶 自己的稿件：接口和扩展后台查询用真实账号跑通；⚠️ 共同作者的稿件：页面没有接口，没有稿件时的页面已核实，有稿件时没有样本，按稿件号（如 jcm-4360823）识别，认不出时提示用户反馈 |
| Wiley 作者看板 | Advanced Science、Advanced Functional Materials、Laser & Photonics Reviews 等在 Wiley 投稿系统（Research Exchange）上的期刊，录用后的出版进度也在 | 账号页点「连接 Wiley」，保持浏览器登录 authors.wiley.com | 🔶 接口用真实账号和一份草稿核实，没有在审稿件 |
| Springer Nature Snapp | BMC 全系、Nature 系列、Scientific Reports、迁过去的 Springer 期刊 | 账号页点「连接 Springer Nature」，保持浏览器登录 submission.springernature.com | ⚠️ 空列表、登录跳转用真实账号核实；有稿件时的列表页没见过，详情页按用户截图和第三方扩展的结构处理 |
| AIP Publishing（Peer X-Press） | Journal of Applied Physics、Applied Physics Letters 等，每本期刊一个网站（jap.peerx-press.org…） | 账号页点「连接 AIP」，之后在浏览器里登录过的 AIP 期刊自动加入 | ⚠️ 主页、草稿详情页、登录页用真实账号核实；投出后的「Live Manuscripts」文件夹没见过，按 APL 作者说明处理 |
| IOP Publishing | JPCM、Nanotechnology、MLST、PMB 等全部 IOP 期刊 | 填稿件号（如 JPCM-123456），不用登录 | 🔶 接口和 19 个阶段名称已核实，没有真实在审稿件 |
| APS | PRL、PRX、PRA–PRE、PR Applied 等 Physical Review 系列 | 填稿件号和作者姓，不用登录 | ⚠️ 查询表单和「查不到」页已核实，查到时的结果页没有样本 |
| 其他用表格列出稿件的网站 | eJournalPress（*.msubmit.net）、OJS、部分中文期刊采编系统 | 在稿件列表页点扩展图标 →「追踪这些稿件」 | ⚠️ 通用识别，未逐一核对；识别不到时不显示 |

图例：✅ 真实在审稿件跑通；🔶 接口或页面已核实，缺真实在审稿件；⚠️ 没用真实稿件跑过。

宣传时：✅ 和 🔶 可以点名期刊；⚠️ 的点名要慎重，出了问题优先查这些。

## 二、暂不支持

| 平台 | 覆盖范围 | 对用户怎么说 | 原因与要做需要什么（自用） |
| --- | --- | --- | --- |
| Frontiers | Frontiers 全部期刊 | 暂不支持 | 单页应用；需要真实账号抓 My Submissions 的接口 |
| Taylor & Francis 新投稿门户 | 迁到 rp.tandfonline.com 的期刊（还在 ScholarOne 上的已支持） | 暂不支持 | 单页应用；需要真实账号抓 dashboard 接口 |
| ACS Paragon Plus | ACS 全部期刊 | 暂不支持 | 底层是 ScholarOne，但用 ACS ID 登录，还在迁新门户；需要真实账号 |
| Science CTS | Science、Science Advances 等 | 暂不支持 | 不清楚页面结构；需要真实账号 |
| OpenReview | ICLR、NeurIPS、ICML、TMLR | 暂不支持 | 有官方 API，但不登录会被人机验证拦下；需要有投稿的账号核对字段 |
| 知网腾云、玛格泰克、勤云 | 大量中文期刊 | 暂不支持；表格形式的稿件页可以试试点扩展图标 | 每本期刊一个子域名，登录常带验证码；需要一本有稿件的期刊账号 |
| Editorial Manager 填账号自动登录 | — | 不对外提（EM 已支持，只是用浏览器登录） | 每本期刊账号独立、常带验证码，收益小 |
| Microsoft CMT、EasyChair、HotCRP | 各类会议 | 不对外提 | 通用识别够用 |
| 微信小程序查询、Hindawi | — | 不对外提 | 扩展接不了；Hindawi 已并入 Wiley |

## 三、对外呈现在哪里

改了这份清单，下面几处要一起改：

- 网站 `site/index.html` 的「支持范围」：支持表、暂不支持一行、反馈入口。
- 扩展账号页：出版社卡片（`lib/view.js` 的 `FAMILIES`）和底部的「暂不支持」（`ui/options.html`）。

### 扩展账号页的分卡

账号页按出版社分卡：IEEE、Elsevier、Springer Nature、Wiley、MDPI，以及其他出版社、学会与会议、其他投稿网站。一种接入方式可能对应几家出版社，规则如下：

- ScholarOne：账号和「高级」里的站点放在 IEEE 卡。每本期刊归哪张卡，先看用户的选择，再看能不能认出是 IEEE 的（Author Portal 现在或以前发现的站点、期刊名或站点名含 IEEE）。期刊名来自稿件，或登录页、作者中心顶部的期刊名，没有稿件也有。知道期刊名而不是 IEEE 的归「其他出版社」；不知道期刊名的，在 IEEE 卡「高级」里加的留在 IEEE 卡，其余归「其他出版社」。后台记住手动登录的账号时用同一套规则：IEEE 期刊的存成默认账号，其他期刊的单独存在该站点上（显示在那本期刊的那一行，可以删除），不会变成 IEEE 的默认账号。
- Editorial Manager：添加时弹窗里选出版社，默认按页面上指向出版社网站的链接识别（只认 Elsevier、Springer Nature，认不准就归「其他出版社」）。后台只在没有归属时补一次，不改用户选过的。
- 账号页上的每个网站和 ScholarOne 期刊旁边都有下拉框，可以改归属。
- PaperCept 账号只放在 IEEE 卡；「学会与会议」卡里有一行说明指过去。

防遗漏：稿件页不受分卡影响；每张卡有「没看到你的稿件？」提示，连上但没稿件时自动展开；诊断信息带各网站的归属和状态。`test/view.test.mjs` 检查每个查询平台都有卡、每个接入块都在某张卡上、旧链接 `#accounts/<旧 id>` 都能跳到现在的卡。
- `README.md`、`README.en.md` 的支持表。
- 商店介绍 `dist/chrome-store/listing.md`、`dist/edge-store/listing.md`（含权限说明，「暂不支持」清单要和网站一致）。
- 隐私政策 `site/privacy.html` 里列的平台。

## 四、用户怎么反馈

两条路，GitHub 在前：

1. **GitHub issue（推荐）**：公开，能贴截图、来回讨论，也方便别人搜到同样的问题。表单模板在 `.github/ISSUE_TEMPLATE/`：`bug.yml`（问题反馈）和 `journal.yml`（希望支持的期刊），空白 issue 已关闭。扩展打开的链接只预填版本号、浏览器、网站首页这类不敏感的信息；诊断信息复制到剪贴板，由用户决定贴不贴（日志里有期刊名）。
2. **邮件 mituan@eonmaze.com（不公开）**：模板和 GitHub 表单问同样的内容。

两边都按「哪个期刊或网站、看到什么、本来应该是什么、怎么出现的、截图、诊断信息」逐项引导，免得用户只写一句话没法查。入口：扩展「设置 → 反馈问题」（两个按钮，点时复制诊断信息；页脚「问题反馈」跳到这里）、账号页和欢迎页底部的「没有你投稿的期刊？」、弹窗里「暂不支持」的提示、官网「支持范围」和常见问题（`#feedback`）、README。模板文字在 `ui/common.js` 的 `requestIssue`、`requestMail`、`reportIssue`、`reportMail`；官网和 README 里各有一份同样的 mailto 链接，改模板时一起改。

## 五、实现备注（给后续开发）

- 权限（0.7.0 起）：已支持和计划支持的投稿系统都写进了清单的必需权限 `host_permissions`（`*.manuscriptcentral.com`、`*.papercept.net`、`*.editorialmanager.com`、`susy.mdpi.com`、Springer Nature、Frontiers、OpenReview、知网等），用户不用再逐个点「允许」。代价是：每次往必需权限里加新网址，已安装的扩展在商店更新后都会被停用一次，要用户去扩展页重新启用；所以以后接入新平台，尽量用已在名单里的网址。名单外的网站仍走可选权限 `https://*/*`，在用户添加时单独申请。`lib/hosts.js` 的 `PERMISSION` 和各处的 `permissions.contains` 检查仍然保留：用户在浏览器里把网站访问改成「点击时」或「特定网站」后，必需权限也会被收回，这时界面靠它们请用户再允许。
- ScholarOne 站点标识：mc 上是 `tii`，其他服务器是 `mc03/ieee-jas`。旧数据都是 mc 上的，不需要迁移。会话按服务器分，某个站点需要重新登录时，只顺带重登同一台服务器上的站点。
- 0.5.x 时 mc03、PaperCept、MDPI 还没有专门支持，用户可能把它们加成了「其他投稿网站」。升级后不做迁移：同一篇稿件在通用识别和专门支持的平台都有时，`hideDuplicates`（`lib/normalize.js`）只显示、只通知专门支持的那一条。
- PaperCept 三个站点共用 `adapters/paperplaza.js` 的 `makePaperPlaza`，账号 id 分别是 `paperplaza`、`css`、`ras`。
- MDPI：`adapters/mdpi.js`。没登录时稿件页经 `/user/login` 跳到 `auth.mdpi.com`，扩展没有那个网站的权限，请求直接失败；这时再请求一次 MDPI 首页，能打开就按「需要登录」处理（0.6.0 起一直误报成网络错误，2026-12-04 真实测试发现）。先打开 `/user/my_manuscripts/status` 取页面里的 `susy_csrf_token`，再从 `/user/ajax/get_api_jwt` 取令牌，然后带 `susy-auth-token: Bearer …` 和 `susy-csrf-token` 请求头调 `/restapi/my_manuscript/list?status_type=…`，少了这两个头会返回 403。MDPI 的 CDN 会拦无头浏览器（403「Access Denied」），扩展里提示「被拦截」，在 MDPI 页面上点扩展图标会马上重试。
- Editorial Manager：`lib/scan.js` 的 `framesOf`（跟进同源 iframe）、`countAfter`（文件夹数字在旁边的 span 里）、`menuLike`（全是 0 篇的菜单不算登录过期）；弹窗读取所有同源框架。
- Wiley：`adapters/wiley.js`。读 `authors.wiley.com/dashboard/api/v2/cards`（带 Cookie，一次返回全部），草稿不追踪，稿件的键用不变的 `submissionId`；206 或带 `affectedSystem`/`errorMessage` 时结果不全，拿到的照常更新并提示部分没查到。没登录时 cards 302 到 `/dashboard/error`。会话约两天过期，重新登录走 `/dashboard/api/v1/auth/login?returnUrl=…` → `wiley.scienceconnect.io`；SSO 还在时能否静默登回去没验证过，验证后可以照 `rex.js` 的 `loginWindow` 在最小化窗口里自动登录。投稿系统本身是 `submission.wiley.com`（ReX 租户 1，`api/dashboard/1/submissions/_search`，和 IEEE 同一套），没有用，因为它不含录用后的出版阶段。MDPI、Wiley、AIP 共用 `lib/hosts.js` 的 `SESSION_SITES`（连接按钮、弹窗入口、打开它们的页面后重试）。
- AIP：`adapters/aip.js` 加 `lib/extract.js` 的 `pxpPage`。每本期刊：主页 `/cgi-bin/main.plex?form_type=home`（只靠 Cookie）→ 文字里带 Manuscripts 的文件夹链接（只跟一层，不跟投稿、说明、出版状态）→ `form_type=view_ms` 稿件详情页的 Current Stage。页面用 `<base href>` 配相对链接。详情页里有「Continue Partial Submission」的是草稿。要加的期刊记在平台状态 `sites` 里：连接时（加上已经打开的 AIP 标签页）、连接后打开 `*.peerx-press.org/cgi-bin/main.plex` 时由 `background.js` 的 `addAipSite` 加入。只跟同一网站 `/cgi-bin/main.plex` 下的链接，`form_type` 像操作的不跟；已登录的页面靠退出链接判断。期刊记录里的 `okAt` 是最近一次读成功的时间：只打开过登录页、从没读成功的期刊不提示也不列出；读成功过、后来遇到登录页的记进 `expired`，和「其他网站」一样单独提示。拿到第一份在审稿件后，核对文件夹页和阶段名称（`lib/normalize.js` 里 eJournalPress 的说法未实测）。
- Springer Nature Snapp：`adapters/snapp.js` 加 `lib/extract.js` 的 `snappPage`。列表页 `submission.springernature.com/your-submissions` 由服务器渲染，只靠 Cookie；没登录时经 `idp.springernature.com` 跳到 `idp-personal-authenticator.springernature.com` 的登录页（只有邮箱框，没有密码框，所以按最终域名判断）；没有稿件时 `.c-submissions-list` 里是「No records found」。草稿不在列表里，草稿的详情页返回 500，所以至今没见过有稿件时的列表。详情页 `/submission-details/<uuid>`（地址来自第三方扩展 doctorqing/manuscript-tracker）都按文字找、限定在各自那一节：状态取「Current status」之后、下一节之前的第一个标题，备选「Progress so far」后面列表里带 `aria-current` 的一步（这一节只列走过的步骤，没有标记时取最后一项）；Title、Type、Journal 在「Your submission」之后找。列表页既不是空列表、又找不到详情页链接时报改版，不当成 0 篇；有下一页时提示只查了第一页；单篇详情页出错不影响其他稿件。拿到第一份真实稿件后，核对列表页的链接和详情页。
- 弹窗里的「暂不支持」提示：`lib/hosts.js` 的 `UNSUPPORTED_SITES`（Frontiers、Taylor & Francis 新门户、ACS、Science、OpenReview），和本文「暂不支持」表一致；中文期刊系统各用各的域名，不在里面。只在没识别到稿件、又不是已添加的网站时显示；邮件模板只带网站首页，期刊名留给用户填（页面上猜出来的可能是稿件标题）。
- 备份与恢复：`lib/backup.js`（PBKDF2-SHA256 60 万次派生 AES-GCM 密钥加密，格式 `mituan-backup` v1）和 `background.js` 的 `collectBackup`、`restoreBackup`。备份含凭证库、设置、已连接的平台（AIP 带期刊）、添加的网站和稿件记录，不含日志、会话和 ScholarOne 令牌。文件不可信：文件头（哈希、迭代次数 10 万到 200 万、各段编码和长度）严格校验，内容按白名单重建（`cleanVault`、`cleanSettings`、`newItems`）。恢复是合并：同一账号保留保存时间更晚的（一样新时保留本机的），链接和稿件号取并集，本机已有的稿件不被覆盖；恢复前作废正在进行的查询，之后全部查询一次。
- 升级验证情况：用真实稿件跑一次，把页面样本放进 `test/fixtures.local/`（不入库），在测试里加用例。APS 尤其需要一份查到稿件时的结果页。

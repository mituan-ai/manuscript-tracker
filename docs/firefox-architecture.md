# 投稿追踪的 Firefox 桌面版架构方案

**三端可以共用查询、登录、解析、存储和界面逻辑。建议把 Firefox 专用实现集中在 4 个文件，业务代码不判断浏览器。** 先改共用逻辑，保持 Chrome、Edge 的交互、权限和请求路径。AMO 首发前有两项实质风险，经典 JournalX 等站点仍有 HTTP 请求，二维码模块裁剪过第三方实现。处理建议见第 7 节。

基线为 `fba099c`，版本 `1.7.3`。行号均指这次快照。依据主仓库 `.git/supervise/firefox/` 下的任务书、`firefox-feasibility.md`、`firefox-cookie/report.md`，以及 `.git/supervise/进度.md:7-9,22-26` 和 `.git/supervise/auto/维护.md:29-37`。

沿用 Windows Firefox 162.0.2 标准模式的结果。关闭期刊页后，TII 网页登录后读到 10 条非空状态，EAAI 复用既有会话连续两轮各读到 2 条。保留后台带 Cookie 查询。EAAI 在 Firefox 内首次登录和续登、严格模式、跨账号还原仍待实测。临时验证分支的改法不合入。

## 1. 三端共用的改动

### 后台和数据

| 位置 | 现状和改法 | Chrome / Edge 可观察变化 |
| --- | --- | --- |
| `background.js:28-39,308-329`，`lib/vault.js:41-49,66-94,125`，`content/login.js:79-99` | 顶层直接调用 `storage.local.setAccessLevel`，方法缺失会中断整个模块。改为方法可选调用，有就立即设 `TRUSTED_CONTEXTS`，执行失败仍记录。不把不存在的方法当成已隔离。保留凭据加密、会话暂存和消息来源检查，内容脚本不直接读写存储。 | 没有，现有访问限制与调用顺序都保留。缺少该 API 的环境无法提供同等的 local 访问限制，须单独核查。 |
| `lib/dom.js:5-25`，`offscreen.js:2-15`，`lib/extract.js:924` | 把查找解析器、`DOMParser`、返回 `{ok,data/error}` 提成同一个函数，与解析器一起静态导出。`extract` 先看 `typeof DOMParser === 'function'`，有就本地解析。无 DOM 时沿用 `runtime.getContexts`、创建锁和 offscreen 消息。两种能力都没有时给出明确错误。统一未知解析器、异常、空响应语义，保持结果为纯 JSON。 | 没有，服务工作线程仍走原消息路径。检查静态导入不在模块顶层访问 DOM，不引入动态导入。 |
| `background.js:12,30-33,326`，`ui/common.js:14-18,77-82` | 后台也导入面板工具。事件页有 `document`，会误装页面重载和上报异常的监听。将两段监听限定于扩展自身 `runtime.getURL('ui/')` 下的页面，后台只保留原异常记录。 | 没有，弹窗和面板仍各注册一次，服务工作线程不注册。 |
| `background.js:35-39,45-80,85-102,331-339`，`lib/checks.js:309-322,339-344` | 保留顶层同步注册、唤醒补闹钟、清理中断状态和 `storage.session`。不在注册前等待异步初始化。安装、更新、重启都按原规则补脚本。权限事件只把实际新增来源交给原查询逻辑，纯数据同意事件不触发站点查询。 | 没有，原周期、延迟和首次安装欢迎页不变。 |
| `background.js:283-300`，`ui/options.js:133-145`，`ui/popup.js:538` | 全部清除仍按清单区分固定和可选来源，清会话、重建闹钟。数据同意由浏览器管理，不混进 origins。测试只含数据权限的变更和空存储变更，不触发重查或清空稿件。 | 没有，清除范围与面板刷新规则不变。 |
| `lib/http.js:137-163,185`，`adapters/scholarone.js:113-114`，`adapters/session.js:14-20`，`lib/worker.js:66-75,110-112,175` | 继续按各站原有路径使用后台 `fetch`、站内代发或登录页。保留 `omitCookies`、`AbortSignal.any`、挑战识别和原来的非活动标签、最小化窗口规则。核对站点返回的身份和状态，不能把验证页、跨域失败算成零篇。 | 没有，不增加标签页或重试。 |
| `lib/rotation.js:54-94,97-122,136-153,165-174` | 保留 `getAll({domain, partitionKey:{}})` 枚举全部分区，按名补读 SESSION、AWSALB。按实际返回值保留 `storeId`、域、路径、过期时间、`sameSite` 和分区字段，只回写存在的属性，保留布尔值 false。缺省与 `unspecified` 都不强改为 lax，不凭空补 `hasCrossSiteAncestor`。保持打开站点即跳过、finally 还原、逐项签名和原身份复核。 | 没有，仍只轮换 ScholarOne。还原失败照旧停用并报告，不忽略差异。 |
| `lib/content-scripts.js:19-46,59-74,84-119`，`ui/popup.js:170,298`，`adapters/oae.js:35` | 保留注册、更新、撤销和 MAIN 世界的 document_start 监听，依据已授来源注册。检查多框架的实际返回结果，缺帧或执行错误不能当作有效数据。不把 MAIN 脚本改进隔离世界。 | 没有，脚本与时机不变。 |
| `lib/notifications.js:46-79,84-91,148-154,218-230`，`lib/push.js:5-23,91-105` | 微信绑定仅在同文档、同网址、页面完成、非活动且无待跳转时关页。没有 `documentId` 时保留页面。桌面通知还有 `priority` 和 `requireInteraction`，后者并非通用。若传入不支持的选项导致参数校验失败，仅针对该选项的明确错误去掉它重试一次，其他错误照旧报告。 | 没有，支持的选项照传。Firefox 不承诺通知常驻，保留徽标和点击处理。 |
| `lib/vault.js:36-49,66-94`，`lib/rsa.js:1-4`，`ui/style.css:6-7`，`ui/accounts.js:71,177,306`，`ui/settings.js:262-266,430-431`，`ui/manuscripts.js:356` | 原样复用 IndexedDB、WebCrypto、BigInt、本地字体、`moveBefore` 现有回退、Blob 下载和点击内剪贴板写入。测试备份往返、焦点和复制，不预加剪贴板权限。 | 没有。 |

[MDN 的分区查询语义](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/cookies/getAll)区分省略分区键与传空对象。[Cookie 兼容表](https://github.com/mdn/browser-compat-data/blob/main/webextensions/api/cookies.json)列出 Firefox 140 起支持 `unspecified`。[脚本返回字段](https://github.com/mdn/browser-compat-data/blob/main/webextensions/api/scripting.json)中 MAIN 从 128 起可用，`executeScript` 的结果到 153 才有 `documentId`。因此在 140 上要验收绑定成功且不会误关页面。[通知兼容表](https://github.com/mdn/browser-compat-data/blob/main/webextensions/api/notifications.json)没有列出 Firefox 对 `requireInteraction` 的支持，实际创建和系统显示待实测。

### 13 处网站权限申请

按 [MDN 用户操作要求](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/User_actions)，在真实点击、键盘触发的表单提交或开关操作的同步调用链里发起 `permissions.request`，之后才能等待结果。`await request(...)` 本身没问题。异步识别站点放在展示按钮前，不从后台、定时器或上一次请求的回调里补弹窗。

| 位置 | 当前入口和处理 | Chrome / Edge 可观察变化 |
| --- | --- | --- |
| `ui/accounts.js:560-561`，`ui/accounts.js:57-58` | **唯一先等待 contains 的调用点**。空集合直接成功。非空在同步栈里直接发起申请，已授通常静默通过。若请求拒绝或抛错，只再检查一次实际是否已具备完整权限，不再次申请。 | 预期没有。已授权路径多一次申请 API 调用，必须实测无新增提示、授权范围和查询次数不变。 |
| `ui/accounts.js:706-712` | 已在网站行点击时直接申请。保留经典 EM 和单站的来源选择，拒绝后仍能手动更新。 | 没有。 |
| `ui/popup.js:158-167` | 审稿连接，点击先申请，再添加。 | 没有。 |
| `ui/popup.js:197-200` | Elsevier 中国，保留按钮直接申请和拒绝提示。 | 没有。 |
| `ui/popup.js:218-233` | Nature 总页先识别，点击只申请缺少的来源，空集合直接重连。 | 没有。 |
| `ui/popup.js:256-259` | ScholarOne 单刊，保留同步申请后再保存。 | 没有。 |
| `ui/popup.js:288-298` | 会话站点，保留申请失败后检查必需来源，登录域未授时仍能按原规则连接。 | 没有。 |
| `ui/popup.js:374-380` | CMS 表单提交，保留同步取值和申请，覆盖回车提交。 | 没有。 |
| `ui/popup.js:419-431` | 通用追踪同时发起保存和申请，保存前不新增授权门槛，拒绝仍保留手动追踪。回车与点击共用同步处理函数。 | 没有。 |
| `ui/popup.js:472-477` | AMS，保留本地校验和已有授权短路。 | 没有。 |
| `ui/popup.js:498-502` | 允许后台更新，保留事件委托和预先算好的来源。 | 没有。 |
| `ui/settings.js:117-125` | 微信开关，首次绑定同步申请两域，已绑定和关闭照旧。 | 没有。 |
| `ui/settings.js:247-255` | 手机开关，只申请所选服务。两处开关若 change 实测不带手势，改用原生控件 click 读取切换后状态，覆盖空格键，移除重复绑定。 | 没有，验收每次操作只触发一次。 |

`askAccess` 共 9 个入口。`ui/accounts.js:609,647,675,680,734,780,794,806,813` 分别是账号、编号、Elsevier 中国、ORCID、EM 登录识别、会话连接、登录域、单刊和手填刊列表。保留 `:627-649` 的输入校验、删除确认和纯删除路径。`:639` 的异步分支随即返回，不会继续请求。**待实测**混合增删经过 confirm 后的用户手势。若被消耗，先验证在最终确认按钮同步申请的方案，涉及改弹窗时另报，不提前申请或跳过确认。保留 `:780` 的部分授权和 `:813-817` 的保存语义。

### 面板、商店和更新

| 位置 | 现状和改法 | Chrome / Edge 可观察变化 |
| --- | --- | --- |
| `ui/common.js:272-296`，`lib/dom.js:7-11` | [兼容表](https://github.com/mdn/browser-compat-data/blob/main/webextensions/api/runtime.json)列出 `runtime.getContexts` 从 Firefox 127 起可用。优先沿用 TAB 查询。仅缺方法或结果缺必要字段时用 `tabs.query({})` 过滤本扩展面板地址，映射 tabId、windowId、documentUrl，复用同一唤醒、切 hash、聚焦或新建逻辑。不增加 tabs 权限。OFFSCREEN_DOCUMENT 仅在无 DOM 的路径查询。 | 没有，保留重复点击合并和同 hash 的 refocus。 |
| `background.js:42-50,115-116`，`ui/common.js:368-372`，`ui/settings.js:352-409`，`lib/checks.js:19` | 仅凭 `update_url` 会误标 AMO 正式版。工具栏、版本、更新入口和重载判断共用安装来源。默认发行信息保持原 update_url 规则。带固定商店地址且没有 update_url 时，用无需额外权限的 [management.getSelf](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/management/getSelf) 核对 installType，临时加载再核 `onInstalled.temporary`。在初始化时准备结果，不阻塞监听注册。保留可选更新检查、待更新事件和查询结束再重载。 | 没有，原开发版提示和商店更新流程都保留。 |
| `lib/view.js:527-533`，`ui/rate.js:18-25,37-44`，`ui/panel.js:5`，`ui/options.js:82-91`，`ui/options.html:406,483-492`，`ui/settings.js:424-426` | 评分、固定图标说明和系统设置目前只认识两店。按第 2 节的发行信息取地址、图标、文案。没有后台常驻设置入口时不出无效按钮，提示浏览器运行期间查询。评分状态与 GitHub 入口不变。 | 没有，尤其保留在 Edge 安装 Chrome 包时评分去 Chrome、设置去 Edge 的区别。 |
| `lib/report.js:351-361`，`ui/feedback.js:333-361` | 现有诊断浏览器字段只解析两种产品。优先用可用的 `runtime.getBrowserInfo` 取名称和主版本，缺失则保持原字段。只在用户主动提交且已授权时发送。 | 没有，原字段格式不变。 |
| `ui/feedback.js:36-46,333-361`，`ui/manuscripts.js:115-134`，`lib/report.js:394-413`，`lib/push.js:91-105` | 网站权限和数据同意分开处理。已有功能开关、反馈预览、简称逐次确认都保留。只对提供数据同意机制的环境检查第 3 节所列类别。 | 没有，原两端不传陌生权限字段。 |

## 2. 只保留 4 个 Firefox 专用文件

| 建议新增 | 唯一职责 |
| --- | --- |
| `scripts/firefox/overlay.json` | 列清单的替换、删除、资源映射和 AMO 数据声明。主机列表、版本号、适配器和业务默认值从根清单继承。 |
| `scripts/firefox/distribution.js` | 一份静态发行信息。提供 AMO 评分页、图标路径、双语商店名、固定入口说明和空的系统设置地址。打包时原样放入 `lib/distribution.js` 的位置。 |
| `scripts/firefox/amo.mjs` | AMO 鉴权、校验、上传、提交和状态查询。公开上架状态查询也供官网构建复用，不读发布凭据。 |
| `scripts/e2e/firefox.mjs` | Windows Firefox 的临时安装、离线环境、WebDriver 操作、结果采集和退出清理。 |

这个数字按专用实现文件计。`scripts/package.sh`、`scripts/publish-stores.mjs`、`package.json` 是共用入口，另有共用测试和对外文案。`lib/distribution.js` 源文件给现有直接加载和两店包用，保留原有两店的地址和显示规则。可把原有 Edge 界面判断收回这个默认文件，保留 `test/view.test.mjs:395-399` 覆盖的旧开发版回退。共用代码只取值，不添加 UA 判断，也不以商店名控制查询。现有官网 `site/site.js:81-88` 已能选中 Firefox 页签，不用再加识别规则。

发行信息只含展示数据，不放权限、网络或账号逻辑。数据同意按 API 返回字段处理。普通加站、修解析、改通知只改原模块。新增外发字段时才重新核对隐私页和数据声明。

## 3. 一份源码生成三份商店包

`scripts/package.sh:5-29` 现在按白名单写一个 `dist/manuscript-tracker-<版本>.zip`，只删除 `key`。两店共用该文件，`scripts/publish-stores.mjs:153-157` 把标准输出当作单一路径。`scripts/deploy.sh:27` 另用 `--files` 复制开发版。

推荐保留根 `manifest.json` 和现有白名单，打包时在内存生成清单。无需维护三份完整清单。

| 命令 | 产物与约定 |
| --- | --- |
| `npm run package` | 沿用原 ZIP 和单行输出，供现有发布和 Release 使用。`bash scripts/package.sh --files` 的输出也不变。 |
| `npm run package -- --chrome`、`--edge`、`--firefox` | 单目标各输出一条 `dist/manuscript-tracker-<版本>-<目标>.zip` 路径。Chrome、Edge 用同一个基础 ZIP 复制，字节一致。 |
| `npm run package -- --all` | 同一快照出上述三份命名产物，逐一打印目标与路径。发布入口按目标取包，不把三行交给 unzip。 |

- **共用字段**。`manifest.json:2-10,17-28,44-99` 保留 MV3、双语、图标、面板、网站权限来源、内容脚本和 CSP。三包都去 `key`，根文件不动。Chrome、Edge 仍用 `minimum_chrome_version: "121"` 和模块服务工作线程。
- **Firefox 覆盖**。`manifest.json:10,29-43` 去掉 `minimum_chrome_version`，整体替换为 `"background":{"scripts":["background.js"],"type":"module"}`，从 permissions 按名称减去 `background` 和 `offscreen`，不带 `offscreen.html`、`offscreen.js`。复用 `site/img/browsers/firefox.svg` 到包内 `ui/browsers/firefox.svg`。只映射所需资源，不把 scripts、测试或网站目录装进包。[后台清单说明](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/background)
- **身份与版本**。建议 `browser_specific_settings.gecko.id` 取 `manuscript-tracker@eonmaze.com`，首发前查重，签名后固定。`strict_min_version` 取 `"140.0"`，目标为桌面版，核对 AMO 兼容应用列表。128 能跑 MAIN，但 139 及以下还要自做数据同意界面。AMO 管理更新，不填自建更新地址。[Gecko 清单字段](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/browser_specific_settings)
- **HTTP 单列**。`manifest.json:70-73` 当前允许按需申请 HTTP。按第 7 节推荐项获批后，覆盖只在 AMO 包移除 `http://*/*`，共用逻辑按清单允许的协议检查新建、恢复、登录、重定向及后台请求。仅删除权限不能挡住 activeTab 或页面内发起的请求。两店白名单不动。

### AMO 数据声明建议

按 [Mozilla 数据分类与内置同意](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/) 和 [附加组件政策第 6 节](https://extensionworkshop.com/documentation/publish/add-on-policies/) 核对所有离开本机的数据，包括发给用户所选平台的请求。建议在 `gecko.data_collection_permissions` 申报以下集合，提交前以测试捕获的实际字段复核。

| 字段 | 类别 | 对应数据和边界 |
| --- | --- | --- |
| `required` | `authenticationInfo`、`websiteContent` | 核心定时查询会携带 Cookie、表单令牌、稿件查询标识，续登向对应平台提交账号、密码，包含作为登录名的邮箱。`site/privacy.html:47-49,58-64,92-98`，`lib/http.js:137-151`，`adapters/scholarone.js:137-168`。不能申报仅 `none`。 |
| `optional` | `technicalAndInteraction` | 反馈中的版本、环境、设置、错误和日志。该类只能可选。关掉诊断仍会附带环境字段，见 `site/privacy.html:74,115-118`，`lib/report.js:359-385`。不能只看诊断勾选框。 |
| `optional` | `personallyIdentifyingInfo`、`personalCommunications`、`browsingActivity` | 联系邮箱、用户写给开发者的内容、截图可能含有的个人信息，以及自动附带的站点域名或网址。`ui/feedback.js:333-361`，`site/privacy.html:115-120`。按实际载荷申请。浏览活动只能用于主功能，提交前核实每项域名确为排查所选投稿站点所必需，不能靠同意扩展用途。 |

- `lib/notifications.js:114-133,138-154` 和 `lib/push.js:42,64-75,91-105` 把密钥或订阅名、期刊、稿号、状态或登录提醒发给 Server 酱、Bark、ntfy。沿用前两项必需类别，**推送本身始终可选**，只有开启、绑定并具备对应主机权限才发。桌面通知、加密备份、未发送的简称都留本机。简称建议仅按次发送刊名和简称，反馈进度只发编号和查询凭证，见 `site/privacy.html:82-86,113,120`、`ui/manuscripts.js:115-134`、`ui/feedback.js:36-46`。不添加遥测。
- 在共用 `lib/report.js` 集中计算载荷所需类别。打开反馈时预读 `permissions.getAll()`，用返回值有无 `data_collection` 判断能力，读取失败不能视作已授权。先按勾选、网址、稿件、附件和联系方式算出需要的可选项，在 `ui/feedback.js:333-356` 同步校验后、首次 await 前调用 `permissions.request({data_collection: 缺少的可选类别})`，不把必需类别当成未授权项重复申请。发送前复查实际载荷和授权。拒绝或撤销时不发未授权内容，保留草稿并提示所需项。支持中途撤权，不自动重发。原两端不加同意弹窗。
- **送审前核验**。用合成数据逐字段比对有无诊断、带图、带邮箱、推送、简称与进度查询。特别核对登录邮箱用途、用户主动写的反馈与自动附带网站信息的分类。若审核要求改变已发布字段或功能，先提交取舍。`deploy/report.py:16-17,85-93,232` 已有两字段与普通报告校验、跨域响应，验证普通请求不额外索取常驻报告域权限。

## 4. 三端测试和待实测项目

### 现有验收逐项保留

| 命令 | 环境和通过条件 |
| --- | --- |
| `npm test` | `package.json:7,17-19` 的 Node + linkedom 原套件全过。增加有无 DOM、缺少可选方法、事件页无 UI 监听、授权调用顺序、撤权、三份清单及商店假服务测试。用 `test/helpers/background.mjs:16-23`、`test/settings.test.mjs:15-22`、`test/rotation.test.mjs:235-238,266-304`、`test/ui-messages.test.mjs:70-79` 的已有做法。 |
| `npm run test:browser` | `scripts/e2e/offline.mjs:57-89,108-135` 的临时扩展和 Chromium 离线整套原样全过。按现行维护约定在获准的 AutoDL 环境跑，留提交、实际条数、耗时和费用，结束释放资源。保留现有全部断言。 |
| `npm run deploy && npm run e2e:reload`，`npm run e2e -- "return await sw.evaluate(() => chrome.runtime.getManifest().version)"` | `scripts/e2e/run.mjs:5-28,30-44` 是接收脚本的专用 Chrome 入口。只连 Windows `127.0.0.1:9222`。重载、版本、后台查询、授权、面板复用和本次受影响流程均需通过，版本回显仅证明加载。Edge 核对同包哈希、商店链接、设置和更新分支，按现行约定由用户验收商店版，不连接主 Edge。 |

### Firefox 单独驱动，共用数据和断言

1. 对解开的**实际商店包**跑固定版本的 `web-ext lint --source-dir <解包目录>`。要求零错误，逐项复核警告，尤其 `ui/account-forms.js:264-268,293`、`ui/common.js:86-97` 和 `ui/settings.js:223-225` 的 HTML 插值。记录字段来源、转义和恶意文本样本结果，警告数以实际输出为准。
2. 新增 `npm run test:firefox`。在获准的 Windows 测试环境用 geckodriver 启动独立临时配置、`-headless`，临时安装同一包，读取本次生成的扩展地址。先验原包的安装和权限，再用隔离副本注入离线数据。测试配置只允许本地模拟服务、未命中一律失败，禁用外网回退。`web-ext run` 可作无界面复现入口，不要求重复跑两套。
3. `scripts/e2e/offline.mjs:9-10,89-113` 的 Nature、CBPT 合成页面和 `ui:*` 消息可直接共用。把 `scripts/e2e/offline/em-classic.mjs:4-18` 的菜单和表单、`scripts/e2e/offline/rotation.mjs:5-52,55-80` 的样本和还原断言提成纯数据或函数。复用状态、身份、失败和恢复预期。Playwright 的 `serviceWorkers()`、`route`、`sw.evaluate` 和 `scripts/e2e/offline/harden.mjs:40-51` 的上下文探测留在原驱动。新驱动只做安装、导航、真实 WebDriver 点击和扩展页消息。不能用模拟 request 证明真实授权。
4. 待实测覆盖最低版 140 与当前 Windows 稳定版。核对前台窗口和鼠标位置前后不变，不用系统键鼠、不切桌面、不接管用户配置，只清理本次进程和临时目录。原生弹窗、常驻通知或签名更新若无头无法验证，列出未验项，交由获准的隔离桌面或用户验证。遇验证码即停。

| 待实测 | 验收证据 |
| --- | --- |
| 冷启动、空闲、重启、更新 | 真实欢迎页、面板同 hash 和跨窗口复用，事件页休眠后由消息和闹钟分别唤醒。无重复注册或重复查询，无残留 running。临时包与签名包分别核对版本标记、更新和 AMO 评分地址。 |
| 13 处操作和数据同意 | 点击、回车、空格、已授、部分授予、拒绝、撤销、重授、删除确认。检查申请来源和次数、注册脚本、首次查询。对诊断开关和授权做交叉测试，用本地接收端断言撤权后无越权请求。 |
| Cookie 和账户 | 用独立合成样本对照分区与未分区、同名不同路径、非 Secure、各 SameSite、父域和异常中断。检查隔离期间为空、还原前后逐项相同、原身份一致，打开站点时零写入。中断包括事件页休眠，若内存快照无法保证还原，拦住上架并重评。 |
| 真实站点 | 在另行授权的配置里，标准和严格模式分别测 TII、经典 EM 从登录到续登、Nature 借用会话、ScholarOne 双账号、一个 MAIN 监听站和一个标签页代发站。关期刊页测试后台时只记请求来源、状态码、非空状态数、身份是否一致和标签页数。验证码、登录未成和解析失败单列。 |
| 消息和界面 | 中英文、亮暗、窄屏、键盘焦点、复制和备份，基本通知、需接手通知、微信绑定页面跳转保护、三种推送的模拟收件。无邮件、推送、反馈或真实稿件数据流向测试服务以外的地方。 |

## 5. 接入 `npm run publish:stores`

### 命令和凭据

`scripts/publish-stores.mjs:10-37,69-82,111-128,147-157` 与 `deploy/README.md:22-37` 已有单店选择、互斥模式和凭据入口。只新增目标分派和按目标取包，AMO 的协议细节都在 `scripts/firefox/amo.mjs`。

- `--chrome`、`--edge`、`--firefox` 三选一。建议不带参数仍按现行 Edge、Chrome 顺序发两店，发版任务显式追加 `npm run publish:stores -- --firefox`。这样旧自动化不会意外送审第三店。要把无参数默认改成三店，需另行确认。
- `--firefox --check` 检查目标 ZIP、版本、ID、声明、lint 和只读身份，不上传。`--firefox --status` 只读查询。`--cancel`、`--submit-only` 保持原 Chrome 规则，搭配 Firefox 直接报不支持，不映射为删版本。未知选项、多店目标冲突、模式冲突在访问商店前失败。
- 在 `~/.config/mituan/stores.env`（`0600`，可由 `MITUAN_STORES_ENV` 指定）放 `AMO_API_KEY` 和 `AMO_API_SECRET`。Gecko ID 取覆盖文件。凭据和 JWT 不进包、仓库、日志或审核说明。

### AMO v5 操作顺序

1. 以 `https://addons.mozilla.org/api/v5` 为根。每次请求用 Node 自带 crypto 签 HS256，`iss` 为 API key，`jti` 随机唯一，`iat` 用 UTC 秒，`exp` 建议加 60 秒，最多 5 分钟。用 `Authorization: JWT <令牌>`，只读身份查 `GET /accounts/profile/`。[AMO 鉴权](https://mozilla.github.io/addons-server/topics/api/auth.html)
2. 先查公版 `GET /addons/addon/{guid}/` 的 `current_version`，再以作者身份查 `GET /addons/addon/{guid}/versions/?filter=all_without_unlisted` 的版本和 `file.status`，必要时翻页。分清公开、在审、禁用和未知。首发须显式确认新条目与名称可用，不能因认证或网络失败自动走新建。[版本和上传接口](https://mozilla.github.io/addons-server/topics/api/addons.html)
3. `POST /addons/upload/`，multipart 字段 `upload` 放 Firefox 包，`channel=listed`。限时轮询 `GET /addons/upload/{uuid}/?full_check=true`，更新时附 `addon={guid}`。直到 `processed=true`，核对 `valid=true`、`submitted=false`、版本和渠道。校验失败列出 `validation.messages`，冲突或超时停止。
4. 首发 `POST /addons/addon/`，填默认语言、双语名称、摘要、说明、Firefox 分类、支持信息和隐私页链接，在 `version` 内传 `upload`、许可和 `approval_notes`。按 `LICENSE:1-5` 的 PolyForm Strict 1.0.0 走 `custom_license`，不擅改许可证。建好条目后用 `PATCH /addons/addon/{guid}/eula_policy/` 设置双语 `privacy_policy` 并回读核对。后续 `POST /addons/addon/{guid}/versions/`，直接传上传 UUID、发行说明、许可和审核说明。审核说明给测试步骤，按 [审核要求](https://extensionworkshop.com/documentation/publish/add-on-policies/) 准备经授权的专用测试账号，不交个人会话。
5. 返回版本记录只记为已提交。保留上传 UUID、版本、包摘要和结果，超时先查是否已受理。重跑不得重复创建。以公开条目可下载、公开版本匹配才记为已上架。官网构建只读公开状态，失败不能冒充上架。
6. **源码**。按 [源码要求](https://extensionworkshop.com/documentation/publish/source-code-submission/)，目前 JS 原样可读，仅增删清单字段、原样复制资源，无转译、压缩或捆绑，预计无需另交源码包。提供对应提交、复现打包命令、第三方来源与许可。未来出现生成代码或审核要求时，每版提供同提交源码和可复现说明，通过版本接口的 multipart `source` 随新版本提交或对已建版本 PATCH。首发嵌套的 `version` 不能直接附文件。第三方库合规单独验收。

**版本号只读根清单**。沿用 `.git/supervise/auto/维护.md:35-37`。任一已纳入发布的商店上一版未实际上架，新改动并入已准备的同一待发版，不自动升号、不重复送审、不覆盖已上传的同号文件。当前记录 `1.7.3` 仅为快照，不据此推断实时状态。新店尚未首发时单独标记，不把条目不存在当作在审。已提交包与后续本地改动分别记录提交和摘要，等各店上架后由既有发版流程决定下一次可用版本。AMO 返回 `version_exists` 或 `version_not_greater` 就停，不自动撤回或换号。

## 6. 分步实施与验收

| 顺序 | 改动范围 | 交付和通过条件 | 人天 |
| --- | --- | --- | ---: |
| 1. 先改共用逻辑 | `background.js`、`lib/dom.js`、`lib/extract.js`、`offscreen.js`、`ui/common.js`、`ui/accounts.js`，按清单补相关测试 | 两店原行为不变。双解析路径同结果，缺方法可启动，权限原调用链和失败路径可验证。现有三组测试全过。 | 1.5–2 |
| 2. 出包和离线验证 | 覆盖文件、发行信息、`scripts/package.sh`、`lib/distribution.js`、`ui/rate.js`、设置与反馈入口、`lib/report.js`、`package.json`、锁文件和 Firefox 驱动 | 三包同版，两店基础包一致，部署清单不变。Firefox lint 零错误，离线安装、权限、回归和撤权全过。按第 7 节决定处理 HTTP 和二维码，若更换二维码实现，图案可能发生变化，两店需单独验收。 | 2–3 |
| 3. 真机回归 | `scripts/e2e/firefox.mjs`、共用样本及暴露问题的原模块 | 按第 4 节取证，特别核对轮换恢复、EM 登录续登和原生授权。复跑两店相关回归，缺证项逐条记录，不将未验功能写为已支持。 | 2–3 |
| 4. 发布和对外说明 | `scripts/publish-stores.mjs`、`scripts/firefox/amo.mjs`、`deploy/README.md`、`scripts/build-site.sh:7-25,42`、`site/index.html:4-9,384-429`、`site/site.js:26-74`、`site/privacy.html:92-120`、`README.md:19-33`、`README.en.md:19-33`、`docs/promotion/商店文案.md:1-5,36,67` | 假服务覆盖鉴权、校验失败、超时、重复版本、首次和后续提交。获准后首次 listed 送审，再验签名安装和公开地址。官网按状态展示，双语说明仅列主要出版社并链接完整列表，保留支持、测试中、适配中三档。跑 `python3 -I scripts/make-font-sc.py --check` 和最终全量回归。 | 1.5–2 |

**合计 7–10 人天**，不含商店排队、等待测试账号或用户确认。估算包含共用权限测试、Firefox 离线驱动、数据同意和发布失败处理。若出现必须改写整批适配器或跨休眠恢复机制的情况，带实测结果另估。

## 7. 需要拍板的事项

1. **HTTP 站点能否在 Firefox 首版只保留本地读取。** [Mozilla 开发要求第 4 节](https://extensionworkshop.com/documentation/publish/add-on-policies/)要求远程传输加密。`ui/popup.js:177-180,419-426`、`lib/web-sites.js:101-102`、`lib/restore.js:134-144` 接受 HTTP，经典 JournalX 在 `lib/journalx.js:13-22`、`adapters/journalx.js:50-55`、`content/login.js:53` 有实际登录路径。**推荐**先验证等价 HTTPS 入口，无 HTTPS 的站点在 Firefox 仅本地读取已打开页面，明确不后台联网、不代填或续登、不因恢复备份发请求，保留已有记录。另一选项是等站点提供 HTTPS 或审查方明确认可处理方案后再首发。两店不改，不能擅自去掉三端能力。
2. **是否统一更换二维码实现。** `lib/qrcode.js:1-5,24-25,60` 注明按 Nayuki 裁剪，`ui/settings.js:218-229` 用它生成 Bark 和 ntfy 二维码。[Mozilla 第三方库要求](https://extensionworkshop.com/documentation/publish/third-party-library-usage/)要求正式发布的原文件和可核对的版本链接。**推荐**三端共用未经修改的正式发行文件，在项目自己的调用函数中保留原接口和版面，以两种载荷扫码结果、尺寸及离线生成为验收。另一选项是先把既有实现的来源和改动交审核方确认，未明确可接受前暂缓送审。不能改为向远程服务发送订阅名。

不建议新增付费服务。现行 AutoDL 整套回归按原授权和费用规则执行，本步未租机。新增支出、变更无参数发布范围或提供审核专用凭据均须在实际执行前另获授权。

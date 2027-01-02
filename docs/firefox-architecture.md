# Firefox 桌面版架构

Chrome、Edge 和 Firefox 共用查询、登录、解析、存储和界面逻辑。业务代码按清单和 API 能力分支，发行差异在打包时处理。打包、测试和发布命令见[部署手册](../deploy/README.md)，原迁移方案见提交 `01a47e3`。

## 发行差异

| 文件 | 职责 |
| --- | --- |
| [overlay.json](../scripts/firefox/overlay.json) | 从[根清单](../manifest.json)生成 Firefox 140 及以上的 MV3 包。固定 Gecko ID，使用模块事件页，移除 Chromium 最低版本、`background` 和 `offscreen` 权限，排除离屏文档及脚本。 |
| [distribution.js](../scripts/firefox/distribution.js) | 替换包内的 `lib/distribution.js`，提供 AMO 链接、工具栏提示、浏览器主版本和开发版判断。Firefox 须保持运行，更新由浏览器管理。Chrome 和 Edge 的评分跟随安装来源，后台设置跟随浏览器。 |
| [amo.mjs](../scripts/firefox/amo.mjs) | 校验专包、数据声明和商店资料，查询、提交及核对 AMO 回执。 |
| [firefox.mjs](../scripts/e2e/firefox.mjs) | 用 Windows Firefox、geckodriver 和临时配置加载专包，复用[离线样本与断言](../scripts/e2e/offline/samples.mjs)。 |

## 共用代码的约束

- [后台](../background.js)在模块顶层注册事件，唤醒后恢复调度。只有扩展界面才安装页面监听，事件页也有 `document`。有 `setAccessLevel` 时限制本机存储访问，缺少该方法时不能假定有同等隔离。
- [HTML 解析](../lib/dom.js)在事件页直接用 `DOMParser`，Chrome 和 Edge 的服务工作线程借助离屏文档。两条路径共用[解析入口](../lib/extract.js)，解析失败或遇到验证页不能当成零篇。
- 网站授权由用户操作直接触发。只有新增网站来源才补查相应平台，数据同意不触发查询。账号轮换和登录还原规则见[平台清单](platform-coverage.md#五跨平台规则)。
- [桌面通知](../lib/notifications.js)只在明确报错不支持 `requireInteraction` 时去掉该选项重试一次。微信绑定结束时，无法确认同一文档就保留页面。
- 三端都用未经修改的 [Nayuki v1.8.0](../lib/qrcodegen.js) 和[本地封装](../lib/qrcode.js)离线生成二维码，保持原有载荷和接口。

## 联网与数据同意

Firefox 包只允许 HTTPS 后台请求。先找等价的 HTTPS 入口。仅有 HTTP 时，只在用户打开稿件列表并点图标时读取当前页，不后台查询、代填或续登。Chrome 和 Edge 保留按需申请 HTTP 权限的能力。新建和从备份恢复的连接能否后台请求，都按 [backgroundAllowed](../lib/hosts.js) 判断，不能用临时标签页权限代替。

Firefox 用浏览器内置的数据同意机制。身份验证信息和网站内容是查询所需的必选项。[反馈表单](../ui/feedback.js)按[实际发送内容](../lib/report.js)申请缺少的可选权限，关闭诊断后仍含版本和运行环境。拒绝时保留草稿，不发送。各字段用途见 [AMO 审核说明](firefox-amo-notes.md)。

## 验证边界

离线测试覆盖反馈同意与拒绝、HTTP 页面更新、Elsevier、经典 Editorial Manager 和闹钟唤醒。它不能证明真实网站登录成功或商店已上架。

Windows Firefox 162 曾在严格模式下读到 TII 的 10 条和 EAAI 的 2 条记录，EAAI 另验证过自动续登。Firefox 140 和 162 均验证过事件页唤醒。这些结果只覆盖当时的账号、版本和入口，不能外推到其他期刊、第二账号自动轮换或 Nature 借用会话。

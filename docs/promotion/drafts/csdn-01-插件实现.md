站点：CSDN（账号已用 GitHub 授权创建，卡在绑定手机号，绑好后发）
分类：浏览器扩展 / JavaScript；标签：Chrome扩展、Manifest V3、ScholarOne、科研工具

# 写了个 Chrome 插件替我盯 SCI 投稿状态：Manifest V3 后台定时查询的几个坑

我是读博的，论文投出去以后总忍不住隔几天登录一次 ScholarOne、Editorial Manager 看状态。投的期刊一多，每家系统各有账号，状态名也不统一，于是写了一个 Edge / Chrome 插件来干这件事：登录一次，插件找到账号下的稿件，后台定时查，状态变了就通知。下面记几个开发中踩到的坑，给做 MV3 扩展的同学参考。

## 1. MV3 没有常驻后台页，定时任务只能靠 alarms

Service worker 闲置几十秒就会被回收，`setInterval` 靠不住。定时查询用 `chrome.alarms`，周期最短 1 分钟（我默认 4 小时一次，用户可改到 10 分钟）。每次 alarm 触发时，worker 重新启动，状态全部从 `chrome.storage` 里读，不能依赖内存里的变量。

## 2. 解析 HTML 要用 offscreen document

Service worker 里没有 DOM，`DOMParser` 用不了。投稿系统大多返回服务端渲染的 HTML，我开了一个 offscreen document（reason 选 `DOM_PARSER`），把页面文本丢过去解析，再把结构化结果发回 worker。

## 3. 有的页面必须真跑一遍脚本

少数系统的稿件列表是前端渲染的，直接 fetch 拿不到内容。这种只能临时开一个不激活的标签页，等页面加载完再从 DOM 读，读完立刻关掉。要注意用户正在用的标签不能动，还要处理登录过期时被重定向到登录页的情况。

## 4. 单会话的站会互相挤掉

有个投稿系统同一账号只允许一个会话，插件在后台登录会把用户正在看的网页踢下线。最后的处理是：优先沿用网页已有的登录态；只有用户没开着这个站的页面时，才用保存的账号在后台续登。

## 5. 密码怎么存

用户可以选择让插件记住密码以便自动续登。密码用 Web Crypto 的 AES-GCM 加密后放在本地，密钥设为不可导出；每个账号只发往它所属平台的登录页，不经过任何第三方服务器。

## 6. 权限尽量按需申请

投稿站点有几十个，全写进 `host_permissions`，商店审核和用户看了都会犹豫。我只把最常用的几大平台写进 `host_permissions`，其余站点走 `optional_host_permissions`，用户连接哪个平台，再申请哪个域名。

## 现在的样子

支持 ScholarOne（IEEE、Wiley、Taylor & Francis 等）、Editorial Manager（Elsevier、Springer 等）、Elsevier 新版投稿、Springer Nature、MDPI、OpenReview、EasyChair 等，状态变化可以推送到桌面、微信或手机。免费，不用注册，代码在 GitHub：https://github.com/mituan-ai/manuscript-tracker

投稿状态各自是什么意思，我也整理了一页：https://tracker.eonmaze.com/zh/status.html

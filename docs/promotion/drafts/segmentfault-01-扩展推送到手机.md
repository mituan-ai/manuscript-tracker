站点：SegmentFault 思否（用用户本人账号发）
标签：chrome-extension、javascript、前端；专栏可建“浏览器扩展开发笔记”

# 浏览器扩展把通知推到微信和手机：Server酱、Bark、ntfy 的接法和几个细节

我写了一个替人盯 SCI 投稿状态的 Edge / Chrome 扩展，状态一变就发通知。桌面通知用 `chrome.notifications` 就行，可人不在电脑前的时候，桌面通知等于没发。最后接了三种推送：微信（Server酱）、iPhone（Bark）、安卓（ntfy）。三家接口都很简单，坑主要在边边角角，记一下。

## 三家的请求长什么样

```js
const hosts = { wechat: 'sctapi.ftqq.com', bark: 'api.day.app', ntfy: 'ntfy.sh' };

function pushRequest({ kind, key }, title, text) {
  const base = 'https://' + hosts[kind];
  const token = encodeURIComponent(key);
  switch (kind) {
    case 'wechat': return { url: `${base}/${token}.send`, body: new URLSearchParams({ title, desp: text }) };
    case 'bark': return { url: `${base}/push`, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_key: key, title, body: clip(text, 3000), group: 'mituan' }) };
    case 'ntfy': return { url: `${base}/${token}?` + new URLSearchParams({ title }), body: clip(text, 4000) };
  }
}
```

都是一个 POST。下面是这几行背后的细节。

## 1. 推送域名用可选权限，开哪个申请哪个

三个域名都没写进 `host_permissions`，manifest 里只在 `optional_host_permissions` 声明了 `https://*/*`，具体域名运行时再要。用户打开某个推送开关时，才调 `chrome.permissions.request` 申请对应域名。发送前再用 `chrome.permissions.contains` 检查一次，用户在扩展管理页撤销了权限，就记一条“未授权”的日志，不硬发。

这样装扩展时的权限提示短一些，不用推送的人也不会看到一堆陌生域名。

## 2. 按 UTF-8 字节截断，不要按字符数

ntfy 的消息超过 4096 字节会变成附件，Bark 受苹果推送约 4 KB 的限制。中文一个字 3 字节，按 `text.length` 截会超。我的做法是先编码成字节截断，解码时去掉被切坏的最后一个字符，再尽量退到最后一个换行处：

```js
function clip(text, max) {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= max) return text;
  const head = new TextDecoder().decode(bytes.slice(0, max - 4)).replace(/\uFFFD$/, '');
  return (head.includes('\n') ? head.slice(0, head.lastIndexOf('\n')) : head) + '\n…';
}
```

一次有好几篇稿子变化时，消息是一行一篇，退到换行处就不会把某一行切成半截。

## 3. ntfy 的订阅名就是密钥

ntfy.sh 的公共服务没有账号体系，谁知道 topic 名谁就能收到消息。所以订阅名不能让用户随手起，由扩展生成：可读前缀加 12 位随机字符。

```js
const ntfyTopic = () => 'mituan-' + [...crypto.getRandomValues(new Uint8Array(12))]
  .map((n) => 'abcdefghijkmnpqrstuvwxyz23456789'[n % 32]).join('');
```

字母表去掉了 l、o、0、1 这些容易看错的字符，32 个字符取 12 位，大约 60 位熵。前缀是因为 ntfy App 会把订阅名当标题显示，用户一眼能认出是哪个应用的。

## 4. 微信服务号的标题只有 32 个字

Server酱最终走微信服务号的模板消息，标题超过 32 个字会被截掉。稿件通知的标题通常是“期刊名 + 新状态”，期刊名一长，最重要的状态就被截没了。现在是保留开头 12 个字和结尾 19 个字，中间用省略号：

```js
const chars = [...title];
const short = chars.length > 32 ? chars.slice(0, 12).join('') + '…' + chars.slice(-19).join('') : title;
```

用 `[...title]` 而不是 `title.slice`，是为了不把 emoji 这类代理对切开。

## 5. Bark 地址要认对

用户经常把 App 设置页里那串 64 位十六进制的 Device Token 粘进来，那个不是推送用的 key。扩展会从粘贴的内容里找 `https://api.day.app/<key>` 这段，或者认 16 位以上的裸 key，遇到 64 位十六进制的就直接拒绝，并提示用户去复制 App 首页的推送地址。Bark 接口返回 400 时也给同样的提示。

## 6. 日志里不要带异常信息

推送地址里就含着密钥。`fetch` 抛出的异常、重定向后的 URL 都可能把完整地址带出来，所以发送失败时只记“发送失败”或 HTTP 状态码，不记 `e.message`。请求加了 `redirect: 'error'`，不跟随重定向，再配一个 10 秒的 `AbortSignal.timeout`。

## 7. 等权限的时候，用户可能已经改了设置

自动通知是在后台跑的，从查到变化到真正发出去，中间可能隔了一次权限检查。如果这期间用户解绑了微信，或者换了 Bark 地址，就不该再往旧地址发。发送前会重新读一次设置，确认开关还开着、key 没变，才真正发请求。

---

扩展叫 mituan 投稿追踪，免费，源码公开在 GitHub，推送相关的代码在 `lib/push.js`：https://github.com/mituan-ai/manuscript-tracker

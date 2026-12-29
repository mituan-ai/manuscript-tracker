// 按跨刊账户页的结构手写，所有稿号、链接参数和期刊均为虚构。
export function naturePage(links) {
  const entry = (url) => `<li><dl class="manuscript-details">
    <dd class="status">Submitted</dd><dd class="journal">Example</dd><dd class="title">Example submission</dd>
    <dd class="manuscript-no"><a class="popup-this" href="${url}">SPD-001</a></dd>
    </dl></li>`;
  return `<div class="login-nav"><div class="logon"><p>
    <a class="logoff" href="https://mts-spd.nature.com/apps/spd.plex?logout">Logout</a></p></div></div>
    <form id="smf"><div class="col1">
      <h3 class="sub-heading">Manuscript(s)</h3>
      <ul class="manuscript"><li><h4 class="manuscript-status on">Submitted</h4>
        <ul class="manuscript-review on">${links.map(entry).join('')}</ul></li></ul>
      <h3 class="sub-heading">Review(s)</h3>
      <ul class="manuscript"><li><ul class="manuscript-review">
        ${entry('https://mts-review.nature.com/cgi-bin/main.plex')}</ul></li></ul>
    </div></form><a href="https://mts-footer.nature.com/cgi-bin/main.plex">Footer</a>`;
}

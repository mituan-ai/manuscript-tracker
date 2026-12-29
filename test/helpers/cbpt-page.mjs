// 合成的腾云作者中心。两个文件夹共用一页，查询参数不同。
export const site = 'demo.cbpt.cnki.net';
export const list = 'https://' + site + '/EditorE2N/Example.aspx';
export const submitted = list + '?type=1&v=a&vn=all';
export const revision = list + '?type=2&v=b&vn=edit';

export function authorPage(entries, pending = 1, folder = '已投稿件') {
  return `<h1>《示例学报杂志社》 ----<span>作者工作中心</span></h1>
    <div class="zoneCont">
      <a href="?type=2&v=b&vn=edit">待修改稿件(${pending})</a>
      <a href="?type=1&v=a&vn=all">已投稿件(${entries.length})</a>
      <a href="?type=3&v=c&vn=draft">草稿(1)</a>
      <a href="Fee.aspx?costTpId=1">审稿费(1)</a>
    </div>
    <h2>${folder}</h2>
    <div class="workTable_main"><table><tr><th>序号</th><th>稿件类型</th><th><a>稿号</a></th><th>标题</th>
      <th>作者</th><th>投稿栏目</th><th><a>投稿日期<b>↓</b></a></th><th>当前阶段</th><th>立即处理</th></tr>
      ${entries.map(([id, status], i) => `<tr><td>${i + 1}</td><td>论文</td><td>${id}</td>
        <td><a>合成研究${id}</a><a></a></td><td>示例作者</td><td>示例栏目</td>
        <td>2026/02/03</td><td>${status}</td><td><a href="Edit.aspx">查看</a></td></tr>`).join('')}
    </table></div>
    <div class="same-table"><table><tr><th>稿号</th><th>标题</th><th>作者</th><th>杂志名称</th><th>当前阶段</th><th>详情</th></tr>
      <tr><td>OTHER-1</td><td>同名稿</td><td></td><td>他刊</td><td>退稿</td><td></td></tr></table></div>`;
}

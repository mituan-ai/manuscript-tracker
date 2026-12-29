import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { response } from './helpers/fake.mjs';
import { request } from '../lib/http.js';
import { listUrl, scanPage, siteOf } from '../lib/scan.js';
import { parseDate, resolveItems, stageOf } from '../lib/normalize.js';
import { problems } from '../lib/view.js';
import web from '../adapters/web.js';

const origin = 'https://journals.example';
const home = origin + '/mainx.aspx?jid=alpha&login_flag=author';
const site = 'journals.example/alpha';
const menu = `<title>示例刊</title><a href="javascript:DisplayMenu('102','稿件查询','ajax/author/query_article_list_ui.aspx?my_menu_id=102')">稿件查询(0)</a>`;
const scan = (url, html) => scanPage(parseHTML('<html><body>' + html + '</body></html>').document, url);
const columns = {
  query: 'journal_id,file_no,conclusion_id,parent_id,real_file_no,title,send_time,func_status,func_view_advice',
  modify: 'journal_id,file_no,id,post_user_name,modify_flag,send_time,edit_moment_id,real_file_no,title,back_modify_time',
};
const grid = (name, jid = 'alpha', fields = columns[name]) => `<table id="${name}_article_list_list"></table><script>
  jQuery("#${name}_article_list_list").jqGrid({
    url:"ajax/author/${name}_article_list_data.aspx?op_type=list&psu=&my_menu_id=${name === 'query' ? 102 : 101}&jid=${jid}&current_url=demo-${name}",
    mtype:"POST", colModel:[${fields.split(',').map(k => `{name:'${k}',index:'${k}'}`)}]
  });</script>`;

test('勤云只从本刊作者菜单、厂商标记或对应的列表脚本识别，同刊不保存会话参数', () => {
  const url = origin + '/mainx.aspx?psu=demo&jid=alpha&login_flag=author&guid=x#tab';
  const found = scan(url, menu);
  assert.equal(found.qinyun, home);
  assert.equal(found.journal, '示例刊');
  assert.equal(siteOf(url), site);
  assert.equal(listUrl(url), home);
  assert.equal(scan(home.replace('journals.', 'others.'), '<footer>技术支持：北京勤云科技</footer>').qinyun, home.replace('journals.', 'others.'));
  for (const name of ['query', 'modify']) {
    const ui = origin + '/ajax/author/' + name + '_article_list_ui.aspx?my_menu_id=' + (name === 'query' ? 102 : 101);
    assert.equal(scan(ui, grid(name)).qinyun, home);
    assert.ok(!scan(ui + '&jid=beta', grid(name)).qinyun);
    assert.ok(!scan(ui, grid(name).replace('ajax/author/', 'https://elsewhere.example/ajax/author/')).qinyun);
  }
  assert.ok(!scan(home, '<h1>作者中心</h1>').qinyun);
  assert.ok(!scan(home, '<input type="password"><footer>技术支持：北京勤云科技</footer>').qinyun);
  assert.ok(scan(home.replace('author', 'editor'), menu).notAuthor);
  for (const u of [home.replace('alpha', ''), origin + '/alpha/author/login', origin + '/']) {
    assert.ok(!scan(u, menu).qinyun, u);
  }
});

const empty = { total: '0', page: '1', records: '0' };
const list = (...rows) => ({ total: '1', page: '1', records: String(rows.length), rows });
const paper = { real_file_no: 'A-1', title: '样稿甲', send_time: '2026-02-03', func_status: '<b>外审中</b>' };
async function run(t, data, journals = ['alpha'], template = grid) {
  let state = { pages: Object.fromEntries(journals.map(jid => {
    const url = home.replace('alpha', jid);
    return [siteOf(url), { url, site: siteOf(url), journal: jid }];
  })) };
  const posts = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    const u = new URL(url);
    const name = u.pathname.includes('/query_') ? 'query' : 'modify';
    const jid = u.searchParams.get('jid');
    if (opts.method === 'GET') {
      assert.equal(url, origin + '/ajax/author/' + name + '_article_list_ui.aspx?my_menu_id=' + (name === 'query' ? 102 : 101) + '&jid=' + jid);
      return response(url, 200, template(name, jid));
    }
    posts.push({ url, method: opts.method, credentials: opts.credentials, form: Object.fromEntries(opts.body) });
    const result = data(name, +opts.body.get('page'), jid);
    return response(url, 200, typeof result === 'string' ? result : JSON.stringify(result));
  });
  const result = await web.run({ request, getState: async () => state, updateState: async fn => { state = fn(state); }, log() {} });
  return { ...result, pages: state.pages, posts };
}

test('勤云沿用本站登录，分别 POST 查询与待修改，两个列表明确为空才报 0 篇', async t => {
  const { posts, pages, items, checked } = await run(t, () => empty);
  assert.ok(checked);
  assert.equal(pages[site].count, 0);
  assert.deepEqual(items, []);
  assert.equal(posts.length, 2);
  for (const [i, name] of ['query', 'modify'].entries()) {
    const { url, method, credentials, form } = posts[i];
    assert.equal(method, 'POST');
    assert.equal(credentials, 'include');
    assert.equal(url, origin + '/ajax/author/' + name + '_article_list_data.aspx?op_type=list&psu=&my_menu_id=' + (102 - i) + '&jid=alpha&current_url=demo-' + name);
    assert.match(form.nd, /^\d+$/);
    assert.deepEqual(form, { _search: 'false', nd: form.nd, rows: '20', page: '1', sidx: '', sord: 'asc' });
  }
  assert.ok(!JSON.stringify(pages).includes('current_url'));
});

test('勤云按两张表各自的 colModel 读数组及对象行，同号保留查询页标题和投稿日，待修改优先', async t => {
  const { pages, items } = await run(t, name => name === 'query' ? list(paper,
    { id: 'row-2', cell: ['alpha', 2, 0, 0, 'A-2', '样稿乙', '2026-01-01', '<span>审稿中</span>&nbsp;', '操作'] })
    : list({ id: 'row-3', cell: ['alpha', 1, 3, '', 0, '', 0, 'A-1', '副本', '2026-05-06'] },
      { cell: { real_file_no: 'A-3', title: '样稿丙', send_time: '2026-03-01' } }));
  assert.equal(pages[site].count, 3);
  const resolved = resolveItems(Object.fromEntries(items.map(it => [it.key, it])));
  const byId = Object.fromEntries(resolved.map(it => [it.manuscriptId, it]));
  assert.equal(byId['A-1'].title, paper.title);
  assert.equal(byId['A-1'].submittedAt, parseDate(paper.send_time));
  assert.equal(byId['A-1'].stage, 'revision');
  assert.equal(byId['A-2'].status, '审稿中');
  assert.equal(byId['A-2'].stage, 'reviewing');
  assert.equal(byId['A-3'].stage, 'revision');
  assert.ok(items.every(it => it.url === home));
});

test('勤云按页读完，列顺序变化按字段名取值，同站两刊的同号稿件分开', async t => {
  const { items, posts } = await run(t, (name, page) => name === 'modify' ? empty :
    { total: 2, page, records: 2, rows: [{ cell: ['样稿', '稿-' + page, '拟录用', '2026-01-01'] }] },
    ['alpha', 'beta'], (name, jid) => grid(name, jid, 'title,real_file_no,func_status,send_time'));
  assert.equal(posts.length, 6);
  assert.equal(new Set(items.map(it => it.key)).size, 4);
  assert.deepEqual(items.map(it => it.manuscriptId), ['稿-1', '稿-2', '稿-1', '稿-2']);
  assert.ok(resolveItems(Object.fromEntries(items.map(it => [it.key, it]))).every(it => it.stage === 'unknown'));
});

test('勤云第二栏空响应或登录 HTML 整刊记为过期，不报零篇，不保留半次结果', async t => {
  const { pages, items, checked } = await run(t, (name, page, jid) => name === 'query' ? list(paper)
    : jid === 'alpha' ? '' : '<html><input type="password"></html>', ['alpha', 'beta']);
  assert.equal(checked, false);
  assert.deepEqual(items, []);
  for (const p of Object.values(pages)) {
    assert.equal(p.status, 'expired');
    assert.equal(p.count, undefined);
  }
  const [issue] = problems({ adapters: [web], running: [], platforms: {}, web: Object.values(pages) });
  assert.match(issue.detail, /登录|sign in/i);
});

test('勤云列表结构异常、漏页、错刊不报查询成功', async t => {
  const invalid = [{}, { ...empty, records: 1 }, list({ title: '缺字段' }), { ...list(paper), page: 2 }, 'bad json'];
  const journals = [...invalid.map((_, i) => String(i)), 'wrong'];
  const { pages, checked, posts } = await run(t, (_, page, jid) => invalid[jid], journals,
    (name, jid) => grid(name, jid === 'wrong' ? 'alpha' : jid));
  assert.equal(checked, false);
  assert.ok(Object.values(pages).every(p => p.status === 'error'));
  assert.equal(posts.length, invalid.length);
});

test('勤云翻页中途总数归零不能覆盖已读页或记为查询成功', async t => {
  const { pages, items, checked } = await run(t, (_, page) => page === 1 ?
    { total: 2, records: 2, page, rows: [paper] } : { ...empty, page });
  assert.equal(checked, false);
  assert.deepEqual(items, []);
  assert.equal(pages[site].status, 'error');
});

test('勤云同栏翻页重复稿号或中途减少总数，不报读全', async t => {
  for (const records of [2, 3]) {
    const { checked, items, pages } = await run(t, (name, page) => name === 'modify' ? empty : page === 1
      ? { total: records, records, page, rows: [paper] }
      : { total: 2, records: 2, page, rows: [records === 2 ? paper : { ...paper, real_file_no: 'A-2' }] });
    assert.equal(checked, false);
    assert.deepEqual(items, []);
    assert.equal(pages[site].status, 'error');
  }
});

test('勤云只匹配完整作者状态，暂定、申请和未见的措辞交给自动发现', () => {
  for (const [stage, labels] of Object.entries({
    submitted: ['投稿成功', '已投稿', '待编辑部处理'], editor: ['初审', '初审中'], reviewing: ['外审', '外审中', '审稿中'],
    deciding: ['终审', '终审中'], revision: ['修改', '退修', '待修改', '需修改'],
    accepted: ['录用', '已录用'], rejected: ['退稿', '已退稿'], withdrawn: ['撤稿', '已撤稿'],
    unknown: ['拟录用', '申请撤稿', '等待处理结果'],
  })) for (const label of labels) assert.equal(stageOf(label, null, 'qinyun'), stage, label);
  assert.equal(stageOf('投稿成功', null, 'web'), 'unknown');
});

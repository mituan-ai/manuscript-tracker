import test from 'node:test';
import assert from 'node:assert/strict';
import * as accounts from '../lib/accounts.js';
import { groupByJournal } from '../lib/view.js';

const a = { accountId: 'a'.repeat(64), shortName: 'alpha' };
const b = { accountId: 'b'.repeat(64), shortName: 'beta' };
const paper = (platform, ...owners) => ({ platform, owners, venue: 'Demo' });

test('ScholarOne 分站点判断短名，合著稿两边都计数，移除只数独有稿', () => {
  const items = {
    'scholarone:x:1': paper('scholarone', a),
    'scholarone:y:2': paper('scholarone', b),
    'scholarone:x:3': paper('scholarone', a, b),
    'scholarone:x:4': paper('scholarone'),
  };
  const { labels, counts } = accounts.accountView({ items });
  assert.deepEqual([...labels], [['scholarone:x:1', 'alpha'], ['scholarone:x:3', 'alpha / beta']]);
  for (const owner of [a, b]) assert.deepEqual(counts.get(owner.accountId), { count: 2, exclusive: 1 });
});

test('IEEE 新旧编号按登录名合并，保留已移除账号的稿件不再触发短名', () => {
  const id = 'c'.repeat(64);
  const data = { accountLinks: { [id]: { ...a, accountId: id, loginId: a.accountId } },
    items: { old: { platform: 'rex', rexOwners: [id] }, current: paper('rex', a), em: paper('web', b) } };
  assert.equal(accounts.accountView(data).labels.size, 0);
  data.items.next = paper('rex', b);
  assert.deepEqual([...accounts.accountView(data).labels.values()], ['alpha', 'alpha', 'beta']);
  assert.equal(accounts.accountView({ ...data, removedAccounts: { [b.accountId]: {} } }).labels.size, 0);
});

test('同一期刊只建一组，保留每篇稿件的短名和顺序', () => {
  const rows = ['alpha', 'beta', 'alpha', '', ''].map((accountLabel, key) => ({ ...paper('web'), key, accountLabel }));
  const groups = groupByJournal(rows);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].items, rows);
});

test('同刊第二个账号即使暂时没有稿件也显示标注，别刊和已移除账号不参与', () => {
  const data = { items: { 'scholarone:x:1': paper('scholarone', a) },
    'state:scholarone': { authors: { x: { [a.accountId]: {} }, y: { [b.accountId]: {} } } } };
  assert.equal(accounts.accountView(data).labels.size, 0);
  data['state:scholarone'].authors.x[b.accountId] = {};
  assert.equal(accounts.accountView(data).labels.get('scholarone:x:1'), 'alpha');
  data.removedAccounts = { [b.accountId]: {} };
  assert.equal(accounts.accountView(data).labels.size, 0);
});

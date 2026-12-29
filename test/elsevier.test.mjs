// 核对 Elsevier 邮件追踪的状态码和阶段。
import test from 'node:test';
import assert from 'node:assert/strict';
import { stageOf } from '../lib/normalize.js';
import { trackStatus } from '../adapters/elsevier.js';

test('Elsevier Track：3、4、23 用网站列出的文字，其他状态码统一显示 Review Complete', () => {
  assert.deepEqual([3, 23].map(trackStatus), ['Under Review', 'Under Review']);
  assert.equal(trackStatus(4), 'Required Reviews Complete');
  for (const code of [29, 7, 12, 0]) assert.equal(trackStatus(code), 'Review Complete', String(code));
  for (const code of [4, 29, 7, 12]) assert.equal(stageOf(trackStatus(code), undefined, 'elsevier'), 'deciding');
  assert.equal(trackStatus(), 'Unknown status (?)');
  assert.equal(trackStatus(null), 'Unknown status (?)');
});

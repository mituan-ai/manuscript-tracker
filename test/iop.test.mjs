// 核对 IOP 稿号识别和阶段表。
import test from 'node:test';
import assert from 'node:assert/strict';
import { stageOf } from '../lib/normalize.js';
import { IOP_STAGES, iopStatus, parseIopIds } from '../adapters/iop.js';

test('IOP：稿件号识别、阶段表都能归到统一阶段', () => {
  assert.deepEqual(parseIopIds('JPCM-123456, nano-100200.R1\nhttps://x/?manuscript-id=MLST-100777 JPCM-123456'), ['JPCM-123456', 'NANO-100200', 'MLST-100777']);
  assert.equal(iopStatus({ stage: 0, sub_stage: 0 }), null);
  assert.equal(iopStatus({ stage: 2, sub_stage: 2 }), 'Reviewer agreed to report');
  assert.equal(iopStatus({ stage: 9, sub_stage: 1 }), 'Stage 9.1');
  const want = {
    '1.1': 'editor', '2.1': 'reviewing', '2.2': 'reviewing', '2.3': 'deciding', '3.1': 'revision', '3.2': 'reviewing', '3.3': 'deciding',
    '4.1': 'accepted', '4.2': 'accepted', '5.1': 'accepted', '5.2': 'accepted', '5.3': 'accepted', '5.4': 'accepted', '6.1': 'accepted',
    '7.1': 'rejected', '7.2': 'rejected', '7.3': 'revision', '8.1': 'withdrawn',
  };
  for (const [code, status] of Object.entries(IOP_STAGES)) assert.equal(stageOf(status), want[code], `${code} ${status}`);
});

// 状态归类、日期、合并逻辑和导出。不依赖真实样本。
import test from 'node:test';
import assert from 'node:assert/strict';
import { stageOf, parseDate, fmtDate, baseManuscriptId, titleMatch, workId, duplicatePairs, sameSubmission, hideDuplicates } from '../lib/normalize.js';
import { prepareItems, isActive, toMarkdown } from '../ui/common.js';
import { setLang } from '../lib/i18n.js';

test('作者修回和 With EIC 继续追踪', () => {
  const stages = ['作者修回', 'With EIC'].map(status => stageOf(status));
  assert.deepEqual(stages, ['submitted', 'editor']);
  for (const stage of stages) assert.ok(isActive({ stage }));
});

test('状态归类：各平台真实出现过的状态', () => {
  const cases = {
    // ScholarOne
    'Under Review': 'reviewing',
    Submitted: 'submitted',
    'Accept (02-Feb-2026)': 'accepted',
    'Reject (15-Jun-2026)': 'rejected',
    'Reject with the Option to Resubmit (03-Nov-2026)': 'revision',
    'Minor Revision (19-Sep-2026) / a revision has been submitted': 'revised',
    'Major Revision (01-Oct-2026)': 'revision',
    'Revise and Resubmit (12-Jan-2026) / Revision option expired on 16-Feb-2026': 'expired',
    'Revise and Resubmit (12-Jan-2026) / Revision option expires on 16-Feb-2026': 'revision',
    'Reject (Resubmission Allowed)': 'revision',
    'With Associate Editor': 'editor',
    'Awaiting AE Recommendation': 'deciding',
    'Awaiting EIC Decision': 'deciding',
    'Required Reviews Completed': 'deciding',
    'Awaiting AE Assignment': 'editor',
    'Awaiting DE Assignment': 'editor',
    'Awaiting SE Assignment': 'editor',
    'Awaiting DE Recommendation': 'deciding',
    'ADE Assignment': 'editor',
    'Awaiting Reviewer Selection': 'reviewing',
    'Awaiting Reviewer Scores': 'reviewing',
    'Awaiting Referee Reports': 'reviewing',
    'All Referee Reports Received': 'deciding',
    'Awaiting Admin Processing': 'submitted',
    // IEEE Author Portal
    Accepted: 'accepted',
    Rejected: 'rejected',
    'In Review': 'reviewing',
    Withdrawn: 'withdrawn',
    // Springer Nature
    'Transfer completed - done': 'transferred',
    'Submission withdrawn - done': 'withdrawn',
    'To transfer - action needed': 'rejected',
    'You have an editor assessing your submission': 'editor',
    'Transfer pending': 'unknown',
    "We've sent your submission to production": 'accepted',
    // MDPI
    'English correction done': 'accepted',
    'Pending English': 'accepted',
    'English correction pending': 'unknown',
    'Author proofreading': 'accepted',
    'Website online': 'accepted',
    // RAS
    'Forwarded to publisher': 'accepted',
    'Resubmitted as new submission': 'resubmitted',
    // PaperPlaza / TCCT
    Received: 'submitted',
    已收到初稿: 'submitted',
    录用: 'accepted',
    不录用: 'rejected',
    // Elsevier（适配器先映射成英文描述）
    'With Editor': 'editor',
    'Under Review (3 reviews completed)': 'reviewing',
    'Decision in Process': 'deciding',
    // 审稿人接受、拒绝审稿邀请：还在审稿
    'Referee accepted': 'reviewing',
    'Reviewer accepted invitation': 'reviewing',
    'Reviewer declined to review': 'reviewing',
    审稿人已接受审稿邀请: 'reviewing',
    'Awaiting Reviewer Acceptance': 'reviewing',
    未接受: 'rejected',
    'Invitation accepted by 1 reviewer': 'reviewing',
    'Accepted for peer review': 'reviewing',
    专家接受审稿: 'reviewing',
    'Under Review (1 review complete)': 'reviewing',
    // Editorial Manager：交了修改稿后这一行就是在审的新版本
    'Revision Submitted to Journal': 'submitted',
    'Pending revision': 'revision',
    'Manuscript accepted': 'accepted',
    'Paper declined': 'rejected',
    // MDPI 和 Editorial Manager
    'Pre-check': 'editor',
    'Under pre-check': 'editor',
    'Revised version pending check': 'editor',
    'Pending review': 'reviewing',
    'Under review': 'reviewing',
    'Pending major revisions': 'revision',
    'Pending minor revisions': 'revision',
    'Pending editor decision': 'deciding',
    'Under editor decision': 'deciding',
    'Awaiting English editing': 'accepted',
    'Published': 'accepted',
    'Rejected by editor': 'rejected',
    'Submitted to Journal': 'submitted',
    'Required Reviews Complete': 'deciding',
    'Revise': 'revision',
    'Completed - Reject': 'rejected',
    'Completed - Accept': 'accepted',
    // Wiley
    'In Screening': 'submitted',
    'Editor Assignment in Progress': 'editor',
    'Editor Assigned': 'editor',
    'Decision in Progress': 'deciding',
    'In Revision': 'revision',
    // 其他投稿系统
    'Reviewers Assigned': 'reviewing',
    'Reviews completed': 'deciding',
    'Pending Editor Decision': 'deciding',
    'Revised Manuscript Submitted to Journal': 'submitted',
    'Completed Reject': 'rejected',
    Declined: 'rejected',
    'In Production': 'accepted',
    Unpublished: 'unknown',
    初审: 'editor',
    收稿审查: 'editor',
    外审中: 'reviewing',
    退修: 'revision',
    退稿: 'rejected',
    已发表: 'accepted',
    // 腾云
    退改: 'revision',
    待修改: 'revision',
    等待责编处理: 'editor',
    外审专家审回: 'reviewing',
    专家评审: 'reviewing',
    终审: 'deciding',
    处理中: 'unknown',
    退改后退稿: 'rejected',
    已退改: 'unknown',
    等待责编处理完毕: 'unknown',
    '': 'unknown',
  };
  for (const [s, want] of Object.entries(cases)) assert.equal(stageOf(s), want, s);
});

test('通用规则只认完整状态，平台枚举和有歧义的词不跨平台生效', () => {
  assert.equal(stageOf('收稿审查后送外审'), 'reviewing');
  assert.equal(stageOf('Final Review', undefined, 'web'), 'deciding');
  assert.equal(stageOf('Awaiting Final Review'), 'reviewing');
  assert.equal(stageOf('Final Review in progress'), 'reviewing');
  assert.equal(stageOf('Quality Assurance pending'), 'unknown');
  assert.equal(stageOf('Not yet admitted into Production'), 'unknown');
  assert.equal(stageOf('Removed', undefined, 'frontiers'), 'unknown');
  assert.equal(stageOf('rejectionRecommended', undefined, 'frontiers'), 'deciding');
  assert.equal(stageOf('rejectionRecommended', undefined, 'inderscience'), 'rejected');
  assert.equal(stageOf('DELETED', undefined, 'frontiers'), 'unknown');
  assert.equal(stageOf('constructor', undefined, 'frontiers'), 'unknown');
});

test('仅 Wiley 的完整状态名 Closed 归为已结束，其他状态沿用通用规则', () => {
  assert.equal(stageOf('Closed', undefined, 'web'), 'unknown');
  assert.equal(stageOf('Closed temporarily', undefined, 'wiley'), 'unknown');
  assert.equal(stageOf('Submitted', undefined, 'wiley'), 'submitted');
  assert.equal(stageOf('Editor Assignment in Progress', undefined, 'wiley'), 'editor');
  assert.equal(stageOf('Closed', undefined, 'wiley'), 'expired');
  assert.equal(stageOf(' closed ', undefined, 'wiley'), 'expired');
});

test('IEEE TPEL 明确允许不作修改的决定归为接收', () => {
  const decision = 'Accept with minor revisions or without change';
  const status = decision + ' (12-Apr-2026)';
  const [paper] = prepareItems({ tpel: { platform: 'scholarone', site: 'tpel-ieee', status } });
  assert.equal(paper.stage, 'accepted');
  assert.equal(stageOf(decision), 'accepted');
  assert.equal(stageOf(status + ' / a revision has been submitted'), 'revised');
});

test('IEEE TPEL 的接收措辞不改变普通小修决定', () => {
  for (const status of ['Accept with minor revisions', 'Accept with minor revisions (12-Apr-2026)', 'Minor Revision']) {
    assert.equal(stageOf(status, undefined, 'scholarone'), 'revision', status);
    assert.equal(stageOf(status), 'revision', status);
  }
});

test('否定录用决定、审稿邀请和允许重投分别判断', () => {
  const cases = {
    'Do not accept (12-Jan-2026)': 'rejected',
    'Do not accept': 'rejected',
    'Not accept': 'rejected',
    'Cannot be accepted': 'rejected',
    'Unable to accept': 'rejected',
    'Accept (12-Jan-2026)': 'accepted',
    'Accepted for review': 'reviewing',
    'Reviewer unable to accept invitation': 'reviewing',
    'Reject with Possibility for Resubmission': 'rejected',
    'Reject with the Option to Resubmit': 'revision',
  };
  for (const [s, want] of Object.entries(cases)) assert.equal(stageOf(s), want, s);
});

test('区分单独结束、明确决定、分派审稿人和建议转投', () => {
  const cases = {
    Completed: 'expired',
    'Not completed': 'unknown',
    'Completed - Accept': 'accepted',
    'Completed - Reject': 'rejected',
    'Reviews completed': 'deciding',
    'Awaiting Referee Assignment': 'editor',
    'Awaiting Referee Selection': 'editor',
    'Awaiting Referee Reports': 'reviewing',
    'Recommended for transfer: The corresponding author needs to choose another journal.': 'rejected',
    'Recommended for transfer: You need to choose another journal.': 'rejected',
    'Recommended for transfer': 'unknown',
    'Transfer completed': 'transferred',
  };
  for (const [s, want] of Object.entries(cases)) assert.equal(stageOf(s), want, s);
});

for (const [status, stage] of [
  ['Revision Incomplete', 'revision'], ['Submission Returned to Author', 'revision'],
  ['Author Agrees to Transfer', 'transferred'],
  ['Submission Transferred', 'transferred'],
  ['Transfer offered', 'unknown'],
]) test('完整状态 ' + status, () => {
  assert.equal(stageOf(status), stage);
  assert.equal(stageOf('Not ' + status), 'unknown');
  assert.equal(stageOf(status + ' Tomorrow'), 'unknown');
});

test('经典 Editorial Manager 仅在完整状态为 Submission deleted 时判为已结束', () => {
  assert.equal(stageOf('Submission deleted', '', 'web'), 'expired');
  assert.equal(stageOf('  SUBMISSION\t  Deleted  ', '', 'web'), 'expired');
  assert.equal(stageOf('Not Submission deleted', '', 'web'), 'unknown');
  assert.equal(stageOf('Submission deleted comment', '', 'web'), 'unknown');
});

test('Snapp：Submission deleted 旧记录保留原文，归为已结束并退出进行中', () => {
  const status = 'Submission deleted';
  const [it] = prepareItems({ a: { platform: 'snapp', status, stage: 'unknown' } });
  assert.equal(it.status, status);
  assert.equal(it.stage, 'expired');
  assert.equal(isActive(it), false);
});

test('完整状态 Transfer Pending 只有 Elsevier 确认本刊已拒，Springer 保持未知', () => {
  for (const platform of ['emsubmit', 'elsevier']) {
    assert.equal(stageOf('Transfer Pending', undefined, platform), 'rejected');
    assert.equal(stageOf('Not Transfer Pending', undefined, platform), 'unknown');
    assert.equal(stageOf('Transfer Pending Tomorrow', undefined, platform), 'unknown');
  }
  assert.equal(stageOf('Transfer Pending', undefined, 'snapp'), 'unknown');
});

test('通用识别仅在 Elsevier 经典 EM 期刊复用 Transfer Pending 规则', () => {
  const site = 'editorialmanager.com/cell-reports';
  const item = { platform: 'web', site, url: 'https://www.' + site + '/list', family: 'elsevier', status: 'Transfer Pending' };
  const stage = (patch) => prepareItems({ paper: { ...item, ...patch } })[0].stage;
  assert.equal(stage({}), 'rejected');
  assert.equal(stage({ status: ' transfer   pending ' }), 'rejected');
  assert.equal(stage({ status: 'Transfer Pending Tomorrow' }), 'unknown');
  for (const family of [undefined, 'springer-nature', 'other-publishers']) assert.equal(stage({ family }), 'unknown');
  assert.equal(stage({ site: 'example.org', url: 'https://example.org/list' }), 'unknown');
  assert.equal(stage({ url: 'https://submit.editorialmanager.com/demo/submissions' }), 'unknown');
});

test('退回作者且未送审仍算拒稿', () => {
  assert.equal(stageOf('Submission Returned to Author Without Review'), 'rejected');
});

test('平台明确标注已重投时，单独的旧稿也退出进行中，保留原文', () => {
  const status = 'Resubmitted as new submission';
  const [it] = prepareItems({ a: { platform: 'ras', status } });
  assert.equal(it.status, status);
  assert.equal(it.stage, 'resubmitted');
  assert.equal(isActive(it), false);
});

test('ScholarOne 修改已过期：即使没有决定日期也退出进行中，保留原文', () => {
  const status = 'Revise and Resubmit (04-Mar-2026) / Revision option expired on 04-Apr-2026';
  const [it] = prepareItems({ a: { platform: 'scholarone', status, decidedAt: null } });
  assert.equal(it.status, status);
  assert.equal(it.stage, 'expired');
  assert.equal(isActive(it), false);
});

test('Automatica 旧记录重新归类为拒稿，保留原文并退出进行中', () => {
  const status = 'Returned without review';
  const [it] = prepareItems({ a: { platform: 'paperplaza', venue: 'Automatica', status, lastChangedAt: Date.now() } });
  assert.equal(it.status, status);
  assert.equal(it.stage, 'rejected');
  assert.equal(isActive(it), false);
});

test('未送审退稿：区分编辑决定、补件、允许重投和审稿事件', () => {
  const cases = {
    'Returned without evaluation': 'rejected',
    'Returned without review - out of scope': 'rejected',
    'Returned without review (missing author response)': 'revision',
    'Returned without review - missing paper ID': 'revision',
    'Return without review': 'rejected',
    'Returned Without Peer Review': 'rejected',
    'Manuscript returned to the authors without external review': 'rejected',
    'Returned without external peer-review (12-Dec-2026)': 'rejected',
    'Returned without further review': 'rejected',
    'Returned without refereeing': 'rejected',
    'Returned without being sent to reviewers': 'rejected',
    'Returned without being sent out for peer review': 'rejected',
    '  Returned\u00a0without  review. ': 'rejected',
    'Reject without the option to resubmit': 'rejected',
    'Rejected for missing documents': 'rejected',
    'Rejected - do not resubmit': 'rejected',
    'Returned for clarification': 'revision',
    'Manuscript returned without external review due to absent or missing information': 'revision',
    'Returned without review for corrections': 'revision',
    'Returned without review - please resubmit': 'revision',
    'Provisionally rejected - may be resubmitted as Regular Paper': 'revision',
    'Rejected - may not be resubmitted': 'rejected',
    'Rejected - may be resubmitted as Technical Communique': 'revision',
    'Reviewer returned without review': 'reviewing',
    'Accepted without review': 'accepted',
    'Withdrawn without review': 'withdrawn',
    'Returned to author': 'unknown',
    'Not yet sent for review': 'submitted',
    'Reviewer rejected invitation': 'reviewing',
    '未被录用': 'rejected',
    'Not yet accepted': 'unknown',
    'Not yet forwarded to publisher': 'unknown',
    'Rejected: no option to resubmit': 'rejected',
    'Returned without review – out of scope': 'rejected',
    'Returned without review (out of scope)': 'rejected',
    'Returned without review - out of scope (12-Dec-2026)': 'rejected',
    'Returned for revision': 'revision',
  };
  for (const [s, want] of Object.entries(cases)) assert.equal(stageOf(s), want, s);
});

test('PaperCept、IEEE Access 和 MDPI：重投许可与禁止重投', () => {
  const cases = {
    'Provisionally rejected': 'revision',
    'Rejected for Special Issue - may be resubmitted as Regular Paper': 'revision',
    'Rejected - may be resubmitted as new submission': 'revision',
    'Reject and Encourage Resubmission': 'revision',
    'Reject and Decline Resubmission': 'rejected',
    'Reject (updates required before resubmission)': 'revision',
    'Reject (do not encourage resubmission)': 'rejected',
    'Reject (encourage resubmit)': 'revision',
    'Reject (do not encourage resubmit)': 'rejected',
    'Reject (Resubmission not permitted)': 'rejected',
    'Reject (Resubmission permitted)': 'revision',
    'Rejected without the opportunity to revise and resubmit': 'rejected',
    'Rejected on resubmission': 'rejected',
    'Reject and Resubmit': 'revision',
    'Reject without review': 'rejected',
    'Revise before review': 'revision',
  };
  for (const [s, want] of Object.entries(cases)) assert.equal(stageOf(s), want, s);
});

test('日期解析与格式化', () => {
  assert.equal(parseDate('03-Mar-2026'), new Date(2026, 2, 3).getTime());
  assert.equal(fmtDate(parseDate('03-Mar-2026')), '03-Mar-2026');
  assert.equal(fmtDate(parseDate('2026-03-05')), '05-Mar-2026');
  assert.equal(parseDate('2026-03-05'), new Date(2026, 2, 5).getTime());
  assert.equal(parseDate(1760000000), 1760000000000);
  assert.equal(parseDate(''), null);
  assert.equal(parseDate('not a date'), null);
  assert.equal(fmtDate(new Date(2026, 2, 3, 23, 30).getTime()), '03-Mar-2026');
  assert.equal(baseManuscriptId('tii-26-0002.R2'), 'TII-26-0002');
});

test('无年份的英文月日按本地日历补年，最多容许晚一天', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: +new Date(2026, 11, 12, 9) });
  for (const s of ['Dec 11', '11 Dec', 'Dec-11', '11-Dec', 'Thu Dec 11'])
    assert.equal(fmtDate(parseDate(s)), '11-Dec-2026', s);
  assert.equal(parseDate('Dec 11 10:30'), +new Date(2026, 11, 11, 10, 30));
  assert.equal(parseDate('Dec 13 23:59'), +new Date(2026, 11, 13, 23, 59));
  assert.equal(parseDate('Dec 14'), +new Date(2025, 11, 14));
  for (const s of ['12/11', '12-11', '12-11 10:30', 'Feb 31']) assert.equal(parseDate(s), null, s);
  for (const s of ['2026-12-11', '2026/12/11', '11 Dec 2026', 'Dec 11, 26', '11-Dec-26'])
    assert.equal(parseDate(s), +new Date(2026, 11, 11), s);
  assert.equal(parseDate('Dec 11, 24'), +new Date(2024, 11, 11));
  assert.equal(parseDate('Dec 11, 2001'), +new Date(2001, 11, 11));
});

const DAY = 86400000;
const now = Date.now();

test('进行中和已结束的判断', () => {
  const mk = (status, extra = {}) => ({ status, platform: 'scholarone', ...extra });
  const [a, b, c, d] = prepareItems({
    a: mk('Under Review'),
    b: mk('Reject with the Option to Resubmit', { decidedAt: now - 200 * DAY, lastChangedAt: now - 200 * DAY }),
    c: mk('Reject (01-Nov-2026)', { decidedAt: now - 5 * DAY }),
    d: mk('Accept', { decidedAt: now - 90 * DAY, lastChangedAt: now - 90 * DAY }),
  });
  assert.equal(isActive(a), true);
  assert.equal(isActive(b), true, '半年前的可重投决定仍算进行中');
  assert.equal(isActive(c), false);
  assert.equal(isActive(d), false);
});

test('ScholarOne 跨站同刊同号同版：保留期刊站，汇总站只补缺项，顺序无关', () => {
  const broker = { platform: 'scholarone', site: 'broker', venue: 'Journal of Examples', manuscriptId: 'EX-26-1100',
    status: 'Submitted', title: 'A synthetic study', submittedAt: 100, decidedAt: 200 };
  const journal = { ...broker, site: 'ex-journal', status: 'With Associate Editor', title: '', submittedAt: 110, decidedAt: null };
  for (const pair of [{ broker, journal }, { journal, broker }]) {
    const items = prepareItems(pair);
    assert.deepEqual(items.map((i) => i.key), ['journal']);
    const [it] = items;
    assert.equal(it.title, broker.title);
    assert.equal(it.decidedAt, broker.decidedAt);
    assert.equal(it.submittedAt, journal.submittedAt);
    assert.equal(it.status, journal.status);
    assert.equal(it.stage, 'editor');
  }
  assert.equal(journal.title, '');
  const alias = { ...journal, site: 'legacy' };
  const joined = prepareItems({ alias, broker, 'scholarone:ex-journal:EX-26-1100': { ...journal, site: null } });
  assert.deepEqual(joined.map((i) => i.key), ['scholarone:ex-journal:EX-26-1100']);
});

test('ScholarOne 跨站同题：不同版本、不同期刊、缺期刊或稿号都分开，不互补字段', () => {
  const a = { platform: 'scholarone', site: 'broker', manuscriptId: 'EX-26-1100.R1', venue: 'Journal A', title: 'Same example title', submittedAt: 100 };
  const b = { ...a, site: 'ex-journal', submittedAt: null };
  const items = prepareItems({
    a, b, r2: { ...b, manuscriptId: 'EX-26-1100.R2' }, other: { ...b, venue: 'Journal B' },
    missing: { ...b, site: 'other', venue: '' }, noId: { ...a, manuscriptId: '' }, alsoNoId: { ...b, manuscriptId: '' },
  });
  assert.deepEqual(items.map((i) => i.key), ['b', 'r2', 'other', 'missing', 'noId', 'alsoNoId']);
  assert.deepEqual(items.slice(0, 4).map((i) => i.submittedAt), [100, null, null, null]);
});

test('ScholarOne 有详情时隐藏 Author Portal 的重复条目', () => {
  const items = prepareItems({
    'rex:TII-26-0001.R1': { platform: 'rex', manuscriptId: 'TII-26-0001.R1', status: 'Rejected' },
    'scholarone:tii:TII-26-0001.R1': { platform: 'scholarone', manuscriptId: 'TII-26-0001.R1', status: 'Reject with the Option to Resubmit' },
    'rex:MM-000001': { platform: 'rex', manuscriptId: 'MM-000001', status: 'In Review' },
  });
  assert.deepEqual(items.map((i) => i.key).sort(), ['rex:MM-000001', 'scholarone:tii:TII-26-0001.R1']);
});

for (const [site, manuscriptId, prefix, venue] of [
  ['tmech-ieee', 'TMECH-99-9999-99999', 'IEEE/ASME', 'Transactions on Mechatronics'],
  ['tie-ieee', '25-TIE-1234', 'IEEE', 'Transactions on Industrial Electronics'],
  ['example', 'EX-99-1234.R1', 'IEEE/ACM', 'Transactions on Examples'],
  ['mc03/example', 'EX-99-1235', 'IEEE/CAA', 'Journal of Examples'],
]) {
  test(`IEEE 同稿去重：${site} 缺少 ${prefix} 前缀时只保留 ScholarOne`, () => {
    const rex = { platform: 'rex', manuscriptId, venue: prefix + ' ' + venue };
    const s1 = { platform: 'scholarone', site, manuscriptId, venue };
    assert.deepEqual(hideDuplicates([rex, s1]), [s1]);
    assert.ok(sameSubmission(rex, s1) && sameSubmission(s1, rex));
  });
}

test('IEEE 同稿去重：不同刊名、修订号、非 IEEE 前缀或其他来源不放宽匹配', () => {
  const s1 = { platform: 'scholarone', site: 'tie-ieee', manuscriptId: '25-TIE-1234', venue: 'Transactions on X' };
  const rex = { platform: 'rex', manuscriptId: s1.manuscriptId, venue: 'IEEE Transactions on X' };
  for (const patch of [
    { venue: 'IEEE Transactions on Y' }, { venue: 'IEEE Transactions on X and Y' },
    { venue: 'Other Transactions on X' }, { manuscriptId: '25-TIE-1234.R1' },
    { platform: 'web' }, { platform: 'scholarone', site: 'broker' },
  ]) {
    const other = { ...rex, ...patch };
    assert.equal(sameSubmission(other, s1), false);
    assert.equal(hideDuplicates([other, s1]).length, 2);
  }
});

test('ReX 修改稿只有 UUID 时按刊号或刊名和规范化标题合并，保留 ScholarOne 稿号与状态', () => {
  const uuid = '12345678-abcd-4000-8000-123456789abc';
  const draft = { key: 'rex:id:' + uuid, platform: 'rex', manuscriptId: uuid, status: 'In Revision',
    title: 'Synthetic Study — Part 1', venue: 'Journal of Examples', extra: { productCode: 'T-ASE' } };
  const original = { key: 'scholarone:t-ase:T-ASE-2099-0001', platform: 'scholarone', manuscriptId: 'T-ASE-2099-0001',
    title: 'synthetic study:  PART 1', venue: 't-ase', status: 'Revise and Resubmit (01-Jan-2099) / a revision has been started' };
  for (const paper of [original, { ...original, site: 'other-site', venue: 'JOURNAL OF EXAMPLES' }]) {
    assert.equal(duplicatePairs([draft, paper]).get(draft), paper);
    for (const pair of [[draft, paper], [paper, draft]]) {
      const items = prepareItems(Object.fromEntries(pair.map((it) => [it.key, it])));
      assert.deepEqual(items.map((it) => [it.key, it.manuscriptId, it.status]), [[paper.key, paper.manuscriptId, paper.status]]);
    }
  }
  const separate = (a, b) => assert.equal(prepareItems({ [a.key]: a, [b.key]: b }).length, 2);
  for (const patch of [{ title: 'Synthetic Study Part 2' }, { title: '' }, { site: 'other', venue: 'Other Journal' },
    { status: 'Accepted' }, { status: 'Under Review' }, { status: 'Major Revision / a revision has been submitted' },
    { manualEnd: { status: original.status, stage: 'expired' } }, { unlinked: [workId(draft)] }])
    separate(draft, { ...original, ...patch });
  separate({ ...draft, unlinked: [workId(original)] }, original);
  separate({ ...draft, manuscriptId: 'T-ASE-2099-0002' }, original);
  assert.equal(duplicatePairs([draft, original, { ...original, manuscriptId: 'T-ASE-2099-0003' }]).size, 0);
});

test('Markdown 导出按论文分组，标题跟随界面语言', () => {
  const items = {
    x: { platform: 'scholarone', venue: 'TII', manuscriptId: 'TII-1', title: 'A Paper', status: 'Reject', submittedAt: new Date(2026, 0, 2).getTime(), firstSeenAt: 1, history: [{ at: new Date(2026, 2, 3).getTime(), status: 'Reject' }] },
    y: { platform: 'scholarone', venue: 'TASE', manuscriptId: 'TASE-2', title: 'A paper.', status: 'Under Review', submittedAt: new Date(2026, 3, 4).getTime(), firstSeenAt: 2, history: [] },
  };
  setLang('zh');
  const md = toMarkdown(items);
  assert.equal((md.match(/^### /gm) || []).length, 1, md);
  assert.match(md, /#### 1\. TII（TII-1）\n```\n02-Jan-2026: Submitted\n03-Mar-2026: Reject\n```/);
  assert.match(md, /#### 2\. TASE（TASE-2）/);
  setLang('en');
  const en = toMarkdown(items);
  assert.match(en, /^<!-- mituan Manuscript Tracker export /);
  assert.match(en, /#### 1\. TII \(TII-1\)\n```\n02-Jan-2026: Submitted/);
  assert.doesNotMatch(en, /[\u4e00-\u9fa5（）]/);
});

test('同一篇稿件 ScholarOne 和 IEEE Author Portal 都有时只算一次（通知、角标、列表一致）', () => {
  const items = [
    { platform: 'scholarone', manuscriptId: 'TII-26-1234.R1' },
    { platform: 'rex', manuscriptId: 'tii-26-1234' },
    { platform: 'rex', manuscriptId: 'TASE-26-9' },
  ];
  assert.deepEqual(hideDuplicates(items).map((i) => i.manuscriptId), ['TII-26-1234.R1', 'TASE-26-9']);
  // 只有数字的稿件号：期刊不同就不是同一篇
  const nums = [{ platform: 'tcct', manuscriptId: '123', venue: 'CCC' }, { platform: 'web', manuscriptId: '123', venue: 'Some Journal' }, { platform: 'web', manuscriptId: '123', venue: 'ccc' }];
  assert.deepEqual(hideDuplicates(nums).map((i) => i.venue), ['CCC', 'Some Journal']);
});

test('变化时间：只有"第一次看到"时不算变化', async () => {
  const { changedAt } = await import('../ui/common.js');
  const now = Date.now();
  assert.equal(changedAt({ firstSeenAt: now, lastChangedAt: now, history: [{ at: now, initial: true }] }), null);
  assert.equal(changedAt({ firstSeenAt: now, lastChangedAt: now - 5 * 86400000, history: [{ at: now, initial: true }] }), now - 5 * 86400000);
  assert.equal(changedAt({ firstSeenAt: now - 9e6, lastChangedAt: now, history: [{ at: now - 9e6, initial: true }, { at: now, status: 'x' }] }), now);
});

test('可重投的稿件用新稿号重投后，不再算进行中', () => {
  const d = (s) => Date.parse(s);
  const items = {
    a: { platform: 'scholarone', manuscriptId: 'TII-26-1000', title: 'Graph Learning for Fault Diagnosis', status: 'Reject with the Option to Resubmit (19-Jun-2026)', submittedAt: d('2026-05-18'), decidedAt: d('2026-06-19') },
    b: { platform: 'scholarone', manuscriptId: 'TII-26-2000', title: 'Graph learning for fault diagnosis', status: 'Under Review', submittedAt: d('2026-07-20') },
    c: { platform: 'scholarone', manuscriptId: 'TII-26-3000.R1', title: 'Another Pending Manuscript Title', status: 'Reject with the Option to Resubmit (03-Nov-2026)', submittedAt: d('2026-09-24'), decidedAt: d('2026-11-03') },
    // 同一稿件的修改版本（.R1）不算重投
    e: { platform: 'scholarone', manuscriptId: 'TII-26-3000', title: 'Another Pending Manuscript Title', status: 'Minor Revision', submittedAt: d('2026-07-05'), decidedAt: d('2026-09-16') },
  };
  const list = prepareItems(items);
  const by = Object.fromEntries(list.map((i) => [i.manuscriptId, i]));
  assert.equal(by['TII-26-1000'].stage, 'resubmitted');
  assert.equal(by['TII-26-1000'].resubmittedAs, 'TII-26-2000');
  assert.equal(isActive(by['TII-26-1000']), false);
  assert.equal(by['TII-26-3000.R1'].stage, 'revision');
  assert.equal(isActive(by['TII-26-3000.R1']), true);
});

test('旧版不能隐藏最新修订版，跨刊同题或同号不合并', () => {
  const now = Date.now();
  const a = { platform: 'scholarone', manuscriptId: 'EX-001', venue: 'Journal A', title: 'A synthetic manuscript', status: 'Major revision', decidedAt: now };
  const b = { ...a, platform: 'rex', status: 'Under Review', manuscriptId: 'EX-001.R1' };
  const c = { ...b, venue: 'Journal B', submittedAt: now, manuscriptId: 'EX-002' };
  const d = { ...c, manuscriptId: 'EX-001' };
  const items = prepareItems({ a, b, c, d });
  assert.deepEqual(items.map((i) => i.key), ['a', 'b', 'c', 'd']);
  assert.equal(items[0].stage, 'revised'); // 修改稿 .R1 已经交了
  assert.equal(parseDate('2026-02-31'), null);
  assert.equal(fmtDate(9e15), '');
});

// ───────── 重投、改题重投、修改稿：同一篇工作的下一次投稿 ─────────
const D = 86400000;
const TII = 'IEEE Transactions on Industrial Informatics';
const T = 'Graph Learning for Industrial Fault Diagnosis';
const ago = (n) => Date.now() - n * D;
const s1 = (id, o = {}) => ({ platform: 'scholarone', site: 'tii-ieee', venue: TII, manuscriptId: id, title: T, ...o });
const rex = (id, o = {}) => ({ platform: 'rex', venue: 'IEEE TRANSACTIONS ON INDUSTRIAL INFORMATICS', manuscriptId: id, title: T, ...o });
const OLD = { status: 'Reject with the Option to Resubmit', submittedAt: ago(100), decidedAt: ago(40) };
const NEW = { status: 'Assigning Reviewers', submittedAt: ago(10) };
const byId = (items) => Object.fromEntries(prepareItems(items).map((i) => [i.key, i]));

test('ScholarOne 明确已重投，无新稿也结束，找到新稿时保留关联', () => {
  for (const decision of ['Revise and Resubmit', 'Reject & Resubmit']) {
    const status = decision + ' (03-Jun-2022) / a resubmission has been submitted';
    const o = s1('TII-22-101', { ...OLD, status });
    const n = s1('TII-22-102', NEW);
    const alone = byId({ o }).o;
    assert.equal(alone.stage, 'resubmitted');
    assert.ok(!isActive(alone));
    const linked = byId({ o, n }).o;
    assert.equal(linked.status, status);
    assert.deepEqual([linked.stage, linked.supersededBy, linked.resubmittedAs, linked.relation],
      ['resubmitted', 'n', n.manuscriptId, 'resubmission']);
    assert.equal(byId({ o: { ...o, unlinked: [n.manuscriptId] }, n }).o.supersededBy, undefined);
    assert.equal(stageOf(status.replace('a resubmission', 'a revision')), 'revised');
    assert.equal(stageOf(status.replace('a resubmission', 'no resubmission')), 'revision');
  }
});

test('同题重投忽略标点、空格和连字符，保留数字、编号、单字母和编程语言符号', () => {
  assert.equal(titleMatch('Multi-Agent', 'Multiagent'), 'same');
  const title = 'Multi-Agent Control: Case Studies';
  const other = 'Multiagent control, case-studies';
  assert.equal(titleMatch(title, other), 'same');
  const o = s1('TII-22-1', { ...OLD, title, status: 'Reject & Resubmit (03-Jun-2022) / a resubmission has been submitted' });
  const n = s1('TII-22-2', { ...NEW, title: other });
  assert.equal(byId({ o, n }).o.supersededBy, 'n');
  const short = { ...o, title: 'Multi-Agent' };
  const next = { ...n, title: 'Multiagent' };
  assert.equal(byId({ short, next }).short.supersededBy, 'next');
  assert.equal(byId({ short: { ...short, status: 'Under Review' }, next }).short.stage, 'reviewing');
  for (const [a, b] of [['2', '3'], ['1.2', '12'], ['II', 'III'], ['Part A', 'Part B'], ['Part One', 'Part Two'],
    ['Cohort A', 'Cohort B'], ['C', 'C++'], ['C++', 'C#'], ['Model+', 'Model'], ['Model#', 'Model']])
    assert.equal(titleMatch(T + ' ' + a, T + ' ' + b), null, a);
});

test('旧稿仍显示已投稿、编辑处理或审稿中时，同刊同题的后投新稿使旧稿退出进行中', () => {
  for (const make of [rex, s1]) {
    for (const status of ['Submitted', 'With Editor', 'Under Review']) {
      const o = make('TII-26-1000', { status, submittedAt: ago(60) });
      const n = make('TII-26-2000', NEW);
      const by = byId({ n, o });
      assert.equal(by.o.stage, 'resubmitted');
      assert.equal(by.o.relation, 'resubmission');
      assert.equal(by.o.supersededBy, 'n');
      assert.equal(by.o.resubmittedAs, n.manuscriptId);
      assert.equal(by.o.status, status);
      assert.equal(isActive(by.o), false);
      assert.equal(isActive(by.n), true);
    }
  }
});

test('同题重投后又修回两次，旧稿指向新稿初版；另有同题作品时不关联', () => {
  const revised = 'Minor Revision / a revision has been submitted';
  const b = s1('TII-26-2000', { status: revised, submittedAt: ago(30) });
  const r1 = s1('TII-26-2000.R1', { status: revised, submittedAt: ago(20) });
  const r2 = s1('TII-26-2000.R2', { status: 'Accept', submittedAt: ago(10) });
  const c = s1('TII-26-3000', { status: 'Under Review', submittedAt: ago(5) });
  for (const old of [OLD, { status: 'Under Review', submittedAt: ago(100) }]) {
    const a = s1('TII-26-1000', old);
    const by = byId({ a, r2, r1, b });
    assert.equal(by.a.stage, 'resubmitted');
    assert.equal(by.a.relation, 'resubmission');
    assert.equal(by.a.supersededBy, 'b');
    assert.equal(by.a.resubmittedAs, b.manuscriptId);
    assert.deepEqual([by.b.stage, by.r1.stage, by.r2.stage], ['revised', 'revised', 'accepted']);
    assert.equal(isActive(by.a), false);

    const competing = byId({ a, r2, r1, b, c });
    assert.equal(competing.a.stage, stageOf(a.status));
    assert.equal(competing.a.supersededBy, undefined);
  }
});

test('审稿中的旧稿不关联更早投稿、改题、跨刊、同号修改稿或已排除的记录', () => {
  const o = rex('TII-26-1000', { status: 'Under Review', submittedAt: ago(60) });
  const n = rex('TII-26-2000', NEW);
  for (const other of [
    { ...n, submittedAt: ago(90) },
    { ...n, title: T + ' and Prognosis' },
    { ...n, venue: 'Journal of Examples' },
    { ...n, manuscriptId: o.manuscriptId + '.R1' },
  ]) assert.equal(byId({ o, n: other }).o.stage, 'reviewing');
  assert.equal(byId({ o: { ...o, unlinked: [n.manuscriptId] }, n }).o.stage, 'reviewing');
  assert.equal(byId({ o: { ...o, status: 'Rejected' }, n }).o.stage, 'rejected');
});

test('审稿中的旧稿有两个同题候选时，即使后两篇能串成连续重投也不关联旧稿', () => {
  const by = byId({
    a: rex('TII-26-1000', { status: 'Under Review', submittedAt: ago(150) }),
    b: rex('TII-26-2000', OLD),
    c: rex('TII-26-3000', NEW),
  });
  assert.equal(by.a.stage, 'reviewing');
  assert.equal(by.a.supersededBy, undefined);
  assert.equal(by.b.supersededBy, 'c');
});

test('TII：新稿同时来自 IEEE Author Portal 和 ScholarOne，旧稿仍认成已重投，只剩一篇进行中', () => {
  const by = byId({
    'scholarone:tii-ieee:TII-26-1000': s1('TII-26-1000', OLD),
    'rex:TII-26-1000': rex('TII-26-1000', OLD),
    'scholarone:tii-ieee:TII-26-2000': s1('TII-26-2000', NEW),
    'rex:TII-26-2000': rex('TII-26-2000', NEW),
  });
  assert.deepEqual(Object.keys(by).sort(), ['scholarone:tii-ieee:TII-26-1000', 'scholarone:tii-ieee:TII-26-2000']);
  const old = by['scholarone:tii-ieee:TII-26-1000'];
  assert.equal(old.stage, 'resubmitted');
  assert.equal(old.resubmittedAs, 'TII-26-2000');
  assert.equal(old.status, 'Reject with the Option to Resubmit'); // 原始状态不改
  assert.equal(Object.values(by).filter(isActive).length, 1);
});

test('旧稿只在 Author Portal、新稿只在 ScholarOne（期刊名写法不同），按稿号前缀认同刊', () => {
  const by = byId({ 'rex:TII-26-1000': rex('TII-26-1000', OLD), 'scholarone:tii-ieee:TII-26-2000': s1('TII-26-2000', { ...NEW, venue: 'tii-ieee' }) });
  assert.equal(by['rex:TII-26-1000'].stage, 'resubmitted');
});

test('ScholarOne 的新稿缺投稿日期时，从 Author Portal 的同一条补上', () => {
  const by = byId({
    o: s1('TII-26-1000', OLD),
    'scholarone:tii-ieee:TII-26-2000': s1('TII-26-2000', { status: 'Under Review' }),
    'rex:TII-26-2000': rex('TII-26-2000', NEW),
  });
  assert.equal(by.o.stage, 'resubmitted');
  assert.equal(by['scholarone:tii-ieee:TII-26-2000'].submittedAt, NEW.submittedAt);
});

test('同刊改题重投：小改认作重投，换了实词、编号或 Part 不认', () => {
  const run = (title) => byId({ o: s1('TII-26-1000', OLD), n: s1('TII-26-2000', { ...NEW, title }) }).o.stage;
  assert.equal(run('Graph Learning for Industrial Fault Diagnosis and Prognosis'), 'resubmitted');
  assert.equal(run('graph-learning for industrial fault diagnosis'), 'resubmitted');
  assert.equal(run('Contrastive Learning for Industrial Anomaly Detection'), 'revision');
  assert.equal(run('Graph Learning for Industrial Fault Diagnosis, Part II'), 'revision');
  assert.equal(run('Graph Learning for Industrial Fault Diagnosis 2'), 'revision');
  const greek = (t) => byId({ o: s1('TII-26-1000', { ...OLD, title: `Robust α estimation for ${T}` }), n: s1('TII-26-2000', { ...NEW, title: `Robust β estimation for ${T}` }) }).o.stage;
  assert.equal(greek(), 'revision');
});

test('跨期刊同题不自动关联；只有出版社名的不算同刊', () => {
  const cross = byId({ o: s1('TII-26-1000', OLD), n: { platform: 'elsevier', venue: 'Journal of Process Control', manuscriptId: 'JPROCONT-D-26-1', title: T, ...NEW } });
  assert.equal(cross.o.stage, 'revision');
  const w = (id, venue, o) => ({ platform: 'wiley', venue, manuscriptId: id, title: T, ...o });
  assert.equal(byId({ o: w('advs.1', 'Wiley', OLD), n: w('adma.2', 'Wiley', NEW) }).o.stage, 'revision');
  assert.equal(byId({ o: w('advs.1', 'Advanced Science', OLD), n: w('advs.2', 'Advanced Science', NEW) }).o.stage, 'resubmitted');
});

test('Research Square 平台名和 rs 前缀不能把同题预印本当作同刊重投', () => {
  const article = (id, venue, dates) => ({ platform: 'researchsquare', venue, manuscriptId: 'rs-' + id, title: T, ...dates });
  const stage = (a, b) => byId({
    o: article(1, a, { ...OLD, status: 'Major revision' }),
    n: article(2, b, { ...NEW, status: 'Posted' }),
  }).o.stage;
  assert.equal(stage('Research Square', 'Research Square'), 'revision');
  assert.equal(stage('Journal of Examples', 'Research Square'), 'revision');
  assert.equal(stage('Research Square', 'Journal of Examples'), 'revision');
  assert.equal(stage('Journal of Examples', 'Journal of Examples'), 'resubmitted');
});

test('新稿投在决定之前、或是同时导入分不清先后的，不关联', () => {
  assert.equal(byId({ o: s1('TII-26-1000', OLD), n: s1('TII-26-2000', { ...NEW, submittedAt: ago(60) }) }).o.stage, 'revision');
  const now = Date.now();
  const snapp = (id, o) => ({ platform: 'snapp', venue: 'Scientific Reports', manuscriptId: '', title: T, firstSeenAt: now, ...o });
  assert.equal(byId({ 'snapp:a': snapp('', { status: 'Major Revision' }), 'snapp:b': snapp('', { status: 'Under Review' }) })['snapp:a'].stage, 'revision');
  // 新稿是之后才出现的：认作重投
  assert.equal(byId({ 'snapp:a': snapp('', { status: 'Major Revision', firstSeenAt: now - 20 * D }), 'snapp:b': snapp('', { status: 'Under Review', firstSeenAt: now - 2 * D }) })['snapp:a'].stage, 'resubmitted');
});

test('连续重投 A→B→C：A 指向 B，B 指向 C，只有 C 进行中', () => {
  const by = byId({
    a: s1('TII-26-1000', { ...OLD, submittedAt: ago(200), decidedAt: ago(150) }),
    b: s1('TII-26-2000', { ...OLD, submittedAt: ago(140), decidedAt: ago(40) }),
    c: s1('TII-26-3000', NEW),
  });
  assert.equal(by.a.resubmittedAs, 'TII-26-2000');
  assert.equal(by.b.resubmittedAs, 'TII-26-3000');
  assert.deepEqual(Object.values(by).filter(isActive).map((i) => i.key), ['c']);
});

test('修改稿 .R1 交了以后，旧版本的"需修改"不再算进行中；拒稿等终态不改', () => {
  const by = byId({ a: s1('TII-26-1000', { status: 'Major Revision', decidedAt: ago(30) }), b: s1('TII-26-1000.R1', { status: 'Under Review', submittedAt: ago(5) }) });
  assert.equal(by.a.stage, 'revised');
  assert.equal(by.a.relation, 'revision');
  // 修改稿只在 Author Portal 出现，旧版本在 ScholarOne
  assert.equal(byId({ a: s1('TII-26-1000', { status: 'Major Revision', decidedAt: ago(30) }), b: rex('TII-26-1000.R1', { status: 'Under Review', submittedAt: ago(5) }) }).a.stage, 'revised');
  const hard = byId({ a: s1('TII-26-1000', { ...OLD, status: 'Reject' }), b: s1('TII-26-2000', NEW) });
  assert.equal(hard.a.stage, 'rejected');
  assert.equal(hard.a.supersededBy, undefined);
});

test('点过「不是同一篇」：不再关联，记在另一来源的记录上也算', () => {
  const items = { o: s1('TII-26-1000', { ...OLD, unlinked: ['TII-26-2000'] }), n: s1('TII-26-2000', NEW) };
  assert.equal(byId(items).o.stage, 'revision');
  const viaTwin = byId({ 'scholarone:x:TII-26-1000': s1('TII-26-1000', OLD), 'rex:TII-26-1000': rex('TII-26-1000', { ...OLD, unlinked: ['TII-26-2000'] }), n: s1('TII-26-2000', NEW) });
  assert.equal(viaTwin['scholarone:x:TII-26-1000'].stage, 'revision');
});

test('行为变更：转为需修改超过 90 天仍算进行中', () => {
  const [it] = prepareItems({ a: { platform: 'mdpi', venue: 'Sensors', manuscriptId: 'sensors-1', status: 'Major Revision', history: [{ at: ago(120), status: 'Under Review', initial: true }, { at: ago(95), status: 'Major Revision', from: 'Under Review' }] } });
  assert.equal(isActive(it), true);
  const [fresh] = prepareItems({ a: { platform: 'mdpi', venue: 'Sensors', manuscriptId: 'sensors-1', status: 'Major Revision', history: [{ at: ago(10), status: 'Major Revision', initial: true }] } });
  assert.equal(isActive(fresh), true);
});

test('会诊反例：不同站点或不同期刊名，稿号前缀相同也不关联；修改稿也要同刊', () => {
  const A = { platform: 'scholarone', site: 'ja', venue: 'Journal A', manuscriptId: 'EX-1', title: T, status: 'Major Revision', submittedAt: ago(60), decidedAt: ago(10) };
  const B = { ...A, manuscriptId: 'EX-2', status: 'Under Review', submittedAt: ago(5), decidedAt: null };
  assert.equal(byId({ a: A, b: { ...B, venue: 'Journal B', site: 'jb' } }).a.stage, 'revision');
  const r = { ...A, platform: 'rex', site: undefined };
  assert.equal(byId({ a: r, b: { ...B, platform: 'rex', site: undefined, venue: 'Journal B', manuscriptId: 'EX-1.R1', title: 'A Completely Different Manuscript' } }).a.stage, 'revision');
  assert.equal(byId({ a: A, b: B }).a.stage, 'resubmitted');
});

test('会诊反例：决定前投的、已知投稿日期早于决定的，不关联；旧稿缺投稿日期但决定日期已知时照常关联', () => {
  const A = { platform: 'scholarone', site: 'ja', venue: 'Journal A', manuscriptId: 'EX-1', title: T, status: 'Major Revision', submittedAt: ago(60), decidedAt: ago(10) };
  const B = { ...A, manuscriptId: 'EX-2', status: 'Under Review', submittedAt: ago(5), decidedAt: null };
  assert.equal(byId({ a: A, b: { ...B, submittedAt: A.decidedAt - D } }).a.stage, 'revision');
  assert.equal(byId({ a: { ...A, submittedAt: null, firstSeenAt: ago(20) }, b: { ...B, submittedAt: ago(40), firstSeenAt: ago(2) } }).a.stage, 'revision');
  assert.equal(byId({ a: { ...A, submittedAt: null }, b: B }).a.stage, 'resubmitted');
  // 同一天作出决定、当天重投
  assert.equal(byId({ a: A, b: { ...B, submittedAt: A.decidedAt } }).a.stage, 'resubmitted');

  const a = { ...A, platform: 'frontiers', status: 'inInteractiveReview', decidedAt: null,
    history: [{ at: A.decidedAt, from: 'inIndependentReview', status: 'inInteractiveReview' }] };
  const b = { ...B, platform: 'frontiers', status: 'submitted' };
  assert.equal(byId({ a, b: { ...b, submittedAt: ago(16) } }).a.stage, 'revision');
  assert.equal(byId({ a, b }).a.supersededBy, 'b');
});

test('会诊反例：多轮修改按最近一轮算，刚收到第二轮意见的仍是进行中', () => {
  const [it] = prepareItems({ a: { platform: 'mdpi', venue: 'Sensors', manuscriptId: 'sensors-1', title: T, status: 'Major Revision', submittedAt: ago(180), history: [
    { at: ago(180), status: 'Under Review', initial: true },
    { at: ago(120), status: 'Major Revision', from: 'Under Review' },
    { at: ago(70), status: 'Under Review', from: 'Major Revision' },
    { at: ago(2), status: 'Major Revision', from: 'Under Review' },
  ] } });
  assert.equal(isActive(it), true);
});

test('会诊反例：标题差一个编号字母、词序相反、类型异常，都不算同一篇', () => {
  const A = { platform: 'scholarone', site: 'ja', venue: 'Journal A', manuscriptId: 'EX-1', title: T, status: 'Major Revision', submittedAt: ago(60), decidedAt: ago(10) };
  const B = { ...A, manuscriptId: 'EX-2', status: 'Under Review', submittedAt: ago(5), decidedAt: null };
  assert.equal(byId({ a: { ...A, title: `${T} Part A` }, b: { ...B, title: `${T} Part` } }).a.stage, 'revision');
  assert.equal(byId({ a: { ...A, title: 'Transfer Learning from Images to Text Domains' }, b: { ...B, title: 'Transfer Learning from Text to Images Domains' } }).a.stage, 'revision');
  assert.equal(byId({ a: { ...A, title: {} }, b: { ...B, title: {} } }).a.stage, 'revision');
});

test('修改历史格式异常且缺少决定日期时，按投稿日期关联同刊同题的新稿', () => {
  const A = { platform: 'scholarone', site: 'ja', venue: 'Journal A', manuscriptId: 'EX-1', title: T, status: 'Major Revision', submittedAt: ago(60), decidedAt: ago(10) };
  const B = { ...A, manuscriptId: 'EX-2', status: 'Under Review', submittedAt: ago(5), decidedAt: null };
  for (const history of [{}, [null]]) {
    const { a, b } = byId({ a: { ...A, decidedAt: null, history }, b: B });
    assert.equal(a.stage, 'resubmitted');
    assert.equal(a.supersededBy, 'b');
    assert.equal(b.stage, 'reviewing');
  }
});

test('会诊反例：同一档有两篇都在审、分不清哪篇是重投时，旧稿照常显示', () => {
  const A = { platform: 'scholarone', site: 'ja', venue: 'Journal A', manuscriptId: 'EX-1', title: T, status: 'Major Revision', submittedAt: ago(60), decidedAt: ago(10) };
  const B = { ...A, manuscriptId: 'EX-2', status: 'Under Review', submittedAt: ago(5), decidedAt: null };
  assert.equal(byId({ a: A, b: B, c: { ...B, manuscriptId: 'EX-3', submittedAt: ago(3) } }).a.stage, 'revision');
});

test('会诊二轮：IEEE 两个来源期刊名不同不算同刊；冠词 A 不算编号但 Part A 算；说过不是同一篇的不算连续重投；当天决定当天重投', () => {
  const A = { platform: 'scholarone', site: 'ja', venue: 'Journal A', manuscriptId: 'EX-1', title: 'Graph Learning Framework for Industrial Fault Diagnosis', status: 'Major Revision', submittedAt: ago(60), decidedAt: ago(10) };
  const B = { ...A, manuscriptId: 'EX-2', status: 'Under Review', submittedAt: ago(5), decidedAt: null };
  assert.equal(byId({ a: A, b: { ...B, platform: 'rex', site: null, venue: 'Journal B' } }).a.stage, 'revision');
  assert.equal(byId({ a: A, b: { ...B, platform: 'rex', site: null, venue: 'Journal B', manuscriptId: 'EX-1.R1', title: 'Other' } }).a.stage, 'revision');
  assert.equal(byId({ a: { ...A, title: `A ${A.title} Part A` }, b: { ...B, title: `A ${A.title} Part` } }).a.stage, 'revision');
  assert.equal(byId({ a: A, b: { ...B, title: `A ${A.title}` } }).a.stage, 'resubmitted');
  assert.equal(byId({ a: A, b: { ...B, status: 'Major Revision', decidedAt: ago(3), unlinked: ['EX-3'] }, c: { ...B, manuscriptId: 'EX-3', submittedAt: ago(2) } }).a.stage, 'revision');
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const t = day.getTime() - 5 * D;
  assert.equal(byId({ a: { ...A, decidedAt: null, history: [{ at: t + 10 * 3600000, status: 'Major Revision', from: 'Under Review' }] }, b: { ...B, submittedAt: t } }).a.stage, 'resubmitted');
  assert.equal(byId({ a: { ...A, submittedAt: null, decidedAt: null, firstSeenAt: ago(20) }, b: { ...B, firstSeenAt: ago(2) } }).a.stage, 'resubmitted');
  const [bad] = prepareItems({ a: { ...A, decidedAt: null, history: [null, 3] } });
  assert.deepEqual(bad.history, []);
});

test('会诊三轮：Cohort A 的 A 是编号；决定前就出现过的、旧稿首次出现之前投的，不算重投', () => {
  const H = 3600000;
  const t = new Date(2026, 10, 10).getTime();
  const A = { platform: 'scholarone', venue: 'Journal A', manuscriptId: 'EX-1', title: 'Graph Learning Framework for Industrial Fault Diagnosis', status: 'Major Revision', submittedAt: t - 720 * H, decidedAt: t + 10 * H };
  const B = { ...A, manuscriptId: 'EX-2', status: 'Under Review', submittedAt: t + 24 * H, decidedAt: null };
  assert.equal(byId({ a: { ...A, title: `${A.title} Cohort A` }, b: { ...B, title: `${B.title} Cohort` } }).a.stage, 'revision');
  assert.equal(byId({ a: A, b: { ...B, submittedAt: t, firstSeenAt: t + 8 * H } }).a.stage, 'revision');
  assert.equal(byId({ a: { ...A, submittedAt: null, decidedAt: null, firstSeenAt: t, history: [{ initial: true, status: A.status, at: t }] }, b: { ...B, submittedAt: t - 2400 * H, firstSeenAt: t + 48 * H } }).a.stage, 'revision');
  assert.equal(byId({ a: A, b: B }).a.stage, 'resubmitted');
});

test('刚装扩展时新旧两篇同时出现（首次出现时间相同）：照常认作重投', () => {
  const now = Date.now();
  const by = byId({ o: s1('TII-26-1000', { ...OLD, firstSeenAt: now }), n: s1('TII-26-2000', { ...NEW, firstSeenAt: now }) });
  assert.equal(by.o.stage, 'resubmitted');
});

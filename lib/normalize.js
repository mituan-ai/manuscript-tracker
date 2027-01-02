// 把各平台的原始状态归到统一阶段，并解析各种日期格式。

import { L } from './i18n.js';
import { journalXSite } from './journalx.js';
import { qinyunPage } from './qinyun.js';
import { ojsPage } from './ojs.js';
import { ameJournal, ivyspringJournal } from './hosts.js';
import { emDisplayNumber, emPairs, isElsevierTrack, isEmItem, isSubmitWeb, manuscriptIdOf } from './em-match.js';
import { snLinkPairs } from './snlink.js';

// label 是 getter：每次读取时按当前界面语言取
const stage = (zh, en, rest) => Object.defineProperty(rest, 'label', { get: () => L(zh, en), enumerable: true });

// 阶段色偏灰、偏沉（学术纸张主题），界面上再按亮暗主题和底色混合（ui/style.css 的 .stage）
export const STAGES = {
  submitted: stage('已投稿', 'Submitted', { order: 1, color: '#6b7280' }),
  editor: stage('编辑处理', 'With editor', { order: 2, color: '#3f7f8c' }),
  reviewing: stage('审稿中', 'In review', { order: 3, color: '#3b6ea5' }),
  deciding: stage('待决定', 'Awaiting decision', { order: 4, color: '#6e5a9a' }),
  revision: stage('需修改', 'Revision', { order: 5, color: '#b7791f' }),
  revised: stage('已修回', 'Revised', { order: 6, color: '#8a8f98', final: true }),
  resubmitted: stage('已重投', 'Resubmitted', { order: 6, color: '#8a8f98', final: true }),
  accepted: stage('接收', 'Accepted', { order: 7, color: '#2f7d5b', final: true }),
  rejected: stage('拒稿', 'Rejected', { order: 8, color: '#a94442', final: true }),
  withdrawn: stage('已撤回', 'Withdrawn', { order: 9, color: '#9a9a9a', final: true }),
  transferred: stage('已转投', 'Transferred', { order: 9, color: '#9a9a9a', final: true }),
  expired: stage('已结束', 'Ended', { order: 9, color: '#9a9a9a', final: true }),
  unknown: stage('其他', 'Other', { order: 10, color: '#9a9a9a' }),
};

// 按顺序匹配，第一个命中的算数。前面是各平台实测过的状态，后面补了 Editorial Manager、eJournalPress、
// MDPI、OJS 和中文期刊系统里常见的说法（通用识别用，未逐一实测）。
const RULES = [
  // 腾云“退改”要求作者上传修改稿。“外审专家审回”未说明全部审毕，沿用下方外审规则。
  ['revision', /^(退改|待修改)$/],
  ['editor', /^等待责编处理$/],
  // 作者已交回修改稿，仍在同一条投稿记录上追踪。
  ['submitted', /^作者修回$/],
  // ScholarOne 旧版本：已经交了修改稿，新版本（.R1、.R2）另起一行跟踪
  ['revised', /a revision has been submitted|已提交修改稿/i],
  ['resubmitted', /(?:^|\/\s*)a resubmission has been submitted\.?$/i],
  // 已经换新稿重投的旧记录，区别于允许重投和新稿的 Submitted。
  ['resubmitted', /^resubmitted as (?:a )?new submission\.?$/i],
  // ScholarOne 把过期提示附在原修改决定之后，先于 Revise and Resubmit 判断。
  ['expired', /\brevision option expired\b/i],
  ['expired', /^completed$/i],
  ['expired', /^submission deleted$/i],
  // ACS：接受转投邀请不等于录用。收到修回稿或重投稿仍属在投，沿用下方 received 规则。
  ['transferred', /^transfer offer accepted\.?$/i],
  ['expired', /^(?:revision|resubmission) offer expired\.?$/i],
  ['revision', /^awaiting (?:corrected revision|(?:corrected )?resubmission)\.?$/i],
  ['revision', /^(?:revision incomplete|submission returned to author)$/i],
  ['transferred', /^author agrees to transfer$/i],
  ['transferred', /^submission transferred$/i],
  // PaperCept 手册图 3、IEEE Access 和 MDPI：先排除否定措辞，再匹配明确的重投邀请。
  ['rejected', /\b(?:return(?:ed)?|reject(?:ed)?)\b.{0,60}\b(?:do not (?:encourage )?resubmi(?:t|ssion)|(?:without (?:the )?|no )(?:option|opportunity|invitation) to (?:revise|resubmit)|decline resubmission|resubmission (?:is )?not (?:permitted|allowed|encouraged)|(?:may not|cannot|must not) be resubmitted)\b/i],
  ['revision', /^provisionally rejected$/i],
  ['revision', /\b(?:return(?:ed)?|reject(?:ed)?)\b.{0,60}\b(?:may be resubmitted|updates required before resubmission|please resubmit|encourage resubmi(?:t|ssion)|(?:option|opportunity|invitation) to resubmit|resubmission (?:is )?(?:permitted|allowed|encouraged))\b/i],
  ['revision', /^reject(?:ed)?(?: and | & | - |\/| )resubmit\b/i],
  ['revision', /\breturn(?:ed)?\b.{0,60}\b(?:for clarification|for corrections?|for (?:(?:minor|major) )?revisions?|missing (?:information|files?|documents?|author response|paper id))\b/i],
  // IEEE TPEL 明确允许不作修改，普通 Accept with minor revisions 仍需修改。
  ['accepted', /^accept with minor revisions? or without change(?: \(\d{1,2}-[a-z]{3}-\d{4}\))?\.?$/i],
  ['revision', /revise and resubmit|(major|minor) revisions?|revisions? (required|requested|needed)|(awaiting|pending) revision|^in revision$|sent back to author|\brevise\b|需修改|修改后|退修|返修/i],
  // 审稿人接受、拒绝审稿邀请（APS 事件流、通用识别里会出现）：还在审稿，不是录用或拒稿
  ['reviewing', /(reviewer|referee|invitation)s?\b.{0,20}\b(accept|agree|declin|reject)|(accepted|agreed|declined|rejected).{0,20}(invitation|to review)|accepted for (peer )?review|(审稿人|专家).{0,6}(接受|同意|拒绝)|(接受|拒绝)审稿邀请|同意审稿/i],
  ['submitted', /not yet sent (?:out )?for (?:peer )?review/i],
  ['unknown', /not yet accepted/i],
  // 只认独立的否定决定（可带 ScholarOne 日期），先于通用的 accept 匹配。
  ['rejected', /^(?:(?:do )?not accept|cannot be accepted|unable to accept)(?: \(\d{1,2}-[a-z]{3}-\d{4}\))?\.?$/i],
  ['rejected', /not (been )?accepted|不录用|未(?:被)?录用|不接受|未接受|未被接受/i],
  // 只认完整的出版环节状态，避免把尚未转交出版商的提示算作接收。
  ['accepted', /^(?:forwarded to (?:the )?publisher|we(?:['’]ve| have) sent your (?:submission|manuscript) to production|pending english|english correction done|author proofreading|website online)\.?$/i],
  ['accepted', /\baccept|录用|已接收|接受|in production|production completed|copyedit|in press|sent to production|\bpublished\b|english editing|pending (payment|production)|已发表|已出版|待出版|已见刊/i],
  ['rejected', /\breject|\bdeclined?\b|拒稿|退稿/i],
  ['withdrawn', /withdraw|撤稿|撤回/i],
  // 会议录用形式。只认独立的决定或带年份的会议结果，避免把投稿方向、待决定的海报等判成已接收。
  ['accepted', /^(?:poster|oral|spotlight)$|^(?!.*\b(?:submitted|pending|awaiting|under review|not)\b).+\b(?:19|20)\d{2}\b.*\s(?:poster|oral|spotlight)$/i],
  // Springer Nature：建议转投时本刊已拒稿，完成转投后才算已转投。
  ['rejected', /^to transfer *[-–—] *action needed\.?$/i],
  ['rejected', /^recommended for transfer: (?:the corresponding author needs|you need) to choose another journal\.?$/i],
  ['transferred', /\btransfer(?:red)? (?:completed?|done)\b|已转投/i],
  ['editor', /^you have an editor assessing your submission\.?$/i],
  ['editor', /^with eic$/i],
  ['editor', /^awaiting (?:assignment|referee (?:assignment|selection))$/i],
  // Automatica 等期刊的未送审退稿。只认完整决定，避免把审稿人事件或附带补件要求的文字判为终态。
  ['rejected', /^(?:(?:manuscript|paper|submission) )?return(?:ed)?(?: to (?:the )?authors?)? without (?:(?:(?:further|external) )?(?:peer[ -])?review|evaluation|refereeing|being sent (?:to reviewers|(?:out )?for (?:peer[ -])?review))(?: (?:[-–—] out of scope|\(out of scope\)))?(?: \(\d{1,2}-[a-z]{3}-\d{4}\))?\.?$/i],
  // Inderscience 状态说明中，Final Review 是编辑做决定，质量检查、排版和校样都在接收之后。
  // 只匹配完整状态，避免覆盖带有其他说明的审稿或出版进度。
  ['revision', /^(?:author revising|query with author)$/i],
  ['deciding', /^final review$/i],
  ['accepted', /^(?:quality assurance|QA completed for AFV|admitted into production|assigned to typesetter|typesetter to author for (?:first|final) proof|author to typesetter (?:for amends|- proof approved)|entering publication schedule|authorised for publishing|complete for publication|article is available online)$/i],
  ['deciding', /required reviews? complete|(?<!\d )reviews? complete|all (reviewer |referee )?reports received|^reviews? completed?$|awaiting .*(decision|recommendation)|decision in (process|progress)|pending (editor'?s? )?decision|(under|pending) editor'?s? decision|decision pending|make decision|待决定|终审/i],
  ['editor', /(ae|editor|eic|ade|\b[ds]e)\s+assignment|with (the )?(associate )?editor|(editor|ae|eic) (invited|assigned)|assigned to (an? )?editor|in eic office|awaiting (ae|eic|editor)|under (editorial )?consideration|editorial (assessment|check|review|assignment)|pre-?check|pending check|编辑|初审|^收稿审查$/i],
  ['reviewing', /review|awaiting referee reports|审稿|评审|审查中|外审|复审|送审/i],
  ['submitted', /submitted|received|admin|checklist|initial|technical check|quality check|screening|已收到|初稿|已投稿|待审/i],
];

// aliases 找不到时继续用通用规则。exact 只认平台给出的完整枚举。
const asIs = status => status;
const lower = status => String(status).trim().toLowerCase();
const compact = status => lower(status).replace(/\s+/g, ' ');
const aliases = (stages, key = compact) => ({ stages, key });
const exact = (stages, key = compact) => ({ stages, key, exact: true });

// Springer 的 Transfer pending 含义不明，只有 Elsevier 确认本刊已拒。
const elsevierStages = aliases({ 'transfer pending': 'rejected' });

// Dove 的分组来自 data-submission_stage，认不出完整状态码时才用分组。
export const DOVE_SECTIONS = {
  in_progress: 'submitted', peer_review: 'reviewing', revision: 'revision',
  invoicing: 'accepted', production: 'accepted', published: 'accepted', rejected: 'rejected',
};

// https://www.dovepress.com/author-guidelines/submission-status
// 只从状态字段取完整码。1e、1ec、1ee 含义不同，6bx 已交回校样，不能按 6b 处理。
export function doveCode(status) {
  const s = lower(status);
  return /^(?:code\s*:\s*)?(\d[a-z]+(?:_\d+)?)(?=$|\s|[:–—])/.exec(s)?.[1] ||
    /(?:^|\s)\((\d[a-z]+(?:_\d+)?)\)(?:$|\s)/.exec(s)?.[1];
}

// 这四个文件夹优先于流程节点。恢复备份时也要保留。
export const SCICLOUD_SECTIONS = {
  未提交修改稿: 'revision', 待提交修改稿: 'revision', 已录用稿件: 'accepted', 已驳回稿件: 'withdrawn',
};

// ProPub 的作者端显示文字可能和编辑端标签不同。优先用流程枚举，合著列表可只给文字。
// Resubmission 仍跟踪当前稿。完成某轮决定不等于录用，APC 确认也不代表已接收。
export const IMR_STAGES = {
  SUBMITTED: 'submitted', RESUBMISSION: 'submitted', ASSIGNED: 'editor', PENDING_APC_CONFIRM: 'editor',
  INIT_DECISION_DONE: 'editor', PENDING_PRE_CHECK: 'editor', REVIEW_PRE_CHECK: 'editor', PASS_PRE_CHECK: 'editor',
  PEER_REVIEW: 'reviewing', REVISED_REVIEW: 'reviewing',
  REVISION_REQUESTED: 'revision', PENDING_MINOR_REVISION: 'revision', PENDING_MAJOR_REVISION: 'revision', REJECT_RESUBMIT: 'revision',
  PENDING_FIRST_DECISION: 'deciding', FIRST_DECISION_DONE: 'deciding', PENDING_FINAL_DECISION: 'deciding', FINAL_DECISION_DONE: 'deciding',
  ACCEPTED: 'accepted', REJECT: 'rejected', WITHDRAW: 'withdrawn',
};

// IEEE EDS / IES 初审录用后作者还需提交终稿，只有终稿通过才算结束。终稿核验沿用 finalValidation 的阶段。
const confcommStages = exact({
  'initial submitted': 'submitted', 'under review': 'reviewing', 'initial approved': 'revision', 'initial rejected': 'rejected',
  'final submitted': 'submitted', validating: 'deciding', 'final approved': 'accepted', 'final rejected': 'rejected', withdrawn: 'withdrawn',
}, status => lower(status).replaceAll('_', ' '));

// 只在这里登记平台枚举和有歧义的状态，其余交给通用规则。
const PLATFORM_STAGES = {
  // SuSy 的 Pending review 尚在预检，其他状态仍沿用通用归类。
  mdpi: aliases({ 'pending review': 'submitted', 'under review': 'reviewing' }, lower),
  imrpress: aliases({
    ...IMR_STAGES, INITIAL_SCREENING_PASSED: 'editor', PRE_CHECK_DONE: 'editor', PRE_CHECK_PASSED: 'editor',
    PENDING_REVISION: 'revision', REVISED_VERSION_REVIEW: 'reviewing', REJECT_AND_RESUBMIT: 'revision',
  }, (status, section) => Object.hasOwn(IMR_STAGES, section) ? section : compact(status).toUpperCase().replace(/[ -]/g, '_')),
  // Research Square 的 Posted / Published 不能证明期刊接收，收到一份评审也不能证明已收齐。
  researchsquare: exact({
    'qa/qc check': 'submitted', submitted: 'submitted', 'submission checks complete': 'submitted',
    'editor assigned': 'editor', 'editor invited': 'editor', 'out for review': 'reviewing',
    'reviewers agreed': 'reviewing', 'reviewers invited': 'reviewing', 'reviews received': 'reviewing',
    accepted: 'accepted', 'minor revision': 'revision', 'major revision': 'revision',
    'revise before sending to peer reviewers': 'revision', 'reject and transfer': 'rejected',
    'reject before sending to peer reviewers': 'rejected', 'reject after review': 'rejected',
    'reject after review and invite resubmission': 'rejected',
  }, status => {
    const [label, progress] = compact(status).split(' · ');
    const latest = progress || label;
    if (latest.startsWith('editorial decision: ')) return latest.slice('editorial decision: '.length);
    if (/^(?:accepted|minor revision|major revision|revise |reject )/.test(label)) return label;
    if (latest.startsWith('submitted to ')) return 'submitted';
    if (/^review #\d+ received$/.test(latest)) return 'reviews received';
    if (/^reviewer #\d+ agreed$/.test(latest)) return 'reviewers agreed';
    if (/^\d+ reviewer\(s\) invited$/.test(latest)) return 'reviewers invited';
    return latest;
  }),
  // EDAS 的 active 只说明稿件有效，不能据此判断已送审。
  edas: aliases({ active: 'submitted' }),
  // Inactive 下的撤回、拒稿和修改沿用子状态。作者拒绝出版邀请或邀请过期，只能确认这次投稿已结束。
  scholastica: aliases({
    'inactive · publication offer declined': 'expired', 'inactive · publication offer expired': 'expired',
  }),
  ijs: aliases({ 'in processing': 'submitted', 'online first': 'accepted' }, lower),
  // JCI #140 用户反馈为编委会评估，公开帖的 external peer review 才明确已外审。
  jci: exact({
    'under consideration by editorial board': 'editor', 'in external peer review': 'reviewing',
  }, lower),
  // #160 的 valid 旁只有 Received on，能确认已收稿，不能推断已送审。
  ivyspring: exact({
    valid: 'submitted', received: 'submitted', submitted: 'submitted', 'under review': 'reviewing',
    'revision requested': 'revision', accepted: 'accepted', published: 'accepted', rejected: 'rejected', withdrawn: 'withdrawn',
  }, lower),
  // ICASSP 2020 打印件的 PENDING 只表示还没有结果，是否在审另看 Technical Committee Review。
  // ICASSP 2027 Paper Kit 提及录用、拒稿和撤稿，未见最终决定的完整枚举。
  cmsworkshops: exact({
    pending: 'submitted', submitted: 'submitted', 'under review': 'reviewing', accepted: 'accepted', rejected: 'rejected', withdrawn: 'withdrawn',
  }),
  // IEICE 作者须知 §7.2：有条件接收还要提交修订稿。只匹配稿件级状态。
  // https://www.ieice.org/eng/shiori/page2_iss.html
  ieice: exact({
    'receipt of the manuscript': 'submitted', submitted: 'submitted',
    'under 1st evaluation': 'reviewing', 'review is underway': 'reviewing', 'under review': 'reviewing',
    'the 1st review reports have been completed': 'deciding', 'review completed': 'deciding',
    'conditional acceptance': 'revision', 'conditionally accepted': 'revision',
    acceptance: 'accepted', accepted: 'accepted', rejection: 'rejected', rejected: 'rejected', withdrawn: 'withdrawn',
  }),
  eds: confcommStages, ies: confcommStages,
  // PeerJ 的公开审稿记录区分大小修、接收和拒稿。列表页只认完整标签。
  // https://peerj.com/articles/11999.pdf#page=8
  peerj: exact({
    submitted: 'submitted', 'with editor': 'editor', 'with academic editor': 'editor',
    'under review': 'reviewing', 'in review': 'reviewing', 'under peer review': 'reviewing', 'awaiting decision': 'deciding',
    'minor revision': 'revision', 'minor revisions': 'revision', 'major revision': 'revision', 'major revisions': 'revision',
    accepted: 'accepted', published: 'accepted', rejected: 'rejected', withdrawn: 'withdrawn',
  }),
  // Prism 编辑手册第 5、22 页：Preproduction Review 在正式录用前，按 #256 作者反馈归为需修改。
  // 申诉、申请转投没有明确结果，作者页的其他写法也不按关键词猜。
  optica: exact({
    'editorial review': 'editor', 'peer review': 'reviewing', rereview: 'reviewing',
    'first manuscript decision': 'deciding', 'rereview decision': 'deciding', 'final manuscript decision': 'deciding',
    'preproduction review': 'revision', production: 'accepted', published: 'accepted',
    rejected: 'rejected', withdrawn: 'withdrawn', inactive: 'expired',
  }, status => compact(status).replace(/^inactive · /, '')),
  // MESAS 的拒稿和撤回共用一个页签，仅凭页签只能确认已结束。草稿由适配器过滤。
  oae: aliases({
    uncompleted: 'unknown', 'uncompleted manuscript': 'unknown', 'new submission': 'submitted',
    'peer review': 'reviewing', 'under review': 'reviewing', production: 'accepted', published: 'accepted',
    'rejected &withdrawn': 'expired', 'rejected & withdrawn': 'expired',
    'pending apc confirmation': 'accepted', payment: 'accepted', 'license to publish': 'accepted',
  }),
  // SPIE AuthorHub 前端 submissionStatus 枚举（2026-12-25）。pubStatus 同为 In review 时也能区分编辑和审稿人。
  // TransferRecommended、Transferring 尚未转完，FinalFilesQC 未明确接收，保留 unknown。
  spie: exact({
    166000002: 'submitted', 100000018: 'submitted', // InitialQC、InitialQcPreProcessing
    100000000: 'editor', // InReviewEditor
    100000009: 'reviewing', 100000010: 'reviewing', 100000025: 'reviewing', // InReviewReviewers、ContactingReviewers、InReviewCommittee
    100000002: 'deciding', 100000017: 'deciding', // DecisionInProgress、DecisionStaffQc
    100000001: 'revision', 100000011: 'revision', // InRevision、RevisionRequested
    100000020: 'revision', 100000023: 'revision', // CorrectionsRequested、InCorrections
    // Accepted 及其待文件、表单、付款和 APC 折扣审核各状态
    100000004: 'accepted', 100000006: 'accepted', 100000015: 'accepted', 100000008: 'accepted',
    100000016: 'accepted', 100000019: 'accepted', 100000021: 'accepted',
    100000003: 'rejected', 100000005: 'withdrawn', 100000007: 'transferred',
    100000012: 'expired', 100000024: 'expired', // Abandoned、Completed 只表明已结束
  }, (_, section) => section),
  dove: {
    exact: true,
    key(status, section) {
      if (/^1e\s*-\s*awaiting evaluation$/i.test(status)) return 'evaluation';
      const code = doveCode(status);
      if (section === 'rejected' && (code === '7g' || /\bwithdrawn\b/i.test(status))) return '7g';
      return Object.hasOwn(this.stages, code) ? code : section;
    },
    stages: {
      ...DOVE_SECTIONS, evaluation: 'editor',
      '0e': 'submitted', '0f': 'submitted', '0p': 'submitted',
      '1a': 'submitted', '1a_1': 'submitted', '1a_2': 'submitted', '1aa': 'submitted', '1ab': 'editor', '1al': 'submitted',
      '1da': 'revision', '1e': 'revision', '1ec': 'revision', '1ed': 'revision', '1ee': 'editor', '1f': 'reviewing',
      '2a': 'reviewing', '2b': 'reviewing', '2c': 'reviewing', '2d': 'reviewing', '2e': 'reviewing', '2f': 'reviewing',
      '2fx': 'revision', '2g': 'deciding', '2gx': 'editor', '3a': 'deciding', '3b': 'deciding', '3cx': 'deciding',
      '4a': 'revision', '4b': 'submitted', '4bc': 'revision', '4bd': 'submitted', '4c': 'deciding',
      '4cr': 'reviewing', '4cx': 'deciding', '4d': 'revision', '4e': 'deciding',
      '5a': 'deciding', '5ab': 'deciding', '5ad': 'accepted', '5ay': 'accepted', '5b': 'accepted',
      '5c': 'accepted', '5d': 'accepted', '5f': 'accepted', '5g': 'accepted',
      '6a': 'accepted', '6ax': 'accepted', '6b': 'revision', '6bx': 'accepted', '6d': 'accepted',
      '6e': 'accepted', '6ex': 'accepted', '6ey': 'accepted',
      '7d': 'accepted', '7e': 'accepted', '7ex': 'accepted', '7ey': 'accepted', '7f': 'accepted',
      '7ff': 'rejected', '7g': 'withdrawn', '7h': 'rejected', '7i': 'deciding', '7j': 'revision',
    },
  },
  elsevier: elsevierStages,
  elsevierCN: elsevierStages,
  emsubmit: elsevierStages,
  // 经典版的驳回重投属于退稿。帮助页的初审、外审和复审沿用通用规则。
  journalxClassic: aliases({ 收稿: 'submitted', 需要修改: 'revision', 看校样: 'accepted', 驳回重投: 'rejected' }, asIs),
  // JournalX3 驳回后可重投，已修改是同稿交回，校样属于出版环节。正处理阶段沿用中文规则。
  journalx: aliases({
    新投稿件: 'submitted', 已经修改: 'submitted', 需要修改: 'revision', 驳回重投: 'revision', 需要校样: 'accepted', 已校样: 'accepted',
  }, asIs),
  // 勤云的待修改列表明确要求作者操作。其余仅按稿件状态的完整措辞归类，待编辑部处理尚未开始初审。
  qinyun: exact({
    投稿成功: 'submitted', 已投稿: 'submitted', 待编辑部处理: 'submitted', 初审: 'editor', 初审中: 'editor',
    外审: 'reviewing', 外审中: 'reviewing', 审稿中: 'reviewing', 终审: 'deciding', 终审中: 'deciding',
    修改: 'revision', 退修: 'revision', 待修改: 'revision', 需修改: 'revision',
    录用: 'accepted', 已录用: 'accepted', 退稿: 'rejected', 已退稿: 'rejected', 撤稿: 'withdrawn', 已撤稿: 'withdrawn',
  }, asIs),
  // Review、Copyediting、Revisions requested / submitted 已由通用规则识别。
  ojs: aliases({
    submission: 'submitted', 'in editing': 'accepted', production: 'accepted', 'scheduled for publication': 'accepted',
  }),
  // Frontiers 接口枚举区分大小写。建议拒稿仍待决定，不能由 reject 字样判为已拒稿。
  frontiers: aliases({
    inPreparation: 'unknown', submitted: 'submitted', initialValidation: 'submitted', editorialAssignment: 'editor',
    inIndependentReview: 'reviewing', inInteractiveReview: 'revision', inDiscussion: 'reviewing',
    reviewFinalized: 'deciding', rejectionRecommended: 'deciding', finalValidation: 'deciding',
    accepted: 'accepted', rejected: 'rejected', deleted: 'expired',
    inCopyEditing: 'accepted', copyEdited: 'accepted', copyApproved: 'accepted', inProduction: 'accepted',
    authorsProof: 'accepted', authorsProofApproved: 'accepted', publishersProof: 'accepted', publishersProofApproved: 'accepted',
    published: 'accepted', deposited: 'accepted',
  }, asIs),
  get ssph() { return this.frontiers; },
  // SciCloud 作者手册第 10、29、39 页：修改稿两栏均待作者提交，编辑撤稿进「已驳回稿件」。
  // 录用、修改、撤稿文件夹能确定阶段；已提交、合著栏看流程节点，不能从编辑姓名或「拟录用」推断。
  scicloud: exact({
    已提交的稿件: 'submitted', 编务分配稿件: 'editor', 编辑分配执行主编: 'editor', 编辑初筛: 'editor',
    外审: 'reviewing', 外审中: 'reviewing', 审稿中: 'reviewing',
    已录用: 'accepted', 已撤稿: 'withdrawn', 已退稿: 'rejected', ...SCICLOUD_SECTIONS,
    submitted: 'submitted', 'submitted manuscripts': 'submitted',
    'with editor': 'editor', 'awaiting editor assignment': 'editor', 'awaiting ae assignment': 'editor',
    'awaiting reviewer confirmation': 'reviewing', 'awaiting reviewer invitation': 'reviewing',
    'awaiting reviewer assignment': 'reviewing', 'awaiting reviewer selection': 'reviewing',
    'awaiting reviewer acceptance': 'reviewing', 'awaiting reviewer scores': 'reviewing',
    'under review': 'reviewing', 'in review': 'reviewing', 'under peer review': 'reviewing',
    'awaiting decision': 'deciding', 'awaiting ae recommendation': 'deciding', 'awaiting eic decision': 'deciding',
    revision: 'revision', 'minor revision': 'revision', 'major revision': 'revision',
    'revision required': 'revision', 'revision requested': 'revision', 'awaiting revision': 'revision',
    accepted: 'accepted', rejected: 'rejected', withdrawn: 'withdrawn',
  }, (status, section) => {
    if (Object.hasOwn(SCICLOUD_SECTIONS, section)) return section;
    // #254 的流程节点末尾带 (ED)。只去掉已知角色，保留可能改变决定含义的括注。
    return compact(status).replace(/\s*\((?:ed|ae|eic|de|se|me)\)$/, '');
  }),
  editorialsystem: exact({
    'send to editors': 'submitted', 'sent to editors': 'submitted',
    'sent to editors (in reviewing process)': 'reviewing', 'reviewing process': 'reviewing',
    'awaiting for decision': 'deciding', 'requires revision': 'revision',
    accepted: 'accepted', rejected: 'rejected', withdrawn: 'withdrawn',
  }),
  // 中华系列杂志在同一行更新修回状态，仍需追踪。已提交页签未说明是否送外审。
  yiigle: aliases({ 已提交: 'editor', 专家审中: 'reviewing', 已修回: 'submitted' }, asIs),
  inderscience: aliases({ removed: 'withdrawn' }, lower),
  nestor: aliases({ registration: 'submitted', registered: 'submitted' }, lower),
  wiley: aliases({ closed: 'expired' }, lower),
};

// 出版社可在连接设置里改，只给读取副本补当前归属，不写入稿件。
export function withWebFamilies(items, pages) {
  const copy = { ...items };
  for (const [key, it] of Object.entries(copy)) {
    if (it?.platform === 'web') copy[key] = { ...it, family: pages?.[it.site]?.family };
  }
  return copy;
}

export function stageSource(it) {
  if (it.platform !== 'web') return it.platform;
  if (qinyunPage(it.url)) return 'qinyun';
  if (journalXSite(it.url)) return 'journalxClassic';
  if (ojsPage(it)) return 'ojs';
  if (ivyspringJournal(it.url)) return 'ivyspring';
  if (it.url?.includes('/userInfo/author/manuscriptDetailsView?')) return 'journalx';
  return it.family === 'elsevier' && isEmItem(it) ? 'elsevier' : 'web';
}

export function stageOf(status, section, platform) {
  if (Object.hasOwn(PLATFORM_STAGES, platform)) {
    const table = PLATFORM_STAGES[platform];
    const name = table.key(status, section);
    if (Object.hasOwn(table.stages, name)) return table.stages[name];
    if (table.exact) return 'unknown';
  }
  // 看板分栏可以明确是否待作者处理、是否结束。具体的终态仍按原始状态判断。
  if (section === 'To-do list') return 'revision';
  const s = String(status || '').trim().replace(/\s+/g, ' ');
  // Science 已收到修回稿，当前稿仍在跟踪，尚不能判断是否送审。
  if (platform === 'science' && /^from revision$/i.test(s)) return 'submitted';
  // OpenReview 会把会议名加 Submission 当作状态。先沿用已有决定规则，盲审等标签不推断为已投稿。
  const stage = RULES.find(([, re]) => re.test(s))?.[0] ||
    (platform === 'openreview' && / submission$/i.test(s) && !/\b(blind|poster|oral|spotlight|pending|decision|revision)\b/i.test(s)
      ? 'submitted' : 'unknown');
  if (platform === 'manuscriptmanager') {
    if (section === 'awaiting-revision') return 'revision';
    if (section === 'in-review') return ['submitted', 'editor', 'deciding'].includes(stage) ? stage : 'reviewing';
    if (section === 'decided') return STAGES[stage].final ? stage : 'expired';
  }
  return section === 'Finished' && !STAGES[stage].final ? 'expired' : stage;
}

export function stageChange(h, source) {
  if (h?.from !== h?.status || !(h?.section || h?.fromSection)) return '';
  const from = stageOf(h.from, h.fromSection, source);
  const to = stageOf(h.status, h.section, source);
  return `${STAGES[from].label} → ${STAGES[to].label}`;
}

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

function localDate(year, month, day) {
  const d = new Date(year, month, day);
  return d.getFullYear() === year && d.getMonth() === month && d.getDate() === day ? d.getTime() : null;
}

// AME 的 OJS 2 列表用月-日。稿号末段是流水号，不把它当作年份。
export function ameSubmittedAt(value, manuscriptId) {
  const year = /(?:^|-)((?:19|20)\d{2})-/.exec(manuscriptId)?.[1];
  return ojs2SubmittedAt(value, year);
}

export function ojs2SubmittedAt(value, year) {
  const md = /^(\d{1,2})-(\d{1,2})$/.exec(value);
  if (!md) return parseDate(value);
  const at = (year) => localDate(year, +md[1] - 1, +md[2]);
  if (year) return at(+year);
  // 缺年份时找不晚于今天的最近一次，跨世纪的两个闰年最多相隔八年。
  const now = new Date();
  for (let y = now.getFullYear(); y >= now.getFullYear() - 8; y--) {
    const date = at(y);
    if (date != null && date <= now) return date;
  }
  return null;
}

/** 返回毫秒时间戳（只有日期时取本地零点，和 fmtDate 的本地显示对应）；无法解析时返回 null。支持 03-Mar-2026、2026-03-05、March 5, 2026、ISO、秒级时间戳。 */
export function parseDate(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') {
    const ms = v < 1e12 ? v * 1000 : v;
    return Number.isNaN(new Date(ms).getTime()) ? null : ms;
  }
  const s = String(v).trim();
  let m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})/.exec(s);
  if (m && MONTHS[m[2].toLowerCase()] != null) return localDate(+m[3], MONTHS[m[2].toLowerCase()], +m[1]);
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) return localDate(+m[1], +m[2] - 1, +m[3]);
  // Date.parse 会把无年份的月日当成 2001 年。只给英文月名补年，纯数字月日顺序不明。
  if (!/\d{4}/.test(s)) {
    m = /\b(?:([a-z]+)[ -]\d{1,2}|\d{1,2}[ -]([a-z]+))(?:[, -]+(\d{2}))?(?=$|\s+\d{1,2}:)/i.exec(s);
    if (!m) return null;
    if (!m[3]) {
      const today = new Date(), year = today.getFullYear();
      const tomorrow = new Date(year, today.getMonth(), today.getDate() + 1);
      const date = new Date(s.replace(m[0], m[0] + ' ' + year));
      if (dayStart(date) > tomorrow) date.setFullYear(year - 1);
      return date.getMonth() === MONTHS[(m[1] || m[2]).slice(0, 3).toLowerCase()] ? date.getTime() : null;
    }
  }
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : t;
}

/** 03-Mar-2026 风格，和 ScholarOne、投稿记录.md 一致。 */
export function fmtDate(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  const mon = Object.keys(MONTHS)[d.getMonth()];
  return `${String(d.getDate()).padStart(2, '0')}-${mon[0].toUpperCase()}${mon.slice(1)}-${d.getFullYear()}`;
}

const fullManuscriptId = id => String(id || '').trim().toUpperCase();

/** 去掉修订号，用于把 ReX 和 ScholarOne 的同一篇稿件对上。 */
export const baseManuscriptId = (id) => fullManuscriptId(id).replace(/\.R\d+$/, '').trimEnd();

/** 期刊名归一：大小写、标点、& 与 and 的差异不算不同期刊。分组、去重、重投判断共用。 */
export const journalKey = (venue) =>
  String(venue || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^\p{L}\p{N}]+/gu, '');

// 少数 IEEE 期刊的稿件号前缀和大家常说的缩写不一样
const IEEE_PREFIX = { MM: 'TMM', CYB: 'TCYB', SMCA: 'TSMC', SMC: 'TSMC', SMCC: 'TSMC' };

/** 从稿件号取期刊缩写：TII-26-0412 → TII，T-ASE-2026-0123 → T-ASE，MM-2026-0001 → TMM，JPROCONT-D-26-00123 → JPROCONT。 */
export function abbrOf(id) {
  const m = /^([A-Za-z][A-Za-z-]{1,14}?)-\d/.exec(String(id || '').trim());
  if (!m) return null;
  const p = m[1].toUpperCase().replace(/-[A-Z]$/, ''); // JPROCONT-D、CYB-E 这类后缀不是缩写的一部分
  return IEEE_PREFIX[p] || p;
}

// ───────── 重投与修改稿：同一篇工作的下一次投稿 ─────────
//
// 一篇工作可能先后有好几条记录：同一稿号的修改稿（.R1、.R2），收到"需修改 / 可重投"后换新稿号重投（可能改了题目）。
// 旧记录原样保留（状态、决定日期、历史都不动），只标上 supersededBy，不再算进行中。
// 旧稿处于「需修改」时，关联同刊修改稿或同刊后投的同题、小改标题稿件。
// 平台可能仍显示「已投稿」「编辑处理」或「审稿中」，这时只关联同刊后投、标题相同且唯一的新稿号。
// 跨期刊不自动关联（转投、会议版与期刊版、同时投两刊分不清）。用户点过「不是同一篇」的（旧记录的 unlinked）不再关联。

// 出版社名是平台在拿不到期刊名时填的，不能当作同一本期刊的证据
const PLACEHOLDER_VENUES = new Set(['wiley', 'researchsquare', 'mdpi', 'springernature', 'apsphysicalreview', 'unknown']);
const realVenue = (it) => {
  const k = journalKey(it.venue);
  return k && !PLACEHOLDER_VENUES.has(k) && k !== journalKey(it.site) ? k : null;
};
const siteOf = (it) => it.site || it.extra?.site || null;
// 稿号前缀原样（不做 abbrOf 的缩写换算，SMC、SMCA 是不同的期刊）
const prefixOf = (id) => (typeof id === 'string' && /^([A-Za-z][A-Za-z-]{1,14}?)-\d/.exec(id.trim())?.[1].toUpperCase()) || null;
// IEEE Author Portal 和 ScholarOne 是同一套系统，期刊名写法可能不同
const S1M = new Set(['rex', 'scholarone']);

/**
 * 同一本期刊。有冲突的证据（同一平台的不同站点、两个不同的期刊名）一律不算；
 * 有一边没有可靠期刊名时，看同一平台的同一站点，或同一套系统（IEEE Author Portal 和 ScholarOne）里稿号前缀相同。
 */
export function sameJournal(a, b) {
  const [sa, sb] = [siteOf(a), siteOf(b)];
  if (a.platform === b.platform && sa && sb && sa !== sb) return false;
  const [x, y] = [realVenue(a), realVenue(b)];
  if (x && y) return x === y;
  // Research Square 的 rs- 编号跨刊共用，缺刊名时不能据此判断重投。
  if (a.platform === 'researchsquare' || b.platform === 'researchsquare') return false;
  if (a.platform !== b.platform && !(S1M.has(a.platform) && S1M.has(b.platform))) return false;
  const [p, q] = [prefixOf(a.manuscriptId), prefixOf(b.manuscriptId)];
  return (a.platform === b.platform && !!sa && sa === sb) || (!!p && p === q);
}

const STOP = new Set('a an the of for and or in on with via to by from using based toward towards under at its their into over through'.split(' '));
const words = (t) => (typeof t === 'string' ? t.normalize('NFKC').toLowerCase().split(/[^\p{L}\p{N}+#]+/u).filter(Boolean) : []);
// 改了这些词就是另一篇：数字（Part 2、2026）、罗马数字（Part I/II）、单个字母或符号（α、β、C、Cohort A）
const marks = (w) => /[\d+#]/.test(w) || /^[ivx]+$/.test(w) || [...w].length === 1;
// 只有开头的冠词不算（A Graph Learning … 和 Graph Learning … 是同一个标题）
const noArticle = (list) => (/^(a|an|the)$/.test(list[0]) ? list.slice(1) : list);
// Part、Section 后面的编号（Part A 的 A 不是冠词）
const parts = (list) => list.filter((w, i) => /^(part|section|paper)$/.test(list[i - 1] || '')).join(' ');
const counts = (list) => list.reduce((m, w) => m.set(w, (m.get(w) || 0) + 1), new Map());

/** 'same'：标题相同；'close'：小改（实词大部分相同、顺序不变，没改编号类的词）；否则 null。中文标题不分词，只认相同。 */
export function titleMatch(s, t, minLength = 1) {
  const [a, b] = [words(s), words(t)];
  const left = a.join(''), right = b.join('');
  if (left.length < minLength || right.length < minLength) return null;
  if (a.join(' ') === b.join(' ')) return 'same';
  if (parts(a) !== parts(b)) return null;
  // 编号类的词按出现次数比，在去掉虚词之前查
  const [na, nb] = [noArticle(a), noArticle(b)];
  const [ca, cb] = [counts(na), counts(nb)];
  for (const w of new Set([...na, ...nb])) if ((ca.get(w) || 0) !== (cb.get(w) || 0) && marks(w)) return null;
  // 先核对编号再忽略词间分隔符，避免把 1.2 和 12 等视为同题。
  if (left === right) return 'same';
  if (left.length < 12 || right.length < 12) return null;
  const [x, y] = [new Set(a.filter((w) => !STOP.has(w))), new Set(b.filter((w) => !STOP.has(w)))];
  if (x.size < 4 || y.size < 4) return null;
  const common = [...x].filter((w) => y.has(w));
  // 共同的实词先后顺序也要一样（from Images to Text 和 from Text to Images 是两回事）
  const order = (list, other) => [...new Set(list.filter((w) => other.has(w)))].join(' ');
  if (order(a, y) !== order(b, x)) return null;
  return common.length / (x.size + y.size - common.length) >= 0.75 ? 'close' : null;
}

const revisionNo = (i) => Number(/\.R(\d+)$/.exec(fullManuscriptId(i.manuscriptId))?.[1] || 0);
/** 关联用的身份：稿号去掉修订号；没有稿号的（Springer Nature 等）用记录键。「不是同一篇」按它记。 */
export const workId = (it) => it.sourceWorkId || baseManuscriptId(manuscriptIdOf(it)) || it.key;

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const history = (it) => (Array.isArray(it.history) ? it.history.filter((h) => h && typeof h === 'object') : []);

/** 收到"需修改"决定的时间：平台给的决定日期；没有时用看到它变成"需修改"的时间（多轮修改取最近一轮），再没有用平台的最近更新日期。 */
function revisionSince(it) {
  if (num(it.decidedAt)) return it.decidedAt;
  const source = stageSource(it);
  const h = history(it).findLast((e) => !e.initial && num(e.at) &&
    stageOf(e.status, e.section, source) === 'revision' && stageOf(e.from, e.fromSection, source) !== 'revision');
  return h?.at || num(it.updatedAt) || null;
}

const dayStart = (t) => new Date(t).setHours(0, 0, 0, 0);

// b 投在 a 收到"需修改"之后。任何一条相反的证据都不关联：
//   b 在 a 收到决定之前就已经出现过；b 的投稿日期（只精确到天）早于 a 收到决定的那一天，或不晚于 a 的投稿日。
// 双方的日期都对不上时，只认 b 是在之后的查询里才出现的；这时 b 若有投稿日期，也不能早于第一次看到 a 的那天
function after(b, a) {
  const since = revisionSince(a);
  const [sa, sb] = [num(a.submittedAt), num(b.submittedAt)];
  const [fa, fb] = [num(a.firstSeenAt), num(b.firstSeenAt)];
  if (since && fb && fb < since) return false;
  if (sb && (since || sa)) return (!since || sb >= dayStart(since)) && (!sa || sb > sa);
  return !!(fa && fb) && fb > fa + 3600000 && (!sb || sb >= dayStart(fa));
}
const orderOf = (i) => num(i.submittedAt) || num(i.firstSeenAt) || 0;
const SAME_TITLE_RANK = 1;

/** b 能不能算 a 的下一次投稿：{ relation, rank }（rank 越小证据越强），不能时返回 null。不看 a 的阶段。 */
function successor(a, b) {
  if (b === a || b.key === a.key || (a.unlinked || []).includes(workId(b))) return null;
  // 新版 EM 补号后仍认无号时的记录键和旧版本存下的大写内部 ID。
  if (b.platform === 'emsubmit' && a.unlinked?.length && b.key?.startsWith('emsubmit:') &&
      (a.unlinked.includes(b.key) || a.unlinked.includes(baseManuscriptId(b.key.slice('emsubmit:'.length))))) return null;
  // 只连接经典 EM 或 Track 时，排除关系记的是正式稿号。
  if (b.sourceWorkId && a.unlinked?.includes(baseManuscriptId(b.manuscriptId))) return null;
  // 同一稿号的更新版本：修改稿
  if (a.manuscriptId && workId(b) === workId(a)) return revisionNo(b) > revisionNo(a) && sameJournal(a, b) ? { relation: 'revision', rank: 0 } : null;
  if (!sameJournal(a, b) || !after(b, a)) return null;
  // 平台没明确说已重投时，仍不凭短标题推断旧稿已经结束。
  const m = titleMatch(a.title, b.title, a.stage === 'resubmitted' ? 1 : 12);
  return m ? { relation: 'resubmission', rank: m === 'same' ? SAME_TITLE_RANK : 2 } : null;
}

const canResubmit = (it) => it.stage === 'revision' || (it.stage === 'resubmitted' && !it.manualEnd);

/**
 * 给被后来的投稿取代了的旧记录标上 supersededBy（新记录的键）、resubmittedAs（新稿号）、relation（'revision' 修改稿 /
 * 'resubmission' 重投），阶段改为「已修回」或「已重投」，原始状态不变。items 需已带 stage、已去掉跨来源的重复。
 */
function linkSuccessors(items) {
  return items.map((a) => {
    const resubmit = canResubmit(a);
    if (!resubmit && !['submitted', 'editor', 'reviewing'].includes(a.stage)) return a;
    const cands = items.map((b) => ({ b, ...successor(a, b) }))
      .filter((c) => {
        if (!resubmit) return c.rank === SAME_TITLE_RANK;
        return a.stage === 'revision' ? c.relation : c.relation === 'resubmission';
      });
    if (!cands.length) return a;
    // 证据最强的一档里，最早的那次投稿是直接的下一次。同一档有几篇时，只有连续重投分得清（A→B→C：B 自己也收到了"需修改"，
    // C 能算 B 的下一次），A 指向 B；分不清的（例如 B、C 都在审，或你说过 C 不是 B 的重投）不关联，A 照常显示
    const best = Math.min(...cands.map((c) => c.rank));
    const top = cands.filter((c) => c.rank === best).sort((x, y) => orderOf(x.b) - orderOf(y.b) || revisionNo(x.b) - revisionNo(y.b));
    const { b, relation } = top[0];
    if (relation === 'resubmission' && top.length > 1) {
      // B 和 B.R1、B.R2 只算一篇。旧稿尚未收到修改决定时，仍只认唯一的同题作品。
      const id = workId(b);
      const others = top.filter((c) => workId(c.b) !== id);
      if (others.length && (!resubmit || !canResubmit(b) || others.some((c) => !successor(b, c.b)))) return a;
    }
    return { ...a, stage: relation === 'revision' ? 'revised' : 'resubmitted', supersededBy: b.key, resubmittedAs: b.manuscriptId || null, relation };
  });
}

// 同一篇稿件只算一次：IEEE Author Portal 的条目让给 ScholarOne；通用识别的条目让给专门支持的平台
// （0.5.x 时 mc03、PaperCept、MDPI 等还没有专门支持，可能被加成了通用网站）
// 邮件链接只覆盖审稿阶段，新版列表能继续看到决定。审稿人数在合并时补回。
const OUTRANKED_BY = {
  elsevier: (p) => p === 'emsubmit',
  elsevierCN: (p) => ['emsubmit', 'elsevier', 'web'].includes(p),
  rex: (p) => p === 'scholarone',
  wiley: (p) => p === 'scholarone',
  web: (p) => p !== 'web' && p !== 'elsevierCN',
};

/** ScholarOne 期刊站点：旧记录缺 site 时从键 scholarone:<站点>:<稿件号> 里取。 */
export const s1SiteOfItem = (it) => siteOf(it) || (it.key || '').split(':').slice(1, -1).join(':') || null;

// ScholarOne 的站点之间只认相同的完整稿号（含修订号）和明确的同刊证据。
function sameS1Version(a, b) {
  const sa = s1SiteOfItem(a), sb = s1SiteOfItem(b);
  if (!sa || !sb || sa === sb) return false;
  const id = fullManuscriptId(a.manuscriptId);
  if (!id || id !== fullManuscriptId(b.manuscriptId)) return false;
  // 旧记录在升级写回前也只显示一份。不同站点仍须有相同的完整刊名。
  if (sa.toLowerCase() === sb.toLowerCase()) return true;
  const venue = realVenue(a);
  return !!venue && venue === realVenue(b);
}

// 期刊站优先于汇总站 broker。同级站点按站点名固定顺序，避免互相隐藏。
function preferS1Site(a, b) {
  const sa = s1SiteOfItem(a), sb = s1SiteOfItem(b);
  const broker = /(^|\/)broker$/i;
  if (broker.test(sa) !== broker.test(sb)) return broker.test(sb);
  const x = sa.toLowerCase(), y = sb.toLowerCase();
  return x === y ? sa > sb : x < y;
}

// ScholarOne 页眉有时省略 IEEE 或联合主办机构。只去掉一边的前缀，余下的刊名必须完整相同。
function ieeeVenueMatches(full, short) {
  const name = /^\s*IEEE(?:\s*\/\s*(?:ASME|ACM|CAA))?\s+(.+)$/i.exec(full)?.[1];
  const key = journalKey(name);
  return !!key && key === journalKey(short);
}

// 邮件追踪或经典 EM 可能只给稿号中的刊码。不能拿两条记录单独比较，异刊可能同号。
function codeOnlyPeer(it) {
  if (it.platform !== 'elsevier' && !isEmItem(it)) return false;
  const code = /^([\w-]+)-[A-Z]-\d{2,4}-\d+(?:R\d+)?$/.exec(baseManuscriptId(it.manuscriptId))?.[1];
  return !!code && journalKey(code) === journalKey(it.venue);
}

export function sameSubmission(a, b, pairs) {
  // Wiley 看板只让位给同刊同版的 ScholarOne，不能去掉修订号或把出版商占位名当刊名。
  if ((a.platform === 'wiley' && b.platform === 'scholarone') || (b.platform === 'wiley' && a.platform === 'scholarone')) {
    const id = fullManuscriptId(a.manuscriptId), venue = realVenue(a);
    return !!id && id === fullManuscriptId(b.manuscriptId) && !!venue && venue === realVenue(b);
  }
  if (a.platform !== b.platform && S1M.has(a.platform) && S1M.has(b.platform)) {
    const [rex, s1] = a.platform === 'rex' ? [a, b] : [b, a];
    if ((pairs ?? rexRevisionPairs([rex, s1])).get(rex) === s1) return true;
    const fullId = fullManuscriptId(rex.manuscriptId);
    if (fullId && fullId === fullManuscriptId(s1.manuscriptId) &&
        (ieeeVenueMatches(rex.venue, s1.venue) || ieeeVenueMatches(s1.venue, rex.venue))) return true;
  }
  const id = baseManuscriptId(a.manuscriptId);
  const cn = a.platform === 'elsevierCN' ? a : b.platform === 'elsevierCN' ? b : null;
  const peer = cn === a ? b : a;
  if (cn && peer.platform !== 'emsubmit' && peer.platform !== 'elsevierCN') {
    if (peer.platform !== 'elsevier' && !isEmItem(peer)) return false;
    if (!peer.manuscriptId) return (pairs ?? emPairs([cn, peer])).get(cn) === peer;
    if (codeOnlyPeer(peer)) return (pairs ?? duplicatePairs([cn, peer])).get(cn) === peer;
  }
  const em = a.platform === 'emsubmit' ? a : b.platform === 'emsubmit' ? b : null;
  const other = em === a ? b : a;
  // 新版可能只有 UUID。处理整批记录时沿用全表配对结果，不能单独拿出两条绕过唯一性检查。
  if (!id || id !== baseManuscriptId(b.manuscriptId))
    return !!em && (isElsevierTrack(other) || isEmItem(other)) && (pairs ?? emPairs([em, other])).get(other) === em;
  // 旧版 EM 列表和追踪链接有时只给出期刊缩写，新版给出全名。
  if (em && isEmItem(other)) return emPairs([em, other]).has(other);
  if (em && isSubmitWeb(other)) return false;
  // AME 旧的通用识别可能把网站地址当刊名。同稿号还要核对作者列表所属的期刊。
  if (a.platform === 'ame' && b.platform === 'web') return a.site === ameJournal(b.url);
  if (b.platform === 'ame' && a.platform === 'web') return b.site === ameJournal(a.url);
  if (em && (isElsevierTrack(other) || other.platform === 'web')) {
    const code = /^([\w-]+)-[A-Z]-\d{2,4}-\d+$/.exec(id)?.[1];
    if (code && journalKey(code) === journalKey(other.venue) && em.url?.split('/')[3]?.toUpperCase() === code) return true;
  }
  if (a.venue && b.venue) return journalKey(a.venue) === journalKey(b.venue);
  return /[a-z]/i.test(id) || (!a.venue && !b.venue);
}

// 来源切换时只转移同一版的未读标志，不再次通知「新稿件」。
export function sameVersion(a, b, pairs) {
  // 统一后台卡片没有稿号。沿用整批双向唯一的配对，不能拆成两条重新匹配。
  if (pairs?.get(a) === b || pairs?.get(b) === a) return true;
  if (a.platform === 'scholarone' && b.platform === 'scholarone') return sameS1Version(a, b);
  if (!OUTRANKED_BY[a.platform]?.(b.platform) && !OUTRANKED_BY[b.platform]?.(a.platform)) return false;
  if (!sameSubmission(a, b, pairs)) return false;
  // 经典 EM 或 Track 与新版按日期匹配时可能跨稿号，内部编号本身不含修订号。
  return revisionNo(a) === revisionNo(b) || baseManuscriptId(a.manuscriptId) !== baseManuscriptId(b.manuscriptId);
}

export function indexByManuscript(items) {
  const byId = new Map();
  for (const i of items) {
    if (!i.manuscriptId) continue;
    const id = baseManuscriptId(i.manuscriptId);
    if (!byId.has(id)) byId.set(id, []);
    byId.get(id).push(i);
  }
  return byId;
}

// IEEE 门户的修改稿可能只有内部编号。只认同刊同题且双方唯一的修改记录，保留 ScholarOne 的正式稿号和决定。
function rexRevisionPairs(items) {
  const revising = (it) => (manualEndOf(it)?.stage || it.stage || stageOf(it.status)) === 'revision';
  const drafts = items.filter((it) => it.platform === 'rex' &&
    /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(it.manuscriptId) && revising(it));
  if (!drafts.length) return new Map();
  const originals = items.filter((it) => it.platform === 'scholarone' && it.manuscriptId && revising(it));
  const reverse = new Map();
  for (const draft of drafts) {
    const code = journalKey(draft.extra?.productCode), venue = realVenue(draft);
    const matches = originals.filter((it) =>
      ((code && code === journalKey(s1SiteOfItem(it))) || (venue && venue === realVenue(it))) &&
      titleMatch(draft.title, it.title) === 'same' &&
      !it.unlinked?.includes(workId(draft)) && !draft.unlinked?.includes(workId(it)));
    for (const it of matches) reverse.set(it, matches.length === 1 && !reverse.has(it) ? draft : null);
  }
  const pairs = new Map();
  for (const [it, draft] of reverse) if (draft) pairs.set(draft, it);
  return pairs;
}

export function duplicatePairs(items) {
  const pairs = new Map([...emPairs(items), ...snLinkPairs(items), ...rexRevisionPairs(items)]);
  if (!items.some(it => it.platform === 'elsevierCN')) return pairs;
  for (const group of indexByManuscript(items).values()) {
    const cn = group.filter(it => it.platform === 'elsevierCN');
    if (cn.length !== 1 || pairs.has(cn[0])) continue;
    // 经典 EM 和 Track 同时出现时，展示的是 Track。已有新版 EM 配对优先。
    const peers = group.filter(it => codeOnlyPeer(it) && revisionNo(it) === revisionNo(cn[0]));
    const tracks = peers.filter(it => it.platform === 'elsevier');
    const candidates = tracks.length ? tracks : peers;
    if (candidates.length === 1 && !pairs.has(candidates[0])) pairs.set(cn[0], candidates[0]);
  }
  return pairs;
}

export function hideDuplicates(items, pairs = duplicatePairs(items)) {
  const byId = indexByManuscript(items);
  return items.filter((i) => {
    if (pairs.has(i)) return false;
    if (!i.manuscriptId) return true;
    const peers = byId.get(baseManuscriptId(i.manuscriptId));
    if (i.platform === 'scholarone') return !peers.some((b) =>
      b.platform === 'scholarone' && sameS1Version(i, b) && preferS1Site(b, i));
    const wins = OUTRANKED_BY[i.platform];
    return !wins || !peers.some((b) =>
      wins(b.platform) && sameSubmission(i, b, pairs) && revisionNo(b) >= revisionNo(i));
  });
}

const FILL = ['submittedAt', 'decidedAt', 'title', 'venue'];

export function fillDuplicateFields(k, twins) {
  if (!twins.length) return k;
  const out = { ...k };
  if (k.platform === 'emsubmit') {
    const track = twins.find((t) => t.platform === 'elsevier');
    const reviewSummary = track?.extra?.reviewSummary;
    if (reviewSummary) out.extra = { ...out.extra, reviewSummary };
    // Track 隐藏后，仍在展示副本上保留只有站点日期更新的记录。
    if (track) {
      const updates = history(track).filter((h) => h.review && h.review === h.reviewFrom && h.from === h.status);
      if (updates.length) {
        out.history = [...history(k), ...updates].sort((a, b) => a.at - b.at).slice(-60);
        out.lastChangedAt = Math.max(k.lastChangedAt || 0, updates.at(-1).at);
      }
    }
  }
  if (!out.extra?.reviewSummary) {
    const summary = twins.find(t => t.platform === 'elsevierCN')?.extra?.reviewSummary;
    if (summary) out.extra = { ...out.extra, reviewSummary: summary };
  }
  for (const f of FILL) if (!out[f]) out[f] = twins.find((t) => t[f])?.[f] || out[f];
  const edits = k.edits || twins.find((t) => t.edits)?.edits;
  if (edits) out.edits = edits;
  const unlinked = [...new Set([...(k.unlinked || []), ...twins.flatMap((t) => t.unlinked || [])])];
  if (unlinked.length) out.unlinked = unlinked;
  return out;
}

/**
 * 同一篇稿件在几处都有时只留一条（同 hideDuplicates），留下的那条缺投稿日期、决定日期、标题、期刊名时，从被隐藏的那条补上。
 * 「不是同一篇」记在哪一条上都算。
 */
function mergeDuplicates(items) {
  const pairs = duplicatePairs(items);
  const kept = hideDuplicates(items, pairs);
  if (kept.length === items.length) return kept;
  const keptSet = new Set(kept);
  const hidden = items.filter((i) => !keptSet.has(i));
  return kept.map((k) => {
    const twins = hidden.filter((h) => pairs.has(h) ? pairs.get(h) === k : h.platform === 'scholarone'
      ? k.platform === 'scholarone' && sameS1Version(h, k)
      : sameSubmission(h, k, pairs) && revisionNo(h) === revisionNo(k));
    const merged = fillDuplicateFields(k, twins);
    if (k.platform === 'emsubmit') {
      // 新版的 emStatus 可能停在投稿时。经典 EM 的状态日期只精确到天。
      const classic = twins.find(isEmItem);
      if (!k.manualEnd && classic?.updatedAt && k.updatedAt && classic.status !== k.status &&
          dayStart(classic.updatedAt) > dayStart(k.updatedAt)) {
        merged.status = classic.status;
        merged.statusKey = classic.key;
        merged.manualEnd = classic.manualEnd;
        merged.stage = classic.stage;
        merged.updatedAt = classic.updatedAt;
      }
    }
    if (k.platform === 'emsubmit' || (isEmItem(k) && !k.manuscriptId)) {
      // 仅在展示副本上补号，保留 EM 用于关联和「不是同一篇」的原始身份。
      const number = emDisplayNumber(twins);
      if (number && number !== k.manuscriptId) return { ...merged, sourceWorkId: workId(k), manuscriptId: number };
    }
    return merged;
  });
}

export const END_CHOICES = ['accepted', 'rejected', 'transferred', 'resubmitted', 'expired'];
export const isEndChoice = (stage) => END_CHOICES.includes(stage);

// 只在原始状态仍然一致时采用手动标记。状态变过又变回去也不复用旧标记。
export function manualEndOf(it) {
  const m = it.manualEnd;
  return m && !m.invalidated && m.status === it.status && isEndChoice(m.stage) ? m : undefined;
}

// 用于已归类的稿件。手动结束和已被后续投稿取代的稿件不再提醒，网站给出的新结果仍提醒。
export const canNotify = (it) => !it.supersededBy && !it.manualEnd;

/** 面板、弹窗、通知、角标共用：补上阶段，去掉跨来源的重复，再标出被后来的投稿取代的旧记录。itemsObj：{ 键: 记录 }。 */
export function resolveItems(itemsObj) {
  const items = Object.entries(itemsObj || {}).filter(([, it]) => it && typeof it === 'object').map(([key, it]) => {
    const manualEnd = manualEndOf(it);
    const item = { ...it, key, manualEnd, stage: manualEnd?.stage || stageOf(it.status, it.section, stageSource(it)), history: history(it) };
    if (item.platform === 'emsubmit') item.manuscriptId = manuscriptIdOf(item);
    return item;
  });
  return linkSuccessors(mergeDuplicates(items));
}

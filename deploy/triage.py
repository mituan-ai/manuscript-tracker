"""给反馈分类，生成公开和私有 Issue。邮箱、截图和原始 JSON 只留在服务器上。"""
from collections import Counter, defaultdict
from urllib.parse import urlsplit
import html
import os
import re
import time

CURRENT_VERSION = os.environ.get('MT_EXTENSION_VERSION', '1.7.7')
TYPES = {
    'vault': ('P1', '账号库读取失败'),
    'empty': ('P2', '查询返回空列表'),
    'missing': ('P2', '查不到稿件'),
    'stale': ('P2', '状态没有更新'),
    'login': ('P2', '登录或账号异常'),
    'notify': ('P2', '通知异常'),
    'support': ('P3', '申请支持新网站'),
    'abbreviation': ('P3', '期刊简称'),
    'failure': ('P2', '查询异常'),
    'other': ('P3', '其他问题或建议'),
}
NAMES = {'ams': 'AMS 美国数学会', 'aip': 'eJournalPress（AIP、SIAM、AGU 等）', 'aps': 'APS Physical Review', 'elsevier': 'Elsevier',
         'elsevierCN': 'Elsevier 中国稿件查询', 'emsubmit': 'Elsevier 新版投稿', 'iop': 'IOP Publishing',
         'mdpi': 'MDPI', 'paperplaza': 'IFAC PaperPlaza', 'css': 'IEEE CSS PaperPlaza', 'ras': 'IEEE RAS PaperCept',
         'rex': 'IEEE Author Portal', 'scholarone': 'ScholarOne', 'snapp': 'Springer Nature Snapp',
         'tcct': 'TCCT CMS', 'web': '其他投稿网站', 'wiley': 'Wiley', 'acs': 'ACS', 'nestor': 'A&A NESTOR',
         'science': 'Science', 'imrpress': 'IMR Press', 'researchsquare': 'Research Square', 'insticc': 'INSTICC Primoris',
         'frontiers': 'Frontiers', 'inderscience': 'Inderscience', 'editorialsystem': 'Editorial System', 'dove': 'Dove Medical Press', 'tandf': 'Taylor & Francis', 'openreview': 'OpenReview', 'easychair': 'EasyChair',
         'ame': 'AME', 'cmsworkshops': 'cmsworkshops', 'edas': 'EDAS', 'eds': 'IEEE EDS', 'ieice': 'IEICE',
         'ies': 'IEEE IES', 'ijs': 'Tech Science Press IJS', 'jci': 'JCI / JCI Insight', 'oae': 'OAE Publishing',
         'optica': 'Optica Prism', 'peerj': 'PeerJ', 'manuscriptmanager': 'ManuscriptManager', 'scholastica': 'Scholastica', 'scicloud': 'SciCloud',
         'spie': 'SPIE AuthorHub', 'ssph': 'SSPH+', 'yiigle': '中华系列杂志'}
SHORT = dict(vault='账号库', empty='空列表', missing='缺稿', stale='状态', login='登录',
             notify='通知', support='申请支持', failure='查询异常', other='建议或其他')
HOSTS = {
    'ams.msp.org': 'ams', 'www.ams.org': 'ams',
    'easychair.org': 'easychair', 'submit.imrpress.com': 'imrpress', 'www.insticc.org': 'insticc',
    'www.researchsquare.com': 'researchsquare',
    'www.indersciencesubmissions.com': 'inderscience', 'indersciencesubmissions.com': 'inderscience',
    'publishingportal.ieee.org': 'rex', 'cmsworkshops.com': 'cmsworkshops',
    'confcomm.ieee-eds.org': 'eds', 'confcomm.ieee-ies.org': 'ies',
    'edas.info': 'edas', 'peerj.com': 'peerj', 'prism.optica.org': 'optica',
    'www.the-jci.org': 'jci', 'ijs.tspsubmission.com': 'ijs', 'app.scholasticahq.com': 'scholastica',
    'www.oaecenter.com': 'oae', 'authorhub.spie.org': 'spie',
    'myfrontiers.ssph-journal.org': 'ssph', 'www.pnascentral.org': 'aip',
    'www.editorialsystem.com': 'editorialsystem',
    'www.dovepress.com': 'dove',
    'cts.sciencemag.org': 'science',
    'myfrontiers.frontiersin.org': 'frontiers', 'review.frontiersin.org': 'frontiers',
    'www.frontiersin.org': 'frontiers', 'frontiersin.org': 'frontiers', 'ebhub-api.frontiersin.org': 'frontiers',
    'rp.tandfonline.com': 'tandf', 'accounts.taylorfrancis.com': 'tandf', 'openreview.net': 'openreview',
    'publish.acs.org': 'acs', 'acsparagonplus.acs.org': 'acs', 'acs.manuscriptcentral.com': 'acs',
    'login.acs.org': 'acs', 'nestor.aanda.org': 'nestor', 'susy.mdpi.com': 'mdpi',
    'authors.wiley.com': 'wiley', 'submission.wiley.com': 'wiley', 'track.authorhub.elsevier.com': 'elsevier',
    'webapps.elsevier.cn': 'elsevierCN', 'submit.editorialmanager.com': 'emsubmit',
    'snapp.springernature.com': 'snapp', 'submission.springernature.com': 'snapp',
    'ieee.submission.researchexchange.com': 'rex', 'ieee-rex.scienceconnect.io': 'rex',
    'ifac-sms.org': 'paperplaza', 'ifac.papercept.net': 'paperplaza', 'css.paperplaza.net': 'css',
    'ras.papercept.net': 'ras', 'cms.amss.ac.cn': 'tcct', 'authors.aps.org': 'aps',
    'publishingsupport.iopscience.iop.org': 'iop',
}
HEALTHY = (None, 'disabled', 'ok', 'skipped')
DETAIL = 'https://report.eonmaze.com/detail/'
PUBLIC_REPO = 'mituan-ai/manuscript-tracker'


def records(data):
    return [v for v in data if isinstance(v, dict)] if isinstance(data, list) else []


def version_parts(version):
    return (tuple(map(int, version.split('.'))) + (0, 0, 0))[:4]


def page_host(r):
    # 兼容尚无 here 的旧报告。公开标题只能引用预先定义的平台名。
    pages = records(r.get('pages'))
    for value in [r.get('here'), pages[0].get('url') if pages else None, r.get('siteUrl')]:
        if not isinstance(value, str) or not value:
            continue
        try:
            u = urlsplit(value if '://' in value else '//' + value)
            host = u.hostname or ''
            if re.fullmatch(r'[a-z0-9.-]{1,253}', host):
                return host
        except ValueError:
            continue
    return ''


def platform_of(host):
    if re.fullmatch(r'mc\d*\.manuscriptcentral\.com', host):
        return 'scholarone'
    if re.fullmatch(r'(?!(?:www|constructor|prototype)\.)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.manuscriptmanager\.net', host):
        return 'manuscriptmanager'
    if host.endswith(('.peerx-press.org', '.siam.org', '-submit.agu.org', '.msubmit.net')):
        return 'aip'
    return HOSTS.get(host, 'web')


def focused(r):
    key = r.get('focus')
    matches = [m for m in records(r.get('manuscripts')) if key and m.get('id') == key and not m.get('hidden')]
    # 同一稿号可能来自两个来源。仅实际选中的记录带 candidates（允许为空）。
    return next((m for m in matches if 'candidates' in m), matches[0] if matches else {})


def classify(r):
    ps = {k: v for k, v in r['platforms'].items() if k in NAMES and isinstance(v, dict)}
    bad = [k for k, v in ps.items() if v.get('status') not in HEALTHY]
    ms = records(r.get('manuscripts'))
    # Springer Nature 列表空了、之前的稿件却没结束时会带警告（partial），同样算空列表
    empty = [k for k, v in ps.items() if v.get('count') == 0 and (v.get('status') == 'ok' or (k, v.get('status')) == ('snapp', 'partial'))
             and any(isinstance(m, dict) and m.get('platform') == k for m in ms)]
    host = page_host(r)
    selected = focused(r).get('platform')
    site = platform_of(host) if host else selected or r.get('platform')
    if not isinstance(site, str) or site not in NAMES:
        site = next(iter(empty or (list(ps) if len(ps) == 1 else [])), None)
    kind = r.get('category')
    vault = isinstance(r.get('connections'), dict) and r['connections'].get('vaultError') is True
    if vault and kind in (None, 'auto', 'login'):
        kind, site = 'vault', None
    elif kind in ('missing', 'stale', None, 'auto') and site in empty:
        kind = 'empty'
    elif not isinstance(kind, str) or kind not in TYPES or kind in ('vault', 'empty'):
        kind = 'failure' if bad else 'other'
    priority, title = TYPES[kind]
    if vault and kind != 'vault':
        priority, title = 'P1', title + ' · 账号库异常'
    source = None
    if site and (host or selected == site or site in ('elsevierCN', 'manuscriptmanager', 'imrpress', 'researchsquare')):
        adapter = {'css': 'paperplaza', 'ras': 'paperplaza', 'elsevierCN': 'elsevier-cn',
                   'eds': 'confcomm', 'ies': 'confcomm', 'ssph': 'frontiers'}.get(site, site)
        source = 'lib/scan.js' if adapter == 'web' else f'adapters/{adapter}.js'
    version = str(r.get('version'))
    code = ps.get(site, {}).get('code')
    return dict(kind=kind, priority=priority, title=title, site=site,
                source=source, code=code if code in ('empty', 'unrecognized') else None,
                version=version if re.fullmatch(r'[0-9]{1,4}(?:\.[0-9]{1,4}){1,3}', version) else '',
                note=bool(r.get('note')), image=bool(r.get('image')), pages=bool(r.get('pages')),
                email=bool(r.get('email')), errors=len(bad))


def headline(t):
    return f"{t['priority']} · {t['title']}" + (f" · {t['site']}" if t['site'] else '')


# ───────── Issue ─────────

def redact(s):
    return re.sub(r'[\w.+-]+@[\w.-]+\.[\w-]+', '[邮箱已隐藏]', str(s))


def safe(s, n=160):
    # 表格里的单行；不让 @ 和 # 触发提及或引用
    s = re.sub(r'\s+', ' ', redact(s)).strip()[:n]
    return s.replace('|', '\\|').replace('@', '＠').replace('#', '＃') or '—'


def fence(text):
    ticks = '`' * max([3] + [len(m) + 1 for m in re.findall(r'`+', text)])
    return f'{ticks}text\n{text}\n{ticks}'


def when(ms):
    # 北京时间
    try:
        return time.strftime('%m-%d %H:%M', time.gmtime(float(ms) / 1000 + 8 * 3600))
    except (TypeError, ValueError, OverflowError):
        return '—'


def labels(t):
    return ['enhancement' if t['kind'] in ('support', 'abbreviation') else 'bug' if t['priority'] != 'P3' else 'question']


def public(r):
    # 公开仓库只写类型、平台和版本，不写说明、邮箱、截图和诊断
    t = classify(r)
    name = NAMES.get(t['site'])
    body = '来自扩展内反馈' + (f"，版本 {t['version']}。" if t['version'] else '。')
    return dict(title=(f'{name}：' if name else '') + t['title'], body=body, labels=['用户反馈', *labels(t)])


def findings(r):
    unknown = Counter()
    groups = defaultdict(list)
    for m in records(r.get('manuscripts')):
        if m.get('stage') == 'unknown':
            unknown[safe(m.get('status') or '空状态')] += 1
        # 老版 id 是去掉 .R1 后的哈希。已隐藏、已关联或已修回的旧记录不算重复。
        if (m.get('id') and not m.get('hidden') and not m.get('supersededBy') and not m.get('superseded')
                and m.get('stage') not in ('revised', 'resubmitted')):
            groups[safe(m['id'], 16)].append(safe(m.get('platform'), 20))
    duplicates = {k: v for k, v in groups.items() if len(v) > 1}
    logs = records(r.get('logs'))
    messages = [p.get('message') for p in r['platforms'].values() if isinstance(p, dict)]
    messages += [l.get('msg') for l in logs if l.get('level') in ('warn', 'error')]
    centers = set()
    for msg in messages:
        centers.update(re.findall(r'([\w/-]+)[:：]\s*(?:请打开一次该期刊的作者中心|Open the journal.s Author Center once)', str(msg), re.I))
    flags, lines = [], []
    if duplicates:
        flags.append(f'重复{len(duplicates)}')
        lines.extend(f'疑似重复 {k} × {len(v)}（{", ".join(v[:6])}）' for k, v in list(duplicates.items())[:10])
    if unknown:
        flags.append(f'未识别{sum(unknown.values())}')
        lines.extend(f'未识别状态 {status} × {count}' for status, count in unknown.most_common(10))
    if centers:
        lines.append('未打开作者中心的子站 ' + safe('、'.join(sorted(centers))))
    if not r['platforms'] and not any(k in r for k in ('connections', 'settings', 'logs', 'pages', 'schedule')):
        flags.append('无诊断')
    return flags, lines


def platform_table(r, involved):
    rows = []
    for k, v in r['platforms'].items():
        if not isinstance(v, dict) or (v.get('status') in HEALTHY and k not in involved):
            continue
        checks = records(v.get('checks'))
        recent = ' → '.join(f"{c.get('status')} {c.get('count', '')}".strip() for c in checks[-5:])
        rows.append([safe(k, 20), safe(v.get('status'), 20), safe(v.get('count', '—'), 8),
                     when(v.get('lastOkAt')), safe(recent, 120)])
    if not rows:
        return []
    cols = ['平台', '状态', '稿件', '最近成功', '最近 5 次查询']
    if all(row[-1] == '—' for row in rows):
        cols.pop()
    return ['', '**平台状态**（北京时间）', '', '| ' + ' | '.join(cols) + ' |', '|---' * len(cols) + '|',
            *['| ' + ' | '.join(row[:len(cols)]) + ' |' for row in rows]]


def log_summary(r):
    counts, latest = Counter(), {}
    for log in reversed(records(r.get('logs'))):
        if log.get('level') not in ('warn', 'error'):
            continue
        frame = next((s.strip() for s in str(log.get('stack') or '').splitlines() if s.strip().startswith('at ')), '')
        key = (log['level'], safe(log.get('source', ''), 60), safe(log.get('msg', ''), 300))
        counts[key] += 1
        latest.setdefault(key, (when(log.get('at')), safe(frame, 200) if frame else ''))
    lines = []
    for key in list(counts)[:10]:
        level, source, msg = key
        at, frame = latest[key]
        lines.append(f'{at} {level} {source} × {counts[key]}  {msg}')
        if frame:
            lines.append('    ' + frame)
    return ['', '**最近的警告和错误**', fence('\n'.join(lines))] if lines else []


def issue(rid, r):
    t = classify(r)
    if t['kind'] == 'abbreviation':
        journal, abbr = safe(r['journal'], 1000), safe(r['abbr'], 32)
        return dict(title=f'期刊简称 · {abbr} · {journal}'[:200],
                    body=fence(f'{journal}\n{abbr}'), labels=[t['priority'], *labels(t)])
    ms = focused(r)
    host = page_host(r)
    flags, lines = findings(r)
    site = t['site'] or '未指定'
    sub = host or ms.get('site')
    if sub and sub != site:
        site += '/' + safe(sub, 64)
    version = t['version']
    version_label = 'v' + version if version else ''
    if version and version_parts(version) < version_parts(CURRENT_VERSION):
        version_label += '（旧）'
    note = redact(r.get('note') or '').strip()[:1000]
    title = ' · '.join(part for part in [SHORT[t['kind']], site, version_label, *flags, safe(note, 30) if note else ''] if part)

    # 每一行都留在引用块里，避免触发提及、图片加载和跨仓库引用。
    quote = html.escape(note or '用户未填写说明。', quote=False).replace('@', '＠').replace('#', '＃')
    quote = re.sub(r'([\\\[\]*_~`])', r'\\\1', quote)
    out = ['> ' + line for line in quote.splitlines()]
    env = [version_label, *(safe(r[k], 30) for k in ('browser', 'os', 'uiLang') if r.get(k))]
    origin = r.get('from') or ('popup' if r.get('pages') else None)
    if origin:
        env.append(safe(origin, 20))
    if r.get('_public'):
        env.append(f"[公开 Issue](https://github.com/{PUBLIC_REPO}/issues/{int(r['_public'])})")
    env.extend(name for key, name in [('image', '有截图'), ('email', '有联系邮箱')] if t[key])
    out += ['', ' · '.join(filter(None, env)) or '环境未知']
    if t['code']:
        out += ['', f"分组：{t['site']}/{t['code']}"]
    if r.get('siteUrl'):
        out += ['', '投稿网址 ' + safe(str(r['siteUrl']).split('?')[0].split('#')[0], 300)]
    if ms:
        out += ['', '**涉及稿件**', '',
                f"{safe(ms['id'])} · {safe(ms.get('platform', ''))} · {safe(ms.get('venue', ''))} · {safe(ms.get('status', ''))}"
                + (f" → {safe(ms['stage'])}" if ms.get('stage') else '')]
        if 'history' in ms:
            out.append(f"- 稿号形状 {safe(ms.get('idShape') or '')} · 首见 {when(ms.get('firstSeenAt'))}（北京时间） · 历史 {len(records(ms['history']))} 条")
        manual = ms.get('manualEnd')
        if isinstance(manual, dict):
            out.append(f"- 手动结束 {safe(manual.get('stage'))} · {when(manual.get('at'))}")
        if ms.get('relation'):
            out.append(f"- 关联 {safe(ms['relation'])} → {safe(ms.get('supersededBy') or '')}")
        matches = [f"{safe(c.get('id'))} ({safe(c.get('score'))})" for c in records(ms.get('candidates'))[:10]]
        if matches:
            out.append('- 同刊候选新稿（标题相似度） ' + '、'.join(matches))
    if isinstance(r.get('shown'), dict):
        lines.append('弹窗显示 ' + ('、'.join(f'{safe(k, 25)} {safe(v, 8)}' for k, v in list(r['shown'].items())[:20]) or '0 篇'))
    if t['priority'] == 'P1':
        lines.append('账号库读取失败')
    if t['source']:
        lines.append(f"排查起点 `{t['source']}`")
    if lines:
        out += ['', '**自动发现**', '', *['- ' + s for s in lines]]
    out += platform_table(r, (t['site'], ms.get('platform')))
    out += log_summary(r)
    out += ['', f'[完整报告]({DETAIL}{rid})']
    return dict(title=title[:200], body='\n'.join(out), labels=[t['priority'], *labels(t)])

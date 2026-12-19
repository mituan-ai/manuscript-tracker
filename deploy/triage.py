"""Classify a report and render its private GitHub issue. Email, screenshot and raw JSON stay on the server."""
import calendar
import re
import time

PLATFORMS = 'aip aps elsevier iop mdpi paperplaza css ras rex scholarone snapp tcct web wiley'.split()
TYPES = {
    'vault': ('P1', '账号库读取失败'),
    'empty': ('P2', '查询返回空列表'),
    'missing': ('P2', '查不到稿件'),
    'stale': ('P2', '状态未更新'),
    'login': ('P2', '登录或账号异常'),
    'notify': ('P2', '通知异常'),
    'support': ('P3', '新网站支持请求'),
    'failure': ('P2', '查询异常'),
    'other': ('P3', '其他反馈'),
}
CHOSEN = {'missing': '查不到稿件', 'stale': '状态没有更新', 'login': '登录或账号异常',
          'notify': '通知异常', 'support': '申请支持新网站', 'other': '其他问题或建议'}
NAMES = {'aip': 'AIP Publishing', 'aps': 'APS Physical Review', 'elsevier': 'Elsevier', 'iop': 'IOP Publishing',
         'mdpi': 'MDPI', 'paperplaza': 'IFAC PaperPlaza', 'css': 'IEEE CSS PaperPlaza', 'ras': 'IEEE RAS PaperCept',
         'rex': 'IEEE Author Portal', 'scholarone': 'ScholarOne', 'snapp': 'Springer Nature Snapp',
         'tcct': 'TCCT CMS', 'web': '其他投稿网站', 'wiley': 'Wiley'}
DETAIL = 'https://report.eonmaze.com/detail/'
PUBLIC_REPO = 'mituan-ai/manuscript-tracker'


def classify(r):
    ps = {k: v for k, v in r['platforms'].items() if k in PLATFORMS and isinstance(v, dict)}
    bad = [k for k, v in ps.items() if v.get('status') not in (None, 'disabled', 'ok', 'skipped')]
    ms = r.get('manuscripts')
    ms = ms if isinstance(ms, list) else []
    empty = [k for k, v in ps.items() if v.get('count') == 0 and v.get('status') == 'ok'
             and any(isinstance(m, dict) and m.get('platform') == k for m in ms)]
    site = r.get('platform')
    if site not in PLATFORMS:
        site = next(iter(empty or bad or (list(ps) if len(ps) == 1 else [])), None)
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
    source = {'vault': 'lib/vault.js', 'notify': 'background.js', 'support': 'lib/scan.js'}.get(kind)
    if site in ('css', 'ras'):
        source = 'adapters/paperplaza.js'
    version = str(r.get('version'))
    return dict(kind=kind, priority=priority, title=title, site=site,
                source=source or (f'adapters/{site}.js' if site else 'background.js'),
                version=version if re.fullmatch(r'[0-9]{1,4}(?:\.[0-9]{1,4}){1,3}', version) else '?',
                note=bool(r.get('note')), image=bool(r.get('image')), pages=bool(r.get('pages')),
                email=bool(r.get('email')), errors=len(bad))


def headline(t):
    return f"{t['priority']} · {t['title']}" + (f" · {t['site']}" if t['site'] else '')


# ───────── Issue ─────────

def safe(s, n=160):
    # Table-safe single line; no @mentions or #references.
    s = re.sub(r'\s+', ' ', str(s)).strip()[:n]
    return s.replace('|', '\\|').replace('@', '＠').replace('#', '＃') or '—'


def fence(text):
    ticks = '`' * max([3] + [len(m) + 1 for m in re.findall(r'`+', text)])
    return f'{ticks}text\n{text}\n{ticks}'


def when(ms):
    # Beijing time, matching the operator's clock.
    try:
        return time.strftime('%m-%d %H:%M', time.gmtime(float(ms) / 1000 + 8 * 3600))
    except (TypeError, ValueError, OverflowError):
        return '—'


def labels(t):
    return ['enhancement' if t['kind'] == 'support' else 'bug' if t['priority'] != 'P3' else 'question']


def public(r):
    # Public mirror: type, platform and version only. Never the note, email, screenshot or diagnostics.
    t = classify(r)
    name = NAMES.get(t['site'])
    facts = [('类型', t['title']), *([('平台', name)] if name else []), ('版本', 'v' + t['version'])]
    body = '用户通过扩展内的「反馈问题」提交。\n\n' + '\n'.join(f'- {k}：{v}' for k, v in facts) + '\n\n处理进展会更新在这里。'
    return dict(title=(f'{name}：' if name else '') + t['title'], body=body, labels=['用户反馈', *labels(t)])


def issue(rid, r):
    t = classify(r)
    note = str(r.get('note') or '').strip()
    title = t['title'] + (f" · {t['site']}" if t['site'] else '')
    if note:
        title += '：' + re.sub(r'\s+', ' ', note)[:40]
    title = title.replace('@', '＠')

    env = [f"v{t['version']}", *(safe(r[k], 30) for k in ('browser', 'os', 'uiLang') if r.get(k))]
    chosen = CHOSEN.get(r.get('category'))
    files = [name for k, name in [('image', '截图'), ('email', '联系邮箱')] if t[k]]
    pages = r.get('pages') if isinstance(r.get('pages'), list) else []
    if pages:
        files.append(f'页面结构 {len(pages)} 个')
    conn = r.get('connections') if isinstance(r.get('connections'), dict) else {}
    facts = [
        ('类型', t['title'] + (f'（用户选择：{chosen}）' if chosen and chosen != t['title'] else '')),
        ('平台', t['site'] or '未指定'),
        ('环境', ' · '.join(env)),
        ('提交', when(calendar.timegm(time.strptime(r['receivedAt'], '%Y-%m-%dT%H:%M:%SZ')) * 1000)
         if r.get('receivedAt') else '—'),
        ('附件', ' · '.join(files) or '无'),
    ]
    if conn.get('vaultError'):
        facts.append(('账号库', '读取失败' + (f"（{safe(conn.get('vaultErrorType'), 40)}）" if conn.get('vaultErrorType') else '')))
    facts.append(('排查起点', f"`{t['source']}`"))
    if r.get('_public'):
        facts.append(('公开', f"https://github.com/{PUBLIC_REPO}/issues/{int(r['_public'])}"))

    out = ['**用户说明**', fence(note[:1000]) if note else '用户未填写说明。', '']
    out += [f'- **{k}**：{v}' for k, v in facts]

    ps = {k: v for k, v in r['platforms'].items() if isinstance(v, dict) and v.get('status') != 'disabled'}
    if ps:
        rows = []
        for k, v in sorted(ps.items(), key=lambda kv: kv[1].get('status') in ('ok', 'skipped', None)):
            checks = v.get('checks') if isinstance(v.get('checks'), list) else []
            recent = ' → '.join(f"{c.get('status')} {c.get('count', '')}".strip() for c in checks[-5:] if isinstance(c, dict))
            # Messages are stored as "中文␞English"; an ok message only repeats the count.
            hint = str(v.get('message') or '').split('␞')[0] if v.get('status') != 'ok' else ''
            rows.append([safe(k, 20), safe(v.get('status'), 20), safe(v.get('count', '—'), 8),
                         when(v.get('lastOkAt')), safe(recent, 120), safe(hint)])
        cols = ['平台', '状态', '稿件', '最近成功', '最近 5 次查询', '提示']
        keep = [i for i in range(len(cols)) if i < 4 or any(row[i] != '—' for row in rows)]
        out += ['', '**平台状态**（北京时间）', '', '| ' + ' | '.join(cols[i] for i in keep) + ' |', '|---' * len(keep) + '|']
        out += ['| ' + ' | '.join(row[i] for i in keep) + ' |' for row in rows]
    else:
        out += ['', '用户未附带诊断信息。']

    logs = [l for l in r.get('logs') or [] if isinstance(l, dict) and l.get('level') in ('warn', 'error')][-10:]
    if logs:
        lines = []
        for l in logs:
            lines.append(f"{when(l.get('at'))} {l.get('level')} {l.get('source')}: {str(l.get('msg'))[:300]}")
            frame = next((s.strip() for s in str(l.get('stack') or '').splitlines() if s.strip().startswith('at ')), '')
            if frame:
                lines.append('    ' + frame[:200])
        out += ['', '**最近的警告和错误**', fence('\n'.join(lines).replace('@', '＠'))]

    out += ['', f'[完整报告]({DETAIL}{rid})']
    return dict(title=title[:200], body='\n'.join(out), labels=[t['priority'], *labels(t)])

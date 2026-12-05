#!/usr/bin/env python3
"""把出版社 Logo 的原始 SVG 整理成官网用的 site/img/publishers/<名字>.svg（五家主要出版社另存一份到 ui/publishers/，扩展用）。

来源：Wikimedia Commons 和英文维基百科的文件页（各 Logo 的商标归各出版社所有，官网只用来说明支持哪些出版社的期刊）。
整理内容：
  - 去掉 XML 声明、注释、DOCTYPE、metadata、根元素的宽高和编辑器属性，只留 viewBox（尺寸交给 CSS）；
  - 简单的 <style> 规则（.st0{fill:#000}）展开成元素自己的 style，免得几个 SVG 内联到同一页时类名串样式；
  - 接近黑色的颜色写成 var(--logo-ink, 原色)：亮色主题保持原色，暗色主题由 CSS 把 --logo-ink 设成页面文字色，
    品牌彩色不动；没写颜色、默认黑色的图形也一样处理；
  - 可以改 viewBox 裁掉缩小后看不清的部分（例如 IEEE 下面的一行标语）；坐标保留两位小数。
用法：python3 scripts/make-logos.py <原始 SVG 所在目录>
"""
import os
import re
import sys
from xml.dom import minidom

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
OUT = os.path.join(ROOT, 'site', 'img', 'publishers')
EXT = os.path.join(ROOT, 'ui', 'publishers')  # 扩展账号页、欢迎页用的五家主要出版社
MAIN = {'ieee', 'elsevier', 'springer-nature', 'wiley', 'mdpi'}

# 输出名 → (原始文件名, 新 viewBox 或 None)
LOGOS = {
    'ieee': ('IEEE_logo.svg', '-0.3 -0.3 61.91 17'),  # 裁掉下面的「Advancing Technology for Humanity」
    'elsevier': ('Elsevier_wordmark.svg', None),
    'springer-nature': ('Springer_Nature_Logo.svg', None),
    'wiley': ('Wiley_logo.svg', None),
    'mdpi': ('MDPI-logo-black.svg', None),
    'taylor-francis': ('Taylor___Francis_logo.svg', None),
    'sage': ('SAGE_Publishing_logo_2023.svg', None),
    'oxford': ('OUP_logo.svg', None),
    'cambridge': ('Cambridge_University_Press_logo.svg', None),
    'plos': ('PLOS_logo_2012.svg', None),
}


def dark(hex_color):
    h = hex_color.lstrip('#')
    if len(h) == 3:
        h = ''.join(c * 2 for c in h)
    if len(h) != 6:
        return False
    r, g, b = (int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))
    lin = lambda c: c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b) < 0.06


def ink(color):
    c = color.strip()
    if c.lower() == 'black':
        c = '#000000'
    return f'var(--logo-ink, {c})' if c.startswith('#') and dark(c) else c


def clean(svg, viewbox):
    svg = re.sub(r'<\?xml.*?\?>|<!--.*?-->|<!DOCTYPE[^>]*>|<metadata.*?</metadata>|<title.*?</title>', '', svg, flags=re.S)
    for bad in (r'<script', r'\son[a-z]+\s*=', r'javascript:', r'<foreignObject', r'<image', r'href\s*=\s*"http'):
        if re.search(bad, svg, re.I):
            sys.exit(f'不安全的内容：{bad}')
    # 简单的 <style>：.名字{fill:色;} 展开到元素上
    rules = {}
    for block in re.findall(r'<style[^>]*>(.*?)</style>', svg, re.S):
        for name, body in re.findall(r'\.([\w-]+)\s*\{([^}]*)\}', block):
            m = re.fullmatch(r'\s*fill\s*:\s*([^;]+);?\s*', body)
            if not m:
                sys.exit(f'认不出的样式规则：.{name}{{{body}}}')
            rules[name] = m.group(1)
    svg = re.sub(r'<style[^>]*>.*?</style>', '', svg, flags=re.S)
    svg = re.sub(r'\sclass="([\w-]+)"', lambda m: f' style="fill:{rules[m.group(1)]}"' if m.group(1) in rules else '', svg)
    # 颜色：fill="..." 和 style="fill:..." 都改成 style，接近黑色的换成变量
    svg = re.sub(r'\sfill="(#[0-9a-fA-F]{3,6}|black)"', lambda m: f' style="fill:{ink(m.group(1))}"', svg)
    svg = re.sub(r'fill\s*:\s*(#[0-9a-fA-F]{3,6}|black)', lambda m: f'fill:{ink(m.group(1))}', svg)
    # 根元素：只留 viewBox；默认填充色（没写颜色的图形是黑色）也走变量
    root = re.search(r'<svg\b[^>]*>', svg).group(0)
    vb = viewbox or re.search(r'viewBox="([^"]+)"', root).group(1)
    # 图形包进 <g id="logo">：官网用 <svg viewBox><use href="…svg#logo"/></svg> 引用，CSS 变量能传进去；直接当 <img> 也能显示
    svg = svg.replace(root, f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}"><g id="logo" style="fill:var(--logo-ink, #000)">', 1)
    svg = re.sub(r'</svg>\s*$', '</g></svg>', svg.strip())
    svg = re.sub(r'\s(sodipodi|inkscape|serif):[\w-]+="[^"]*"', '', svg)
    svg = re.sub(r'<(sodipodi|inkscape):[^>]*/>|<((?:sodipodi|inkscape):[\w-]+)\b[^>]*>.*?</\2>', '', svg, flags=re.S)
    svg = re.sub(r'<defs>\s*</defs>', '', svg)
    # 坐标保留两位小数：显示时只有二三十像素高，原始文件的精度用不上（剑桥的能从 149 KB 降到三分之一）
    svg = re.sub(r'(\d+\.\d{2})\d+', r'\1', svg)
    svg = re.sub(r'>\s+<', '><', svg).strip() + '\n'
    minidom.parseString(svg)  # 整理完必须仍是合法的 XML，否则浏览器显示不出来
    return svg


def main(src):
    os.makedirs(OUT, exist_ok=True)
    for name, (file, vb) in LOGOS.items():
        with open(os.path.join(src, file), encoding='utf-8') as f:
            out = clean(f.read(), vb)
        for d in [OUT] + ([EXT] if name in MAIN else []):
            os.makedirs(d, exist_ok=True)
            with open(os.path.join(d, f'{name}.svg'), 'w', encoding='utf-8') as f:
                f.write(out)
        vb = re.search(r'viewBox="([^"]+)"', out).group(1)
        print(f'{name}.svg  {len(out) // 1024 + 1} KB  viewBox="{vb}"')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])

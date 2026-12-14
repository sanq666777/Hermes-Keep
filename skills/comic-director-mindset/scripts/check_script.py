#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""剧本硬检：原文台词逐字 / 解说配比 / 红线词 / 场次号 / 快节奏时长预算。

用法：
    python check_script.py <剧本.txt> <原文.txt> [--vo 画外音] [--red 吃人,分食,...]
                           [--target 180] [--vo-rate 4.9] [--or-rate 5.5]
                           [--max-vo 10] [--max-vo-chars 180] [--max-vo-len 14]

判读方式：
    - 「不在原文的台词行」正常应**恰好等于**定调卡开白名单的那几句；多出一句即编剧私自加词。
    - 配比按标点外字数算（与编剧常报的含标点口径不同，结论里要写清你用的口径）。
    - 时长是**估算**（字数 ÷ 语速），不含停顿与纯动作镜头；只用来判「塞不塞得进 target」，不是成片时长。
    - 以 `!!` 开头的行是越过快节奏硬线的项，逐条回读原文再决定删 / 压 / 合并。
"""
import re
import sys

PUNCT = re.compile(r'[，。！？…~、；：“”‘’\s（）()《》·\-—]')
QUOTE = re.compile(r'：“(.*)”\s*$')
DEFAULT_RED = ['吃人', '分食', '割肉', '强奸', '抢劫', '核污水', '岛国', '活死人', '旁白：', '系统', '面板', '提示音']


def norm(s):
    return re.sub(r'\s', '', s)


def chars(q):
    return len(PUNCT.sub('', q))


def main():
    args = sys.argv[1:]
    if len(args) < 2:
        print(__doc__)
        return 2
    script, source = args[0], args[1]

    opt = {'--vo': '画外音', '--red': None, '--target': 180.0,
           '--vo-rate': 4.9, '--or-rate': 5.5,
           '--max-vo': 10, '--max-vo-chars': 180, '--max-vo-len': 14}
    rest = args[2:]
    i = 0
    while i < len(rest) - 1:
        if rest[i] in opt:
            opt[rest[i]] = rest[i + 1]
        i += 2
    vo_mark = opt['--vo']
    red = [w for w in opt['--red'].split(',') if w] if opt['--red'] else list(DEFAULT_RED)
    target = float(opt['--target'])
    vo_rate = float(opt['--vo-rate'])
    or_rate = float(opt['--or-rate'])
    max_vo = int(opt['--max-vo'])
    max_vo_chars = int(opt['--max-vo-chars'])
    max_vo_len = int(opt['--max-vo-len'])

    lines = open(script, encoding='utf-8').read().split('\n')
    src = norm(open(source, encoding='utf-8').read())

    bad, vo_n, vo_c, or_n, or_c = [], 0, 0, 0, 0
    long_vo, scenes, scene_stats = [], [], []
    cur = ('(开场前)', 0, 0)
    for n, line in enumerate(lines, 1):
        s = line.strip()
        if s.startswith('场景'):
            scene_stats.append(cur)
            cur = (s[:46], 0, 0)
            scenes.append(s[:46])
        m = QUOTE.search(line)
        if not m:
            continue
        q = norm(m.group(1))
        c = chars(q)
        if vo_mark in line:
            vo_n += 1
            vo_c += c
            cur = (cur[0], cur[1] + c, cur[2])
            if c > max_vo_len:
                long_vo.append((n, c, s[:70]))
        else:
            or_n += 1
            or_c += c
            cur = (cur[0], cur[1], cur[2] + c)
            if q not in src:
                bad.append((n, s[:90]))
    scene_stats.append(cur)

    print('== 不在原文的台词行：%d 条（应恰好等于白名单句数）' % len(bad))
    for n, s in bad:
        print('  L%d  %s' % (n, s))

    tot = vo_c + or_c
    print('== 配比（标点外字数）：解说 %d 字 / %d 句；原声 %d 字 / %d 句' % (vo_c, vo_n, or_c, or_n))
    if tot:
        print('   解说 %.1f%% : 原声 %.1f%%' % (vo_c * 100.0 / tot, or_c * 100.0 / tot))

    vo_sec = vo_c / vo_rate if vo_rate else 0
    or_sec = or_c / or_rate if or_rate else 0
    talk = vo_sec + or_sec
    print('== 时长估算（解说 %.1f 字/秒 · 原声 %.1f 字/秒）' % (vo_rate, or_rate))
    print('   解说 %.1fs + 原声 %.1fs = 台词 %.1fs / target %.0fs（占 %.0f%%）'
          % (vo_sec, or_sec, talk, target, talk * 100.0 / target if target else 0))
    print('   无台词预算 %.1fs（动作/音效）' % max(target - talk, 0))
    if target and talk > target * 2.0 / 3.0:
        print('!! 台词占比 %.0f%% 超过 2/3：砍冗余解说、合并重复拍点，不要靠加镜头提速'
              % (talk * 100.0 / target))
    if vo_n > max_vo:
        print('!! 解说 %d 句 > 上限 %d 句' % (vo_n, max_vo))
    if vo_c > max_vo_chars:
        print('!! 解说 %d 字 > 上限 %d 字' % (vo_c, max_vo_chars))
    for n, c, s in long_vo:
        print('!! L%d 解说 %d 字 > %d 字：拆句或删  %s' % (n, c, max_vo_len, s))

    print('== 分场台词时长（判是否越单场上限）')
    for name, v, o in scene_stats:
        sec = (v / vo_rate if vo_rate else 0) + (o / or_rate if or_rate else 0)
        print('   %-46s 解说 %2ds + 原声 %2ds = %5.1fs' % (name, v, o, sec))

    hits = {}
    for w in red:
        rows = [n for n, l in enumerate(lines, 1) if w in l]
        if rows:
            hits[w] = rows
    print('== 红线/禁用词命中：%s' % (hits if hits else '无'))

    print('== 场次行 %d 条：' % len(scenes))
    for s in scenes:
        print('   ' + s)
    return 0


if __name__ == '__main__':
    sys.exit(main())

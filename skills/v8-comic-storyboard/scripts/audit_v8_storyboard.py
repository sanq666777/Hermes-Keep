#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Read-only deterministic audit for V8 storyboard files against source scripts.

Usage:
    python audit_v8_storyboard.py <storyboard.txt> <script.txt> [--cap 30.0] [--max-rate 6.8] [--max-shot 4.0]
"""

import argparse
import re
import sys
import unicodedata


HARD_LOCK = (
    "画面无字幕、无水印、无无关文字；非剧情所需时不出现游戏UI。"
    "禁止生成背景音乐，仅保留剧本对白、明确OS和必要物理音效。"
)

FORBIDDEN_IN_PART3 = [
    "P0", "P1", "P2", "Seedance", "韵皓", "V8", "虚幻引擎", "UE5",
    "BGM", "配乐", "背景音乐", "夜间筛光", "电影感极强", "OOC",
]


def clean_len(text: str) -> int:
    return len([
        c for c in text
        if not unicodedata.category(c).startswith("P") and c not in "…—~～ "
    ])


def extract_shot_dialogues(shot_text: str) -> list[str]:
    """Extract only spoken/OS dialogue bodies after '配音指令：', ignoring SFX quotes."""
    dlg = "".join(l for l in shot_text.splitlines() if l.startswith("声音与台词"))
    out = []
    for seg in dlg.split("配音指令：")[1:]:
        if "：“" not in seg:
            break
        k = seg.rfind("：“")
        body = seg[k + 2:]
        j = body.find("”")
        if j >= 0:
            out.append(body[:j])
    return out


def parse_locked_voices(part1_text: str) -> dict[str, str]:
    voices: dict[str, str] = {}
    m = re.search(r"【角色固定声线资产.*?】\n(.*?)(?:\n\n|\n【|$)", part1_text, re.S)
    if not m:
        return voices
    for line in m.group(1).splitlines():
        lm = re.match(r"-\s*([^：:]+)[：:]\s*(.+)", line.strip())
        if lm:
            voices[lm.group(1).strip()] = lm.group(2).strip()
    return voices


def audit(sb_path: str, script_path: str, cap: float, max_rate: float, max_shot_limit: float) -> int:
    text = open(sb_path, encoding="utf-8").read()
    script = open(script_path, encoding="utf-8").read()

    if "第三部分：【纯视频生成提示词】" not in text:
        print("FAIL: missing '第三部分：【纯视频生成提示词】'")
        return 1

    part1_sec = text.split("第二部分：【视觉资产提示词】")[0] if "第二部分：【视觉资产提示词】" in text else ""
    third = text.split("第三部分：【纯视频生成提示词】", 1)[1]
    blocks = re.split(r"(?=【视频编号\d{2}】)", third)[1:]
    n_blocks = len(blocks)
    if n_blocks == 0:
        print("FAIL: no 【视频编号XX】 blocks found")
        return 1

    locked_voices = parse_locked_voices(part1_sec)
    errors: list[str] = []
    fast_shots = []
    over_limit_shots = []
    board_dlg = ""
    total_dur = 0.0
    total_shots = 0
    peak_rate = 0.0
    peak_rate_id = ""
    peak_shot = 0.0
    peak_shot_id = ""
    v01_first_dlg: tuple[int, float] | None = None
    block_summary: dict[str, tuple[float, int]] = {}

    nums = [re.match(r"【视频编号(\d{2})】", b).group(1) for b in blocks]
    expected_nums = [f"{i:02d}" for i in range(1, n_blocks + 1)]
    if nums != expected_nums:
        errors.append(f"Video numbering non-continuous: {nums}")

    hard_lock_count = third.count(HARD_LOCK)
    if hard_lock_count != n_blocks:
        errors.append(f"Hard lock count {hard_lock_count} != {n_blocks}")

    handoffs = re.findall(r"【承接视频编号(\d{2})】", third)
    expected_handoffs = [f"{i:02d}" for i in range(1, n_blocks)]
    if n_blocks > 1 and handoffs != expected_handoffs:
        errors.append(f"Handoff blocks {handoffs} != {expected_handoffs}")

    for b in blocks:
        num = re.match(r"【视频编号(\d{2})】", b).group(1)
        m_decl = re.search(r"总时长：([\d.]+)秒", b)
        if not m_decl:
            errors.append(f"V{num} missing 总时长")
            continue
        decl = float(m_decl.group(1))
        b_clean = b.split("【承接视频编号")[0]
        parts = re.split(r"(?=【镜头\d{2}】)", b_clean)[1:]
        ds = []
        for i, part in enumerate(parts, 1):
            h = re.match(r"【镜头(\d{2})】([\d.]+)s", part)
            if not h or int(h.group(1)) != i:
                errors.append(f"V{num} shot numbering error at index {i}")
                continue
            d = float(h.group(2))
            ds.append(d)
            if d > peak_shot:
                peak_shot, peak_shot_id = d, f"V{num}S{i:02d}"
            if d > max_shot_limit + 1e-6:
                over_limit_shots.append((f"V{num}S{i:02d}", d))

            header_line = part.splitlines()[0]
            if "运镜动机：" not in header_line:
                errors.append(f"V{num}S{i:02d} missing 运镜动机：")
            if "结束落点：" not in header_line:
                errors.append(f"V{num}S{i:02d} missing 结束落点：")
            for key in ("构图（开镜静态）：", "画面进程：", "表演与互动：", "声音与台词："):
                if key not in part:
                    errors.append(f"V{num}S{i:02d} missing {key}")

            for sl in (l for l in part.splitlines() if l.startswith("声音与台词：")):
                for seg in sl.split("配音指令：")[1:]:
                    head = seg.split("；")[0]
                    fields = head.split("|")
                    if len(fields) != 4:
                        errors.append(f"V{num}S{i:02d} voice fields={len(fields)}: {head[:50]}")
                    elif locked_voices:
                        role, vtype = fields[0].strip(), fields[1].strip()
                        if role in locked_voices and vtype != locked_voices[role]:
                            errors.append(f"V{num}S{i:02d} voice drift for {role}")
                if "内心OS：“" in sl:
                    if "声音类型：内心OS" not in sl or "全程闭口" not in sl:
                        errors.append(f"V{num}S{i:02d} OS missing closed-mouth lock")

            dts = extract_shot_dialogues(part)
            if num == "01" and dts and v01_first_dlg is None:
                v01_first_dlg = (i, round(sum(ds[:-1]), 1))
            board_dlg += "".join(dts)
            ch = sum(clean_len(x) for x in dts)
            if ch:
                rate = ch / d
                if rate > peak_rate:
                    peak_rate, peak_rate_id = rate, f"V{num}S{i:02d} ({ch}ch/{d}s)"
                if rate > max_rate + 1e-6:
                    fast_shots.append((f"V{num}S{i:02d}", d, ch, round(rate, 2)))

        s_sum = round(sum(ds), 1)
        if abs(s_sum - decl) > 0.05:
            errors.append(f"V{num} sum {s_sum} != decl {decl}")
        if s_sum > cap + 1e-6:
            errors.append(f"V{num} over cap {cap}s: {s_sum}s")
        total_dur = round(total_dur + s_sum, 1)
        total_shots += len(ds)
        block_summary[num] = (decl, len(ds))

        head_sec = b_clean.split("【镜头01】")[0]
        for sec_name in ("【场景与连续状态】", "【光线】"):
            m = re.search(sec_name + r"(.*?)(?=\n【|$)", head_sec, re.S)
            if not m:
                errors.append(f"V{num} missing {sec_name}")
                continue
            sec_txt = m.group(1)
            if "场景A｜" in sec_txt:
                covered = set()
                for line in sec_txt.splitlines():
                    if re.match(r"场景[A-Z]｜", line):
                        hdr = line.split("：")[0]
                        for a, b2 in re.findall(r"(\d{2})—(\d{2})", hdr):
                            covered.update(range(int(a), int(b2) + 1))
                        for tok in re.findall(r"(?<!—)(\d{2})(?!—)", hdr):
                            covered.add(int(tok))
                if covered != set(range(1, len(ds) + 1)):
                    errors.append(f"V{num} {sec_name} shot ranges {sorted(covered)} != 1..{len(ds)}")

    if part1_sec:
        for num, (decl, nsh) in block_summary.items():
            pat = f"视频编号{num}（{decl:.1f}s｜{nsh}镜"
            if pat not in part1_sec:
                errors.append(f"Part 1 director table drift: expected '{pat}'")

    third_no_lock = third.replace(HARD_LOCK, "")
    for bad in FORBIDDEN_IN_PART3:
        if bad.isascii():
            # Word/alnum boundary prevents 'P0' from matching episode codes like 'EP03'
            hit = re.search(rf"(?<![A-Za-z0-9]){re.escape(bad)}(?![A-Za-z0-9])", third_no_lock)
        else:
            hit = bad in third_no_lock
        if hit:
            errors.append(f"Forbidden/meta term '{bad}' found in Part 3")

    quoted = re.findall(r"：“(.*)”\s*$", script, flags=re.M)
    script_dlg = "".join(quoted)
    dlg_exact = script_dlg == board_dlg
    if not dlg_exact:
        for i, (a, b2) in enumerate(zip(script_dlg, board_dlg)):
            if a != b2:
                errors.append(
                    f"Dialogue diff at char {i}: script={script_dlg[max(0,i-15):i+25]!r} "
                    f"vs board={board_dlg[max(0,i-15):i+25]!r}"
                )
                break
        if len(script_dlg) != len(board_dlg):
            errors.append(f"Dialogue length diff: script={len(script_dlg)} vs board={len(board_dlg)}")

    print(f"Blocks: {n_blocks} ({nums[0]}..{nums[-1]}) | Shots: {total_shots} | Total: {total_dur:.1f}s | Avg: {total_dur/total_shots:.2f}s")
    print(f"Peak shot: {peak_shot:.1f}s ({peak_shot_id}) | >{max_shot_limit:.1f}s: {over_limit_shots}")
    print(f"Peak speech rate: {peak_rate:.2f} ch/s ({peak_rate_id}) | >{max_rate:.1f}: {fast_shots}")
    print(f"Dialogue exact match: {dlg_exact} ({len(board_dlg)}/{len(script_dlg)} chars, {len(quoted)} lines)")
    print(f"Hard locks: {hard_lock_count}/{n_blocks} | Handoffs: {len(handoffs)}/{max(0, n_blocks - 1)}")
    if v01_first_dlg is not None:
        s_idx, s_t = v01_first_dlg
        warn = " [WARN: delayed opening dialogue — verify no env/prop padding]" if s_idx > 1 else ""
        print(f"V01 first dialogue: S{s_idx:02d} (t={s_t:.1f}s){warn}")
    if errors or fast_shots:
        print("FAIL:")
        for e in errors:
            print("  -", e)
        for fs in fast_shots:
            print("  - fast speech:", fs)
        return 1
    print("PASS: all checks clean.")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description="Read-only audit for V8 storyboard files.")
    ap.add_argument("storyboard", help="Path to storyboard .txt")
    ap.add_argument("script", help="Path to source script .txt")
    ap.add_argument("--cap", type=float, default=15.0, help="Per-video duration cap in seconds (default: 15.0)")
    ap.add_argument("--max-rate", type=float, default=6.8, help="Max clean chars/sec for dialogue (default: 6.8)")
    ap.add_argument("--max-shot", type=float, default=4.0, help="Exception threshold for single-shot duration (default: 4.0)")
    args = ap.parse_args()
    return audit(args.storyboard, args.script, args.cap, args.max_rate, args.max_shot)


if __name__ == "__main__":
    sys.exit(main())

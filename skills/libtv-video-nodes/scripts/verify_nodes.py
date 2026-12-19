#!/usr/bin/env python3
"""核对 LibTV 画布：每个视频节点的参考图/引用/参数，以及全画布排布是否成宫格。

用法:
    python verify_nodes.py <画布UUID>            # 参数与引用
    python verify_nodes.py <画布UUID> --layout   # 追加排布（重叠、行列）检查
    python verify_nodes.py <画布UUID> --ban 白闪 --ban 白光   # 追加废弃术语扫描

依赖: libtv CLI 已登录（~/.libtv/credentials.json）。
"""
import subprocess
import json
import os
import re
import sys

API = "https://api.liblib.tv/api/canvas/project/detail"
MODEL = "HappyWan"


def run(args):
    r = subprocess.run(args, capture_output=True, text=True,
                       encoding="utf-8", errors="replace", timeout=120)
    if r.returncode != 0:
        raise RuntimeError(f"{' '.join(args)} -> {r.stderr[:300]}")
    return json.loads(r.stdout)


def token():
    p = os.path.expanduser("~/.libtv/credentials.json")
    return json.load(open(p, encoding="utf-8"))["usertoken"]


def canvas(project):
    """读画布详情。CLI 不返回坐标，必须走这个接口。鉴权头是 token，不是 usertoken。"""
    r = subprocess.run(["curl", "-s", f"{API}?uuid={project}",
                        "-H", f"token: {token()}"],
                       capture_output=True, text=True, encoding="utf-8", timeout=60)
    d = json.loads(r.stdout)
    if d.get("code") != 0:
        raise RuntimeError(f"画布读取失败: {d.get('code')} {d.get('msg')}")
    return d["data"]


def refs_in(prompt, imgs):
    """识别全能参考 {{Mixed N}} 与纯图 {{Image N}}（N 为 imageList 的 1-based 下标）。
    {{Node i-xxx}} 在 mixed2video batch 写入时不会渲染成蓝色 @ 标签，必须单独报错拦截。"""
    ids = set()
    for n in re.findall(r"\{\{(?:Mixed|Image) (\d+)\}\}", prompt):
        i = int(n) - 1
        if 0 <= i < len(imgs):
            ids.add(imgs[i]["nodeId"])
    return ids


def check_nodes(project, bans=()):
    # 直接读 project/detail 原始节点数据，避免 `libtv node` CLI 回读时把 {{Mixed N}} 反译成 {{Node i-xxx}} 导致误报。
    raw_nodes = canvas(project)["nodeList"]
    # 画布上可能有人手动复制的「V01_… - 副本」节点：同名不同 nodeKey、没挂图、提示词是旧的。
    # 不排除会让 19 个节点变成 20 条，验收报出「问题 20/19」这种自相矛盾的数字。
    # 副本是主人的东西，不删不改不重灌。
    vids = sorted([n for n in raw_nodes
                   if n.get("type") == 3 and "副本" not in n.get("name", "")],
                  key=lambda x: x["name"])
    if not vids:
        print("没有视频节点")
        return 1

    print(f"{'编号':<8}{'时长':<6}{'图':<4}{'引用':<6}结果")
    print("-" * 72)
    bad = []
    for n in vids:
        data = json.loads(n["data"]) if isinstance(n.get("data"), str) else n.get("data", {})
        p = data["params"]
        prompt = p.get("prompt", "")
        imgs = p.get("imageList") or []
        s = p.get("settings", {})

        mentioned = refs_in(prompt, imgs)
        attached = {i["nodeId"] for i in imgs}

        problems = []
        if attached != mentioned:
            extra = attached - mentioned
            missing = mentioned - attached
            if extra:
                labels = [i["label"] for i in imgs if i["nodeId"] in extra]
                problems.append(f"连了但没引用: {labels}")
            if missing:
                problems.append(f"引用了但没连: {sorted(missing)}")
        if "{{Node" in prompt or "\u2060" in prompt:
            problems.append("残留未转换的 {{Node}} 或 \\u2060（mixed2video 必须用 {{Mixed N}}）")
        if not imgs:
            problems.append("没有参考图")
        if len(imgs) > 50:
            problems.append(f"参考图 {len(imgs)} 张，上限 50")
        # 主人定的参考模式：一律全能参考，不用纯图模式
        if p.get("modeType") != "mixed2video":
            problems.append(f"modeType={p.get('modeType')}（必须 mixed2video 全能参考）")
        if MODEL.lower() not in str(p.get("model", "")).lower():
            problems.append(f"model={p.get('model')}")
        if s.get("ratio") != "16:9":
            problems.append(f"ratio={s.get('ratio')}")
        if str(s.get("resolution", "")).upper() != "480P":
            problems.append(f"resolution={s.get('resolution')}")
        # 音轨必须 on。设 off 会把台词/OS/物理音效一起废掉，不是「只禁 BGM」。
        if s.get("enableSound") != "on":
            problems.append(f"enableSound={s.get('enableSound')}（必须 on）")
        dur = s.get("duration")
        if not isinstance(dur, int) or not 2 <= dur <= 30:
            problems.append(f"duration={dur}")
        if "【项目规格】" in prompt or "目标平台：" in prompt:
            problems.append("提示词残留【项目规格】/目标平台（平台/模型/比例只在节点参数里设，勿写入提示词）")
        if "画面无字幕、无水印、无无关文字" not in prompt:
            problems.append("缺全局视觉硬锁")
        if "禁止生成任何背景音乐" not in prompt or "No background music" not in prompt:
            problems.append("缺中英双语零 BGM 硬锁")
        # 换过转场/运镜/光影写法后，旧术语若还残留在提示词里，模型会收到互斥指令。
        # 参数全对也可能出废片，属于静默错误，必须单独扫；剥除首尾零 BGM 硬锁避免误伤「配乐」「旋律」等 --ban 词。
        body_for_ban = re.sub(r"禁止生成任何背景音乐.*?physical SFX only\.", "", prompt)
        body_for_ban = body_for_ban.replace("画面无字幕、无水印、无无关文字；非剧情所需时不出现游戏UI。禁止生成背景音乐，仅保留剧本对白、明确OS和必要物理音效。", "")
        for w in bans:
            if w in body_for_ban:
                problems.append(f"残留废弃术语「{w}」×{body_for_ban.count(w)}")

        m = re.match(r"(V\d+)", n["name"])
        label = m.group(1) if m else n["name"][:8]
        if problems:
            bad.append((label, problems))
            print(f"{label:<8}{str(dur):<6}{len(imgs):<4}{len(mentioned):<6}✗")
            for prob in problems:
                print(f"          - {prob}")
        else:
            print(f"{label:<8}{str(dur):<6}{len(imgs):<4}{len(mentioned):<6}✓")

    print()
    if bad:
        print(f"不合规 {len(bad)}/{len(vids)}")
        return 1
    print(f"全部 {len(vids)}/{len(vids)} 合规")
    return 0


def check_layout(project):
    """排布检查：坐标不能重复、视频编号顺序要按行读得出来、参考图不能混进视频区。"""
    data = canvas(project)
    nodes = data["nodeList"]
    pos = {n["nodeKey"]: (int(float(n["position"]["positionX"])),
                          int(float(n["position"]["positionY"]))) for n in nodes}

    pts = list(pos.values())
    dup = {p for p in pts if pts.count(p) > 1}
    print(f"节点 {len(nodes)}，重叠坐标 {len(dup)}" + (f" -> {sorted(dup)}" if dup else ""))

    vids = sorted([n for n in nodes if re.match(r"V\d+_", n["name"])], key=lambda n: n["name"])
    if vids:
        rows = {}
        for n in vids:
            x, y = pos[n["nodeKey"]]
            rows.setdefault(y, []).append((x, n["name"][:3]))
        print("视频区（按行）:")
        expect = 1
        order_ok = True
        for y in sorted(rows):
            row = sorted(rows[y])
            got = [t for _, t in row]
            print(f"  y={y:>5}: {got}")
            if got != [f"V{i:02d}" for i in range(expect, expect + len(got))]:
                order_ok = False
            expect += len(got)
        print("  编号顺序：" + ("从左到右、从上到下连续 ✓" if order_ok else "✗ 不是 V01 起顺序铺排"))

    vx = [pos[n["nodeKey"]][0] for n in vids]
    refs = [n for n in nodes if n["name"].startswith("REF-")]
    if vids and refs:
        rx = [pos[n["nodeKey"]][0] for n in refs]
        print(f"  参考图 x 区间 {min(rx)}–{max(rx)}，视频 x 起点 {min(vx)}"
              + ("（未混区 ✓）" if min(rx) < min(vx) else "（✗ 参考图混进视频区）"))

    # 间距检查：节点不许贴在一起。视频节点固定 610×350，留白 < 200 就算贴边。
    MIN_GAP = 200
    tight = []
    by_row = {}
    for n in vids:
        x, y = pos[n["nodeKey"]]
        by_row.setdefault(y, []).append((x, n["name"][:3]))
    for y, row in by_row.items():
        row.sort()
        for (x1, a), (x2, b) in zip(row, row[1:]):
            gap = x2 - (x1 + 610)
            if gap < MIN_GAP:
                tight.append(f"{a}→{b} 横间距 {gap}")
    by_col = {}
    for n in vids:
        x, y = pos[n["nodeKey"]]
        by_col.setdefault(x, []).append((y, n["name"][:3]))
    for x, col in by_col.items():
        col.sort()
        for (y1, a), (y2, b) in zip(col, col[1:]):
            gap = y2 - (y1 + 350)
            if gap < MIN_GAP:
                tight.append(f"{a}→{b} 纵间距 {gap}")
    print(f"  间距不足（<{MIN_GAP}px）: {len(tight)}" + (f" -> {tight}" if tight else " ✓"))

    conns = data.get("connectionList") or []
    inc = {}
    for c in conns:
        inc.setdefault(c["target"], set()).add(c["source"])
    mismatch = []
    for n in vids:
        d = json.loads(n["data"])
        attached = {i["nodeId"] for i in (d.get("params", {}).get("imageList") or [])}
        if attached != inc.get(n["nodeKey"], set()):
            mismatch.append(n["name"][:8])
    print(f"连线与 imageList 不一致: {len(mismatch)}" + (f" -> {mismatch}" if mismatch else " ✓"))
    return 0 if not dup and not mismatch and not tight else 1


if __name__ == "__main__":
    args = [a for a in sys.argv[1:]]
    bans = [args[i + 1] for i, a in enumerate(args[:-1]) if a == "--ban"]
    plain = [a for a in args if not a.startswith("--")]
    plain = [a for a in plain if a not in bans]
    if not plain:
        print(__doc__)
        sys.exit(2)
    rc = check_nodes(plain[0], bans)
    if "--layout" in args:
        print()
        rc = check_layout(plain[0]) or rc
    sys.exit(rc)

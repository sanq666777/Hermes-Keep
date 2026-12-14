"""资产成图规格 + 可读缩图 一键核验。

用途：复核 comic-character / comic-scene 交付的 PNG 时，先跑这个脚本，再进 vision。
它做两件 vision 前必须做的事：
  1. 读出真实像素与长宽比，报出与目标比例（9:16 / 16:9）的偏差百分比；
  2. 生成长边 <=1600 的 JPEG 副本（原图长边 >2000 或体积 >3MB 时 vision 会超时/502）。

用法：
  python check_assets.py <文件或目录> [更多路径...] [--ratio 9:16] [--scratch <目录>]

例：
  python check_assets.py "C:/Users/Administrator/Desktop/斩尽诡夜/人物资产" --ratio 9:16
  python check_assets.py ".../场景资产" --ratio 16:9

退出码：0 = 全部合规；1 = 有比例偏差超阈或读不出尺寸。
偏差阈值默认 1%（--tol 可改）。比例偏差本身不一定退货，但必须报出来让导演裁决。
"""

import argparse
import os
import struct
import sys

PNG_SIG = b"\x89PNG\r\n\x1a\n"

def png_size(path):
    with open(path, "rb") as f:
        head = f.read(33)
    if head[:8] != PNG_SIG or head[12:16] != b"IHDR":
        return None
    w, h = struct.unpack(">II", head[16:24])
    return w, h

def collect(paths):
    out = []
    for p in paths:
        p = os.path.normpath(p)
        if os.path.isdir(p):
            for name in sorted(os.listdir(p)):
                if name.lower().endswith(".png"):
                    out.append(os.path.join(p, name))
        elif os.path.isfile(p):
            out.append(p)
        else:
            print(f"[skip] 不存在: {p}")
    return out

def target_ratio(spec):
    a, b = spec.split(":")
    return float(a) / float(b)

def downscale(src, scratch, max_edge=1600):
    try:
        from PIL import Image
    except Exception:
        return None
    os.makedirs(scratch, exist_ok=True)
    stem = os.path.splitext(os.path.basename(src))[0]
    dst = os.path.join(scratch, stem + "_small.jpg")
    im = Image.open(src).convert("RGB")
    im.thumbnail((max_edge, max_edge))
    im.save(dst, quality=88)
    return dst

def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("paths", nargs="+")
    ap.add_argument("--ratio", default="9:16", help="目标长宽比，如 9:16 或 16:9")
    ap.add_argument("--tol", type=float, default=1.0, help="允许偏差百分比，默认 1")
    ap.add_argument("--scratch", default=None, help="缩图输出目录；默认 TMPDIR 下 asset_small")
    ap.add_argument("--no-downscale", action="store_true")
    args = ap.parse_args(argv)

    want = target_ratio(args.ratio)
    scratch = args.scratch or os.path.join(
        os.environ.get("TMPDIR") or os.environ.get("TEMP") or ".", "asset_small"
    )

    files = collect(args.paths)
    if not files:
        print("没找到 PNG。")
        return 1

    bad = 0
    print(f"目标比例 {args.ratio} = {want:.4f}，容差 {args.tol}%")
    print(f"{'文件':<44}{'像素':>13}{'比例':>9}{'偏差':>9}  缩图")
    for f in files:
        size = png_size(f)
        if not size:
            print(f"{os.path.basename(f):<44}{'读不出尺寸':>31}")
            bad += 1
            continue
        w, h = size
        ratio = w / h
        dev = (ratio - want) / want * 100.0
        flag = "" if abs(dev) <= args.tol else "  <== 偏差超阈"
        if abs(dev) > args.tol:
            bad += 1
        small = "-"
        if not args.no_downscale:
            small = downscale(f, scratch) or "(无 PIL，跳过)"
        print(f"{os.path.basename(f):<44}{w}x{h:>8}{ratio:>9.4f}{dev:>8.2f}%  {small}{flag}")

    print()
    if bad:
        print(f"{bad} 个文件需处理。比例偏差不一定退货，但必须报给导演裁决。")
        return 1
    print(f"全部 {len(files)} 个文件比例合规。下一步：逐张串行 vision_analyze 读缩图。")
    return 0

if __name__ == "__main__":
    sys.exit(main())

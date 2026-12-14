"""
直接走 batch 接口写入节点提示词，并轮询回读确认没被网页端覆盖。

为什么不用 `libtv node --prompt`：主人开着画布时，浏览器会自动把旧节点数据整份存回去，
把 CLI 刚写的覆盖掉，而 CLI 每次都返回 OK。走同一套 batch 接口 + 回读轮询能当场发现。

用法：
    python inject_prompts.py <画布UUID> <prompts.json> [--probe 贴头跟拍] [--rounds 4] [--interval 5]

prompts.json 格式（nodeKey -> 完整提示词）：
    {"v-vaHTE6vjyA": "【项目规格】...", "v-XXXX": "..."}

提示词不要用命令行参数传（含反引号/换行会被 shell 拆坏），一律走 json 文件。
"""
import json
import os
import sys
import time
import urllib.request

API = "https://api.liblib.tv"
CRED = os.path.expanduser("~/.libtv/credentials.json")


def token():
    with open(CRED, encoding="utf-8") as f:
        return json.load(f)["usertoken"]


def call(path, body=None):
    url = API + path
    data = None if body is None else json.dumps(body, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(url, data=data, method="POST" if body is not None else "GET")
    # 鉴权头就叫 token，不是 Authorization；写错返回 10001 用户未授权
    req.add_header("token", token())
    if data is not None:
        req.add_header("Content-Type", "application/json")
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode("utf-8"))


def canvas(uuid):
    return call(f"/api/canvas/project/detail?uuid={uuid}")["data"]


def inject(uuid, prompts):
    """只换 params.prompt，节点其余字段原样带回去。"""
    nodes = {n["nodeKey"]: n for n in canvas(uuid)["nodeList"]}
    now = int(time.time() * 1000)
    updates, missing = [], []
    for key, prompt in prompts.items():
        node = nodes.get(key)
        if node is None:
            missing.append(key)
            continue
        d = json.loads(node["data"])
        d.setdefault("params", {})["prompt"] = prompt
        d["_updatedAtMs"] = now
        updates.append({
            "nodeKey": key,
            "projectUuid": uuid,
            "type": node["type"],
            "name": node["name"],
            "position": node["position"],
            "parentKey": "",
            "data": json.dumps(d, ensure_ascii=False),
        })
    for key in missing:
        print(f"  ! 画布上没有 nodeKey={key}（同名副本不等于正本，先 node list 核对）")
    if not updates:
        return 0, len(missing)
    resp = call("/api/canvas/nodes/batch", {"projectUuid": uuid, "nodes": {"update": updates}, "connections": {}})
    if resp.get("code") != 0:
        print(f"  ! batch 失败: {resp}")
        return 0, len(missing)
    print(f"  写入 {len(updates)} 个节点")
    return len(updates), len(missing)


def poll(uuid, prompts, probes, rounds, interval):
    """回读确认没被网页端覆盖。probes 为每个节点的新版特征串。"""
    ok = True
    for i in range(rounds):
        time.sleep(interval)
        got = {n["nodeKey"]: json.loads(n["data"]) for n in canvas(uuid)["nodeList"]}
        bad = []
        for key, want in prompts.items():
            cur = (got.get(key) or {}).get("params", {}).get("prompt", "")
            if len(cur) != len(want):
                bad.append(f"{key} 长度 {len(cur)}≠{len(want)}")
            for p in probes:
                if p in want and p not in cur:
                    bad.append(f"{key} 缺特征串「{p}」")
        tag = "稳定" if not bad else "被覆盖/异常: " + "; ".join(bad[:3])
        print(f"  [{(i + 1) * interval}s] {tag}")
        if bad:
            ok = False
    return ok


def main():
    if len(sys.argv) < 3:
        print(__doc__)
        return 2
    uuid, path = sys.argv[1], sys.argv[2]
    probes, rounds, interval = [], 4, 5
    rest = sys.argv[3:]
    i = 0
    while i < len(rest):
        if rest[i] == "--probe":
            probes.append(rest[i + 1]); i += 2
        elif rest[i] == "--rounds":
            rounds = int(rest[i + 1]); i += 2
        elif rest[i] == "--interval":
            interval = int(rest[i + 1]); i += 2
        else:
            i += 1
    with open(path, encoding="utf-8") as f:
        prompts = json.load(f)
    print(f"注入 {len(prompts)} 个节点 -> {uuid}")
    n, miss = inject(uuid, prompts)
    if not n:
        return 1
    if not poll(uuid, prompts, probes, rounds, interval):
        print("\n没写住：让主人先关掉/刷新画布页面再重灌。页面开着时自动保存会一直把旧数据推回来。")
        return 1
    print("\n写住。提醒主人：先刷新画布页面（F5）再点生成，否则页面内存里还是旧提示词。")
    return 0


if __name__ == "__main__":
    sys.exit(main())

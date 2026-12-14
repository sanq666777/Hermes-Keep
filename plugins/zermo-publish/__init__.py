"""zermo-publish: the publish center's local service (accounts, uploads, direct publishing to
Douyin / Channels / Xiaohongshu), as one unified plugin package.

Nothing runs at startup and no agent tool is registered: the publish page (desktop/plugin.js) asks
the backend route ``/api/plugins/zermo-publish/ensure`` to start the Node service the first time it
is opened, then talks to the service directly. The service and its data live in
``<HERMES_HOME>/distribution``.
"""

from __future__ import annotations

import json
import logging
import os
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path
from typing import Optional

logger = logging.getLogger(__name__)

PORT = int(os.environ.get("HERMES_DIST_PORT") or 3781)
BASE = f"http://127.0.0.1:{PORT}"
SERVICE_DIR = Path(__file__).resolve().parent / "service"
SERVER_JS = SERVICE_DIR / "server.js"
_lock = threading.Lock()
_process: Optional[subprocess.Popen] = None


def _home() -> Path:
    from hermes_constants import get_default_hermes_root

    return Path(get_default_hermes_root())


def _tools_dirs() -> list[Path]:
    dirs = []
    for base in (Path(sys.base_prefix), Path(sys.executable).resolve().parent, Path(sys.prefix)):
        for parent in (base, *base.parents[:3]):
            if parent.name == "tools" and parent.is_dir():
                dirs.append(parent)
            if (parent / "tools").is_dir():
                dirs.append(parent / "tools")
    return list(dict.fromkeys(dirs))


def _node() -> Optional[str]:
    if os.environ.get("HERMES_NODE") and Path(os.environ["HERMES_NODE"]).is_file():
        return os.environ["HERMES_NODE"]
    for tools in _tools_dirs():
        for pattern in ("node-*/node.exe", "node-*/bin/node"):
            found = sorted(tools.glob(pattern))
            if found:
                return str(found[-1])
    return shutil.which("node")


def _chromium() -> str:
    for tools in [_home() / "tools", *_tools_dirs()]:
        for entry in sorted(tools.glob("chromium-*")):
            for sub in ("chrome-win64/chrome.exe", "chrome-win/chrome.exe"):
                if (entry / sub).is_file():
                    return str(entry / sub)
    return ""


def health(timeout: float = 1.5) -> Optional[dict]:
    try:
        with urllib.request.urlopen(BASE + "/health", timeout=timeout) as res:
            return json.loads(res.read().decode("utf-8", "replace"))
    except Exception:
        return None


def ensure(timeout: float = 20.0) -> dict:
    """Start the service if it is down; idempotent."""
    global _process
    info = health()
    if info:
        return {"ok": True, "service": info}
    with _lock:
        info = health()
        if info:
            return {"ok": True, "service": info}
        node = _node()
        if not node or not SERVER_JS.is_file():
            return {"ok": False, "error": f"缺少 node 或服务文件（node={node}）"}
        dist = _home() / "distribution"
        dist.mkdir(parents=True, exist_ok=True)
        env = os.environ.copy()
        env.update(HERMES_HOME=str(_home()), HERMES_DIST_DATA=str(dist), HERMES_DIST_PORT=str(PORT))
        chromium = _chromium()
        if chromium:
            env.setdefault("HERMES_CHROMIUM", chromium)
        vendor = SERVICE_DIR / "vendor" / "playwright-core"
        if (vendor / "package.json").is_file():
            env.setdefault("HERMES_PLAYWRIGHT", str(vendor))
        log = open(dist / "service-boot.log", "a", encoding="utf-8")
        _process = subprocess.Popen(
            [node, str(SERVER_JS)], cwd=str(SERVICE_DIR), stdin=subprocess.DEVNULL, stdout=log, stderr=log, env=env,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0)
        deadline = time.time() + timeout
        while time.time() < deadline:
            info = health()
            if info:
                logger.info("zermo-publish service ready on %s", PORT)
                return {"ok": True, "service": info}
            if _process.poll() is not None:
                return {"ok": False, "error": f"服务退出了（{_process.returncode}），看 distribution/service-boot.log"}
            time.sleep(0.4)
        return {"ok": False, "error": "服务没在时限内起来"}


def register(ctx) -> None:
    """No tools, no startup work: the publish page starts the service on demand."""
    return None

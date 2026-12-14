"""zermo-director: the director's console (local CozyClay 3D previs studio, AGPL, installed on first
use by scripts/studio.mjs). The page (desktop/plugin.js) asks the backend routes to install / start /
stop it; the comic director drives it through the stdio MCP bridge scripts/bridge.mjs, wired into
that one profile's config. Nothing runs at app startup."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Optional

SCRIPTS = Path(__file__).resolve().parent / "scripts"
STUDIO = SCRIPTS / "studio.mjs"


def _home() -> Path:
    from hermes_constants import get_default_hermes_root

    return Path(get_default_hermes_root()) / "director"


def node() -> Optional[str]:
    for base in (Path(sys.base_prefix), Path(sys.executable).resolve().parent):
        for parent in (base, *base.parents[:3]):
            tools = parent if parent.name == "tools" else parent / "tools"
            found = sorted(tools.glob("node-*/node.exe")) + sorted(tools.glob("node-*/bin/node"))
            if found:
                return str(found[-1])
    return shutil.which("node")


def run(verb: str, timeout: float = 900.0) -> dict:
    exe = node()
    if not exe:
        return {"ok": False, "error": "找不到 node"}
    home = _home()
    home.mkdir(parents=True, exist_ok=True)
    env = dict(os.environ, ZERMO_DIRECTOR_HOME=str(home))
    try:
        proc = subprocess.run([exe, str(STUDIO), verb], env=env, capture_output=True, text=True, timeout=timeout,
                              creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0)
    except subprocess.TimeoutExpired:
        return {"ok": False, "error": f"studio {verb} 超时"}
    if proc.returncode != 0:
        return {"ok": False, "error": (proc.stderr or proc.stdout).strip()[-400:] or f"studio {verb} exited {proc.returncode}"}
    out: dict = {"ok": True}
    lines = [ln for ln in proc.stdout.strip().splitlines() if ln.strip()]
    if verb == "status" and lines:
        try:
            out.update(json.loads(lines[-1]))
        except ValueError:
            pass
    return out


def register(ctx) -> None:
    return None

"""Backend routes for the director page: /api/plugins/zermo-director/{status,install,open,close}."""

from __future__ import annotations

import importlib.util
import threading
from pathlib import Path

from fastapi import APIRouter

_INIT = Path(__file__).resolve().parents[1] / "__init__.py"
_spec = importlib.util.spec_from_file_location("hermes_dashboard_zermo_director_service", _INIT)
assert _spec is not None and _spec.loader is not None
_studio = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_studio)

router = APIRouter()
_installing = threading.Lock()


@router.get("/status")
def status():
    result = _studio.run("status", timeout=60)
    result["installing"] = _installing.locked()
    return result


@router.post("/install")
def install():
    with _installing:
        return _studio.run("install")


@router.post("/open")
def open_studio():
    return _studio.run("ensure", timeout=300)


@router.post("/close")
def close_studio():
    return _studio.run("stop", timeout=60)

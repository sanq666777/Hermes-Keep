"""Backend routes for the publish page: /api/plugins/zermo-publish/{health,ensure}."""

from __future__ import annotations

import importlib.util
from pathlib import Path

from fastapi import APIRouter

_INIT = Path(__file__).resolve().parents[1] / "__init__.py"
_spec = importlib.util.spec_from_file_location("hermes_dashboard_zermo_publish_service", _INIT)
assert _spec is not None and _spec.loader is not None
_service = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_service)

router = APIRouter()


@router.get("/health")
def service_health():
    info = _service.health()
    return {"ok": bool(info), "service": info or {}}


@router.post("/ensure")
def service_ensure():
    return _service.ensure()

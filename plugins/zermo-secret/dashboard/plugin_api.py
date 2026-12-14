"""Backend routes for the masked secret card: /api/plugins/zermo-secret/{status,submit,cancel,delete}."""

from __future__ import annotations

import importlib.util
from pathlib import Path
from typing import Any

from fastapi import APIRouter
from pydantic import BaseModel

_VAULT_PY = Path(__file__).resolve().parents[1] / "vault.py"
_spec = importlib.util.spec_from_file_location("zermo_secret_vault_mod", _VAULT_PY)
assert _spec is not None and _spec.loader is not None
_vault_mod = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_vault_mod)

router = APIRouter()


class SubmitPayload(BaseModel):
    id: str
    name: str = ""
    label: str = ""
    values: dict[str, Any]


class CancelPayload(BaseModel):
    id: str


class DeletePayload(BaseModel):
    id: str = ""
    name: str = ""


@router.get("/status")
def secret_status(id: str, name: str = ""):
    return _vault_mod.get_vault().card_status(id, name=name)


@router.post("/submit")
def secret_submit(payload: SubmitPayload):
    return _vault_mod.get_vault().submit_card(payload.id, payload.values, name=payload.name, label=payload.label)


@router.post("/cancel")
def secret_cancel(payload: CancelPayload):
    return _vault_mod.get_vault().cancel_card(payload.id)


@router.post("/delete")
def secret_delete(payload: DeletePayload):
    return _vault_mod.get_vault().delete_secret(payload.name or payload.id)

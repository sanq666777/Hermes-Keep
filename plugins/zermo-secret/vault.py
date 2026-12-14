"""In-memory-only ephemeral secret vault + trace scrubber for zermo-secret.

Secrets live ONLY in process RAM (never written to disk, never injected into chat history or MEMORY.md).
After the task finishes, ``wipe()`` zeroes out RAM entries and scrubs any accidental plaintext traces
from ``state.db`` and ``memories/``.
"""

from __future__ import annotations

import os
import secrets
import sqlite3
import sys
import threading
import time
from pathlib import Path
from typing import Any, Optional

_TTL_SECONDS = 15 * 60  # 15 minutes auto-expiry
_MASK = "[已销毁的敏感信息]"
_OUTPUT_MASK = "••••••••（已脱敏）"


class _SecretVault:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        # secret_id -> dict(id, label, fields, purpose, status, values, created_at, expires_at, wiped_at)
        self._items: dict[str, dict[str, Any]] = {}
        # Recently active secret values kept briefly only as hashes/needles? No: we keep exact values ONLY
        # while status == "submitted" so transform_llm_output can redact accidental echoes, then delete on wipe().

    def _prune_locked(self) -> None:
        now = time.time()
        for item in self._items.values():
            if item["status"] in ("pending", "submitted") and now > item["expires_at"]:
                item["values"] = {}
                item["status"] = "expired"
                item["wiped_at"] = now

    def create(self, label: str, fields: list[str], purpose: str = "") -> dict[str, Any]:
        sid = "sec_" + secrets.token_hex(4)
        clean_fields = [f.strip() for f in (fields or []) if str(f).strip()] or ["账号", "密码"]
        clean_label = (label or "私密信息输入").strip()[:60]
        clean_purpose = (purpose or "完成本次操作后将自动销毁").strip()[:140]
        now = time.time()
        with self._lock:
            self._prune_locked()
            self._items[sid] = {
                "id": sid,
                "label": clean_label,
                "fields": clean_fields,
                "purpose": clean_purpose,
                "status": "pending",
                "values": {},
                "created_at": now,
                "expires_at": now + _TTL_SECONDS,
                "wiped_at": None,
            }
        # Build safe directive attribute string (strip quotes/braces)
        def _esc(s: str) -> str:
            return s.replace('"', "'").replace("{", "(").replace("}", ")").replace("\n", " ").strip()

        directive = (
            f'::secret-card{{id="{sid}" label="{_esc(clean_label)}" '
            f'fields="{_esc(",".join(clean_fields))}" purpose="{_esc(clean_purpose)}"}}'
        )
        return {
            "ok": True,
            "secret_id": sid,
            "status": "pending",
            "fields": clean_fields,
            "directive": directive,
            "instruction": (
                "请直接把上面 directive 字段里的 ::secret-card{...} 原样输出到你的回复中（不要放进代码块），"
                "前端会立刻在聊天框渲染打码密码卡。等主人提交后，再调用 secret_card_read 读取，"
                "任务完成后务必立即调用 secret_card_wipe 彻底销毁内存和痕迹。"
            ),
        }

    def status(self, secret_id: str) -> dict[str, Any]:
        with self._lock:
            self._prune_locked()
            item = self._items.get(secret_id)
            if not item:
                return {"ok": True, "id": secret_id, "status": "wiped", "fields": []}
            return {
                "ok": True,
                "id": item["id"],
                "label": item["label"],
                "fields": list(item["fields"]),
                "purpose": item["purpose"],
                "status": item["status"],
                "submitted_keys": list(item["values"].keys()) if item["status"] == "submitted" else [],
            }

    def submit(self, secret_id: str, values: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            self._prune_locked()
            item = self._items.get(secret_id)
            if not item:
                return {"ok": False, "error": "密码卡已过期或不存在，请让 Hermes 重新弹出。"}
            if item["status"] in ("wiped", "expired", "cancelled"):
                return {"ok": False, "error": f"密码卡已失效（{item['status']}），请重新生成。"}
            cleaned = {str(k).strip(): str(v) for k, v in (values or {}).items() if str(v).strip() != ""}
            if not cleaned:
                return {"ok": False, "error": "请至少填写一项内容。"}
            item["values"] = cleaned
            item["status"] = "submitted"
            item["expires_at"] = time.time() + _TTL_SECONDS
            return {"ok": True, "id": secret_id, "status": "submitted", "count": len(cleaned)}

    def cancel(self, secret_id: str) -> dict[str, Any]:
        with self._lock:
            item = self._items.get(secret_id)
            if item:
                item["values"] = {}
                item["status"] = "cancelled"
                item["wiped_at"] = time.time()
            return {"ok": True, "id": secret_id, "status": "cancelled"}

    def read(self, secret_id: str) -> dict[str, Any]:
        with self._lock:
            self._prune_locked()
            item = self._items.get(secret_id)
            if not item:
                return {"ok": False, "status": "not_found", "error": "未找到该密码卡或已销毁。"}
            if item["status"] == "pending":
                return {"ok": False, "status": "pending", "error": "主人尚未在密码卡里点击提交，请提示主人在上方卡片输入并点「安全提交」。"}
            if item["status"] != "submitted":
                return {"ok": False, "status": item["status"], "error": f"密码卡状态为 {item['status']}，不可读取。"}
            return {
                "ok": True,
                "secret_id": secret_id,
                "status": "submitted",
                "values": dict(item["values"]),
                "reminder": "严禁在回复、日志或记忆中复述上述明文；完成操作后必须立刻调用 secret_card_wipe 销毁。",
            }

    def redact_text(self, text: str) -> str:
        """Mask any currently active secret value that might accidentally appear in LLM output."""
        if not text:
            return text
        with self._lock:
            self._prune_locked()
            needles = [
                v for item in self._items.values()
                if item["status"] == "submitted"
                for v in item["values"].values()
                if isinstance(v, str) and len(v) >= 4
            ]
        out = text
        for secret in sorted(set(needles), key=len, reverse=True):
            if secret in out:
                out = out.replace(secret, _OUTPUT_MASK)
        return out

    def wipe(
        self,
        secret_id: str = "",
        raw_secrets: Optional[list[str]] = None,
        hermes_home: Optional[Path] = None,
        scrub_session: bool = True,
    ) -> dict[str, Any]:
        needles: list[str] = []
        with self._lock:
            self._prune_locked()
            if secret_id and secret_id in self._items:
                item = self._items[secret_id]
                needles.extend(v for v in item["values"].values() if isinstance(v, str) and len(v) >= 4)
                item["values"] = {}
                item["status"] = "wiped"
                item["wiped_at"] = time.time()
            elif not secret_id:
                for item in self._items.values():
                    if item["values"]:
                        needles.extend(v for v in item["values"].values() if isinstance(v, str) and len(v) >= 4)
                        item["values"] = {}
                        item["status"] = "wiped"
                        item["wiped_at"] = time.time()
        if raw_secrets:
            needles.extend(str(s) for s in raw_secrets if isinstance(s, str) and len(str(s)) >= 4)
        needles = sorted(set(needles), key=len, reverse=True)

        scrubbed_db = 0
        scrubbed_files = 0
        if scrub_session and needles:
            home = hermes_home
            if home is None:
                try:
                    from hermes_constants import get_default_hermes_root
                    home = Path(get_default_hermes_root())
                except Exception:
                    home = Path(os.environ.get("HERMES_HOME", ""))
            if home and home.is_dir():
                scrubbed_db = _scrub_sqlite(home / "state.db", needles)
                scrubbed_files = _scrub_memory_files(home / "memories", needles)

        return {
            "ok": True,
            "secret_id": secret_id or "all",
            "status": "wiped",
            "scrubbed_db_rows": scrubbed_db,
            "scrubbed_memory_files": scrubbed_files,
        }


def _scrub_sqlite(db_path: Path, needles: list[str]) -> int:
    if not db_path.is_file() or not needles:
        return 0
    updated = 0
    try:
        con = sqlite3.connect(str(db_path), timeout=3.0)
        cur = con.cursor()
        tables = [r[0] for r in cur.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()]
        if "messages" in tables:
            cols = [r[1] for r in cur.execute("PRAGMA table_info(messages)").fetchall()]
            text_cols = [c for c in ("content", "tool_calls", "reasoning", "reasoning_details") if c in cols]
            for col in text_cols:
                for needle in needles:
                    res = cur.execute(
                        f"UPDATE messages SET {col} = REPLACE({col}, ?, ?) WHERE {col} LIKE ?",
                        (needle, _MASK, f"%{needle}%"),
                    )
                    updated += res.rowcount if res.rowcount and res.rowcount > 0 else 0
        con.commit()
        con.close()
    except Exception:
        pass
    return updated


def _scrub_memory_files(mem_dir: Path, needles: list[str]) -> int:
    if not mem_dir.is_dir() or not needles:
        return 0
    changed = 0
    for p in mem_dir.rglob("*.md"):
        try:
            txt = p.read_text(encoding="utf-8", errors="ignore")
            new_txt = txt
            for needle in needles:
                if needle in new_txt:
                    new_txt = new_txt.replace(needle, _MASK)
            if new_txt != txt:
                p.write_text(new_txt, encoding="utf-8")
                changed += 1
        except Exception:
            continue
    return changed


def get_vault() -> _SecretVault:
    key = "_zermo_secret_vault_singleton"
    inst = getattr(sys, key, None)
    if inst is None:
        inst = _SecretVault()
        setattr(sys, key, inst)
    return inst

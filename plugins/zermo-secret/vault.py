"""Persistent DPAPI-encrypted local secret vault + chat trace scrubber for zermo-secret.

- Secrets submitted via the inline masked Password Card are encrypted with Windows DPAPI
  (CryptProtectData, bound to the current Windows user) and stored in ``<HERMES_HOME>/vault/secrets.dpapi``
  so Hermes can reuse them repeatedly across sessions and restarts without asking again.
- Secrets NEVER enter chat history (state.db), MEMORY.md, or D:\\Hermes-keep.
- If the owner ever pastes a password/key directly into chat, ``scrub_traces()`` erases all plaintext
  occurrences from state.db and memories/, and ``redact_text()`` blocks accidental plaintext echoes in replies.
"""

from __future__ import annotations

import base64
import ctypes
import ctypes.wintypes as wt
import json
import os
import re
import secrets
import sqlite3
import sys
import threading
import time
from pathlib import Path
from typing import Any, Optional

_MASK = "[已脱敏的敏感信息]"
_OUTPUT_MASK = "••••••••（已脱敏）"


class _DATA_BLOB(ctypes.Structure):
    _fields_ = [("cbData", wt.DWORD), ("pbData", ctypes.POINTER(ctypes.c_byte))]


def _dpapi_encrypt(raw: bytes) -> bytes:
    if os.name != "nt":
        return base64.b64encode(raw)
    crypt32 = ctypes.windll.crypt32
    kernel32 = ctypes.windll.kernel32
    buf = ctypes.create_string_buffer(raw, len(raw))
    in_blob = _DATA_BLOB(len(raw), ctypes.cast(buf, ctypes.POINTER(ctypes.c_byte)))
    out_blob = _DATA_BLOB()
    if not crypt32.CryptProtectData(ctypes.byref(in_blob), "zermo-secret", None, None, None, 0, ctypes.byref(out_blob)):
        raise OSError("CryptProtectData failed")
    try:
        return ctypes.string_at(out_blob.pbData, out_blob.cbData)
    finally:
        kernel32.LocalFree(out_blob.pbData)


def _dpapi_decrypt(enc: bytes) -> bytes:
    if os.name != "nt":
        return base64.b64decode(enc)
    crypt32 = ctypes.windll.crypt32
    kernel32 = ctypes.windll.kernel32
    buf = ctypes.create_string_buffer(enc, len(enc))
    in_blob = _DATA_BLOB(len(enc), ctypes.cast(buf, ctypes.POINTER(ctypes.c_byte)))
    out_blob = _DATA_BLOB()
    if not crypt32.CryptUnprotectData(ctypes.byref(in_blob), None, None, None, None, 0, ctypes.byref(out_blob)):
        raise OSError("CryptUnprotectData failed")
    try:
        return ctypes.string_at(out_blob.pbData, out_blob.cbData)
    finally:
        kernel32.LocalFree(out_blob.pbData)


def _resolve_home(hermes_home: Optional[Path] = None) -> Path:
    if hermes_home is not None:
        return Path(hermes_home)
    try:
        from hermes_constants import get_default_hermes_root
        return Path(get_default_hermes_root())
    except Exception:
        return Path(os.environ.get("HERMES_HOME") or Path.home() / "AppData" / "Local" / "hermes")


def _slug(name: str, fallback: str = "") -> str:
    s = re.sub(r"\s+", "_", (name or "").strip()).lower()
    s = re.sub(r"[^\w\u4e00-\u9fff.-]+", "", s)
    return s[:48] or fallback or ("cred_" + secrets.token_hex(3))


class _SecretVault:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        # card_id -> {id, name, label, fields, purpose, status}
        self._cards: dict[str, dict[str, Any]] = {}
        # cached decrypted store: name -> {name, label, fields, values, updated_at}
        self._store: Optional[dict[str, dict[str, Any]]] = None
        self._store_path: Optional[Path] = None

    def _vault_file(self, hermes_home: Optional[Path] = None) -> Path:
        home = _resolve_home(hermes_home)
        vdir = home / "vault"
        vdir.mkdir(parents=True, exist_ok=True)
        return vdir / "secrets.dpapi"

    def _load_locked(self, hermes_home: Optional[Path] = None) -> dict[str, dict[str, Any]]:
        path = self._vault_file(hermes_home)
        if self._store is not None and self._store_path == path:
            return self._store
        self._store_path = path
        if not path.is_file():
            self._store = {}
            return self._store
        try:
            raw = _dpapi_decrypt(path.read_bytes())
            data = json.loads(raw.decode("utf-8"))
            self._store = data if isinstance(data, dict) else {}
        except Exception:
            self._store = {}
        return self._store

    def _save_locked(self, hermes_home: Optional[Path] = None) -> None:
        path = self._vault_file(hermes_home)
        data = self._store if self._store is not None else {}
        enc = _dpapi_encrypt(json.dumps(data, ensure_ascii=False).encode("utf-8"))
        tmp = path.with_suffix(".tmp")
        tmp.write_bytes(enc)
        tmp.replace(path)

    # ------------------------------------------------------------------ cards
    def create_card(
        self,
        label: str,
        fields: list[str],
        purpose: str = "",
        name: str = "",
        hermes_home: Optional[Path] = None,
    ) -> dict[str, Any]:
        clean_label = (label or "私密信息").strip()[:60]
        key = _slug(name or clean_label)
        clean_fields = [str(f).strip() for f in (fields or []) if str(f).strip()] or ["账号", "密码"]
        clean_purpose = (purpose or "本机 DPAPI 加密保存，以后可反复复用，明文不进聊天记录").strip()[:140]
        cid = "sec_" + secrets.token_hex(4)

        with self._lock:
            store = self._load_locked(hermes_home)
            already_saved = key in store
            self._cards[cid] = {
                "id": cid,
                "name": key,
                "label": clean_label,
                "fields": clean_fields,
                "purpose": clean_purpose,
                "status": "pending",
            }

        def _esc(s: str) -> str:
            return s.replace('"', "'").replace("{", "(").replace("}", ")").replace("\n", " ").strip()

        directive = (
            f'::secret-card{{id="{cid}" name="{_esc(key)}" label="{_esc(clean_label)}" '
            f'fields="{_esc(",".join(clean_fields))}" purpose="{_esc(clean_purpose)}"}}'
        )
        return {
            "ok": True,
            "card_id": cid,
            "name": key,
            "already_saved": already_saved,
            "fields": clean_fields,
            "directive": directive,
            "instruction": (
                "请把 directive 里的 ::secret-card{...} 原样输出到你的回复中（不要放进代码块），"
                "聊天框会弹出打码密码卡。主人填完点「加密保存」后，内容会持久化加密存入本机保险箱，"
                "你之后随时可用 secret_vault_get(name=...) 反复调用，无需让主人重复输入。"
            ),
        }

    def card_status(self, card_id: str, name: str = "", hermes_home: Optional[Path] = None) -> dict[str, Any]:
        with self._lock:
            store = self._load_locked(hermes_home)
            card = self._cards.get(card_id)
            key = (card["name"] if card else "") or _slug(name) if (card or name) else ""
            if card:
                return {
                    "ok": True,
                    "id": card["id"],
                    "name": card["name"],
                    "label": card["label"],
                    "fields": list(card["fields"]),
                    "purpose": card["purpose"],
                    "status": card["status"],
                    "in_vault": card["name"] in store,
                }
            if key and key in store:
                entry = store[key]
                return {
                    "ok": True,
                    "id": card_id,
                    "name": key,
                    "label": entry.get("label", key),
                    "fields": list(entry.get("fields", [])),
                    "status": "saved",
                    "in_vault": True,
                }
            return {"ok": True, "id": card_id, "name": key, "status": "pending", "in_vault": False}

    def submit_card(
        self,
        card_id: str,
        values: dict[str, Any],
        name: str = "",
        label: str = "",
        hermes_home: Optional[Path] = None,
    ) -> dict[str, Any]:
        cleaned = {str(k).strip(): str(v) for k, v in (values or {}).items() if str(v).strip() != ""}
        if not cleaned:
            return {"ok": False, "error": "请至少填写一项内容。"}
        with self._lock:
            store = self._load_locked(hermes_home)
            card = self._cards.get(card_id)
            key = (card["name"] if card else "") or _slug(name or label or card_id)
            final_label = (card["label"] if card else "") or label or key
            existing = store.get(key, {})
            merged_values = dict(existing.get("values") or {})
            merged_values.update(cleaned)
            store[key] = {
                "name": key,
                "label": final_label,
                "fields": list(merged_values.keys()),
                "values": merged_values,
                "updated_at": time.time(),
            }
            self._save_locked(hermes_home)
            if card:
                card["status"] = "saved"
            return {"ok": True, "id": card_id, "name": key, "status": "saved", "count": len(merged_values)}

    def cancel_card(self, card_id: str) -> dict[str, Any]:
        with self._lock:
            card = self._cards.get(card_id)
            if card:
                card["status"] = "cancelled"
            return {"ok": True, "id": card_id, "status": "cancelled"}

    # ------------------------------------------------------------------ vault CRUD (reusable)
    def list_secrets(self, hermes_home: Optional[Path] = None) -> dict[str, Any]:
        with self._lock:
            store = self._load_locked(hermes_home)
            items = [
                {
                    "name": k,
                    "label": v.get("label", k),
                    "fields": list(v.get("fields") or []),
                    "updated_at": v.get("updated_at"),
                }
                for k, v in store.items()
            ]
            return {"ok": True, "count": len(items), "items": items}

    def get_secret(self, name_or_id: str, hermes_home: Optional[Path] = None) -> dict[str, Any]:
        target = (name_or_id or "").strip()
        with self._lock:
            store = self._load_locked(hermes_home)
            card = self._cards.get(target)
            key = card["name"] if card else _slug(target)
            entry = store.get(key) or store.get(target)
            if not entry:
                if card and card["status"] == "pending":
                    return {"ok": False, "status": "pending", "error": "主人尚未在密码卡里点击「加密保存」。"}
                return {"ok": False, "status": "not_found", "error": f"保险箱里未找到「{target}」，请先调 secret_card_create 弹出密码卡让主人填写。"}
            return {
                "ok": True,
                "name": entry["name"],
                "label": entry.get("label", entry["name"]),
                "values": dict(entry.get("values") or {}),
                "reminder": "此凭据已加密保存可反复复用；严禁在回复、日志或记忆中输出明文。",
            }

    def save_direct(self, name: str, values: dict[str, Any], label: str = "", hermes_home: Optional[Path] = None) -> dict[str, Any]:
        cleaned = {str(k).strip(): str(v) for k, v in (values or {}).items() if str(v).strip() != ""}
        if not cleaned:
            return {"ok": False, "error": "values 不能为空"}
        key = _slug(name or label)
        with self._lock:
            store = self._load_locked(hermes_home)
            existing = store.get(key, {})
            merged = dict(existing.get("values") or {})
            merged.update(cleaned)
            store[key] = {
                "name": key,
                "label": label or existing.get("label") or key,
                "fields": list(merged.keys()),
                "values": merged,
                "updated_at": time.time(),
            }
            self._save_locked(hermes_home)
            return {"ok": True, "name": key, "fields": list(merged.keys())}

    def delete_secret(self, name_or_id: str, hermes_home: Optional[Path] = None) -> dict[str, Any]:
        target = (name_or_id or "").strip()
        with self._lock:
            store = self._load_locked(hermes_home)
            card = self._cards.get(target)
            key = card["name"] if card else _slug(target)
            removed = store.pop(key, None) or store.pop(target, None)
            if removed is not None:
                self._save_locked(hermes_home)
            if card:
                card["status"] = "deleted"
            return {"ok": True, "deleted": removed is not None, "name": key}

    # ------------------------------------------------------------------ anti-leak & trace scrub
    def redact_text(self, text: str, hermes_home: Optional[Path] = None) -> str:
        """Mask any saved secret value (len >= 6) that might accidentally appear in Hermes's reply."""
        if not text:
            return text
        with self._lock:
            store = self._load_locked(hermes_home)
            needles = [
                v
                for entry in store.values()
                for k, v in (entry.get("values") or {}).items()
                if isinstance(v, str) and len(v) >= 6 and re.search(r"密码|密钥|口令|pass|pwd|key|token|secret|cookie|auth", k, re.I)
            ]
        out = text
        for secret in sorted(set(needles), key=len, reverse=True):
            if secret in out:
                out = out.replace(secret, _OUTPUT_MASK)
        return out

    def scrub_traces(
        self,
        raw_secrets: Optional[list[str]] = None,
        save_as: str = "",
        save_label: str = "",
        save_values: Optional[dict[str, Any]] = None,
        hermes_home: Optional[Path] = None,
    ) -> dict[str, Any]:
        """Scrub plaintext secrets pasted directly into chat from state.db and memories/,
        optionally saving them into the encrypted DPAPI vault first so they can be reused."""
        saved_info = None
        if save_as and save_values:
            saved_info = self.save_direct(save_as, save_values, label=save_label, hermes_home=hermes_home)

        needles: list[str] = []
        if raw_secrets:
            needles.extend(str(s) for s in raw_secrets if isinstance(s, str) and len(str(s)) >= 4)
        if save_values:
            needles.extend(str(v) for v in save_values.values() if isinstance(v, str) and len(str(v)) >= 4)
        needles = sorted(set(needles), key=len, reverse=True)

        home = _resolve_home(hermes_home)
        scrubbed_db = _scrub_sqlite(home / "state.db", needles) if needles else 0
        scrubbed_files = _scrub_memory_files(home / "memories", needles) if needles else 0
        return {
            "ok": True,
            "saved_to_vault": bool(saved_info and saved_info.get("ok")),
            "vault_name": saved_info.get("name") if saved_info else None,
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
    key = "_zermo_secret_vault_singleton_v2"
    inst = getattr(sys, key, None)
    if inst is None:
        inst = _SecretVault()
        setattr(sys, key, inst)
    return inst

#!/usr/bin/env python3
"""Adaptive proactive heartbeat monitor for Hermes (zero-token gate).

Runs as a cron ``monitor_script`` every ~15 minutes. Hermes's cron monitor
hashes stdout bytes:
- Identical output -> suppresses the LLM run (0 tokens, no interruption).
- Changed output   -> wakes Hermes with the diff & current snapshot so it can
  either autonomously finish work it can do itself, or send a brief natural
  message to WeChat + Desktop Inbox.

Dynamic wake cadence (not a fixed nagging timer):
- Quiet hours (23:30-08:30 local): stay silent unless nothing was emitted yet.
- Active chat guard: if the user chatted in the last 10 minutes, stay silent.
- Fresh/updated open_work item idle >= 25 min: wake promptly.
- Ongoing open_work items with no changes: adaptive backoff
  (2h -> 6h -> 24h) until completed or closed by the user.
- Heart-light (``memories/heart_light.json``) signal newly lit: wake promptly.
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import sqlite3
import sys
import time
from datetime import datetime
from pathlib import Path

HOME = Path(os.environ.get("HERMES_HOME") or Path(__file__).resolve().parent.parent)
OPEN_WORK_PATH = HOME / "zermo-mind" / "open_work.json"
HEART_LIGHT_PATH = HOME / "memories" / "heart_light.json"
STATE_DB_PATH = HOME / "state.db"
PROACTIVE_STATE_PATH = HOME / "zermo-mind" / "proactive_state.json"

QUIET_START_HM = (23, 30)
QUIET_END_HM = (8, 30)
ACTIVE_CHAT_GUARD_SEC = 10 * 60
FRESH_ITEM_DELAY_SEC = 25 * 60
BACKOFF_STEPS_SEC = (2 * 3600, 6 * 3600, 24 * 3600)

# Match zermo-mind heart_light decay constants (half-life 24h, exit threshold 0.35)
HL_HALF_LIFE_SEC = 24 * 3600.0
HL_EXIT_THRESHOLD = 0.35


def _load_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def _save_json(path: Path, data: dict) -> None:
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(path)
    except OSError:
        pass


def _is_quiet_hours(now_dt: datetime) -> bool:
    hm = (now_dt.hour, now_dt.minute)
    return hm >= QUIET_START_HM or hm < QUIET_END_HM


def _seconds_since_last_user_activity(now: float) -> float:
    if not STATE_DB_PATH.exists():
        return 999999.0
    try:
        conn = sqlite3.connect(f"file:{STATE_DB_PATH}?mode=ro", uri=True, timeout=2.0)
        try:
            row = conn.execute(
                "SELECT MAX(COALESCE(ended_at, started_at)) FROM sessions "
                "WHERE COALESCE(source, '') != 'cron'"
            ).fetchone()
            last_ts = float(row[0] or 0.0) if row else 0.0
            if last_ts <= 0:
                return 999999.0
            return max(0.0, now - last_ts)
        finally:
            conn.close()
    except Exception:
        return 999999.0


def _load_open_work() -> list[dict]:
    items = _load_json(OPEN_WORK_PATH, [])
    if not isinstance(items, list):
        return []
    return [i for i in items if isinstance(i, dict) and i.get("text")]


def _load_lit_heart_light(now: float) -> list[str]:
    data = _load_json(HEART_LIGHT_PATH, {})
    signals = data.get("signals") if isinstance(data, dict) else None
    if not isinstance(signals, dict):
        return []
    lit: list[str] = []
    for name, row in sorted(signals.items()):
        if not isinstance(row, dict) or not row.get("entered"):
            continue
        act = float(row.get("activation") or 0.0)
        at = float(row.get("at") or now)
        dt = max(0.0, now - at)
        decayed = act * math.pow(0.5, dt / HL_HALF_LIFE_SEC)
        if decayed >= HL_EXIT_THRESHOLD:
            note = str(row.get("note") or "").strip()
            lit.append(f"{name}: {note}" if note else name)
    return lit


def _fingerprint(open_items: list[dict], lit_signals: list[str]) -> str:
    payload = {
        "open": [
            (str(i.get("id") or ""), str(i.get("text") or "")[:120], int(float(i.get("updated") or 0)))
            for i in open_items
        ],
        "hl": lit_signals,
    }
    raw = json.dumps(payload, ensure_ascii=False, sort_keys=True).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()[:16]


def _render_snapshot(reason: str, open_items: list[dict], lit_signals: list[str], wake_seq: int) -> str:
    lines = [f"[PROACTIVE_WAKE #{wake_seq}] reason={reason}"]
    if open_items:
        lines.append(f"open_work ({len(open_items)}):")
        for item in open_items:
            iid = item.get("id", "?")
            upd = float(item.get("updated") or 0)
            age_h = max(0.0, (time.time() - upd) / 3600.0) if upd else 0.0
            summary = " ".join(str(item.get("text") or "").split())[:220]
            lines.append(f"- [{iid} · {age_h:.1f}h ago] {summary}")
    else:
        lines.append("open_work: (none)")
    if lit_signals:
        lines.append("heart_light: " + "; ".join(lit_signals))
    return "\n".join(lines)


def main() -> int:
    now = time.time()
    now_dt = datetime.fromtimestamp(now)
    state = _load_json(PROACTIVE_STATE_PATH, {})
    if not isinstance(state, dict):
        state = {}

    last_emitted = str(state.get("last_emitted") or "")
    last_wake_at = float(state.get("last_wake_at") or 0.0)
    last_fp = str(state.get("last_fingerprint") or "")
    nudge_tier = int(state.get("nudge_tier") or 0)
    wake_seq = int(state.get("wake_seq") or 0)

    # Quiet hours or user actively chatting -> keep output identical (0 LLM tokens)
    if _is_quiet_hours(now_dt) and last_emitted:
        sys.stdout.write(last_emitted)
        return 0

    if _seconds_since_last_user_activity(now) < ACTIVE_CHAT_GUARD_SEC and last_emitted:
        sys.stdout.write(last_emitted)
        return 0

    open_items = _load_open_work()
    lit_signals = _load_lit_heart_light(now)
    fp = _fingerprint(open_items, lit_signals)

    if not open_items and not lit_signals:
        idle_text = last_emitted or "[PROACTIVE_IDLE] no open_work or lit heart_light"
        if not last_emitted:
            state.update(last_emitted=idle_text, last_fingerprint=fp)
            _save_json(PROACTIVE_STATE_PATH, state)
        sys.stdout.write(idle_text)
        return 0

    reason = ""
    if not last_emitted:
        reason = "initial_check"
        nudge_tier = 0
    elif fp != last_fp:
        # Something new/changed in open_work or heart_light.
        # For brand-new open_work, wait at least FRESH_ITEM_DELAY_SEC so we don't fire immediately mid-flow.
        newest_upd = max((float(i.get("updated") or 0) for i in open_items), default=0.0)
        if not open_items or (now - newest_upd) >= FRESH_ITEM_DELAY_SEC or (now - last_wake_at) >= BACKOFF_STEPS_SEC[0]:
            reason = "state_changed"
            nudge_tier = 0
    else:
        # Unchanged open_work: adaptive backoff (2h -> 6h -> 24h)
        cooldown = BACKOFF_STEPS_SEC[min(nudge_tier, len(BACKOFF_STEPS_SEC) - 1)]
        if open_items and (now - last_wake_at) >= cooldown:
            reason = f"adaptive_followup_tier_{nudge_tier + 1}"
            nudge_tier = min(nudge_tier + 1, len(BACKOFF_STEPS_SEC) - 1)

    if not reason:
        sys.stdout.write(last_emitted)
        return 0

    wake_seq += 1
    output = _render_snapshot(reason, open_items, lit_signals, wake_seq)
    state.update(
        last_emitted=output,
        last_wake_at=now,
        last_fingerprint=fp,
        nudge_tier=nudge_tier,
        wake_seq=wake_seq,
    )
    _save_json(PROACTIVE_STATE_PATH, state)
    sys.stdout.write(output)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

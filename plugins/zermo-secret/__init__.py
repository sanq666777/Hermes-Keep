"""zermo-secret: in-memory masked password card & trace scrubber plugin."""

from __future__ import annotations

from .vault import get_vault


def register(ctx) -> None:
    """Ensure singleton vault is initialized; tools are exposed through zermo-mind and HTTP via dashboard/plugin_api.py."""
    get_vault()
    return None

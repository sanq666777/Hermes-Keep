#!/usr/bin/env python3
"""Copy the active project from the default profile into every profile DB.

Why this exists
---------------
Hermes Desktop keeps projects per profile:

    <home>/projects.db                 (default profile)
    <home>/profiles/<profile>/projects.db   (one per bot)

A project created under one bot is invisible to the others, so a new chat
started under any other bot has no project and falls back to the default
workspace (usually C:\\Users\\<user>). This script copies one project row
(plus its folders) into every profile DB and makes it the active project,
so "new chat" in any bot starts inside that project's folder and the chat
is listed under the project.

Usage
-----
    python attach-project.py --home "D:\\hermes\\home"
    python attach-project.py --home "D:\\hermes\\home" --project p_69d6c04f
    python attach-project.py --home "D:\\hermes\\home" --dry-run

The default profile's active_id is used when --project is omitted.
Idempotent: running twice changes nothing after the first run.
Backups are written next to each DB as projects.db.bak-<timestamp>.
"""
from __future__ import annotations

import argparse
import shutil
import sqlite3
import sys
import time
from pathlib import Path

TABLES = ("projects", "project_folders", "project_meta")


def read_project(db: Path, project_id: str | None):
    con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
    try:
        if project_id is None:
            row = con.execute(
                "select value from project_meta where key='active_id'"
            ).fetchone()
            if not row or not row[0]:
                raise SystemExit(f"no active_id in {db}; pass --project")
            project_id = row[0]
        proj = con.execute(
            "select id, slug, name, description, icon, color, board_slug,"
            " primary_path, created_at, archived from projects where id=?",
            (project_id,),
        ).fetchone()
        if not proj:
            raise SystemExit(f"project {project_id} not found in {db}")
        folders = con.execute(
            "select project_id, path, label, is_primary, added_at"
            " from project_folders where project_id=?",
            (project_id,),
        ).fetchall()
        return proj, folders
    finally:
        con.close()


def has_tables(db: Path) -> bool:
    con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
    try:
        names = {r[0] for r in con.execute(
            "select name from sqlite_master where type='table'")}
        return all(t in names for t in TABLES)
    finally:
        con.close()


def apply(db: Path, proj, folders, dry_run: bool) -> str:
    con = sqlite3.connect(db)
    try:
        exists = con.execute(
            "select 1 from projects where id=?", (proj[0],)).fetchone()
        active = con.execute(
            "select value from project_meta where key='active_id'").fetchone()
        if exists and active and active[0] == proj[0]:
            return "already present"
        if dry_run:
            return "inserted" if not exists else "set active"
        con.execute(
            "insert into projects (id, slug, name, description, icon,"
            " color, board_slug, primary_path, created_at, archived)"
            " values (?,?,?,?,?,?,?,?,?,?)"
            " on conflict(id) do nothing",
            proj,
        )
        for f in folders:
            con.execute(
                "insert into project_folders (project_id, path, label,"
                " is_primary, added_at) values (?,?,?,?,?)",
                f,
            )
        con.execute(
            "insert into project_meta (key, value) values ('active_id', ?)"
            " on conflict(key) do update set value=excluded.value",
            (proj[0],),
        )
        con.commit()
        return "inserted" if not exists else "set active"
    finally:
        con.close()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--home", required=True, help="Hermes home (D:\\hermes\\home)")
    ap.add_argument("--project", default=None, help="project id (default: active_id)")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    home = Path(args.home)
    default_db = home / "projects.db"
    if not default_db.is_file():
        raise SystemExit(f"missing {default_db}")

    proj, folders = read_project(default_db, args.project)
    print(f"project {proj[0]} {proj[2]!r} primary={proj[7]}")
    print(f"folders: {[f[1] for f in folders]}")

    targets = [default_db]
    profiles = home / "profiles"
    if profiles.is_dir():
        targets += sorted(
            p / "projects.db" for p in profiles.iterdir()
            if (p / "projects.db").is_file())

    stamp = time.strftime("%Y%m%d-%H%M%S")
    for db in targets:
        if not has_tables(db):
            print(f"  skip {db} (missing tables)")
            continue
        need = apply(db, proj, folders, True) != "already present"
        if need and not args.dry_run:
            shutil.copy2(db, db.with_name(db.name + f".bak-{stamp}"))
        state = apply(db, proj, folders, args.dry_run)
        print(f"  {db}: {state}{' (dry-run)' if args.dry_run else ''}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

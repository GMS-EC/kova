from __future__ import annotations

import asyncio
import os
import re
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query, status

from ..config import get_settings
from ..database import get_db, utc_now_iso
from ..security import get_allowed_roots, require_auth, require_write, resolve_safe_path
from ..tasks import task_manager
from .trash import TRASH_FOLDER_NAME

router = APIRouter(prefix="/api/fs/search", tags=["search-index"])

MAX_INDEX_ENTRIES = 200_000


def _sanitize_fts_query(q: str) -> str:
    tokens = [tok.strip() for tok in re.split(r"\s+", q.strip()) if tok.strip()]
    if not tokens:
        return ""
    escaped = []
    for tok in tokens:
        clean = tok.replace('"', '""')
        escaped.append(f'"{clean}"*')
    return " ".join(escaped)


def rebuild_search_index(root_path: Path, excluded_mounts: set[Path] | None = None) -> int:
    excluded = excluded_mounts or set()
    rows: list[tuple[str, str, str, int, int, int]] = []
    count = 0

    for root, dirs, files in os.walk(root_path, followlinks=False):
        root_p = Path(root)
        dirs[:] = [
            d
            for d in dirs
            if d != TRASH_FOLDER_NAME and (root_p / d).resolve(strict=False) not in excluded
        ]
        for name in dirs:
            if count >= MAX_INDEX_ENTRIES:
                break
            fp = root_p / name
            try:
                st = fp.stat(follow_symlinks=False)
                rows.append((name, str(fp), "", 1, 0, int(st.st_mtime)))
                count += 1
            except OSError:
                continue
        for name in files:
            if count >= MAX_INDEX_ENTRIES:
                break
            fp = root_p / name
            try:
                st = fp.stat(follow_symlinks=False)
                ext = fp.suffix.lower().lstrip(".")
                rows.append((name, str(fp), ext, 0, int(st.st_size), int(st.st_mtime)))
                count += 1
            except OSError:
                continue
        if count >= MAX_INDEX_ENTRIES:
            break

    with get_db() as conn:
        conn.execute("DELETE FROM file_index_fts")
        if rows:
            conn.executemany(
                """
                INSERT INTO file_index_fts (name, path, ext, is_dir, size, mtime)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                rows,
            )
        conn.execute(
            """
            INSERT INTO index_state (root_path, indexed_at, file_count)
            VALUES (?, ?, ?)
            ON CONFLICT(root_path) DO UPDATE SET indexed_at = excluded.indexed_at, file_count = excluded.file_count
            """,
            (str(root_path), utc_now_iso(), count),
        )
    return count


def query_fts_index(
    base: Path,
    q: str,
    *,
    ext: str | None = None,
    min_size: int | None = None,
    max_size: int | None = None,
    modified_after: int | None = None,
    modified_before: int | None = None,
    limit: int = 100,
) -> list[Path] | None:
    match_expr = _sanitize_fts_query(q)
    if not match_expr:
        return None

    with get_db() as conn:
        cnt_row = conn.execute("SELECT COUNT(*) AS cnt FROM file_index_fts").fetchone()
        if not cnt_row or int(cnt_row["cnt"]) == 0:
            return None

        where = ["file_index_fts MATCH ?"]
        params: list = [match_expr]

        if ext:
            where.append("ext = ?")
            params.append(ext.strip().lower().lstrip("."))
        if min_size is not None:
            where.append("(is_dir = 0 AND CAST(size AS INTEGER) >= ?)")
            params.append(min_size)
        if max_size is not None:
            where.append("(is_dir = 0 AND CAST(size AS INTEGER) <= ?)")
            params.append(max_size)
        if modified_after is not None:
            where.append("CAST(mtime AS INTEGER) >= ?")
            params.append(modified_after)
        if modified_before is not None:
            where.append("CAST(mtime AS INTEGER) <= ?")
            params.append(modified_before)

        sql = f"SELECT path FROM file_index_fts WHERE {' AND '.join(where)} LIMIT ?"
        params.append(limit * 3)
        rows = conn.execute(sql, params).fetchall()

    base_resolved = base.resolve(strict=False)
    matches: list[Path] = []
    for row in rows:
        p = Path(row["path"])
        if not p.exists():
            continue
        try:
            if not p.resolve(strict=False).is_relative_to(base_resolved):
                continue
        except OSError:
            continue
        matches.append(p)
        if len(matches) >= limit:
            break
    return matches


@router.get("/index-status")
def index_status(_user: dict = Depends(require_auth)) -> dict:
    with get_db() as conn:
        row = conn.execute(
            "SELECT root_path, indexed_at, file_count FROM index_state ORDER BY indexed_at DESC LIMIT 1"
        ).fetchone()
    if not row:
        return {"indexed": False, "file_count": 0, "indexed_at": None, "root_path": None}
    return {
        "indexed": True,
        "file_count": int(row["file_count"]),
        "indexed_at": row["indexed_at"],
        "root_path": row["root_path"],
    }


@router.post("/reindex")
async def trigger_reindex(
    path: str | None = Query(default=None),
    user: dict = Depends(require_write),
) -> dict:
    from .fs import _excluded_mountpoints

    settings = get_settings()
    allowed_roots = await asyncio.to_thread(get_allowed_roots, user)
    raw = path if path and path.strip() else str(allowed_roots[0] if allowed_roots else settings.root_dir)
    base = resolve_safe_path(raw, allowed_roots)
    if not base.exists() or not base.is_dir():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Carpeta no encontrada")

    task = task_manager.create_task("index", f"Indexando {base.name or str(base)}", total_bytes=0)

    async def _runner() -> None:
        try:
            excluded = await asyncio.to_thread(_excluded_mountpoints)
            count = await asyncio.to_thread(rebuild_search_index, base, excluded)
            task_manager.update(task, progress=100.0, status_value="completed", result={"file_count": count})
        except Exception as exc:
            task_manager.update(task, status_value="error", error=str(exc))

    asyncio.create_task(_runner())
    return {"ok": True, "task_id": task.id}

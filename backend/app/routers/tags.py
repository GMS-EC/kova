from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from ..database import get_db, utc_now_iso
from ..security import get_allowed_roots, is_within_roots, require_auth, require_write, resolve_safe_path
from .fs import _serialize_item

router = APIRouter(prefix="/api/tags", tags=["tags"])

_ALLOWED_COLORS = {
    "#0E7490",
    "#059669",
    "#2563EB",
    "#7C3AED",
    "#D97706",
    "#DC2626",
    "#DB2777",
    "#475569",
}


class TagAssignRequest(BaseModel):
    path: str = Field(..., min_length=1, max_length=2048)
    tag: str = Field(..., min_length=1, max_length=40)
    color: str = Field(default="#0E7490", max_length=16)


class TagRemoveRequest(BaseModel):
    path: str = Field(..., min_length=1, max_length=2048)
    tag: str = Field(..., min_length=1, max_length=40)


def _normalize_color(raw: str) -> str:
    val = (raw or "").strip().upper()
    if val in _ALLOWED_COLORS:
        return val
    return "#0E7490"


@router.get("")
def list_tags(user: dict = Depends(require_auth)) -> dict:
    with get_db() as conn:
        if user.get("role") == "admin":
            rows = conn.execute(
                """
                SELECT tag, MAX(color) AS color, COUNT(*) AS count
                FROM file_tags
                GROUP BY tag
                ORDER BY count DESC, tag ASC
                """
            ).fetchall()
            return {
                "tags": [
                    {"tag": r["tag"], "color": r["color"], "count": int(r["count"])}
                    for r in rows
                ]
            }
        raw_rows = conn.execute("SELECT path, tag, color FROM file_tags").fetchall()
    allowed_roots = get_allowed_roots(user)
    counts: dict[str, dict] = {}
    for r in raw_rows:
        try:
            target = resolve_safe_path(r["path"], allowed_roots)
        except HTTPException:
            continue
        if not is_within_roots(target, allowed_roots):
            continue
        entry = counts.setdefault(r["tag"], {"tag": r["tag"], "color": r["color"], "count": 0})
        entry["count"] += 1
    ordered = sorted(counts.values(), key=lambda x: (-x["count"], x["tag"]))
    return {"tags": ordered}


@router.get("/path")
def list_path_tags(
    path: str = Query(...),
    user: dict = Depends(require_auth),
) -> dict:
    allowed_roots = get_allowed_roots(user)
    target = resolve_safe_path(path, allowed_roots)
    with get_db() as conn:
        rows = conn.execute(
            "SELECT tag, color, created_at FROM file_tags WHERE path = ? ORDER BY tag ASC",
            (str(target),),
        ).fetchall()
    return {
        "tags": [
            {"tag": r["tag"], "color": r["color"], "created_at": r["created_at"]}
            for r in rows
        ]
    }


@router.post("/assign")
def assign_tag(payload: TagAssignRequest, user: dict = Depends(require_write)) -> dict:
    allowed_roots = get_allowed_roots(user)
    target = resolve_safe_path(payload.path, allowed_roots)
    if not target.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Elemento no encontrado")
    clean_tag = payload.tag.strip()
    if not clean_tag:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="La etiqueta no puede estar vacía")
    color = _normalize_color(payload.color)
    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO file_tags (path, tag, color, created_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(path, tag) DO UPDATE SET color = excluded.color
            """,
            (str(target), clean_tag, color, utc_now_iso()),
        )
    return {"ok": True, "path": str(target), "tag": clean_tag, "color": color}


@router.delete("/assign")
def remove_tag(payload: TagRemoveRequest, user: dict = Depends(require_write)) -> dict:
    allowed_roots = get_allowed_roots(user)
    target = resolve_safe_path(payload.path, allowed_roots)
    clean_tag = payload.tag.strip()
    with get_db() as conn:
        conn.execute(
            "DELETE FROM file_tags WHERE path = ? AND tag = ?",
            (str(target), clean_tag),
        )
    return {"ok": True}


@router.get("/files")
def list_tagged_files(
    tag: str = Query(..., min_length=1),
    user: dict = Depends(require_auth),
) -> dict:
    allowed_roots = get_allowed_roots(user)
    clean_tag = tag.strip()
    with get_db() as conn:
        rows = conn.execute(
            "SELECT path FROM file_tags WHERE tag = ? ORDER BY path ASC",
            (clean_tag,),
        ).fetchall()
    items: list[dict] = []
    for row in rows:
        try:
            target = resolve_safe_path(row["path"], allowed_roots)
        except HTTPException:
            continue
        if target.exists():
            items.append(_serialize_item(target))
    return {"tag": clean_tag, "items": items}

from __future__ import annotations

import os
import shutil
import stat
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel

from ..config import get_settings
from ..database import get_db, rows_to_dicts, utc_now_iso
from ..security import get_allowed_roots, is_within_roots, require_auth, require_write, resolve_safe_path
from ..utils import unique_destination_path

router = APIRouter(prefix="/api/trash", tags=["trash"])

TRASH_FOLDER_NAME = ".kova_trash"


class TrashRestoreRequest(BaseModel):
    ids: list[str]


def _matching_root(target: Path, allowed_roots: list[Path]) -> Path | None:
    candidates = [r for r in allowed_roots if target.is_relative_to(r.resolve(strict=False))]
    if not candidates:
        return None
    candidates.sort(key=lambda r: len(r.parts), reverse=True)
    return candidates[0]


def _calc_entry_size_no_follow(target: Path) -> tuple[int, bool]:
    try:
        st = target.lstat()
    except OSError:
        return 0, False

    if stat.S_ISLNK(st.st_mode):
        return int(st.st_size), False
    if stat.S_ISDIR(st.st_mode):
        total = 0
        for root, _dirs, files in os.walk(target, followlinks=False):
            for fname in files:
                try:
                    total += Path(root, fname).stat(follow_symlinks=False).st_size
                except OSError:
                    continue
        return total, True
    return int(st.st_size), False


def _choose_trash_dir(target: Path, allowed_roots: list[Path]) -> Path:
    settings = get_settings()
    default_trash = settings.trash_dir
    default_trash.mkdir(parents=True, exist_ok=True)

    try:
        target_dev = target.parent.stat().st_dev
        default_dev = default_trash.stat().st_dev
        if target_dev == default_dev:
            return default_trash
    except OSError:
        return default_trash

    matched_root = _matching_root(target, allowed_roots)
    if matched_root is not None:
        volume_trash = matched_root / TRASH_FOLDER_NAME
        try:
            volume_trash.mkdir(parents=True, exist_ok=True)
            if volume_trash.stat().st_dev == target_dev:
                return volume_trash
        except OSError:
            pass

    return default_trash


def _remove_fs_path(path: Path) -> None:
    if not path.exists() and not path.is_symlink():
        return
    if path.is_symlink() or path.is_file():
        path.unlink(missing_ok=True)
    else:
        shutil.rmtree(path)


def _move_path(src: Path, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    if src.is_symlink():
        try:
            os.rename(src, dst)
        except OSError:
            link_target = os.readlink(src)
            os.symlink(link_target, dst)
            src.unlink(missing_ok=True)
        return
    shutil.move(str(src), str(dst))


def move_to_trash(target: Path, allowed_roots: list[Path]) -> dict:
    item_id = uuid4().hex[:16]
    size, is_dir = _calc_entry_size_no_follow(target)
    trash_base = _choose_trash_dir(target, allowed_roots)
    trash_base.mkdir(parents=True, exist_ok=True)
    trash_path = trash_base / f"{item_id}_{target.name}"

    _move_path(target, trash_path)
    deleted_at = utc_now_iso()

    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO trash_items (id, name, original_path, trash_path, deleted_at, size, is_dir)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (item_id, target.name, str(target), str(trash_path), deleted_at, size, 1 if is_dir else 0),
        )

    return {
        "id": item_id,
        "name": target.name,
        "original_path": str(target),
        "trash_path": str(trash_path),
        "deleted_at": deleted_at,
        "size": size,
        "is_dir": is_dir,
    }


def purge_expired_trash(retention_days: int) -> int:
    cutoff = datetime.now(timezone.utc) - timedelta(days=max(1, retention_days))
    purged_ids: list[str] = []

    with get_db() as conn:
        rows = conn.execute("SELECT id, trash_path, deleted_at FROM trash_items").fetchall()

    for row in rows:
        try:
            deleted_dt = datetime.fromisoformat(row["deleted_at"])
            if deleted_dt.tzinfo is None:
                deleted_dt = deleted_dt.replace(tzinfo=timezone.utc)
        except (ValueError, TypeError):
            continue

        if deleted_dt <= cutoff:
            tp = Path(row["trash_path"])
            if not _is_safe_trash_storage_path(tp):
                continue
            try:
                _remove_fs_path(tp)
            except OSError:
                continue
            purged_ids.append(row["id"])

    if purged_ids:
        with get_db() as conn:
            conn.executemany(
                "DELETE FROM trash_items WHERE id = ?",
                [(item_id,) for item_id in purged_ids],
            )
    return len(purged_ids)


def _is_trash_item_allowed(original_path: str, allowed_roots: list[Path]) -> bool:
    try:
        resolved = Path(original_path).resolve(strict=False)
        return is_within_roots(resolved, allowed_roots)
    except OSError:
        return False


def _is_safe_trash_storage_path(trash_path: Path) -> bool:
    """Verify a DB-stored trash_path resides inside DATA_DIR/trash or a .arka_trash folder."""
    try:
        resolved = trash_path.resolve(strict=False)
    except OSError:
        return False
    settings = get_settings()
    trash_dir_resolved = settings.trash_dir.resolve(strict=False)
    if resolved != trash_dir_resolved and resolved.is_relative_to(trash_dir_resolved):
        return True
    return (
        (TRASH_FOLDER_NAME in resolved.parts and resolved.name != TRASH_FOLDER_NAME)
        or (".arka_trash" in resolved.parts and resolved.name != ".arka_trash")
    )


@router.get("")
def list_trash(user: dict = Depends(require_auth)) -> dict:
    settings = get_settings()
    allowed_roots = get_allowed_roots(user)
    with get_db() as conn:
        rows = conn.execute(
            """
            SELECT id, name, original_path, trash_path, deleted_at, size, is_dir
            FROM trash_items
            ORDER BY deleted_at DESC
            """
        ).fetchall()

    items = []
    total_size = 0
    for row in rows_to_dicts(rows):
        if not _is_trash_item_allowed(row.get("original_path", ""), allowed_roots):
            continue
        item_size = int(row.get("size") or 0)
        total_size += item_size
        items.append(
            {
                **row,
                "size": item_size,
                "is_dir": bool(row.get("is_dir")),
            }
        )

    return {
        "items": items,
        "total_size": total_size,
        "retention_days": settings.trash_retention_days,
    }


@router.post("/restore")
def restore_trash(payload: TrashRestoreRequest, user: dict = Depends(require_write)) -> dict:
    if not payload.ids:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No se seleccionaron elementos para restaurar",
        )

    allowed_roots = get_allowed_roots(user)
    restored: list[dict] = []

    with get_db() as conn:
        placeholders = ",".join("?" for _ in payload.ids)
        rows = conn.execute(
            f"""
            SELECT id, name, original_path, trash_path, deleted_at, size, is_dir
            FROM trash_items
            WHERE id IN ({placeholders})
            """,
            payload.ids,
        ).fetchall()

    for row in rows:
        original_target = resolve_safe_path(row["original_path"], allowed_roots)
        trash_path = Path(row["trash_path"])
        if not _is_safe_trash_storage_path(trash_path):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Ruta de papelera inválida",
            )
        if not trash_path.exists() and not trash_path.is_symlink():
            with get_db() as conn:
                conn.execute("DELETE FROM trash_items WHERE id = ?", (row["id"],))
            continue

        original_target.parent.mkdir(parents=True, exist_ok=True)
        final_dest = unique_destination_path(original_target)
        try:
            _move_path(trash_path, final_dest)
        except PermissionError as exc:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Permiso denegado al restaurar {row['name']}",
            ) from exc
        except OSError as exc:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"No se pudo restaurar {row['name']}",
            ) from exc

        with get_db() as conn:
            conn.execute("DELETE FROM trash_items WHERE id = ?", (row["id"],))
        restored.append({"id": row["id"], "restored_path": str(final_dest)})

    return {"ok": True, "restored": restored}


@router.post("/empty")
def empty_trash(user: dict = Depends(require_write)) -> dict:
    allowed_roots = get_allowed_roots(user)
    with get_db() as conn:
        rows = conn.execute("SELECT id, original_path, trash_path FROM trash_items").fetchall()

    deleted_ids: list[str] = []
    for row in rows:
        if not _is_trash_item_allowed(row["original_path"], allowed_roots):
            continue
        tp = Path(row["trash_path"])
        if not _is_safe_trash_storage_path(tp):
            continue
        try:
            _remove_fs_path(tp)
            deleted_ids.append(row["id"])
        except PermissionError as exc:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Permiso denegado al vaciar la papelera",
            ) from exc

    if deleted_ids:
        with get_db() as conn:
            conn.executemany(
                "DELETE FROM trash_items WHERE id = ?",
                [(item_id,) for item_id in deleted_ids],
            )

    return {"ok": True, "deleted_count": len(deleted_ids)}


@router.delete("/{item_id}")
def delete_trash_item(item_id: str, user: dict = Depends(require_write)) -> dict:
    allowed_roots = get_allowed_roots(user)
    with get_db() as conn:
        row = conn.execute(
            "SELECT id, name, original_path, trash_path FROM trash_items WHERE id = ?",
            (item_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Elemento no encontrado en la papelera",
            )

    if not _is_trash_item_allowed(row["original_path"], allowed_roots):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="No tienes permisos para eliminar este elemento de la papelera",
        )
    tp = Path(row["trash_path"])
    if not _is_safe_trash_storage_path(tp):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Ruta de papelera inválida",
        )

    try:
        _remove_fs_path(tp)
    except PermissionError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Permiso denegado al eliminar {row['name']}",
        ) from exc

    with get_db() as conn:
        conn.execute("DELETE FROM trash_items WHERE id = ?", (item_id,))

    return {"ok": True, "id": item_id}

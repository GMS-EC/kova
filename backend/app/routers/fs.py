from __future__ import annotations

import asyncio
import csv
import errno
import hashlib
import os
import shutil
import stat
import subprocess
import tarfile
import tempfile
import threading
import time
import xml.etree.ElementTree as ET
import zipfile
from collections import defaultdict
from io import BytesIO
from pathlib import Path
from typing import Callable, Literal
from urllib.parse import urlparse
from uuid import uuid4

import aiofiles
import httpx
import psutil
from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
    status,
)
from fastapi.responses import FileResponse, StreamingResponse
from PIL import Image, ImageOps
from pydantic import BaseModel, Field
from zipstream import ZipStream

from ..config import get_settings
from ..database import get_db, log_audit, utc_now_iso
from ..security import (
    get_allowed_roots,
    require_admin,
    require_auth,
    require_elevation_if_needed,
    require_write,
    resolve_safe_path,
    validate_archive_member_path,
    validate_entry_name,
    validate_relative_upload_path,
)
from ..tasks import TaskState, task_manager
from ..utils import (
    can_chown,
    format_mode,
    format_mode_octal,
    get_file_group,
    get_file_owner,
    guess_mime_type,
    is_archive_file,
    is_binary_bytes,
    is_editable_text_path,
    is_image_thumbnail_supported,
    is_thumbnail_supported,
    safe_content_disposition,
    unique_destination_path,
    validate_outbound_url,
)
from .trash import TRASH_FOLDER_NAME, move_to_trash

try:
    import grp
    import pwd
except ImportError:  # pragma: no cover - Windows fallback
    grp = None  # type: ignore[assignment]
    pwd = None  # type: ignore[assignment]

router = APIRouter(prefix="/api/fs", tags=["filesystem"])

CHUNK_SIZE = 1024 * 1024
PARTIAL_HASH_BYTES = 64 * 1024
DISK_USAGE_CACHE_TTL = 180.0
DISK_USAGE_CACHE_MAX = 64
MAX_EXTRACT_BYTES = 2 * 1024 * 1024 * 1024
Image.MAX_IMAGE_PIXELS = 40_000_000

_DISK_USAGE_CACHE: dict[tuple[str, int], tuple[float, dict]] = {}
_DISK_USAGE_LOCK = threading.Lock()
_VIDEO_THUMB_SEM = threading.Semaphore(2)


class MkdirRequest(BaseModel):
    parent_path: str
    name: str


class TouchRequest(BaseModel):
    parent_path: str
    name: str


class RenameRequest(BaseModel):
    path: str
    new_name: str


class CopyMoveRequest(BaseModel):
    sources: list[str]
    destination: str
    conflict: Literal["rename", "overwrite", "skip"] = "rename"


class DeleteRequest(BaseModel):
    paths: list[str]
    permanent: bool = False


class ChownRequest(BaseModel):
    path: str
    owner: str | None = None
    group: str | None = None
    recursive: bool = False


class SymlinkRequest(BaseModel):
    parent_path: str
    name: str
    target_path: str


class DuplicatesRequest(BaseModel):
    path: str
    min_size: int = Field(default=1024, ge=1)


class RemoteDownloadRequest(BaseModel):
    url: str = Field(..., min_length=8, max_length=2048)
    destination: str
    filename: str | None = Field(default=None, max_length=255)


class DownloadZipRequest(BaseModel):
    paths: list[str]


class SaveContentRequest(BaseModel):
    path: str
    content: str


class CompressRequest(BaseModel):
    paths: list[str]
    destination_name: str = Field(..., min_length=1, max_length=255)
    format: Literal["zip", "tar.gz"] = "zip"


class ExtractRequest(BaseModel):
    path: str
    destination_dir: str


class ChmodRequest(BaseModel):
    path: str
    mode_octal: str = Field(..., min_length=3, max_length=4)
    recursive: bool = False


def _matching_root(target: Path, allowed_roots: list[Path]) -> Path:
    candidates = [r for r in allowed_roots if target.is_relative_to(r.resolve(strict=False))]
    if not candidates:
        return allowed_roots[0]
    candidates.sort(key=lambda r: len(r.parts), reverse=True)
    return candidates[0]


def _build_breadcrumbs(target: Path, root: Path, root_label: str) -> list[dict[str, str]]:
    crumbs = [{"name": root_label, "path": str(root)}]
    if target == root:
        return crumbs
    try:
        rel = target.relative_to(root)
    except ValueError:
        return [{"name": target.name or str(target), "path": str(target)}]
    current = root
    for part in rel.parts:
        current = current / part
        crumbs.append({"name": part, "path": str(current)})
    return crumbs


def _serialize_item(entry: Path) -> dict:
    try:
        st = entry.lstat()
    except OSError:
        st = entry.stat()

    is_symlink = stat.S_ISLNK(st.st_mode)
    try:
        target_st = entry.stat() if is_symlink else st
    except OSError:
        target_st = st

    is_dir = stat.S_ISDIR(target_st.st_mode)
    size = 0 if is_dir else int(target_st.st_size)
    symlink_target: str | None = None
    symlink_broken = False
    if is_symlink:
        try:
            symlink_target = os.readlink(entry)
        except OSError:
            symlink_target = None
        symlink_broken = not entry.exists()

    return {
        "name": entry.name,
        "path": str(entry),
        "is_dir": is_dir,
        "is_symlink": is_symlink,
        "symlink_target": symlink_target,
        "symlink_broken": symlink_broken,
        "size": size,
        "mtime": int(target_st.st_mtime),
        "mode": format_mode(target_st.st_mode),
        "mode_octal": format_mode_octal(target_st.st_mode),
        "owner": get_file_owner(target_st.st_uid),
        "group": get_file_group(target_st.st_gid),
        "uid": int(target_st.st_uid),
        "gid": int(target_st.st_gid),
        "mime_type": guess_mime_type(entry) if not is_dir else "inode/directory",
        "is_editable": False if is_dir else is_editable_text_path(entry),
        "has_thumbnail": False if is_dir else is_thumbnail_supported(entry),
        "is_archive": False if is_dir else is_archive_file(entry),
    }


def _calc_dir_stats(target: Path) -> tuple[int, int, int]:
    total_size = 0
    file_count = 0
    dir_count = 0
    for root, dirs, files in os.walk(target, followlinks=False):
        dir_count += len(dirs)
        for fname in files:
            file_count += 1
            try:
                total_size += Path(root, fname).stat(follow_symlinks=False).st_size
            except OSError:
                continue
    return total_size, file_count, dir_count


def _sort_items(items: list[dict], sort: str, order: str) -> list[dict]:
    reverse = order.lower() == "desc"

    def key_fn(item: dict):
        if sort == "date":
            return (0 if item["is_dir"] else 1, item["mtime"], item["name"].lower())
        if sort == "size":
            return (0 if item["is_dir"] else 1, item["size"], item["name"].lower())
        if sort == "type":
            ext = Path(item["name"]).suffix.lower() if not item["is_dir"] else ""
            return (0 if item["is_dir"] else 1, ext, item["name"].lower())
        return (0 if item["is_dir"] else 1, item["name"].lower())

    items.sort(key=key_fn, reverse=False)
    if reverse:
        dirs = [i for i in items if i["is_dir"]]
        files = [i for i in items if not i["is_dir"]]
        dirs.reverse()
        files.reverse()
        return dirs + files
    return items


@router.get("/list")
def list_directory(
    path: str | None = Query(default=None),
    show_hidden: bool = Query(default=False),
    sort: Literal["name", "date", "size", "type"] = Query(default="name"),
    order: Literal["asc", "desc"] = Query(default="asc"),
    user: dict = Depends(require_auth),
) -> dict:
    settings = get_settings()
    allowed_roots = get_allowed_roots(user)
    target_raw = path if path is not None and path.strip() else str(allowed_roots[0] if allowed_roots else settings.root_dir)
    target = resolve_safe_path(target_raw, allowed_roots)

    if not target.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="La carpeta no existe",
        )
    if not target.is_dir():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="La ruta indicada no es una carpeta",
        )

    items: list[dict] = []
    try:
        with os.scandir(target) as entries:
            for entry in entries:
                if entry.name == TRASH_FOLDER_NAME:
                    continue
                if not show_hidden and entry.name.startswith("."):
                    continue
                items.append(_serialize_item(Path(entry.path)))
    except PermissionError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Permiso denegado en esta carpeta",
        ) from exc

    items = _sort_items(items, sort, order)
    matched_root = _matching_root(target, allowed_roots)
    root_label = "Root" if matched_root == settings.root_dir.resolve(strict=False) else (matched_root.name or str(matched_root))
    breadcrumbs = _build_breadcrumbs(target, matched_root, root_label)

    return {
        "current_path": str(target),
        "root_id": str(matched_root),
        "breadcrumbs": breadcrumbs,
        "items": items,
        "total": len(items),
    }


@router.get("/stat")
def stat_path(
    path: str = Query(...),
    calc_size: bool = Query(default=False),
    user: dict = Depends(require_auth),
) -> dict:
    allowed_roots = get_allowed_roots(user)
    target = resolve_safe_path(path, allowed_roots)
    if not target.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Elemento no encontrado")

    info = _serialize_item(target)
    info["can_chown"] = can_chown()
    if calc_size and info["is_dir"]:
        total_size, file_count, dir_count = _calc_dir_stats(target)
        info.update(
            {
                "size": total_size,
                "recursive_size": total_size,
                "file_count": file_count,
                "dir_count": dir_count,
            }
        )
    return {"item": info}


@router.post("/mkdir")
def make_dir(payload: MkdirRequest, request: Request, user: dict = Depends(require_write)) -> dict:
    allowed_roots = get_allowed_roots(user)
    parent = resolve_safe_path(payload.parent_path, allowed_roots)
    name = validate_entry_name(payload.name)
    if not parent.exists() or not parent.is_dir():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Carpeta padre no encontrada")

    target = resolve_safe_path(str(parent / name), allowed_roots)
    require_elevation_if_needed(request, user, paths=[target])
    if target.exists():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Ya existe un elemento con ese nombre")
    try:
        target.mkdir(parents=False, exist_ok=False)
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Permiso denegado para crear carpeta") from exc
    return {"item": _serialize_item(target)}


@router.post("/touch")
def touch_file(payload: TouchRequest, request: Request, user: dict = Depends(require_write)) -> dict:
    allowed_roots = get_allowed_roots(user)
    parent = resolve_safe_path(payload.parent_path, allowed_roots)
    name = validate_entry_name(payload.name)
    if not parent.exists() or not parent.is_dir():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Carpeta padre no encontrada")

    target = resolve_safe_path(str(parent / name), allowed_roots)
    require_elevation_if_needed(request, user, paths=[target])
    if target.exists():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Ya existe un elemento con ese nombre")
    try:
        target.write_bytes(b"")
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Permiso denegado para crear archivo") from exc
    return {"item": _serialize_item(target)}


@router.post("/rename")
def rename_entry(payload: RenameRequest, request: Request, user: dict = Depends(require_write)) -> dict:
    allowed_roots = get_allowed_roots(user)
    source = resolve_safe_path(payload.path, allowed_roots)
    if not source.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Elemento no encontrado")

    new_name = validate_entry_name(payload.new_name)
    dest = resolve_safe_path(str(source.parent / new_name), allowed_roots)
    require_elevation_if_needed(request, user, paths=[source, dest])
    if dest == source:
        return {"item": _serialize_item(source)}
    if dest.exists():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Ya existe un elemento con ese nombre")
    try:
        source.rename(dest)
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Permiso denegado para renombrar") from exc
    log_audit(
        "rename",
        user_id=user.get("id"),
        username=user.get("username"),
        ip=request.client.host if request.client else None,
        target_path=str(source),
        details=f"-> {dest.name}",
    )
    return {"item": _serialize_item(dest)}


def _copy_entry_sync(src: Path, dest: Path, task: TaskState | None = None) -> None:
    if task and task.cancel_event.is_set():
        return
    if src.is_dir():
        dest.mkdir(parents=True, exist_ok=True)
        for child in src.iterdir():
            if task and task.cancel_event.is_set():
                return
            _copy_entry_sync(child, dest / child.name, task)
    else:
        dest.parent.mkdir(parents=True, exist_ok=True)
        with src.open("rb") as f_in, dest.open("wb") as f_out:
            while True:
                if task and task.cancel_event.is_set():
                    return
                chunk = f_in.read(CHUNK_SIZE)
                if not chunk:
                    break
                f_out.write(chunk)
                if task:
                    task_manager.update(task, processed_bytes=task.processed_bytes + len(chunk))
        try:
            shutil.copystat(src, dest)
        except OSError:
            pass


def _resolve_conflict_dest(dest: Path, conflict: str) -> Path | None:
    if not dest.exists():
        return dest
    if conflict == "skip":
        return None
    if conflict == "overwrite":
        return dest
    return unique_destination_path(dest)


_WIN_INVALID_CHARS = set(':*?"<>|')
_FAT_LIMIT_BYTES = 4 * 1024 * 1024 * 1024 - 1


def _get_mount_fstype(path: Path) -> str:
    best_len = -1
    best_fs = ""
    try:
        target = str(path.resolve(strict=False))
        for part in psutil.disk_partitions(all=True):
            mp = part.mountpoint or ""
            if target.startswith(mp) and len(mp) > best_len:
                best_len = len(mp)
                best_fs = (part.fstype or "").lower()
    except OSError:
        return ""
    return best_fs


def _check_fs_compatibility(src: Path, dest_dir: Path, name: str) -> None:
    fstype = _get_mount_fstype(dest_dir)
    if fstype in {"vfat", "fat32", "msdos", "exfat", "ntfs"}:
        bad = [ch for ch in name if ch in _WIN_INVALID_CHARS]
        if bad:
            raise ValueError(
                f"El sistema de archivos de destino ({fstype}) no admite el carácter '{bad[0]}' en '{name}'"
            )
    if fstype in {"vfat", "fat32", "msdos"} and src.is_file():
        try:
            if src.stat().st_size >= _FAT_LIMIT_BYTES:
                raise ValueError(
                    f"FAT32 ({fstype}) no admite archivos de 4 GB o más: {src.name}"
                )
        except OSError:
            pass


def _perform_copy_move_sync(
    sources: list[Path],
    destination: Path,
    conflict: str,
    is_move: bool,
    task: TaskState | None = None,
) -> list[str]:
    results: list[str] = []
    for src in sources:
        if task and task.cancel_event.is_set():
            break
        if src.is_dir() and destination.resolve().is_relative_to(src.resolve()):
            raise ValueError(f"No se puede {'mover' if is_move else 'copiar'} una carpeta dentro de sí misma: {src.name}")
        _check_fs_compatibility(src, destination, src.name)
        target = _resolve_conflict_dest(destination / src.name, conflict)
        if target is None:
            continue
        if target.exists() and conflict == "overwrite" and target != src:
            if target.is_dir():
                shutil.rmtree(target)
            else:
                target.unlink(missing_ok=True)

        if is_move:
            try:
                shutil.move(str(src), str(target))
                if task and target.is_file():
                    task_manager.update(task, processed_bytes=task.processed_bytes + target.stat().st_size)
            except OSError:
                _copy_entry_sync(src, target, task)
                if src.is_dir():
                    shutil.rmtree(src)
                else:
                    src.unlink(missing_ok=True)
        else:
            _copy_entry_sync(src, target, task)
        results.append(str(target))
    return results


def _should_run_bg(sources: list[Path]) -> tuple[bool, int]:
    total = 0
    has_dir = False
    for s in sources:
        if s.is_dir():
            has_dir = True
            sz, _, _ = _calc_dir_stats(s)
            total += sz
        else:
            try:
                total += s.stat().st_size
            except OSError:
                pass
    return (has_dir or total > 20 * 1024 * 1024), total


@router.post("/copy")
async def copy_entries(payload: CopyMoveRequest, request: Request, user: dict = Depends(require_write)) -> dict:
    allowed_roots = await asyncio.to_thread(get_allowed_roots, user)
    dest = resolve_safe_path(payload.destination, allowed_roots)
    if not dest.exists() or not dest.is_dir():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Carpeta destino no encontrada")
    sources = [resolve_safe_path(p, allowed_roots) for p in payload.sources]
    for s in sources:
        if not s.exists():
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"No encontrado: {s.name}")
    require_elevation_if_needed(request, user, paths=[dest])

    run_bg, total_bytes = await asyncio.to_thread(_should_run_bg, sources)
    if run_bg:
        label = f"Copiando {len(sources)} elemento(s) a {dest.name or str(dest)}"
        task = task_manager.create_task("copy", label, total_bytes=total_bytes)

        async def _runner() -> None:
            try:
                results = await asyncio.to_thread(
                    _perform_copy_move_sync, sources, dest, payload.conflict, False, task
                )
                if task.cancel_event.is_set():
                    task_manager.update(task, status_value="cancelled")
                else:
                    task_manager.update(task, progress=100.0, status_value="completed", result={"paths": results})
            except Exception as exc:
                task_manager.update(task, status_value="error", error=str(exc))

        asyncio.create_task(_runner())
        return {"ok": True, "background": True, "task_id": task.id}

    try:
        results = await asyncio.to_thread(_perform_copy_move_sync, sources, dest, payload.conflict, False, None)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except OSError as exc:
        if exc.errno == errno.ENOSPC:
            raise HTTPException(status_code=507, detail="Espacio insuficiente en disco") from exc
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="No se pudo completar la copia") from exc
    return {"ok": True, "background": False, "paths": results}


@router.post("/move")
async def move_entries(payload: CopyMoveRequest, request: Request, user: dict = Depends(require_write)) -> dict:
    allowed_roots = await asyncio.to_thread(get_allowed_roots, user)
    dest = resolve_safe_path(payload.destination, allowed_roots)
    if not dest.exists() or not dest.is_dir():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Carpeta destino no encontrada")
    sources = [resolve_safe_path(p, allowed_roots) for p in payload.sources]
    for s in sources:
        if not s.exists():
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"No encontrado: {s.name}")
    require_elevation_if_needed(request, user, paths=[*sources, dest])

    try:
        results = await asyncio.to_thread(
            _perform_copy_move_sync, sources, dest, payload.conflict, True, None
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Elemento no encontrado") from exc
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Permiso denegado al mover") from exc
    except OSError as exc:
        if exc.errno == errno.ENOSPC:
            raise HTTPException(status_code=507, detail="Espacio insuficiente en disco") from exc
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="No se pudo mover el elemento") from exc
    log_audit(
        "move",
        user_id=user.get("id"),
        username=user.get("username"),
        ip=request.client.host if request.client else None,
        target_path=str(dest),
        details=f"{len(sources)} item(s)",
    )
    return {"ok": True, "paths": results}


@router.post("/delete")
def delete_entries(payload: DeleteRequest, request: Request, user: dict = Depends(require_write)) -> dict:
    allowed_roots = get_allowed_roots(user)
    settings = get_settings()
    root_resolved = settings.root_dir.resolve(strict=False)
    data_resolved = settings.data_dir.resolve(strict=False)
    trash_resolved = settings.trash_dir.resolve(strict=False)
    deleted: list[str] = []
    trashed_items: list[dict] = []

    resolved_targets = [resolve_safe_path(raw, allowed_roots) for raw in payload.paths]
    require_elevation_if_needed(request, user, paths=resolved_targets)

    for target in resolved_targets:
        if (
            target == root_resolved
            or target == data_resolved
            or target == trash_resolved
            or target.name == TRASH_FOLDER_NAME
            or root_resolved.is_relative_to(target)
            or data_resolved.is_relative_to(target)
            or trash_resolved.is_relative_to(target)
            or target.is_relative_to(data_resolved)
            or target.is_relative_to(trash_resolved)
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="No se puede eliminar la carpeta raíz, de datos o la papelera del sistema",
            )
        if not target.exists() and not target.is_symlink():
            continue
        try:
            if not payload.permanent:
                trashed = move_to_trash(target, allowed_roots)
                trashed_items.append(trashed)
                deleted.append(str(target))
            else:
                if target.is_symlink() or target.is_file():
                    target.unlink(missing_ok=True)
                else:
                    shutil.rmtree(target)
                deleted.append(str(target))
        except PermissionError as exc:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Permiso denegado al eliminar {target.name}",
            ) from exc

    log_audit(
        "delete",
        user_id=user.get("id"),
        username=user.get("username"),
        ip=request.client.host if request.client else None,
        target_path=deleted[0] if deleted else None,
        details=f"count={len(deleted)} permanent={payload.permanent}",
    )
    return {
        "ok": True,
        "deleted": deleted,
        "trashed": not payload.permanent,
        "trash_items": trashed_items,
    }


@router.post("/upload")
async def upload_file(
    request: Request,
    destination: str = Form(...),
    relative_path: str | None = Form(default=None),
    file: UploadFile = File(...),
    user: dict = Depends(require_write),
) -> dict:
    allowed_roots = await asyncio.to_thread(get_allowed_roots, user)
    dest_dir = resolve_safe_path(destination, allowed_roots)
    if not dest_dir.exists() or not dest_dir.is_dir():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Carpeta destino no encontrada")

    if relative_path and relative_path.strip():
        rel = validate_relative_upload_path(relative_path)
        target = resolve_safe_path(str(dest_dir / rel), allowed_roots)
    else:
        safe_name = validate_entry_name(file.filename or "archivo")
        target = resolve_safe_path(str(dest_dir / safe_name), allowed_roots)
    require_elevation_if_needed(request, user, paths=[target])

    settings = get_settings()
    target.parent.mkdir(parents=True, exist_ok=True)
    total_written = 0
    try:
        async with aiofiles.open(target, "wb") as out_file:
            while True:
                chunk = await file.read(CHUNK_SIZE)
                if not chunk:
                    break
                total_written += len(chunk)
                if settings.max_upload_bytes > 0 and total_written > settings.max_upload_bytes:
                    raise HTTPException(
                        status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                        detail="El archivo excede el tamaño máximo permitido",
                    )
                await out_file.write(chunk)
    except HTTPException:
        target.unlink(missing_ok=True)
        raise
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Permiso denegado al subir archivo") from exc
    except OSError as exc:
        if exc.errno == errno.ENOSPC:
            raise HTTPException(status_code=507, detail="Espacio insuficiente en disco") from exc
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Error de escritura al subir archivo") from exc
    finally:
        await file.close()

    log_audit(
        "upload",
        user_id=user.get("id"),
        username=user.get("username"),
        ip=request.client.host if request.client else None,
        target_path=str(target),
        details=f"{total_written} bytes",
    )
    return {"ok": True, "size": total_written, "item": _serialize_item(target)}


def _parse_range_header(range_header: str | None, file_size: int) -> tuple[int, int] | None:
    if not range_header or not range_header.strip().startswith("bytes="):
        return None
    spec = range_header.strip()[6:].split(",")[0].strip()
    if "-" not in spec:
        return None
    start_str, end_str = spec.split("-", 1)
    if not start_str and not end_str:
        return None
    try:
        if not start_str:
            suffix = int(end_str)
            if suffix <= 0:
                return None
            start = max(0, file_size - suffix)
            end = file_size - 1
        else:
            start = int(start_str)
            end = int(end_str) if end_str else file_size - 1
    except ValueError:
        return None
    if start < 0 or start >= file_size or end < start:
        raise HTTPException(
            status_code=status.HTTP_416_REQUESTED_RANGE_NOT_SATISFIABLE,
            detail="Rango solicitado no satisfacible",
            headers={"Content-Range": f"bytes */{file_size}"},
        )
    end = min(end, file_size - 1)
    return start, end


def stream_file_with_range(target: Path, request: Request, inline: bool = False) -> StreamingResponse:
    file_size = target.stat().st_size
    mime_type = guess_mime_type(target)
    range_tuple = _parse_range_header(request.headers.get("range"), file_size)
    headers = {
        "Accept-Ranges": "bytes",
        "Content-Disposition": safe_content_disposition(target.name, inline),
        "X-Content-Type-Options": "nosniff",
    }

    if range_tuple is None:
        headers["Content-Length"] = str(file_size)

        async def _full_iter():
            async with aiofiles.open(target, "rb") as f:
                while True:
                    chunk = await f.read(CHUNK_SIZE)
                    if not chunk:
                        break
                    yield chunk

        return StreamingResponse(_full_iter(), status_code=200, media_type=mime_type, headers=headers)

    start, end = range_tuple
    content_length = end - start + 1
    headers["Content-Range"] = f"bytes {start}-{end}/{file_size}"
    headers["Content-Length"] = str(content_length)

    async def _range_iter():
        remaining = content_length
        async with aiofiles.open(target, "rb") as f:
            await f.seek(start)
            while remaining > 0:
                to_read = min(CHUNK_SIZE, remaining)
                chunk = await f.read(to_read)
                if not chunk:
                    break
                remaining -= len(chunk)
                yield chunk

    return StreamingResponse(_range_iter(), status_code=206, media_type=mime_type, headers=headers)


@router.get("/download")
def download_file(
    request: Request,
    path: str = Query(...),
    inline: bool = Query(default=False),
    user: dict = Depends(require_auth),
) -> StreamingResponse:
    allowed_roots = get_allowed_roots(user)
    target = resolve_safe_path(path, allowed_roots)
    if not target.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archivo no encontrado")
    if target.is_dir():
        return _stream_zip_response([target], f"{target.name or 'carpeta'}.zip")
    return stream_file_with_range(target, request, inline=inline)


def _stream_zip_response(paths: list[Path], zip_name: str) -> StreamingResponse:
    zs = ZipStream(compress_type=zipfile.ZIP_DEFLATED, compress_level=1)
    for target in paths:
        if target.is_dir():
            zs.add_path(str(target), arcname=target.name)
        elif target.is_file():
            zs.add_path(str(target), arcname=target.name)

    return StreamingResponse(
        zs,
        media_type="application/zip",
        headers={"Content-Disposition": safe_content_disposition(zip_name, inline=False)},
    )


@router.post("/download-zip")
def download_zip(payload: DownloadZipRequest, user: dict = Depends(require_auth)) -> StreamingResponse:
    if not payload.paths:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No se seleccionaron elementos")
    allowed_roots = get_allowed_roots(user)
    targets = [resolve_safe_path(p, allowed_roots) for p in payload.paths]
    for t in targets:
        if not t.exists():
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"No encontrado: {t.name}")
    zip_name = f"{targets[0].name}.zip" if len(targets) == 1 else "archivos.zip"
    return _stream_zip_response(targets, zip_name)


@router.get("/thumbnail")
def get_thumbnail(
    request: Request,
    path: str = Query(...),
    user: dict = Depends(require_auth),
) -> Response:
    settings = get_settings()
    allowed_roots = get_allowed_roots(user)
    target = resolve_safe_path(path, allowed_roots)
    if not target.exists() or not target.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Imagen no encontrada")
    VIDEO_THUMB_EXTS = {".mp4", ".mkv", ".mov", ".webm", ".avi", ".m4v"}
    is_vid = target.suffix.lower() in VIDEO_THUMB_EXTS
    if not is_image_thumbnail_supported(target) and not is_vid:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Formato no soportado para miniatura")

    st = target.stat()
    cache_key = hashlib.sha256(f"{target}:{st.st_mtime_ns}:{st.st_size}".encode("utf-8")).hexdigest()[:24]
    etag = f'"{cache_key}"'
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304)

    settings.thumbnails_dir.mkdir(parents=True, exist_ok=True)
    thumb_path = settings.thumbnails_dir / f"{cache_key}.webp"

    if not thumb_path.exists():
        if is_vid:
            ffmpeg_bin = shutil.which("ffmpeg")
            if not ffmpeg_bin:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="ffmpeg no está disponible para miniaturas de video",
                )
            try:
                with _VIDEO_THUMB_SEM:
                    subprocess.run(
                        [
                            ffmpeg_bin,
                            "-y",
                            "-protocol_whitelist",
                            "file,pipe",
                            "-ss",
                            "00:00:01",
                            "-i",
                            str(target),
                            "-vframes",
                            "1",
                            "-vf",
                            "scale=256:-1",
                            str(thumb_path),
                        ],
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                        timeout=10,
                        check=True,
                    )
            except Exception as exc:
                thumb_path.unlink(missing_ok=True)
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail="No se pudo generar la miniatura de video",
                ) from exc
        else:
            try:
                with Image.open(target) as img:
                    img = ImageOps.exif_transpose(img)
                    if img.mode not in ("RGB", "RGBA"):
                        img = img.convert("RGB")
                    img.thumbnail((256, 256), Image.Resampling.LANCZOS)
                    buf = BytesIO()
                    img.save(buf, format="WEBP", quality=80)
                    thumb_path.write_bytes(buf.getvalue())
            except Image.DecompressionBombError as exc:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail="La imagen excede el límite seguro de píxeles",
                ) from exc
            except Exception as exc:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail="No se pudo generar la miniatura",
                ) from exc

    return FileResponse(
        path=str(thumb_path),
        media_type="image/webp",
        headers={
            "ETag": etag,
            "Cache-Control": "public, max-age=86400",
        },
    )


@router.get("/content")
def read_content(
    path: str = Query(...),
    force: bool = Query(default=False),
    user: dict = Depends(require_auth),
) -> dict:
    settings = get_settings()
    allowed_roots = get_allowed_roots(user)
    target = resolve_safe_path(path, allowed_roots)
    if not target.exists() or not target.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archivo no encontrado")

    size = target.stat().st_size
    if size > settings.max_edit_file_bytes and not force:
        return {
            "path": str(target),
            "name": target.name,
            "size": size,
            "too_large": True,
            "max_bytes": settings.max_edit_file_bytes,
            "read_only": True,
            "content": "",
        }

    try:
        with target.open("rb") as f:
            sample = f.read(8192)
        if is_binary_bytes(sample):
            raise HTTPException(
                status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                detail="El archivo es binario y no se puede abrir en el editor de texto",
            )
        read_only = False
        if size > settings.max_edit_file_bytes:
            with target.open("rb") as f:
                raw = f.read(settings.max_edit_file_bytes)
            read_only = True
        else:
            raw = target.read_bytes()
        text = raw.decode("utf-8", errors="replace")
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Permiso denegado") from exc

    return {
        "path": str(target),
        "name": target.name,
        "size": size,
        "too_large": size > settings.max_edit_file_bytes,
        "read_only": read_only,
        "content": text,
    }


def _save_file_revision(target: Path, username: str | None = None, max_keep: int = 10) -> None:
    if not target.exists() or not target.is_file():
        return
    settings = get_settings()
    if target.stat().st_size > settings.max_edit_file_bytes:
        return
    settings.revisions_dir.mkdir(parents=True, exist_ok=True)
    stored_name = f"{uuid4().hex}.rev"
    rev_path = settings.revisions_dir / stored_name
    shutil.copy2(target, rev_path)
    size = rev_path.stat().st_size
    with get_db() as conn:
        conn.execute(
            "INSERT INTO file_revisions (path, stored_name, size, username, created_at) VALUES (?, ?, ?, ?, ?)",
            (str(target), stored_name, size, username or "", utc_now_iso()),
        )
        old_rows = conn.execute(
            "SELECT id, stored_name FROM file_revisions WHERE path = ? ORDER BY id DESC LIMIT -1 OFFSET ?",
            (str(target), max_keep),
        ).fetchall()
        for old in old_rows:
            (settings.revisions_dir / old["stored_name"]).unlink(missing_ok=True)
            conn.execute("DELETE FROM file_revisions WHERE id = ?", (old["id"],))


@router.put("/content")
def save_content(payload: SaveContentRequest, request: Request, user: dict = Depends(require_write)) -> dict:
    allowed_roots = get_allowed_roots(user)
    target = resolve_safe_path(payload.path, allowed_roots)
    require_elevation_if_needed(request, user, paths=[target])
    if not target.parent.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Carpeta padre no encontrada")

    try:
        _save_file_revision(target, user.get("username"))
    except OSError:
        pass

    tmp_path = target.parent / f".{target.name}.tmp.{os.getpid()}"
    try:
        tmp_path.write_bytes(payload.content.encode("utf-8"))
        if target.exists():
            try:
                shutil.copymode(target, tmp_path)
            except OSError:
                pass
        os.replace(tmp_path, target)
    except PermissionError as exc:
        tmp_path.unlink(missing_ok=True)
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Permiso denegado al guardar") from exc
    except OSError as exc:
        tmp_path.unlink(missing_ok=True)
        if exc.errno == errno.ENOSPC:
            raise HTTPException(status_code=507, detail="Espacio insuficiente en disco") from exc
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="No se pudo guardar el archivo") from exc
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise

    return {"ok": True, "item": _serialize_item(target)}


@router.get("/revisions")
def list_revisions(
    path: str = Query(...),
    user: dict = Depends(require_auth),
) -> dict:
    allowed_roots = get_allowed_roots(user)
    target = resolve_safe_path(path, allowed_roots)
    with get_db() as conn:
        rows = conn.execute(
            "SELECT id, size, username, created_at FROM file_revisions WHERE path = ? ORDER BY id DESC LIMIT 20",
            (str(target),),
        ).fetchall()
    return {
        "revisions": [
            {
                "id": int(r["id"]),
                "size": int(r["size"]),
                "username": r["username"] or "",
                "created_at": r["created_at"],
            }
            for r in rows
        ]
    }


@router.get("/revisions/{rev_id}")
def get_revision(rev_id: int, user: dict = Depends(require_auth)) -> dict:
    settings = get_settings()
    allowed_roots = get_allowed_roots(user)
    with get_db() as conn:
        row = conn.execute(
            "SELECT id, path, stored_name, size, username, created_at FROM file_revisions WHERE id = ?",
            (rev_id,),
        ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Revisión no encontrada")
    resolve_safe_path(row["path"], allowed_roots)
    rev_path = settings.revisions_dir / row["stored_name"]
    if not rev_path.is_file():
        raise HTTPException(status_code=404, detail="Archivo de revisión no encontrado")
    return {
        "id": int(row["id"]),
        "path": row["path"],
        "size": int(row["size"]),
        "username": row["username"] or "",
        "created_at": row["created_at"],
        "content": rev_path.read_text(encoding="utf-8", errors="replace"),
    }


@router.post("/revisions/{rev_id}/restore")
def restore_revision(
    rev_id: int,
    request: Request,
    user: dict = Depends(require_write),
) -> dict:
    settings = get_settings()
    allowed_roots = get_allowed_roots(user)
    with get_db() as conn:
        row = conn.execute(
            "SELECT id, path, stored_name FROM file_revisions WHERE id = ?",
            (rev_id,),
        ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Revisión no encontrada")
    target = resolve_safe_path(row["path"], allowed_roots)
    require_elevation_if_needed(request, user, paths=[target])
    rev_path = settings.revisions_dir / row["stored_name"]
    if not rev_path.is_file():
        raise HTTPException(status_code=404, detail="Archivo de revisión no encontrado")
    try:
        _save_file_revision(target, user.get("username"))
    except OSError:
        pass
    tmp_path = target.parent / f".{target.name}.rev.{os.getpid()}"
    shutil.copy2(rev_path, tmp_path)
    os.replace(tmp_path, target)
    return {"ok": True, "item": _serialize_item(target), "content": target.read_text(encoding="utf-8", errors="replace")}


def _compress_sync(sources: list[Path], out_path: Path, fmt: str, task: TaskState) -> None:
    if fmt == "zip":
        with zipfile.ZipFile(out_path, "w", zipfile.ZIP_DEFLATED) as zf:
            for src in sources:
                if task.cancel_event.is_set():
                    out_path.unlink(missing_ok=True)
                    return
                if src.is_dir():
                    for root, _dirs, files in os.walk(src):
                        for fname in files:
                            if task.cancel_event.is_set():
                                out_path.unlink(missing_ok=True)
                                return
                            fp = Path(root, fname)
                            arcname = str(fp.relative_to(src.parent))
                            zf.write(fp, arcname)
                            task_manager.update(task, processed_bytes=task.processed_bytes + fp.stat().st_size)
                elif src.is_file():
                    zf.write(src, src.name)
                    task_manager.update(task, processed_bytes=task.processed_bytes + src.stat().st_size)
    else:
        with tarfile.open(out_path, "w:gz") as tf:
            for src in sources:
                if task.cancel_event.is_set():
                    out_path.unlink(missing_ok=True)
                    return
                tf.add(src, arcname=src.name)
                if src.is_file():
                    task_manager.update(task, processed_bytes=task.processed_bytes + src.stat().st_size)


@router.post("/compress")
async def compress_entries(payload: CompressRequest, user: dict = Depends(require_write)) -> dict:
    if not payload.paths:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No se seleccionaron elementos")
    allowed_roots = await asyncio.to_thread(get_allowed_roots, user)
    sources = [resolve_safe_path(p, allowed_roots) for p in payload.paths]
    for s in sources:
        if not s.exists():
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"No encontrado: {s.name}")

    safe_name = validate_entry_name(payload.destination_name)
    ext = ".zip" if payload.format == "zip" else ".tar.gz"
    if not safe_name.lower().endswith(ext):
        safe_name = f"{safe_name}{ext}"

    out_path = unique_destination_path(sources[0].parent / safe_name)
    _, total_bytes = await asyncio.to_thread(_should_run_bg, sources)
    task = task_manager.create_task("compress", f"Comprimiendo {out_path.name}", total_bytes=total_bytes)

    async def _runner() -> None:
        try:
            await asyncio.to_thread(_compress_sync, sources, out_path, payload.format, task)
            if task.cancel_event.is_set():
                task_manager.update(task, status_value="cancelled")
            else:
                task_manager.update(task, progress=100.0, status_value="completed", result={"path": str(out_path)})
        except Exception as exc:
            task_manager.update(task, status_value="error", error=str(exc))

    asyncio.create_task(_runner())
    return {"ok": True, "task_id": task.id, "output_path": str(out_path)}


def _extract_sync(archive_path: Path, dest_dir: Path, task: TaskState) -> None:
    try:
        free_bytes = shutil.disk_usage(dest_dir).free
        max_allowed = min(MAX_EXTRACT_BYTES, int(free_bytes * 0.8))
    except OSError:
        max_allowed = MAX_EXTRACT_BYTES

    extracted_bytes = 0
    lower = archive_path.name.lower()
    if lower.endswith(".zip"):
        with zipfile.ZipFile(archive_path, "r") as zf:
            infos = zf.infolist()
            total = sum(i.file_size for i in infos) or 1
            if total > max_allowed:
                raise ValueError("El contenido del archivo comprimido excede el límite seguro de extracción")
            task_manager.update(task, total_bytes=total)
            for info in infos:
                if task.cancel_event.is_set():
                    return
                if stat.S_ISLNK(info.external_attr >> 16):
                    raise ValueError("El archivo ZIP contiene enlaces simbólicos no permitidos")
                target = validate_archive_member_path(dest_dir, info.filename)
                if info.is_dir():
                    target.mkdir(parents=True, exist_ok=True)
                    continue
                target.parent.mkdir(parents=True, exist_ok=True)
                with zf.open(info, "r") as src, target.open("wb") as dst:
                    while True:
                        chunk = src.read(CHUNK_SIZE)
                        if not chunk:
                            break
                        extracted_bytes += len(chunk)
                        if extracted_bytes > max_allowed:
                            raise ValueError("Se superó el límite seguro de extracción (posible zip bomb)")
                        dst.write(chunk)
                        task_manager.update(task, processed_bytes=task.processed_bytes + len(chunk))
    elif lower.endswith((".tar", ".tar.gz", ".tgz", ".tar.bz2", ".tar.xz")):
        with tarfile.open(archive_path, "r:*") as tf:
            members = tf.getmembers()
            total = sum(m.size for m in members if m.isfile()) or 1
            if total > max_allowed:
                raise ValueError("El contenido del archivo comprimido excede el límite seguro de extracción")
            task_manager.update(task, total_bytes=total)
            for member in members:
                if task.cancel_event.is_set():
                    return
                if member.issym() or member.islnk() or member.isdev() or member.ischr() or member.isblk() or member.isfifo():
                    raise ValueError("El archivo comprimido contiene enlaces o dispositivos no permitidos")
                target = validate_archive_member_path(dest_dir, member.name)
                if member.isdir():
                    target.mkdir(parents=True, exist_ok=True)
                    continue
                if member.isfile():
                    target.parent.mkdir(parents=True, exist_ok=True)
                    extracted = tf.extractfile(member)
                    if extracted:
                        with extracted, target.open("wb") as dst:
                            while True:
                                chunk = extracted.read(CHUNK_SIZE)
                                if not chunk:
                                    break
                                extracted_bytes += len(chunk)
                                if extracted_bytes > max_allowed:
                                    raise ValueError("Se superó el límite seguro de extracción (posible zip bomb)")
                                dst.write(chunk)
                                task_manager.update(task, processed_bytes=task.processed_bytes + len(chunk))
    elif lower.endswith(".7z"):
        try:
            import py7zr
        except ImportError as exc:
            raise ValueError("Soporte .7z no disponible en este servidor (falta py7zr)") from exc
        with py7zr.SevenZipFile(archive_path, mode="r") as z7:
            infos = z7.list()
            total = sum(int(i.uncompressed or 0) for i in infos) or 1
            if total > max_allowed:
                raise ValueError("El contenido del archivo comprimido excede el límite seguro de extracción")
            task_manager.update(task, total_bytes=total)
            for info in infos:
                if task.cancel_event.is_set():
                    return
                validate_archive_member_path(dest_dir, info.filename)
                if info.is_symlink:
                    raise ValueError("El archivo 7z contiene enlaces simbólicos no permitidos")
            z7.extractall(path=dest_dir)
            task_manager.update(task, processed_bytes=total)
    else:
        raise ValueError("Formato de archivo comprimido no soportado")


@router.post("/extract")
async def extract_archive(payload: ExtractRequest, request: Request, user: dict = Depends(require_write)) -> dict:
    allowed_roots = await asyncio.to_thread(get_allowed_roots, user)
    archive_path = resolve_safe_path(payload.path, allowed_roots)
    dest_dir = resolve_safe_path(payload.destination_dir, allowed_roots)
    require_elevation_if_needed(request, user, paths=[dest_dir])
    if not archive_path.exists() or not archive_path.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archivo comprimido no encontrado")
    dest_dir.mkdir(parents=True, exist_ok=True)

    task = task_manager.create_task("extract", f"Extrayendo {archive_path.name}", total_bytes=archive_path.stat().st_size)

    async def _runner() -> None:
        try:
            await asyncio.to_thread(_extract_sync, archive_path, dest_dir, task)
            if task.cancel_event.is_set():
                task_manager.update(task, status_value="cancelled")
            else:
                task_manager.update(task, progress=100.0, status_value="completed", result={"destination": str(dest_dir)})
        except HTTPException as exc:
            task_manager.update(task, status_value="error", error=str(exc.detail))
        except Exception as exc:
            task_manager.update(task, status_value="error", error=str(exc))

    asyncio.create_task(_runner())
    return {"ok": True, "task_id": task.id}


@router.post("/chmod")
def chmod_entry(payload: ChmodRequest, request: Request, user: dict = Depends(require_write)) -> dict:
    allowed_roots = get_allowed_roots(user)
    target = resolve_safe_path(payload.path, allowed_roots)
    if not target.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Elemento no encontrado")
    require_elevation_if_needed(request, user, paths=[target])
    try:
        mode_int = int(payload.mode_octal.strip(), 8)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Permisos octales inválidos") from exc
    if mode_int < 0 or mode_int > 0o7777:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Rango de permisos inválido")

    try:
        os.chmod(target, mode_int)
        if payload.recursive and target.is_dir():
            for root, dirs, files in os.walk(target, followlinks=False):
                for d in dirs:
                    dp = Path(root, d)
                    if not dp.is_symlink():
                        os.chmod(dp, mode_int)
                for f in files:
                    fp = Path(root, f)
                    if not fp.is_symlink():
                        os.chmod(fp, mode_int)
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Permiso denegado al cambiar permisos") from exc

    log_audit(
        "chmod",
        user_id=user.get("id"),
        username=user.get("username"),
        ip=request.client.host if request.client else None,
        target_path=str(target),
        details=f"mode={payload.mode_octal.strip()} recursive={payload.recursive}",
    )
    return {"ok": True, "item": _serialize_item(target)}


@router.get("/search")
def search_files(
    path: str | None = Query(default=None),
    q: str = Query(..., min_length=1),
    ext: str | None = Query(default=None),
    min_size: int | None = Query(default=None, ge=0),
    max_size: int | None = Query(default=None, ge=0),
    modified_after: int | None = Query(default=None),
    modified_before: int | None = Query(default=None),
    content_search: bool = Query(default=False),
    limit: int = Query(default=100, ge=1, le=500),
    user: dict = Depends(require_auth),
) -> dict:
    settings = get_settings()
    allowed_roots = get_allowed_roots(user)
    target_raw = path if path and path.strip() else str(allowed_roots[0] if allowed_roots else settings.root_dir)
    base = resolve_safe_path(target_raw, allowed_roots)
    if not base.exists() or not base.is_dir():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Carpeta base no encontrada")

    needle = q.strip().lower()
    ext_filter = ext.strip().lower().lstrip(".") if ext and ext.strip() else None

    if not content_search:
        from .search_index import query_fts_index

        fts_paths = query_fts_index(
            base,
            q,
            ext=ext_filter,
            min_size=min_size,
            max_size=max_size,
            modified_after=modified_after,
            modified_before=modified_before,
            limit=limit,
        )
        if fts_paths is not None:
            return {
                "items": [_serialize_item(p) for p in fts_paths],
                "truncated": len(fts_paths) >= limit,
                "source": "fts5",
            }

    deadline = time.monotonic() + 8.0
    results: list[dict] = []

    for root, dirs, files in os.walk(base, followlinks=False):
        if time.monotonic() > deadline:
            return {"items": results, "truncated": True}
        dirs[:] = [d for d in dirs if d != TRASH_FOLDER_NAME]
        for name in dirs + files:
            if name == TRASH_FOLDER_NAME:
                continue
            fp = Path(root, name)
            try:
                is_dir = fp.is_dir()
                if ext_filter:
                    if is_dir or fp.suffix.lower().lstrip(".") != ext_filter:
                        continue
                st = fp.stat(follow_symlinks=False)
                if min_size is not None and (is_dir or st.st_size < min_size):
                    continue
                if max_size is not None and (is_dir or st.st_size > max_size):
                    continue
                if modified_after is not None and int(st.st_mtime) < modified_after:
                    continue
                if modified_before is not None and int(st.st_mtime) > modified_before:
                    continue

                matched = needle in name.lower()
                if not matched and content_search and not is_dir and st.st_size <= 512 * 1024 and is_editable_text_path(fp):
                    try:
                        text = fp.read_bytes().decode("utf-8", errors="ignore").lower()
                        matched = needle in text
                    except OSError:
                        matched = False
                if matched:
                    results.append(_serialize_item(fp))
                    if len(results) >= limit:
                        return {"items": results, "truncated": True}
            except OSError:
                continue

    return {"items": results, "truncated": False}


@router.get("/archive/list")
def list_archive_entries(
    path: str = Query(...),
    user: dict = Depends(require_auth),
) -> dict:
    allowed_roots = get_allowed_roots(user)
    archive_path = resolve_safe_path(path, allowed_roots)
    if not archive_path.exists() or not archive_path.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archivo comprimido no encontrado")

    lower = archive_path.name.lower()
    entries: list[dict] = []
    if lower.endswith(".zip"):
        with zipfile.ZipFile(archive_path, "r") as zf:
            for info in zf.infolist()[:2000]:
                entries.append(
                    {
                        "name": info.filename,
                        "size": int(info.file_size),
                        "is_dir": info.is_dir(),
                    }
                )
    elif lower.endswith((".tar", ".tar.gz", ".tgz", ".tar.bz2", ".tar.xz")):
        with tarfile.open(archive_path, "r:*") as tf:
            for member in tf.getmembers()[:2000]:
                entries.append(
                    {
                        "name": member.name,
                        "size": int(member.size),
                        "is_dir": member.isdir(),
                    }
                )
    elif lower.endswith(".7z"):
        try:
            import py7zr
        except ImportError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Soporte .7z no disponible (falta py7zr)",
            ) from exc
        with py7zr.SevenZipFile(archive_path, mode="r") as z7:
            for info in z7.list()[:2000]:
                entries.append(
                    {
                        "name": info.filename,
                        "size": int(info.uncompressed or 0),
                        "is_dir": bool(info.is_directory),
                    }
                )
    else:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Formato de archivo no soportado")

    return {"path": str(archive_path), "name": archive_path.name, "entries": entries}


@router.get("/archive/download-entry")
def download_archive_entry(
    path: str = Query(...),
    entry: str = Query(...),
    user: dict = Depends(require_auth),
) -> StreamingResponse:
    allowed_roots = get_allowed_roots(user)
    archive_path = resolve_safe_path(path, allowed_roots)
    if not archive_path.exists() or not archive_path.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archivo comprimido no encontrado")

    safe_rel = validate_archive_member_path(Path("/__archive_root__"), entry)
    if safe_rel == Path("/__archive_root__"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Entrada inválida")

    lower = archive_path.name.lower()
    filename = Path(entry.replace("\\", "/")).name or "archivo"
    headers = {"Content-Disposition": safe_content_disposition(filename, inline=False)}

    if lower.endswith(".zip"):
        zf = zipfile.ZipFile(archive_path, "r")
        try:
            info = zf.getinfo(entry)
        except KeyError as exc:
            zf.close()
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Entrada no encontrada en el archivo") from exc
        if info.is_dir():
            zf.close()
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No se puede descargar una carpeta interna")

        def _zip_iter():
            try:
                with zf.open(info, "r") as src:
                    while True:
                        chunk = src.read(CHUNK_SIZE)
                        if not chunk:
                            break
                        yield chunk
            finally:
                zf.close()

        return StreamingResponse(_zip_iter(), media_type="application/octet-stream", headers=headers)

    if lower.endswith(".7z"):
        try:
            import py7zr
        except ImportError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Soporte .7z no disponible (falta py7zr)",
            ) from exc
        tmpdir = tempfile.mkdtemp(prefix="kova_7z_")
        try:
            with py7zr.SevenZipFile(archive_path, mode="r") as z7:
                matched = [i for i in z7.list() if i.filename == entry]
                if not matched:
                    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Entrada no encontrada en el archivo")
                if matched[0].is_directory:
                    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No se puede descargar una carpeta interna")
                if matched[0].is_symlink:
                    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No se permiten enlaces simbólicos dentro del archivo")
                z7.extract(path=tmpdir, targets=[entry])
            extracted_path = Path(tmpdir) / entry
            tmpdir_resolved = Path(tmpdir).resolve()
            if extracted_path.is_symlink() or not extracted_path.resolve().is_relative_to(tmpdir_resolved):
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Ruta extraída inválida o fuera del directorio temporal")
            if not extracted_path.exists() or not extracted_path.is_file():
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No se pudo leer la entrada")

            def _7z_iter():
                try:
                    with extracted_path.open("rb") as src:
                        while True:
                            chunk = src.read(CHUNK_SIZE)
                            if not chunk:
                                break
                            yield chunk
                finally:
                    shutil.rmtree(tmpdir, ignore_errors=True)

            return StreamingResponse(_7z_iter(), media_type="application/octet-stream", headers=headers)
        except Exception:
            shutil.rmtree(tmpdir, ignore_errors=True)
            raise

    if lower.endswith((".tar", ".tar.gz", ".tgz", ".tar.bz2", ".tar.xz")):
        tf = tarfile.open(archive_path, "r:*")
        try:
            member = tf.getmember(entry)
        except KeyError as exc:
            tf.close()
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Entrada no encontrada en el archivo") from exc
        if not member.isfile():
            tf.close()
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="La entrada no es un archivo regular")
        extracted = tf.extractfile(member)
        if extracted is None:
            tf.close()
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No se pudo leer la entrada")

        def _tar_iter():
            try:
                with extracted:
                    while True:
                        chunk = extracted.read(CHUNK_SIZE)
                        if not chunk:
                            break
                        yield chunk
            finally:
                tf.close()

        return StreamingResponse(_tar_iter(), media_type="application/octet-stream", headers=headers)

    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Formato no soportado")


def _validate_remote_url(raw_url: str) -> str:
    return validate_outbound_url(raw_url)


def _remote_download_sync(url: str, target_path: Path, task: TaskState) -> None:
    from urllib.parse import urljoin

    tmp_path = target_path.parent / f".{target_path.name}.dl.{task.id}"
    current_url = url
    max_redirects = 5
    try:
        with httpx.Client(follow_redirects=False, timeout=60.0) as client:
            for _ in range(max_redirects + 1):
                with client.stream("GET", current_url) as res:
                    if res.status_code in {301, 302, 303, 307, 308}:
                        location = res.headers.get("location")
                        if not location:
                            raise ValueError("Redirección sin cabecera Location")
                        next_url = urljoin(current_url, location)
                        current_url = validate_outbound_url(next_url)
                        continue
                    res.raise_for_status()
                    settings = get_settings()
                    max_dl = settings.max_remote_download_bytes
                    total = int(res.headers.get("content-length", "0") or "0")
                    if max_dl > 0 and total > max_dl:
                        raise ValueError("La descarga excede el tamaño máximo permitido")
                    task_manager.update(task, total_bytes=total, processed_bytes=0)
                    written = 0
                    with tmp_path.open("wb") as out:
                        for chunk in res.iter_bytes(chunk_size=256 * 1024):
                            if task.cancel_event.is_set():
                                tmp_path.unlink(missing_ok=True)
                                return
                            written += len(chunk)
                            if max_dl > 0 and written > max_dl:
                                tmp_path.unlink(missing_ok=True)
                                raise ValueError("La descarga excede el tamaño máximo permitido")
                            out.write(chunk)
                            task_manager.update(task, processed_bytes=written)
                    os.replace(tmp_path, target_path)
                    return
            raise ValueError("Demasiadas redirecciones HTTP")
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


@router.post("/remote-download")
async def remote_download(payload: RemoteDownloadRequest, request: Request, user: dict = Depends(require_write)) -> dict:
    safe_url = await asyncio.to_thread(_validate_remote_url, payload.url)
    allowed_roots = await asyncio.to_thread(get_allowed_roots, user)
    dest_dir = resolve_safe_path(payload.destination, allowed_roots)
    if not dest_dir.exists() or not dest_dir.is_dir():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Carpeta destino no encontrada")

    inferred = Path(urlparse(safe_url).path).name or "descarga.bin"
    raw_name = payload.filename.strip() if payload.filename and payload.filename.strip() else inferred
    safe_name = validate_entry_name(raw_name)
    target = unique_destination_path(resolve_safe_path(str(dest_dir / safe_name), allowed_roots))
    require_elevation_if_needed(request, user, paths=[target])

    task = task_manager.create_task("download", f"Descargando {target.name}", total_bytes=0)

    async def _runner() -> None:
        try:
            await asyncio.to_thread(_remote_download_sync, safe_url, target, task)
            if task.cancel_event.is_set():
                task_manager.update(task, status_value="cancelled")
            else:
                task_manager.update(task, progress=100.0, status_value="completed", result={"path": str(target)})
        except Exception as exc:
            task_manager.update(task, status_value="error", error=str(exc))

    asyncio.create_task(_runner())
    return {"ok": True, "task_id": task.id, "target_path": str(target)}


@router.get("/subtitles")
def list_subtitles(
    path: str = Query(...),
    user: dict = Depends(require_auth),
) -> dict:
    allowed_roots = get_allowed_roots(user)
    video_path = resolve_safe_path(path, allowed_roots)
    if not video_path.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Video no encontrado")
    stem = video_path.stem.lower()
    subs: list[dict] = []
    try:
        with os.scandir(video_path.parent) as it:
            for entry in it:
                ep = Path(entry.path)
                if ep.is_file() and ep.suffix.lower() in {".vtt", ".srt"} and ep.stem.lower().startswith(stem):
                    subs.append({"name": ep.name, "path": str(ep)})
    except OSError:
        pass
    subs.sort(key=lambda s: s["name"].lower())
    return {"subtitles": subs}


@router.get("/subtitle-track")
def get_subtitle_vtt(
    path: str = Query(...),
    offset: float = Query(default=0.0, ge=0.0),
    user: dict = Depends(require_auth),
) -> Response:
    from .media import shift_vtt_timestamps

    allowed_roots = get_allowed_roots(user)
    sub_path = resolve_safe_path(path, allowed_roots)
    if sub_path.suffix.lower() not in {".srt", ".vtt"}:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Solo se permiten archivos .srt o .vtt")
    if not sub_path.exists() or not sub_path.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Subtítulo no encontrado")
    if sub_path.stat().st_size > 10 * 1024 * 1024:
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="El archivo de subtítulos es demasiado grande")
    raw = sub_path.read_bytes().decode("utf-8", errors="replace")
    if sub_path.suffix.lower() == ".srt":
        import re
        vtt_body = re.sub(r"(\d{2}:\d{2}:\d{2}),(\d{3})", r"\1.\2", raw)
        content = "WEBVTT\n\n" + vtt_body
    else:
        content = raw if raw.startswith("WEBVTT") else f"WEBVTT\n\n{raw}"
    content = shift_vtt_timestamps(content, offset)
    return Response(content=content, media_type="text/vtt; charset=utf-8")


class DiskUsageScanRequest(BaseModel):
    path: str
    refresh: bool = False


def _excluded_mountpoints() -> set[Path]:
    settings = get_settings()
    excluded: set[Path] = set()
    virtual_candidates = [
        "/proc",
        "/sys",
        "/dev",
        "/run",
        "/host/proc",
        "/host/sys",
        "/host/dev",
        "/host/run",
    ]
    for cand in virtual_candidates:
        p = Path(cand)
        if p.exists():
            excluded.add(p)
            try:
                excluded.add(p.resolve(strict=False))
            except OSError:
                pass
    try:
        for part in psutil.disk_partitions(all=True):
            fstype = (part.fstype or "").lower()
            mp = part.mountpoint or ""
            if fstype in settings.excluded_fs or (
                mp.startswith("/host/") and fstype in {"overlay", "squashfs", "tmpfs", "devtmpfs"}
            ):
                p = Path(mp)
                excluded.add(p)
                try:
                    excluded.add(p.resolve(strict=False))
                except OSError:
                    continue
    except OSError:
        pass
    return excluded


def _stat_allocated_bytes(st: os.stat_result) -> int:
    blocks = getattr(st, "st_blocks", 0)
    if blocks and blocks > 0:
        return int(blocks) * 512
    return int(st.st_size)


def _scan_dir_usage(
    dir_path: Path,
    excluded_mounts: set[Path],
    *,
    cancel_event: asyncio.Event | None = None,
    seen_inodes: set[tuple[int, int]] | None = None,
    on_progress: Callable[[int, int, int], None] | None = None,
    progress_interval: float = 0.25,
) -> tuple[int, int, int, int]:
    total_size = 0
    allocated_size = 0
    file_count = 0
    dir_count = 0
    ops = 0
    last_emit = time.monotonic()
    stack = [dir_path]
    while stack:
        if cancel_event is not None and cancel_event.is_set():
            break
        current = stack.pop()
        if current in excluded_mounts:
            continue
        try:
            with os.scandir(current) as it:
                for entry in it:
                    ops += 1
                    if ops & 255 == 0:
                        if cancel_event is not None and cancel_event.is_set():
                            return total_size, file_count, dir_count, allocated_size
                        if on_progress is not None:
                            now = time.monotonic()
                            if now - last_emit >= progress_interval:
                                last_emit = now
                                on_progress(total_size, file_count, dir_count)
                    if entry.name == TRASH_FOLDER_NAME:
                        continue
                    try:
                        if entry.is_symlink():
                            continue
                        if entry.is_dir(follow_symlinks=False):
                            child_path = Path(entry.path)
                            if child_path in excluded_mounts:
                                continue
                            dir_count += 1
                            stack.append(child_path)
                        elif entry.is_file(follow_symlinks=False):
                            st = entry.stat(follow_symlinks=False)
                            if seen_inodes is not None and st.st_nlink > 1:
                                key = (st.st_dev, st.st_ino)
                                if key in seen_inodes:
                                    continue
                                seen_inodes.add(key)
                            file_count += 1
                            total_size += st.st_size
                            allocated_size += _stat_allocated_bytes(st)
                    except OSError:
                        continue
        except OSError:
            continue
    return total_size, file_count, dir_count, allocated_size


def _build_disk_usage_meta(
    target: Path,
    allowed_roots: list[Path],
    settings,
) -> tuple[int, int, int, list[dict]]:
    disk_total = 0
    disk_used = 0
    disk_free = 0
    try:
        usage = psutil.disk_usage(str(target))
        disk_total = int(usage.total)
        disk_used = int(usage.used)
        disk_free = int(usage.free)
    except OSError:
        pass
    matched_root = _matching_root(target, allowed_roots)
    root_label = (
        "Root"
        if matched_root == settings.root_dir.resolve(strict=False)
        else (matched_root.name or str(matched_root))
    )
    breadcrumbs = _build_breadcrumbs(target, matched_root, root_label)
    return disk_total, disk_used, disk_free, breadcrumbs


@router.get("/disk-usage")
def get_disk_usage(
    path: str = Query(...),
    depth: int = Query(default=1, ge=1, le=2),
    refresh: bool = Query(default=False),
    user: dict = Depends(require_auth),
) -> dict:
    settings = get_settings()
    allowed_roots = get_allowed_roots(user)
    target = resolve_safe_path(path, allowed_roots)
    if not target.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Carpeta no encontrada")
    if not target.is_dir():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="La ruta indicada no es una carpeta")

    cache_key = (str(target), depth)
    now = time.monotonic()
    if not refresh:
        with _DISK_USAGE_LOCK:
            cached = _DISK_USAGE_CACHE.get(cache_key)
            if cached and (now - cached[0]) < DISK_USAGE_CACHE_TTL:
                return cached[1]

    excluded_mounts = _excluded_mountpoints()
    entries_out: list[dict] = []
    seen_inodes: set[tuple[int, int]] = set()
    total_size = 0
    total_allocated_size = 0

    try:
        with os.scandir(target) as it:
            for entry in it:
                if entry.name == TRASH_FOLDER_NAME:
                    continue
                try:
                    if entry.is_symlink():
                        continue
                    entry_path = Path(entry.path)
                    if entry.is_dir(follow_symlinks=False):
                        if entry_path in excluded_mounts or entry_path.resolve(strict=False) in excluded_mounts:
                            continue
                        sz, f_cnt, d_cnt, alloc_sz = _scan_dir_usage(
                            entry_path, excluded_mounts, seen_inodes=seen_inodes
                        )
                        entries_out.append(
                            {
                                "name": entry.name,
                                "path": str(entry_path),
                                "is_dir": True,
                                "size": sz,
                                "allocated_size": alloc_sz,
                                "file_count": f_cnt,
                                "dir_count": d_cnt,
                                "percent": 0.0,
                            }
                        )
                        total_size += sz
                        total_allocated_size += alloc_sz
                    elif entry.is_file(follow_symlinks=False):
                        st = entry.stat(follow_symlinks=False)
                        if st.st_nlink > 1:
                            key = (st.st_dev, st.st_ino)
                            if key in seen_inodes:
                                continue
                            seen_inodes.add(key)
                        sz = st.st_size
                        alloc_sz = _stat_allocated_bytes(st)
                        entries_out.append(
                            {
                                "name": entry.name,
                                "path": str(entry_path),
                                "is_dir": False,
                                "size": sz,
                                "allocated_size": alloc_sz,
                                "file_count": 1,
                                "dir_count": 0,
                                "percent": 0.0,
                            }
                        )
                        total_size += sz
                        total_allocated_size += alloc_sz
                except OSError:
                    continue
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Permiso denegado en esta carpeta") from exc

    entries_out.sort(key=lambda item: item["size"], reverse=True)
    if total_size > 0:
        for item in entries_out:
            item["percent"] = round((item["size"] / total_size) * 100.0, 2)

    disk_total, disk_used, disk_free, breadcrumbs = _build_disk_usage_meta(
        target, allowed_roots, settings
    )

    result = {
        "path": str(target),
        "total_size": total_size,
        "total_allocated_size": total_allocated_size,
        "disk_total": disk_total,
        "disk_used": disk_used,
        "disk_free": disk_free,
        "breadcrumbs": breadcrumbs,
        "entries": entries_out,
        "excluded_count": len(excluded_mounts),
    }

    with _DISK_USAGE_LOCK:
        if len(_DISK_USAGE_CACHE) >= DISK_USAGE_CACHE_MAX:
            oldest_key = min(_DISK_USAGE_CACHE.items(), key=lambda kv: kv[1][0])[0]
            _DISK_USAGE_CACHE.pop(oldest_key, None)
        _DISK_USAGE_CACHE[cache_key] = (now, result)

    return result


@router.post("/disk-usage/scan")
def start_disk_usage_scan(
    payload: DiskUsageScanRequest,
    user: dict = Depends(require_auth),
) -> dict:
    settings = get_settings()
    allowed_roots = get_allowed_roots(user)
    target = resolve_safe_path(payload.path, allowed_roots)
    if not target.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Carpeta no encontrada")
    if not target.is_dir():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="La ruta indicada no es una carpeta")

    cache_key = (str(target), 1)
    now = time.monotonic()
    if not payload.refresh:
        with _DISK_USAGE_LOCK:
            cached = _DISK_USAGE_CACHE.get(cache_key)
            if cached and (now - cached[0]) < DISK_USAGE_CACHE_TTL:
                return {"cached": True, "task_id": None, "result": {**cached[1], "scanning": False}}

    state = task_manager.create_task("disk_usage", f"Analizando {target.name or str(target)}")

    def _worker() -> None:
        started_at = time.monotonic()
        excluded_mounts = _excluded_mountpoints()
        disk_total, disk_used, disk_free, breadcrumbs = _build_disk_usage_meta(
            target, allowed_roots, settings
        )

        top_entries: list[tuple[str, Path, bool, int]] = []
        try:
            with os.scandir(target) as it:
                for entry in it:
                    if entry.name == TRASH_FOLDER_NAME:
                        continue
                    try:
                        if entry.is_symlink():
                            continue
                        entry_path = Path(entry.path)
                        if entry.is_dir(follow_symlinks=False):
                            if entry_path in excluded_mounts or entry_path.resolve(strict=False) in excluded_mounts:
                                continue
                            top_entries.append((entry.name, entry_path, True, 0))
                        elif entry.is_file(follow_symlinks=False):
                            st = entry.stat(follow_symlinks=False)
                            top_entries.append((entry.name, entry_path, False, st.st_size))
                    except OSError:
                        continue
        except PermissionError:
            task_manager.update(state, status_value="error", error="Permiso denegado en esta carpeta")
            return
        except OSError as exc:
            task_manager.update(state, status_value="error", error=str(exc))
            return

        total_entries = len(top_entries)
        entries_out: list[dict] = []
        seen_inodes: set[tuple[int, int]] = set()
        total_size = 0
        total_allocated_size = 0
        scanned_files = 0
        scanned_dirs = 0

        def _snapshot(
            *,
            scanning: bool,
            cancelled: bool = False,
            current_entry: str = "",
            scanned_entries: int = 0,
            cur_extra_size: int = 0,
            cur_extra_files: int = 0,
            cur_extra_dirs: int = 0,
        ) -> dict:
            sorted_entries = sorted(entries_out, key=lambda item: item["size"], reverse=True)
            denom = total_size + cur_extra_size
            for item in sorted_entries:
                item["percent"] = round((item["size"] / denom) * 100.0, 2) if denom > 0 else 0.0
            return {
                "path": str(target),
                "total_size": total_size + cur_extra_size,
                "total_allocated_size": total_allocated_size,
                "disk_total": disk_total,
                "disk_used": disk_used,
                "disk_free": disk_free,
                "breadcrumbs": breadcrumbs,
                "entries": sorted_entries,
                "excluded_count": len(excluded_mounts),
                "scanning": scanning,
                "cancelled": cancelled,
                "current_entry": current_entry,
                "scanned_entries": scanned_entries,
                "total_entries": total_entries,
                "scanned_files": scanned_files + cur_extra_files,
                "scanned_dirs": scanned_dirs + cur_extra_dirs,
                "elapsed_ms": int((time.monotonic() - started_at) * 1000),
            }

        task_manager.update(
            state,
            progress=0.0,
            result=_snapshot(
                scanning=True,
                current_entry=top_entries[0][0] if top_entries else "",
                scanned_entries=0,
            ),
        )

        for idx, (name, entry_path, is_dir, pre_size) in enumerate(top_entries):
            if state.cancel_event.is_set():
                task_manager.update(
                    state,
                    status_value="cancelled",
                    result=_snapshot(
                        scanning=False,
                        cancelled=True,
                        current_entry="",
                        scanned_entries=idx,
                    ),
                )
                return

            if is_dir:
                def _on_dir_progress(cur_sz: int, cur_files: int, cur_dirs: int, _idx: int = idx, _name: str = name) -> None:
                    task_manager.update(
                        state,
                        progress=(_idx / max(1, total_entries)) * 100.0,
                        result=_snapshot(
                            scanning=True,
                            current_entry=_name,
                            scanned_entries=_idx,
                            cur_extra_size=cur_sz,
                            cur_extra_files=cur_files,
                            cur_extra_dirs=cur_dirs,
                        ),
                    )

                sz, f_cnt, d_cnt, alloc_sz = _scan_dir_usage(
                    entry_path,
                    excluded_mounts,
                    cancel_event=state.cancel_event,
                    seen_inodes=seen_inodes,
                    on_progress=_on_dir_progress,
                )
                if state.cancel_event.is_set():
                    entries_out.append(
                        {
                            "name": name,
                            "path": str(entry_path),
                            "is_dir": True,
                            "size": sz,
                            "allocated_size": alloc_sz,
                            "file_count": f_cnt,
                            "dir_count": d_cnt,
                            "percent": 0.0,
                        }
                    )
                    total_size += sz
                    total_allocated_size += alloc_sz
                    scanned_files += f_cnt
                    scanned_dirs += d_cnt
                    task_manager.update(
                        state,
                        status_value="cancelled",
                        result=_snapshot(
                            scanning=False,
                            cancelled=True,
                            current_entry="",
                            scanned_entries=idx + 1,
                        ),
                    )
                    return

                entries_out.append(
                    {
                        "name": name,
                        "path": str(entry_path),
                        "is_dir": True,
                        "size": sz,
                        "allocated_size": alloc_sz,
                        "file_count": f_cnt,
                        "dir_count": d_cnt,
                        "percent": 0.0,
                    }
                )
                total_size += sz
                total_allocated_size += alloc_sz
                scanned_files += f_cnt
                scanned_dirs += d_cnt
            else:
                try:
                    st = entry_path.stat(follow_symlinks=False)
                    if st.st_nlink > 1:
                        key = (st.st_dev, st.st_ino)
                        if key in seen_inodes:
                            continue
                        seen_inodes.add(key)
                    sz = st.st_size
                    alloc_sz = _stat_allocated_bytes(st)
                except OSError:
                    sz = pre_size
                    alloc_sz = pre_size
                entries_out.append(
                    {
                        "name": name,
                        "path": str(entry_path),
                        "is_dir": False,
                        "size": sz,
                        "allocated_size": alloc_sz,
                        "file_count": 1,
                        "dir_count": 0,
                        "percent": 0.0,
                    }
                )
                total_size += sz
                total_allocated_size += alloc_sz
                scanned_files += 1

            done_count = idx + 1
            next_name = top_entries[done_count][0] if done_count < total_entries else ""
            task_manager.update(
                state,
                progress=(done_count / max(1, total_entries)) * 100.0,
                result=_snapshot(
                    scanning=done_count < total_entries,
                    current_entry=next_name,
                    scanned_entries=done_count,
                ),
            )

        final_result = _snapshot(
            scanning=False,
            current_entry="",
            scanned_entries=total_entries,
        )
        with _DISK_USAGE_LOCK:
            if len(_DISK_USAGE_CACHE) >= DISK_USAGE_CACHE_MAX:
                oldest_key = min(_DISK_USAGE_CACHE.items(), key=lambda kv: kv[1][0])[0]
                _DISK_USAGE_CACHE.pop(oldest_key, None)
            _DISK_USAGE_CACHE[cache_key] = (time.monotonic(), final_result)

        task_manager.update(
            state,
            status_value="completed",
            progress=100.0,
            result=final_result,
        )

    threading.Thread(target=_worker, daemon=True).start()
    return {"cached": False, "task_id": state.id, "result": None}


def _resolve_uid(owner: str | None) -> int:
    if not owner or not owner.strip():
        return -1
    raw = owner.strip()
    if raw.isdigit():
        return int(raw)
    if pwd is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Solo se admiten UID numéricos en este sistema operativo",
        )
    try:
        return pwd.getpwnam(raw).pw_uid
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Usuario no encontrado: {raw}") from exc


def _resolve_gid(group: str | None) -> int:
    if not group or not group.strip():
        return -1
    raw = group.strip()
    if raw.isdigit():
        return int(raw)
    if grp is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Solo se admiten GID numéricos en este sistema operativo",
        )
    try:
        return grp.getgrnam(raw).gr_gid
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Grupo no encontrado: {raw}") from exc


@router.post("/chown")
def chown_entry(payload: ChownRequest, request: Request, user: dict = Depends(require_admin)) -> dict:
    allowed_roots = get_allowed_roots(user)
    target = resolve_safe_path(payload.path, allowed_roots)
    if not target.exists() and not target.is_symlink():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Elemento no encontrado")
    require_elevation_if_needed(request, user, paths=[target], force=True)

    if not payload.owner and not payload.group:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Especifica un propietario o grupo",
        )

    if not hasattr(os, "chown"):
        raise HTTPException(
            status_code=status.HTTP_501_NOT_IMPLEMENTED,
            detail="Cambio de propietario no soportado en este sistema operativo",
        )

    uid = _resolve_uid(payload.owner)
    gid = _resolve_gid(payload.group)
    if uid == -1 and gid == -1:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Propietario o grupo inválido")

    try:
        os.chown(target, uid, gid, follow_symlinks=False)
        if payload.recursive and target.is_dir() and not target.is_symlink():
            for root, dirs, files in os.walk(target, followlinks=False):
                for d in dirs:
                    os.chown(Path(root, d), uid, gid, follow_symlinks=False)
                for f in files:
                    os.chown(Path(root, f), uid, gid, follow_symlinks=False)
    except PermissionError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Permiso denegado al cambiar propietario/grupo",
        ) from exc

    log_audit(
        "chown",
        user_id=user.get("id"),
        username=user.get("username"),
        ip=request.client.host if request.client else None,
        target_path=str(target),
        details=f"owner={payload.owner} group={payload.group} recursive={payload.recursive}",
    )
    return {"ok": True, "item": _serialize_item(target)}


@router.post("/symlink")
def create_symlink(payload: SymlinkRequest, request: Request, user: dict = Depends(require_write)) -> dict:
    allowed_roots = get_allowed_roots(user)
    parent = resolve_safe_path(payload.parent_path, allowed_roots)
    if not parent.exists() or not parent.is_dir():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Carpeta padre no encontrada")

    name = validate_entry_name(payload.name)
    resolved_target = resolve_safe_path(payload.target_path, allowed_roots)
    link_path = resolve_safe_path(str(parent / name), allowed_roots)
    require_elevation_if_needed(request, user, paths=[link_path])
    if link_path.exists() or link_path.is_symlink():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Ya existe un elemento con ese nombre")

    try:
        os.symlink(str(resolved_target), str(link_path))
    except PermissionError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Permiso denegado para crear enlace simbólico",
        ) from exc
    except OSError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"No se pudo crear el enlace simbólico: {exc}",
        ) from exc

    return {"ok": True, "item": _serialize_item(link_path)}


@router.get("/checksum")
def calculate_checksum(
    path: str = Query(...),
    algo: Literal["sha256", "md5", "sha1"] = Query(default="sha256"),
    user: dict = Depends(require_auth),
) -> dict:
    allowed_roots = get_allowed_roots(user)
    target = resolve_safe_path(path, allowed_roots)
    if not target.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archivo no encontrado")
    if not target.is_file():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Solo se pueden calcular hashes de archivos")

    hasher = hashlib.new(algo)
    size = 0
    try:
        with target.open("rb") as f:
            while True:
                chunk = f.read(CHUNK_SIZE)
                if not chunk:
                    break
                hasher.update(chunk)
                size += len(chunk)
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Permiso denegado al leer archivo") from exc

    return {
        "path": str(target),
        "name": target.name,
        "algo": algo,
        "hash": hasher.hexdigest(),
        "size": size,
    }


def _partial_file_hash(file_path: Path, file_size: int) -> str | None:
    hasher = hashlib.sha256()
    try:
        with file_path.open("rb") as f:
            if file_size <= PARTIAL_HASH_BYTES * 2:
                hasher.update(f.read())
            else:
                hasher.update(f.read(PARTIAL_HASH_BYTES))
                f.seek(file_size - PARTIAL_HASH_BYTES)
                hasher.update(f.read(PARTIAL_HASH_BYTES))
        return hasher.hexdigest()
    except OSError:
        return None


def _full_file_hash(file_path: Path, task: TaskState) -> str | None:
    hasher = hashlib.sha256()
    try:
        with file_path.open("rb") as f:
            while True:
                if task.cancel_event.is_set():
                    return None
                chunk = f.read(CHUNK_SIZE)
                if not chunk:
                    break
                hasher.update(chunk)
                task_manager.update(task, processed_bytes=task.processed_bytes + len(chunk))
        return hasher.hexdigest()
    except OSError:
        return None


def _find_duplicates_sync(base: Path, min_size: int, task: TaskState) -> dict:
    excluded_mounts = _excluded_mountpoints()
    by_size: dict[int, list[Path]] = defaultdict(list)

    for root, dirs, files in os.walk(base, followlinks=False):
        if task.cancel_event.is_set():
            return {}
        root_path = Path(root)
        dirs[:] = [
            d for d in dirs
            if d != TRASH_FOLDER_NAME and (root_path / d).resolve(strict=False) not in excluded_mounts
        ]
        for fname in files:
            fp = root_path / fname
            try:
                if fp.is_symlink():
                    continue
                st = fp.stat(follow_symlinks=False)
                if not stat.S_ISREG(st.st_mode):
                    continue
                if st.st_size >= min_size:
                    by_size[int(st.st_size)].append(fp)
            except OSError:
                continue

    size_candidates = {sz: paths for sz, paths in by_size.items() if len(paths) >= 2}
    by_partial: dict[tuple[int, str], list[Path]] = defaultdict(list)

    for sz, paths in size_candidates.items():
        for fp in paths:
            if task.cancel_event.is_set():
                return {}
            ph = _partial_file_hash(fp, sz)
            if ph:
                by_partial[(sz, ph)].append(fp)

    partial_candidates = {k: paths for k, paths in by_partial.items() if len(paths) >= 2}
    total_bytes_to_hash = sum(sz * len(paths) for (sz, _ph), paths in partial_candidates.items())
    task_manager.update(task, total_bytes=total_bytes_to_hash, processed_bytes=0)

    by_full: dict[tuple[int, str], list[Path]] = defaultdict(list)
    for (sz, _ph), paths in partial_candidates.items():
        for fp in paths:
            if task.cancel_event.is_set():
                return {}
            fh = _full_file_hash(fp, task)
            if fh:
                by_full[(sz, fh)].append(fp)

    groups: list[dict] = []
    total_duplicate_files = 0
    total_wasted_bytes = 0

    for (sz, fh), paths in by_full.items():
        if len(paths) < 2:
            continue
        files_info = []
        for fp in paths:
            try:
                st = fp.stat(follow_symlinks=False)
                mtime = int(st.st_mtime)
            except OSError:
                mtime = 0
            files_info.append({"name": fp.name, "path": str(fp), "mtime": mtime})
        files_info.sort(key=lambda item: item["mtime"])
        wasted = sz * (len(files_info) - 1)
        total_duplicate_files += len(files_info) - 1
        total_wasted_bytes += wasted
        groups.append(
            {
                "hash": fh,
                "size": sz,
                "wasted_bytes": wasted,
                "files": files_info,
            }
        )

    groups.sort(key=lambda g: g["wasted_bytes"], reverse=True)
    return {
        "base_path": str(base),
        "groups": groups,
        "total_groups": len(groups),
        "total_duplicate_files": total_duplicate_files,
        "total_wasted_bytes": total_wasted_bytes,
    }


@router.post("/duplicates")
async def find_duplicates(payload: DuplicatesRequest, user: dict = Depends(require_auth)) -> dict:
    allowed_roots = await asyncio.to_thread(get_allowed_roots, user)
    base = resolve_safe_path(payload.path, allowed_roots)
    if not base.exists() or not base.is_dir():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Carpeta base no encontrada")

    task = task_manager.create_task("duplicates", f"Buscando duplicados en {base.name or str(base)}", total_bytes=0)

    async def _runner() -> None:
        try:
            result = await asyncio.to_thread(_find_duplicates_sync, base, payload.min_size, task)
            if task.cancel_event.is_set():
                task_manager.update(task, status_value="cancelled")
            else:
                task_manager.update(task, progress=100.0, status_value="completed", result=result)
        except Exception as exc:
            task_manager.update(task, status_value="error", error=str(exc))

    asyncio.create_task(_runner())
    return {"ok": True, "task_id": task.id}


@router.get("/tree")
def directory_tree(
    path: str | None = Query(default=None),
    user: dict = Depends(require_auth),
) -> dict:
    settings = get_settings()
    allowed_roots = get_allowed_roots(user)
    target_raw = path if path and path.strip() else str(allowed_roots[0] if allowed_roots else settings.root_dir)
    target = resolve_safe_path(target_raw, allowed_roots)
    if not target.exists() or not target.is_dir():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Carpeta no encontrada")

    folders: list[dict] = []
    try:
        with os.scandir(target) as entries:
            for entry in entries:
                try:
                    if entry.is_dir(follow_symlinks=False):
                        folders.append({"name": entry.name, "path": entry.path})
                except OSError:
                    continue
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Permiso denegado") from exc

    folders.sort(key=lambda x: x["name"].lower())
    return {"path": str(target), "folders": folders}


class BatchRenameItem(BaseModel):
    path: str
    new_name: str


class BatchRenameRequest(BaseModel):
    items: list[BatchRenameItem]


@router.post("/batch-rename")
def batch_rename_entries(
    payload: BatchRenameRequest,
    request: Request,
    user: dict = Depends(require_write),
) -> dict:
    if not payload.items:
        return {"ok": True, "renamed": []}
    allowed_roots = get_allowed_roots(user)
    plan: list[tuple[Path, Path]] = []
    seen_targets: set[Path] = set()

    for entry in payload.items:
        src = resolve_safe_path(entry.path, allowed_roots)
        if not src.exists() and not src.is_symlink():
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"No encontrado: {src.name}")
        clean_name = validate_entry_name(entry.new_name)
        _check_fs_compatibility(src, src.parent, clean_name)
        dst = src.parent / clean_name
        if dst == src:
            continue
        if dst in seen_targets:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"Nombre duplicado en el lote: {clean_name}")
        seen_targets.add(dst)
        plan.append((src, dst))

    src_set = {s for s, _ in plan}
    require_elevation_if_needed(request, user, paths=[p for pair in plan for p in pair])
    for _src, dst in plan:
        if dst.exists() and dst not in src_set:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"Ya existe '{dst.name}' en la carpeta")

    staged: list[tuple[Path, Path, Path]] = []
    try:
        for idx, (src, dst) in enumerate(plan):
            tmp = src.parent / f".kova_rn_{os.getpid()}_{idx}_{src.name}"
            src.rename(tmp)
            staged.append((tmp, src, dst))
        renamed: list[dict] = []
        for tmp, src, dst in staged:
            tmp.rename(dst)
            renamed.append({"from": str(src), "to": str(dst), "name": dst.name})
    except OSError as exc:
        for tmp, src, dst in staged:
            try:
                if tmp.exists() and not src.exists():
                    tmp.rename(src)
            except OSError:
                pass
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"Error al renombrar: {exc}") from exc

    log_audit(
        "batch_rename",
        user_id=user.get("id"),
        username=user.get("username"),
        ip=request.client.host if request.client else None,
        details=f"{len(renamed)} item(s)",
    )
    return {"ok": True, "renamed": renamed}


def _col_letters_to_index(ref: str) -> int:
    col = 0
    for ch in ref:
        if ch.isalpha():
            col = col * 26 + (ord(ch.upper()) - ord("A") + 1)
        else:
            break
    return max(0, col - 1)


@router.get("/office-preview")
def office_preview(
    path: str = Query(...),
    user: dict = Depends(require_auth),
) -> dict:
    allowed_roots = get_allowed_roots(user)
    target = resolve_safe_path(path, allowed_roots)
    if not target.exists() or not target.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archivo no encontrado")

    ext = target.suffix.lower()
    if ext in {".csv", ".tsv"}:
        delimiter = "\t" if ext == ".tsv" else None
        rows: list[list[str]] = []
        with target.open("r", encoding="utf-8", errors="replace", newline="") as fh:
            sample = fh.read(4096)
            fh.seek(0)
            if delimiter is None:
                try:
                    dialect = csv.Sniffer().sniff(sample, delimiters=",;|\t")
                    delimiter = dialect.delimiter
                except csv.Error:
                    delimiter = ","
            reader = csv.reader(fh, delimiter=delimiter)
            for idx, row in enumerate(reader):
                if idx >= 200:
                    break
                rows.append([cell for cell in row[:30]])
        return {"kind": "sheet", "name": target.name, "sheets": [{"name": target.stem, "rows": rows}]}

    if ext == ".docx":
        ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
        blocks: list[dict] = []
        try:
            with zipfile.ZipFile(target, "r") as zf:
                xml_bytes = zf.read("word/document.xml")
        except (KeyError, zipfile.BadZipFile) as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No se pudo leer el archivo DOCX") from exc

        root = ET.fromstring(xml_bytes)
        body = root.find("w:body", ns)
        if body is not None:
            for child in body:
                tag = child.tag.split("}")[-1]
                if tag == "p":
                    texts = [t.text for t in child.findall(".//w:t", ns) if t.text]
                    line = "".join(texts).strip()
                    if line:
                        blocks.append({"type": "paragraph", "text": line})
                elif tag == "tbl":
                    tbl_rows: list[list[str]] = []
                    for tr in child.findall("w:tr", ns)[:60]:
                        cells: list[str] = []
                        for tc in tr.findall("w:tc", ns)[:20]:
                            t_parts = [t.text for t in tc.findall(".//w:t", ns) if t.text]
                            cells.append("".join(t_parts).strip())
                        tbl_rows.append(cells)
                    if tbl_rows:
                        blocks.append({"type": "table", "rows": tbl_rows})
                if len(blocks) >= 400:
                    break
        return {"kind": "docx", "name": target.name, "blocks": blocks}

    if ext == ".xlsx":
        ns = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
        try:
            with zipfile.ZipFile(target, "r") as zf:
                shared: list[str] = []
                if "xl/sharedStrings.xml" in zf.namelist():
                    ss_root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
                    for si in ss_root.findall("s:si", ns):
                        parts = [t.text for t in si.findall(".//s:t", ns) if t.text]
                        shared.append("".join(parts))

                sheet_names: list[tuple[str, str]] = []
                sheet_files = sorted(
                    n for n in zf.namelist() if n.startswith("xl/worksheets/sheet") and n.endswith(".xml")
                )
                if "xl/workbook.xml" in zf.namelist():
                    wb_root = ET.fromstring(zf.read("xl/workbook.xml"))
                    for idx, sh in enumerate(wb_root.findall(".//s:sheet", ns)):
                        if idx < len(sheet_files):
                            sheet_names.append((sh.attrib.get("name") or f"Hoja {idx + 1}", sheet_files[idx]))
                if not sheet_names:
                    sheet_names = [(f"Hoja {idx + 1}", sf) for idx, sf in enumerate(sheet_files[:5])]

                sheets_out: list[dict] = []
                for s_name, s_file in sheet_names[:5]:
                    s_root = ET.fromstring(zf.read(s_file))
                    rows: list[list[str]] = []
                    for row_el in s_root.findall(".//s:sheetData/s:row", ns)[:200]:
                        row_vals: list[str] = []
                        for c_el in row_el.findall("s:c", ns):
                            col_idx = _col_letters_to_index(c_el.attrib.get("r", ""))
                            if col_idx >= 25:
                                continue
                            while len(row_vals) <= col_idx:
                                row_vals.append("")
                            c_type = c_el.attrib.get("t", "")
                            v_el = c_el.find("s:v", ns)
                            if c_type == "s" and v_el is not None and v_el.text and v_el.text.isdigit():
                                si_idx = int(v_el.text)
                                row_vals[col_idx] = shared[si_idx] if 0 <= si_idx < len(shared) else ""
                            elif c_type == "inlineStr":
                                is_parts = [t.text for t in c_el.findall(".//s:t", ns) if t.text]
                                row_vals[col_idx] = "".join(is_parts)
                            elif v_el is not None and v_el.text is not None:
                                row_vals[col_idx] = v_el.text
                        rows.append(row_vals)
                    sheets_out.append({"name": s_name, "rows": rows})
        except (KeyError, zipfile.BadZipFile, ET.ParseError) as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No se pudo leer el archivo XLSX") from exc
        return {"kind": "sheet", "name": target.name, "sheets": sheets_out}

    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Formato no soportado para vista previa")

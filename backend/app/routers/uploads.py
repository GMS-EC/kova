from __future__ import annotations

import json
import os
import shutil
import time
from pathlib import Path
from uuid import uuid4

import aiofiles
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field

from ..config import get_settings
from ..database import log_audit
from ..security import (
    get_allowed_roots,
    require_auth,
    require_elevation_if_needed,
    require_write,
    resolve_safe_path,
    validate_entry_name,
    validate_relative_upload_path,
)

router = APIRouter(prefix="/api/fs/upload", tags=["resumable-upload"])


class UploadInitRequest(BaseModel):
    destination: str
    filename: str = Field(..., min_length=1, max_length=255)
    relative_path: str | None = None
    total_size: int = Field(..., ge=0)
    total_chunks: int = Field(..., ge=1, le=20000)
    chunk_size: int = Field(default=5 * 1024 * 1024, ge=64 * 1024, le=64 * 1024 * 1024)


def _session_dir(upload_id: str) -> Path:
    if not upload_id.isalnum():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="ID de subida inválido")
    return get_settings().upload_tmp_dir / upload_id


def _load_meta(sdir: Path) -> dict:
    meta_file = sdir / "meta.json"
    if not meta_file.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sesión de subida no encontrada o expirada")
    return json.loads(meta_file.read_text(encoding="utf-8"))


def cleanup_stale_uploads(max_age_hours: int = 24) -> int:
    tmp_dir = get_settings().upload_tmp_dir
    if not tmp_dir.exists():
        return 0
    cutoff = time.time() - (max_age_hours * 3600)
    removed = 0
    for child in tmp_dir.iterdir():
        if not child.is_dir():
            continue
        try:
            if child.stat().st_mtime < cutoff:
                shutil.rmtree(child, ignore_errors=True)
                removed += 1
        except OSError:
            continue
    return removed


@router.post("/init")
def init_upload(payload: UploadInitRequest, request: Request, user: dict = Depends(require_write)) -> dict:
    settings = get_settings()
    if settings.max_upload_bytes > 0 and payload.total_size > settings.max_upload_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="El archivo excede el tamaño máximo permitido",
        )
    allowed_roots = get_allowed_roots(user)
    dest_dir = resolve_safe_path(payload.destination, allowed_roots)
    if not dest_dir.exists() or not dest_dir.is_dir():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Carpeta destino no encontrada")

    if payload.relative_path and payload.relative_path.strip():
        rel = validate_relative_upload_path(payload.relative_path)
        target = resolve_safe_path(str(dest_dir / rel), allowed_roots)
    else:
        safe_name = validate_entry_name(payload.filename)
        target = resolve_safe_path(str(dest_dir / safe_name), allowed_roots)
    require_elevation_if_needed(request, user, paths=[target])

    upload_id = uuid4().hex
    sdir = _session_dir(upload_id)
    sdir.mkdir(parents=True, exist_ok=True)
    meta = {
        "upload_id": upload_id,
        "user_id": user.get("id"),
        "target_path": str(target),
        "filename": target.name,
        "total_size": payload.total_size,
        "total_chunks": payload.total_chunks,
        "chunk_size": payload.chunk_size,
        "created_at": time.time(),
    }
    (sdir / "meta.json").write_text(json.dumps(meta), encoding="utf-8")
    return {"ok": True, "upload_id": upload_id, "uploaded_chunks": []}


def _assert_upload_owner(meta: dict, user: dict) -> None:
    owner_id = meta.get("user_id")
    if owner_id is not None and user.get("role") != "admin" and owner_id != user.get("id"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="No tienes permisos sobre esta subida")


@router.get("/{upload_id}/status")
def upload_status(upload_id: str, user: dict = Depends(require_auth)) -> dict:
    sdir = _session_dir(upload_id)
    meta = _load_meta(sdir)
    _assert_upload_owner(meta, user)
    uploaded = sorted(
        int(p.stem.split("_")[1])
        for p in sdir.glob("chunk_*.part")
        if p.stem.split("_")[1].isdigit()
    )
    return {"ok": True, "upload_id": upload_id, "total_chunks": meta["total_chunks"], "uploaded_chunks": uploaded}


@router.put("/{upload_id}/chunk")
async def upload_chunk(
    upload_id: str,
    request: Request,
    index: int = Query(..., ge=0),
    user: dict = Depends(require_write),
) -> dict:
    sdir = _session_dir(upload_id)
    meta = _load_meta(sdir)
    _assert_upload_owner(meta, user)
    if index >= meta["total_chunks"]:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Índice de parte inválido")

    settings = get_settings()
    max_chunk = int(meta.get("chunk_size") or 0)
    part_path = sdir / f"chunk_{index}.part"
    written = 0
    try:
        async with aiofiles.open(part_path, "wb") as out:
            async for data in request.stream():
                written += len(data)
                if (max_chunk > 0 and written > max_chunk) or (
                    settings.max_upload_bytes > 0 and written > settings.max_upload_bytes
                ):
                    raise HTTPException(
                        status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                        detail="La parte subida excede el tamaño máximo permitido",
                    )
                await out.write(data)
    except HTTPException:
        part_path.unlink(missing_ok=True)
        raise
    return {"ok": True, "index": index, "size": written}


@router.post("/{upload_id}/complete")
def complete_upload(upload_id: str, request: Request, user: dict = Depends(require_write)) -> dict:
    sdir = _session_dir(upload_id)
    meta = _load_meta(sdir)
    _assert_upload_owner(meta, user)
    allowed_roots = get_allowed_roots(user)
    target = resolve_safe_path(meta["target_path"], allowed_roots)
    total_chunks = int(meta["total_chunks"])

    for idx in range(total_chunks):
        if not (sdir / f"chunk_{idx}.part").exists():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Falta la parte {idx} para completar la subida",
            )

    settings = get_settings()
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp_target = target.parent / f".{target.name}.assembling.{upload_id[:8]}"
    try:
        assembled = 0
        with tmp_target.open("wb") as out:
            for idx in range(total_chunks):
                part = sdir / f"chunk_{idx}.part"
                with part.open("rb") as inp:
                    while True:
                        buf = inp.read(1024 * 1024)
                        if not buf:
                            break
                        assembled += len(buf)
                        if settings.max_upload_bytes > 0 and assembled > settings.max_upload_bytes:
                            raise HTTPException(
                                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                                detail="El archivo ensamblado excede el tamaño máximo permitido",
                            )
                        out.write(buf)
        os.replace(tmp_target, target)
    except HTTPException:
        tmp_target.unlink(missing_ok=True)
        raise
    except Exception as exc:
        tmp_target.unlink(missing_ok=True)
        raise HTTPException(status_code=500, detail="Error al ensamblar el archivo") from exc
    finally:
        shutil.rmtree(sdir, ignore_errors=True)

    log_audit(
        "upload_chunked",
        user_id=user.get("id"),
        username=user.get("username"),
        ip=request.client.host if request.client else None,
        target_path=str(target),
        details=f"{target.stat().st_size} bytes",
    )
    return {"ok": True, "path": str(target), "size": target.stat().st_size}


@router.delete("/{upload_id}")
def abort_upload(upload_id: str, user: dict = Depends(require_write)) -> dict:
    sdir = _session_dir(upload_id)
    if sdir.exists():
        meta_path = sdir / "meta.json"
        if meta_path.exists():
            _assert_upload_owner(_load_meta(sdir), user)
        shutil.rmtree(sdir, ignore_errors=True)
    return {"ok": True}

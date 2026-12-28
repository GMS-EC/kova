from __future__ import annotations

import os
import re
import secrets
import shutil
import tempfile
import zipfile
from contextlib import suppress
from datetime import datetime, timedelta, timezone
from pathlib import Path, PurePosixPath
from typing import Literal

import aiofiles
import httpx
from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, Response, UploadFile, status
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask
from zipstream import ZipStream

from ..config import get_settings
from ..database import get_db, log_audit, row_to_dict, rows_to_dicts, utc_now_iso
from ..security import (
    check_rate_limit,
    clear_rate_failures,
    create_share_access_token,
    get_allowed_roots,
    hash_password,
    is_within_roots,
    record_rate_failure,
    require_auth,
    require_write,
    resolve_safe_path,
    user_can_access_node,
    validate_entry_name,
    verify_password,
    verify_share_access_token,
)
from ..utils import (
    build_access_urls,
    get_local_ips,
    safe_content_disposition,
    unique_destination_path,
)
from .nodes import _agent_headers, _get_proxy_client, get_active_node, parse_node_id

router = APIRouter(tags=["shares"])

SHARE_COOKIE_PREFIX = "share_access_"


class CreateShareRequest(BaseModel):
    path: str
    name: str | None = Field(default=None, max_length=120)
    password: str | None = Field(default=None, max_length=128)
    expires_hours: int | None = Field(default=None, ge=1, le=24 * 365)
    max_downloads: int | None = Field(default=None, ge=1, le=100000)
    mode: Literal["download", "upload"] = "download"
    max_upload_mb: int | None = Field(default=None, ge=1, le=50000)
    node_id: int | None = None


class VerifyShareRequest(BaseModel):
    password: str


class SmbGenerateRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=64)
    path: str
    read_only: bool = False
    guest_ok: bool = True


def _load_node_names() -> dict[int, str]:
    with get_db() as conn:
        rows = conn.execute("SELECT id, name FROM nodes").fetchall()
    return {int(r["id"]): str(r["name"]) for r in rows}


def _agent_share_headers(node: dict, share: dict, role: str) -> dict[str, str]:
    return _agent_headers(
        node,
        {"role": role, "username": f"share:{str(share.get('token', ''))[:6]}"},
        False,
    )


def _join_remote_subpath(base_raw: str, subpath: str) -> tuple[str, str]:
    base_str = base_raw.replace("\\", "/").rstrip("/") or "/"
    if not subpath:
        return "", base_str
    if "\x00" in subpath:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Ruta no permitida")
    norm = subpath.replace("\\", "/").strip("/")
    if not norm:
        return "", base_str
    parts: list[str] = []
    for part in PurePosixPath(norm).parts:
        if part in {"", ".", "..", "/"}:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Ruta fuera de la carpeta compartida")
        parts.append(part)
    clean_sub = "/".join(parts)
    full_path = f"{base_str}/{clean_sub}" if base_str != "/" else f"/{clean_sub}"
    return clean_sub, full_path


def _serialize_share(row: dict, node_names: dict[int, str] | None = None) -> dict:
    raw_nid = row.get("node_id")
    node_id = int(raw_nid) if raw_nid is not None else None
    return {
        "id": row["id"],
        "token": row["token"],
        "path": row["path"],
        "name": row["name"],
        "is_dir": bool(row["is_dir"]),
        "has_password": bool(row.get("password_hash")),
        "expires_at": row.get("expires_at"),
        "max_downloads": row.get("max_downloads"),
        "download_count": row.get("download_count", 0),
        "mode": row.get("mode") or "download",
        "max_upload_mb": row.get("max_upload_mb"),
        "node_id": node_id,
        "node_name": (node_names or {}).get(node_id) if node_id is not None else None,
        "created_at": row.get("created_at"),
    }


def _get_valid_share_row(token: str) -> dict:
    with get_db() as conn:
        row = conn.execute("SELECT * FROM shares WHERE token = ?", (token,)).fetchone()
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Enlace compartido no encontrado")
    data = dict(row)
    if data.get("expires_at"):
        try:
            exp = datetime.fromisoformat(data["expires_at"])
            if exp.tzinfo is None:
                exp = exp.replace(tzinfo=timezone.utc)
            if datetime.now(timezone.utc) > exp:
                raise HTTPException(status_code=status.HTTP_410_GONE, detail="Este enlace compartido ha expirado")
        except ValueError:
            pass
    if data.get("max_downloads") is not None and data["download_count"] >= data["max_downloads"]:
        raise HTTPException(
            status_code=status.HTTP_410_GONE,
            detail="Este enlace alcanzó el límite máximo de descargas",
        )
    return data


def _has_share_access(request: Request, share: dict) -> bool:
    if not share.get("password_hash"):
        return True
    cookie = request.cookies.get(f"{SHARE_COOKIE_PREFIX}{share['token']}")
    if cookie and verify_share_access_token(cookie, share["token"]):
        return True
    header = request.headers.get("X-Share-Token", "")
    if header and verify_share_access_token(header, share["token"]):
        return True
    return False


@router.get("/api/shares")
def list_shares(user: dict = Depends(require_auth)) -> dict:
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM shares ORDER BY id DESC").fetchall()
    dicts = rows_to_dicts(rows)
    if user.get("role") != "admin":
        allowed_roots = get_allowed_roots(user)
        uid = user.get("id")
        dicts = [
            r for r in dicts
            if r.get("owner_id") == uid
            or (
                r.get("owner_id") is None
                and r.get("node_id") is None
                and is_within_roots(Path(r["path"]).resolve(strict=False), allowed_roots)
            )
        ]
    node_names = _load_node_names()
    return {"shares": [_serialize_share(r, node_names) for r in dicts]}


@router.post("/api/shares")
async def create_share(payload: CreateShareRequest, request: Request, user: dict = Depends(require_write)) -> dict:
    node_id = payload.node_id or parse_node_id(
        request.headers.get("x-kova-node") or request.query_params.get("node")
    )
    node_names: dict[int, str] = {}

    if node_id is not None:
        if not user_can_access_node(user, node_id):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="No tienes permiso para acceder a este servidor",
            )
        node = get_active_node(node_id)
        if node is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Servidor remoto no encontrado",
            )
        client = _get_proxy_client()
        try:
            stat_res = await client.get(
                f"{node['url']}/api/fs/stat",
                params={"path": payload.path},
                headers=_agent_headers(node, user, False),
            )
        except httpx.RequestError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"No se pudo conectar con el agente '{node['name']}': {exc}",
            ) from exc
        if stat_res.status_code == 404:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archivo o carpeta no encontrada")
        if stat_res.status_code == 403:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Sin acceso a la ruta en el servidor remoto")
        if stat_res.status_code >= 400:
            raise HTTPException(status_code=stat_res.status_code, detail="No se pudo verificar la ruta en el servidor remoto")
        item_info = stat_res.json().get("item") or {}
        target_str = str(item_info.get("path") or payload.path)
        is_dir = bool(item_info.get("is_dir"))
        default_name = str(item_info.get("name") or Path(target_str).name or "compartido")
        node_names[node_id] = node["name"]
    else:
        allowed_roots = get_allowed_roots(user)
        target = resolve_safe_path(payload.path, allowed_roots)
        if not target.exists():
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archivo o carpeta no encontrada")
        target_str = str(target)
        is_dir = target.is_dir()
        default_name = target.name or "compartido"

    if payload.mode == "upload" and not is_dir:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Los enlaces de solo subida (File Drop) solo se pueden crear sobre carpetas",
        )

    token = secrets.token_urlsafe(12)
    name = (payload.name or default_name or "compartido").strip()
    pw_hash = hash_password(payload.password) if payload.password and payload.password.strip() else None
    expires_at = None
    if payload.expires_hours:
        expires_at = (datetime.now(timezone.utc) + timedelta(hours=payload.expires_hours)).isoformat()

    with get_db() as conn:
        cursor = conn.execute(
            """
            INSERT INTO shares (token, path, name, is_dir, password_hash, expires_at, max_downloads, download_count, mode, max_upload_mb, owner_id, node_id, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
            """,
            (
                token,
                target_str,
                name,
                1 if is_dir else 0,
                pw_hash,
                expires_at,
                payload.max_downloads,
                payload.mode,
                payload.max_upload_mb,
                user.get("id"),
                node_id,
                utc_now_iso(),
            ),
        )
        share_id = int(cursor.lastrowid)
        row = conn.execute("SELECT * FROM shares WHERE id = ?", (share_id,)).fetchone()

    log_audit(
        "share_create",
        user_id=user.get("id"),
        username=user.get("username"),
        ip=request.client.host if request.client else None,
        target_path=target_str,
        details=f"{name} ({node_names[node_id]})" if node_id is not None else name,
    )
    return {"share": _serialize_share(row_to_dict(row) or {}, node_names)}


@router.delete("/api/shares/{share_id}")
def delete_share(share_id: int, request: Request, user: dict = Depends(require_write)) -> dict:
    with get_db() as conn:
        row = conn.execute("SELECT path, name, owner_id FROM shares WHERE id = ?", (share_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Enlace no encontrado")
        if user.get("role") != "admin" and row["owner_id"] != user.get("id"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="No tienes permisos para eliminar este enlace",
            )
        conn.execute("DELETE FROM shares WHERE id = ?", (share_id,))
    log_audit(
        "share_revoke",
        user_id=user.get("id"),
        username=user.get("username"),
        ip=request.client.host if request.client else None,
        target_path=row["path"],
        details=row["name"],
    )
    return {"ok": True}


@router.get("/api/shares/smb/status")
def smb_status(user: dict = Depends(require_auth)) -> dict:
    settings = get_settings()
    smbd_path = shutil.which("smbd")
    local_ips = get_local_ips()
    primary_ip = local_ips[0]["ip"] if local_ips else "IP_DEL_SERVIDOR"
    with get_db() as conn:
        rows = conn.execute("SELECT id, name, path, read_only, owner_id, created_at FROM smb_shares ORDER BY id DESC").fetchall()
    dicts = rows_to_dicts(rows)
    if user.get("role") != "admin":
        allowed_roots = get_allowed_roots(user)
        uid = user.get("id")
        dicts = [
            r for r in dicts
            if r.get("owner_id") == uid
            or (
                r.get("owner_id") is None
                and is_within_roots(Path(r["path"]).resolve(strict=False), allowed_roots)
            )
        ]
    smb_shares = []
    for row in dicts:
        share_name = row["name"]
        smb_shares.append(
            {
                **row,
                "windows_url": f"\\\\{primary_ip}\\{share_name}",
                "unix_url": f"smb://{primary_ip}/{share_name}",
            }
        )
    return {
        "smbd_available": bool(smbd_path),
        "smbd_path": smbd_path,
        "primary_ip": primary_ip,
        "access_urls": build_access_urls(settings.port, settings.public_urls),
        "smb_shares": smb_shares,
    }


@router.delete("/api/shares/smb/{smb_id}")
def delete_smb_share(smb_id: int, user: dict = Depends(require_write)) -> dict:
    with get_db() as conn:
        row = conn.execute("SELECT owner_id FROM smb_shares WHERE id = ?", (smb_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Recurso Samba no encontrado")
        if user.get("role") != "admin" and row["owner_id"] != user.get("id"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="No tienes permisos para eliminar este recurso Samba",
            )
        conn.execute("DELETE FROM smb_shares WHERE id = ?", (smb_id,))
    return {"ok": True}


@router.post("/api/shares/smb/generate")
def smb_generate(payload: SmbGenerateRequest, user: dict = Depends(require_write)) -> dict:
    allowed_roots = get_allowed_roots(user)
    target = resolve_safe_path(payload.path, allowed_roots)
    if not target.exists() or not target.is_dir():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Carpeta no encontrada")

    raw_name = payload.name.strip()
    if not re.fullmatch(r"[A-Za-z0-9._-]{1,64}", raw_name):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Nombre de recurso inválido (usa solo letras, números, '.', '_' o '-')",
        )
    target_str = str(target)
    if any(ch in target_str for ch in ("\r", "\n", "\x00")) or re.search(r"[\x00-\x1f\x7f]", target_str):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="La ruta contiene caracteres de control no permitidos",
        )
    clean_name = raw_name

    with get_db() as conn:
        conn.execute(
            """
            INSERT OR REPLACE INTO smb_shares (name, path, read_only, owner_id, created_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (clean_name, str(target), 1 if payload.read_only else 0, user.get("id"), utc_now_iso()),
        )

    host_path = target_str[5:] if target_str.startswith("/host/") else ("/" if target_str == "/host" else target_str)
    local_ips = get_local_ips()
    ip = local_ips[0]["ip"] if local_ips else "IP_DEL_SERVIDOR"
    ro_str = "yes" if payload.read_only else "no"
    writable_str = "no" if payload.read_only else "yes"
    guest_str = "yes" if payload.guest_ok else "no"

    auth_lines = "   guest ok = yes\n" if payload.guest_ok else "   guest ok = no\n   valid users = @sambashare\n"
    smb_conf = (
        f"[{clean_name}]\n"
        f"   comment = Recurso compartido {clean_name}\n"
        f"   path = {host_path}\n"
        f"   browseable = yes\n"
        f"   read only = {ro_str}\n"
        f"   writable = {writable_str}\n"
        f"{auth_lines}"
        f"   create mask = 0664\n"
        f"   directory mask = 0775\n"
    )
    setup_cmd = (
        f"sudo tee -a /etc/samba/smb.conf > /dev/null << 'EOF'\n\n{smb_conf}EOF\n"
        f"sudo testparm -s && sudo systemctl restart smbd"
    )

    auto_applied = False
    smb_conf_path: str | None = None
    reloaded = False
    for candidate in (Path("/etc/samba/smb.conf"), Path("/host/etc/samba/smb.conf")):
        try:
            if candidate.is_file():
                existing = candidate.read_text(encoding="utf-8", errors="ignore")
                section_header = f"[{clean_name}]"
                if section_header not in existing:
                    with candidate.open("a", encoding="utf-8") as fh:
                        fh.write(f"\n\n{smb_conf}")
                auto_applied = True
                smb_conf_path = str(candidate)
                break
        except OSError:
            continue

    if auto_applied and shutil.which("smbcontrol"):
        import subprocess
        try:
            subprocess.run(["smbcontrol", "all", "reload-config"], capture_output=True, timeout=5, check=True)
            reloaded = True
        except Exception:
            reloaded = False

    return {
        "name": clean_name,
        "path": str(target),
        "host_path": host_path,
        "read_only": payload.read_only,
        "guest_ok": payload.guest_ok,
        "auto_applied": auto_applied,
        "smb_conf_path": smb_conf_path,
        "reloaded": reloaded,
        "smb_conf": smb_conf,
        "setup_command": setup_cmd,
        "windows_url": f"\\\\{ip}\\{clean_name}",
        "unix_url": f"smb://{ip}/{clean_name}",
    }


@router.get("/api/public/shares/{token}")
async def get_public_share_info(
    token: str,
    request: Request,
    subpath: str = Query(default=""),
) -> dict:
    share = _get_valid_share_row(token)
    share_mode = share.get("mode") or "download"
    authorized = _has_share_access(request, share)
    node_id = share.get("node_id")

    if node_id is not None:
        node = get_active_node(int(node_id))
        if node is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="El servidor del recurso no está disponible")
        client = _get_proxy_client()
        hdrs = _agent_share_headers(node, share, "viewer")
        try:
            stat_res = await client.get(
                f"{node['url']}/api/fs/stat",
                params={"path": share["path"]},
                headers=hdrs,
            )
        except httpx.RequestError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"No se pudo conectar con el servidor del recurso: {exc}",
            ) from exc
        if stat_res.status_code == 404:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="El recurso original ya no existe")
        if stat_res.status_code >= 400:
            raise HTTPException(status_code=stat_res.status_code, detail="No se pudo acceder al recurso compartido")
        base_item = stat_res.json().get("item") or {}

        if not authorized:
            return {
                "token": share["token"],
                "name": share["name"],
                "is_dir": bool(share["is_dir"]),
                "mode": share_mode,
                "max_upload_mb": share.get("max_upload_mb"),
                "requires_password": True,
                "authorized": False,
                "expires_at": share.get("expires_at"),
                "max_downloads": share.get("max_downloads"),
                "download_count": share.get("download_count", 0),
            }

        result: dict = {
            "token": share["token"],
            "name": share["name"],
            "is_dir": bool(share["is_dir"]),
            "mode": share_mode,
            "max_upload_mb": share.get("max_upload_mb"),
            "requires_password": bool(share.get("password_hash")),
            "authorized": True,
            "expires_at": share.get("expires_at"),
            "max_downloads": share.get("max_downloads"),
            "download_count": share.get("download_count", 0),
        }
        if share_mode == "upload":
            return result
        if not share["is_dir"]:
            result["size"] = int(base_item.get("size") or 0)
            return result

        clean_sub, target_path = _join_remote_subpath(share["path"], subpath)
        try:
            list_res = await client.get(
                f"{node['url']}/api/fs/list",
                params={"path": target_path, "show_hidden": "false"},
                headers=hdrs,
            )
        except httpx.RequestError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"No se pudo listar la carpeta compartida: {exc}",
            ) from exc
        if list_res.status_code == 404:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Subcarpeta no encontrada")
        if list_res.status_code >= 400:
            raise HTTPException(status_code=list_res.status_code, detail="No se pudo listar la carpeta compartida")

        items = []
        for entry in list_res.json().get("items") or []:
            rel = f"{clean_sub}/{entry['name']}" if clean_sub else entry["name"]
            items.append(
                {
                    "name": entry["name"],
                    "subpath": rel,
                    "is_dir": bool(entry.get("is_dir")),
                    "size": 0 if entry.get("is_dir") else int(entry.get("size") or 0),
                    "mtime": int(entry.get("mtime") or 0),
                }
            )
        items.sort(key=lambda x: (0 if x["is_dir"] else 1, x["name"].lower()))
        result["current_subpath"] = clean_sub
        result["items"] = items
        return result

    base = Path(share["path"]).resolve(strict=False)
    if not base.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="El recurso original ya no existe")

    if not authorized:
        return {
            "token": share["token"],
            "name": share["name"],
            "is_dir": bool(share["is_dir"]),
            "mode": share_mode,
            "max_upload_mb": share.get("max_upload_mb"),
            "requires_password": True,
            "authorized": False,
            "expires_at": share.get("expires_at"),
            "max_downloads": share.get("max_downloads"),
            "download_count": share.get("download_count", 0),
        }

    result: dict = {
        "token": share["token"],
        "name": share["name"],
        "is_dir": bool(share["is_dir"]),
        "mode": share_mode,
        "max_upload_mb": share.get("max_upload_mb"),
        "requires_password": bool(share.get("password_hash")),
        "authorized": True,
        "expires_at": share.get("expires_at"),
        "max_downloads": share.get("max_downloads"),
        "download_count": share.get("download_count", 0),
    }

    if share_mode == "upload":
        return result

    if not share["is_dir"]:
        result["size"] = base.stat().st_size
        return result

    clean_sub = subpath.replace("\\", "/").strip("/")
    current = (base / clean_sub).resolve(strict=False) if clean_sub else base
    if not current.is_relative_to(base):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Ruta fuera de la carpeta compartida")
    if not current.exists() or not current.is_dir():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Subcarpeta no encontrada")

    items = []
    with os.scandir(current) as entries:
        for entry in entries:
            ep = Path(entry.path)
            st = ep.stat()
            rel = str(ep.relative_to(base)).replace("\\", "/")
            items.append(
                {
                    "name": entry.name,
                    "subpath": rel,
                    "is_dir": entry.is_dir(),
                    "size": 0 if entry.is_dir() else int(st.st_size),
                    "mtime": int(st.st_mtime),
                }
            )
    items.sort(key=lambda x: (0 if x["is_dir"] else 1, x["name"].lower()))
    result["current_subpath"] = clean_sub
    result["items"] = items
    return result


@router.post("/s/{token}/verify")
def verify_share_password(token: str, payload: VerifyShareRequest, request: Request, response: Response) -> dict:
    client_ip = request.client.host if request.client else "unknown"
    rate_key = f"{client_ip}:{token}"
    check_rate_limit(
        "share_verify",
        rate_key,
        max_attempts=10,
        window_seconds=300.0,
        detail="Demasiados intentos de contraseña. Espera unos minutos e inténtalo de nuevo.",
    )
    share = _get_valid_share_row(token)
    if not share.get("password_hash"):
        return {"ok": True}
    if not verify_password(payload.password, share["password_hash"]):
        record_rate_failure("share_verify", rate_key)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Contraseña incorrecta")
    clear_rate_failures("share_verify", rate_key)

    settings = get_settings()
    access_jwt = create_share_access_token(token)
    response.set_cookie(
        key=f"{SHARE_COOKIE_PREFIX}{token}",
        value=access_jwt,
        max_age=24 * 3600,
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure,
        path="/",
    )
    return {"ok": True, "access_token": access_jwt}


@router.get("/s/{token}/download")
async def download_public_share(
    token: str,
    request: Request,
    subpath: str = Query(default=""),
) -> StreamingResponse:
    share = _get_valid_share_row(token)
    if (share.get("mode") or "download") == "upload":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Este enlace es solo para subir archivos",
        )
    if not _has_share_access(request, share):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Contraseña requerida")

    node_id = share.get("node_id")
    if node_id is not None:
        node = get_active_node(int(node_id))
        if node is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="El servidor del recurso no está disponible")
        if subpath and share["is_dir"]:
            _clean_sub, target_path = _join_remote_subpath(share["path"], subpath)
        else:
            target_path = str(share["path"])

        client = _get_proxy_client()
        hdrs = _agent_share_headers(node, share, "viewer")
        try:
            stat_res = await client.get(
                f"{node['url']}/api/fs/stat",
                params={"path": target_path},
                headers=hdrs,
            )
        except httpx.RequestError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"No se pudo conectar con el servidor del recurso: {exc}",
            ) from exc
        if stat_res.status_code == 404:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archivo no encontrado")
        if stat_res.status_code >= 400:
            raise HTTPException(status_code=stat_res.status_code, detail="No se pudo descargar el recurso")
        target_item = stat_res.json().get("item") or {}
        target_is_dir = bool(target_item.get("is_dir"))
        target_name = str(target_item.get("name") or share["name"] or "compartido")

        with get_db() as conn:
            conn.execute(
                "UPDATE shares SET download_count = download_count + 1 WHERE id = ?",
                (share["id"],),
            )

        try:
            if target_is_dir:
                upstream_req = client.build_request(
                    "POST",
                    f"{node['url']}/api/fs/download-zip",
                    json={"paths": [target_path]},
                    headers=hdrs,
                )
                out_headers = {
                    "Content-Disposition": safe_content_disposition(f"{target_name}.zip", inline=False),
                }
                media_type = "application/zip"
            else:
                upstream_req = client.build_request(
                    "GET",
                    f"{node['url']}/api/fs/download",
                    params={"path": target_path},
                    headers=hdrs,
                )
                out_headers = {
                    "Content-Disposition": safe_content_disposition(target_name, inline=False),
                }
                if target_item.get("size") is not None:
                    out_headers["Content-Length"] = str(int(target_item["size"]))
                media_type = "application/octet-stream"
            upstream_res = await client.send(upstream_req, stream=True)
        except httpx.RequestError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"No se pudo descargar el recurso: {exc}",
            ) from exc

        if upstream_res.status_code >= 400:
            await upstream_res.aclose()
            raise HTTPException(status_code=upstream_res.status_code, detail="No se pudo descargar el recurso")

        async def _cleanup() -> None:
            await upstream_res.aclose()

        return StreamingResponse(
            upstream_res.aiter_raw(),
            media_type=media_type,
            headers=out_headers,
            background=BackgroundTask(_cleanup),
        )

    base = Path(share["path"]).resolve(strict=False)
    if not base.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="El recurso ya no existe")

    if subpath and share["is_dir"]:
        clean_sub = subpath.replace("\\", "/").strip("/")
        target = (base / clean_sub).resolve(strict=False)
        if not target.is_relative_to(base):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Ruta no permitida")
    else:
        target = base

    if not target.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archivo no encontrado")

    with get_db() as conn:
        conn.execute(
            "UPDATE shares SET download_count = download_count + 1 WHERE id = ?",
            (share["id"],),
        )

    if target.is_dir():
        zs = ZipStream(compress_type=zipfile.ZIP_DEFLATED, compress_level=1)
        zs.add_path(str(target), arcname=target.name or share["name"])
        return StreamingResponse(
            zs,
            media_type="application/zip",
            headers={"Content-Disposition": safe_content_disposition(f"{target.name or share['name']}.zip", inline=False)},
        )

    def _file_iter():
        with target.open("rb") as f:
            while True:
                chunk = f.read(1024 * 1024)
                if not chunk:
                    break
                yield chunk

    return StreamingResponse(
        _file_iter(),
        media_type="application/octet-stream",
        headers={
            "Content-Disposition": safe_content_disposition(target.name, inline=False),
            "Content-Length": str(target.stat().st_size),
        },
    )


@router.post("/s/{token}/upload")
async def upload_to_public_share(
    token: str,
    request: Request,
    file: UploadFile = File(...),
) -> dict:
    share = _get_valid_share_row(token)
    if (share.get("mode") or "download") != "upload":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Este enlace no permite subir archivos",
        )
    if not _has_share_access(request, share):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Contraseña requerida")

    safe_name = validate_entry_name(file.filename or "archivo")
    max_mb = int(share["max_upload_mb"]) if share.get("max_upload_mb") else 500
    max_bytes = max_mb * 1024 * 1024
    written = 0
    node_id = share.get("node_id")

    if node_id is not None:
        node = get_active_node(int(node_id))
        if node is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="El servidor del recurso no está disponible")
        with tempfile.NamedTemporaryFile(delete=False) as tmp:
            tmp_path = tmp.name
        try:
            async with aiofiles.open(tmp_path, "wb") as out:
                while True:
                    chunk = await file.read(1024 * 1024)
                    if not chunk:
                        break
                    written += len(chunk)
                    if written > max_bytes:
                        raise HTTPException(
                            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                            detail=f"El archivo supera el límite permitido ({max_mb} MB)",
                        )
                    await out.write(chunk)
            client = _get_proxy_client()
            with open(tmp_path, "rb") as fh:
                up_res = await client.post(
                    f"{node['url']}/api/fs/upload",
                    data={"destination": share["path"]},
                    files={"file": (safe_name, fh, "application/octet-stream")},
                    headers=_agent_share_headers(node, share, "editor"),
                )
            if up_res.status_code >= 400:
                raise HTTPException(status_code=up_res.status_code, detail="Error al guardar el archivo en el servidor remoto")
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=500, detail="Error al guardar el archivo subido") from exc
        finally:
            await file.close()
            with suppress(OSError):
                os.unlink(tmp_path)

        with get_db() as conn:
            conn.execute(
                "UPDATE shares SET download_count = download_count + 1 WHERE id = ?",
                (share["id"],),
            )
        log_audit(
            "share_upload",
            ip=request.client.host if request.client else None,
            target_path=f"{node['name']}:{share['path']}/{safe_name}",
            details=f"token={token[:6]} size={written}",
        )
        return {"ok": True, "name": safe_name, "size": written}

    base = Path(share["path"]).resolve(strict=False)
    if not base.exists() or not base.is_dir():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="La carpeta destino ya no existe")

    target = unique_destination_path(base / safe_name)

    try:
        async with aiofiles.open(target, "wb") as out:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                written += len(chunk)
                if written > max_bytes:
                    raise HTTPException(
                        status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                        detail=f"El archivo supera el límite permitido ({max_mb} MB)",
                    )
                await out.write(chunk)
    except HTTPException:
        target.unlink(missing_ok=True)
        raise
    except Exception:
        target.unlink(missing_ok=True)
        raise HTTPException(status_code=500, detail="Error al guardar el archivo subido")
    finally:
        await file.close()

    with get_db() as conn:
        conn.execute(
            "UPDATE shares SET download_count = download_count + 1 WHERE id = ?",
            (share["id"],),
        )
    log_audit(
        "share_upload",
        ip=request.client.host if request.client else None,
        target_path=str(target),
        details=f"token={token[:6]} size={written}",
    )
    return {"ok": True, "name": target.name, "size": written}


@router.get("/s/{token}")
async def serve_public_share_page(token: str, request: Request) -> Response:
    accept = request.headers.get("accept", "")
    if "text/html" in accept:
        for candidate in (
            Path("/app/static/index.html"),
            Path(__file__).resolve().parents[3] / "frontend" / "dist" / "index.html",
        ):
            if candidate.exists():
                return FileResponse(str(candidate))
    return await get_public_share_info(token, request)  # type: ignore[return-value]

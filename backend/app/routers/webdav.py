from __future__ import annotations

import asyncio
import base64
import json
import os
import shutil
import uuid
from datetime import datetime, timezone
from email.utils import format_datetime
from pathlib import Path
from urllib.parse import quote
from xml.sax.saxutils import escape

import aiofiles
from fastapi import APIRouter, HTTPException, Request, Response, status
from fastapi.responses import FileResponse

from ..config import get_settings
from ..database import get_db
from ..security import (
    check_login_rate_limit,
    clear_login_failures,
    get_allowed_roots,
    record_login_failure,
    resolve_safe_path,
    verify_password,
)
from ..utils import safe_content_disposition

router = APIRouter(tags=["webdav"])


def _authenticate_basic(request: Request) -> dict | None:
    settings = get_settings()
    if not settings.auth_enabled:
        return {
            "id": 0,
            "username": "local",
            "role": "admin",
            "home_root": None,
            "allowed_paths": [],
        }

    header = request.headers.get("authorization", "")
    if not header.lower().startswith("basic "):
        return None
    try:
        decoded = base64.b64decode(header[6:].strip()).decode("utf-8")
        username, password = decoded.split(":", 1)
    except Exception:
        return None

    client_ip = request.client.host if request.client else "unknown"
    check_login_rate_limit(f"webdav:{client_ip}")

    with get_db() as conn:
        row = conn.execute(
            "SELECT id, username, password_hash, role, home_root, allowed_paths, is_active, totp_enabled FROM users WHERE username = ?",
            (username,),
        ).fetchone()
    if row is None or not row["is_active"] or row["totp_enabled"]:
        record_login_failure(f"webdav:{client_ip}")
        return None
    if not verify_password(password, row["password_hash"]):
        record_login_failure(f"webdav:{client_ip}")
        return None
    clear_login_failures(f"webdav:{client_ip}")

    allowed_paths: list[str] = []
    if row["allowed_paths"]:
        try:
            loaded = json.loads(row["allowed_paths"])
            if isinstance(loaded, list):
                allowed_paths = [str(p) for p in loaded if p]
        except (ValueError, TypeError):
            allowed_paths = []

    return {
        "id": int(row["id"]),
        "username": row["username"],
        "role": row["role"] or "admin",
        "home_root": row["home_root"],
        "allowed_paths": allowed_paths,
    }


def _build_propfind_xml(target: Path, req_path: str, depth: str) -> str:
    entries: list[tuple[Path, str]] = [(target, req_path)]
    if depth != "0" and target.is_dir():
        try:
            with os.scandir(target) as it:
                for entry in it:
                    ep = Path(entry.path)
                    base_url = req_path if req_path.endswith("/") else f"{req_path}/"
                    entries.append((ep, f"{base_url}{quote(entry.name)}"))
        except OSError:
            pass

    items_xml: list[str] = []
    for p, href in entries:
        try:
            st = p.stat()
        except OSError:
            continue
        is_dir = p.is_dir()
        if is_dir and not href.endswith("/"):
            href = f"{href}/"
        lastmod = format_datetime(datetime.fromtimestamp(st.st_mtime, tz=timezone.utc), usegmt=True)
        res_type = "<D:collection/>" if is_dir else ""
        size_xml = "" if is_dir else f"<D:getcontentlength>{st.st_size}</D:getcontentlength>"
        items_xml.append(
            f"<D:response>"
            f"<D:href>{escape(href)}</D:href>"
            f"<D:propstat><D:prop>"
            f"<D:displayname>{escape(p.name or '/')}</D:displayname>"
            f"<D:resourcetype>{res_type}</D:resourcetype>"
            f"<D:getlastmodified>{lastmod}</D:getlastmodified>"
            f"{size_xml}"
            f"</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>"
            f"</D:response>"
        )

    return '<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">' + "".join(items_xml) + "</D:multistatus>"


def _delete_sync(target: Path) -> None:
    if target.is_dir():
        shutil.rmtree(target)
    else:
        target.unlink(missing_ok=True)


@router.api_route(
    "/webdav",
    methods=["OPTIONS", "PROPFIND", "GET", "HEAD", "PUT", "DELETE", "MKCOL"],
)
@router.api_route(
    "/webdav/{subpath:path}",
    methods=["OPTIONS", "PROPFIND", "GET", "HEAD", "PUT", "DELETE", "MKCOL"],
)
async def webdav_handler(request: Request, subpath: str = "") -> Response:
    settings = get_settings()
    if not settings.webdav_enabled:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="WebDAV deshabilitado")

    if request.method == "OPTIONS":
        return Response(
            status_code=200,
            headers={
                "DAV": "1",
                "Allow": "OPTIONS, PROPFIND, GET, HEAD, PUT, DELETE, MKCOL",
            },
        )

    user = await asyncio.to_thread(_authenticate_basic, request)
    if user is None:
        return Response(
            status_code=401,
            headers={"WWW-Authenticate": 'Basic realm="Kova WebDAV"'},
        )

    allowed_roots = await asyncio.to_thread(get_allowed_roots, user)
    base_root = allowed_roots[0] if allowed_roots else settings.root_dir
    raw = str(base_root / subpath.lstrip("/")) if subpath else str(base_root)
    target = resolve_safe_path(raw, allowed_roots)
    method = request.method

    if method == "PROPFIND":
        if not target.exists():
            return Response(status_code=404)
        depth = request.headers.get("depth", "1")
        xml_body = await asyncio.to_thread(_build_propfind_xml, target, request.url.path, depth)
        return Response(content=xml_body, status_code=207, media_type="application/xml; charset=utf-8")

    if method in {"GET", "HEAD"}:
        if not target.exists() or not target.is_file():
            return Response(status_code=404)
        disp = safe_content_disposition(target.name, inline=True)
        return FileResponse(
            str(target),
            headers={"Content-Disposition": disp, "X-Content-Type-Options": "nosniff"},
        )

    if user["role"] == "viewer":
        return Response(status_code=403)

    if method == "MKCOL":
        if target.exists():
            return Response(status_code=405)
        await asyncio.to_thread(lambda: target.mkdir(parents=True, exist_ok=True))
        return Response(status_code=201)

    if method == "PUT":
        await asyncio.to_thread(lambda: target.parent.mkdir(parents=True, exist_ok=True))
        tmp_path = target.parent / f".{target.name}.davtmp.{uuid.uuid4().hex[:12]}"
        written = 0
        try:
            async with aiofiles.open(tmp_path, "wb") as out:
                async for chunk in request.stream():
                    written += len(chunk)
                    if settings.max_upload_bytes > 0 and written > settings.max_upload_bytes:
                        tmp_path.unlink(missing_ok=True)
                        return Response(status_code=413)
                    await out.write(chunk)
            await asyncio.to_thread(os.replace, tmp_path, target)
        except Exception:
            tmp_path.unlink(missing_ok=True)
            raise
        return Response(status_code=201)

    if method == "DELETE":
        if not target.exists():
            return Response(status_code=404)
        root_resolved = settings.root_dir.resolve(strict=False)
        data_resolved = settings.data_dir.resolve(strict=False)
        trash_resolved = settings.trash_dir.resolve(strict=False)
        if (
            target == base_root
            or target == root_resolved
            or target == data_resolved
            or target == trash_resolved
            or root_resolved.is_relative_to(target)
            or data_resolved.is_relative_to(target)
            or trash_resolved.is_relative_to(target)
            or target.is_relative_to(data_resolved)
            or target.is_relative_to(trash_resolved)
        ):
            return Response(status_code=403)
        await asyncio.to_thread(_delete_sync, target)
        return Response(status_code=204)

    return Response(status_code=405)

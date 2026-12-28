from __future__ import annotations

import asyncio
from contextlib import suppress
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import platform
import secrets
import shutil
import socket
import tempfile
import time
from typing import Literal
from urllib.parse import urlencode, urlparse

import httpx
import websockets
from fastapi import APIRouter, Depends, HTTPException, Request, WebSocket, WebSocketDisconnect, status
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask

from ..config import get_app_version, get_settings
from ..database import get_db, log_audit
from ..security import (
    get_allowed_roots,
    get_elevation_expiry,
    require_admin,
    require_auth,
    require_elevation_if_needed,
    require_write,
    resolve_safe_path,
    user_can_access_node,
)
from ..tasks import task_manager

router = APIRouter(tags=["nodes"])

_FORWARD_REQUEST_HEADERS = (
    "content-type",
    "range",
    "if-none-match",
    "if-modified-since",
    "accept",
)

_FORWARD_RESPONSE_HEADERS = (
    "content-type",
    "content-length",
    "content-disposition",
    "content-range",
    "accept-ranges",
    "etag",
    "cache-control",
    "x-content-type-options",
)


class NodeCreatePayload(BaseModel):
    name: str = Field(..., min_length=1, max_length=64)
    url: str = Field(..., min_length=1, max_length=255)
    token: str | None = Field(default=None, max_length=256)


class NodeUpdatePayload(BaseModel):
    name: str = Field(..., min_length=1, max_length=64)
    url: str = Field(..., min_length=1, max_length=255)
    token: str | None = Field(default=None, max_length=256)


def _normalize_node_url(raw_url: str) -> str:
    url = raw_url.strip().rstrip("/")
    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="La URL del agente debe empezar por http:// o https://",
        )
    return url


def _extract_node_port(url: str) -> int:
    parsed = urlparse(url)
    return parsed.port or 8909


def _build_agent_compose(token: str, port: int = 8909) -> str:
    return (
        "services:\n"
        "  kova-agent:\n"
        "    image: marcusm99/kova:latest\n"
        "    container_name: kova-agent\n"
        "    restart: unless-stopped\n"
        "    security_opt:\n"
        "      - no-new-privileges:true\n"
        "    ports:\n"
        f'      - "{port}:{port}"\n'
        "    environment:\n"
        "      - KOVA_MODE=agent\n"
        f"      - AGENT_TOKEN={token}\n"
        f"      - PORT={port}\n"
        "      - ROOT_DIR=/host\n"
        "      - DATA_DIR=/app/data\n"
        "    volumes:\n"
        "      - kova_agent_data:/app/data\n"
        "      - /:/host\n"
        "\n"
        "volumes:\n"
        "  kova_agent_data:\n"
    )


def _build_agent_env(token: str, port: int = 8909) -> str:
    return (
        "KOVA_MODE=agent\n"
        f"AGENT_TOKEN={token}\n"
        f"PORT={port}\n"
        "ROOT_DIR=/host\n"
        "DATA_DIR=/app/data\n"
        "PUID=1000\n"
        "PGID=1000\n"
    )


def parse_node_id(raw: str | None) -> int | None:
    if not raw:
        return None
    val = raw.strip()
    if not val or not val.isdigit():
        return None
    num = int(val)
    return num if num > 0 else None


def get_active_node(node_id: int) -> dict | None:
    with get_db() as conn:
        row = conn.execute(
            "SELECT id, name, url, token, enabled, created_at FROM nodes WHERE id = ? AND enabled = 1",
            (node_id,),
        ).fetchone()
    if row is None:
        return None
    return {
        "id": int(row["id"]),
        "name": row["name"],
        "url": row["url"],
        "token": row["token"],
        "enabled": bool(row["enabled"]),
        "created_at": row["created_at"],
    }


@router.get("/api/agent/ping")
def agent_ping(_user: dict = Depends(require_auth)) -> dict:
    settings = get_settings()
    return {
        "ok": True,
        "mode": settings.kova_mode,
        "version": get_app_version(),
        "hostname": socket.gethostname(),
        "platform": platform.system(),
        "root_dir": str(settings.root_dir),
        "terminal_enabled": settings.terminal_enabled,
    }


@router.get("/api/nodes")
def list_nodes(user: dict = Depends(require_auth)) -> dict:
    with get_db() as conn:
        rows = conn.execute(
            "SELECT id, name, url, enabled, created_at FROM nodes ORDER BY name ASC"
        ).fetchall()
    if user.get("role") != "admin":
        allowed = set(user.get("allowed_nodes") or [])
        rows = [r for r in rows if int(r["id"]) in allowed]
    return {
        "nodes": [
            {
                "id": int(r["id"]),
                "name": r["name"],
                "url": r["url"],
                "enabled": bool(r["enabled"]),
                "created_at": r["created_at"],
            }
            for r in rows
        ]
    }


@router.post("/api/nodes")
def create_node(
    payload: NodeCreatePayload,
    request: Request,
    admin: dict = Depends(require_admin),
) -> dict:
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="El nombre del servidor es obligatorio")
    url = _normalize_node_url(payload.url)
    token = (payload.token or "").strip() or secrets.token_urlsafe(36)
    created_at = datetime.now(timezone.utc).isoformat()

    with get_db() as conn:
        exists = conn.execute("SELECT 1 FROM nodes WHERE name = ?", (name,)).fetchone()
        if exists:
            raise HTTPException(status_code=409, detail="Ya existe un servidor con ese nombre")
        cur = conn.execute(
            "INSERT INTO nodes (name, url, token, enabled, created_at) VALUES (?, ?, ?, 1, ?)",
            (name, url, token, created_at),
        )
        node_id = int(cur.lastrowid)

    log_audit(
        "node_create",
        user_id=admin.get("id"),
        username=admin.get("username"),
        ip=request.client.host if request.client else "",
        target_path=url,
        details=f"Servidor {name} añadido",
    )

    port = _extract_node_port(url)
    return {
        "node": {
            "id": node_id,
            "name": name,
            "url": url,
            "enabled": True,
            "created_at": created_at,
        },
        "token": token,
        "docker_compose": _build_agent_compose(token, port),
        "env_file": _build_agent_env(token, port),
    }


@router.put("/api/nodes/{node_id}")
def update_node(
    node_id: int,
    payload: NodeUpdatePayload,
    request: Request,
    admin: dict = Depends(require_admin),
) -> dict:
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="El nombre del servidor es obligatorio")
    url = _normalize_node_url(payload.url)

    with get_db() as conn:
        row = conn.execute(
            "SELECT id, name, url, token, enabled, created_at FROM nodes WHERE id = ?",
            (node_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Servidor no encontrado")
        conflict = conn.execute(
            "SELECT 1 FROM nodes WHERE name = ? AND id != ?",
            (name, node_id),
        ).fetchone()
        if conflict:
            raise HTTPException(status_code=409, detail="Ya existe un servidor con ese nombre")
        new_token = (payload.token or "").strip() or row["token"]
        conn.execute(
            "UPDATE nodes SET name = ?, url = ?, token = ? WHERE id = ?",
            (name, url, new_token, node_id),
        )

    log_audit(
        "node_update",
        user_id=admin.get("id"),
        username=admin.get("username"),
        ip=request.client.host if request.client else "",
        target_path=url,
        details=f"Servidor {name} actualizado",
    )

    port = _extract_node_port(url)
    return {
        "node": {
            "id": node_id,
            "name": name,
            "url": url,
            "enabled": bool(row["enabled"]),
            "created_at": row["created_at"],
        },
        "token": new_token,
        "docker_compose": _build_agent_compose(new_token, port),
        "env_file": _build_agent_env(new_token, port),
    }


@router.get("/api/nodes/{node_id}/compose")
def get_node_compose(node_id: int, _admin: dict = Depends(require_admin)) -> dict:
    node = get_active_node(node_id)
    if node is None:
        raise HTTPException(status_code=404, detail="Servidor no encontrado")
    port = _extract_node_port(node["url"])
    return {
        "id": node["id"],
        "name": node["name"],
        "url": node["url"],
        "token": node["token"],
        "docker_compose": _build_agent_compose(node["token"], port),
        "env_file": _build_agent_env(node["token"], port),
    }


class NodeTransferPayload(BaseModel):
    source_node_id: int | None = None
    source_paths: list[str] = Field(..., min_length=1)
    dest_node_id: int | None = None
    dest_dir: str = Field(..., min_length=1, max_length=2048)
    mode: Literal["copy", "move"] = "copy"


def _agent_headers(node: dict, user: dict, elevated: bool) -> dict[str, str]:
    headers = {
        "X-Kova-Agent-Token": node["token"],
        "X-Kova-Forwarded-Role": str(user.get("role") or "viewer"),
        "X-Kova-Forwarded-User": str(user.get("username") or "agent"),
    }
    if user.get("role") != "admin":
        fwd_paths = list(user.get("allowed_paths") or [])
        if not fwd_paths and user.get("home_root"):
            fwd_paths = [str(user["home_root"])]
        if fwd_paths:
            headers["X-Kova-Forwarded-Paths"] = json.dumps(fwd_paths)
    if elevated:
        headers["X-Kova-Forwarded-Elevated"] = "1"
    return headers


async def _collect_local_entries(
    source_paths: list[str],
    allowed_roots: list[Path],
) -> list[tuple[Path, str, int]]:
    items: list[tuple[Path, str, int]] = []
    for raw in source_paths:
        src = resolve_safe_path(raw, allowed_roots)
        if not src.exists():
            raise FileNotFoundError(f"No encontrado: {src.name}")
        if src.is_file():
            items.append((src, src.name, src.stat().st_size))
        elif src.is_dir():
            for root, _dirs, files in os.walk(src, followlinks=False):
                root_p = Path(root)
                for f in files:
                    fp = root_p / f
                    if fp.is_symlink() or not fp.is_file():
                        continue
                    rel = fp.relative_to(src.parent).as_posix()
                    items.append((fp, rel, fp.stat().st_size))
    return items


async def _collect_remote_entries(
    client: httpx.AsyncClient,
    node: dict,
    headers: dict[str, str],
    source_paths: list[str],
) -> list[tuple[str, str, int]]:
    items: list[tuple[str, str, int]] = []

    async def _walk_dir(dir_path: str, prefix: str) -> None:
        resp = await client.get(
            f"{node['url']}/api/fs/list",
            params={"path": dir_path, "show_hidden": "true"},
            headers=headers,
        )
        resp.raise_for_status()
        for entry in resp.json().get("items", []):
            rel = f"{prefix}/{entry['name']}" if prefix else entry["name"]
            if entry.get("is_dir"):
                await _walk_dir(entry["path"], rel)
            else:
                items.append((entry["path"], rel, int(entry.get("size") or 0)))

    for raw in source_paths:
        stat_resp = await client.get(
            f"{node['url']}/api/fs/stat",
            params={"path": raw},
            headers=headers,
        )
        stat_resp.raise_for_status()
        entry = stat_resp.json().get("item") or {}
        name = entry.get("name") or Path(raw).name
        if entry.get("is_dir"):
            await _walk_dir(raw, name)
        else:
            items.append((raw, name, int(entry.get("size") or 0)))
    return items


async def _run_node_transfer(
    task_id: str,
    payload: NodeTransferPayload,
    user: dict,
    elevated: bool,
    src_node: dict | None,
    dst_node: dict | None,
) -> None:
    task = task_manager.get(task_id)
    if task is None:
        return
    client = _get_proxy_client()
    src_headers = _agent_headers(src_node, user, elevated) if src_node else {}
    dst_headers = _agent_headers(dst_node, user, elevated) if dst_node else {}
    allowed_roots = get_allowed_roots(user) if (src_node is None or dst_node is None) else []

    try:
        if src_node is None:
            local_entries = await _collect_local_entries(payload.source_paths, allowed_roots)
            total_bytes = sum(sz for _, _, sz in local_entries)
            entries: list[tuple[str | Path, str, int]] = [(p, rel, sz) for p, rel, sz in local_entries]
        else:
            remote_entries = await _collect_remote_entries(client, src_node, src_headers, payload.source_paths)
            total_bytes = sum(sz for _, _, sz in remote_entries)
            entries = [(p, rel, sz) for p, rel, sz in remote_entries]

        task_manager.update(task, total_bytes=total_bytes, processed_bytes=0, progress=0.0)
        processed = 0
        dst_local_dir = resolve_safe_path(payload.dest_dir, allowed_roots) if dst_node is None else None
        if dst_local_dir is not None:
            dst_local_dir.mkdir(parents=True, exist_ok=True)

        for src_ref, rel_path, fsize in entries:
            if task.cancel_event.is_set():
                task_manager.update(task, status_value="cancelled")
                return

            if dst_node is None and dst_local_dir is not None:
                target = resolve_safe_path(str(dst_local_dir / rel_path), allowed_roots)
                target.parent.mkdir(parents=True, exist_ok=True)
                if src_node is None:
                    await asyncio.to_thread(shutil.copy2, str(src_ref), str(target))
                    processed += fsize
                else:
                    async with client.stream(
                        "GET",
                        f"{src_node['url']}/api/fs/download",
                        params={"path": str(src_ref)},
                        headers=src_headers,
                    ) as resp:
                        resp.raise_for_status()
                        with open(target, "wb") as out:
                            async for chunk in resp.aiter_bytes(chunk_size=1024 * 256):
                                out.write(chunk)
                                processed += len(chunk)
                                pct = (processed / total_bytes * 100.0) if total_bytes > 0 else 100.0
                                task_manager.update(task, processed_bytes=processed, progress=min(99.0, pct))
            elif dst_node is not None:
                filename = Path(rel_path).name
                if src_node is None:
                    with open(str(src_ref), "rb") as fh:
                        up = await client.post(
                            f"{dst_node['url']}/api/fs/upload",
                            data={"destination": payload.dest_dir, "relative_path": rel_path},
                            files={"file": (filename, fh, "application/octet-stream")},
                            headers=dst_headers,
                        )
                        up.raise_for_status()
                    processed += fsize
                else:
                    with tempfile.NamedTemporaryFile(delete=False) as tmp:
                        tmp_path = tmp.name
                    try:
                        async with client.stream(
                            "GET",
                            f"{src_node['url']}/api/fs/download",
                            params={"path": str(src_ref)},
                            headers=src_headers,
                        ) as resp:
                            resp.raise_for_status()
                            with open(tmp_path, "wb") as out:
                                async for chunk in resp.aiter_bytes(chunk_size=1024 * 256):
                                    out.write(chunk)
                                    processed += len(chunk)
                        with open(tmp_path, "rb") as fh:
                            up = await client.post(
                                f"{dst_node['url']}/api/fs/upload",
                                data={"destination": payload.dest_dir, "relative_path": rel_path},
                                files={"file": (filename, fh, "application/octet-stream")},
                                headers=dst_headers,
                            )
                            up.raise_for_status()
                    finally:
                        with suppress(OSError):
                            os.unlink(tmp_path)

            pct = (processed / total_bytes * 100.0) if total_bytes > 0 else 100.0
            task_manager.update(task, processed_bytes=processed, progress=min(99.0, pct))

        if payload.mode == "move":
            if src_node is None:
                for raw in payload.source_paths:
                    sp = resolve_safe_path(raw, allowed_roots)
                    if sp.is_dir() and not sp.is_symlink():
                        await asyncio.to_thread(shutil.rmtree, sp)
                    elif sp.exists() or sp.is_symlink():
                        sp.unlink(missing_ok=True)
            else:
                del_resp = await client.post(
                    f"{src_node['url']}/api/fs/delete",
                    json={"paths": payload.source_paths, "permanent": True},
                    headers=src_headers,
                )
                del_resp.raise_for_status()

        task_manager.update(
            task,
            processed_bytes=total_bytes or processed,
            progress=100.0,
            status_value="completed",
            result={"count": len(entries), "mode": payload.mode},
        )
    except Exception as exc:
        task_manager.update(task, status_value="error", error=str(exc))


@router.post("/api/nodes/transfer")
async def transfer_between_nodes(
    payload: NodeTransferPayload,
    request: Request,
    user: dict = Depends(require_write),
) -> dict:
    src_node = None
    if payload.source_node_id is not None:
        if not user_can_access_node(user, payload.source_node_id):
            raise HTTPException(status_code=403, detail="No tienes permiso para acceder al servidor origen")
        src_node = get_active_node(payload.source_node_id)
        if src_node is None:
            raise HTTPException(status_code=404, detail="Servidor origen no encontrado")

    dst_node = None
    if payload.dest_node_id is not None:
        if not user_can_access_node(user, payload.dest_node_id):
            raise HTTPException(status_code=403, detail="No tienes permiso para acceder al servidor destino")
        dst_node = get_active_node(payload.dest_node_id)
        if dst_node is None:
            raise HTTPException(status_code=404, detail="Servidor destino no encontrado")

    if src_node is None or dst_node is None:
        allowed_roots = get_allowed_roots(user)
        local_paths: list[Path] = []
        if dst_node is None:
            local_paths.append(resolve_safe_path(payload.dest_dir, allowed_roots))
        if src_node is None and payload.mode == "move":
            local_paths.extend(resolve_safe_path(p, allowed_roots) for p in payload.source_paths)
        if local_paths:
            require_elevation_if_needed(request, user, paths=local_paths)

    elevated = get_elevation_expiry(request, user) is not None
    src_label = src_node["name"] if src_node else "local"
    dst_label = dst_node["name"] if dst_node else "local"
    action_label = "Mover" if payload.mode == "move" else "Copiar"
    task = task_manager.create_task(
        task_type="node_transfer",
        label=f"{action_label} ({len(payload.source_paths)}) {src_label} → {dst_label}",
    )
    asyncio.create_task(_run_node_transfer(task.id, payload, user, elevated, src_node, dst_node))
    return {"ok": True, "task_id": task.id}


@router.delete("/api/nodes/{node_id}")
def delete_node(
    node_id: int,
    request: Request,
    admin: dict = Depends(require_admin),
) -> dict:
    with get_db() as conn:
        row = conn.execute("SELECT id, name, url FROM nodes WHERE id = ?", (node_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Servidor no encontrado")
        conn.execute("DELETE FROM nodes WHERE id = ?", (node_id,))

    log_audit(
        "node_delete",
        user_id=admin.get("id"),
        username=admin.get("username"),
        ip=request.client.host if request.client else "",
        target_path=row["url"],
        details=f"Servidor {row['name']} eliminado",
    )
    return {"ok": True}


@router.post("/api/nodes/{node_id}/test")
async def test_node(node_id: int, _admin: dict = Depends(require_admin)) -> dict:
    node = get_active_node(node_id)
    if node is None:
        raise HTTPException(status_code=404, detail="Servidor no encontrado")

    target = f"{node['url']}/api/agent/ping"
    start = time.perf_counter()
    try:
        async with httpx.AsyncClient(timeout=6.0) as client:
            res = await client.get(
                target,
                headers={"X-Kova-Agent-Token": node["token"]},
            )
        latency_ms = int((time.perf_counter() - start) * 1000)
        if res.status_code != 200:
            detail = f"HTTP {res.status_code}"
            try:
                data = res.json()
                detail = data.get("detail") or detail
            except ValueError:
                pass
            return {"ok": False, "latency_ms": latency_ms, "error": detail}
        data = res.json()
        return {
            "ok": True,
            "version": data.get("version"),
            "hostname": data.get("hostname"),
            "platform": data.get("platform"),
            "latency_ms": latency_ms,
        }
    except httpx.RequestError as exc:
        latency_ms = int((time.perf_counter() - start) * 1000)
        return {
            "ok": False,
            "latency_ms": latency_ms,
            "error": str(exc) or "No se pudo conectar con el agente",
        }


_proxy_client: httpx.AsyncClient | None = None


def _get_proxy_client() -> httpx.AsyncClient:
    global _proxy_client
    if _proxy_client is None or _proxy_client.is_closed is True:
        _proxy_client = httpx.AsyncClient(
            timeout=httpx.Timeout(connect=10.0, read=None, write=None, pool=10.0),
            limits=httpx.Limits(max_connections=100, max_keepalive_connections=20),
            follow_redirects=False,
        )
    return _proxy_client


async def close_proxy_client() -> None:
    global _proxy_client
    if _proxy_client is not None:
        client = _proxy_client
        _proxy_client = None
        await client.aclose()


def _filtered_query_string(items: list[tuple[str, str]]) -> str:
    kept = [(k, v) for k, v in items if k != "node"]
    return urlencode(kept, doseq=True)


async def proxy_http_to_node(request: Request, node_id: int, user: dict) -> Response:
    if not user_can_access_node(user, node_id):
        return JSONResponse(
            status_code=403,
            content={"detail": "No tienes permiso para acceder a este servidor"},
        )
    node = get_active_node(node_id)
    if node is None:
        return JSONResponse(status_code=404, content={"detail": "Servidor remoto no encontrado"})

    qs = _filtered_query_string(list(request.query_params.multi_items()))
    target_url = f"{node['url']}{request.url.path}"
    if qs:
        target_url = f"{target_url}?{qs}"

    headers: dict[str, str] = {}
    for name in _FORWARD_REQUEST_HEADERS:
        val = request.headers.get(name)
        if val:
            headers[name] = val
    headers["X-Kova-Agent-Token"] = node["token"]
    headers["X-Kova-Forwarded-Role"] = str(user.get("role") or "viewer")
    headers["X-Kova-Forwarded-User"] = str(user.get("username") or "agent")
    if user.get("role") != "admin":
        fwd_paths = list(user.get("allowed_paths") or [])
        if not fwd_paths and user.get("home_root"):
            fwd_paths = [str(user["home_root"])]
        if fwd_paths:
            headers["X-Kova-Forwarded-Paths"] = json.dumps(fwd_paths)
    if get_elevation_expiry(request, user) is not None:
        headers["X-Kova-Forwarded-Elevated"] = "1"

    client = _get_proxy_client()
    try:
        body = request.stream() if request.method in {"POST", "PUT", "PATCH"} else None
        upstream_req = client.build_request(
            method=request.method,
            url=target_url,
            headers=headers,
            content=body,
        )
        upstream_res = await client.send(upstream_req, stream=True)
    except httpx.RequestError as exc:
        return JSONResponse(
            status_code=502,
            content={"detail": f"No se pudo conectar con el agente '{node['name']}': {exc}"},
        )

    out_headers: dict[str, str] = {}
    for name in _FORWARD_RESPONSE_HEADERS:
        val = upstream_res.headers.get(name)
        if val:
            out_headers[name] = val

    async def _cleanup() -> None:
        await upstream_res.aclose()

    return StreamingResponse(
        upstream_res.aiter_raw(),
        status_code=upstream_res.status_code,
        headers=out_headers,
        background=BackgroundTask(_cleanup),
    )


async def proxy_websocket_to_node(websocket: WebSocket, node_id: int, user: dict) -> None:
    if not user_can_access_node(user, node_id):
        await websocket.close(code=4403)
        return
    node = get_active_node(node_id)
    if node is None:
        await websocket.close(code=1008, reason="Servidor no encontrado")
        return

    parsed = urlparse(node["url"])
    ws_scheme = "wss" if parsed.scheme == "https" else "ws"
    qs = _filtered_query_string(list(websocket.query_params.multi_items()))
    upstream_url = f"{ws_scheme}://{parsed.netloc}{websocket.url.path}"
    if qs:
        upstream_url = f"{upstream_url}?{qs}"

    await websocket.accept()
    upstream_headers = {
        "X-Kova-Agent-Token": node["token"],
        "X-Kova-Forwarded-Role": str(user.get("role") or "viewer"),
        "X-Kova-Forwarded-User": str(user.get("username") or "agent"),
    }
    if user.get("role") != "admin":
        fwd_paths = list(user.get("allowed_paths") or [])
        if not fwd_paths and user.get("home_root"):
            fwd_paths = [str(user["home_root"])]
        if fwd_paths:
            upstream_headers["X-Kova-Forwarded-Paths"] = json.dumps(fwd_paths)

    try:
        async with websockets.connect(
            upstream_url,
            additional_headers=upstream_headers,
            open_timeout=10,
        ) as upstream_ws:

            async def client_to_upstream() -> None:
                while True:
                    msg = await websocket.receive()
                    if msg.get("type") == "websocket.disconnect":
                        break
                    if msg.get("text") is not None:
                        await upstream_ws.send(msg["text"])
                    elif msg.get("bytes") is not None:
                        await upstream_ws.send(msg["bytes"])

            async def upstream_to_client() -> None:
                async for data in upstream_ws:
                    if isinstance(data, bytes):
                        await websocket.send_bytes(data)
                    else:
                        await websocket.send_text(data)

            t1 = asyncio.create_task(client_to_upstream())
            t2 = asyncio.create_task(upstream_to_client())
            done, pending = await asyncio.wait({t1, t2}, return_when=asyncio.FIRST_COMPLETED)
            for p in pending:
                p.cancel()
            for d in done:
                try:
                    d.result()
                except (WebSocketDisconnect, websockets.ConnectionClosed, asyncio.CancelledError):
                    pass
    except Exception:
        pass
    finally:
        try:
            await websocket.close()
        except Exception:
            pass

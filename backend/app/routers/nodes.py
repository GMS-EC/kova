from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import platform
import secrets
import socket
import time
from urllib.parse import urlencode, urlparse

import httpx
import websockets
from fastapi import APIRouter, Depends, HTTPException, Request, WebSocket, WebSocketDisconnect, status
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask

from ..config import get_app_version, get_settings
from ..database import get_db, log_audit
from ..security import require_admin, require_auth, user_can_access_node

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
        "      - ./data:/app/data\n"
        "      - /:/host\n"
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

    client = httpx.AsyncClient(
        timeout=httpx.Timeout(connect=10.0, read=None, write=None, pool=10.0),
        follow_redirects=False,
    )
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
        await client.aclose()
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
        await client.aclose()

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

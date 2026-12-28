from __future__ import annotations

import re
from typing import Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

from ..config import get_settings
from ..database import log_audit
from ..security import require_admin, require_elevation_if_needed

router = APIRouter(prefix="/api/docker", tags=["docker"])

_VALID_CID_RE = re.compile(r"^[a-fA-F0-9]{12,64}$")


def _require_docker_enabled():
    settings = get_settings()
    if not settings.docker_enabled:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Gestión de Docker deshabilitada (activa DOCKER_ENABLED=true)",
        )
    return settings


def _docker_client(socket_path: str) -> httpx.AsyncClient:
    transport = httpx.AsyncHTTPTransport(uds=socket_path)
    return httpx.AsyncClient(
        transport=transport,
        base_url="http://docker",
        timeout=15.0,
    )


def _strip_docker_log_headers(raw: bytes) -> str:
    # Docker multiplexed stream añade cabecera de 8 bytes por frame cuando tty=false
    out = bytearray()
    i = 0
    n = len(raw)
    while i + 8 <= n and raw[i] in (0, 1, 2) and raw[i + 1 : i + 4] == b"\x00\x00\x00":
        size = int.from_bytes(raw[i + 4 : i + 8], "big")
        i += 8
        if i + size > n:
            out.extend(raw[i:])
            break
        out.extend(raw[i : i + size])
        i += size
    if not out and raw:
        return raw.decode("utf-8", errors="replace")
    return out.decode("utf-8", errors="replace")


@router.get("/containers")
async def list_containers(_admin: dict = Depends(require_admin)) -> dict:
    settings = _require_docker_enabled()
    try:
        async with _docker_client(settings.docker_socket) as client:
            resp = await client.get("/containers/json", params={"all": "true"})
            resp.raise_for_status()
            raw_list = resp.json()
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"No se pudo conectar con Docker ({settings.docker_socket}): {exc}",
        ) from exc

    containers = []
    for c in raw_list if isinstance(raw_list, list) else []:
        names = c.get("Names") or []
        clean_name = str(names[0]).lstrip("/") if names else str(c.get("Id", ""))[:12]
        ports = []
        for p in c.get("Ports") or []:
            pub = p.get("PublicPort")
            priv = p.get("PrivatePort")
            proto = p.get("Type") or "tcp"
            if pub:
                ports.append(f"{pub}:{priv}/{proto}")
            elif priv:
                ports.append(f"{priv}/{proto}")
        containers.append(
            {
                "id": str(c.get("Id", ""))[:12],
                "name": clean_name,
                "image": c.get("Image") or "",
                "state": c.get("State") or "",
                "status": c.get("Status") or "",
                "ports": ports,
            }
        )
    return {"containers": containers}


@router.get("/containers/{cid}/logs")
async def get_container_logs(
    cid: str,
    tail: int = Query(default=100, ge=10, le=500),
    _admin: dict = Depends(require_admin),
) -> dict:
    settings = _require_docker_enabled()
    if not _VALID_CID_RE.match(cid):
        raise HTTPException(status_code=400, detail="ID de contenedor inválido")
    try:
        async with _docker_client(settings.docker_socket) as client:
            resp = await client.get(
                f"/containers/{cid}/logs",
                params={"stdout": "true", "stderr": "true", "tail": str(tail)},
            )
            resp.raise_for_status()
            text = _strip_docker_log_headers(resp.content)
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"No se pudieron leer los logs: {exc}",
        ) from exc
    return {"id": cid, "logs": text}


@router.post("/containers/{cid}/{action}")
async def container_action(
    cid: str,
    action: Literal["start", "stop", "restart"],
    request: Request,
    admin: dict = Depends(require_admin),
) -> dict:
    settings = _require_docker_enabled()
    if not _VALID_CID_RE.match(cid):
        raise HTTPException(status_code=400, detail="ID de contenedor inválido")
    require_elevation_if_needed(request, admin, force=True)
    try:
        async with _docker_client(settings.docker_socket) as client:
            resp = await client.post(f"/containers/{cid}/{action}")
            if resp.status_code not in (200, 204, 304):
                resp.raise_for_status()
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"No se pudo ejecutar '{action}': {exc}",
        ) from exc
    log_audit(
        f"docker_{action}",
        user_id=admin.get("id"),
        username=admin.get("username"),
        ip=request.client.host if request.client else "",
        target_path=cid,
    )
    return {"ok": True, "id": cid, "action": action}

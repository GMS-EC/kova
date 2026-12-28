from __future__ import annotations

import asyncio
from pathlib import Path

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect

from ..config import get_settings
from ..security import authenticate_websocket, get_allowed_roots, resolve_safe_path
from .nodes import parse_node_id, proxy_websocket_to_node

router = APIRouter(tags=["logs"])


def _read_tail_lines(path: Path, lines: int) -> tuple[list[str], int]:
    try:
        size = path.stat().st_size
        read_from = max(0, size - 256 * 1024)
        with path.open("rb") as f:
            f.seek(read_from)
            data = f.read()
        text = data.decode("utf-8", errors="replace")
        all_lines = text.splitlines()
        if read_from > 0 and all_lines:
            all_lines = all_lines[1:]
        return all_lines[-lines:], size
    except OSError:
        return [], 0


@router.websocket("/ws/logs")
async def logs_ws(
    websocket: WebSocket,
    path: str = Query(...),
    lines: int = Query(default=200, ge=10, le=2000),
) -> None:
    user = authenticate_websocket(websocket)
    if user is None:
        await websocket.close(code=1008)
        return

    if get_settings().kova_mode != "agent":
        node_id = parse_node_id(websocket.query_params.get("node"))
        if node_id is not None:
            await proxy_websocket_to_node(websocket, node_id, user)
            return

    try:
        allowed_roots = await asyncio.to_thread(get_allowed_roots, user)
        target = resolve_safe_path(path, allowed_roots)
        if not target.exists() or not target.is_file():
            await websocket.accept()
            await websocket.send_json({"event": "error", "detail": "Archivo de log no encontrado"})
            await websocket.close(code=1003)
            return
    except Exception:
        await websocket.close(code=1008)
        return

    await websocket.accept()
    initial, offset = await asyncio.to_thread(_read_tail_lines, target, lines)
    await websocket.send_json({"event": "init", "lines": initial, "path": str(target)})

    def _read_appended(cur_offset: int) -> tuple[list[str], int]:
        try:
            sz = target.stat().st_size
            if sz < cur_offset:
                cur_offset = 0
            if sz == cur_offset:
                return [], cur_offset
            with target.open("rb") as f:
                f.seek(cur_offset)
                chunk = f.read(128 * 1024)
                new_offset = f.tell()
            return chunk.decode("utf-8", errors="replace").splitlines(), new_offset
        except OSError:
            return [], cur_offset

    try:
        while True:
            await asyncio.sleep(0.6)
            new_lines, offset = await asyncio.to_thread(_read_appended, offset)
            if new_lines:
                await websocket.send_json({"event": "append", "lines": new_lines})
    except WebSocketDisconnect:
        return
    except Exception:
        return

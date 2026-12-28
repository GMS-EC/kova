from __future__ import annotations

import asyncio

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect
from watchfiles import awatch

from ..config import get_settings
from ..security import authenticate_websocket, get_allowed_roots, resolve_safe_path
from .nodes import parse_node_id, proxy_websocket_to_node

router = APIRouter(tags=["watch"])


@router.websocket("/ws/watch")
async def watch_directory_ws(
    websocket: WebSocket,
    path: str = Query(...),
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
        if not target.exists() or not target.is_dir():
            await websocket.close(code=1003)
            return
    except Exception:
        await websocket.close(code=1008)
        return

    await websocket.accept()
    stop_event = asyncio.Event()

    async def _watch_loop() -> None:
        try:
            async for changes in awatch(
                str(target),
                recursive=False,
                debounce=600,
                step=250,
                stop_event=stop_event,
            ):
                if changes:
                    await websocket.send_json({"event": "change", "path": str(target)})
        except Exception:
            return

    watch_task = asyncio.create_task(_watch_loop())
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        stop_event.set()
        watch_task.cancel()
        try:
            await watch_task
        except (asyncio.CancelledError, Exception):
            pass

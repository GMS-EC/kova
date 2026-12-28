from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from typing import Any
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect, status

from .security import authenticate_websocket, require_auth

router = APIRouter(tags=["tasks"])


@dataclass
class TaskState:
    id: str
    type: str
    label: str
    progress: float = 0.0
    processed_bytes: int = 0
    total_bytes: int = 0
    status: str = "running"
    error: str | None = None
    result: dict[str, Any] | None = None
    cancel_event: asyncio.Event = field(default_factory=asyncio.Event)

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "type": self.type,
            "label": self.label,
            "progress": round(self.progress, 1),
            "processed_bytes": self.processed_bytes,
            "total_bytes": self.total_bytes,
            "status": self.status,
            "error": self.error,
            "result": self.result,
        }


class TaskManager:
    def __init__(self) -> None:
        self._tasks: dict[str, TaskState] = {}
        self._clients: set[WebSocket] = set()
        self._lock = asyncio.Lock()
        self._loop: asyncio.AbstractEventLoop | None = None

    def set_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    def create_task(self, task_type: str, label: str, total_bytes: int = 0) -> TaskState:
        task_id = uuid4().hex[:12]
        state = TaskState(
            id=task_id,
            type=task_type,
            label=label,
            total_bytes=total_bytes,
        )
        self._tasks[task_id] = state
        if len(self._tasks) > 50:
            completed = [
                tid
                for tid, t in self._tasks.items()
                if t.status in {"completed", "error", "cancelled"}
            ]
            for tid in completed[:-20]:
                self._tasks.pop(tid, None)
        self.broadcast_nowait(state)
        return state

    def get(self, task_id: str) -> TaskState | None:
        return self._tasks.get(task_id)

    def list_tasks(self) -> list[dict[str, Any]]:
        return [t.to_dict() for t in reversed(list(self._tasks.values()))]

    def cancel(self, task_id: str) -> TaskState | None:
        state = self._tasks.get(task_id)
        if not state:
            return None
        if state.status == "running":
            state.cancel_event.set()
            state.status = "cancelled"
            self.broadcast_nowait(state)
        return state

    def update(
        self,
        state: TaskState,
        *,
        processed_bytes: int | None = None,
        total_bytes: int | None = None,
        progress: float | None = None,
        status_value: str | None = None,
        error: str | None = None,
        result: dict[str, Any] | None = None,
    ) -> None:
        if processed_bytes is not None:
            state.processed_bytes = processed_bytes
        if total_bytes is not None:
            state.total_bytes = total_bytes
        if progress is not None:
            state.progress = max(0.0, min(100.0, progress))
        elif state.total_bytes > 0:
            state.progress = max(0.0, min(100.0, (state.processed_bytes / state.total_bytes) * 100.0))
        if status_value is not None:
            state.status = status_value
        if error is not None:
            state.error = error
        if result is not None:
            state.result = result
        self.broadcast_nowait(state)

    async def register_ws(self, ws: WebSocket) -> None:
        await ws.accept()
        async with self._lock:
            self._clients.add(ws)
        try:
            await ws.send_json({"event": "snapshot", "tasks": self.list_tasks()})
        except Exception:
            await self.unregister_ws(ws)

    async def unregister_ws(self, ws: WebSocket) -> None:
        async with self._lock:
            self._clients.discard(ws)

    async def _broadcast(self, payload: dict[str, Any]) -> None:
        async with self._lock:
            clients = list(self._clients)
        stale: list[WebSocket] = []
        for ws in clients:
            try:
                await ws.send_json(payload)
            except Exception:
                stale.append(ws)
        if stale:
            async with self._lock:
                for ws in stale:
                    self._clients.discard(ws)

    def broadcast_nowait(self, state: TaskState) -> None:
        payload = {"event": "task", "task": state.to_dict()}
        try:
            loop = asyncio.get_running_loop()
            loop.create_task(self._broadcast(payload))
        except RuntimeError:
            if self._loop and self._loop.is_running():
                asyncio.run_coroutine_threadsafe(self._broadcast(payload), self._loop)


task_manager = TaskManager()


@router.get("/api/tasks")
def get_tasks(_user: dict = Depends(require_auth)) -> dict:
    return {"tasks": task_manager.list_tasks()}


@router.get("/api/tasks/{task_id}")
def get_task(task_id: str, _user: dict = Depends(require_auth)) -> dict:
    state = task_manager.get(task_id)
    if state is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Tarea no encontrada",
        )
    return {"task": state.to_dict()}


@router.post("/api/tasks/{task_id}/cancel")
def cancel_task(task_id: str, _user: dict = Depends(require_auth)) -> dict:
    state = task_manager.cancel(task_id)
    if state is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Tarea no encontrada",
        )
    return {"task": state.to_dict()}


@router.websocket("/ws/tasks")
async def tasks_ws(websocket: WebSocket) -> None:
    user = authenticate_websocket(websocket)
    if user is None:
        await websocket.close(code=1008)
        return
    from .config import get_settings
    from .routers.nodes import parse_node_id, proxy_websocket_to_node

    if get_settings().kova_mode != "agent":
        node_id = parse_node_id(websocket.query_params.get("node"))
        if node_id is not None:
            await proxy_websocket_to_node(websocket, node_id, user)
            return
    await task_manager.register_ws(websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        await task_manager.unregister_ws(websocket)
    except Exception:
        await task_manager.unregister_ws(websocket)

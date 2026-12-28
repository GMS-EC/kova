from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager, suppress
from pathlib import Path
from urllib.parse import urlparse

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .config import get_app_version, get_settings
from .database import init_db
from .routers import auth, backups, docker_ctl, fs, logs_ws, media, nodes, passkeys, search_index, shares, ssh_ws, system, tags, trash, uploads, users, watch_ws, webdav
from .routers.backups import run_due_backups_and_alerts
from .routers.nodes import close_proxy_client, parse_node_id, proxy_http_to_node
from .routers.trash import purge_expired_trash
from .routers.uploads import cleanup_stale_uploads
from .security import get_current_user_optional
from .tasks import router as tasks_router, task_manager
from .utils import prune_thumbnails_dir

logger = logging.getLogger("kova")

MUTATING_METHODS = {"POST", "PUT", "DELETE", "PATCH"}
PROXYABLE_PREFIXES = (
    "/api/system/",
    "/api/locations",
    "/api/sidebar/",
    "/api/fs/",
    "/api/uploads",
    "/api/search/",
    "/api/media/",
    "/api/trash",
    "/api/tasks",
    "/api/tags",
    "/api/docker/",
)


def _resolve_static_dir() -> Path | None:
    candidates = [
        Path("/app/static"),
        Path(__file__).resolve().parents[2] / "frontend" / "dist",
    ]
    for candidate in candidates:
        if candidate.exists() and (candidate / "index.html").exists():
            return candidate
    return None


async def _periodic_cleanup_loop() -> None:
    while True:
        await asyncio.sleep(600)
        try:
            settings = get_settings()
            await asyncio.to_thread(purge_expired_trash, settings.trash_retention_days)
            await asyncio.to_thread(cleanup_stale_uploads, settings.upload_tmp_ttl_hours)
            await asyncio.to_thread(prune_thumbnails_dir, settings.thumbnails_dir)
            await asyncio.to_thread(run_due_backups_and_alerts)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Error in periodic cleanup loop")
            continue


@asynccontextmanager
async def lifespan(_app: FastAPI):
    settings = get_settings()
    settings.data_dir.mkdir(parents=True, exist_ok=True)
    settings.thumbnails_dir.mkdir(parents=True, exist_ok=True)
    settings.trash_dir.mkdir(parents=True, exist_ok=True)
    settings.upload_tmp_dir.mkdir(parents=True, exist_ok=True)
    settings.revisions_dir.mkdir(parents=True, exist_ok=True)
    init_db()
    task_manager.set_loop(asyncio.get_running_loop())
    cleanup_task = asyncio.create_task(_periodic_cleanup_loop())
    try:
        yield
    finally:
        cleanup_task.cancel()
        with suppress(asyncio.CancelledError):
            await cleanup_task
        await close_proxy_client()


app = FastAPI(title="Kova", version=get_app_version(), lifespan=lifespan)


@app.exception_handler(Exception)
async def unhandled_exception_handler(_request: Request, exc: Exception):
    logger.exception("Unhandled server exception: %s", exc)
    return JSONResponse(
        status_code=500,
        content={"detail": "Error interno del servidor"},
    )


@app.middleware("http")
async def security_headers_and_origin_middleware(request: Request, call_next):
    settings = get_settings()
    if (
        request.method in MUTATING_METHODS
        and (settings.cookie_name in request.cookies or "archivos_session" in request.cookies)
    ):
        origin = request.headers.get("origin")
        if origin:
            if origin.strip().lower() == "null":
                return JSONResponse(
                    status_code=403,
                    content={"detail": "Origen de la petición no permitido"},
                )
            origin_host = (urlparse(origin).netloc or "").lower()
            req_host = (request.headers.get("host") or "").lower()
            if origin_host and req_host and origin_host != req_host:
                return JSONResponse(
                    status_code=403,
                    content={"detail": "Origen de la petición no permitido"},
                )

    if settings.kova_mode != "agent" and request.url.path.startswith(PROXYABLE_PREFIXES):
        node_id = parse_node_id(
            request.headers.get("x-kova-node") or request.query_params.get("node")
        )
        if node_id is not None:
            try:
                user = get_current_user_optional(request)
            except HTTPException as exc:
                return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})
            if user is None:
                return JSONResponse(
                    status_code=401,
                    content={"detail": "Sesión no iniciada o expirada"},
                )
            response = await proxy_http_to_node(request, node_id, user)
            response.headers.setdefault("X-Content-Type-Options", "nosniff")
            response.headers.setdefault("Referrer-Policy", "same-origin")
            response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
            return response

    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "same-origin")
    response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    return response


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok"}


app.include_router(auth.router)
app.include_router(passkeys.router)
app.include_router(users.router)
app.include_router(nodes.router)
app.include_router(system.router)
app.include_router(uploads.router)
app.include_router(search_index.router)
app.include_router(fs.router)
app.include_router(shares.router)
app.include_router(media.router)
app.include_router(trash.router)
app.include_router(backups.router)
app.include_router(logs_ws.router)
app.include_router(watch_ws.router)
app.include_router(ssh_ws.router)
app.include_router(webdav.router)
app.include_router(tags.router)
app.include_router(docker_ctl.router)
app.include_router(tasks_router)

_static_dir = _resolve_static_dir()
if _static_dir is not None and (_static_dir / "assets").exists():
    app.mount("/assets", StaticFiles(directory=str(_static_dir / "assets")), name="assets")


@app.get("/{full_path:path}")
def spa_fallback(full_path: str):
    if get_settings().kova_mode == "agent":
        raise HTTPException(status_code=404, detail="Modo agente activo (sin interfaz web)")

    if full_path.startswith("api/") or full_path.startswith("ws/"):
        raise HTTPException(status_code=404, detail="Endpoint no encontrado")

    static_dir = _resolve_static_dir()
    if static_dir is None:
        return {"message": "Frontend no compilado aún. Ejecuta npm run build en frontend/."}

    if full_path:
        candidate = (static_dir / full_path).resolve(strict=False)
        if candidate.is_relative_to(static_dir.resolve()) and candidate.is_file():
            return FileResponse(str(candidate))

    index_file = static_dir / "index.html"
    if index_file.exists():
        return FileResponse(str(index_file))
    raise HTTPException(status_code=404, detail="No encontrado")

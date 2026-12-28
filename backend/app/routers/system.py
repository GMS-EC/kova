from __future__ import annotations

import json
import os
import platform
import re
import shutil
import socket
import subprocess
import tempfile
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

import httpx
import psutil
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask

from ..config import get_app_version, get_settings
from ..database import get_db, rows_to_dicts, utc_now_iso
from ..security import require_admin, require_auth, require_elevation_if_needed, require_write
from ..utils import build_access_urls, get_local_ips, get_system_mounts

router = APIRouter(prefix="/api", tags=["system"])

GITHUB_RELEASES_PAGE = "https://github.com/GMS-EC/kova/releases"
GITHUB_LATEST_RELEASE_URL = "https://api.github.com/repos/GMS-EC/kova/releases/latest"
_UPDATE_CACHE_TTL = 900.0
_UPDATE_CACHE: tuple[float, dict] | None = None
_UPDATE_CACHE_LOCK = threading.Lock()


def _parse_semver(raw: str) -> tuple[int, ...]:
    cleaned = (raw or "").strip().lstrip("vV").split("-", 1)[0].split("+", 1)[0]
    nums = [int(p) for p in re.findall(r"\d+", cleaned)]
    return tuple(nums) if nums else (0,)


class LocationCreateRequest(BaseModel):
    label: str = Field(..., min_length=1, max_length=64)
    path: str = Field(..., min_length=1, max_length=1024)


class BookmarkCreateRequest(BaseModel):
    label: str = Field(..., min_length=1, max_length=64)
    path: str = Field(..., min_length=1, max_length=1024)
    icon: str = Field(default="folder", max_length=32)


class BookmarkReorderRequest(BaseModel):
    ids: list[int]


def _drive_label(mountpoint: str) -> str:
    cleaned = mountpoint.rstrip("/\\")
    if not cleaned:
        return "Archivos"
    p = Path(cleaned)
    name = p.name
    if not name:
        return cleaned.replace(":", "") or "Archivos"
    return name


def _is_restricted_user(user: dict) -> list[Path] | None:
    if user.get("role") == "admin":
        return None
    raw_paths = list(user.get("allowed_paths") or [])
    if not raw_paths and user.get("home_root"):
        raw_paths = [str(user["home_root"])]
    if not raw_paths:
        return None
    return [Path(p).resolve(strict=False) for p in raw_paths]


@router.get("/system/export-db")
def export_database(request: Request, admin: dict = Depends(require_admin)) -> FileResponse:
    require_elevation_if_needed(request, admin, force=True)
    fd, tmp_path = tempfile.mkstemp(prefix="kova-export-", suffix=".db")
    os.close(fd)
    try:
        os.unlink(tmp_path)
    except OSError:
        pass
    with get_db() as conn:
        escaped = tmp_path.replace("'", "''")
        conn.execute(f"VACUUM INTO '{escaped}'")
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d")

    def _cleanup() -> None:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass

    return FileResponse(
        path=tmp_path,
        media_type="application/octet-stream",
        filename=f"kova-config-{stamp}.db",
        background=BackgroundTask(_cleanup),
    )


@router.get("/system/smart")
def system_smart(_user: dict = Depends(require_auth)) -> dict:
    smartctl = shutil.which("smartctl")
    if not smartctl:
        return {"available": False, "disks": []}
    try:
        scan = subprocess.run(
            [smartctl, "--scan", "--json"],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        scan_data = json.loads(scan.stdout or "{}")
    except Exception:
        return {"available": True, "disks": []}

    disks = []
    for dev in scan_data.get("devices") or []:
        dev_name = str(dev.get("name") or "").strip()
        if not dev_name:
            continue
        try:
            info = subprocess.run(
                [smartctl, "-i", "-H", "-A", "--json", dev_name],
                capture_output=True,
                text=True,
                timeout=5,
                check=False,
            )
            data = json.loads(info.stdout or "{}")
        except Exception:
            continue
        passed_raw = (data.get("smart_status") or {}).get("passed")
        temp_raw = (data.get("temperature") or {}).get("current")
        poh_raw = (data.get("power_on_time") or {}).get("hours")
        disks.append(
            {
                "device": dev_name,
                "model": data.get("model_name") or data.get("device", {}).get("name") or dev_name,
                "passed": bool(passed_raw) if passed_raw is not None else None,
                "temperature": int(temp_raw) if isinstance(temp_raw, (int, float)) else None,
                "power_on_hours": int(poh_raw) if isinstance(poh_raw, (int, float)) else None,
            }
        )
    return {"available": True, "disks": disks}


@router.get("/system/metrics")
def system_metrics(_user: dict = Depends(require_auth)) -> dict:
    cpu_percent = psutil.cpu_percent(interval=None)
    cpu_per_core = psutil.cpu_percent(interval=None, percpu=True)
    mem = psutil.virtual_memory()
    swap = psutil.swap_memory()
    net = psutil.net_io_counters()
    disk_io = None
    try:
        dio = psutil.disk_io_counters()
        if dio is not None:
            disk_io = {
                "read_bytes": int(dio.read_bytes),
                "write_bytes": int(dio.write_bytes),
            }
    except Exception:
        disk_io = None

    try:
        load_avg = [round(v, 2) for v in psutil.getloadavg()]
    except (AttributeError, OSError):
        load_avg = [0.0, 0.0, 0.0]

    temps: list[dict] = []
    if hasattr(psutil, "sensors_temperatures"):
        try:
            raw_temps = psutil.sensors_temperatures() or {}
            for chip, entries in raw_temps.items():
                for entry in entries:
                    if entry.current is not None:
                        temps.append(
                            {
                                "label": entry.label or chip,
                                "current": round(float(entry.current), 1),
                                "high": round(float(entry.high), 1) if entry.high else None,
                            }
                        )
        except Exception:
            temps = []

    uptime_seconds = max(0, int(time.time() - psutil.boot_time()))
    return {
        "timestamp": time.time(),
        "hostname": socket.gethostname(),
        "uptime_seconds": uptime_seconds,
        "cpu_percent": round(float(cpu_percent), 1),
        "cpu_count": psutil.cpu_count(logical=True) or 1,
        "cpu_per_core": [round(float(v), 1) for v in cpu_per_core],
        "load_avg": load_avg,
        "memory": {
            "total": int(mem.total),
            "used": int(mem.used),
            "available": int(mem.available),
            "percent": round(float(mem.percent), 1),
        },
        "swap": {
            "total": int(swap.total),
            "used": int(swap.used),
            "percent": round(float(swap.percent), 1),
        },
        "network": {
            "bytes_sent": int(net.bytes_sent) if net else 0,
            "bytes_recv": int(net.bytes_recv) if net else 0,
        },
        "disk_io": disk_io,
        "temperatures": temps[:8],
    }


@router.get("/system/info")
def system_info(user: dict = Depends(require_auth)) -> dict:
    settings = get_settings()
    local_ips = get_local_ips()
    access_urls = build_access_urls(settings.port, settings.public_urls)
    restricted = _is_restricted_user(user)
    effective_root = str(restricted[0]) if restricted else str(settings.root_dir)
    return {
        "app_name": settings.app_name,
        "version": get_app_version(),
        "hostname": socket.gethostname(),
        "os": platform.system(),
        "port": settings.port,
        "root_dir": effective_root,
        "auth_enabled": settings.auth_enabled,
        "terminal_enabled": settings.terminal_enabled,
        "webdav_enabled": settings.webdav_enabled,
        "docker_enabled": settings.docker_enabled,
        "max_edit_file_mb": settings.max_edit_file_mb,
        "local_ips": local_ips,
        "public_urls": settings.public_urls,
        "access_urls": access_urls,
    }


@router.get("/system/check-update")
def check_update(
    force: bool = Query(default=False),
    _user: dict = Depends(require_auth),
) -> dict:
    global _UPDATE_CACHE
    current_version = get_app_version()
    now = time.monotonic()

    if not force:
        with _UPDATE_CACHE_LOCK:
            if _UPDATE_CACHE is not None and (now - _UPDATE_CACHE[0]) < _UPDATE_CACHE_TTL:
                cached = dict(_UPDATE_CACHE[1])
                cached["current_version"] = current_version
                if cached.get("latest_version"):
                    cached["update_available"] = _parse_semver(cached["latest_version"]) > _parse_semver(current_version)
                return cached

    try:
        resp = httpx.get(
            GITHUB_LATEST_RELEASE_URL,
            headers={
                "Accept": "application/vnd.github+json",
                "User-Agent": f"Kova/{current_version}",
            },
            timeout=5.0,
        )
        if resp.status_code == 404:
            result = {
                "current_version": current_version,
                "latest_version": current_version,
                "update_available": False,
                "release_url": GITHUB_RELEASES_PAGE,
                "published_at": None,
                "checked": True,
                "error": None,
            }
        else:
            resp.raise_for_status()
            data = resp.json()
            tag_name = str(data.get("tag_name") or "").strip()
            latest_version = tag_name.lstrip("vV") or current_version
            result = {
                "current_version": current_version,
                "latest_version": latest_version,
                "update_available": _parse_semver(latest_version) > _parse_semver(current_version),
                "release_url": str(data.get("html_url") or GITHUB_RELEASES_PAGE),
                "published_at": data.get("published_at"),
                "checked": True,
                "error": None,
            }
        with _UPDATE_CACHE_LOCK:
            _UPDATE_CACHE = (now, dict(result))
        return result
    except Exception:
        return {
            "current_version": current_version,
            "latest_version": None,
            "update_available": False,
            "release_url": GITHUB_RELEASES_PAGE,
            "published_at": None,
            "checked": False,
            "error": "No se pudo conectar con GitHub",
        }


@router.get("/system/drives")
def system_drives(user: dict = Depends(require_auth)) -> dict:
    settings = get_settings()
    restricted = _is_restricted_user(user)
    drives = get_system_mounts(settings.excluded_fs)
    if restricted:
        filtered = []
        for drv in drives:
            mp = Path(drv["path"]).resolve(strict=False)
            if any(mp.is_relative_to(r) for r in restricted):
                filtered.append(drv)
        drives = filtered
    return {"drives": drives}


@router.get("/locations")
def list_locations(user: dict = Depends(require_auth)) -> dict:
    restricted = _is_restricted_user(user)
    with get_db() as conn:
        rows = conn.execute(
            "SELECT id, label, path, created_at FROM locations ORDER BY id ASC"
        ).fetchall()
    locations = []
    for row in rows_to_dicts(rows):
        p = Path(row["path"])
        if restricted and not any(p.resolve(strict=False).is_relative_to(r) for r in restricted):
            continue
        info = {**row, "exists": p.exists() and p.is_dir()}
        if info["exists"]:
            try:
                usage = psutil.disk_usage(str(p))
                info.update(
                    {
                        "total_bytes": usage.total,
                        "used_bytes": usage.used,
                        "free_bytes": usage.free,
                        "percent": round(usage.percent, 1),
                    }
                )
            except OSError:
                pass
        locations.append(info)
    return {"locations": locations}


@router.post("/locations")
def create_location(payload: LocationCreateRequest, user: dict = Depends(require_write)) -> dict:
    label = payload.label.strip()
    raw_path = payload.path.strip()
    if not label or "\x00" in raw_path:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Etiqueta o ruta inválida",
        )
    if _is_restricted_user(user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Solo los administradores pueden registrar nuevas ubicaciones globales",
        )
    target = Path(raw_path).expanduser().resolve(strict=False)
    if not target.exists():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="La ruta especificada no existe en el servidor/contenedor",
        )
    if not target.is_dir():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="La ruta especificada no es una carpeta",
        )

    with get_db() as conn:
        existing = conn.execute(
            "SELECT id FROM locations WHERE path = ?",
            (str(target),),
        ).fetchone()
        if existing:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Esa ubicación ya está registrada",
            )
        cursor = conn.execute(
            "INSERT INTO locations (label, path, created_at) VALUES (?, ?, ?)",
            (label, str(target), utc_now_iso()),
        )
        loc_id = int(cursor.lastrowid)

    return {
        "location": {
            "id": loc_id,
            "label": label,
            "path": str(target),
            "exists": True,
        }
    }


@router.delete("/locations/{location_id}")
def delete_location(location_id: int, _user: dict = Depends(require_write)) -> dict:
    with get_db() as conn:
        cursor = conn.execute("DELETE FROM locations WHERE id = ?", (location_id,))
        if cursor.rowcount == 0:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Ubicación no encontrada",
            )
    return {"ok": True}


@router.get("/sidebar/bookmarks")
def list_bookmarks(user: dict = Depends(require_auth)) -> dict:
    restricted = _is_restricted_user(user)
    if restricted:
        return {
            "bookmarks": [
                {
                    "id": idx + 1,
                    "label": p.name or str(p),
                    "path": str(p),
                    "icon": "folder",
                    "position": idx,
                    "is_system": 1,
                }
                for idx, p in enumerate(restricted)
            ]
        }
    with get_db() as conn:
        rows = conn.execute(
            "SELECT id, label, path, icon, position, is_system FROM bookmarks ORDER BY position ASC, id ASC"
        ).fetchall()
    return {"bookmarks": rows_to_dicts(rows)}


@router.post("/sidebar/bookmarks")
def create_bookmark(payload: BookmarkCreateRequest, _user: dict = Depends(require_write)) -> dict:
    label = payload.label.strip()
    raw_path = payload.path.strip()
    if not label or "\x00" in raw_path:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Etiqueta o ruta inválida",
        )
    target = Path(raw_path).expanduser().resolve(strict=False)
    if not target.exists() or not target.is_dir():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="La carpeta indicada no existe",
        )

    with get_db() as conn:
        existing = conn.execute(
            "SELECT id FROM bookmarks WHERE path = ?",
            (str(target),),
        ).fetchone()
        if existing:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Esta carpeta ya está anclada en la barra lateral",
            )
        max_pos_row = conn.execute(
            "SELECT COALESCE(MAX(position), -1) AS max_pos FROM bookmarks"
        ).fetchone()
        next_pos = int(max_pos_row["max_pos"]) + 1 if max_pos_row else 0
        cursor = conn.execute(
            "INSERT INTO bookmarks (label, path, icon, position, is_system) VALUES (?, ?, ?, ?, 0)",
            (label, str(target), payload.icon or "folder", next_pos),
        )
        bm_id = int(cursor.lastrowid)

    return {
        "bookmark": {
            "id": bm_id,
            "label": label,
            "path": str(target),
            "icon": payload.icon or "folder",
            "position": next_pos,
            "is_system": 0,
        }
    }


@router.put("/sidebar/bookmarks/reorder")
def reorder_bookmarks(payload: BookmarkReorderRequest, _user: dict = Depends(require_write)) -> dict:
    with get_db() as conn:
        for idx, bm_id in enumerate(payload.ids):
            conn.execute(
                "UPDATE bookmarks SET position = ? WHERE id = ?",
                (idx, bm_id),
            )
    return {"ok": True}


@router.delete("/sidebar/bookmarks/{bookmark_id}")
def delete_bookmark(bookmark_id: int, _user: dict = Depends(require_write)) -> dict:
    with get_db() as conn:
        cursor = conn.execute("DELETE FROM bookmarks WHERE id = ?", (bookmark_id,))
        if cursor.rowcount == 0:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Acceso rápido no encontrado",
            )
    return {"ok": True}

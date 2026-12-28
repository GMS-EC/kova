from __future__ import annotations

import logging
import shutil
from datetime import datetime, timedelta, timezone
from typing import Literal
from urllib.parse import urlparse

import httpx
import psutil
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from ..config import get_settings
from ..database import get_db, rows_to_dicts, utc_now_iso
from ..security import _load_user_record, get_allowed_roots, require_auth, require_write, resolve_safe_path
from ..utils import unique_destination_path, validate_outbound_url

logger = logging.getLogger("arka")

router = APIRouter(tags=["backups-notifications"])


class BackupJobRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    source_path: str
    destination_path: str
    schedule: Literal["daily", "weekly"] = "daily"
    enabled: bool = True


class NotificationSettingsRequest(BaseModel):
    webhook_url: str = Field(default="", max_length=512)
    low_disk_alert: bool = True
    backup_alert: bool = True


def _get_setting(key: str, default: str = "") -> str:
    with get_db() as conn:
        row = conn.execute("SELECT value FROM app_settings WHERE key = ?", (key,)).fetchone()
    return str(row["value"]) if row and row["value"] is not None else default


def _set_setting(key: str, value: str) -> None:
    with get_db() as conn:
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, value),
        )


def send_webhook_notification(title: str, message: str) -> bool:
    url = _get_setting("webhook_url", "").strip()
    if not url:
        return False
    try:
        safe_url = validate_outbound_url(url)
        parsed = urlparse(safe_url)
        if "discord.com" in parsed.netloc or "discordapp.com" in parsed.netloc:
            payload = {"content": f"**{title}**\n{message}"}
        else:
            payload = {"title": title, "message": message, "text": f"{title}: {message}"}
        with httpx.Client(timeout=8.0, follow_redirects=False) as client:
            res = client.post(safe_url, json=payload)
            return 200 <= res.status_code < 300
    except Exception:
        logger.exception("Failed to send webhook notification")
        return False


def _run_backup_job(job: dict) -> str:
    owner_user = None
    owner_id = job.get("owner_id")
    if owner_id is not None and int(owner_id) > 0:
        owner_user = _load_user_record(int(owner_id))
    allowed_roots = get_allowed_roots(owner_user)
    src = resolve_safe_path(job["source_path"], allowed_roots)
    dst_parent = resolve_safe_path(job["destination_path"], allowed_roots)
    if not src.exists():
        raise FileNotFoundError(f"Origen no encontrado: {src}")
    dst_parent.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    out_name = f"{src.name}_{stamp}"
    target = unique_destination_path(dst_parent / out_name)

    if src.is_dir():
        shutil.copytree(src, target, symlinks=True)
    else:
        shutil.copy2(src, target)
    return str(target)


def run_due_backups_and_alerts() -> None:
    now = datetime.now(timezone.utc)
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM backup_jobs WHERE enabled = 1").fetchall()
    for row in rows_to_dicts(rows):
        last_raw = row.get("last_run_at")
        interval = timedelta(days=7 if row["schedule"] == "weekly" else 1)
        due = True
        if last_raw:
            try:
                last_dt = datetime.fromisoformat(last_raw)
                if last_dt.tzinfo is None:
                    last_dt = last_dt.replace(tzinfo=timezone.utc)
                due = (now - last_dt) >= interval
            except ValueError:
                due = True
        if not due:
            continue
        try:
            dest_created = _run_backup_job(row)
            status_txt = f"ok:{dest_created}"
            if _get_setting("backup_alert", "1") == "1":
                send_webhook_notification("Backup completado", f"{row['name']} -> {dest_created}")
        except Exception as exc:
            status_txt = f"error:{exc}"
            if _get_setting("backup_alert", "1") == "1":
                send_webhook_notification("Error en backup", f"{row['name']}: {exc}")
        with get_db() as conn:
            conn.execute(
                "UPDATE backup_jobs SET last_run_at = ?, last_status = ? WHERE id = ?",
                (utc_now_iso(), status_txt, row["id"]),
            )

    if _get_setting("low_disk_alert", "1") == "1":
        try:
            root_dir = get_settings().root_dir
            usage = psutil.disk_usage(str(root_dir))
            free_pct = (usage.free / usage.total) * 100.0 if usage.total > 0 else 100.0
            if free_pct < 10.0:
                send_webhook_notification(
                    "Alerta de poco espacio",
                    f"{root_dir} tiene solo {free_pct:.1f}% libre.",
                )
        except OSError:
            pass


@router.get("/api/backups")
def list_backups(user: dict = Depends(require_auth)) -> dict:
    with get_db() as conn:
        if user.get("role") == "admin":
            rows = conn.execute("SELECT * FROM backup_jobs ORDER BY id DESC").fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM backup_jobs WHERE owner_id = ? ORDER BY id DESC",
                (user.get("id"),),
            ).fetchall()
    return {"jobs": rows_to_dicts(rows)}


@router.post("/api/backups")
def create_backup(payload: BackupJobRequest, user: dict = Depends(require_write)) -> dict:
    allowed_roots = get_allowed_roots(user)
    src = resolve_safe_path(payload.source_path, allowed_roots)
    dst = resolve_safe_path(payload.destination_path, allowed_roots)
    if not src.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ruta origen no encontrada")
    with get_db() as conn:
        cur = conn.execute(
            """
            INSERT INTO backup_jobs (name, source_path, destination_path, schedule, enabled, owner_id, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                payload.name.strip(),
                str(src),
                str(dst),
                payload.schedule,
                1 if payload.enabled else 0,
                user.get("id"),
                utc_now_iso(),
            ),
        )
        job_id = int(cur.lastrowid)
        row = conn.execute("SELECT * FROM backup_jobs WHERE id = ?", (job_id,)).fetchone()
    return {"ok": True, "job": dict(row)}


@router.post("/api/backups/{job_id}/run")
def run_backup_now(job_id: int, user: dict = Depends(require_write)) -> dict:
    with get_db() as conn:
        row = conn.execute("SELECT * FROM backup_jobs WHERE id = ?", (job_id,)).fetchone()
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tarea de backup no encontrada")
    job = dict(row)
    if user.get("role") != "admin" and job.get("owner_id") != user.get("id"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="No tienes permisos sobre esta tarea de backup")
    try:
        dest = _run_backup_job(job)
        status_txt = f"ok:{dest}"
    except Exception as exc:
        status_txt = f"error:{exc}"
        with get_db() as conn:
            conn.execute(
                "UPDATE backup_jobs SET last_run_at = ?, last_status = ? WHERE id = ?",
                (utc_now_iso(), status_txt, job_id),
            )
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    with get_db() as conn:
        conn.execute(
            "UPDATE backup_jobs SET last_run_at = ?, last_status = ? WHERE id = ?",
            (utc_now_iso(), status_txt, job_id),
        )
    if _get_setting("backup_alert", "1") == "1":
        send_webhook_notification("Backup completado", f"{job['name']} -> {dest}")
    return {"ok": True, "destination": dest}


@router.delete("/api/backups/{job_id}")
def delete_backup(job_id: int, user: dict = Depends(require_write)) -> dict:
    with get_db() as conn:
        row = conn.execute("SELECT owner_id FROM backup_jobs WHERE id = ?", (job_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tarea no encontrada")
        if user.get("role") != "admin" and row["owner_id"] != user.get("id"):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="No tienes permisos sobre esta tarea de backup")
        conn.execute("DELETE FROM backup_jobs WHERE id = ?", (job_id,))
    return {"ok": True}


@router.get("/api/notifications/settings")
def get_notification_settings(_user: dict = Depends(require_auth)) -> dict:
    return {
        "webhook_url": _get_setting("webhook_url", ""),
        "low_disk_alert": _get_setting("low_disk_alert", "1") == "1",
        "backup_alert": _get_setting("backup_alert", "1") == "1",
    }


@router.put("/api/notifications/settings")
def save_notification_settings(payload: NotificationSettingsRequest, _user: dict = Depends(require_write)) -> dict:
    url = payload.webhook_url.strip()
    if url:
        validate_outbound_url(url)
    _set_setting("webhook_url", url)
    _set_setting("low_disk_alert", "1" if payload.low_disk_alert else "0")
    _set_setting("backup_alert", "1" if payload.backup_alert else "0")
    return {"ok": True}


@router.post("/api/notifications/test")
def test_notification(_user: dict = Depends(require_write)) -> dict:
    ok = send_webhook_notification("Kova — Prueba", "Las notificaciones webhook funcionan correctamente.")
    if not ok:
        raise HTTPException(status_code=400, detail="No se pudo enviar la notificación. Verifica la URL del webhook.")
    return {"ok": True}

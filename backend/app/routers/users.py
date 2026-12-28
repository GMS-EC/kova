from __future__ import annotations

import csv
import io
import json
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from ..config import get_settings
from ..database import get_db, log_audit, rows_to_dicts, utc_now_iso
from ..security import hash_password, require_auth

router = APIRouter(tags=["users-audit"])


def _require_admin(user: dict = Depends(require_auth)) -> dict:
    settings = get_settings()
    if not settings.auth_enabled:
        return user
    with get_db() as conn:
        row = conn.execute("SELECT role FROM users WHERE id = ?", (user["id"],)).fetchone()
    if row is None or row["role"] != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Solo los administradores pueden realizar esta acción",
        )
    return user


class UserCreateRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=64)
    password: str = Field(..., min_length=4, max_length=256)
    role: Literal["admin", "editor", "viewer"] = "editor"
    home_root: str | None = None
    allowed_paths: list[str] = Field(default_factory=list)
    allowed_nodes: list[int] = Field(default_factory=list)
    is_active: bool = True


class UserUpdateRequest(BaseModel):
    role: Literal["admin", "editor", "viewer"] | None = None
    home_root: str | None = None
    allowed_paths: list[str] | None = None
    allowed_nodes: list[int] | None = None
    is_active: bool | None = None
    password: str | None = Field(default=None, min_length=4, max_length=256)


def _normalize_node_ids(values: list[int]) -> list[int]:
    seen: set[int] = set()
    result: list[int] = []
    for v in values:
        num = int(v)
        if num > 0 and num not in seen:
            seen.add(num)
            result.append(num)
    return result


def _serialize_user(row: dict) -> dict:
    raw_paths = row.get("allowed_paths")
    parsed_paths: list[str] = []
    if raw_paths:
        try:
            loaded = json.loads(raw_paths)
            if isinstance(loaded, list):
                parsed_paths = [str(p) for p in loaded if p]
        except (ValueError, TypeError):
            parsed_paths = []
    raw_nodes = row.get("allowed_nodes")
    parsed_nodes: list[int] = []
    if raw_nodes:
        try:
            loaded_nodes = json.loads(raw_nodes)
            if isinstance(loaded_nodes, list):
                parsed_nodes = _normalize_node_ids(loaded_nodes)
        except (ValueError, TypeError):
            parsed_nodes = []
    return {
        "id": int(row["id"]),
        "username": row["username"],
        "role": row.get("role") or "admin",
        "home_root": row.get("home_root"),
        "allowed_paths": parsed_paths,
        "allowed_nodes": parsed_nodes,
        "is_active": bool(row.get("is_active", 1)),
        "totp_enabled": bool(row.get("totp_enabled", 0)),
        "passkey_count": int(row.get("passkey_count") or 0),
        "created_at": row.get("created_at"),
    }


@router.get("/api/users")
def list_users(_admin: dict = Depends(_require_admin)) -> dict:
    with get_db() as conn:
        rows = conn.execute(
            """
            SELECT u.id, u.username, u.role, u.home_root, u.allowed_paths, u.allowed_nodes,
                   u.is_active, u.totp_enabled, u.created_at,
                   (SELECT COUNT(*) FROM passkeys p WHERE p.user_id = u.id) AS passkey_count
            FROM users u
            ORDER BY u.id ASC
            """
        ).fetchall()
    return {"users": [_serialize_user(r) for r in rows_to_dicts(rows)]}


@router.post("/api/users")
def create_user(payload: UserCreateRequest, request: Request, admin: dict = Depends(_require_admin)) -> dict:
    username = payload.username.strip()
    if not username:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Nombre de usuario inválido")

    pw_hash = hash_password(payload.password)
    allowed_json = json.dumps(payload.allowed_paths)
    allowed_nodes_json = json.dumps(_normalize_node_ids(payload.allowed_nodes))
    home_root = payload.home_root or (payload.allowed_paths[0] if payload.allowed_paths else None)

    with get_db() as conn:
        existing = conn.execute("SELECT id FROM users WHERE username = ?", (username,)).fetchone()
        if existing:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="El usuario ya existe")
        cursor = conn.execute(
            """
            INSERT INTO users (username, password_hash, role, home_root, allowed_paths, allowed_nodes, is_active, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (username, pw_hash, payload.role, home_root, allowed_json, allowed_nodes_json, 1 if payload.is_active else 0, utc_now_iso()),
        )
        new_id = int(cursor.lastrowid)
        row = conn.execute(
            "SELECT id, username, role, home_root, allowed_paths, allowed_nodes, is_active, totp_enabled, created_at FROM users WHERE id = ?",
            (new_id,),
        ).fetchone()

    log_audit(
        "user_create",
        user_id=admin.get("id"),
        username=admin.get("username"),
        ip=request.client.host if request.client else None,
        details=f"created {username} ({payload.role})",
    )
    return {"ok": True, "user": _serialize_user(dict(row))}


@router.put("/api/users/{user_id}")
def update_user(user_id: int, payload: UserUpdateRequest, request: Request, admin: dict = Depends(_require_admin)) -> dict:
    with get_db() as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Usuario no encontrado")

        fields: list[str] = []
        params: list = []
        if payload.role is not None:
            fields.append("role = ?")
            params.append(payload.role)
        if payload.home_root is not None:
            fields.append("home_root = ?")
            params.append(payload.home_root)
        if payload.allowed_paths is not None:
            fields.append("allowed_paths = ?")
            params.append(json.dumps(payload.allowed_paths))
            if payload.home_root is None and payload.allowed_paths:
                fields.append("home_root = ?")
                params.append(payload.allowed_paths[0])
        if payload.allowed_nodes is not None:
            fields.append("allowed_nodes = ?")
            params.append(json.dumps(_normalize_node_ids(payload.allowed_nodes)))
        if payload.is_active is not None:
            fields.append("is_active = ?")
            params.append(1 if payload.is_active else 0)
        if payload.password is not None:
            fields.append("password_hash = ?")
            params.append(hash_password(payload.password))
        if payload.password is not None or payload.is_active is False:
            fields.append("token_version = token_version + 1")

        if fields:
            params.append(user_id)
            conn.execute(f"UPDATE users SET {', '.join(fields)} WHERE id = ?", params)

        updated = conn.execute(
            """
            SELECT u.id, u.username, u.role, u.home_root, u.allowed_paths, u.allowed_nodes,
                   u.is_active, u.totp_enabled, u.created_at,
                   (SELECT COUNT(*) FROM passkeys p WHERE p.user_id = u.id) AS passkey_count
            FROM users u WHERE u.id = ?
            """,
            (user_id,),
        ).fetchone()

    details = f"updated user_id={user_id}" + (" (password reset)" if payload.password is not None else "")
    log_audit(
        "user_update",
        user_id=admin.get("id"),
        username=admin.get("username"),
        ip=request.client.host if request.client else None,
        details=details,
    )
    return {"ok": True, "user": _serialize_user(dict(updated))}


@router.post("/api/users/{user_id}/reset-2fa")
def admin_reset_user_2fa(
    user_id: int,
    request: Request,
    admin: dict = Depends(_require_admin),
) -> dict:
    with get_db() as conn:
        row = conn.execute("SELECT id, username FROM users WHERE id = ?", (user_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Usuario no encontrado")
        conn.execute("UPDATE users SET totp_enabled = 0, totp_secret = NULL WHERE id = ?", (user_id,))
        conn.execute("DELETE FROM recovery_codes WHERE user_id = ?", (user_id,))

    log_audit(
        "admin_reset_2fa",
        user_id=admin.get("id"),
        username=admin.get("username"),
        ip=request.client.host if request.client else None,
        details=f"reset 2FA for {row['username']} (id={user_id})",
    )
    return {"ok": True}


@router.delete("/api/users/{user_id}/passkeys")
def admin_delete_user_passkeys(
    user_id: int,
    request: Request,
    admin: dict = Depends(_require_admin),
) -> dict:
    with get_db() as conn:
        row = conn.execute("SELECT id, username FROM users WHERE id = ?", (user_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Usuario no encontrado")
        cur = conn.execute("DELETE FROM passkeys WHERE user_id = ?", (user_id,))
        removed = cur.rowcount

    log_audit(
        "admin_reset_passkeys",
        user_id=admin.get("id"),
        username=admin.get("username"),
        ip=request.client.host if request.client else None,
        details=f"removed {removed} passkey(s) for {row['username']} (id={user_id})",
    )
    return {"ok": True, "removed": removed}


@router.delete("/api/users/{user_id}")
def delete_user(user_id: int, request: Request, admin: dict = Depends(_require_admin)) -> dict:
    if admin.get("id") == user_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No puedes eliminar tu propio usuario")
    with get_db() as conn:
        target = conn.execute("SELECT role, is_active FROM users WHERE id = ?", (user_id,)).fetchone()
        if target is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Usuario no encontrado")
        if (target["role"] or "admin") == "admin" and target["is_active"]:
            admin_count = conn.execute(
                "SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND is_active = 1"
            ).fetchone()["cnt"]
            if admin_count <= 1:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="No puedes eliminar el último administrador activo",
                )
        conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
    log_audit(
        "user_delete",
        user_id=admin.get("id"),
        username=admin.get("username"),
        ip=request.client.host if request.client else None,
        details=f"deleted user_id={user_id}",
    )
    return {"ok": True}


@router.get("/api/audit")
def list_audit_logs(
    action: str | None = Query(default=None),
    q: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=1000),
    _admin: dict = Depends(_require_admin),
) -> dict:
    where: list[str] = []
    params: list = []
    if action and action.strip():
        where.append("action = ?")
        params.append(action.strip())
    if q and q.strip():
        needle = f"%{q.strip()}%"
        where.append("(username LIKE ? OR target_path LIKE ? OR details LIKE ? OR ip LIKE ?)")
        params.extend([needle, needle, needle, needle])

    sql = "SELECT id, timestamp, user_id, username, ip, action, target_path, details FROM audit_logs"
    if where:
        sql += " WHERE " + " AND ".join(where)
    sql += " ORDER BY id DESC LIMIT ?"
    params.append(limit)

    with get_db() as conn:
        rows = conn.execute(sql, params).fetchall()
    return {"logs": rows_to_dicts(rows)}


def _csv_safe_cell(value: object) -> object:
    if isinstance(value, str) and value and value[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + value
    return value


@router.get("/api/audit/export")
def export_audit_csv(_admin: dict = Depends(_require_admin)) -> StreamingResponse:
    with get_db() as conn:
        rows = conn.execute(
            "SELECT id, timestamp, username, ip, action, target_path, details FROM audit_logs ORDER BY id DESC"
        ).fetchall()

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["id", "timestamp", "username", "ip", "action", "target_path", "details"])
    for r in rows:
        writer.writerow([
            r["id"],
            _csv_safe_cell(r["timestamp"]),
            _csv_safe_cell(r["username"]),
            _csv_safe_cell(r["ip"]),
            _csv_safe_cell(r["action"]),
            _csv_safe_cell(r["target_path"]),
            _csv_safe_cell(r["details"]),
        ])
    buf.seek(0)

    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="kova_audit.csv"'},
    )

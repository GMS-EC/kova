from __future__ import annotations

from threading import Lock

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field

from ..config import get_settings
from ..database import get_db, log_audit, utc_now_iso
from ..security import (
    check_login_rate_limit,
    clear_login_failures,
    create_access_token,
    get_current_user_optional,
    hash_password,
    record_login_failure,
    require_auth,
    verify_password,
)
from ..totp import build_otpauth_uri, generate_recovery_codes, generate_totp_secret, verify_totp_code

router = APIRouter(prefix="/api/auth", tags=["auth"])
_SETUP_LOCK = Lock()


class AuthCredentials(BaseModel):
    username: str = Field(..., min_length=1, max_length=64)
    password: str = Field(..., min_length=4, max_length=256)
    totp_code: str | None = Field(default=None, max_length=16)


class TotpVerifyRequest(BaseModel):
    code: str = Field(..., min_length=6, max_length=16)


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(..., min_length=1, max_length=256)
    new_password: str = Field(..., min_length=4, max_length=256)


def _set_session_cookie(response: Response, token: str) -> None:
    settings = get_settings()
    response.set_cookie(
        key=settings.cookie_name,
        value=token,
        max_age=settings.session_hours * 3600,
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure,
        path="/",
    )


def _user_count() -> int:
    with get_db() as conn:
        row = conn.execute("SELECT COUNT(*) AS cnt FROM users").fetchone()
        return int(row["cnt"]) if row else 0


@router.get("/status")
def auth_status(request: Request) -> dict:
    settings = get_settings()
    setup_required = settings.auth_enabled and _user_count() == 0
    user = get_current_user_optional(request)
    return {
        "auth_enabled": settings.auth_enabled,
        "setup_required": setup_required,
        "authenticated": user is not None,
        "user": user,
    }


@router.post("/setup")
def setup_admin(payload: AuthCredentials, request: Request, response: Response) -> dict:
    settings = get_settings()
    if not settings.auth_enabled:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="La autenticación está deshabilitada en la configuración",
        )

    username = payload.username.strip()
    if not username:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El nombre de usuario no puede estar vacío",
        )

    pw_hash = hash_password(payload.password)
    with _SETUP_LOCK:
        with get_db() as conn:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT COUNT(*) AS cnt FROM users").fetchone()
            if row and int(row["cnt"]) > 0:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="La cuenta de administrador ya fue configurada",
                )
            cursor = conn.execute(
                "INSERT INTO users (username, password_hash, created_at) VALUES (?, ?, ?)",
                (username, pw_hash, utc_now_iso()),
            )
            user_id = int(cursor.lastrowid)

    token = create_access_token(username, user_id)
    _set_session_cookie(response, token)
    log_audit(
        "setup",
        user_id=user_id,
        username=username,
        ip=request.client.host if request.client else None,
    )
    return {"ok": True, "user": {"id": user_id, "username": username, "role": "admin", "totp_enabled": False}}


@router.post("/login")
def login(payload: AuthCredentials, request: Request, response: Response) -> dict:
    settings = get_settings()
    if not settings.auth_enabled:
        return {"ok": True, "user": {"id": 0, "username": "local"}}

    client_ip = request.client.host if request.client else "unknown"
    check_login_rate_limit(client_ip)

    username = payload.username.strip()
    with get_db() as conn:
        row = conn.execute(
            "SELECT id, username, password_hash, role, is_active, totp_secret, totp_enabled, token_version FROM users WHERE username = ?",
            (username,),
        ).fetchone()

    if row is None or not row["is_active"] or not verify_password(payload.password, row["password_hash"]):
        record_login_failure(client_ip)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Usuario o contraseña incorrectos",
        )

    if row["totp_enabled"] and row["totp_secret"]:
        code = (payload.totp_code or "").strip()
        if not code:
            record_login_failure(client_ip)
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Se requiere código 2FA",
            )
        valid_totp = verify_totp_code(row["totp_secret"], code)
        if not valid_totp:
            matched_recovery_id = None
            with get_db() as conn:
                rc_rows = conn.execute(
                    "SELECT id, code_hash FROM recovery_codes WHERE user_id = ? AND used = 0",
                    (row["id"],),
                ).fetchall()
            for rc in rc_rows:
                if verify_password(code.upper(), rc["code_hash"]):
                    matched_recovery_id = rc["id"]
                    break
            if matched_recovery_id is None:
                record_login_failure(client_ip)
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Código 2FA inválido",
                )
            with get_db() as conn:
                cur = conn.execute(
                    "UPDATE recovery_codes SET used = 1 WHERE id = ? AND used = 0",
                    (matched_recovery_id,),
                )
                if cur.rowcount == 0:
                    record_login_failure(client_ip)
                    raise HTTPException(
                        status_code=status.HTTP_401_UNAUTHORIZED,
                        detail="Código 2FA inválido",
                    )

    clear_login_failures(client_ip)
    token_ver = int(row["token_version"] or 0) if "token_version" in row.keys() else 0
    token = create_access_token(row["username"], int(row["id"]), token_ver)
    _set_session_cookie(response, token)
    log_audit(
        "login",
        user_id=int(row["id"]),
        username=row["username"],
        ip=client_ip,
    )
    return {
        "ok": True,
        "user": {
            "id": int(row["id"]),
            "username": row["username"],
            "role": row["role"] or "admin",
            "totp_enabled": bool(row["totp_enabled"]),
        },
    }


@router.post("/logout")
def logout(request: Request, response: Response) -> dict:
    settings = get_settings()
    user = get_current_user_optional(request)
    if user:
        uid = int(user.get("id") or 0)
        if uid > 0:
            with get_db() as conn:
                conn.execute(
                    "UPDATE users SET token_version = token_version + 1 WHERE id = ?",
                    (uid,),
                )
        log_audit(
            "logout",
            user_id=user.get("id"),
            username=user.get("username"),
            ip=request.client.host if request.client else None,
        )
    response.delete_cookie(key=settings.cookie_name, path="/")
    return {"ok": True}


@router.get("/me")
def me(user: dict = Depends(require_auth)) -> dict:
    return {"user": user}


@router.post("/2fa/setup")
def setup_2fa(user: dict = Depends(require_auth)) -> dict:
    settings = get_settings()
    if not settings.auth_enabled:
        raise HTTPException(status_code=400, detail="Autenticación deshabilitada")
    secret = generate_totp_secret()
    with get_db() as conn:
        conn.execute("UPDATE users SET totp_secret = ?, totp_enabled = 0 WHERE id = ?", (secret, user["id"]))
    return {
        "secret": secret,
        "otpauth_uri": build_otpauth_uri(secret, user["username"], issuer=settings.app_name),
    }


@router.post("/2fa/enable")
def enable_2fa(payload: TotpVerifyRequest, user: dict = Depends(require_auth)) -> dict:
    with get_db() as conn:
        row = conn.execute("SELECT totp_secret FROM users WHERE id = ?", (user["id"],)).fetchone()
    if not row or not row["totp_secret"]:
        raise HTTPException(status_code=400, detail="Primero inicia la configuración 2FA")
    if not verify_totp_code(row["totp_secret"], payload.code):
        raise HTTPException(status_code=400, detail="Código TOTP incorrecto")

    codes = generate_recovery_codes(8)
    with get_db() as conn:
        conn.execute("UPDATE users SET totp_enabled = 1 WHERE id = ?", (user["id"],))
        conn.execute("DELETE FROM recovery_codes WHERE user_id = ?", (user["id"],))
        for code in codes:
            conn.execute(
                "INSERT INTO recovery_codes (user_id, code_hash, used, created_at) VALUES (?, ?, 0, ?)",
                (user["id"], hash_password(code), utc_now_iso()),
            )
    log_audit("2fa_enable", user_id=user["id"], username=user["username"])
    return {"ok": True, "recovery_codes": codes}


@router.post("/2fa/disable")
def disable_2fa(user: dict = Depends(require_auth)) -> dict:
    with get_db() as conn:
        conn.execute("UPDATE users SET totp_secret = NULL, totp_enabled = 0 WHERE id = ?", (user["id"],))
        conn.execute("DELETE FROM recovery_codes WHERE user_id = ?", (user["id"],))
    log_audit("2fa_disable", user_id=user["id"], username=user["username"])
    return {"ok": True}


@router.post("/change-password")
def change_password(
    payload: ChangePasswordRequest,
    response: Response,
    user: dict = Depends(require_auth),
) -> dict:
    settings = get_settings()
    if not settings.auth_enabled:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="La autenticación está deshabilitada",
        )

    with get_db() as conn:
        row = conn.execute(
            "SELECT id, password_hash FROM users WHERE id = ?",
            (user["id"],),
        ).fetchone()
        if row is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Usuario no encontrado",
            )
        if not verify_password(payload.current_password, row["password_hash"]):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="La contraseña actual es incorrecta",
            )
        new_hash = hash_password(payload.new_password)
        conn.execute(
            "UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?",
            (new_hash, user["id"]),
        )
        new_tv = conn.execute(
            "SELECT token_version FROM users WHERE id = ?",
            (user["id"],),
        ).fetchone()["token_version"]
    new_token = create_access_token(user["username"], int(user["id"]), int(new_tv or 0))
    _set_session_cookie(response, new_token)
    return {"ok": True, "message": "Contraseña actualizada correctamente"}

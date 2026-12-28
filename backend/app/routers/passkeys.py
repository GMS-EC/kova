from __future__ import annotations

import base64
import json
import secrets
import threading
import time
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field

from ..config import get_settings
from ..database import get_db, log_audit, utc_now_iso
from ..security import (
    check_login_rate_limit,
    clear_login_failures,
    create_access_token,
    create_elevation_token,
    create_user_session,
    record_login_failure,
    require_admin,
    require_auth,
)

router = APIRouter(prefix="/api/auth/passkeys", tags=["passkeys"])

_CHALLENGE_TTL_SECONDS = 300.0
_CHALLENGES: dict[str, dict] = {}
_CHALLENGE_LOCK = threading.Lock()


def _b64u_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64u_decode(data: str) -> bytes:
    pad = "=" * ((4 - len(data) % 4) % 4)
    return base64.urlsafe_b64decode(data + pad)


def _prune_challenges() -> None:
    now = time.monotonic()
    expired = [k for k, v in _CHALLENGES.items() if v["expires_at"] < now]
    for k in expired:
        _CHALLENGES.pop(k, None)


def _store_challenge(
    challenge: bytes,
    user_id: int | None,
    rp_id: str,
    origin: str,
    purpose: str = "auth",
) -> str:
    cid = secrets.token_urlsafe(24)
    with _CHALLENGE_LOCK:
        _prune_challenges()
        _CHALLENGES[cid] = {
            "challenge": challenge,
            "user_id": user_id,
            "rp_id": rp_id,
            "origin": origin,
            "purpose": purpose,
            "expires_at": time.monotonic() + _CHALLENGE_TTL_SECONDS,
        }
    return cid


def _pop_challenge(cid: str) -> dict:
    with _CHALLENGE_LOCK:
        _prune_challenges()
        entry = _CHALLENGES.pop(cid, None)
    if entry is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El reto de Passkey expiró o no es válido. Inténtalo de nuevo.",
        )
    return entry


def _resolve_rp_and_origin(request: Request) -> tuple[str, str]:
    settings = get_settings()
    origin_hdr = (request.headers.get("origin") or "").strip().rstrip("/")

    allowed_origins: list[tuple[str, str]] = []
    raw_urls = settings.public_urls or ([settings.public_url] if settings.public_url else [])
    for raw in raw_urls:
        p = urlparse(raw)
        if p.scheme and p.netloc and p.hostname:
            allowed_origins.append((p.hostname, f"{p.scheme}://{p.netloc}".lower()))

    if allowed_origins:
        if origin_hdr:
            origin_low = origin_hdr.lower()
            for host, norm in allowed_origins:
                if origin_low == norm:
                    return host, origin_hdr
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Origen no permitido para Passkeys",
            )
        first_host, first_origin = allowed_origins[0]
        return first_host, first_origin

    req_host = (request.headers.get("host") or "localhost").strip()
    if origin_hdr:
        parsed = urlparse(origin_hdr)
        if not parsed.hostname or (parsed.netloc or "").lower() != req_host.lower():
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Origen no permitido para Passkeys",
            )
        return parsed.hostname, origin_hdr

    scheme = request.url.scheme or "http"
    hostname = req_host.split(":")[0] or "localhost"
    return hostname, f"{scheme}://{req_host}"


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


def _set_elevation_cookie(response: Response, token: str) -> None:
    settings = get_settings()
    response.set_cookie(
        key=settings.elevation_cookie_name,
        value=token,
        max_age=settings.elevation_ttl_minutes * 60,
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure,
        path="/",
    )


def _import_webauthn():
    try:
        import webauthn
        from webauthn.helpers import options_to_json
        from webauthn.helpers.structs import (
            AuthenticatorSelectionCriteria,
            PublicKeyCredentialDescriptor,
            ResidentKeyRequirement,
            UserVerificationRequirement,
        )
        return (
            webauthn,
            options_to_json,
            AuthenticatorSelectionCriteria,
            PublicKeyCredentialDescriptor,
            ResidentKeyRequirement,
            UserVerificationRequirement,
        )
    except ImportError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Soporte de Passkeys no disponible (falta la librería webauthn)",
        ) from exc


class PasskeyRegisterOptionsRequest(BaseModel):
    name: str = Field(default="Passkey", min_length=1, max_length=80)


class PasskeyRegisterVerifyRequest(BaseModel):
    challenge_id: str
    name: str = Field(default="Passkey", min_length=1, max_length=80)
    credential: dict


class PasskeyLoginOptionsRequest(BaseModel):
    username: str | None = None


class PasskeyLoginVerifyRequest(BaseModel):
    challenge_id: str
    credential: dict


@router.get("")
def list_my_passkeys(user: dict = Depends(require_auth)) -> dict:
    with get_db() as conn:
        rows = conn.execute(
            """
            SELECT id, name, created_at, last_used_at
            FROM passkeys
            WHERE user_id = ?
            ORDER BY id DESC
            """,
            (user["id"],),
        ).fetchall()
    return {"passkeys": [dict(r) for r in rows]}


@router.post("/register/options")
def register_options(
    payload: PasskeyRegisterOptionsRequest,
    request: Request,
    user: dict = Depends(require_auth),
) -> dict:
    settings = get_settings()
    if not settings.auth_enabled or not user.get("id"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="La autenticación debe estar activa")

    (
        webauthn,
        options_to_json,
        AuthenticatorSelectionCriteria,
        PublicKeyCredentialDescriptor,
        ResidentKeyRequirement,
        UserVerificationRequirement,
    ) = _import_webauthn()

    rp_id, origin = _resolve_rp_and_origin(request)
    with get_db() as conn:
        existing_rows = conn.execute(
            "SELECT credential_id FROM passkeys WHERE user_id = ?",
            (user["id"],),
        ).fetchall()

    exclude_credentials = [
        PublicKeyCredentialDescriptor(id=_b64u_decode(r["credential_id"]))
        for r in existing_rows
    ]

    opts = webauthn.generate_registration_options(
        rp_id=rp_id,
        rp_name=settings.app_name,
        user_id=str(user["id"]).encode("utf-8"),
        user_name=user["username"],
        user_display_name=user["username"],
        exclude_credentials=exclude_credentials,
        authenticator_selection=AuthenticatorSelectionCriteria(
            resident_key=ResidentKeyRequirement.PREFERRED,
            user_verification=UserVerificationRequirement.REQUIRED,
        ),
    )
    challenge_id = _store_challenge(opts.challenge, int(user["id"]), rp_id, origin)
    return {
        "challenge_id": challenge_id,
        "name": payload.name.strip() or "Passkey",
        "options": json.loads(options_to_json(opts)),
    }


@router.post("/register/verify")
def register_verify(
    payload: PasskeyRegisterVerifyRequest,
    request: Request,
    user: dict = Depends(require_auth),
) -> dict:
    webauthn, *_ = _import_webauthn()
    stored = _pop_challenge(payload.challenge_id)
    if stored["user_id"] != user.get("id"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="El reto no pertenece al usuario actual")

    try:
        verified = webauthn.verify_registration_response(
            credential=payload.credential,
            expected_challenge=stored["challenge"],
            expected_origin=stored["origin"],
            expected_rp_id=stored["rp_id"],
            require_user_verification=True,
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"No se pudo verificar el Passkey: {exc}",
        ) from exc

    cred_id = _b64u_encode(verified.credential_id)
    pub_key = _b64u_encode(verified.credential_public_key)
    transports_raw = (payload.credential.get("response") or {}).get("transports") or []
    transports_json = json.dumps(transports_raw) if isinstance(transports_raw, list) else "[]"
    clean_name = payload.name.strip() or "Passkey"
    now = utc_now_iso()

    with get_db() as conn:
        dup = conn.execute("SELECT id FROM passkeys WHERE credential_id = ?", (cred_id,)).fetchone()
        if dup:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Este Passkey ya está registrado")
        cur = conn.execute(
            """
            INSERT INTO passkeys (user_id, credential_id, public_key, sign_count, name, transports, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (int(user["id"]), cred_id, pub_key, int(verified.sign_count), clean_name, transports_json, now),
        )
        new_id = int(cur.lastrowid)

    log_audit(
        "passkey_register",
        user_id=user.get("id"),
        username=user.get("username"),
        ip=request.client.host if request.client else None,
        details=f"name={clean_name}",
    )
    return {
        "ok": True,
        "passkey": {
            "id": new_id,
            "name": clean_name,
            "created_at": now,
            "last_used_at": None,
        },
    }


@router.delete("/{passkey_id}")
def delete_my_passkey(
    passkey_id: int,
    request: Request,
    user: dict = Depends(require_auth),
) -> dict:
    with get_db() as conn:
        cur = conn.execute(
            "DELETE FROM passkeys WHERE id = ? AND user_id = ?",
            (passkey_id, int(user["id"])),
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Passkey no encontrado")

    log_audit(
        "passkey_delete",
        user_id=user.get("id"),
        username=user.get("username"),
        ip=request.client.host if request.client else None,
        details=f"id={passkey_id}",
    )
    return {"ok": True}


@router.post("/login/options")
def login_options(payload: PasskeyLoginOptionsRequest, request: Request) -> dict:
    settings = get_settings()
    if not settings.auth_enabled:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="La autenticación está deshabilitada")

    (
        webauthn,
        options_to_json,
        _AuthenticatorSelectionCriteria,
        PublicKeyCredentialDescriptor,
        _ResidentKeyRequirement,
        UserVerificationRequirement,
    ) = _import_webauthn()

    rp_id, origin = _resolve_rp_and_origin(request)
    allow_credentials = None
    target_user_id: int | None = None

    username = (payload.username or "").strip()
    if username:
        with get_db() as conn:
            u_row = conn.execute("SELECT id FROM users WHERE username = ?", (username,)).fetchone()
            if u_row:
                target_user_id = int(u_row["id"])
                p_rows = conn.execute(
                    "SELECT credential_id FROM passkeys WHERE user_id = ?",
                    (target_user_id,),
                ).fetchall()
                if p_rows:
                    allow_credentials = [
                        PublicKeyCredentialDescriptor(id=_b64u_decode(r["credential_id"]))
                        for r in p_rows
                    ]

    opts = webauthn.generate_authentication_options(
        rp_id=rp_id,
        allow_credentials=allow_credentials,
        user_verification=UserVerificationRequirement.REQUIRED,
    )
    challenge_id = _store_challenge(opts.challenge, target_user_id, rp_id, origin)
    return {
        "challenge_id": challenge_id,
        "options": json.loads(options_to_json(opts)),
    }


@router.post("/login/verify")
def login_verify(payload: PasskeyLoginVerifyRequest, request: Request, response: Response) -> dict:
    client_ip = request.client.host if request.client else "unknown"
    check_login_rate_limit(f"passkey:{client_ip}")

    webauthn, *_ = _import_webauthn()
    stored = _pop_challenge(payload.challenge_id)

    raw_id = payload.credential.get("id") or payload.credential.get("rawId") or ""
    if not raw_id:
        record_login_failure(f"passkey:{client_ip}")
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Credencial de Passkey incompleta")

    with get_db() as conn:
        pk_row = conn.execute(
            """
            SELECT p.id, p.user_id, p.credential_id, p.public_key, p.sign_count,
                   u.username, u.role, u.is_active, u.token_version
            FROM passkeys p
            JOIN users u ON u.id = p.user_id
            WHERE p.credential_id = ?
            """,
            (str(raw_id),),
        ).fetchone()

    if pk_row is None:
        record_login_failure(f"passkey:{client_ip}")
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Passkey no reconocido")
    if not pk_row["is_active"]:
        record_login_failure(f"passkey:{client_ip}")
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Usuario desactivado")
    if stored.get("user_id") is not None and int(stored["user_id"]) != int(pk_row["user_id"]):
        record_login_failure(f"passkey:{client_ip}")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="La credencial no corresponde al usuario solicitado",
        )

    try:
        verified = webauthn.verify_authentication_response(
            credential=payload.credential,
            expected_challenge=stored["challenge"],
            expected_origin=stored["origin"],
            expected_rp_id=stored["rp_id"],
            credential_public_key=_b64u_decode(pk_row["public_key"]),
            credential_current_sign_count=int(pk_row["sign_count"]),
            require_user_verification=True,
        )
    except Exception as exc:
        record_login_failure(f"passkey:{client_ip}")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Firma de Passkey inválida: {exc}",
        ) from exc

    clear_login_failures(f"passkey:{client_ip}")
    with get_db() as conn:
        conn.execute(
            "UPDATE passkeys SET sign_count = ?, last_used_at = ? WHERE id = ?",
            (int(verified.new_sign_count), utc_now_iso(), int(pk_row["id"])),
        )

    sid = create_user_session(int(pk_row["user_id"]), request)
    token = create_access_token(
        pk_row["username"],
        int(pk_row["user_id"]),
        int(pk_row["token_version"] or 0),
        session_id=sid,
    )
    _set_session_cookie(response, token)
    log_audit(
        "login_passkey",
        user_id=int(pk_row["user_id"]),
        username=pk_row["username"],
        ip=request.client.host if request.client else None,
        details=f"passkey_id={pk_row['id']}",
    )
    return {
        "ok": True,
        "user": {
            "id": int(pk_row["user_id"]),
            "username": pk_row["username"],
            "role": pk_row["role"] or "admin",
        },
    }


@router.post("/elevate/options")
def elevate_options(request: Request, admin: dict = Depends(require_admin)) -> dict:
    (
        webauthn,
        options_to_json,
        _sel,
        PublicKeyCredentialDescriptor,
        _res,
        UserVerificationRequirement,
    ) = _import_webauthn()
    rp_id, origin = _resolve_rp_and_origin(request)
    with get_db() as conn:
        rows = conn.execute(
            "SELECT credential_id FROM passkeys WHERE user_id = ?",
            (int(admin["id"]),),
        ).fetchall()
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No tienes Passkeys registrados",
        )
    allow_credentials = [
        PublicKeyCredentialDescriptor(id=_b64u_decode(r["credential_id"]))
        for r in rows
    ]
    opts = webauthn.generate_authentication_options(
        rp_id=rp_id,
        allow_credentials=allow_credentials,
        user_verification=UserVerificationRequirement.REQUIRED,
    )
    challenge_id = _store_challenge(opts.challenge, int(admin["id"]), rp_id, origin, purpose="elevate")
    return {
        "challenge_id": challenge_id,
        "options": json.loads(options_to_json(opts)),
    }


@router.post("/elevate/verify")
def elevate_verify(
    payload: PasskeyLoginVerifyRequest,
    request: Request,
    response: Response,
    admin: dict = Depends(require_admin),
) -> dict:
    client_ip = request.client.host if request.client else "unknown"
    check_login_rate_limit(f"elevate_pk:{client_ip}")

    webauthn, *_ = _import_webauthn()
    stored = _pop_challenge(payload.challenge_id)
    if stored.get("purpose") != "elevate" or stored.get("user_id") != int(admin["id"]):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="El reto de elevación no es válido",
        )

    raw_id = payload.credential.get("id") or payload.credential.get("rawId") or ""
    if not raw_id:
        record_login_failure(f"elevate_pk:{client_ip}")
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Credencial de Passkey incompleta")

    with get_db() as conn:
        pk_row = conn.execute(
            """
            SELECT p.id, p.user_id, p.credential_id, p.public_key, p.sign_count, u.token_version
            FROM passkeys p
            JOIN users u ON u.id = p.user_id
            WHERE p.credential_id = ? AND p.user_id = ?
            """,
            (str(raw_id), int(admin["id"])),
        ).fetchone()
    if pk_row is None:
        record_login_failure(f"elevate_pk:{client_ip}")
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Passkey no reconocido")

    try:
        verified = webauthn.verify_authentication_response(
            credential=payload.credential,
            expected_challenge=stored["challenge"],
            expected_origin=stored["origin"],
            expected_rp_id=stored["rp_id"],
            credential_public_key=_b64u_decode(pk_row["public_key"]),
            credential_current_sign_count=int(pk_row["sign_count"]),
            require_user_verification=True,
        )
    except Exception as exc:
        record_login_failure(f"elevate_pk:{client_ip}")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Firma de Passkey inválida: {exc}",
        ) from exc

    clear_login_failures(f"elevate_pk:{client_ip}")
    with get_db() as conn:
        conn.execute(
            "UPDATE passkeys SET sign_count = ?, last_used_at = ? WHERE id = ?",
            (int(verified.new_sign_count), utc_now_iso(), int(pk_row["id"])),
        )

    settings = get_settings()
    token, exp_ts = create_elevation_token(int(admin["id"]), int(pk_row["token_version"] or 0))
    _set_elevation_cookie(response, token)
    log_audit(
        "elevate_passkey",
        user_id=int(admin["id"]),
        username=admin.get("username"),
        ip=client_ip,
        details=f"passkey_id={pk_row['id']} ({settings.elevation_ttl_minutes} min)",
    )
    return {
        "ok": True,
        "elevated": True,
        "elevated_until": exp_ts,
        "ttl_minutes": settings.elevation_ttl_minutes,
    }

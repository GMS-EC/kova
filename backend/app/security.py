from __future__ import annotations

import json
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from pathlib import Path
import secrets
from threading import Lock
import time
from urllib.parse import urlparse

import bcrypt
import jwt
from fastapi import Depends, HTTPException, Request, Response, WebSocket, status

from .config import get_settings
from .database import get_db
from .utils import get_system_mounts

_RATE_ATTEMPTS: dict[str, deque[float]] = defaultdict(deque)
_RATE_LOCK = Lock()
LOGIN_MAX_ATTEMPTS = 10
LOGIN_WINDOW_SECONDS = 300.0


def _parse_allowed_paths(raw: str | None) -> list[str]:
    if not raw:
        return []
    try:
        loaded = json.loads(raw)
        if isinstance(loaded, list):
            return [str(p).strip() for p in loaded if str(p).strip()]
    except (ValueError, TypeError):
        pass
    return []


def _parse_allowed_nodes(raw: str | None) -> list[int]:
    if not raw:
        return []
    try:
        loaded = json.loads(raw)
        if isinstance(loaded, list):
            seen: set[int] = set()
            result: list[int] = []
            for item in loaded:
                try:
                    num = int(item)
                except (ValueError, TypeError):
                    continue
                if num > 0 and num not in seen:
                    seen.add(num)
                    result.append(num)
            return result
    except (ValueError, TypeError):
        pass
    return []


def user_can_access_node(user: dict | None, node_id: int) -> bool:
    if user is None:
        return False
    if user.get("role") == "admin":
        return True
    allowed = user.get("allowed_nodes") or []
    return int(node_id) in allowed


def _load_user_record(user_id: int | None) -> dict | None:
    if user_id is None:
        return None
    with get_db() as conn:
        row = conn.execute(
            "SELECT id, username, role, home_root, allowed_paths, allowed_nodes, is_active, totp_enabled, token_version FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()
    if row is None or not row["is_active"]:
        return None
    return {
        "id": int(row["id"]),
        "username": row["username"],
        "role": row["role"] or "admin",
        "home_root": row["home_root"],
        "allowed_paths": _parse_allowed_paths(row["allowed_paths"]),
        "allowed_nodes": _parse_allowed_nodes(row["allowed_nodes"]),
        "totp_enabled": bool(row["totp_enabled"]),
        "token_version": int(row["token_version"] or 0),
    }


def create_user_session(user_id: int, request: Request | None = None) -> str:
    settings = get_settings()
    sid = secrets.token_urlsafe(24)
    now = datetime.now(timezone.utc)
    expires = now + timedelta(hours=settings.session_hours)
    ua = (request.headers.get("user-agent") or "")[:255] if request else ""
    ip = (request.client.host if (request and request.client) else "")[:64]
    now_iso = now.isoformat()
    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO user_sessions (id, user_id, user_agent, ip, created_at, last_seen_at, expires_at, revoked)
            VALUES (?, ?, ?, ?, ?, ?, ?, 0)
            """,
            (sid, int(user_id), ua, ip, now_iso, now_iso, expires.isoformat()),
        )
    return sid


def revoke_user_session(session_id: str, user_id: int) -> bool:
    with get_db() as conn:
        cur = conn.execute(
            "UPDATE user_sessions SET revoked = 1 WHERE id = ? AND user_id = ? AND revoked = 0",
            (session_id, int(user_id)),
        )
        return cur.rowcount > 0


def revoke_other_sessions(user_id: int, current_session_id: str | None) -> int:
    with get_db() as conn:
        if current_session_id:
            cur = conn.execute(
                "UPDATE user_sessions SET revoked = 1 WHERE user_id = ? AND id != ? AND revoked = 0",
                (int(user_id), current_session_id),
            )
        else:
            cur = conn.execute(
                "UPDATE user_sessions SET revoked = 1 WHERE user_id = ? AND revoked = 0",
                (int(user_id),),
            )
        return int(cur.rowcount)


def list_user_sessions(user_id: int, current_session_id: str | None = None) -> list[dict]:
    now_iso = datetime.now(timezone.utc).isoformat()
    with get_db() as conn:
        rows = conn.execute(
            """
            SELECT id, user_agent, ip, created_at, last_seen_at, expires_at
            FROM user_sessions
            WHERE user_id = ? AND revoked = 0 AND expires_at > ?
            ORDER BY last_seen_at DESC
            """,
            (int(user_id), now_iso),
        ).fetchall()
    return [
        {
            "id": r["id"],
            "user_agent": r["user_agent"] or "",
            "ip": r["ip"] or "",
            "created_at": r["created_at"],
            "last_seen_at": r["last_seen_at"],
            "expires_at": r["expires_at"],
            "is_current": bool(current_session_id and r["id"] == current_session_id),
        }
        for r in rows
    ]


def _load_and_verify_session_user(payload: dict) -> dict | None:
    user = _load_user_record(payload.get("uid"))
    if user is None:
        return None
    if int(payload.get("tv", 0)) != int(user.get("token_version", 0)):
        return None
    sid = payload.get("sid")
    if sid:
        now = datetime.now(timezone.utc)
        with get_db() as conn:
            s_row = conn.execute(
                "SELECT revoked, expires_at, last_seen_at FROM user_sessions WHERE id = ? AND user_id = ?",
                (str(sid), int(user["id"])),
            ).fetchone()
            if s_row is None or s_row["revoked"] or s_row["expires_at"] <= now.isoformat():
                return None
            try:
                last_dt = datetime.fromisoformat(s_row["last_seen_at"])
                should_touch = (now - last_dt).total_seconds() >= 60
            except ValueError:
                should_touch = True
            if should_touch:
                conn.execute(
                    "UPDATE user_sessions SET last_seen_at = ? WHERE id = ?",
                    (now.isoformat(), str(sid)),
                )
        user["session_id"] = str(sid)
    return user


def get_allowed_roots(user: dict | None = None) -> list[Path]:
    settings = get_settings()
    roots: list[Path] = []
    seen: set[str] = set()

    def _add(p: Path) -> None:
        try:
            resolved = p.resolve(strict=False)
        except OSError:
            return
        key = str(resolved)
        if key not in seen:
            seen.add(key)
            roots.append(resolved)

    if user and user.get("role") != "admin":
        user_paths = list(user.get("allowed_paths") or [])
        if not user_paths and user.get("home_root"):
            user_paths = [str(user["home_root"])]
        if user_paths:
            for raw in user_paths:
                _add(Path(raw))
            return roots

    _add(settings.root_dir)

    with get_db() as conn:
        for row in conn.execute("SELECT path FROM locations"):
            p = Path(row["path"])
            if p.exists() and p.is_dir():
                _add(p)

    host_root = Path("/host")
    if host_root.exists() and host_root.is_dir():
        _add(host_root)

    for mount in get_system_mounts(settings.excluded_fs):
        mp = Path(mount["path"])
        if mp.exists() and mp.is_dir():
            _add(mp)

    return roots


def is_within_roots(target: Path, allowed_roots: list[Path]) -> bool:
    for root in allowed_roots:
        try:
            resolved_root = root.resolve(strict=False)
        except OSError:
            continue
        if target.is_relative_to(resolved_root):
            return True
    return False


def resolve_safe_path(raw_path: str, allowed_roots: list[Path]) -> Path:
    if raw_path is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Ruta no especificada",
        )
    if "\x00" in raw_path:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Acceso denegado fuera de los directorios permitidos",
        )

    cleaned = raw_path.strip()
    if not cleaned:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Ruta vacía no válida",
        )

    candidate = Path(cleaned)
    if not candidate.is_absolute():
        if not allowed_roots:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Acceso denegado fuera de los directorios permitidos",
            )
        candidate = allowed_roots[0] / candidate

    try:
        resolved = candidate.resolve(strict=False)
    except (OSError, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Acceso denegado fuera de los directorios permitidos",
        ) from exc

    parent = candidate.parent
    if parent.exists():
        try:
            parent_resolved = parent.resolve(strict=True)
            check_target = (parent_resolved / candidate.name).resolve(strict=False)
            if not is_within_roots(check_target, allowed_roots):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Acceso denegado fuera de los directorios permitidos",
                )
        except HTTPException:
            raise
        except OSError:
            pass

    if not is_within_roots(resolved, allowed_roots):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Acceso denegado fuera de los directorios permitidos",
        )

    return resolved


def validate_entry_name(name: str) -> str:
    if name is None or "\x00" in name:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Nombre inválido",
        )
    stripped = name.strip()
    if not stripped:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El nombre no puede estar vacío",
        )
    if stripped in {".", ".."}:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El nombre no puede ser '.' ni '..'",
        )
    if "/" in stripped or "\\" in stripped:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El nombre no puede contener barras ('/' o '\\')",
        )
    return stripped


def validate_relative_upload_path(relative_path: str) -> Path:
    if "\x00" in relative_path:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Ruta relativa inválida",
        )
    normalized = relative_path.replace("\\", "/").strip("/")
    if not normalized:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Ruta relativa vacía",
        )
    parts: list[str] = []
    for part in normalized.split("/"):
        if not part or part in {".", ".."}:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Ruta relativa contiene segmentos no permitidos",
            )
        parts.append(part)
    return Path(*parts)


def validate_archive_member_path(dest_dir: Path, member_name: str) -> Path:
    if not member_name or "\x00" in member_name:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El archivo comprimido contiene una entrada no válida",
        )
    normalized = member_name.replace("\\", "/")
    if normalized.startswith("/") or (len(normalized) >= 2 and normalized[1] == ":"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El archivo comprimido contiene rutas absolutas no permitidas",
        )
    dest_resolved = dest_dir.resolve(strict=False)
    target = (dest_resolved / normalized).resolve(strict=False)
    if not target.is_relative_to(dest_resolved):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Se bloqueó un intento de extracción fuera de la carpeta destino (Zip/Tar Slip)",
        )
    return target


def hash_password(password: str) -> str:
    salt = bcrypt.gensalt(rounds=12)
    return bcrypt.hashpw(password.encode("utf-8"), salt).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))
    except (ValueError, TypeError):
        return False


def create_access_token(
    username: str,
    user_id: int,
    token_version: int = 0,
    session_id: str | None = None,
) -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    payload: dict = {
        "sub": username,
        "uid": user_id,
        "tv": int(token_version),
        "type": "session",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=settings.session_hours)).timestamp()),
    }
    if session_id:
        payload["sid"] = session_id
    return jwt.encode(payload, settings.jwt_secret, algorithm="HS256")


def decode_access_token(token: str) -> dict | None:
    settings = get_settings()
    try:
        payload = jwt.decode(token, settings.jwt_secret, algorithms=["HS256"])
        if payload.get("type") != "session":
            return None
        return payload
    except jwt.PyJWTError:
        return None


def create_share_access_token(share_token: str) -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    payload = {
        "share": share_token,
        "type": "share_access",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=24)).timestamp()),
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm="HS256")


def verify_share_access_token(jwt_token: str, share_token: str) -> bool:
    settings = get_settings()
    try:
        payload = jwt.decode(jwt_token, settings.jwt_secret, algorithms=["HS256"])
        if payload.get("type") != "share_access":
            return False
        token_in_jwt = str(payload.get("share", ""))
        return secrets.compare_digest(token_in_jwt, share_token)
    except jwt.PyJWTError:
        return False


PROTECTED_SYSTEM_PREFIXES = (
    "/etc",
    "/boot",
    "/usr",
    "/lib",
    "/lib64",
    "/bin",
    "/sbin",
    "/var",
    "/root",
    "/sys",
    "/proc",
)


def set_session_cookie(response: Response, token: str) -> None:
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


def set_elevation_cookie(response: Response, token: str) -> None:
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


def create_elevation_token(user_id: int, token_version: int = 0) -> tuple[str, int]:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    exp_ts = int((now + timedelta(minutes=settings.elevation_ttl_minutes)).timestamp())
    payload = {
        "uid": int(user_id),
        "tv": int(token_version),
        "type": "elevation",
        "iat": int(now.timestamp()),
        "exp": exp_ts,
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm="HS256"), exp_ts


def get_elevation_expiry(request: Request, user: dict | None) -> int | None:
    settings = get_settings()
    if settings.kova_mode == "agent":
        hdr = (request.headers.get("x-kova-forwarded-elevated") or "").strip().lower()
        if hdr in {"1", "true", "yes"}:
            return int(time.time()) + settings.elevation_ttl_minutes * 60
        return None
    if not settings.auth_enabled or not settings.elevation_required:
        return None
    if user is None or user.get("role") != "admin":
        return None
    token = request.cookies.get(settings.elevation_cookie_name)
    if not token:
        return None
    try:
        payload = jwt.decode(token, settings.jwt_secret, algorithms=["HS256"])
        if payload.get("type") != "elevation":
            return None
        if int(payload.get("uid", -1)) != int(user.get("id", -2)):
            return None
        if int(payload.get("tv", -1)) != int(user.get("token_version", 0)):
            return None
        exp = int(payload.get("exp", 0))
        return exp if exp > int(time.time()) else None
    except (jwt.PyJWTError, ValueError, TypeError):
        return None


def is_protected_system_path(target: Path) -> bool:
    raw = str(target).replace("\\", "/")
    if raw == "/host":
        return True
    if raw.startswith("/host/"):
        raw = raw[5:]
    for prefix in PROTECTED_SYSTEM_PREFIXES:
        if raw == prefix or raw.startswith(prefix + "/"):
            return True
    return False


def require_elevation_if_needed(
    request: Request,
    user: dict,
    paths: list[Path] | None = None,
    force: bool = False,
) -> None:
    settings = get_settings()
    if not settings.auth_enabled or not settings.elevation_required:
        return
    needs = force or any(is_protected_system_path(p) for p in (paths or []))
    if not needs:
        return
    if user.get("role") != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Solo los administradores pueden modificar archivos del sistema",
        )
    if get_elevation_expiry(request, user) is not None:
        return
    raise HTTPException(
        status_code=428,
        detail="Modo elevado requerido: confirma tu contraseña para realizar esta acción",
        headers={"X-Kova-Elevation-Required": "1"},
    )


_VALID_AGENT_ROLES = {"admin", "editor", "viewer"}


def _authenticate_agent_request(
    token: str | None,
    role_header: str | None,
    user_header: str | None,
    paths_header: str | None = None,
) -> dict:
    settings = get_settings()
    if not settings.agent_token:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Agente no configurado (falta AGENT_TOKEN)",
        )
    if not token or not secrets.compare_digest(token.strip(), settings.agent_token):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token de agente inválido",
        )
    role = (role_header or "viewer").strip().lower()
    if role not in _VALID_AGENT_ROLES:
        role = "viewer"
    username = (user_header or "agent").strip() or "agent"
    allowed_paths = _parse_allowed_paths(paths_header) if role != "admin" else []
    return {
        "id": 0,
        "username": username,
        "role": role,
        "home_root": allowed_paths[0] if allowed_paths else None,
        "allowed_paths": allowed_paths,
        "allowed_nodes": [],
        "totp_enabled": False,
    }


def authenticate_websocket(websocket: WebSocket) -> dict | None:
    settings = get_settings()
    if settings.kova_mode == "agent":
        token = (
            websocket.headers.get("x-kova-agent-token")
            or websocket.query_params.get("agent_token")
        )
        try:
            return _authenticate_agent_request(
                token,
                websocket.headers.get("x-kova-forwarded-role"),
                websocket.headers.get("x-kova-forwarded-user"),
                websocket.headers.get("x-kova-forwarded-paths"),
            )
        except HTTPException:
            return None

    origin = websocket.headers.get("origin")
    if origin:
        if origin.strip().lower() == "null":
            return None
        origin_host = (urlparse(origin).netloc or "").lower()
        req_host = (websocket.headers.get("host") or "").lower()
        if origin_host and req_host and origin_host != req_host:
            return None

    if not settings.auth_enabled:
        return {
            "id": 0,
            "username": "local",
            "role": "admin",
            "home_root": None,
            "allowed_paths": [],
            "allowed_nodes": [],
            "totp_enabled": False,
        }

    token = websocket.cookies.get(settings.cookie_name) or websocket.cookies.get("archivos_session")
    if not token:
        auth_header = websocket.headers.get("authorization", "")
        if auth_header.lower().startswith("bearer "):
            token = auth_header[7:].strip()

    if not token:
        return None

    payload = decode_access_token(token)
    if not payload:
        return None

    return _load_and_verify_session_user(payload)


def get_current_user_optional(request: Request) -> dict | None:
    settings = get_settings()
    if settings.kova_mode == "agent":
        token = request.headers.get("x-kova-agent-token")
        return _authenticate_agent_request(
            token,
            request.headers.get("x-kova-forwarded-role"),
            request.headers.get("x-kova-forwarded-user"),
            request.headers.get("x-kova-forwarded-paths"),
        )

    if not settings.auth_enabled:
        return {
            "id": 0,
            "username": "local",
            "role": "admin",
            "home_root": None,
            "allowed_paths": [],
            "allowed_nodes": [],
            "totp_enabled": False,
        }

    token = request.cookies.get(settings.cookie_name) or request.cookies.get("archivos_session")
    if not token:
        auth_header = request.headers.get("Authorization", "")
        if auth_header.lower().startswith("bearer "):
            token = auth_header[7:].strip()

    if not token:
        return None

    payload = decode_access_token(token)
    if not payload:
        return None

    return _load_and_verify_session_user(payload)


def require_auth(request: Request) -> dict:
    user = get_current_user_optional(request)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sesión no iniciada o expirada",
        )
    return user


def require_write(user: dict = Depends(require_auth)) -> dict:
    if user.get("role") == "viewer":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tu usuario solo tiene permisos de lectura",
        )
    return user


def require_admin(user: dict = Depends(require_auth)) -> dict:
    if user.get("role") != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Solo los administradores pueden realizar esta acción",
        )
    return user


def check_rate_limit(
    bucket: str,
    key: str,
    max_attempts: int = LOGIN_MAX_ATTEMPTS,
    window_seconds: float = LOGIN_WINDOW_SECONDS,
    detail: str = "Demasiados intentos. Espera unos minutos e inténtalo de nuevo.",
) -> None:
    now = time.monotonic()
    full_key = f"{bucket}:{key}"
    with _RATE_LOCK:
        attempts = _RATE_ATTEMPTS[full_key]
        while attempts and now - attempts[0] > window_seconds:
            attempts.popleft()
        if len(attempts) >= max_attempts:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=detail,
            )


def record_rate_failure(bucket: str, key: str) -> None:
    now = time.monotonic()
    with _RATE_LOCK:
        _RATE_ATTEMPTS[f"{bucket}:{key}"].append(now)


def clear_rate_failures(bucket: str, key: str) -> None:
    with _RATE_LOCK:
        _RATE_ATTEMPTS.pop(f"{bucket}:{key}", None)


def check_login_rate_limit(client_ip: str) -> None:
    check_rate_limit(
        "login",
        client_ip,
        max_attempts=LOGIN_MAX_ATTEMPTS,
        window_seconds=LOGIN_WINDOW_SECONDS,
        detail="Demasiados intentos de inicio de sesión. Espera unos minutos e inténtalo de nuevo.",
    )


def record_login_failure(client_ip: str) -> None:
    record_rate_failure("login", client_ip)


def clear_login_failures(client_ip: str) -> None:
    clear_rate_failures("login", client_ip)

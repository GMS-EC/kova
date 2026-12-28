from __future__ import annotations

import asyncio
import io
import json
import select

from fastapi import APIRouter, Depends, HTTPException, Request, WebSocket, WebSocketDisconnect, status
from pydantic import BaseModel, Field

from ..config import get_settings
from ..database import get_db, log_audit, utc_now_iso
from ..security import authenticate_websocket, require_auth
from .nodes import parse_node_id, proxy_websocket_to_node

router = APIRouter(tags=["ssh"])


def _is_admin(user: dict) -> bool:
    settings = get_settings()
    if settings.kova_mode == "agent":
        return user.get("role") == "admin"
    if not settings.auth_enabled:
        return True
    uid = user.get("id")
    if uid is None:
        return False
    with get_db() as conn:
        row = conn.execute("SELECT role FROM users WHERE id = ?", (uid,)).fetchone()
    return bool(row and row["role"] == "admin")


def _require_admin(user: dict = Depends(require_auth)) -> dict:
    if not _is_admin(user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Solo los administradores pueden usar la terminal SSH",
        )
    return user


def _connect_paramiko(
    *,
    host: str,
    port: int,
    username: str,
    auth_type: str = "password",
    password: str | None = None,
    private_key: str | None = None,
    passphrase: str | None = None,
    timeout: float = 12.0,
):
    try:
        import paramiko
    except ImportError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="paramiko no está instalado en este servidor",
        ) from exc

    clean_host = (host or "").strip()
    if not clean_host:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Host SSH requerido")
    if port < 1 or port > 65535:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Puerto SSH inválido")
    clean_user = (username or "").strip()
    if not clean_user:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Usuario SSH requerido")

    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())

    kwargs: dict = {
        "hostname": clean_host,
        "port": port,
        "username": clean_user,
        "timeout": timeout,
        "allow_agent": False,
        "look_for_keys": False,
    }
    if auth_type == "key" and private_key and private_key.strip():
        pkey = None
        last_err: Exception | None = None
        for cls in (paramiko.Ed25519Key, paramiko.RSAKey, paramiko.ECDSAKey):
            try:
                pkey = cls.from_private_key(io.StringIO(private_key), password=passphrase or None)
                break
            except Exception as err:
                last_err = err
        if pkey is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Clave privada SSH inválida: {last_err}",
            )
        kwargs["pkey"] = pkey
    else:
        kwargs["password"] = password or ""

    client.connect(**kwargs)
    return client


class SshProfileCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    host: str = Field(..., min_length=1, max_length=255)
    port: int = Field(default=22, ge=1, le=65535)
    username: str = Field(..., min_length=1, max_length=120)
    remote_path: str = Field(default="/", max_length=512)


@router.get("/api/ssh/profiles")
def list_ssh_profiles(_admin: dict = Depends(_require_admin)) -> dict:
    with get_db() as conn:
        rows = conn.execute(
            "SELECT id, name, host, port, username, remote_path, created_at FROM ssh_profiles ORDER BY name ASC"
        ).fetchall()
    return {"profiles": [dict(r) for r in rows]}


@router.post("/api/ssh/profiles")
def create_ssh_profile(
    payload: SshProfileCreate,
    request: Request,
    admin: dict = Depends(_require_admin),
) -> dict:
    now = utc_now_iso()
    with get_db() as conn:
        cur = conn.execute(
            """
            INSERT INTO ssh_profiles (name, host, port, username, remote_path, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                payload.name.strip(),
                payload.host.strip(),
                payload.port,
                payload.username.strip(),
                (payload.remote_path or "/").strip() or "/",
                now,
            ),
        )
        profile_id = cur.lastrowid
    log_audit(
        "ssh_profile_create",
        user_id=admin.get("id"),
        username=admin.get("username"),
        ip=request.client.host if request.client else None,
        details=f"{payload.username}@{payload.host}:{payload.port}",
    )
    return {
        "ok": True,
        "profile": {
            "id": profile_id,
            "name": payload.name.strip(),
            "host": payload.host.strip(),
            "port": payload.port,
            "username": payload.username.strip(),
            "remote_path": (payload.remote_path or "/").strip() or "/",
            "created_at": now,
        },
    }


@router.delete("/api/ssh/profiles/{profile_id}")
def delete_ssh_profile(
    profile_id: int,
    admin: dict = Depends(_require_admin),
) -> dict:
    with get_db() as conn:
        cur = conn.execute("DELETE FROM ssh_profiles WHERE id = ?", (profile_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Perfil SSH no encontrado")
    log_audit("ssh_profile_delete", user_id=admin.get("id"), username=admin.get("username"), details=f"id={profile_id}")
    return {"ok": True}


@router.websocket("/ws/ssh")
async def ssh_ws(websocket: WebSocket) -> None:
    settings = get_settings()
    user = authenticate_websocket(websocket)
    if user is None or not _is_admin(user):
        await websocket.close(code=1008)
        return

    if settings.kova_mode != "agent":
        node_id = parse_node_id(websocket.query_params.get("node"))
        if node_id is not None:
            await proxy_websocket_to_node(websocket, node_id, user)
            return

    if not settings.terminal_enabled:
        await websocket.close(code=1008)
        return

    await websocket.accept()
    client = None
    channel = None
    audit_target = ""

    try:
        init_raw = await asyncio.wait_for(websocket.receive_text(), timeout=20.0)
        cfg = json.loads(init_raw)
        host = str(cfg.get("host") or "").strip()
        port = int(cfg.get("port") or 22)
        username = str(cfg.get("username") or "").strip()
        auth_type = str(cfg.get("auth_type") or "password")
        password = cfg.get("password") or ""
        private_key = cfg.get("private_key") or ""
        passphrase = cfg.get("passphrase") or ""
        cols = max(20, min(400, int(cfg.get("cols") or 80)))
        rows = max(10, min(200, int(cfg.get("rows") or 24)))
        audit_target = f"{username}@{host}:{port}"

        await websocket.send_text(f"Conectando a {audit_target}...\r\n")
        client = await asyncio.to_thread(
            _connect_paramiko,
            host=host,
            port=port,
            username=username,
            auth_type=auth_type,
            password=password,
            private_key=private_key,
            passphrase=passphrase,
        )
        channel = await asyncio.to_thread(
            client.invoke_shell,
            term="xterm-256color",
            width=cols,
            height=rows,
        )
        channel.settimeout(0.0)
        log_audit("ssh_connect", user_id=user.get("id"), username=user.get("username"), details=audit_target)
        await websocket.send_text("\r\n\x1b[32m[Conectado por SSH]\x1b[0m\r\n")

        stop_event = asyncio.Event()

        async def _reader() -> None:
            loop = asyncio.get_running_loop()
            while not stop_event.is_set() and channel is not None and not channel.closed:
                try:
                    ready = await loop.run_in_executor(None, lambda: select.select([channel], [], [], 0.1)[0])
                    if ready and channel.recv_ready():
                        chunk = channel.recv(4096)
                        if not chunk:
                            break
                        await websocket.send_text(chunk.decode("utf-8", errors="replace"))
                    elif channel.closed or channel.exit_status_ready():
                        break
                except Exception:
                    break

        reader_task = asyncio.create_task(_reader())
        try:
            while not channel.closed and not channel.exit_status_ready():
                msg = await websocket.receive_text()
                try:
                    parsed = json.loads(msg)
                    if isinstance(parsed, dict) and parsed.get("type") == "resize":
                        c = max(20, min(400, int(parsed.get("cols", 80))))
                        r = max(10, min(200, int(parsed.get("rows", 24))))
                        channel.resize_pty(width=c, height=r)
                        continue
                except (ValueError, TypeError):
                    pass
                channel.send(msg.encode("utf-8"))
        except WebSocketDisconnect:
            pass
        finally:
            stop_event.set()
            reader_task.cancel()
    except HTTPException as exc:
        try:
            await websocket.send_text(f"\r\n\x1b[31mError: {exc.detail}\x1b[0m\r\n")
        except Exception:
            pass
    except Exception as exc:
        try:
            await websocket.send_text(f"\r\n\x1b[31mError de conexión SSH: {exc}\x1b[0m\r\n")
        except Exception:
            pass
    finally:
        if audit_target:
            log_audit("ssh_disconnect", user_id=user.get("id"), username=user.get("username"), details=audit_target)
        if channel is not None:
            try:
                channel.close()
            except Exception:
                pass
        if client is not None:
            try:
                client.close()
            except Exception:
                pass
        try:
            await websocket.close()
        except Exception:
            pass

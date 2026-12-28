from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest
from fastapi import HTTPException

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.security import (
    resolve_safe_path,
    validate_archive_member_path,
    validate_entry_name,
    validate_relative_upload_path,
)


def test_resolve_safe_path_allows_nested_directory(tmp_path: Path) -> None:
    root = tmp_path / "root"
    nested = root / "DATA" / "Documents"
    nested.mkdir(parents=True)

    resolved = resolve_safe_path(str(nested), [root])
    assert resolved == nested.resolve()


def test_resolve_safe_path_blocks_traversal(tmp_path: Path) -> None:
    root = tmp_path / "root"
    root.mkdir()
    outside = tmp_path / "etc" / "passwd"
    outside.parent.mkdir(parents=True)
    outside.write_text("root:x:0:0", encoding="utf-8")

    with pytest.raises(HTTPException) as exc_info:
        resolve_safe_path(f"{root}/../../etc/passwd", [root])
    assert exc_info.value.status_code == 403


def test_resolve_safe_path_blocks_null_byte(tmp_path: Path) -> None:
    root = tmp_path / "root"
    root.mkdir()

    with pytest.raises(HTTPException) as exc_info:
        resolve_safe_path(f"{root}/file\x00.txt", [root])
    assert exc_info.value.status_code == 403


def test_resolve_safe_path_blocks_symlink_escape(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    root = tmp_path / "root"
    root.mkdir()
    secret_dir = tmp_path / "secret"
    secret_dir.mkdir()
    secret_file = secret_dir / "token.txt"
    secret_file.write_text("super-secret", encoding="utf-8")

    link_path = root / "escape_link"
    symlink_created = False
    try:
        os.symlink(secret_file, link_path)
        symlink_created = True
    except OSError:
        original_resolve = Path.resolve

        def fake_resolve(self: Path, strict: bool = False) -> Path:
            if self.name == "escape_link":
                return secret_file
            return original_resolve(self, strict=strict)

        monkeypatch.setattr(Path, "resolve", fake_resolve)

    with pytest.raises(HTTPException) as exc_info:
        resolve_safe_path(str(link_path), [root])
    assert exc_info.value.status_code == 403
    if symlink_created:
        link_path.unlink(missing_ok=True)


@pytest.mark.parametrize(
    "bad_name",
    ["", "   ", ".", "..", "a/b", "a\\b", "foo\x00bar"],
)
def test_validate_entry_name_rejects_invalid(bad_name: str) -> None:
    with pytest.raises(HTTPException) as exc_info:
        validate_entry_name(bad_name)
    assert exc_info.value.status_code == 400


def test_validate_entry_name_accepts_valid() -> None:
    assert validate_entry_name("  mi archivo.txt  ") == "mi archivo.txt"
    assert validate_entry_name(".env") == ".env"


@pytest.mark.parametrize(
    "bad_member",
    [
        "../evil.txt",
        "../../etc/cron.d/pwn",
        "sub/../../escape.sh",
        "/etc/passwd",
        "\\windows\\system32\\cmd.exe",
        "C:\\evil.txt",
        "bad\x00name.txt",
    ],
)
def test_validate_archive_member_path_blocks_zip_tar_slip(tmp_path: Path, bad_member: str) -> None:
    dest = tmp_path / "extract"
    dest.mkdir()
    with pytest.raises(HTTPException) as exc_info:
        validate_archive_member_path(dest, bad_member)
    assert exc_info.value.status_code == 400


def test_validate_archive_member_path_allows_nested(tmp_path: Path) -> None:
    dest = tmp_path / "extract"
    dest.mkdir()
    target = validate_archive_member_path(dest, "folder/sub/file.txt")
    assert target == (dest / "folder" / "sub" / "file.txt").resolve()


def test_validate_relative_upload_path() -> None:
    assert validate_relative_upload_path("fotos/2026/img.jpg") == Path("fotos", "2026", "img.jpg")
    with pytest.raises(HTTPException):
        validate_relative_upload_path("../outside.txt")
    with pytest.raises(HTTPException):
        validate_relative_upload_path("a/../b.txt")


def test_validate_outbound_url_blocks_private_and_ipv6_mapped(monkeypatch: pytest.MonkeyPatch) -> None:
    import socket
    from app.utils import validate_outbound_url

    for blocked_ip in ("10.0.0.1", "192.168.1.10", "172.16.0.5", "127.0.0.1", "169.254.169.254", "::ffff:127.0.0.1"):
        monkeypatch.setattr(
            socket,
            "getaddrinfo",
            lambda _host, _port, ip=blocked_ip: [(socket.AF_INET6 if ":" in ip else socket.AF_INET, 0, 0, "", (ip, 80))],
        )
        with pytest.raises(HTTPException) as exc_info:
            validate_outbound_url("http://example.invalid/file")
        assert exc_info.value.status_code == 403


def test_safe_content_disposition_blocks_additional_active_extensions() -> None:
    from app.utils import safe_content_disposition

    for ext in (".svgz", ".shtml", ".mhtml", ".mht", ".xsl", ".xslt"):
        disp = safe_content_disposition(f"file{ext}", inline=True)
        assert disp.startswith("attachment;")


def test_csv_safe_cell_neutralizes_formulas() -> None:
    from app.routers.users import _csv_safe_cell

    for payload in ("=1+1", "+cmd|' /C calc'!A0", "-2+3", "@SUM(A1)", "\t=1", "\r=1"):
        assert str(_csv_safe_cell(payload)).startswith("'")
    assert _csv_safe_cell("normal_text") == "normal_text"
    assert _csv_safe_cell(42) == 42


def test_security_headers_and_null_origin_blocked(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from fastapi.testclient import TestClient
    from app.config import get_settings
    from app.main import app

    monkeypatch.setenv("ROOT_DIR", str(tmp_path / "root"))
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("AUTH_ENABLED", "false")

    with TestClient(app) as client:
        res = client.get("/api/health")
        assert res.status_code == 200
        assert res.headers.get("x-frame-options") == "SAMEORIGIN"
        assert res.headers.get("x-content-type-options") == "nosniff"

        bad = client.post(
            "/api/fs/mkdir",
            json={"path": str(tmp_path / "root"), "name": "nope"},
            headers={"Origin": "null"},
            cookies={"kova_session": "dummy"},
        )
        assert bad.status_code == 403


def test_subtitle_track_rejects_non_subtitle_extension(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from fastapi.testclient import TestClient
    from app.config import get_settings
    from app.main import app

    root = tmp_path / "root"
    root.mkdir()
    secret = root / "secret.txt"
    secret.write_text("top secret", encoding="utf-8")

    monkeypatch.setenv("ROOT_DIR", str(root))
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("AUTH_ENABLED", "false")

    with TestClient(app) as client:
        res = client.get("/api/fs/subtitle-track", params={"path": str(secret)})
        assert res.status_code == 400


def test_jwt_revoked_on_logout_and_password_change(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from fastapi.testclient import TestClient
    from app.main import app

    root = tmp_path / "root"
    root.mkdir()
    monkeypatch.setenv("ROOT_DIR", str(root))
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("AUTH_ENABLED", "true")

    with TestClient(app) as client:
        r = client.post("/api/auth/setup", json={"username": "admin", "password": "Password1!"})
        assert r.status_code == 200
        old_token = client.cookies.get("kova_session")
        assert old_token

        assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {old_token}"}).status_code == 200

        assert client.post("/api/auth/logout").status_code == 200
        assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {old_token}"}).status_code == 401

        assert client.post("/api/auth/login", json={"username": "admin", "password": "Password1!"}).status_code == 200
        before_pw = client.cookies.get("kova_session")
        assert before_pw
        cp = client.post(
            "/api/auth/change-password",
            json={"current_password": "Password1!", "new_password": "Password2!"},
        )
        assert cp.status_code == 200
        assert client.get("/api/auth/me").status_code == 200
        client.cookies.clear()
        assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {before_pw}"}).status_code == 401


def test_passkey_origin_allowlist_rejects_untrusted_origin(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from fastapi.testclient import TestClient
    from app.main import app

    root = tmp_path / "root"
    root.mkdir()
    monkeypatch.setenv("ROOT_DIR", str(root))
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("AUTH_ENABLED", "true")
    monkeypatch.setenv("PUBLIC_URL", "https://kova.example.com")

    with TestClient(app) as client:
        r = client.post(
            "/api/auth/passkeys/login/options",
            json={"username": "admin"},
            headers={"Origin": "https://evil.example.com"},
        )
        assert r.status_code == 403


def test_shares_and_backups_owner_isolation(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from fastapi.testclient import TestClient
    from app.main import app

    root = tmp_path / "root"
    shared_dir = root / "docs"
    shared_dir.mkdir(parents=True)
    backup_dst = root / "bkp"
    backup_dst.mkdir()
    sample = shared_dir / "note.txt"
    sample.write_text("hola", encoding="utf-8")

    monkeypatch.setenv("ROOT_DIR", str(root))
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("AUTH_ENABLED", "true")

    with TestClient(app) as client:
        assert client.post("/api/auth/setup", json={"username": "admin", "password": "Password1!"}).status_code == 200
        sh = client.post("/api/shares", json={"path": str(sample), "name": "admin-share"})
        assert sh.status_code == 200
        share_id = sh.json()["share"]["id"]
        bk = client.post(
            "/api/backups",
            json={"name": "admin-bk", "source_path": str(shared_dir), "destination_path": str(backup_dst)},
        )
        assert bk.status_code == 200
        bk_id = bk.json()["job"]["id"]

        u = client.post(
            "/api/users",
            json={"username": "editor1", "password": "Password1!", "role": "editor", "allowed_paths": [str(root)]},
        )
        assert u.status_code == 200

        assert client.post("/api/auth/login", json={"username": "editor1", "password": "Password1!"}).status_code == 200
        assert client.get("/api/shares").json()["shares"] == []
        assert client.delete(f"/api/shares/{share_id}").status_code == 403
        assert client.get("/api/backups").json()["jobs"] == []
        assert client.delete(f"/api/backups/{bk_id}").status_code == 403


def test_upload_size_limit_enforced(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from fastapi.testclient import TestClient
    from app.main import app

    root = tmp_path / "root"
    root.mkdir()
    monkeypatch.setenv("ROOT_DIR", str(root))
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("AUTH_ENABLED", "false")
    monkeypatch.setenv("MAX_UPLOAD_MB", "1")

    with TestClient(app) as client:
        big = b"x" * (1024 * 1024 + 10)
        res = client.post(
            "/api/fs/upload",
            data={"destination": str(root)},
            files={"file": ("big.bin", big, "application/octet-stream")},
        )
        assert res.status_code == 413


def test_app_version_reads_from_changelog() -> None:
    import re
    from pathlib import Path
    from app.config import get_app_version

    changelog = Path(__file__).resolve().parents[2] / "CHANGELOG.md"
    match = re.search(r"^##\s+\[([^\]]+)\]", changelog.read_text(encoding="utf-8"), re.MULTILINE)
    assert match is not None
    assert get_app_version() == match.group(1).strip()


def test_check_update_endpoint(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import httpx
    from fastapi.testclient import TestClient
    from app.main import app
    from app.routers import system as system_router

    monkeypatch.setenv("ROOT_DIR", str(tmp_path / "root"))
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("AUTH_ENABLED", "false")
    system_router._UPDATE_CACHE = None

    class _FakeResp:
        def __init__(self, status_code: int, payload: dict):
            self.status_code = status_code
            self._payload = payload

        def raise_for_status(self) -> None:
            if self.status_code >= 400:
                raise httpx.HTTPStatusError("err", request=None, response=None)  # type: ignore[arg-type]

        def json(self) -> dict:
            return self._payload

    with TestClient(app) as client:
        monkeypatch.setattr(
            httpx,
            "get",
            lambda *_a, **_kw: _FakeResp(
                200,
                {
                    "tag_name": "v9.9.9",
                    "html_url": "https://github.com/GMS-EC/kova/releases/tag/v9.9.9",
                    "published_at": "2026-12-28T00:00:00Z",
                },
            ),
        )
        r = client.get("/api/system/check-update", params={"force": "true"})
        assert r.status_code == 200
        data = r.json()
        assert data["checked"] is True
        assert data["update_available"] is True
        assert data["latest_version"] == "9.9.9"

        monkeypatch.setattr(
            httpx,
            "get",
            lambda *_a, **_kw: _FakeResp(200, {"tag_name": "v1.0.0"}),
        )
        r2 = client.get("/api/system/check-update", params={"force": "true"})
        assert r2.status_code == 200
        assert r2.json()["checked"] is True
        assert r2.json()["update_available"] is False

        def _fail(*_a, **_kw):
            raise httpx.ConnectError("offline")

        monkeypatch.setattr(httpx, "get", _fail)
        r3 = client.get("/api/system/check-update", params={"force": "true"})
        assert r3.status_code == 200
        assert r3.json()["checked"] is False
        assert r3.json()["update_available"] is False


def test_internal_app_and_docker_mounts_excluded() -> None:
    from app.utils import _is_virtual_mount_path

    assert _is_virtual_mount_path("/app/data") is True
    assert _is_virtual_mount_path("/app") is True
    assert _is_virtual_mount_path("/etc/hosts") is True
    assert _is_virtual_mount_path("/host/DATA") is False


def test_protected_system_paths_detection() -> None:
    from app.security import is_protected_system_path

    assert is_protected_system_path(Path("/etc/fstab")) is True
    assert is_protected_system_path(Path("/host/etc/fstab")) is True
    assert is_protected_system_path(Path("/host/var/lib/docker")) is True
    assert is_protected_system_path(Path("/host/root/.bashrc")) is True
    assert is_protected_system_path(Path("/host/home/marcus/doc.txt")) is False
    assert is_protected_system_path(Path("/host/mnt/datos/video.mp4")) is False


def test_chown_requires_admin_and_elevation_flow(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from fastapi.testclient import TestClient
    from app.database import init_db
    from app.main import app

    root_dir = tmp_path / "root"
    data_dir = tmp_path / "data"
    root_dir.mkdir(parents=True, exist_ok=True)
    data_dir.mkdir(parents=True, exist_ok=True)
    sample = root_dir / "sample.txt"
    sample.write_text("hola", encoding="utf-8")

    monkeypatch.setenv("ROOT_DIR", str(root_dir))
    monkeypatch.setenv("DATA_DIR", str(data_dir))
    monkeypatch.setenv("AUTH_ENABLED", "true")
    monkeypatch.setenv("ELEVATION_REQUIRED", "true")
    monkeypatch.setenv("JWT_SECRET", "test-secret-elevation-1234567890-abcdef")
    init_db()

    with TestClient(app) as admin_client:
        res_setup = admin_client.post(
            "/api/auth/setup",
            json={"username": "admin", "password": "AdminPassword123!"},
        )
        assert res_setup.status_code == 200

        st = admin_client.get("/api/auth/status").json()
        assert st["elevation_required"] is True
        assert st["elevated"] is False

        # Sin elevar, chown devuelve 428
        res_428 = admin_client.post("/api/fs/chown", json={"path": str(sample)})
        assert res_428.status_code == 428
        assert res_428.headers.get("x-kova-elevation-required") == "1"

        # Contraseña incorrecta devuelve 401
        bad_elev = admin_client.post("/api/auth/elevate", json={"password": "wrong"})
        assert bad_elev.status_code == 401

        # Contraseña correcta activa modo elevado
        ok_elev = admin_client.post("/api/auth/elevate", json={"password": "AdminPassword123!"})
        assert ok_elev.status_code == 200
        assert ok_elev.json()["elevated"] is True
        assert ok_elev.json()["elevated_until"] is not None

        # Ya elevado, chown pasa la verificación de elevación (y falla con 400 por faltar owner/group)
        res_400 = admin_client.post("/api/fs/chown", json={"path": str(sample)})
        assert res_400.status_code == 400

        # Revocar elevación vuelve a requerir 428
        rev = admin_client.post("/api/auth/elevate/revoke")
        assert rev.status_code == 200
        assert rev.json()["elevated"] is False
        assert admin_client.post("/api/fs/chown", json={"path": str(sample)}).status_code == 428

        # Un usuario editor no puede ejecutar chown (403)
        created = admin_client.post(
            "/api/users",
            json={
                "username": "editor1",
                "password": "EditorPassword123!",
                "role": "editor",
                "allowed_paths": [str(root_dir)],
            },
        )
        assert created.status_code == 200

        with TestClient(app) as editor_client:
            login = editor_client.post(
                "/api/auth/login",
                json={"username": "editor1", "password": "EditorPassword123!"},
            )
            assert login.status_code == 200
            denied = editor_client.post(
                "/api/fs/chown",
                json={"path": str(sample), "owner": "0"},
            )
            assert denied.status_code == 403


def test_passkey_elevation_options_and_verify(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import base64
    from types import SimpleNamespace
    from unittest.mock import patch
    from fastapi.testclient import TestClient
    from app.database import get_db, init_db, utc_now_iso
    from app.main import app

    root_dir = tmp_path / "root"
    data_dir = tmp_path / "data"
    root_dir.mkdir(parents=True, exist_ok=True)
    data_dir.mkdir(parents=True, exist_ok=True)

    monkeypatch.setenv("ROOT_DIR", str(root_dir))
    monkeypatch.setenv("DATA_DIR", str(data_dir))
    monkeypatch.setenv("AUTH_ENABLED", "true")
    monkeypatch.setenv("ELEVATION_REQUIRED", "true")
    monkeypatch.setenv("JWT_SECRET", "test-secret-pk-elevate-1234567890-abcdef")
    init_db()

    cred_id = base64.urlsafe_b64encode(b"fake-cred-id-123").rstrip(b"=").decode("ascii")
    pub_key = base64.urlsafe_b64encode(b"fake-pub-key-123").rstrip(b"=").decode("ascii")

    with TestClient(app) as client:
        assert client.post("/api/auth/setup", json={"username": "admin", "password": "AdminPassword123!"}).status_code == 200

        # Sin passkeys registradas devuelve 404
        assert client.post("/api/auth/passkeys/elevate/options").status_code == 404

        with get_db() as conn:
            uid = conn.execute("SELECT id FROM users WHERE username = 'admin'").fetchone()["id"]
            conn.execute(
                """
                INSERT INTO passkeys (user_id, credential_id, public_key, sign_count, name, transports, created_at)
                VALUES (?, ?, ?, 0, 'YubiKey', '[]', ?)
                """,
                (uid, cred_id, pub_key, utc_now_iso()),
            )

        opts_res = client.post("/api/auth/passkeys/elevate/options")
        assert opts_res.status_code == 200, opts_res.text
        challenge_id = opts_res.json()["challenge_id"]
        assert opts_res.json()["options"]["allowCredentials"]

        with patch("webauthn.verify_authentication_response", return_value=SimpleNamespace(new_sign_count=1)):
            verify_res = client.post(
                "/api/auth/passkeys/elevate/verify",
                json={"challenge_id": challenge_id, "credential": {"id": cred_id}},
            )
            assert verify_res.status_code == 200, verify_res.text
            assert verify_res.json()["elevated"] is True
            assert client.get("/api/auth/status").json()["elevated"] is True

        # Editor no puede usar elevación por passkey
        client.post(
            "/api/users",
            json={"username": "ed", "password": "EditorPassword123!", "role": "editor", "allowed_paths": [str(root_dir)]},
        )
        with TestClient(app) as ed_client:
            assert ed_client.post("/api/auth/login", json={"username": "ed", "password": "EditorPassword123!"}).status_code == 200
            assert ed_client.post("/api/auth/passkeys/elevate/options").status_code == 403


def test_active_sessions_manager_and_remote_revoke(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from fastapi.testclient import TestClient
    from app.database import init_db
    from app.main import app

    root_dir = tmp_path / "root"
    data_dir = tmp_path / "data"
    root_dir.mkdir(parents=True, exist_ok=True)
    data_dir.mkdir(parents=True, exist_ok=True)

    monkeypatch.setenv("ROOT_DIR", str(root_dir))
    monkeypatch.setenv("DATA_DIR", str(data_dir))
    monkeypatch.setenv("AUTH_ENABLED", "true")
    monkeypatch.setenv("JWT_SECRET", "test-secret-sessions-1234567890-abcdef")
    init_db()

    with TestClient(app) as client_a:
        assert client_a.post(
            "/api/auth/setup",
            json={"username": "admin", "password": "AdminPassword123!"},
            headers={"User-Agent": "Browser-A"},
        ).status_code == 200

        with TestClient(app) as client_b:
            assert client_b.post(
                "/api/auth/login",
                json={"username": "admin", "password": "AdminPassword123!"},
                headers={"User-Agent": "Browser-B"},
            ).status_code == 200

            sessions_res = client_a.get("/api/auth/sessions")
            assert sessions_res.status_code == 200
            sessions = sessions_res.json()["sessions"]
            assert len(sessions) == 2
            current = [s for s in sessions if s["is_current"]]
            other = [s for s in sessions if not s["is_current"]]
            assert len(current) == 1 and len(other) == 1

            # Revocar la sesión B desde A
            rev = client_a.delete(f"/api/auth/sessions/{other[0]['id']}")
            assert rev.status_code == 200

            # B ya no puede acceder; A sigue autenticada
            assert client_b.get("/api/auth/me").status_code == 401
            assert client_a.get("/api/auth/me").status_code == 200


def test_system_metrics_endpoint(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from fastapi.testclient import TestClient
    from app.main import app

    monkeypatch.setenv("ROOT_DIR", str(tmp_path / "root"))
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("AUTH_ENABLED", "false")

    with TestClient(app) as client:
        res = client.get("/api/system/metrics")
        assert res.status_code == 200, res.text
        data = res.json()
        assert "cpu_percent" in data
        assert "memory" in data and data["memory"]["total"] > 0
        assert "network" in data and "bytes_recv" in data["network"]
        assert "uptime_seconds" in data and data["uptime_seconds"] >= 0


def test_export_db_smart_and_docker_endpoints(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import json
    from unittest.mock import AsyncMock, MagicMock, patch
    from fastapi.testclient import TestClient
    from app.database import init_db
    from app.main import app

    root_dir = tmp_path / "root"
    data_dir = tmp_path / "data"
    root_dir.mkdir(parents=True, exist_ok=True)
    data_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setenv("ROOT_DIR", str(root_dir))
    monkeypatch.setenv("DATA_DIR", str(data_dir))
    monkeypatch.setenv("AUTH_ENABLED", "true")
    monkeypatch.setenv("DOCKER_ENABLED", "false")
    monkeypatch.setenv("JWT_SECRET", "test-secret-v11-extras-1234567890-abcdef")
    init_db()

    with TestClient(app) as client:
        assert client.post("/api/auth/setup", json={"username": "admin", "password": "AdminPassword123!"}).status_code == 200

        # Export DB exige modo elevado (428) y tras elevar devuelve un SQLite válido
        assert client.get("/api/system/export-db").status_code == 428
        assert client.post("/api/auth/elevate", json={"password": "AdminPassword123!"}).status_code == 200
        exp = client.get("/api/system/export-db")
        assert exp.status_code == 200, exp.text
        assert exp.content.startswith(b"SQLite format 3\x00")

        # SMART cuando smartctl no existe
        with patch("app.routers.system.shutil.which", return_value=None):
            sm_none = client.get("/api/system/smart")
            assert sm_none.status_code == 200
            assert sm_none.json() == {"available": False, "disks": []}

        # SMART con mock de smartctl
        def _fake_run(cmd, **_kwargs):
            res = MagicMock()
            if "--scan" in cmd:
                res.stdout = json.dumps({"devices": [{"name": "/dev/sda"}]})
            else:
                res.stdout = json.dumps({
                    "model_name": "Samsung SSD",
                    "smart_status": {"passed": True},
                    "temperature": {"current": 34},
                    "power_on_time": {"hours": 1200},
                })
            return res

        with patch("app.routers.system.shutil.which", return_value="/usr/sbin/smartctl"), patch(
            "app.routers.system.subprocess.run", side_effect=_fake_run
        ):
            sm_ok = client.get("/api/system/smart")
            assert sm_ok.status_code == 200
            assert sm_ok.json()["available"] is True
            assert sm_ok.json()["disks"][0]["model"] == "Samsung SSD"
            assert sm_ok.json()["disks"][0]["passed"] is True

        # Docker deshabilitado -> 503
        assert client.get("/api/docker/containers").status_code == 503

        # Docker habilitado con mock de httpx
        monkeypatch.setenv("DOCKER_ENABLED", "true")
        mock_resp = MagicMock()
        mock_resp.raise_for_status = MagicMock()
        mock_resp.json = MagicMock(return_value=[
            {
                "Id": "1234567890abcdef123456",
                "Names": ["/kova"],
                "Image": "marcusm99/kova:latest",
                "State": "running",
                "Status": "Up 2 hours",
                "Ports": [{"PublicPort": 8909, "PrivatePort": 8909, "Type": "tcp"}],
            }
        ])
        mock_client = MagicMock()
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=False)
        mock_client.get = AsyncMock(return_value=mock_resp)

        with patch("app.routers.docker_ctl._docker_client", return_value=mock_client):
            dc = client.get("/api/docker/containers")
            assert dc.status_code == 200, dc.text
            assert dc.json()["containers"][0]["name"] == "kova"

        # Editor no puede exportar DB ni gestionar Docker
        client.post(
            "/api/users",
            json={"username": "ed2", "password": "EditorPassword123!", "role": "editor", "allowed_paths": [str(root_dir)]},
        )
        # Etiqueta creada por admin fuera de una carpeta restringida no debe filtrarse al editor
        outside_dir = tmp_path / "outside"
        outside_dir.mkdir(parents=True, exist_ok=True)
        secret_file = outside_dir / "secret.txt"
        secret_file.write_text("secret", encoding="utf-8")
        from app.database import get_db, utc_now_iso
        with get_db() as conn:
            conn.execute(
                "INSERT INTO file_tags (path, tag, color, created_at) VALUES (?, ?, ?, ?)",
                (str(secret_file), "PrivadaAdmin", "#DC2626", utc_now_iso()),
            )
        with TestClient(app) as ed_client:
            assert ed_client.post("/api/auth/login", json={"username": "ed2", "password": "EditorPassword123!"}).status_code == 200
            assert ed_client.get("/api/system/export-db").status_code == 403
            assert ed_client.get("/api/docker/containers").status_code == 403
            ed_tags = ed_client.get("/api/tags").json()["tags"]
            assert all(t["tag"] != "PrivadaAdmin" for t in ed_tags)


def test_elevation_enforced_on_system_write_endpoints(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from unittest.mock import patch
    from fastapi.testclient import TestClient
    from app.database import init_db
    from app.main import app

    root_dir = tmp_path / "root"
    data_dir = tmp_path / "data"
    root_dir.mkdir(parents=True, exist_ok=True)
    data_dir.mkdir(parents=True, exist_ok=True)

    # Creamos una ruta que simule /host/etc dentro de root para probar el bloqueo 428 sin tocar el host real
    fake_etc = root_dir / "host" / "etc"
    fake_etc.mkdir(parents=True, exist_ok=True)
    monkeypatch.setenv("ROOT_DIR", str(root_dir))
    monkeypatch.setenv("DATA_DIR", str(data_dir))
    monkeypatch.setenv("AUTH_ENABLED", "true")
    monkeypatch.setenv("ELEVATION_REQUIRED", "true")
    monkeypatch.setenv("JWT_SECRET", "test-secret-elev-endpoints-1234567890-abc")
    init_db()

    with TestClient(app) as client:
        assert client.post("/api/auth/setup", json={"username": "admin", "password": "AdminPassword123!"}).status_code == 200

        with patch("app.security.is_protected_system_path", return_value=True):
            assert client.post(
                "/api/fs/upload",
                data={"destination": str(fake_etc)},
                files={"file": ("test.conf", b"abc", "text/plain")},
            ).status_code == 428
            assert client.post(
                "/api/fs/upload/init",
                json={
                    "destination": str(fake_etc),
                    "filename": "big.conf",
                    "total_size": 100,
                    "total_chunks": 1,
                    "chunk_size": 64 * 1024,
                },
            ).status_code == 428
            assert client.post(
                "/api/fs/symlink",
                json={
                    "parent_path": str(fake_etc),
                    "name": "lnk",
                    "target_path": str(root_dir),
                },
            ).status_code == 428

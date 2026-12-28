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
            cookies={"archivos_session": "dummy"},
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
        old_token = client.cookies.get("archivos_session")
        assert old_token

        assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {old_token}"}).status_code == 200

        assert client.post("/api/auth/logout").status_code == 200
        assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {old_token}"}).status_code == 401

        assert client.post("/api/auth/login", json={"username": "admin", "password": "Password1!"}).status_code == 200
        before_pw = client.cookies.get("archivos_session")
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

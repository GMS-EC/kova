from __future__ import annotations

import io
import sys
import time
import zipfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.database import init_db
from app.main import app


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    root_dir = tmp_path / "root"
    data_dir = tmp_path / "data"
    root_dir.mkdir(parents=True)
    data_dir.mkdir(parents=True)
    (root_dir / "Documents").mkdir()
    (root_dir / "Downloads").mkdir()

    monkeypatch.setenv("ROOT_DIR", str(root_dir))
    monkeypatch.setenv("DATA_DIR", str(data_dir))
    monkeypatch.setenv("AUTH_ENABLED", "false")

    init_db()
    with TestClient(app) as tc:
        yield tc, root_dir


def test_health(client) -> None:
    tc, _root = client
    res = tc.get("/api/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok"}


def test_fs_crud_and_list(client) -> None:
    tc, root = client

    res = tc.post("/api/fs/mkdir", json={"parent_path": str(root), "name": "Proyectos"})
    assert res.status_code == 200
    proj_path = res.json()["item"]["path"]

    res = tc.post("/api/fs/touch", json={"parent_path": proj_path, "name": "notas.txt"})
    assert res.status_code == 200
    file_path = res.json()["item"]["path"]

    res = tc.get("/api/fs/list", params={"path": proj_path})
    assert res.status_code == 200
    names = [i["name"] for i in res.json()["items"]]
    assert names == ["notas.txt"]

    res = tc.post("/api/fs/rename", json={"path": file_path, "new_name": "readme.txt"})
    assert res.status_code == 200
    renamed_path = res.json()["item"]["path"]
    assert Path(renamed_path).name == "readme.txt"

    res = tc.post(
        "/api/fs/copy",
        json={"sources": [renamed_path], "destination": str(root / "Documents"), "conflict": "rename"},
    )
    assert res.status_code == 200
    copied_path = root / "Documents" / "readme.txt"
    assert copied_path.exists()

    res = tc.post(
        "/api/fs/move",
        json={"sources": [str(copied_path)], "destination": str(root / "Downloads"), "conflict": "rename"},
    )
    assert res.status_code == 200
    moved_path = root / "Downloads" / "readme.txt"
    assert moved_path.exists()
    assert not copied_path.exists()

    res = tc.post("/api/fs/delete", json={"paths": [proj_path, str(moved_path)]})
    assert res.status_code == 200
    assert not Path(proj_path).exists()
    assert not moved_path.exists()


def test_range_download_206(client) -> None:
    tc, root = client
    target = root / "video.bin"
    payload = b"0123456789abcdefghijklmnopqrstuvwxyz"
    target.write_bytes(payload)

    res = tc.get(
        "/api/fs/download",
        params={"path": str(target), "inline": "true"},
        headers={"Range": "bytes=0-9"},
    )
    assert res.status_code == 206
    assert res.content == b"0123456789"
    assert res.headers["content-range"] == f"bytes 0-9/{len(payload)}"
    assert res.headers["accept-ranges"] == "bytes"


def test_download_zip_streaming(client) -> None:
    tc, root = client
    folder = root / "pack"
    folder.mkdir()
    (folder / "a.txt").write_text("hola", encoding="utf-8")
    (folder / "b.txt").write_text("mundo", encoding="utf-8")

    res = tc.post("/api/fs/download-zip", json={"paths": [str(folder)]})
    assert res.status_code == 200
    assert "application/zip" in res.headers["content-type"]

    with zipfile.ZipFile(io.BytesIO(res.content), "r") as zf:
        names = sorted(zf.namelist())
        assert "pack/a.txt" in names
        assert "pack/b.txt" in names
        assert zf.read("pack/a.txt").decode("utf-8") == "hola"


def test_content_read_write_atomic_and_binary_rejection(client) -> None:
    tc, root = client
    txt_file = root / "config.env"
    txt_file.write_bytes(b"PORT=8080\n")

    res = tc.get("/api/fs/content", params={"path": str(txt_file)})
    assert res.status_code == 200
    assert res.json()["content"] == "PORT=8080\n"

    res = tc.put("/api/fs/content", json={"path": str(txt_file), "content": "PORT=9090\n"})
    assert res.status_code == 200
    assert txt_file.read_bytes() == b"PORT=9090\n"

    bin_file = root / "blob.bin"
    bin_file.write_bytes(b"\x00\x01\x02\xff\xfe")
    res = tc.get("/api/fs/content", params={"path": str(bin_file)})
    assert res.status_code == 415


def test_upload_with_relative_path(client) -> None:
    tc, root = client
    res = tc.post(
        "/api/fs/upload",
        data={"destination": str(root), "relative_path": "sub/nested/hello.txt"},
        files={"file": ("hello.txt", b"contenido web", "text/plain")},
    )
    assert res.status_code == 200
    uploaded = root / "sub" / "nested" / "hello.txt"
    assert uploaded.exists()
    assert uploaded.read_bytes() == b"contenido web"


def test_compress_and_extract(client) -> None:
    tc, root = client
    folder = root / "src"
    folder.mkdir()
    (folder / "data.txt").write_text("12345", encoding="utf-8")

    res = tc.post(
        "/api/fs/compress",
        json={"paths": [str(folder)], "destination_name": "backup", "format": "zip"},
    )
    assert res.status_code == 200
    compress_data = res.json()
    out_zip = Path(compress_data["output_path"])
    compress_task_id = compress_data["task_id"]

    compress_status = None
    for _ in range(100):
        t_res = tc.get(f"/api/tasks/{compress_task_id}")
        if t_res.status_code == 200:
            compress_status = t_res.json().get("task", {}).get("status")
            if compress_status != "running":
                break
        time.sleep(0.05)
    assert compress_status == "completed"
    assert out_zip.exists()

    dest = root / "restored"
    res = tc.post("/api/fs/extract", json={"path": str(out_zip), "destination_dir": str(dest)})
    assert res.status_code == 200
    extract_task_id = res.json()["task_id"]

    extract_status = None
    for _ in range(100):
        t_res = tc.get(f"/api/tasks/{extract_task_id}")
        if t_res.status_code == 200:
            extract_status = t_res.json().get("task", {}).get("status")
            if extract_status != "running":
                break
        time.sleep(0.05)
    assert extract_status == "completed"

    restored_file = dest / "src" / "data.txt"
    assert restored_file.exists()
    assert restored_file.read_text(encoding="utf-8") == "12345"


def test_public_share_with_password(client) -> None:
    tc, root = client
    secret_file = root / "informe.txt"
    secret_file.write_text("Reporte confidencial", encoding="utf-8")

    res = tc.post(
        "/api/shares",
        json={
            "path": str(secret_file),
            "name": "Informe",
            "password": "clave123",
            "expires_hours": 24,
            "max_downloads": 2,
        },
    )
    assert res.status_code == 200
    token = res.json()["share"]["token"]

    info = tc.get(f"/api/public/shares/{token}")
    assert info.status_code == 200
    assert info.json()["requires_password"] is True
    assert info.json()["authorized"] is False

    dl_blocked = tc.get(f"/s/{token}/download")
    assert dl_blocked.status_code == 401

    bad_pw = tc.post(f"/s/{token}/verify", json={"password": "wrong"})
    assert bad_pw.status_code == 401

    ok_pw = tc.post(f"/s/{token}/verify", json={"password": "clave123"})
    assert ok_pw.status_code == 200

    dl_ok = tc.get(f"/s/{token}/download")
    assert dl_ok.status_code == 200
    assert dl_ok.content == b"Reporte confidencial"
    assert "attachment" in dl_ok.headers["content-disposition"]


def test_delete_blocks_root_and_data_dir(client) -> None:
    tc, root = client
    res = tc.post("/api/fs/delete", json={"paths": [str(root)]})
    assert res.status_code == 400


def test_smb_generate_blocks_directive_injection(client) -> None:
    tc, root = client
    media = root / "Media"
    media.mkdir()

    bad = tc.post(
        "/api/shares/smb/generate",
        json={"name": "media]\n   guest ok = yes\n[evil", "path": str(media), "read_only": True},
    )
    assert bad.status_code == 400

    ok = tc.post(
        "/api/shares/smb/generate",
        json={"name": "Media_LAN", "path": str(media), "read_only": True},
    )
    assert ok.status_code == 200
    assert "[Media_LAN]" in ok.json()["smb_conf"]


def test_special_filename_rfc5987_content_disposition(client) -> None:
    tc, root = client
    from app.utils import safe_content_disposition

    fname = "Informe café #1 50%.txt"
    target = root / fname
    target.write_bytes(b"ok-special")

    res = tc.get("/api/fs/download", params={"path": str(target), "inline": "false"})
    assert res.status_code == 200
    assert res.content == b"ok-special"
    cd = res.headers["content-disposition"]
    assert "filename*=UTF-8''" in cd
    assert "%23" in cd
    assert "%25" in cd

    cd_q = safe_content_disposition("nota?.txt\r\nX-Evil: 1", inline=False)
    assert "\r" not in cd_q and "\n" not in cd_q
    assert "%3F" in cd_q


def test_share_verify_rate_limit(client) -> None:
    tc, root = client
    f = root / "rl.txt"
    f.write_text("secret", encoding="utf-8")
    created = tc.post("/api/shares", json={"path": str(f), "password": "right-password"})
    token = created.json()["share"]["token"]

    for _ in range(10):
        r = tc.post(f"/s/{token}/verify", json={"password": "wrong"})
        assert r.status_code == 401

    blocked = tc.post(f"/s/{token}/verify", json={"password": "wrong"})
    assert blocked.status_code == 429


def test_websocket_requires_auth_when_enabled(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from starlette.websockets import WebSocketDisconnect

    root_dir = tmp_path / "root_auth"
    data_dir = tmp_path / "data_auth"
    root_dir.mkdir(parents=True)
    data_dir.mkdir(parents=True)
    monkeypatch.setenv("ROOT_DIR", str(root_dir))
    monkeypatch.setenv("DATA_DIR", str(data_dir))
    monkeypatch.setenv("AUTH_ENABLED", "true")
    init_db()

    with TestClient(app) as tc:
        with pytest.raises(WebSocketDisconnect) as exc_info:
            with tc.websocket_connect("/ws/tasks"):
                pass
        assert exc_info.value.code == 1008


def test_drop_feature_removed(client) -> None:
    tc, _root = client
    res = tc.get("/api/drop/download/nonexistent")
    assert res.status_code == 404
    res_up = tc.post("/api/drop/upload")
    assert res_up.status_code in (404, 405)


def test_trash_lifecycle_restore_conflict_and_purge(client) -> None:
    from datetime import datetime, timedelta, timezone
    from app.database import get_db
    from app.routers.trash import purge_expired_trash

    tc, root = client
    target = root / "reporte.txt"
    target.write_text("v1", encoding="utf-8")

    res = tc.post("/api/fs/delete", json={"paths": [str(target)]})
    assert res.status_code == 200
    assert res.json()["trashed"] is True
    assert not target.exists()

    listed = tc.get("/api/trash")
    assert listed.status_code == 200
    items = listed.json()["items"]
    assert len(items) == 1
    item_id = items[0]["id"]
    assert items[0]["name"] == "reporte.txt"

    target.write_text("v2-conflict", encoding="utf-8")
    restored = tc.post("/api/trash/restore", json={"ids": [item_id]})
    assert restored.status_code == 200
    restored_path = Path(restored.json()["restored"][0]["restored_path"])
    assert restored_path.exists()
    assert restored_path != target
    assert restored_path.read_text(encoding="utf-8") == "v1"
    assert target.read_text(encoding="utf-8") == "v2-conflict"

    res2 = tc.post("/api/fs/delete", json={"paths": [str(target), str(restored_path)]})
    assert res2.status_code == 200
    ids = [i["id"] for i in tc.get("/api/trash").json()["items"]]
    assert len(ids) == 2

    del_one = tc.delete(f"/api/trash/{ids[0]}")
    assert del_one.status_code == 200
    assert len(tc.get("/api/trash").json()["items"]) == 1

    old_date = (datetime.now(timezone.utc) - timedelta(days=45)).isoformat()
    with get_db() as conn:
        conn.execute("UPDATE trash_items SET deleted_at = ? WHERE id = ?", (old_date, ids[1]))
    assert purge_expired_trash(30) == 1
    assert tc.get("/api/trash").json()["items"] == []

    perm_file = root / "temp.txt"
    perm_file.write_text("bye", encoding="utf-8")
    res_perm = tc.post("/api/fs/delete", json={"paths": [str(perm_file)], "permanent": True})
    assert res_perm.status_code == 200
    assert res_perm.json()["trashed"] is False
    assert not perm_file.exists()
    assert tc.get("/api/trash").json()["items"] == []


def test_disk_usage_analyzer(client, monkeypatch: pytest.MonkeyPatch) -> None:
    tc, root = client
    monkeypatch.setattr("app.routers.fs.get_allowed_roots", lambda *_args, **_kwargs: [root])

    big_dir = root / "BigFolder"
    small_dir = root / "SmallFolder"
    big_dir.mkdir()
    small_dir.mkdir()
    (big_dir / "big.bin").write_bytes(b"a" * 5000)
    (small_dir / "small.bin").write_bytes(b"b" * 500)

    res = tc.get("/api/fs/disk-usage", params={"path": str(root), "refresh": "true"})
    assert res.status_code == 200
    data = res.json()
    assert data["total_size"] == 5500
    assert data["entries"][0]["name"] == "BigFolder"
    assert data["entries"][0]["size"] == 5000
    assert data["entries"][0]["percent"] > 90.0

    outside = root.parent.parent / "outside_nonexistent_dir_xyz"
    bad = tc.get("/api/fs/disk-usage", params={"path": str(outside)})
    assert bad.status_code == 403


def test_disk_usage_progressive_scan(client, monkeypatch: pytest.MonkeyPatch) -> None:
    import time

    tc, root = client
    monkeypatch.setattr("app.routers.fs.get_allowed_roots", lambda *_args, **_kwargs: [root])

    big_dir = root / "Videos"
    docs_dir = root / "Docs"
    big_dir.mkdir()
    docs_dir.mkdir()
    (big_dir / "movie.bin").write_bytes(b"v" * 8000)
    (docs_dir / "note.txt").write_bytes(b"d" * 2000)

    start = tc.post("/api/fs/disk-usage/scan", json={"path": str(root), "refresh": True})
    assert start.status_code == 200
    payload = start.json()
    assert payload["cached"] is False
    task_id = payload["task_id"]
    assert task_id

    task_data = None
    for _ in range(50):
        poll = tc.get(f"/api/tasks/{task_id}")
        assert poll.status_code == 200
        task_data = poll.json()["task"]
        if task_data["status"] == "completed":
            break
        time.sleep(0.05)

    assert task_data is not None
    assert task_data["status"] == "completed"
    result = task_data["result"]
    assert result["scanning"] is False
    assert result["total_size"] == 10000
    assert result["entries"][0]["name"] == "Videos"
    assert result["entries"][0]["size"] == 8000

    cached_res = tc.post("/api/fs/disk-usage/scan", json={"path": str(root), "refresh": False})
    assert cached_res.status_code == 200
    cached_payload = cached_res.json()
    assert cached_payload["cached"] is True
    assert cached_payload["task_id"] is None
    assert cached_payload["result"]["total_size"] == 10000


def test_batch_rename_swap_and_collision(client, monkeypatch: pytest.MonkeyPatch) -> None:
    tc, root = client
    monkeypatch.setattr("app.routers.fs.get_allowed_roots", lambda *_args, **_kwargs: [root])

    a = root / "a.txt"
    b = root / "b.txt"
    a.write_text("alpha", encoding="utf-8")
    b.write_text("beta", encoding="utf-8")

    res = tc.post(
        "/api/fs/batch-rename",
        json={
            "items": [
                {"path": str(a), "new_name": "b.txt"},
                {"path": str(b), "new_name": "a.txt"},
            ]
        },
    )
    assert res.status_code == 200
    assert (root / "b.txt").read_text(encoding="utf-8") == "alpha"
    assert (root / "a.txt").read_text(encoding="utf-8") == "beta"

    dup = tc.post(
        "/api/fs/batch-rename",
        json={
            "items": [
                {"path": str(a), "new_name": "same.txt"},
                {"path": str(b), "new_name": "same.txt"},
            ]
        },
    )
    assert dup.status_code == 409


def test_office_preview_csv_and_docx(client, monkeypatch: pytest.MonkeyPatch) -> None:
    import zipfile

    tc, root = client
    monkeypatch.setattr("app.routers.fs.get_allowed_roots", lambda *_args, **_kwargs: [root])

    csv_file = root / "data.csv"
    csv_file.write_text("nombre,edad\nAna,28\nLuis,34\n", encoding="utf-8")
    res_csv = tc.get("/api/fs/office-preview", params={"path": str(csv_file)})
    assert res_csv.status_code == 200
    data_csv = res_csv.json()
    assert data_csv["kind"] == "sheet"
    assert data_csv["sheets"][0]["rows"][1] == ["Ana", "28"]

    docx_file = root / "doc.docx"
    doc_xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        '<w:body><w:p><w:r><w:t>Hola Kova</w:t></w:r></w:p></w:body></w:document>'
    )
    with zipfile.ZipFile(docx_file, "w") as zf:
        zf.writestr("word/document.xml", doc_xml)
    res_docx = tc.get("/api/fs/office-preview", params={"path": str(docx_file)})
    assert res_docx.status_code == 200
    data_docx = res_docx.json()
    assert data_docx["kind"] == "docx"
    assert data_docx["blocks"][0]["text"] == "Hola Kova"


def test_7z_archive_list_and_ssh_profiles(client, monkeypatch: pytest.MonkeyPatch) -> None:
    import py7zr

    tc, root = client
    monkeypatch.setattr("app.routers.fs.get_allowed_roots", lambda *_args, **_kwargs: [root])

    src = root / "hello.txt"
    src.write_text("contenido 7z", encoding="utf-8")
    arc = root / "pack.7z"
    with py7zr.SevenZipFile(arc, "w") as z7:
        z7.write(src, arcname="hello.txt")

    listed = tc.get("/api/fs/archive/list", params={"path": str(arc)})
    assert listed.status_code == 200
    assert any(e["name"] == "hello.txt" for e in listed.json()["entries"])

    created = tc.post(
        "/api/ssh/profiles",
        json={
            "name": "Lab",
            "host": "192.168.1.10",
            "port": 22,
            "username": "root",
            "remote_path": "/srv",
        },
    )
    assert created.status_code == 200
    pid = created.json()["profile"]["id"]

    profs = tc.get("/api/ssh/profiles")
    assert profs.status_code == 200
    assert any(p["id"] == pid and p["name"] == "Lab" for p in profs.json()["profiles"])

    deleted = tc.delete(f"/api/ssh/profiles/{pid}")
    assert deleted.status_code == 200


def test_stat_symlink_and_chown_validation(client, monkeypatch: pytest.MonkeyPatch) -> None:
    import os

    tc, root = client
    monkeypatch.setattr("app.routers.fs.get_allowed_roots", lambda *_args, **_kwargs: [root])

    real_file = root / "origen.txt"
    real_file.write_text("contenido", encoding="utf-8")

    st = tc.get("/api/fs/stat", params={"path": str(real_file)})
    assert st.status_code == 200
    item = st.json()["item"]
    assert "group" in item
    assert "can_chown" in item

    outside_target = root.parent.parent / "outside_secret.txt"
    bad_link = tc.post(
        "/api/fs/symlink",
        json={"parent_path": str(root), "name": "evil_link", "target_path": str(outside_target)},
    )
    assert bad_link.status_code == 403

    ok_link = tc.post(
        "/api/fs/symlink",
        json={"parent_path": str(root), "name": "valid_link", "target_path": str(real_file)},
    )
    if ok_link.status_code == 200:
        assert ok_link.json()["item"]["is_symlink"] is True
        assert ok_link.json()["item"]["symlink_target"] is not None
    elif os.name != "nt":
        pytest.fail(f"Expected symlink creation to succeed on POSIX, got {ok_link.status_code}: {ok_link.text}")

    bad_chown = tc.post("/api/fs/chown", json={"path": str(real_file)})
    assert bad_chown.status_code == 400


def test_checksum_and_duplicates_detector(client) -> None:
    import hashlib

    tc, root = client
    payload = b"Kova duplicate test payload " * 100
    expected_sha256 = hashlib.sha256(payload).hexdigest()
    expected_md5 = hashlib.md5(payload).hexdigest()

    dir_a = root / "DupA"
    dir_b = root / "DupB"
    dir_a.mkdir()
    dir_b.mkdir()
    f1 = dir_a / "one.bin"
    f2 = dir_b / "two.bin"
    f_unique = dir_a / "unique.bin"
    f1.write_bytes(payload)
    f2.write_bytes(payload)
    f_unique.write_bytes(b"different content " * 100)

    r_sha = tc.get("/api/fs/checksum", params={"path": str(f1), "algo": "sha256"})
    assert r_sha.status_code == 200
    assert r_sha.json()["hash"] == expected_sha256

    r_md5 = tc.get("/api/fs/checksum", params={"path": str(f1), "algo": "md5"})
    assert r_md5.status_code == 200
    assert r_md5.json()["hash"] == expected_md5

    r_dup = tc.post("/api/fs/duplicates", json={"path": str(root), "min_size": 100})
    assert r_dup.status_code == 200
    task_id = r_dup.json()["task_id"]

    task_data = None
    for _ in range(100):
        t_res = tc.get(f"/api/tasks/{task_id}")
        assert t_res.status_code == 200
        task_data = t_res.json()["task"]
        if task_data["status"] in {"completed", "error", "cancelled"}:
            break
        time.sleep(0.05)

    assert task_data is not None
    assert task_data["status"] == "completed"
    result = task_data["result"]
    assert result["total_groups"] == 1
    assert result["total_duplicate_files"] == 1
    assert result["total_wasted_bytes"] == len(payload)
    assert result["groups"][0]["hash"] == expected_sha256


def test_smb_status_urls_and_delete(client) -> None:
    tc, root = client
    media = root / "Media"
    media.mkdir()

    gen = tc.post(
        "/api/shares/smb/generate",
        json={"name": "MediaShare", "path": str(media), "read_only": False},
    )
    assert gen.status_code == 200

    st = tc.get("/api/shares/smb/status")
    assert st.status_code == 200
    smb_list = st.json()["smb_shares"]
    assert len(smb_list) == 1
    assert smb_list[0]["name"] == "MediaShare"
    assert smb_list[0]["windows_url"].endswith("\\MediaShare")
    assert smb_list[0]["unix_url"].endswith("/MediaShare")

    smb_id = smb_list[0]["id"]
    del_ok = tc.delete(f"/api/shares/smb/{smb_id}")
    assert del_ok.status_code == 200
    assert tc.get("/api/shares/smb/status").json()["smb_shares"] == []

    del_missing = tc.delete(f"/api/shares/smb/{smb_id}")
    assert del_missing.status_code == 404


def test_system_drives_endpoint(client) -> None:
    tc, _root = client
    res = tc.get("/api/system/drives")
    assert res.status_code == 200
    drives = res.json()["drives"]
    assert isinstance(drives, list)
    for d in drives:
        assert "path" in d
        assert "label" in d
        assert "fstype" in d


def test_archive_preview_and_slip_block(client) -> None:
    tc, root = client
    zpath = root / "sample.zip"
    with zipfile.ZipFile(zpath, "w") as zf:
        zf.writestr("docs/hello.txt", "hola zip")

    lst = tc.get("/api/fs/archive/list", params={"path": str(zpath)})
    assert lst.status_code == 200
    names = [e["name"] for e in lst.json()["entries"]]
    assert "docs/hello.txt" in names

    dl = tc.get("/api/fs/archive/download-entry", params={"path": str(zpath), "entry": "docs/hello.txt"})
    assert dl.status_code == 200
    assert dl.content == b"hola zip"

    bad = tc.get("/api/fs/archive/download-entry", params={"path": str(zpath), "entry": "../etc/passwd"})
    assert bad.status_code == 400


def test_advanced_search_with_filters_and_content(client) -> None:
    tc, root = client
    (root / "notes.md").write_text("Configurar servidor Linux con Docker", encoding="utf-8")
    (root / "other.txt").write_text("nada relevante", encoding="utf-8")

    r_ext = tc.get("/api/fs/search", params={"path": str(root), "q": "n", "ext": "md"})
    assert r_ext.status_code == 200
    assert [i["name"] for i in r_ext.json()["items"]] == ["notes.md"]

    r_content = tc.get("/api/fs/search", params={"path": str(root), "q": "docker", "content_search": "true"})
    assert r_content.status_code == 200
    assert [i["name"] for i in r_content.json()["items"]] == ["notes.md"]


def test_resumable_chunked_upload(client) -> None:
    tc, root = client
    init = tc.post(
        "/api/fs/upload/init",
        json={
            "destination": str(root),
            "filename": "big_test.bin",
            "total_size": 10,
            "total_chunks": 2,
            "chunk_size": 65536,
        },
    )
    assert init.status_code == 200
    uid = init.json()["upload_id"]

    c0 = tc.put(f"/api/fs/upload/{uid}/chunk?index=0", content=b"HELLO")
    assert c0.status_code == 200
    st = tc.get(f"/api/fs/upload/{uid}/status")
    assert st.json()["uploaded_chunks"] == [0]

    c1 = tc.put(f"/api/fs/upload/{uid}/chunk?index=1", content=b"WORLD")
    assert c1.status_code == 200

    done = tc.post(f"/api/fs/upload/{uid}/complete")
    assert done.status_code == 200
    assert (root / "big_test.bin").read_bytes() == b"HELLOWORLD"


def test_remote_download_blocks_loopback(client) -> None:
    tc, root = client
    res = tc.post(
        "/api/fs/remote-download",
        json={"url": "http://127.0.0.1:8080/api/health", "destination": str(root)},
    )
    assert res.status_code == 403


def test_subtitles_srt_to_vtt(client) -> None:
    tc, root = client
    vid = root / "pelicula.mp4"
    vid.write_bytes(b"fake")
    srt = root / "pelicula.es.srt"
    srt.write_text("1\n00:00:01,000 --> 00:00:03,000\nHola mundo\n", encoding="utf-8")

    subs = tc.get("/api/fs/subtitles", params={"path": str(vid)})
    assert subs.status_code == 200
    assert len(subs.json()["subtitles"]) == 1

    track = tc.get("/api/fs/subtitle-track", params={"path": str(srt)})
    assert track.status_code == 200
    assert track.text.startswith("WEBVTT")
    assert "00:00:01.000 --> 00:00:03.000" in track.text


def test_users_crud_audit_and_backups(client) -> None:
    tc, root = client
    src = root / "Documents"
    dst = root / "Backups"
    dst.mkdir()

    u_create = tc.post(
        "/api/users",
        json={"username": "invitado", "password": "secret", "role": "viewer", "allowed_paths": [str(src)]},
    )
    assert u_create.status_code == 200
    uid = u_create.json()["user"]["id"]
    assert u_create.json()["user"]["allowed_paths"] == [str(src)]

    assert tc.get("/api/users").status_code == 200
    assert tc.put(f"/api/users/{uid}", json={"role": "editor"}).json()["user"]["role"] == "editor"
    assert tc.delete(f"/api/users/{uid}").status_code == 200

    assert tc.get("/api/audit").status_code == 200
    csv_res = tc.get("/api/audit/export")
    assert csv_res.status_code == 200
    assert "timestamp" in csv_res.text

    (src / "a.txt").write_text("backup me", encoding="utf-8")
    bk = tc.post(
        "/api/backups",
        json={"name": "Docs", "source_path": str(src), "destination_path": str(dst), "schedule": "daily"},
    )
    assert bk.status_code == 200
    bk_id = bk.json()["job"]["id"]
    run_res = tc.post(f"/api/backups/{bk_id}/run")
    assert run_res.status_code == 200
    assert Path(run_res.json()["destination"]).exists()
    assert tc.delete(f"/api/backups/{bk_id}").status_code == 200


def test_user_allowed_paths_viewer_role_and_2fa_flow(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import time as _time
    from app.totp import _totp_at

    root_dir = tmp_path / "root_multi"
    data_dir = tmp_path / "data_multi"
    docs = root_dir / "Documents"
    downloads = root_dir / "Downloads"
    docs.mkdir(parents=True)
    downloads.mkdir(parents=True)
    (docs / "ok.txt").write_text("permitido", encoding="utf-8")
    (downloads / "no.txt").write_text("denegado", encoding="utf-8")

    monkeypatch.setenv("ROOT_DIR", str(root_dir))
    monkeypatch.setenv("DATA_DIR", str(data_dir))
    monkeypatch.setenv("AUTH_ENABLED", "true")
    init_db()

    with TestClient(app) as tc:
        s = tc.post("/api/auth/setup", json={"username": "admin", "password": "admin-password"})
        assert s.status_code == 200

        u = tc.post(
            "/api/users",
            json={
                "username": "lector",
                "password": "lector-password",
                "role": "viewer",
                "allowed_paths": [str(docs)],
            },
        )
        assert u.status_code == 200

        r_ren = tc.post("/api/fs/rename", json={"path": str(docs / "ok.txt"), "new_name": "ok2.txt"})
        assert r_ren.status_code == 200
        r_sh = tc.post("/api/shares", json={"path": str(docs / "ok2.txt")})
        assert r_sh.status_code == 200
        audit_actions = {row["action"] for row in tc.get("/api/audit").json()["logs"]}
        assert {"setup", "rename", "share_create"}.issubset(audit_actions)

        setup_2fa = tc.post("/api/auth/2fa/setup")
        assert setup_2fa.status_code == 200
        secret = setup_2fa.json()["secret"]
        valid_code = _totp_at(secret, int(_time.time()) // 30)
        en = tc.post("/api/auth/2fa/enable", json={"code": valid_code})
        assert en.status_code == 200
        recovery_code = en.json()["recovery_codes"][0]

        tc.post("/api/auth/logout")
        no_2fa = tc.post("/api/auth/login", json={"username": "admin", "password": "admin-password"})
        assert no_2fa.status_code == 401
        ok_totp = tc.post("/api/auth/login", json={"username": "admin", "password": "admin-password", "totp_code": valid_code})
        assert ok_totp.status_code == 200

        tc.post("/api/auth/logout")
        ok_rec = tc.post("/api/auth/login", json={"username": "admin", "password": "admin-password", "totp_code": recovery_code})
        assert ok_rec.status_code == 200
        tc.post("/api/auth/logout")
        reuse_rec = tc.post("/api/auth/login", json={"username": "admin", "password": "admin-password", "totp_code": recovery_code})
        assert reuse_rec.status_code == 401

        v_login = tc.post("/api/auth/login", json={"username": "lector", "password": "lector-password"})
        assert v_login.status_code == 200
        assert tc.get("/api/fs/list", params={"path": str(docs)}).status_code == 200
        assert tc.get("/api/fs/list", params={"path": str(downloads)}).status_code == 403
        assert tc.post("/api/fs/mkdir", json={"parent_path": str(docs), "name": "blocked"}).status_code == 403
        assert tc.post("/api/fs/delete", json={"paths": [str(docs / "ok2.txt")]}).status_code == 403


def test_media_probe_and_subtitle_shift(client, monkeypatch: pytest.MonkeyPatch) -> None:
    from app.routers.media import shift_vtt_timestamps

    tc, root = client
    monkeypatch.setattr("app.routers.media.get_allowed_roots", lambda *_args, **_kwargs: [root])

    vid = root / "movie.mkv"
    vid.write_bytes(b"fake-mkv")
    srt = root / "movie.es.srt"
    srt.write_text(
        "1\n00:00:01,000 --> 00:00:03,000\nAntes\n\n2\n00:00:10,500 --> 00:00:12,000\nDespues\n",
        encoding="utf-8",
    )

    probe = tc.get("/api/media/probe", params={"path": str(vid)})
    assert probe.status_code == 200
    data = probe.json()
    assert "audio_tracks" in data
    assert "subtitle_tracks" in data
    assert any(s["source"] == "external" and s["name"] == "movie.es.srt" for s in data["subtitle_tracks"])

    outside = root.parent.parent / "secret.mkv"
    assert tc.get("/api/media/probe", params={"path": str(outside)}).status_code == 403

    vtt = "WEBVTT\n\n00:00:02.000 --> 00:00:04.000\nOld\n\n00:00:12.500 --> 00:00:15.000\nNew\n"
    shifted = shift_vtt_timestamps(vtt, 10.0)
    assert "Old" not in shifted
    assert "00:00:02.500 --> 00:00:05.000" in shifted
    assert "New" in shifted

    track = tc.get("/api/fs/subtitle-track", params={"path": str(srt), "offset": "5.0"})
    assert track.status_code == 200
    assert "Antes" not in track.text
    assert "00:00:05.500 --> 00:00:07.000" in track.text


def test_security_hardening_locations_trash_and_ssrf(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from fastapi import HTTPException
    from app.utils import validate_outbound_url

    for bad_url in ("http://127.0.0.1:8080/secret", "http://169.254.169.254/latest/meta-data/"):
        with pytest.raises(HTTPException) as exc_info:
            validate_outbound_url(bad_url)
        assert exc_info.value.status_code == 403

    root_dir = tmp_path / "root_sec"
    data_dir = tmp_path / "data_sec"
    docs = root_dir / "Documents"
    downloads = root_dir / "Downloads"
    docs.mkdir(parents=True)
    downloads.mkdir(parents=True)
    (downloads / "admin_only.txt").write_text("privado", encoding="utf-8")

    monkeypatch.setenv("ROOT_DIR", str(root_dir))
    monkeypatch.setenv("DATA_DIR", str(data_dir))
    monkeypatch.setenv("AUTH_ENABLED", "true")
    init_db()

    with TestClient(app) as tc:
        assert tc.post("/api/auth/setup", json={"username": "admin", "password": "admin-password"}).status_code == 200
        assert tc.post("/api/fs/delete", json={"paths": [str(downloads / "admin_only.txt")]}).status_code == 200
        trash_id = tc.get("/api/trash").json()["items"][0]["id"]

        assert (
            tc.post(
                "/api/users",
                json={"username": "visor", "password": "visor-password", "role": "viewer", "allowed_paths": [str(docs)]},
            ).status_code
            == 200
        )
        tc.post("/api/auth/logout")
        assert tc.post("/api/auth/login", json={"username": "visor", "password": "visor-password"}).status_code == 200

        assert tc.post("/api/locations", json={"label": "Hack", "path": str(downloads)}).status_code == 403
        assert tc.post("/api/sidebar/bookmarks", json={"label": "Hack", "path": str(downloads)}).status_code == 403

        assert tc.get("/api/trash").json()["items"] == []
        assert tc.delete(f"/api/trash/{trash_id}").status_code == 403


def test_file_drop_upload_only_share(client) -> None:
    tc, root = client
    inbox = root / "Inbox"
    inbox.mkdir()
    (inbox / "existing_secret.txt").write_text("no mostrar", encoding="utf-8")

    created = tc.post(
        "/api/shares",
        json={"path": str(inbox), "name": "Buzón", "mode": "upload", "max_upload_mb": 1},
    )
    assert created.status_code == 200
    token = created.json()["share"]["token"]
    assert created.json()["share"]["mode"] == "upload"

    info = tc.get(f"/api/public/shares/{token}")
    assert info.status_code == 200
    assert info.json()["mode"] == "upload"
    assert "items" not in info.json()

    assert tc.get(f"/s/{token}/download").status_code == 403

    up_ok = tc.post(
        f"/s/{token}/upload",
        files={"file": ("nota.txt", b"hola buzon", "text/plain")},
    )
    assert up_ok.status_code == 200
    assert (inbox / "nota.txt").read_bytes() == b"hola buzon"

    too_big = b"x" * (1024 * 1024 + 10)
    up_big = tc.post(
        f"/s/{token}/upload",
        files={"file": ("grande.bin", too_big, "application/octet-stream")},
    )
    assert up_big.status_code == 413
    assert not (inbox / "grande.bin").exists()


def test_fts5_search_index(client) -> None:
    from app.routers.search_index import rebuild_search_index

    tc, root = client
    (root / "factura_enero_2026.pdf").write_bytes(b"%PDF")
    (root / "foto_vacaciones.jpg").write_bytes(b"\xff\xd8")

    count = rebuild_search_index(root)
    assert count >= 2

    st = tc.get("/api/fs/search/index-status")
    assert st.status_code == 200
    assert st.json()["indexed"] is True
    assert st.json()["file_count"] == count

    srch = tc.get("/api/fs/search", params={"path": str(root), "q": "factura"})
    assert srch.status_code == 200
    assert srch.json().get("source") == "fts5"
    assert [i["name"] for i in srch.json()["items"]] == ["factura_enero_2026.pdf"]


def test_public_url_single_and_admin_recovery(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from app.config import get_settings
    from app.database import get_db

    root = tmp_path / "srv"
    data = tmp_path / "data"
    root.mkdir()
    data.mkdir()

    monkeypatch.setenv("ROOT_DIR", str(root))
    monkeypatch.setenv("DATA_DIR", str(data))
    monkeypatch.setenv("AUTH_ENABLED", "true")
    monkeypatch.setenv("PUBLIC_URL", "https://kova.ejemplo.com/")
    monkeypatch.delenv("PUBLIC_URLS", raising=False)

    s = get_settings()
    assert s.public_url == "https://kova.ejemplo.com"
    assert s.public_urls == ["https://kova.ejemplo.com"]

    with TestClient(app) as tc:
        assert tc.post("/api/auth/setup", json={"username": "admin", "password": "secret"}).status_code == 200

        u_res = tc.post(
            "/api/users",
            json={"username": "carlos", "password": "password1", "role": "editor", "allowed_paths": [str(root)]},
        )
        assert u_res.status_code == 200
        uid = u_res.json()["user"]["id"]

        with get_db() as conn:
            conn.execute("UPDATE users SET totp_enabled = 1, totp_secret = 'ABCDEF' WHERE id = ?", (uid,))
            conn.execute(
                """
                INSERT INTO passkeys (user_id, credential_id, public_key, sign_count, name, created_at)
                VALUES (?, 'cred123', 'pub123', 0, 'Mi Laptop', '2026-01-01T00:00:00+00:00')
                """,
                (uid,),
            )

        listed = tc.get("/api/users").json()["users"]
        carlos = next(u for u in listed if u["id"] == uid)
        assert carlos["totp_enabled"] is True
        assert carlos["passkey_count"] == 1

        assert tc.post(f"/api/users/{uid}/reset-2fa").status_code == 200
        assert tc.delete(f"/api/users/{uid}/passkeys").status_code == 200
        assert tc.put(f"/api/users/{uid}", json={"password": "newpassword"}).status_code == 200

        listed2 = tc.get("/api/users").json()["users"]
        carlos2 = next(u for u in listed2 if u["id"] == uid)
        assert carlos2["totp_enabled"] is False
        assert carlos2["passkey_count"] == 0

        assert tc.get("/api/auth/passkeys").status_code == 200
        opts = tc.post("/api/auth/passkeys/register/options", json={"name": "MacBook"})
        assert opts.status_code == 200
        assert opts.json()["challenge_id"]
        assert opts.json()["options"]["rp"]["id"]

        tc.post("/api/auth/logout")
        assert tc.post("/api/auth/login", json={"username": "carlos", "password": "newpassword"}).status_code == 200
        assert tc.post(f"/api/users/{uid}/reset-2fa").status_code == 403
        assert tc.delete(f"/api/users/{uid}/passkeys").status_code == 403


def test_file_revisions_history_and_restore(client) -> None:
    tc, root = client
    note = root / "config.conf"
    note.write_text("v1=true\n", encoding="utf-8")

    # Guardar v2 crea revisión de v1
    assert tc.put("/api/fs/content", json={"path": str(note), "content": "v2=true\n"}).status_code == 200
    # Guardar v3 crea revisión de v2
    assert tc.put("/api/fs/content", json={"path": str(note), "content": "v3=true\n"}).status_code == 200

    revs_res = tc.get("/api/fs/revisions", params={"path": str(note)})
    assert revs_res.status_code == 200, revs_res.text
    revs = revs_res.json()["revisions"]
    assert len(revs) == 2

    # La revisión más antigua debe contener v1
    oldest_id = revs[-1]["id"]
    rev_detail = tc.get(f"/api/fs/revisions/{oldest_id}")
    assert rev_detail.status_code == 200
    assert rev_detail.json()["content"] == "v1=true\n"

    restored = tc.post(f"/api/fs/revisions/{oldest_id}/restore")
    assert restored.status_code == 200
    assert restored.json()["content"] == "v1=true\n"
    assert note.read_text(encoding="utf-8") == "v1=true\n"


def test_file_tags_crud_and_filter(client) -> None:
    tc, root = client
    doc = root / "report.txt"
    doc.write_text("data", encoding="utf-8")

    assign = tc.post("/api/tags/assign", json={"path": str(doc), "tag": "Trabajo", "color": "#2563EB"})
    assert assign.status_code == 200, assign.text

    tags_list = tc.get("/api/tags")
    assert tags_list.status_code == 200
    assert any(t["tag"] == "Trabajo" and t["count"] == 1 for t in tags_list.json()["tags"])

    path_tags = tc.get("/api/tags/path", params={"path": str(doc)})
    assert path_tags.status_code == 200
    assert path_tags.json()["tags"][0]["tag"] == "Trabajo"

    filtered = tc.get("/api/tags/files", params={"tag": "Trabajo"})
    assert filtered.status_code == 200
    assert any(it["name"] == "report.txt" for it in filtered.json()["items"])

    rm = tc.request("DELETE", "/api/tags/assign", json={"path": str(doc), "tag": "Trabajo"})
    assert rm.status_code == 200
    assert tc.get("/api/tags").json()["tags"] == []

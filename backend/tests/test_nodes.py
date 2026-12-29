from __future__ import annotations

import os
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi.testclient import TestClient

from app.database import init_db
from app.main import app


@pytest.fixture()
def env_setup(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    root_dir = tmp_path / "root"
    data_dir = tmp_path / "data"
    root_dir.mkdir(parents=True, exist_ok=True)
    data_dir.mkdir(parents=True, exist_ok=True)
    (root_dir / "hello.txt").write_text("hola agente", encoding="utf-8")

    monkeypatch.setenv("ROOT_DIR", str(root_dir))
    monkeypatch.setenv("DATA_DIR", str(data_dir))
    monkeypatch.setenv("AUTH_ENABLED", "true")
    monkeypatch.setenv("JWT_SECRET", "test-secret-nodes-1234567890-abcdef-secure")
    monkeypatch.setenv("KOVA_MODE", "server")
    monkeypatch.setenv("AGENT_TOKEN", "")
    init_db()
    yield {"root_dir": root_dir, "data_dir": data_dir}


def _setup_admin(client: TestClient) -> None:
    res = client.post("/api/auth/setup", json={"username": "admin", "password": "Password123!"})
    assert res.status_code == 200, res.text


def test_nodes_crud_admin_and_token_hidden(env_setup):
    with TestClient(app) as client:
        assert client.get("/api/nodes").status_code == 401
        _setup_admin(client)

        create = client.post(
            "/api/nodes",
            json={"name": "VPS-01", "url": "http://10.0.0.5:8909/"},
        )
        assert create.status_code == 200, create.text
        data = create.json()
        assert data["node"]["name"] == "VPS-01"
        assert data["node"]["url"] == "http://10.0.0.5:8909"
        assert data["token"]
        assert "KOVA_MODE=agent" in data["docker_compose"]
        assert data["token"] in data["docker_compose"]
        assert '"8909:8909"' in data["docker_compose"]
        assert "PORT=8909" in data["docker_compose"]
        assert "kova_agent_data:/app/data" in data["docker_compose"]
        assert "volumes:\n  kova_agent_data:" in data["docker_compose"]
        assert "KOVA_MODE=agent" in data["env_file"]
        assert f"AGENT_TOKEN={data['token']}" in data["env_file"]
        assert "PORT=8909" in data["env_file"]

        listed = client.get("/api/nodes")
        assert listed.status_code == 200
        nodes = listed.json()["nodes"]
        assert len(nodes) == 1
        assert "token" not in nodes[0]

        node_id = nodes[0]["id"]
        compose_res = client.get(f"/api/nodes/{node_id}/compose")
        assert compose_res.status_code == 200, compose_res.text
        compose_data = compose_res.json()
        assert compose_data["id"] == node_id
        assert compose_data["name"] == "VPS-01"
        assert compose_data["token"] == data["token"]
        assert '"8909:8909"' in compose_data["docker_compose"]
        assert "KOVA_MODE=agent" in compose_data["env_file"]
        assert f"AGENT_TOKEN={data['token']}" in compose_data["env_file"]
        assert "PORT=8909" in compose_data["env_file"]

        create_default = client.post(
            "/api/nodes",
            json={"name": "VPS-DEFAULT", "url": "http://10.0.0.5"},
        )
        assert create_default.status_code == 200, create_default.text
        default_data = create_default.json()
        assert '"8909:8909"' in default_data["docker_compose"]
        assert "PORT=8909" in default_data["env_file"]
        default_id = default_data["node"]["id"]

        update_keep = client.put(
            f"/api/nodes/{node_id}",
            json={"name": "VPS-01-EDITED", "url": "http://10.0.0.9:9001/"},
        )
        assert update_keep.status_code == 200, update_keep.text
        upd_data = update_keep.json()
        assert upd_data["node"]["name"] == "VPS-01-EDITED"
        assert upd_data["node"]["url"] == "http://10.0.0.9:9001"
        assert upd_data["token"] == data["token"]
        assert '"9001:9001"' in upd_data["docker_compose"]
        assert "PORT=9001" in upd_data["env_file"]

        update_tok = client.put(
            f"/api/nodes/{node_id}",
            json={"name": "VPS-01-EDITED", "url": "http://10.0.0.9:9001", "token": "custom-tok-123"},
        )
        assert update_tok.status_code == 200, update_tok.text
        assert update_tok.json()["token"] == "custom-tok-123"
        assert "AGENT_TOKEN=custom-tok-123" in update_tok.json()["env_file"]

        conflict = client.put(
            f"/api/nodes/{node_id}",
            json={"name": "VPS-DEFAULT", "url": "http://10.0.0.9:9001"},
        )
        assert conflict.status_code == 409

        assert client.delete(f"/api/nodes/{default_id}").status_code == 200
        delete_res = client.delete(f"/api/nodes/{node_id}")
        assert delete_res.status_code == 200
        assert client.get("/api/nodes").json()["nodes"] == []


def test_agent_mode_auth_and_rbac(env_setup, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("KOVA_MODE", "agent")
    monkeypatch.setenv("AGENT_TOKEN", "")
    root = env_setup["root_dir"]

    with TestClient(app) as client:
        res_unconfigured = client.get("/api/agent/ping")
        assert res_unconfigured.status_code == 503

        monkeypatch.setenv("AGENT_TOKEN", "super-agent-secret")
        assert client.get("/api/agent/ping").status_code == 401
        assert client.get("/api/agent/ping", headers={"X-Kova-Agent-Token": "wrong"}).status_code == 401

        ping = client.get(
            "/api/agent/ping",
            headers={"X-Kova-Agent-Token": "super-agent-secret", "X-Kova-Forwarded-Role": "viewer"},
        )
        assert ping.status_code == 200
        assert ping.json()["mode"] == "agent"

        assert client.get("/").status_code == 404

        listed = client.get(
            "/api/fs/list",
            params={"path": str(root)},
            headers={"X-Kova-Agent-Token": "super-agent-secret", "X-Kova-Forwarded-Role": "viewer"},
        )
        assert listed.status_code == 200
        assert any(it["name"] == "hello.txt" for it in listed.json()["items"])

        viewer_mkdir = client.post(
            "/api/fs/mkdir",
            json={"parent_path": str(root), "name": "blocked"},
            headers={"X-Kova-Agent-Token": "super-agent-secret", "X-Kova-Forwarded-Role": "viewer"},
        )
        assert viewer_mkdir.status_code == 403

        editor_mkdir = client.post(
            "/api/fs/mkdir",
            json={"parent_path": str(root), "name": "allowed"},
            headers={"X-Kova-Agent-Token": "super-agent-secret", "X-Kova-Forwarded-Role": "editor"},
        )
        assert editor_mkdir.status_code == 200
        assert (root / "allowed").is_dir()


def test_proxy_forwards_system_info_and_never_proxies_nodes(env_setup):
    with TestClient(app) as client:
        _setup_admin(client)
        created = client.post(
            "/api/nodes",
            json={"name": "NAS-01", "url": "http://192.168.1.99:8090", "token": "nas-tok"},
        )
        node_id = created.json()["node"]["id"]

        mock_res = MagicMock()
        mock_res.status_code = 200
        mock_res.headers = {"content-type": "application/json"}

        async def _aiter_raw():
            yield b'{"app_name":"Kova","root_dir":"/remote-host"}'

        mock_res.aiter_raw = _aiter_raw
        mock_res.aclose = AsyncMock()

        mock_client = MagicMock()
        mock_client.build_request = MagicMock(return_value=MagicMock())
        mock_client.send = AsyncMock(return_value=mock_res)
        mock_client.aclose = AsyncMock()

        with patch("app.routers.nodes.httpx.AsyncClient", return_value=mock_client):
            proxied = client.get("/api/system/info", headers={"X-Kova-Node": str(node_id)})
            assert proxied.status_code == 200
            assert proxied.json()["root_dir"] == "/remote-host"
            call_kwargs = mock_client.build_request.call_args.kwargs
            assert call_kwargs["url"] == "http://192.168.1.99:8090/api/system/info"
            assert call_kwargs["headers"]["X-Kova-Agent-Token"] == "nas-tok"
            assert call_kwargs["headers"]["X-Kova-Forwarded-Role"] == "admin"

        nodes_res = client.get("/api/nodes", headers={"X-Kova-Node": str(node_id)})
        assert nodes_res.status_code == 200
        assert len(nodes_res.json()["nodes"]) == 1


def test_user_allowed_nodes_and_audit_limits(env_setup):
    with TestClient(app) as client:
        _setup_admin(client)
        created = client.post(
            "/api/nodes",
            json={"name": "EDGE-01", "url": "http://192.168.1.55:8909", "token": "edge-tok"},
        )
        node_id = created.json()["node"]["id"]

        user_res = client.post(
            "/api/users",
            json={
                "username": "alice",
                "password": "Password123!",
                "role": "editor",
                "allowed_paths": [str(env_setup["root_dir"])],
                "allowed_nodes": [],
            },
        )
        assert user_res.status_code == 200, user_res.text
        alice_id = user_res.json()["user"]["id"]
        assert user_res.json()["user"]["allowed_nodes"] == []

        with TestClient(app) as alice_client:
            login = alice_client.post(
                "/api/auth/login",
                json={"username": "alice", "password": "Password123!"},
            )
            assert login.status_code == 200
            assert alice_client.get("/api/nodes").json()["nodes"] == []
            denied = alice_client.get("/api/system/info", headers={"X-Kova-Node": str(node_id)})
            assert denied.status_code == 403

            upd = client.put(
                f"/api/users/{alice_id}",
                json={"allowed_nodes": [node_id]},
            )
            assert upd.status_code == 200
            assert upd.json()["user"]["allowed_nodes"] == [node_id]

            visible = alice_client.get("/api/nodes").json()["nodes"]
            assert len(visible) == 1
            assert visible[0]["id"] == node_id

            mock_res = MagicMock()
            mock_res.status_code = 200
            mock_res.headers = {"content-type": "application/json"}

            async def _aiter_raw():
                yield b'{"ok":true}'

            mock_res.aiter_raw = _aiter_raw
            mock_res.aclose = AsyncMock()

            mock_client = MagicMock()
            mock_client.build_request = MagicMock(return_value=MagicMock())
            mock_client.send = AsyncMock(return_value=mock_res)
            mock_client.aclose = AsyncMock()

            with patch("app.routers.nodes.httpx.AsyncClient", return_value=mock_client):
                allowed = alice_client.get("/api/system/info", headers={"X-Kova-Node": str(node_id)})
                assert allowed.status_code == 200

        from app.database import log_audit
        for i in range(60):
            log_audit("test_action", username="admin", details=f"entry {i}")

        audit_list = client.get("/api/audit")
        assert audit_list.status_code == 200
        assert len(audit_list.json()["logs"]) == 50

        csv_res = client.get("/api/audit/export")
        assert csv_res.status_code == 200
        csv_lines = [ln for ln in csv_res.text.splitlines() if ln.strip()]
        assert len(csv_lines) >= 61


def test_agent_allowed_paths_enforcement_and_forwarding(env_setup, monkeypatch: pytest.MonkeyPatch):
    import json
    from app.routers import nodes as nodes_router

    root = env_setup["root_dir"]
    allowed_dir = root / "allowed_zone"
    forbidden_dir = root / "forbidden_zone"
    allowed_dir.mkdir(parents=True, exist_ok=True)
    forbidden_dir.mkdir(parents=True, exist_ok=True)
    (allowed_dir / "ok.txt").write_text("ok", encoding="utf-8")
    (forbidden_dir / "secret.txt").write_text("secret", encoding="utf-8")

    # 1. En modo agente, las peticiones con X-Kova-Forwarded-Paths quedan confinadas
    monkeypatch.setenv("KOVA_MODE", "agent")
    monkeypatch.setenv("AGENT_TOKEN", "zone-agent-tok")
    headers = {
        "X-Kova-Agent-Token": "zone-agent-tok",
        "X-Kova-Forwarded-Role": "editor",
        "X-Kova-Forwarded-User": "bob",
        "X-Kova-Forwarded-Paths": json.dumps([str(allowed_dir)]),
    }
    with TestClient(app) as client:
        ok_list = client.get("/api/fs/list", params={"path": str(allowed_dir)}, headers=headers)
        assert ok_list.status_code == 200
        assert any(i["name"] == "ok.txt" for i in ok_list.json()["items"])

        denied_list = client.get("/api/fs/list", params={"path": str(forbidden_dir)}, headers=headers)
        assert denied_list.status_code == 403

        denied_mkdir = client.post(
            "/api/fs/mkdir",
            json={"parent_path": str(forbidden_dir), "name": "hack"},
            headers=headers,
        )
        assert denied_mkdir.status_code == 403

    # 2. En modo server, proxy_http_to_node reenvía X-Kova-Forwarded-Paths para usuarios no-admin
    monkeypatch.setenv("KOVA_MODE", "server")
    monkeypatch.setenv("AGENT_TOKEN", "")
    nodes_router._proxy_client = None
    with TestClient(app) as admin_client:
        _setup_admin(admin_client)
        node_res = admin_client.post(
            "/api/nodes",
            json={"name": "ZONE-NODE", "url": "http://192.168.1.77:8909", "token": "zone-tok"},
        )
        node_id = node_res.json()["node"]["id"]
        u_res = admin_client.post(
            "/api/users",
            json={
                "username": "bob",
                "password": "Password123!",
                "role": "editor",
                "allowed_paths": [str(allowed_dir)],
                "allowed_nodes": [node_id],
            },
        )
        assert u_res.status_code == 200

        with TestClient(app) as bob_client:
            assert bob_client.post("/api/auth/login", json={"username": "bob", "password": "Password123!"}).status_code == 200

            mock_res = MagicMock()
            mock_res.status_code = 200
            mock_res.headers = {"content-type": "application/json"}

            async def _aiter_raw():
                yield b'{"ok":true}'

            mock_res.aiter_raw = _aiter_raw
            mock_res.aclose = AsyncMock()

            mock_client = MagicMock()
            mock_client.is_closed = False
            mock_client.build_request = MagicMock(return_value=MagicMock())
            mock_client.send = AsyncMock(return_value=mock_res)
            mock_client.aclose = AsyncMock()

            nodes_router._proxy_client = None
            with patch("app.routers.nodes.httpx.AsyncClient", return_value=mock_client):
                proxied = bob_client.get(
                    "/api/system/info",
                    headers={"X-Kova-Node": str(node_id)},
                )
                assert proxied.status_code == 200
                fwd_headers = mock_client.build_request.call_args.kwargs["headers"]
                assert fwd_headers["X-Kova-Forwarded-Role"] == "editor"
                assert json.loads(fwd_headers["X-Kova-Forwarded-Paths"]) == [str(allowed_dir)]
            nodes_router._proxy_client = None


def test_cross_server_transfer_permissions_and_upload(env_setup):
    import asyncio
    from app.routers import nodes as nodes_router
    from app.tasks import task_manager

    root = env_setup["root_dir"]
    src_file = root / "hello.txt"
    assert src_file.is_file()

    with TestClient(app) as admin_client:
        _setup_admin(admin_client)
        node_res = admin_client.post(
            "/api/nodes",
            json={"name": "REMOTE-01", "url": "http://192.168.1.88:8909", "token": "rem-tok"},
        )
        node_id = node_res.json()["node"]["id"]

        # Usuario sin acceso al nodo destino recibe 403
        admin_client.post(
            "/api/users",
            json={
                "username": "charlie",
                "password": "Password123!",
                "role": "editor",
                "allowed_paths": [str(root)],
                "allowed_nodes": [],
            },
        )
        with TestClient(app) as charlie_client:
            assert charlie_client.post(
                "/api/auth/login",
                json={"username": "charlie", "password": "Password123!"},
            ).status_code == 200
            denied = charlie_client.post(
                "/api/nodes/transfer",
                json={
                    "source_node_id": None,
                    "source_paths": [str(src_file)],
                    "dest_node_id": node_id,
                    "dest_dir": "/host/tmp",
                    "mode": "copy",
                },
            )
            assert denied.status_code == 403

        # Admin lanza transferencia local -> agente remoto (mockeando httpx upload)
        mock_up = MagicMock()
        mock_up.status_code = 200
        mock_up.raise_for_status = MagicMock()
        mock_client = MagicMock()
        mock_client.is_closed = False
        mock_client.post = AsyncMock(return_value=mock_up)

        nodes_router._proxy_client = mock_client
        try:
            payload = nodes_router.NodeTransferPayload(
                source_node_id=None,
                source_paths=[str(src_file)],
                dest_node_id=node_id,
                dest_dir="/host/tmp",
                mode="copy",
            )
            task = task_manager.create_task("node_transfer", "test transfer")
            user = {"id": 1, "username": "admin", "role": "admin", "allowed_paths": [], "allowed_nodes": []}
            dst_node = nodes_router.get_active_node(node_id)
            asyncio.run(nodes_router._run_node_transfer(task.id, payload, user, True, None, dst_node))
            assert task.status == "completed", task.error
            assert task.progress == 100.0
            mock_client.post.assert_called_once()
            call_args = mock_client.post.call_args
            assert call_args.args[0] == "http://192.168.1.88:8909/api/fs/upload"
            assert call_args.kwargs["headers"]["X-Kova-Agent-Token"] == "rem-tok"
        finally:
            nodes_router._proxy_client = None


def test_remote_backup_job_uploads_to_agent(env_setup):
    root = env_setup["root_dir"]
    src_file = root / "hello.txt"

    with TestClient(app) as client:
        _setup_admin(client)
        node_res = client.post(
            "/api/nodes",
            json={"name": "BK-NODE", "url": "http://192.168.1.90:8909", "token": "bk-tok"},
        )
        node_id = node_res.json()["node"]["id"]

        created = client.post(
            "/api/backups",
            json={
                "name": "Remote Hello",
                "source_path": str(src_file),
                "destination_path": "/host/backups",
                "schedule": "daily",
                "dest_node_id": node_id,
            },
        )
        assert created.status_code == 200, created.text
        job_id = created.json()["job"]["id"]
        assert created.json()["job"]["dest_node_id"] == node_id

        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.raise_for_status = MagicMock()
        mock_http = MagicMock()
        mock_http.__enter__ = MagicMock(return_value=mock_http)
        mock_http.__exit__ = MagicMock(return_value=False)
        mock_http.post = MagicMock(return_value=mock_resp)

        with patch("app.routers.backups.httpx.Client", return_value=mock_http):
            ran = client.post(f"/api/backups/{job_id}/run")
            assert ran.status_code == 200, ran.text
            assert ran.json()["destination"].startswith("BK-NODE:/host/backups/")
            mock_http.post.assert_called_once()
            assert mock_http.post.call_args.args[0] == "http://192.168.1.90:8909/api/fs/upload"
            assert mock_http.post.call_args.kwargs["headers"]["X-Kova-Agent-Token"] == "bk-tok"
            assert mock_http.post.call_args.kwargs["headers"]["X-Kova-Forwarded-Role"] == "admin"

        # Backup creado por un editor debe propagar rol 'editor' y allowed_paths, nunca 'admin'
        client.post(
            "/api/users",
            json={
                "username": "bkeditor",
                "password": "Password123!",
                "role": "editor",
                "allowed_paths": [str(root)],
                "allowed_nodes": [node_id],
            },
        )
        with TestClient(app) as ed_client:
            assert ed_client.post("/api/auth/login", json={"username": "bkeditor", "password": "Password123!"}).status_code == 200
            ed_job = ed_client.post(
                "/api/backups",
                json={
                    "name": "Editor Remote BK",
                    "source_path": str(src_file),
                    "destination_path": str(root),
                    "schedule": "daily",
                    "dest_node_id": node_id,
                },
            )
            assert ed_job.status_code == 200, ed_job.text
            ed_job_id = ed_job.json()["job"]["id"]
            mock_http.post.reset_mock()
            with patch("app.routers.backups.httpx.Client", return_value=mock_http):
                ed_ran = ed_client.post(f"/api/backups/{ed_job_id}/run")
                assert ed_ran.status_code == 200, ed_ran.text
                hdrs = mock_http.post.call_args.kwargs["headers"]
                assert hdrs["X-Kova-Forwarded-Role"] == "editor"
                assert "X-Kova-Forwarded-Paths" in hdrs


def test_remote_agent_public_share_lifecycle(env_setup):
    from app.routers import nodes as nodes_router

    with TestClient(app) as client:
        _setup_admin(client)
        node_res = client.post(
            "/api/nodes",
            json={"name": "ubuntu", "url": "http://192.168.1.50:8909", "token": "ub-tok"},
        )
        node_id = node_res.json()["node"]["id"]

        remote_stat_dir = MagicMock(status_code=200)
        remote_stat_dir.json = MagicMock(return_value={
            "item": {"name": "Anime", "path": "/host/DATA/HDD_2/Anime", "is_dir": True, "size": 0, "mtime": 100}
        })
        remote_list = MagicMock(status_code=200)
        remote_list.json = MagicMock(return_value={
            "items": [{"name": "ep1.mkv", "path": "/host/DATA/HDD_2/Anime/ep1.mkv", "is_dir": False, "size": 42, "mtime": 200}]
        })
        remote_stat_file = MagicMock(status_code=200)
        remote_stat_file.json = MagicMock(return_value={
            "item": {"name": "ep1.mkv", "path": "/host/DATA/HDD_2/Anime/ep1.mkv", "is_dir": False, "size": 5, "mtime": 200}
        })
        remote_dl_res = MagicMock(status_code=200)
        remote_dl_res.aclose = AsyncMock()

        async def _aiter_raw():
            yield b"hello"

        remote_dl_res.aiter_raw = _aiter_raw

        mock_client = MagicMock()
        mock_client.is_closed = False

        async def _fake_get(url, params=None, headers=None):
            assert headers["X-Kova-Agent-Token"] == "ub-tok"
            if url.endswith("/api/fs/stat"):
                if params["path"].endswith("ep1.mkv"):
                    return remote_stat_file
                return remote_stat_dir
            if url.endswith("/api/fs/list"):
                return remote_list
            raise AssertionError(f"Unexpected URL: {url}")

        mock_client.get = AsyncMock(side_effect=_fake_get)
        mock_client.build_request = MagicMock(return_value=MagicMock())
        mock_client.send = AsyncMock(return_value=remote_dl_res)
        mock_client.post = AsyncMock(return_value=MagicMock(status_code=200))

        nodes_router._proxy_client = mock_client
        try:
            created = client.post(
                "/api/shares",
                json={"path": "/host/DATA/HDD_2/Anime", "name": "Anime", "mode": "download"},
                headers={"X-Kova-Node": str(node_id)},
            )
            assert created.status_code == 200, created.text
            share = created.json()["share"]
            assert share["node_id"] == node_id
            assert share["node_name"] == "ubuntu"
            assert share["is_dir"] is True
            token = share["token"]

            listed = client.get("/api/shares").json()["shares"]
            assert listed[0]["node_name"] == "ubuntu"

            info = client.get(f"/api/public/shares/{token}")
            assert info.status_code == 200, info.text
            assert info.json()["items"][0]["name"] == "ep1.mkv"

            # Path traversal bloqueado en enlaces remotos
            bad = client.get(f"/api/public/shares/{token}", params={"subpath": "../secret"})
            assert bad.status_code == 403

            dl = client.get(f"/s/{token}/download", params={"subpath": "ep1.mkv"})
            assert dl.status_code == 200, dl.text
            assert dl.content == b"hello"

            # File Drop en carpeta remota sube al agente
            drop = client.post(
                "/api/shares",
                json={"path": "/host/DATA/HDD_2/Anime", "name": "Drop", "mode": "upload"},
                headers={"X-Kova-Node": str(node_id)},
            )
            assert drop.status_code == 200, drop.text
            drop_tok = drop.json()["share"]["token"]
            up = client.post(
                f"/s/{drop_tok}/upload",
                files={"file": ("nota.txt", b"contenido", "text/plain")},
            )
            assert up.status_code == 200, up.text
            assert up.json()["name"] == "nota.txt"
            mock_client.post.assert_called_once()
            assert mock_client.post.call_args.args[0] == "http://192.168.1.50:8909/api/fs/upload"
        finally:
            nodes_router._proxy_client = None


def test_cross_server_transfer_empty_dirs_and_precheck(env_setup):
    import asyncio
    from app.routers import nodes as nodes_router
    from app.tasks import task_manager

    root = env_setup["root_dir"]
    empty_dir = root / "carpeta_vacia"
    empty_dir.mkdir(parents=True, exist_ok=True)
    nested_empty = empty_dir / "sub_vacia"
    nested_empty.mkdir(parents=True, exist_ok=True)

    with TestClient(app) as client:
        _setup_admin(client)
        node_res = client.post(
            "/api/nodes",
            json={"name": "AGENT-A", "url": "http://192.168.1.60:8909", "token": "tok-a"},
        )
        node_id = node_res.json()["node"]["id"]

        # Pre-check 404 inmediato si dest_dir remoto no existe
        missing_resp = MagicMock()
        missing_resp.status_code = 404
        missing_resp.json = MagicMock(return_value={"detail": "Archivo no encontrado"})
        mock_client = MagicMock()
        mock_client.is_closed = False
        mock_client.get = AsyncMock(return_value=missing_resp)
        nodes_router._proxy_client = mock_client
        try:
            r404 = client.post(
                "/api/nodes/transfer",
                json={
                    "source_node_id": None,
                    "source_paths": [str(empty_dir)],
                    "dest_node_id": node_id,
                    "dest_dir": "/host/no-existe",
                    "mode": "copy",
                },
            )
            assert r404.status_code == 404
            assert "Archivo no encontrado" in r404.json()["detail"]
        finally:
            nodes_router._proxy_client = None

        # local -> remote con carpetas vacías en modo move: crea dirs y borra origen
        mkdir_calls: list[dict] = []

        async def _fake_post(url, **kwargs):
            m = MagicMock()
            m.status_code = 200
            m.json = MagicMock(return_value={"ok": True})
            if url.endswith("/api/fs/mkdir"):
                mkdir_calls.append(kwargs["json"])
            return m

        mock_client = MagicMock()
        mock_client.is_closed = False
        mock_client.post = AsyncMock(side_effect=_fake_post)
        nodes_router._proxy_client = mock_client
        try:
            payload = nodes_router.NodeTransferPayload(
                source_node_id=None,
                source_paths=[str(empty_dir)],
                dest_node_id=node_id,
                dest_dir="/host/destino",
                mode="move",
            )
            task = task_manager.create_task("node_transfer", "move empty dirs")
            user = {"id": 1, "username": "admin", "role": "admin", "allowed_paths": [], "allowed_nodes": []}
            dst_node = nodes_router.get_active_node(node_id)
            asyncio.run(nodes_router._run_node_transfer(task.id, payload, user, True, None, dst_node))
            assert task.status == "completed", task.error
            assert task.result["dirs"] == 2
            assert {"parent_path": "/host/destino", "name": "carpeta_vacia"} in mkdir_calls
            assert {"parent_path": "/host/destino/carpeta_vacia", "name": "sub_vacia"} in mkdir_calls
            assert not empty_dir.exists()
        finally:
            nodes_router._proxy_client = None

        # remote -> local con carpeta vacía (mode=copy)
        local_dst = root / "dst_local"
        local_dst.mkdir(parents=True, exist_ok=True)

        async def _fake_get(url, params=None, headers=None):
            m = MagicMock()
            m.status_code = 200
            if url.endswith("/api/fs/stat"):
                m.json = MagicMock(return_value={"item": {"name": "rem_vacia", "is_dir": True, "is_symlink": False}})
            elif url.endswith("/api/fs/list"):
                m.json = MagicMock(return_value={"items": []})
            return m

        mock_client = MagicMock()
        mock_client.is_closed = False
        mock_client.get = AsyncMock(side_effect=_fake_get)
        nodes_router._proxy_client = mock_client
        try:
            payload = nodes_router.NodeTransferPayload(
                source_node_id=node_id,
                source_paths=["/host/rem_vacia"],
                dest_node_id=None,
                dest_dir=str(local_dst),
                mode="copy",
            )
            task = task_manager.create_task("node_transfer", "copy remote empty dir")
            user = {"id": 1, "username": "admin", "role": "admin", "allowed_paths": [], "allowed_nodes": []}
            src_node = nodes_router.get_active_node(node_id)
            asyncio.run(nodes_router._run_node_transfer(task.id, payload, user, True, src_node, None))
            assert task.status == "completed", task.error
            assert (local_dst / "rem_vacia").is_dir()
        finally:
            nodes_router._proxy_client = None


def test_cross_server_remote_to_remote_move_and_error_detail(env_setup):
    import asyncio
    from contextlib import asynccontextmanager
    from app.routers import nodes as nodes_router
    from app.tasks import task_manager

    with TestClient(app) as client:
        _setup_admin(client)
        a_id = client.post(
            "/api/nodes",
            json={"name": "NODE-A", "url": "http://192.168.1.71:8909", "token": "tok-a"},
        ).json()["node"]["id"]
        b_id = client.post(
            "/api/nodes",
            json={"name": "NODE-B", "url": "http://192.168.1.72:8909", "token": "tok-b"},
        ).json()["node"]["id"]

        posted: list[tuple[str, dict]] = []

        async def _fake_get(url, params=None, headers=None):
            m = MagicMock()
            m.status_code = 200
            if url.endswith("/api/fs/stat"):
                m.json = MagicMock(return_value={"item": {"name": "movie.bin", "is_dir": False, "size": 6, "is_symlink": False}})
            return m

        @asynccontextmanager
        async def _fake_stream(method, url, params=None, headers=None):
            r = MagicMock()
            r.status_code = 200

            async def _aiter(chunk_size=65536):
                yield b"abc"
                yield b"def"

            r.aiter_bytes = _aiter
            r.aread = AsyncMock(return_value=b"")
            yield r

        async def _fake_post(url, **kwargs):
            posted.append((url, kwargs))
            m = MagicMock()
            m.status_code = 200
            m.json = MagicMock(return_value={"ok": True})
            return m

        mock_client = MagicMock()
        mock_client.is_closed = False
        mock_client.get = AsyncMock(side_effect=_fake_get)
        mock_client.stream = _fake_stream
        mock_client.post = AsyncMock(side_effect=_fake_post)
        nodes_router._proxy_client = mock_client
        try:
            payload = nodes_router.NodeTransferPayload(
                source_node_id=a_id,
                source_paths=["/host/movie.bin"],
                dest_node_id=b_id,
                dest_dir="/host/dest",
                mode="move",
            )
            task = task_manager.create_task("node_transfer", "remote move")
            user = {"id": 1, "username": "admin", "role": "admin", "allowed_paths": [], "allowed_nodes": []}
            src_node = nodes_router.get_active_node(a_id)
            dst_node = nodes_router.get_active_node(b_id)
            asyncio.run(nodes_router._run_node_transfer(task.id, payload, user, True, src_node, dst_node))
            assert task.status == "completed", task.error
            assert posted[0][0] == "http://192.168.1.72:8909/api/fs/upload"
            assert posted[1][0] == "http://192.168.1.71:8909/api/fs/delete"
            assert posted[1][1]["json"] == {"paths": ["/host/movie.bin"], "permanent": True}

            # Propagación del detalle JSON cuando el agente falla
            async def _fail_post(url, **kwargs):
                m = MagicMock()
                m.status_code = 413
                m.json = MagicMock(return_value={"detail": "Cuota excedida en NODE-B"})
                return m

            mock_client.post = AsyncMock(side_effect=_fail_post)
            task_err = task_manager.create_task("node_transfer", "remote fail")
            asyncio.run(nodes_router._run_node_transfer(task_err.id, payload, user, True, src_node, dst_node))
            assert task_err.status == "error"
            assert task_err.error == "Cuota excedida en NODE-B"
        finally:
            nodes_router._proxy_client = None


def test_smb_endpoints_proxied_to_remote_agent(env_setup):
    from app.routers import nodes as nodes_router

    with TestClient(app) as client:
        _setup_admin(client)
        node_id = client.post(
            "/api/nodes",
            json={"name": "SMB-NODE", "url": "http://192.168.1.80:8909", "token": "smb-tok"},
        ).json()["node"]["id"]

        captured = {}

        async def _fake_send(req, stream=True):
            captured["url"] = str(req.url)
            captured["token"] = req.headers.get("x-kova-agent-token")
            r = MagicMock()
            r.status_code = 200
            r.headers = {"content-type": "application/json"}

            async def _aiter_raw():
                yield b'{"smbd_available":true,"smbd_path":"/usr/sbin/smbd","primary_ip":"192.168.1.80","access_urls":[],"smb_shares":[]}'

            r.aiter_raw = _aiter_raw
            r.aclose = AsyncMock()
            return r

        mock_client = MagicMock()
        mock_client.is_closed = False
        mock_client.build_request = nodes_router.httpx.Client().build_request
        mock_client.send = AsyncMock(side_effect=_fake_send)
        nodes_router._proxy_client = mock_client
        try:
            res = client.get("/api/shares/smb/status", headers={"X-Kova-Node": str(node_id)})
            assert res.status_code == 200, res.text
            assert res.json()["primary_ip"] == "192.168.1.80"
            assert captured["url"] == "http://192.168.1.80:8909/api/shares/smb/status"
            assert captured["token"] == "smb-tok"
        finally:
            nodes_router._proxy_client = None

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

from __future__ import annotations

import os
import re
import secrets
from dataclasses import dataclass, field
from pathlib import Path
from threading import Lock

_CHANGELOG_VERSION_RE = re.compile(r"^##\s+\[([^\]]+)\]", re.MULTILINE)
_JWT_SECRET_CACHE: dict[str, str] = {}
_JWT_SECRET_LOCK = Lock()


def get_app_version() -> str:
    """Lee la versión más reciente desde el primer encabezado de CHANGELOG.md."""
    candidates = (
        Path("/app/CHANGELOG.md"),
        Path(__file__).resolve().parents[2] / "CHANGELOG.md",
    )
    for changelog in candidates:
        try:
            if changelog.is_file():
                text = changelog.read_text(encoding="utf-8", errors="ignore")
                match = _CHANGELOG_VERSION_RE.search(text)
                if match:
                    return match.group(1).strip()
        except OSError:
            continue
    return "0.0.0"

DEFAULT_EXCLUDED_FS = (
    "tmpfs,devtmpfs,squashfs,proc,sysfs,cgroup,cgroup2,overlay,nsfs,"
    "mqueue,devpts,fuse.lxcfs,debugfs,securityfs,pstore,efivarfs,autofs,"
    "hugetlbfs,configfs,binfmt_misc,bpf,tracefs,fusectl,fuse.portal,rpc_pipefs,nfsd"
)


def _parse_bool(value: str | None, default: bool) -> bool:
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _parse_csv(value: str | None, default: str = "") -> list[str]:
    raw = default if value is None else value
    return [item.strip() for item in raw.split(",") if item.strip()]


@dataclass
class Settings:
    app_name: str
    port: int
    root_dir: Path
    data_dir: Path
    auth_enabled: bool
    jwt_secret: str
    cookie_secure: bool
    session_hours: int
    public_url: str = ""
    public_urls: list[str] = field(default_factory=list)
    excluded_fs: set[str] = field(default_factory=set)
    trash_retention_days: int = 30
    max_edit_file_mb: int = 2
    max_upload_mb: int = 10240
    max_remote_download_mb: int = 2048
    terminal_enabled: bool = False
    webdav_enabled: bool = False
    upload_tmp_ttl_hours: int = 24
    cookie_name: str = "archivos_session"
    elevation_cookie_name: str = "kova_elevated"
    elevation_required: bool = True
    elevation_ttl_minutes: int = 15
    docker_enabled: bool = False
    docker_socket: str = "/var/run/docker.sock"
    kova_mode: str = "server"
    agent_token: str = ""

    @property
    def db_path(self) -> Path:
        return self.data_dir / "app.db"

    @property
    def thumbnails_dir(self) -> Path:
        return self.data_dir / "thumbnails"

    @property
    def trash_dir(self) -> Path:
        return self.data_dir / "trash"

    @property
    def upload_tmp_dir(self) -> Path:
        return self.data_dir / "upload_tmp"

    @property
    def revisions_dir(self) -> Path:
        return self.data_dir / "revisions"

    @property
    def max_edit_file_bytes(self) -> int:
        return self.max_edit_file_mb * 1024 * 1024

    @property
    def max_upload_bytes(self) -> int:
        return self.max_upload_mb * 1024 * 1024 if self.max_upload_mb > 0 else 0

    @property
    def max_remote_download_bytes(self) -> int:
        return self.max_remote_download_mb * 1024 * 1024 if self.max_remote_download_mb > 0 else 0


def _load_or_create_jwt_secret(data_dir: Path) -> str:
    env_secret = os.environ.get("JWT_SECRET", "").strip()
    if env_secret:
        return env_secret

    cache_key = str(data_dir)
    with _JWT_SECRET_LOCK:
        cached = _JWT_SECRET_CACHE.get(cache_key)
        if cached:
            return cached

        data_dir.mkdir(parents=True, exist_ok=True)
        secret_file = data_dir / ".jwt_secret"
        if secret_file.exists():
            existing = secret_file.read_text(encoding="utf-8").strip()
            if existing:
                _JWT_SECRET_CACHE[cache_key] = existing
                return existing

        generated = secrets.token_hex(32)
        secret_file.write_text(generated, encoding="utf-8")
        try:
            os.chmod(secret_file, 0o600)
        except OSError:
            pass
        _JWT_SECRET_CACHE[cache_key] = generated
        return generated


def get_settings() -> Settings:
    root_dir_raw = os.environ.get("ROOT_DIR", "/data")
    data_dir_raw = os.environ.get("DATA_DIR", "/app/data")
    root_dir = Path(root_dir_raw).expanduser().resolve(strict=False)
    data_dir = Path(data_dir_raw).expanduser().resolve(strict=False)

    jwt_secret = _load_or_create_jwt_secret(data_dir)

    public_url_raw = os.environ.get("PUBLIC_URL", "").strip().rstrip("/")
    legacy_public_urls = _parse_csv(os.environ.get("PUBLIC_URLS"), "")
    resolved_public_urls = [public_url_raw] if public_url_raw else legacy_public_urls

    return Settings(
        app_name=os.environ.get("APP_NAME", "Kova").strip() or "Kova",
        port=int(os.environ.get("PORT", "8909")),
        root_dir=root_dir,
        data_dir=data_dir,
        auth_enabled=_parse_bool(os.environ.get("AUTH_ENABLED"), True),
        jwt_secret=jwt_secret,
        cookie_secure=_parse_bool(os.environ.get("COOKIE_SECURE"), False),
        session_hours=max(1, int(os.environ.get("SESSION_HOURS", "168"))),
        public_url=public_url_raw or (legacy_public_urls[0].rstrip("/") if legacy_public_urls else ""),
        public_urls=resolved_public_urls,
        excluded_fs={
            item.lower()
            for item in _parse_csv(os.environ.get("EXCLUDED_FS"), DEFAULT_EXCLUDED_FS)
        },
        trash_retention_days=max(1, int(os.environ.get("TRASH_RETENTION_DAYS", "30"))),
        max_edit_file_mb=max(1, int(os.environ.get("MAX_EDIT_FILE_MB", "2"))),
        max_upload_mb=max(0, int(os.environ.get("MAX_UPLOAD_MB", "10240"))),
        max_remote_download_mb=max(0, int(os.environ.get("MAX_REMOTE_DOWNLOAD_MB", "2048"))),
        terminal_enabled=_parse_bool(os.environ.get("TERMINAL_ENABLED"), False),
        webdav_enabled=_parse_bool(os.environ.get("WEBDAV_ENABLED"), False),
        upload_tmp_ttl_hours=max(1, int(os.environ.get("UPLOAD_TMP_TTL_HOURS", "24"))),
        elevation_required=_parse_bool(os.environ.get("ELEVATION_REQUIRED"), True),
        elevation_ttl_minutes=max(1, min(120, int(os.environ.get("ELEVATION_TTL_MINUTES", "15")))),
        docker_enabled=_parse_bool(os.environ.get("DOCKER_ENABLED"), False),
        docker_socket=os.environ.get("DOCKER_SOCKET", "/var/run/docker.sock").strip() or "/var/run/docker.sock",
        kova_mode="agent" if os.environ.get("KOVA_MODE", "server").strip().lower() == "agent" else "server",
        agent_token=os.environ.get("AGENT_TOKEN", "").strip(),
    )

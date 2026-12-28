from __future__ import annotations

import ipaddress
import mimetypes
import os
import re
import shutil
import socket
import stat
import threading
import time
from functools import lru_cache
from pathlib import Path
from urllib.parse import quote, urlparse

from fastapi import HTTPException, status
import psutil

try:
    import grp
    import pwd
except ImportError:  # pragma: no cover - Windows fallback
    grp = None  # type: ignore[assignment]
    pwd = None  # type: ignore[assignment]

TEXT_EXTENSIONS = {
    ".env",
    ".conf",
    ".config",
    ".ini",
    ".cfg",
    ".yaml",
    ".yml",
    ".json",
    ".jsonl",
    ".toml",
    ".py",
    ".js",
    ".jsx",
    ".mjs",
    ".cjs",
    ".ts",
    ".tsx",
    ".html",
    ".htm",
    ".css",
    ".scss",
    ".sass",
    ".less",
    ".sh",
    ".bash",
    ".zsh",
    ".fish",
    ".md",
    ".markdown",
    ".txt",
    ".log",
    ".sql",
    ".xml",
    ".svg",
    ".csv",
    ".tsv",
    ".dockerfile",
    ".gitignore",
    ".gitattributes",
    ".dockerignore",
    ".properties",
    ".service",
    ".timer",
    ".socket",
    ".mount",
    ".nginx",
    ".c",
    ".h",
    ".cpp",
    ".hpp",
    ".go",
    ".rs",
    ".java",
    ".php",
    ".rb",
    ".lua",
    ".vue",
    ".svelte",
}

TEXT_FILENAMES = {
    "dockerfile",
    "makefile",
    "readme",
    "license",
    "changelog",
    ".env",
    ".gitignore",
    ".dockerignore",
    ".htaccess",
    "caddyfile",
    "hosts",
    "fstab",
    "resolv.conf",
}

IMAGE_THUMBNAIL_EXTENSIONS = {
    ".jpg",
    ".jpeg",
    ".png",
    ".webp",
    ".gif",
    ".heic",
    ".heif",
    ".avif",
    ".tif",
    ".tiff",
}
VIDEO_THUMBNAIL_EXTENSIONS = {".mp4", ".mkv", ".mov", ".webm", ".avi", ".m4v"}
ARCHIVE_EXTENSIONS = {".zip", ".tar", ".tgz", ".7z"}

try:  # pragma: no cover - optional HEIC/AVIF codec
    import pillow_heif

    pillow_heif.register_heif_opener()
except Exception:
    pass
HTML_UNSAFE_INLINE_EXTENSIONS = {
    ".html", ".htm", ".xhtml", ".svg", ".svgz", ".xml", ".shtml", ".mhtml", ".mht", ".xsl", ".xslt",
}
_FFMPEG_AVAILABLE: bool | None = None


def is_ffmpeg_available() -> bool:
    global _FFMPEG_AVAILABLE
    if _FFMPEG_AVAILABLE is None:
        _FFMPEG_AVAILABLE = bool(shutil.which("ffmpeg"))
    return _FFMPEG_AVAILABLE


def is_thumbnail_supported(path: Path) -> bool:
    if not path.is_file():
        return False
    ext = path.suffix.lower()
    if ext in IMAGE_THUMBNAIL_EXTENSIONS:
        return True
    if ext in VIDEO_THUMBNAIL_EXTENSIONS:
        return is_ffmpeg_available()
    return False


def guess_mime_type(path: Path) -> str:
    if path.is_dir():
        return "inode/directory"
    mime, _ = mimetypes.guess_type(str(path))
    if mime:
        return mime
    if path.suffix.lower() in {".md", ".markdown"}:
        return "text/markdown"
    if path.suffix.lower() in {".yaml", ".yml"}:
        return "text/yaml"
    if path.suffix.lower() in {".ts", ".tsx"}:
        return "text/typescript"
    if path.suffix.lower() in {".env", ".conf", ".ini", ".log"}:
        return "text/plain"
    return "application/octet-stream"


def is_image_thumbnail_supported(path: Path) -> bool:
    return path.is_file() and path.suffix.lower() in IMAGE_THUMBNAIL_EXTENSIONS


def is_archive_file(path: Path) -> bool:
    if not path.is_file():
        return False
    lower = path.name.lower()
    if lower.endswith(".tar.gz") or lower.endswith(".tar.bz2") or lower.endswith(".tar.xz"):
        return True
    return path.suffix.lower() in ARCHIVE_EXTENSIONS


def is_binary_bytes(sample: bytes) -> bool:
    if not sample:
        return False
    if b"\x00" in sample:
        return True
    try:
        sample.decode("utf-8")
        return False
    except UnicodeDecodeError:
        try:
            sample[:-4].decode("utf-8")
            return False
        except UnicodeDecodeError:
            return True


def is_editable_text_path(path: Path) -> bool:
    if path.is_dir():
        return False
    lower_name = path.name.lower()
    if lower_name in TEXT_FILENAMES or lower_name.startswith(".env."):
        return True
    if path.suffix.lower() in TEXT_EXTENSIONS:
        return True
    mime = guess_mime_type(path)
    if mime.startswith("text/") or mime in {
        "application/json",
        "application/xml",
        "application/javascript",
        "application/x-sh",
    }:
        return True
    if not path.suffix and path.exists():
        try:
            with path.open("rb") as f:
                sample = f.read(4096)
            return not is_binary_bytes(sample)
        except OSError:
            return False
    return False


@lru_cache(maxsize=256)
def get_file_owner(uid: int) -> str:
    if pwd is not None:
        try:
            return pwd.getpwuid(uid).pw_name
        except KeyError:
            return str(uid)
    return str(uid)


@lru_cache(maxsize=256)
def get_file_group(gid: int) -> str:
    if grp is not None:
        try:
            return grp.getgrgid(gid).gr_name
        except KeyError:
            return str(gid)
    return str(gid)


def can_chown() -> bool:
    return hasattr(os, "chown") and hasattr(os, "geteuid") and os.geteuid() == 0


def format_mode(mode: int) -> str:
    try:
        return stat.filemode(mode)
    except (ValueError, TypeError):
        return "----------"


def format_mode_octal(mode: int) -> str:
    return format(stat.S_IMODE(mode), "03o")


VIRTUAL_MOUNT_PREFIXES = (
    "/proc",
    "/sys",
    "/dev",
    "/host/proc",
    "/host/sys",
    "/host/dev",
    "/run/docker",
    "/var/lib/docker/overlay2",
    "/host/var/lib/docker/overlay2",
    "/app",
    "/etc/resolv.conf",
    "/etc/hostname",
    "/etc/hosts",
)

EXTRA_MOUNT_PARENTS = (
    "/mnt",
    "/media",
    "/run/media",
    "/host/mnt",
    "/host/media",
    "/host/run/media",
)


def _is_virtual_mount_path(path_str: str) -> bool:
    norm = path_str.replace("\\", "/").rstrip("/")
    if not norm:
        return False
    for prefix in VIRTUAL_MOUNT_PREFIXES:
        if norm == prefix or norm.startswith(f"{prefix}/"):
            return True
    return False


def _format_mount_label(mountpoint: str) -> str:
    cleaned = mountpoint.rstrip("/\\")
    if not cleaned:
        return "Sistema (/)"
    if cleaned == "/host":
        return "Sistema (Host)"
    p = Path(cleaned)
    name = p.name
    if not name:
        return cleaned.replace(":", "") or "Sistema"
    return name


_MOUNTS_CACHE: dict[tuple[frozenset[str], str], tuple[float, list[dict]]] = {}
_MOUNTS_CACHE_LOCK = threading.Lock()
_MOUNTS_CACHE_TTL = 15.0


def get_system_mounts(excluded_fs: set[str]) -> list[dict]:
    """Return real physical disks, network mounts (NFS/CIFS/SMB) and mounted folders (15s cached)."""
    data_dir_raw = os.environ.get("DATA_DIR", "").strip()
    data_dir_resolved = Path(data_dir_raw).resolve(strict=False) if data_dir_raw else None
    cache_key = (frozenset(excluded_fs), data_dir_raw)
    now = time.monotonic()
    with _MOUNTS_CACHE_LOCK:
        cached = _MOUNTS_CACHE.get(cache_key)
        if cached is not None and (now - cached[0]) < _MOUNTS_CACHE_TTL:
            return cached[1]

    mounts: list[dict] = []
    seen_paths: set[str] = set()

    def _add_mount(
        mp: Path,
        device: str = "",
        fstype: str = "mount",
        label_override: str | None = None,
        read_only: bool = False,
    ) -> None:
        try:
            if not mp.exists() or not mp.is_dir():
                return
            resolved = mp.resolve(strict=False)
        except OSError:
            return
        if data_dir_resolved is not None and (
            resolved == data_dir_resolved or resolved.is_relative_to(data_dir_resolved)
        ):
            return
        key = str(resolved)
        if key in seen_paths or _is_virtual_mount_path(key):
            return
        seen_paths.add(key)

        entry: dict = {
            "label": label_override or _format_mount_label(str(mp)),
            "path": str(mp),
            "device": device,
            "fstype": fstype or "unknown",
            "read_only": read_only,
            "total_bytes": 0,
            "used_bytes": 0,
            "free_bytes": 0,
            "percent": 0.0,
        }
        try:
            usage = psutil.disk_usage(str(mp))
            entry.update(
                {
                    "total_bytes": usage.total,
                    "used_bytes": usage.used,
                    "free_bytes": usage.free,
                    "percent": round(usage.percent, 1),
                }
            )
        except OSError:
            pass
        mounts.append(entry)

    try:
        partitions = psutil.disk_partitions(all=True)
    except OSError:
        partitions = []

    for part in partitions:
        fstype = (part.fstype or "").lower()
        if fstype in excluded_fs:
            continue
        if _is_virtual_mount_path(part.mountpoint):
            continue
        opts = {o.strip().lower() for o in (part.opts or "").split(",") if o.strip()}
        _add_mount(
            Path(part.mountpoint),
            device=part.device,
            fstype=part.fstype or "unknown",
            read_only="ro" in opts,
        )

    host_root = Path("/host")
    if host_root.exists() and host_root.is_dir():
        _add_mount(host_root, device="/", fstype="host", label_override="Sistema (Host)")

    for parent_raw in EXTRA_MOUNT_PARENTS:
        parent = Path(parent_raw)
        if not parent.exists() or not parent.is_dir():
            continue
        try:
            with os.scandir(parent) as it:
                for entry in it:
                    try:
                        ep = Path(entry.path)
                        if ep.is_dir() and os.path.ismount(ep):
                            _add_mount(ep, device="", fstype="mount")
                    except OSError:
                        continue
        except OSError:
            continue

    with _MOUNTS_CACHE_LOCK:
        _MOUNTS_CACHE[cache_key] = (time.monotonic(), mounts)
    return mounts


def validate_outbound_url(raw_url: str) -> str:
    parsed = urlparse((raw_url or "").strip())
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="URL inválida (usa http:// o https://)",
        )
    try:
        port = parsed.port or (443 if parsed.scheme == "https" else 80)
        infos = socket.getaddrinfo(parsed.hostname, port)
    except (socket.gaierror, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No se pudo resolver el dominio",
        ) from exc
    for info in infos:
        ip_str = info[4][0]
        try:
            ip_obj = ipaddress.ip_address(ip_str)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Dirección IP inválida o no permitida",
            ) from exc
        if isinstance(ip_obj, ipaddress.IPv6Address) and ip_obj.ipv4_mapped is not None:
            ip_obj = ip_obj.ipv4_mapped
        if (
            ip_obj.is_loopback
            or ip_obj.is_link_local
            or ip_obj.is_unspecified
            or ip_obj.is_private
            or ip_obj.is_multicast
            or ip_obj.is_reserved
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Por seguridad se bloquean peticiones hacia direcciones locales/privadas",
            )
    return raw_url.strip()


def get_local_ips() -> list[dict[str, str]]:
    """Detect real LAN and VPN (e.g. ZeroTier) IPv4 addresses."""
    results: list[dict[str, str]] = []
    seen: set[str] = set()

    try:
        if_addrs = psutil.net_if_addrs()
    except OSError:
        return results

    for iface, addrs in if_addrs.items():
        lower_iface = iface.lower()
        for addr in addrs:
            if addr.family != socket.AF_INET:
                continue
            ip_str = addr.address
            if ip_str in seen:
                continue
            try:
                ip_obj = ipaddress.IPv4Address(ip_str)
            except ipaddress.AddressValueError:
                continue
            if ip_obj.is_loopback or ip_obj.is_link_local or ip_obj.is_unspecified:
                continue

            kind = "lan"
            if lower_iface.startswith("zt") or lower_iface.startswith("tailscale") or lower_iface.startswith("wg"):
                kind = "vpn"
            elif ip_str.startswith("10.147."):
                kind = "vpn"

            seen.add(ip_str)
            results.append({"interface": iface, "ip": ip_str, "kind": kind})

    results.sort(key=lambda x: (0 if x["kind"] == "lan" else 1, x["ip"]))
    return results


def build_access_urls(port: int, public_urls: list[str]) -> list[str]:
    urls: list[str] = []
    seen: set[str] = set()

    for url in public_urls:
        clean = url.rstrip("/")
        if clean and clean not in seen:
            seen.add(clean)
            urls.append(clean)

    for entry in get_local_ips():
        candidate = f"http://{entry['ip']}:{port}"
        if candidate not in seen:
            seen.add(candidate)
            urls.append(candidate)

    return urls


def get_downloads_dir(root_dir: Path) -> Path:
    for candidate_name in ("Downloads", "downloads", "Descargas", "descargas"):
        candidate = root_dir / candidate_name
        if candidate.exists() and candidate.is_dir():
            return candidate
    target = root_dir / "Downloads"
    target.mkdir(parents=True, exist_ok=True)
    return target


def safe_content_disposition(filename: str, inline: bool) -> str:
    clean = re.sub(r"[\x00-\x1f\x7f]+", "", filename).strip() or "archivo"
    ascii_fallback = (
        clean.encode("ascii", errors="ignore").decode("ascii").replace('"', "").replace("\\", "").strip()
        or "archivo"
    )
    encoded = quote(clean, safe="")
    ext = Path(clean).suffix.lower()
    disposition = "inline" if (inline and ext not in HTML_UNSAFE_INLINE_EXTENSIONS) else "attachment"
    return f'{disposition}; filename="{ascii_fallback}"; filename*=UTF-8\'\'{encoded}'


def unique_destination_path(dest: Path) -> Path:
    if not dest.exists():
        return dest
    stem = dest.stem
    suffix = dest.suffix
    parent = dest.parent
    idx = 1
    while True:
        candidate = parent / f"{stem} ({idx}){suffix}"
        if not candidate.exists():
            return candidate
        idx += 1


def format_bytes_human(size: int) -> str:
    if size < 1024:
        return f"{size} B"
    for unit in ("KB", "MB", "GB", "TB"):
        size_f = size / 1024.0
        if size_f < 1024.0 or unit == "TB":
            return f"{size_f:.1f} {unit}"
        size = int(size_f)
    return f"{size} B"


def ensure_clean_dir(path: Path) -> None:
    path.mkdir(parents=True, exist_ok=True)
    for child in path.iterdir():
        try:
            if child.is_file() or child.is_symlink():
                child.unlink(missing_ok=True)
            elif child.is_dir():
                for root, dirs, files in os.walk(child, topdown=False):
                    for f in files:
                        Path(root, f).unlink(missing_ok=True)
                    for d in dirs:
                        Path(root, d).rmdir()
                child.rmdir()
        except OSError:
            pass


def prune_thumbnails_dir(thumb_dir: Path, max_bytes: int = 200 * 1024 * 1024, max_files: int = 2000) -> None:
    if not thumb_dir.exists():
        return
    entries: list[tuple[float, int, Path]] = []
    total_size = 0
    for child in thumb_dir.iterdir():
        if not child.is_file():
            continue
        try:
            st = child.stat()
            entries.append((st.st_mtime, st.st_size, child))
            total_size += st.st_size
        except OSError:
            continue

    if len(entries) <= max_files and total_size <= max_bytes:
        return

    entries.sort(key=lambda item: item[0])
    remaining_files = len(entries)
    remaining_size = total_size
    for _mtime, sz, path in entries:
        if remaining_files <= max_files and remaining_size <= max_bytes:
            break
        try:
            path.unlink(missing_ok=True)
            remaining_files -= 1
            remaining_size -= sz
        except OSError:
            continue

from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from .config import get_settings

DEFAULT_SMART_FOLDERS: list[tuple[str, str]] = [
    ("DATA", "database"),
    ("Documents", "file-text"),
    ("Downloads", "download"),
    ("Gallery", "image"),
    ("Media", "film"),
]


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _connect(db_path: Path | None = None) -> sqlite3.Connection:
    target = db_path or get_settings().db_path
    target.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(target), timeout=30.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    return conn


@contextmanager
def get_db(db_path: Path | None = None) -> Iterator[sqlite3.Connection]:
    conn = _connect(db_path)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db(db_path: Path | None = None) -> None:
    settings = get_settings()
    with get_db(db_path) as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS locations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                label TEXT NOT NULL,
                path TEXT UNIQUE NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS bookmarks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                label TEXT NOT NULL,
                path TEXT UNIQUE NOT NULL,
                icon TEXT NOT NULL DEFAULT 'folder',
                position INTEGER NOT NULL DEFAULT 0,
                is_system INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS shares (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                token TEXT UNIQUE NOT NULL,
                path TEXT NOT NULL,
                name TEXT NOT NULL,
                is_dir INTEGER NOT NULL DEFAULT 0,
                password_hash TEXT,
                expires_at TEXT,
                max_downloads INTEGER,
                download_count INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS smb_shares (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT UNIQUE NOT NULL,
                path TEXT NOT NULL,
                read_only INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS ssh_profiles (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                host TEXT NOT NULL,
                port INTEGER NOT NULL DEFAULT 22,
                username TEXT NOT NULL,
                remote_path TEXT NOT NULL DEFAULT '/',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS trash_items (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                original_path TEXT NOT NULL,
                trash_path TEXT NOT NULL,
                deleted_at TEXT NOT NULL,
                size INTEGER NOT NULL DEFAULT 0,
                is_dir INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS audit_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp TEXT NOT NULL,
                user_id INTEGER,
                username TEXT,
                ip TEXT,
                action TEXT NOT NULL,
                target_path TEXT,
                details TEXT
            );

            CREATE TABLE IF NOT EXISTS recovery_codes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                code_hash TEXT NOT NULL,
                used INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS passkeys (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                credential_id TEXT UNIQUE NOT NULL,
                public_key TEXT NOT NULL,
                sign_count INTEGER NOT NULL DEFAULT 0,
                name TEXT NOT NULL,
                transports TEXT,
                created_at TEXT NOT NULL,
                last_used_at TEXT,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS backup_jobs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                source_path TEXT NOT NULL,
                destination_path TEXT NOT NULL,
                schedule TEXT NOT NULL DEFAULT 'daily',
                enabled INTEGER NOT NULL DEFAULT 1,
                last_run_at TEXT,
                last_status TEXT,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value TEXT
            );

            CREATE TABLE IF NOT EXISTS index_state (
                root_path TEXT PRIMARY KEY,
                indexed_at TEXT NOT NULL,
                file_count INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS nodes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                url TEXT NOT NULL,
                token TEXT NOT NULL,
                enabled INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS user_sessions (
                id TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL,
                user_agent TEXT,
                ip TEXT,
                created_at TEXT NOT NULL,
                last_seen_at TEXT NOT NULL,
                expires_at TEXT NOT NULL,
                revoked INTEGER NOT NULL DEFAULT 0
            );
            CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id);

            CREATE TABLE IF NOT EXISTS file_revisions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                path TEXT NOT NULL,
                stored_name TEXT NOT NULL,
                size INTEGER NOT NULL DEFAULT 0,
                username TEXT,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_file_revisions_path ON file_revisions(path);

            CREATE TABLE IF NOT EXISTS file_tags (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                path TEXT NOT NULL,
                tag TEXT NOT NULL,
                color TEXT NOT NULL DEFAULT '#0E7490',
                created_at TEXT NOT NULL,
                UNIQUE(path, tag)
            );
            CREATE INDEX IF NOT EXISTS idx_file_tags_path ON file_tags(path);
            CREATE INDEX IF NOT EXISTS idx_file_tags_tag ON file_tags(tag);
            """
        )

        conn.execute(
            """
            CREATE VIRTUAL TABLE IF NOT EXISTS file_index_fts USING fts5(
                name,
                path,
                ext,
                is_dir UNINDEXED,
                size UNINDEXED,
                mtime UNINDEXED
            )
            """
        )

        share_cols = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(shares)").fetchall()
        }
        if "mode" not in share_cols:
            conn.execute("ALTER TABLE shares ADD COLUMN mode TEXT NOT NULL DEFAULT 'download'")
        if "max_upload_mb" not in share_cols:
            conn.execute("ALTER TABLE shares ADD COLUMN max_upload_mb INTEGER")
        if "owner_id" not in share_cols:
            conn.execute("ALTER TABLE shares ADD COLUMN owner_id INTEGER")
        if "node_id" not in share_cols:
            conn.execute("ALTER TABLE shares ADD COLUMN node_id INTEGER")

        smb_cols = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(smb_shares)").fetchall()
        }
        if "owner_id" not in smb_cols:
            conn.execute("ALTER TABLE smb_shares ADD COLUMN owner_id INTEGER")

        backup_cols = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(backup_jobs)").fetchall()
        }
        if "owner_id" not in backup_cols:
            conn.execute("ALTER TABLE backup_jobs ADD COLUMN owner_id INTEGER")
        if "dest_node_id" not in backup_cols:
            conn.execute("ALTER TABLE backup_jobs ADD COLUMN dest_node_id INTEGER")

        existing_cols = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(users)").fetchall()
        }
        migrations = [
            ("role", "ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'admin'"),
            ("home_root", "ALTER TABLE users ADD COLUMN home_root TEXT"),
            ("allowed_paths", "ALTER TABLE users ADD COLUMN allowed_paths TEXT"),
            ("allowed_nodes", "ALTER TABLE users ADD COLUMN allowed_nodes TEXT"),
            ("is_active", "ALTER TABLE users ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1"),
            ("totp_secret", "ALTER TABLE users ADD COLUMN totp_secret TEXT"),
            ("totp_enabled", "ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0"),
            ("token_version", "ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0"),
        ]
        for col_name, ddl in migrations:
            if col_name not in existing_cols:
                conn.execute(ddl)

    ensure_default_bookmarks(settings.root_dir, db_path)


def log_audit(
    action: str,
    *,
    user_id: int | None = None,
    username: str | None = None,
    ip: str | None = None,
    target_path: str | None = None,
    details: str | None = None,
) -> None:
    try:
        with get_db() as conn:
            conn.execute(
                """
                INSERT INTO audit_logs (timestamp, user_id, username, ip, action, target_path, details)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (utc_now_iso(), user_id, username, ip, action, target_path, details),
            )
    except Exception:
        pass


def ensure_default_bookmarks(root_dir: Path, db_path: Path | None = None) -> None:
    resolved_root = root_dir.resolve(strict=False)
    with get_db(db_path) as conn:
        count_row = conn.execute("SELECT COUNT(*) AS cnt FROM bookmarks").fetchone()
        if count_row and count_row["cnt"] > 0:
            return

        position = 0
        conn.execute(
            """
            INSERT OR IGNORE INTO bookmarks (label, path, icon, position, is_system)
            VALUES (?, ?, ?, ?, ?)
            """,
            ("Root", str(resolved_root), "home", position, 1),
        )
        position += 1

        if resolved_root.exists() and resolved_root.is_dir():
            for folder_name, icon in DEFAULT_SMART_FOLDERS:
                candidate = resolved_root / folder_name
                if candidate.exists() and candidate.is_dir():
                    conn.execute(
                        """
                        INSERT OR IGNORE INTO bookmarks (label, path, icon, position, is_system)
                        VALUES (?, ?, ?, ?, ?)
                        """,
                        (folder_name, str(candidate.resolve(strict=False)), icon, position, 1),
                    )
                    position += 1


def row_to_dict(row: sqlite3.Row | None) -> dict[str, Any] | None:
    if row is None:
        return None
    return dict(row)


def rows_to_dicts(rows: list[sqlite3.Row]) -> list[dict[str, Any]]:
    return [dict(r) for r in rows]

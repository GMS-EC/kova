from __future__ import annotations

import asyncio
import hashlib
import json
import os
import re
import shutil
import subprocess
import threading
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from fastapi.responses import StreamingResponse

from ..config import get_settings
from ..security import get_allowed_roots, require_auth, resolve_safe_path

router = APIRouter(prefix="/api/media", tags=["media"])

COMPATIBLE_AUDIO_CODECS = {"aac", "mp3", "opus", "vorbis", "flac"}
COMPATIBLE_VIDEO_CODECS = {"h264", "vp8", "vp9", "av1"}
TEXT_SUBTITLE_CODECS = {"subrip", "srt", "ass", "ssa", "webvtt", "mov_text", "text"}
UNSAFE_VIDEO_CONTAINERS = {".mkv", ".avi", ".wmv", ".flv", ".ts", ".m2ts"}

_PROBE_CACHE: dict[tuple[str, int, int], dict] = {}
_PROBE_CACHE_LOCK = threading.Lock()
_PROBE_CACHE_MAX = 256

_VTT_LINE_RE = re.compile(
    r"^(?:(\d{1,2}):)?(\d{2}):(\d{2})\.(\d{3})\s*-->\s*(?:(\d{1,2}):)?(\d{2}):(\d{2})\.(\d{3})(.*)$"
)


def _ts_to_ms(h: str | None, m: str, s: str, ms: str) -> int:
    hours = int(h) if h else 0
    return ((hours * 3600) + (int(m) * 60) + int(s)) * 1000 + int(ms)


def _ms_to_ts(total_ms: int) -> str:
    clamped = max(0, total_ms)
    hours = clamped // 3_600_000
    rem = clamped % 3_600_000
    minutes = rem // 60_000
    rem %= 60_000
    seconds = rem // 1000
    millis = rem % 1000
    return f"{hours:02d}:{minutes:02d}:{seconds:02d}.{millis:03d}"


def shift_vtt_timestamps(vtt_text: str, offset_seconds: float) -> str:
    if offset_seconds <= 0.0:
        return vtt_text if vtt_text.startswith("WEBVTT") else f"WEBVTT\n\n{vtt_text}"

    offset_ms = int(round(offset_seconds * 1000))
    normalized = vtt_text.replace("\r\n", "\n").replace("\r", "\n")
    blocks = re.split(r"\n{2,}", normalized.strip())
    out_blocks = ["WEBVTT"]

    for block in blocks:
        lines = block.split("\n")
        if not lines or lines[0].strip().startswith("WEBVTT"):
            continue
        ts_idx = -1
        match = None
        for i, line in enumerate(lines):
            m = _VTT_LINE_RE.match(line.strip())
            if m:
                ts_idx = i
                match = m
                break
        if match is None:
            continue
        start_ms = _ts_to_ms(match.group(1), match.group(2), match.group(3), match.group(4)) - offset_ms
        end_ms = _ts_to_ms(match.group(5), match.group(6), match.group(7), match.group(8)) - offset_ms
        if end_ms <= 0:
            continue
        start_ms = max(0, start_ms)
        suffix = match.group(9) or ""
        new_ts = f"{_ms_to_ts(start_ms)} --> {_ms_to_ts(end_ms)}{suffix}"
        new_lines = lines[:]
        new_lines[ts_idx] = new_ts
        out_blocks.append("\n".join(new_lines))

    return "\n\n".join(out_blocks) + "\n"


def _find_external_subtitles(video_path: Path) -> list[dict]:
    stem = video_path.stem.lower()
    subs: list[dict] = []
    try:
        with os.scandir(video_path.parent) as it:
            for entry in it:
                ep = Path(entry.path)
                if ep.is_file() and ep.suffix.lower() in {".vtt", ".srt"} and ep.stem.lower().startswith(stem):
                    subs.append(
                        {
                            "id": f"ext:{ep}",
                            "source": "external",
                            "name": ep.name,
                            "path": str(ep),
                            "stream_index": None,
                            "language": "",
                            "title": ep.name,
                            "codec": ep.suffix.lower().lstrip("."),
                        }
                    )
    except OSError:
        pass
    subs.sort(key=lambda s: s["name"].lower())
    return subs


@router.get("/probe")
def probe_media(
    path: str = Query(...),
    user: dict = Depends(require_auth),
) -> dict:
    allowed_roots = get_allowed_roots(user)
    target = resolve_safe_path(path, allowed_roots)
    if not target.exists() or not target.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archivo multimedia no encontrado")

    external_subs = _find_external_subtitles(target)
    ffmpeg_bin = shutil.which("ffmpeg")
    ffprobe_bin = shutil.which("ffprobe")
    ffmpeg_available = bool(ffmpeg_bin and ffprobe_bin)

    if not ffprobe_bin:
        return {
            "ffmpeg_available": False,
            "duration": 0.0,
            "video_codec": None,
            "video_copy_ok": True,
            "needs_transcode": False,
            "audio_tracks": [],
            "subtitle_tracks": external_subs,
        }

    st = target.stat()
    cache_key = (str(target), st.st_mtime_ns, st.st_size)
    with _PROBE_CACHE_LOCK:
        cached_probe = _PROBE_CACHE.get(cache_key)
    if cached_probe is not None:
        return cached_probe

    try:
        proc = subprocess.run(
            [
                ffprobe_bin,
                "-v",
                "quiet",
                "-protocol_whitelist",
                "file,pipe",
                "-probesize",
                "2M",
                "-analyzeduration",
                "1000000",
                "-print_format",
                "json",
                "-show_format",
                "-show_streams",
                "-i",
                str(target),
            ],
            capture_output=True,
            text=True,
            timeout=10,
            check=True,
        )
        info = json.loads(proc.stdout or "{}")
    except Exception:
        return {
            "ffmpeg_available": ffmpeg_available,
            "duration": 0.0,
            "video_codec": None,
            "video_copy_ok": True,
            "needs_transcode": False,
            "audio_tracks": [],
            "subtitle_tracks": external_subs,
        }

    duration = 0.0
    try:
        duration = float(info.get("format", {}).get("duration") or 0.0)
    except (ValueError, TypeError):
        duration = 0.0

    video_codec: str | None = None
    audio_tracks: list[dict] = []
    subtitle_tracks: list[dict] = []
    audio_ordinal = 0

    for stream in info.get("streams", []):
        codec_type = stream.get("codec_type")
        codec_name = str(stream.get("codec_name") or "").lower()
        tags = stream.get("tags") or {}
        language = str(tags.get("language") or tags.get("LANGUAGE") or "").strip()
        title = str(tags.get("title") or tags.get("TITLE") or "").strip()

        if codec_type == "video" and video_codec is None:
            disposition = stream.get("disposition") or {}
            if not disposition.get("attached_pic"):
                video_codec = codec_name
        elif codec_type == "audio":
            channels = int(stream.get("channels") or 0)
            audio_tracks.append(
                {
                    "index": audio_ordinal,
                    "stream_index": int(stream.get("index", 0)),
                    "codec": codec_name,
                    "channels": channels,
                    "language": language,
                    "title": title,
                    "compatible": codec_name in COMPATIBLE_AUDIO_CODECS,
                }
            )
            audio_ordinal += 1
        elif codec_type == "subtitle" and codec_name in TEXT_SUBTITLE_CODECS:
            label = title or language or f"Subtítulo {len(subtitle_tracks) + 1}"
            subtitle_tracks.append(
                {
                    "id": f"emb:{int(stream.get('index', 0))}",
                    "source": "embedded",
                    "name": label,
                    "path": None,
                    "stream_index": int(stream.get("index", 0)),
                    "language": language,
                    "title": title,
                    "codec": codec_name,
                }
            )

    subtitle_tracks.extend(external_subs)
    video_copy_ok = video_codec in {None, "h264"}
    first_audio_ok = True if not audio_tracks else bool(audio_tracks[0]["compatible"])
    container_needs_remux = target.suffix.lower() in UNSAFE_VIDEO_CONTAINERS and (not first_audio_ok or not video_copy_ok)
    needs_transcode = (not first_audio_ok) or (video_codec not in {None, *COMPATIBLE_VIDEO_CODECS}) or container_needs_remux

    result = {
        "ffmpeg_available": ffmpeg_available,
        "duration": duration,
        "video_codec": video_codec,
        "video_copy_ok": video_copy_ok,
        "needs_transcode": needs_transcode,
        "audio_tracks": audio_tracks,
        "subtitle_tracks": subtitle_tracks,
    }
    with _PROBE_CACHE_LOCK:
        if len(_PROBE_CACHE) >= _PROBE_CACHE_MAX:
            _PROBE_CACHE.pop(next(iter(_PROBE_CACHE)), None)
        _PROBE_CACHE[cache_key] = result
    return result


@router.get("/stream")
async def stream_transcoded_media(
    path: str = Query(...),
    audio_index: int = Query(default=0, ge=0, le=32),
    start: float = Query(default=0.0, ge=0.0),
    transcode_video: bool = Query(default=False),
    user: dict = Depends(require_auth),
) -> StreamingResponse:
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="ffmpeg no está disponible en el servidor",
        )

    allowed_roots = await asyncio.to_thread(get_allowed_roots, user)
    target = resolve_safe_path(path, allowed_roots)
    if not target.exists() or not target.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Video no encontrado")

    cmd: list[str] = [
        ffmpeg_bin,
        "-hide_banner",
        "-loglevel",
        "error",
        "-probesize",
        "5M",
        "-analyzeduration",
        "2000000",
    ]
    if start > 0.0:
        if not transcode_video:
            cmd.append("-noaccurate_seek")
        cmd.extend(["-ss", f"{start:.3f}"])
    cmd.extend(["-i", str(target), "-map", "0:v:0", "-map", f"0:a:{audio_index}?"])

    if transcode_video:
        cmd.extend(
            [
                "-c:v",
                "libx264",
                "-preset",
                "ultrafast",
                "-crf",
                "23",
                "-pix_fmt",
                "yuv420p",
            ]
        )
    else:
        cmd.extend(["-c:v", "copy"])

    cmd.extend(
        [
            "-c:a",
            "aac",
            "-ac",
            "2",
            "-ar",
            "48000",
            "-b:a",
            "192k",
            "-af",
            "aresample=async=1:min_hard_comp=0.100000",
            "-avoid_negative_ts",
            "make_zero",
            "-max_interleave_delta",
            "0",
            "-flush_packets",
            "1",
            "-f",
            "mp4",
            "-movflags",
            "frag_keyframe+empty_moov+default_base_moof+negative_cts_offsets",
            "pipe:1",
        ]
    )

    proc = await asyncio.create_subprocess_exec(
        *cmd,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL,
    )

    async def _iter_stream():
        try:
            assert proc.stdout is not None
            while True:
                chunk = await proc.stdout.read(32 * 1024)
                if not chunk:
                    break
                yield chunk
        finally:
            if proc.returncode is None:
                try:
                    proc.terminate()
                    await asyncio.wait_for(proc.wait(), timeout=2.0)
                except Exception:
                    try:
                        proc.kill()
                    except Exception:
                        pass

    return StreamingResponse(
        _iter_stream(),
        media_type="video/mp4",
        headers={"Cache-Control": "no-store"},
    )


@router.get("/subtitle")
def extract_embedded_subtitle(
    path: str = Query(...),
    stream_index: int = Query(..., ge=0),
    offset: float = Query(default=0.0, ge=0.0),
    user: dict = Depends(require_auth),
) -> Response:
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="ffmpeg no está disponible para extraer subtítulos",
        )

    settings = get_settings()
    allowed_roots = get_allowed_roots(user)
    target = resolve_safe_path(path, allowed_roots)
    if not target.exists() or not target.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Video no encontrado")

    st = target.stat()
    cache_key = hashlib.sha256(f"{target}:{st.st_mtime_ns}:{st.st_size}:{stream_index}".encode("utf-8")).hexdigest()[:24]
    settings.thumbnails_dir.mkdir(parents=True, exist_ok=True)
    cached_vtt = settings.thumbnails_dir / f"sub_{cache_key}.vtt"

    if cached_vtt.exists():
        vtt_text = cached_vtt.read_text(encoding="utf-8", errors="replace")
    else:
        try:
            proc = subprocess.run(
                [
                    ffmpeg_bin,
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-protocol_whitelist",
                    "file,pipe",
                    "-i",
                    str(target),
                    "-vn",
                    "-an",
                    "-dn",
                    "-map",
                    f"0:{stream_index}",
                    "-f",
                    "webvtt",
                    "pipe:1",
                ],
                capture_output=True,
                timeout=120,
                check=True,
            )
            vtt_text = proc.stdout.decode("utf-8", errors="replace")
            if vtt_text.strip():
                cached_vtt.write_text(vtt_text, encoding="utf-8")
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="No se pudo extraer la pista de subtítulos",
            ) from exc

    shifted = shift_vtt_timestamps(vtt_text, offset)
    return Response(content=shifted, media_type="text/vtt; charset=utf-8")

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Settings2,
  SkipBack,
  SkipForward,
  Subtitles,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { api } from '../../api/client';
import { tDynamic, useI18n } from '../../i18n';
import { useStore } from '../../store/useStore';
import type { FileItem, MediaProbeResponse, MediaSubtitleTrack } from '../../types';

interface MediaPlayerProps {
  item: FileItem;
  kind: 'video' | 'audio';
  videos?: FileItem[];
  onSelectVideo?: (item: FileItem) => void;
  onClose: () => void;
}

const UNSAFE_CONTAINERS = ['.mkv', '.avi', '.wmv', '.flv', '.ts', '.m2ts'];
function isUnsafeContainer(filename: string): boolean {
  const lower = filename.toLowerCase();
  return UNSAFE_CONTAINERS.some((ext) => lower.endsWith(ext));
}

const SPANISH_HINTS = ['spa', 'es', 'spanish', 'español', 'espanol', 'latin', 'latino', 'castellano'];
function isSpanishTrack(lang: string, title: string, name = ''): boolean {
  const hay = `${lang} ${title} ${name}`.toLowerCase();
  return SPANISH_HINTS.some((h) => hay.includes(h));
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatAudioLabel(track: MediaProbeResponse['audio_tracks'][number]): string {
  const parts: string[] = [];
  if (track.title) parts.push(track.title);
  else if (track.language) parts.push(track.language.toUpperCase());
  else parts.push(tDynamic('Pista {n}', { n: track.index + 1 }));

  const meta: string[] = [];
  if (track.codec) meta.push(track.codec.toUpperCase());
  if (track.channels === 6) meta.push('5.1');
  else if (track.channels === 8) meta.push('7.1');
  else if (track.channels === 2) meta.push('2.0');
  else if (track.channels > 0) meta.push(`${track.channels}ch`);
  return meta.length ? `${parts.join(' ')} · ${meta.join(' ')}` : parts.join(' ');
}

function formatAudioShortLabel(track: MediaProbeResponse['audio_tracks'][number]): string {
  if (track.language) return track.language.slice(0, 3).toUpperCase();
  if (track.title) return track.title.slice(0, 6);
  return tDynamic('Pista {n}', { n: track.index + 1 });
}

function srtToVtt(srt: string): string {
  const body = srt.replace(/\r\n/g, '\n').replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
  return body.startsWith('WEBVTT') ? body : `WEBVTT\n\n${body}`;
}

export const MediaPlayer: React.FC<MediaPlayerProps> = ({
  item,
  kind,
  videos = [],
  onSelectVideo,
  onClose,
}) => {
  const { t } = useI18n();
  const addToast = useStore((s) => s.addToast);
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const subInputRef = useRef<HTMLInputElement>(null);
  const hideTimerRef = useRef<number | null>(null);

  const [probe, setProbe] = useState<MediaProbeResponse | null>(null);
  const [probeDone, setProbeDone] = useState(false);
  const [selectedAudio, setSelectedAudio] = useState(0);
  const [selectedSubId, setSelectedSubId] = useState<string>('');
  const [localSub, setLocalSub] = useState<{ id: string; name: string; url: string } | null>(null);
  const [resolvedSubUrl, setResolvedSubUrl] = useState<string>('');
  const [forceVideoTranscode, setForceVideoTranscode] = useState(false);

  const [seekOffset, setSeekOffset] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [nativeDuration, setNativeDuration] = useState(0);
  const [scrubValue, setScrubValue] = useState<number | null>(null);

  const [isPlaying, setIsPlaying] = useState(true);
  const [isBuffering, setIsBuffering] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [activeMenu, setActiveMenu] = useState<'audio' | 'subs' | 'settings' | null>(null);

  useEffect(() => {
    return () => {
      if (localSub?.url) URL.revokeObjectURL(localSub.url);
    };
  }, [localSub]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    if (kind !== 'video') return;
    let active = true;
    setProbe(null);
    setProbeDone(false);
    setSelectedAudio(0);
    setSelectedSubId('');
    setSeekOffset(0);
    setCurrentTime(0);
    setNativeDuration(0);
    setScrubValue(null);
    setForceVideoTranscode(false);
    setActiveMenu(null);

    const unsafeContainer = isUnsafeContainer(item.name);

    void api
      .mediaProbe(item.path)
      .then((res) => {
        if (!active) return;
        setProbe(res);
        setProbeDone(true);
        if (res.ffmpeg_available && !res.video_copy_ok) {
          setForceVideoTranscode(true);
        }
        const willTranscode = Boolean(
          res.ffmpeg_available && (res.needs_transcode || !res.video_copy_ok || unsafeContainer)
        );
        if (willTranscode) {
          const spanishAudio = res.audio_tracks.find((a) => isSpanishTrack(a.language, a.title));
          if (spanishAudio) {
            setSelectedAudio(spanishAudio.index);
          }
        }
        const externalSubs = res.subtitle_tracks.filter((s) => s.source === 'external');
        const spanishExtSub = externalSubs.find((s) =>
          isSpanishTrack(s.language, s.title, s.name)
        );
        if (spanishExtSub) {
          setSelectedSubId(spanishExtSub.id);
        } else if (externalSubs.length > 0) {
          setSelectedSubId(externalSubs[0].id);
        }
      })
      .catch(() => {
        if (!active) return;
        setProbeDone(true);
      });
    return () => {
      active = false;
    };
  }, [item.path, kind]);

  const scheduleHide = () => {
    if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
    setControlsVisible(true);
    if (isPlaying && activeMenu === null) {
      hideTimerRef.current = window.setTimeout(() => {
        setControlsVisible(false);
      }, 3000);
    }
  };

  useEffect(() => {
    if (!isPlaying || activeMenu !== null) {
      if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
      setControlsVisible(true);
    } else {
      scheduleHide();
    }
    return () => {
      if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
    };
  }, [isPlaying, activeMenu]);

  useEffect(() => {
    const v = videoRef.current;
    if (v) {
      v.volume = volume;
      v.muted = isMuted;
      v.playbackRate = playbackRate;
    }
  }, [volume, isMuted, playbackRate]);

  const currentVideoIdx = useMemo(
    () => videos.findIndex((v) => v.path === item.path),
    [videos, item.path]
  );
  const hasPrevVideo = kind === 'video' && Boolean(onSelectVideo) && currentVideoIdx > 0;
  const hasNextVideo =
    kind === 'video' && Boolean(onSelectVideo) && currentVideoIdx >= 0 && currentVideoIdx < videos.length - 1;

  const togglePiP = async () => {
    const v = videoRef.current;
    if (!v || !('pictureInPictureEnabled' in document)) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await v.requestPictureInPicture();
      }
    } catch {
    }
  };

  const useFfmpeg = Boolean(
    kind === 'video' &&
      probe?.ffmpeg_available &&
      (probe.needs_transcode || selectedAudio > 0 || forceVideoTranscode || seekOffset > 0)
  );

  const unsafeContainer = kind === 'video' && isUnsafeContainer(item.name);
  const videoSrc = useMemo(() => {
    if (kind !== 'video') return api.downloadUrl(item.path, true);
    if (unsafeContainer && !probeDone) return '';
    if (useFfmpeg) {
      return api.mediaStreamUrl(item.path, selectedAudio, seekOffset, forceVideoTranscode);
    }
    return api.downloadUrl(item.path, true);
  }, [item.path, kind, unsafeContainer, probeDone, useFfmpeg, selectedAudio, seekOffset, forceVideoTranscode]);

  const allSubtitles: MediaSubtitleTrack[] = useMemo(() => {
    const base = probe?.subtitle_tracks || [];
    if (!localSub) return base;
    return [
      ...base,
      {
        id: localSub.id,
        source: 'local',
        name: localSub.name,
        path: null,
        stream_index: null,
        language: '',
        title: localSub.name,
        codec: 'local',
      },
    ];
  }, [probe, localSub]);

  const activeSubUrl = useMemo(() => {
    if (!selectedSubId) return '';
    if (localSub && selectedSubId === localSub.id) return localSub.url;
    const found = probe?.subtitle_tracks.find((s) => s.id === selectedSubId);
    if (!found) return '';
    const offset = useFfmpeg ? seekOffset : 0;
    if (found.source === 'embedded' && found.stream_index !== null) {
      return api.mediaSubtitleUrl(item.path, found.stream_index, offset);
    }
    if (found.source === 'external' && found.path) {
      return api.subtitleTrackUrl(found.path, offset);
    }
    return '';
  }, [selectedSubId, localSub, probe, item.path, useFfmpeg, seekOffset]);

  useEffect(() => {
    let cancelled = false;
    let createdBlobUrl = '';

    if (!activeSubUrl) {
      setResolvedSubUrl('');
      const v = videoRef.current;
      if (v) {
        for (let i = 0; i < v.textTracks.length; i += 1) {
          v.textTracks[i].mode = 'disabled';
        }
      }
      return;
    }

    if (activeSubUrl.startsWith('blob:')) {
      setResolvedSubUrl(activeSubUrl);
      return;
    }

    fetch(activeSubUrl, { credentials: 'include' })
      .then(async (res) => {
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.detail || `HTTP ${res.status}`);
        }
        return await res.text();
      })
      .then((vttText) => {
        if (cancelled) return;
        const normalized = vttText.trimStart().startsWith('WEBVTT')
          ? vttText
          : `WEBVTT\n\n${vttText}`;
        const blob = new Blob([normalized], { type: 'text/vtt;charset=utf-8' });
        createdBlobUrl = URL.createObjectURL(blob);
        setResolvedSubUrl(createdBlobUrl);
      })
      .catch((err) => {
        if (cancelled) return;
        setResolvedSubUrl('');
        addToast(err instanceof Error ? err.message : t('No se pudieron cargar los subtítulos'), 'error');
      });

    return () => {
      cancelled = true;
      if (createdBlobUrl) URL.revokeObjectURL(createdBlobUrl);
    };
  }, [activeSubUrl]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const timer = window.setTimeout(() => {
      for (let i = 0; i < v.textTracks.length; i += 1) {
        v.textTracks[i].mode = resolvedSubUrl ? 'showing' : 'disabled';
      }
    }, 80);
    return () => window.clearTimeout(timer);
  }, [resolvedSubUrl, videoSrc]);

  const totalDuration = useFfmpeg ? probe?.duration || 0 : (probe?.duration || nativeDuration || 0);
  const effectiveTime = useFfmpeg ? seekOffset + currentTime : currentTime;
  const displayTime = scrubValue !== null ? scrubValue : effectiveTime;

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play();
    } else {
      v.pause();
    }
  };

  const toggleFullscreen = async () => {
    const el = containerRef.current;
    if (!el) return;
    try {
      if (!document.fullscreenElement) {
        await el.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
    }
  };

  const jumpTo = (targetSec: number) => {
    const clamped = Math.max(0, totalDuration > 0 ? Math.min(totalDuration - 1, targetSec) : targetSec);
    if (useFfmpeg) {
      setSeekOffset(clamped);
      setCurrentTime(0);
    } else if (videoRef.current) {
      videoRef.current.currentTime = clamped;
    }
  };

  const commitScrub = () => {
    if (scrubValue !== null) {
      const target = scrubValue;
      setScrubValue(null);
      jumpTo(target);
    }
  };

  const handleAudioChange = (nextIndex: number) => {
    const nowPos = effectiveTime;
    setSelectedAudio(nextIndex);
    if (probe?.ffmpeg_available) {
      setSeekOffset(nowPos);
      setCurrentTime(0);
    }
  };

  const handleToggleTranscodeVideo = () => {
    const nowPos = effectiveTime;
    setForceVideoTranscode((prev) => !prev);
    if (probe?.ffmpeg_available) {
      setSeekOffset(nowPos);
      setCurrentTime(0);
    }
  };

  const handleLocalSubtitleUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    void file.text().then((raw) => {
      const vtt = file.name.toLowerCase().endsWith('.srt') ? srtToVtt(raw) : raw;
      const blob = new Blob([vtt], { type: 'text/vtt' });
      const url = URL.createObjectURL(blob);
      const id = `local:${Date.now()}`;
      setLocalSub({ id, name: file.name, url });
      setSelectedSubId(id);
    });
    e.target.value = '';
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'SELECT') {
        return;
      }
      if (e.key === 'Escape') {
        if (activeMenu !== null) {
          setActiveMenu(null);
        } else if (!document.fullscreenElement) {
          onClose();
        }
      } else if (kind === 'video' && e.key === 'ArrowRight') {
        e.preventDefault();
        jumpTo(effectiveTime + 15);
      } else if (kind === 'video' && e.key === 'ArrowLeft') {
        e.preventDefault();
        jumpTo(effectiveTime - 15);
      } else if (kind === 'video' && e.key === ' ') {
        e.preventDefault();
        togglePlay();
      } else if (kind === 'video' && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        void toggleFullscreen();
      } else if (kind === 'video' && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        setIsMuted((m) => !m);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (kind === 'audio') {
    return (
      <div className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4">
        <div className="w-full max-w-lg bg-slate-900 text-white rounded-3xl overflow-hidden shadow-2xl border border-white/10">
          <div className="flex items-center justify-between px-5 py-3 border-b border-white/10">
            <span className="truncate font-medium text-[14px]">{item.name}</span>
            <div className="flex items-center gap-1.5">
              <a
                href={api.downloadUrl(item.path, false)}
                className="p-1.5 rounded-full hover:bg-white/15"
                title={t('Descargar')}
              >
                <Download className="w-4 h-4" />
              </a>
              <button type="button" onClick={onClose} className="p-1.5 rounded-full hover:bg-white/15">
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          <div className="p-8 flex flex-col items-center gap-4">
            <p className="text-[15px] font-medium text-slate-200 truncate max-w-full">{item.name}</p>
            <audio src={api.downloadUrl(item.path, true)} controls autoPlay className="w-full" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/92 flex items-center justify-center p-0 sm:p-4">
      <div
        ref={containerRef}
        onMouseMove={scheduleHide}
        className={`relative w-full bg-black text-white overflow-hidden shadow-2xl select-none flex items-center justify-center ${
          isFullscreen
            ? 'h-screen w-screen rounded-none'
            : 'max-w-5xl aspect-video sm:rounded-3xl border border-white/10 max-h-[90vh]'
        }`}
      >
        <video
          ref={videoRef}
          key={videoSrc || 'pending'}
          src={videoSrc || undefined}
          autoPlay
          playsInline
          preload="auto"
          onClick={() => {
            if (activeMenu !== null) {
              setActiveMenu(null);
            } else {
              togglePlay();
            }
          }}
          onDoubleClick={() => void toggleFullscreen()}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onLoadStart={() => setIsBuffering(true)}
          onWaiting={() => setIsBuffering(true)}
          onCanPlay={() => setIsBuffering(false)}
          onPlaying={() => setIsBuffering(false)}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => {
            if (!useFfmpeg && Number.isFinite(e.currentTarget.duration)) {
              setNativeDuration(e.currentTarget.duration);
            }
            e.currentTarget.volume = volume;
            e.currentTarget.muted = isMuted;
            e.currentTarget.playbackRate = playbackRate;
          }}
          className="w-full h-full object-contain bg-black cursor-pointer"
        >
          {resolvedSubUrl && (
            <track
              key={resolvedSubUrl}
              kind="subtitles"
              src={resolvedSubUrl}
              label={t('Subtítulos')}
              default
              onLoad={() => {
                const v = videoRef.current;
                if (v) {
                  for (let i = 0; i < v.textTracks.length; i += 1) {
                    v.textTracks[i].mode = 'showing';
                  }
                }
              }}
            />
          )}
        </video>

        {isBuffering && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25">
            <div className="flex items-center gap-2.5 px-4 py-2 rounded-full bg-black/75 border border-white/15 text-[12.5px] text-white">
              <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
              <span>{t('Cargando video...')}</span>
            </div>
          </div>
        )}

        <div
          className={`absolute inset-x-0 top-0 px-5 py-3.5 bg-gradient-to-b from-black/85 via-black/40 to-transparent flex items-center justify-between gap-3 transition-opacity duration-200 ${
            controlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          <div className="min-w-0 flex items-center gap-2.5 flex-1">
            <span className="truncate font-medium text-[14px] drop-shadow">{item.name}</span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <a
              href={api.downloadUrl(item.path, false)}
              className="p-2 rounded-full hover:bg-white/15 transition-colors"
              title="Descargar"
            >
              <Download className="w-4 h-4" />
            </a>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-full hover:bg-white/15 transition-colors"
              title={t('Cerrar (Esc)')}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div
          className={`absolute inset-x-0 bottom-0 px-4 sm:px-5 pt-10 pb-3.5 bg-gradient-to-t from-black/90 via-black/55 to-transparent space-y-2 transition-opacity duration-200 ${
            controlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          <div className="flex items-center gap-3">
            <input
              type="range"
              min={0}
              max={totalDuration > 0 ? Math.floor(totalDuration) : 100}
              value={totalDuration > 0 ? Math.min(Math.floor(totalDuration), Math.floor(displayTime)) : 0}
              disabled={totalDuration <= 0}
              onChange={(e) => setScrubValue(Number(e.target.value))}
              onPointerUp={commitScrub}
              onKeyUp={commitScrub}
              className="flex-1 h-1.5 accent-cyan-400 cursor-pointer"
            />
          </div>

          <div className="flex items-center justify-between gap-2 flex-nowrap text-[12px]">
            <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
              <button
                type="button"
                onClick={togglePlay}
                className="p-1.5 rounded-full hover:bg-white/15 transition-colors shrink-0"
                title={isPlaying ? t('Pausar (Espacio)') : t('Reproducir (Espacio)')}
              >
                {isPlaying ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5" />}
              </button>
              {hasPrevVideo && (
                <button
                  type="button"
                  onClick={() => onSelectVideo?.(videos[currentVideoIdx - 1])}
                  className="p-1.5 rounded-full hover:bg-white/15 text-slate-200 shrink-0"
                  title={t('Video anterior')}
                >
                  <SkipBack className="w-4 h-4" />
                </button>
              )}
              {hasNextVideo && (
                <button
                  type="button"
                  onClick={() => onSelectVideo?.(videos[currentVideoIdx + 1])}
                  className="p-1.5 rounded-full hover:bg-white/15 text-slate-200 shrink-0"
                  title={t('Siguiente video')}
                >
                  <SkipForward className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => jumpTo(effectiveTime - 15)}
                className="p-1.5 rounded-full hover:bg-white/15 text-slate-200 shrink-0"
                title={t('Retroceder 15s (←)')}
              >
                <RotateCcw className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => jumpTo(effectiveTime + 15)}
                className="p-1.5 rounded-full hover:bg-white/15 text-slate-200 shrink-0"
                title={t('Adelantar 15s (→)')}
              >
                <RotateCw className="w-4 h-4" />
              </button>

              <div className="flex items-center gap-1 ml-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsMuted((m) => !m)}
                  className="p-1.5 rounded-full hover:bg-white/15 text-slate-200"
                  title={t('Silenciar (M)')}
                >
                  {isMuted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={isMuted ? 0 : volume}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setVolume(val);
                    if (val > 0 && isMuted) setIsMuted(false);
                  }}
                  className="w-14 hidden md:block accent-cyan-400 cursor-pointer"
                />
              </div>

              <span className="font-mono text-[11.5px] text-slate-200 tabular-nums whitespace-nowrap ml-1">
                {formatTime(displayTime)} / {formatTime(totalDuration)}
              </span>
            </div>

            <div className="relative flex items-center gap-1 shrink-0">
              {probe && probe.audio_tracks.length > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveMenu((m) => (m === 'audio' ? null : 'audio'))}
                  className={`inline-flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-medium transition-colors whitespace-nowrap ${
                    activeMenu === 'audio'
                      ? 'bg-cyan-500/25 text-cyan-200 border border-cyan-400/40'
                      : 'hover:bg-white/15 text-slate-200 border border-transparent'
                  }`}
                  title={t('Pista de audio')}
                >
                  <Volume2 className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                  <span className="hidden sm:inline">
                    {formatAudioShortLabel(
                      probe.audio_tracks.find((t) => t.index === selectedAudio) || probe.audio_tracks[0]
                    )}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setActiveMenu((m) => (m === 'subs' ? null : 'subs'))}
                className={`p-1.5 rounded-lg transition-colors border ${
                  activeMenu === 'subs'
                    ? 'bg-cyan-500/25 text-cyan-200 border-cyan-400/40'
                    : selectedSubId
                    ? 'bg-cyan-500/15 text-cyan-300 border-cyan-400/30 hover:bg-cyan-500/25'
                    : 'hover:bg-white/15 text-slate-200 border-transparent'
                }`}
                title={t('Subtítulos')}
              >
                <Subtitles className="w-4 h-4" />
              </button>
              <input
                ref={subInputRef}
                type="file"
                accept=".srt,.vtt"
                className="hidden"
                onChange={handleLocalSubtitleUpload}
              />

              <button
                type="button"
                onClick={() => setActiveMenu((m) => (m === 'settings' ? null : 'settings'))}
                className={`p-1.5 rounded-lg transition-colors border ${
                  activeMenu === 'settings'
                    ? 'bg-cyan-500/25 text-cyan-200 border-cyan-400/40'
                    : forceVideoTranscode || playbackRate !== 1
                    ? 'bg-cyan-500/15 text-cyan-300 border-cyan-400/30 hover:bg-cyan-500/25'
                    : 'hover:bg-white/15 text-slate-200 border-transparent'
                }`}
                title={t('Ajustes de reproducción')}
              >
                <Settings2 className="w-4 h-4" />
              </button>

              {'pictureInPictureEnabled' in document && (
                <button
                  type="button"
                  onClick={() => void togglePiP()}
                  className="p-1.5 rounded-full hover:bg-white/15 transition-colors text-slate-200"
                  title="Picture-in-Picture"
                >
                  <PictureInPicture2 className="w-4 h-4" />
                </button>
              )}

              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                className="p-1.5 rounded-full hover:bg-white/15 transition-colors text-slate-200"
                title={isFullscreen ? t('Salir de pantalla completa (F)') : t('Pantalla completa (F)')}
              >
                {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
              </button>

              {activeMenu === 'audio' && probe && probe.audio_tracks.length > 0 && (
                <div className="absolute right-0 bottom-full mb-2.5 w-64 max-h-60 overflow-y-auto rounded-xl bg-zinc-950/95 border border-white/15 shadow-2xl p-1.5 z-20">
                  <div className="px-2.5 py-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-slate-400">
                    {t('Pista de audio')}
                  </div>
                  {probe.audio_tracks.map((tr) => {
                    const active = tr.index === selectedAudio;
                    return (
                      <button
                        key={tr.index}
                        type="button"
                        onClick={() => {
                          handleAudioChange(tr.index);
                          setActiveMenu(null);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left text-[12px] transition-colors ${
                          active
                            ? 'bg-cyan-500/20 text-cyan-200'
                            : 'text-slate-200 hover:bg-white/10'
                        }`}
                      >
                        <span className="truncate">{formatAudioLabel(tr)}</span>
                        {active && <Check className="w-3.5 h-3.5 text-cyan-400 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}

              {activeMenu === 'subs' && (
                <div className="absolute right-0 bottom-full mb-2.5 w-64 max-h-64 overflow-y-auto rounded-xl bg-zinc-950/95 border border-white/15 shadow-2xl p-1.5 z-20">
                  <div className="px-2.5 py-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-slate-400">
                    {t('Subtítulos')}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSubId('');
                      setActiveMenu(null);
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left text-[12px] transition-colors ${
                      !selectedSubId
                        ? 'bg-cyan-500/20 text-cyan-200'
                        : 'text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    <span>{t('Sin subtítulos')}</span>
                    {!selectedSubId && <Check className="w-3.5 h-3.5 text-cyan-400 shrink-0" />}
                  </button>
                  {allSubtitles.map((s) => {
                    const active = s.id === selectedSubId;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => {
                          setSelectedSubId(s.id);
                          setActiveMenu(null);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left text-[12px] transition-colors ${
                          active
                            ? 'bg-cyan-500/20 text-cyan-200'
                            : 'text-slate-200 hover:bg-white/10'
                        }`}
                      >
                        <span className="truncate">
                          {s.source === 'embedded' ? `[Emb] ${s.name}` : s.name}
                        </span>
                        {active && <Check className="w-3.5 h-3.5 text-cyan-400 shrink-0" />}
                      </button>
                    );
                  })}
                  <div className="mt-1 pt-1 border-t border-white/10">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveMenu(null);
                        subInputRef.current?.click();
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-[12px] text-cyan-300 hover:bg-white/10 transition-colors"
                    >
                      <Upload className="w-3.5 h-3.5 shrink-0" />
                      <span>{t('Cargar .srt / .vtt')}</span>
                    </button>
                  </div>
                </div>
              )}

              {activeMenu === 'settings' && (
                <div className="absolute right-0 bottom-full mb-2.5 w-64 rounded-xl bg-zinc-950/95 border border-white/15 shadow-2xl p-2.5 space-y-3 z-20">
                  <div>
                    <div className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-400 mb-1.5">
                      {t('Velocidad')}
                    </div>
                    <div className="flex items-center gap-1">
                      {[0.75, 1, 1.25, 1.5, 2].map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setPlaybackRate(r)}
                          className={`flex-1 py-1 rounded-lg text-[11px] font-medium transition-colors ${
                            playbackRate === r
                              ? 'bg-cyan-500/25 text-cyan-200 border border-cyan-400/40'
                              : 'bg-white/5 text-slate-300 hover:bg-white/15 border border-transparent'
                          }`}
                        >
                          {r}x
                        </button>
                      ))}
                    </div>
                  </div>
                  {probe?.ffmpeg_available && (
                    <div className="pt-2 border-t border-white/10">
                      <button
                        type="button"
                        onClick={() => {
                          handleToggleTranscodeVideo();
                          setActiveMenu(null);
                        }}
                        className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-[12px] text-slate-200 hover:bg-white/10 transition-colors"
                        title={t('Forzar transcodificación H.264 si el video se ve en negro')}
                      >
                        <span>{t('Transcodificar (H.264)')}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                            forceVideoTranscode
                              ? 'bg-cyan-500/25 text-cyan-200 border border-cyan-400/40'
                              : 'bg-white/10 text-slate-400'
                          }`}
                        >
                          {forceVideoTranscode ? 'ON' : 'OFF'}
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

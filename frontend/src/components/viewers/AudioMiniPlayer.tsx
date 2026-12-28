import React, { useEffect, useRef, useState } from 'react';
import { Music, Pause, Play, SkipBack, SkipForward, X } from 'lucide-react';
import { api } from '../../api/client';
import { useStore } from '../../store/useStore';

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const AudioMiniPlayer: React.FC = () => {
  const { audioQueue, audioIndex, audioNodeId, setAudioQueue, clearAudioQueue } = useStore();
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  const track = audioIndex >= 0 && audioIndex < audioQueue.length ? audioQueue[audioIndex] : null;

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !track) return;
    el.load();
    void el.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
  }, [track?.path]);

  if (!track) return null;

  const prev = () => {
    if (audioQueue.length === 0) return;
    const nextIdx = (audioIndex - 1 + audioQueue.length) % audioQueue.length;
    setAudioQueue(audioQueue, nextIdx, audioNodeId);
  };

  const next = () => {
    if (audioQueue.length === 0) return;
    const nextIdx = (audioIndex + 1) % audioQueue.length;
    setAudioQueue(audioQueue, nextIdx, audioNodeId);
  };

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play().then(() => setPlaying(true)).catch(() => undefined);
    } else {
      el.pause();
      setPlaying(false);
    }
  };

  return (
    <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 w-[min(94vw,520px)] px-3.5 py-2.5 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-menu)] menu-shadow flex items-center gap-3">
      <audio
        ref={audioRef}
        src={api.downloadUrl(track.path, true, audioNodeId)}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
        onEnded={next}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
      />

      <div className="w-9 h-9 rounded-xl bg-[var(--bg-active)] text-[var(--accent)] flex items-center justify-center shrink-0">
        <Music className="w-4 h-4" />
      </div>

      <div className="min-w-0 flex-1">
        <p className="text-[12.5px] font-medium text-[var(--text-primary)] truncate" title={track.name}>
          {track.name}
        </p>
        <div className="flex items-center gap-2 mt-0.5">
          <input
            type="range"
            min={0}
            max={duration || 1}
            value={Math.min(currentTime, duration || 1)}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (audioRef.current) audioRef.current.currentTime = v;
              setCurrentTime(v);
            }}
            className="flex-1 h-1 accent-[var(--primary)] cursor-pointer"
          />
          <span className="font-mono text-[10px] text-[var(--text-secondary)] shrink-0">
            {formatTime(currentTime)}/{formatTime(duration)}
          </span>
        </div>
      </div>

      <div className="flex items-center gap-1 shrink-0">
        <button type="button" onClick={prev} className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-primary)]">
          <SkipBack className="w-3.5 h-3.5" />
        </button>
        <button type="button" onClick={togglePlay} className="p-2 rounded-full bg-[var(--primary)] text-white hover:bg-[var(--primary-hover)]">
          {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
        </button>
        <button type="button" onClick={next} className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-primary)]">
          <SkipForward className="w-3.5 h-3.5" />
        </button>
        <button type="button" onClick={clearAudioQueue} className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]">
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};

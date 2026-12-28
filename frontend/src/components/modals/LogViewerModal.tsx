import React, { useEffect, useRef, useState } from 'react';
import { Download, Pause, Play, Trash2, X } from 'lucide-react';
import { api, wsUrlWithNode } from '../../api/client';
import { useI18n } from '../../i18n';
import { useStore } from '../../store/useStore';
import type { FileItem } from '../../types';

interface LogViewerModalProps {
  item: FileItem;
  onClose: () => void;
}

export const LogViewerModal: React.FC<LogViewerModalProps> = ({ item, onClose }) => {
  const { t } = useI18n();
  const activeNodeId = useStore((s) => s.activeNodeId);
  const [lines, setLines] = useState<string[]>([]);
  const [paused, setPaused] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [filterText, setFilterText] = useState('');
  const [levelFilter, setLevelFilter] = useState<'ALL' | 'ERROR' | 'WARN' | 'INFO'>('ALL');
  const pausedRef = useRef(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    const ws = new WebSocket(
      wsUrlWithNode(`/ws/logs?path=${encodeURIComponent(item.path)}&lines=200`)
    );
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.event === 'init' && Array.isArray(msg.lines)) {
          setLines(msg.lines);
        } else if (msg.event === 'append' && Array.isArray(msg.lines) && !pausedRef.current) {
          setLines((prev) => [...prev, ...msg.lines].slice(-2500));
        }
      } catch {
      }
    };
    return () => ws.close();
  }, [item.path, activeNodeId]);

  useEffect(() => {
    if (autoScroll) endRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [lines, autoScroll]);

  const filtered = lines.filter((line) => {
    if (levelFilter !== 'ALL' && !line.toUpperCase().includes(levelFilter)) return false;
    if (filterText.trim() && !line.toLowerCase().includes(filterText.trim().toLowerCase())) return false;
    return true;
  });

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-3 md:p-6">
      <div className="w-full max-w-5xl h-[85vh] bg-slate-950 text-slate-100 rounded-3xl border border-slate-800 shadow-2xl flex flex-col overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-slate-900 border-b border-slate-800">
          <div className="min-w-0">
            <p className="text-[14px] font-semibold truncate">{item.name}</p>
            <p className="text-[11px] font-mono text-slate-400 truncate">{t('tail -f en vivo')}</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <input
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder={t('Filtrar...')}
              className="px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700 text-[12px] outline-none w-36"
            />
            <select
              value={levelFilter}
              onChange={(e) => setLevelFilter(e.target.value as 'ALL' | 'ERROR' | 'WARN' | 'INFO')}
              className="px-2 py-1 rounded-lg bg-slate-800 border border-slate-700 text-[12px] outline-none"
            >
              <option value="ALL">{t('Todos')}</option>
              <option value="ERROR">ERROR</option>
              <option value="WARN">WARN</option>
              <option value="INFO">INFO</option>
            </select>
            <label className="flex items-center gap-1 text-[11.5px] text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={autoScroll}
                onChange={(e) => setAutoScroll(e.target.checked)}
              />
              Auto-scroll
            </label>
            <button
              type="button"
              onClick={() => setPaused((p) => !p)}
              className="p-1.5 rounded-lg hover:bg-slate-800"
              title={paused ? t('Reanudar') : t('Pausar')}
            >
              {paused ? <Play className="w-4 h-4 text-emerald-400" /> : <Pause className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => setLines([])}
              className="p-1.5 rounded-lg hover:bg-slate-800"
              title={t('Limpiar vista')}
            >
              <Trash2 className="w-4 h-4" />
            </button>
            <a
              href={api.downloadUrl(item.path, false)}
              className="p-1.5 rounded-lg hover:bg-slate-800"
              title={t('Descargar log completo')}
            >
              <Download className="w-4 h-4" />
            </a>
            <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-800">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <pre className="flex-1 overflow-auto p-4 font-mono text-[12px] leading-relaxed whitespace-pre-wrap break-all">
          {filtered.map((line, i) => (
            <div
              key={i}
              className={
                line.toUpperCase().includes('ERROR')
                  ? 'text-red-400'
                  : line.toUpperCase().includes('WARN')
                  ? 'text-amber-300'
                  : 'text-slate-200'
              }
            >
              {line}
            </div>
          ))}
          <div ref={endRef} />
        </pre>
      </div>
    </div>
  );
};

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Command, Folder, HardDrive, Search } from 'lucide-react';
import { useI18n } from '../../i18n';

export interface PaletteAction {
  id: string;
  label: string;
  hint?: string;
  group: string;
  groupKey?: 'drives' | 'bookmarks' | 'actions';
  icon?: React.ReactNode;
  run: () => void;
}

interface CommandPaletteModalProps {
  actions: PaletteAction[];
  onClose: () => void;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({ actions, onClose }) => {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(
      (a) =>
        a.label.toLowerCase().includes(q) ||
        a.group.toLowerCase().includes(q) ||
        (a.hint && a.hint.toLowerCase().includes(q))
    );
  }, [actions, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIdx((i) => Math.min(filtered.length - 1, i + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter' && filtered[activeIdx]) {
        e.preventDefault();
        filtered[activeIdx].run();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [filtered, activeIdx, onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4">
      <div className="fixed inset-0 bg-black/50" onClick={onClose} />
      <div className="relative z-10 w-full max-w-xl bg-[var(--bg-elevated)] border border-[var(--border-menu)] rounded-2xl menu-shadow overflow-hidden">
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[var(--border-subtle)]">
          <Search className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('Ir a carpeta, unidad o ejecutar acción...')}
            className="flex-1 bg-transparent text-[14px] text-[var(--text-primary)] outline-none"
          />
          <kbd className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-[var(--text-secondary)]">
            Esc
          </kbd>
        </div>

        <div className="max-h-[55vh] overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-[13px] text-[var(--text-secondary)]">
              {t('Sin resultados para "{query}"', { query })}
            </div>
          ) : (
            filtered.map((action, idx) => (
              <button
                key={action.id}
                type="button"
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => {
                  action.run();
                  onClose();
                }}
                className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-lg text-left transition-colors ${
                  idx === activeIdx
                    ? 'bg-[var(--bg-active)] text-[var(--text-active)]'
                    : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="shrink-0 opacity-80">
                    {action.icon ??
                      (action.groupKey === 'drives' || action.group === t('Unidades') ? (
                        <HardDrive className="w-4 h-4" />
                      ) : action.groupKey === 'bookmarks' || action.group === t('Accesos') ? (
                        <Folder className="w-4 h-4" />
                      ) : (
                        <Command className="w-4 h-4" />
                      ))}
                  </span>
                  <span className="text-[13px] font-medium truncate">{action.label}</span>
                </div>
                <span className="text-[11px] font-mono text-[var(--text-secondary)] shrink-0 truncate max-w-[160px]">
                  {action.hint || action.group}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

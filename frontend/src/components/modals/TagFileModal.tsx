import React, { useEffect, useState } from 'react';
import { Plus, Tag, X } from 'lucide-react';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import { useStore } from '../../store/useStore';
import type { FileItem } from '../../types';
import { ModalShell } from './ModalShell';

const TAG_COLORS = ['#0E7490', '#059669', '#2563EB', '#7C3AED', '#D97706', '#DC2626', '#DB2777', '#475569'];

interface TagFileModalProps {
  item: FileItem;
  onChanged: () => void;
  onClose: () => void;
}

export const TagFileModal: React.FC<TagFileModalProps> = ({ item, onChanged, onClose }) => {
  const { t } = useI18n();
  const { addToast } = useStore();
  const [tags, setTags] = useState<{ tag: string; color: string }[]>([]);
  const [newTag, setNewTag] = useState('');
  const [color, setColor] = useState(TAG_COLORS[0]);
  const [loading, setLoading] = useState(true);

  const loadTags = async () => {
    setLoading(true);
    try {
      const res = await api.getPathTags(item.path);
      setTags(res.tags);
    } catch {
      setTags([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadTags();
  }, [item.path]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newTag.trim();
    if (!clean) return;
    try {
      await api.assignTag(item.path, clean, color);
      setNewTag('');
      await loadTags();
      onChanged();
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('Error en la operación'), 'error');
    }
  };

  const handleRemove = async (tag: string) => {
    try {
      await api.removeTag(item.path, tag);
      await loadTags();
      onChanged();
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('Error en la operación'), 'error');
    }
  };

  return (
    <ModalShell title={`${t('Etiquetas')} — ${item.name}`} onClose={onClose} maxWidth="max-w-sm">
      <div className="space-y-4">
        <div className="flex flex-wrap gap-1.5 min-h-[28px]">
          {loading ? (
            <span className="text-[12px] text-[var(--text-secondary)]">{t('Cargando...')}</span>
          ) : tags.length === 0 ? (
            <span className="text-[12px] text-[var(--text-secondary)]">{t('Sin etiquetas asignadas')}</span>
          ) : (
            tags.map((tg) => (
              <span
                key={tg.tag}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[12px] font-medium text-white"
                style={{ backgroundColor: tg.color }}
              >
                <Tag className="w-3 h-3" />
                {tg.tag}
                <button
                  type="button"
                  onClick={() => void handleRemove(tg.tag)}
                  className="hover:opacity-75"
                  aria-label={t('Quitar etiqueta')}
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))
          )}
        </div>

        <form onSubmit={handleAdd} className="space-y-3 pt-2 border-t border-[var(--border-subtle)]">
          <div className="flex gap-2">
            <input
              value={newTag}
              onChange={(e) => setNewTag(e.target.value)}
              placeholder={t('Nueva etiqueta...')}
              className="flex-1 px-3 py-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[13px] outline-none focus:border-[var(--primary)]"
            />
            <button
              type="submit"
              disabled={!newTag.trim()}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[var(--primary)] text-white text-[12.5px] font-medium disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              {t('Añadir')}
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            {TAG_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setColor(c)}
                className={`w-5 h-5 rounded-full transition-transform ${color === c ? 'scale-125 ring-2 ring-offset-2 ring-[var(--accent)]' : ''}`}
                style={{ backgroundColor: c }}
                aria-label={c}
              />
            ))}
          </div>
        </form>
      </div>
    </ModalShell>
  );
};

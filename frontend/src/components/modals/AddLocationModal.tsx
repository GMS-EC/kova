import React, { useState } from 'react';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import { useStore } from '../../store/useStore';
import { ModalShell } from './ModalShell';

interface AddLocationModalProps {
  onClose: () => void;
}

export const AddLocationModal: React.FC<AddLocationModalProps> = ({ onClose }) => {
  const { t } = useI18n();
  const [label, setLabel] = useState('');
  const [path, setPath] = useState('');
  const [saving, setSaving] = useState(false);
  const { refreshSidebar, addToast } = useStore();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.addLocation(label.trim(), path.trim());
      await refreshSidebar();
      addToast(t('Ubicación añadida'), 'success');
      onClose();
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('No se pudo añadir la ubicación'), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell title={t('Añadir ubicación')} onClose={onClose} maxWidth="max-w-md">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="block text-[13px] font-medium text-[var(--text-primary)] mb-1">
            {t('Nombre corto')}
          </label>
          <input
            required
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={t('Ej. HDD_2 o Backups')}
            className="w-full px-3.5 py-2 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[var(--text-primary)] text-[14px] outline-none focus:border-[var(--primary)]"
          />
        </div>

        <div>
          <label className="block text-[13px] font-medium text-[var(--text-primary)] mb-1">
            {t('Ruta local en el servidor / contenedor')}
          </label>
          <input
            required
            value={path}
            onChange={(e) => setPath(e.target.value)}
            placeholder="/mnt/hdd2"
            className="w-full px-3.5 py-2 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[var(--text-primary)] font-mono text-[13px] outline-none focus:border-[var(--primary)]"
          />
        </div>

        <div className="p-3 rounded-2xl bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-[12px] text-[var(--text-secondary)] space-y-1.5">
          <p className="font-medium text-[var(--text-primary)]">
            {t('¿Usas Docker y no ves tu disco?')}
          </p>
          <p>
            {t('Añade el montaje en tu')} <code className="font-mono">docker-compose.yml</code> {t('y reinicia el contenedor:')}
          </p>
          <pre className="p-2 rounded-lg bg-black/5 dark:bg-white/5 font-mono text-[11px] overflow-x-auto">
{`volumes:
  - /mnt/hdd2:/mnt/hdd2`}
          </pre>
        </div>

        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-full text-[13.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            {t('Cancelar')}
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] disabled:opacity-60 text-white text-[13.5px] font-medium"
          >
            {saving ? t('Guardando...') : t('Añadir ubicación')}
          </button>
        </div>
      </form>
    </ModalShell>
  );
};

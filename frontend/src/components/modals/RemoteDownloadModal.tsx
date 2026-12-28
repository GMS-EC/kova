import React, { useState } from 'react';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import { useStore } from '../../store/useStore';
import { ModalShell } from './ModalShell';

interface RemoteDownloadModalProps {
  destination: string;
  onClose: () => void;
}

export const RemoteDownloadModal: React.FC<RemoteDownloadModalProps> = ({ destination, onClose }) => {
  const { t } = useI18n();
  const [url, setUrl] = useState('');
  const [filename, setFilename] = useState('');
  const [saving, setSaving] = useState(false);
  const addToast = useStore((s) => s.addToast);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    setSaving(true);
    try {
      await api.remoteDownload(url.trim(), destination, filename.trim() || undefined);
      addToast(t('Descarga remota iniciada en segundo plano'), 'success');
      onClose();
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('No se pudo iniciar la descarga'), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell title={t('Descargar desde URL')} onClose={onClose} maxWidth="max-w-md">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="block text-[13px] font-medium text-[var(--text-primary)] mb-1">
            {t('URL del archivo (HTTP / HTTPS)')}
          </label>
          <input
            autoFocus
            required
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://ejemplo.com/archivo.iso"
            className="w-full px-3.5 py-2 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[13.5px] outline-none focus:border-[var(--primary)]"
          />
        </div>
        <div>
          <label className="block text-[13px] font-medium text-[var(--text-primary)] mb-1">
            {t('Nombre de destino (opcional)')}
          </label>
          <input
            value={filename}
            onChange={(e) => setFilename(e.target.value)}
            placeholder={t('Automático desde la URL')}
            className="w-full px-3.5 py-2 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[13.5px] outline-none focus:border-[var(--primary)]"
          />
        </div>
        <p className="text-[11.5px] font-mono text-[var(--text-secondary)] truncate">
          {t('Destino:')} {destination}
        </p>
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
            {saving ? t('Iniciando...') : t('Descargar al servidor')}
          </button>
        </div>
      </form>
    </ModalShell>
  );
};

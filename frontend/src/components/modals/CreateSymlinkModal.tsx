import React, { useState } from 'react';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import { useStore } from '../../store/useStore';
import { ModalShell } from './ModalShell';

interface CreateSymlinkModalProps {
  parentPath: string;
  onCreated: () => void;
  onClose: () => void;
}

export const CreateSymlinkModal: React.FC<CreateSymlinkModalProps> = ({
  parentPath,
  onCreated,
  onClose,
}) => {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [targetPath, setTargetPath] = useState('');
  const [saving, setSaving] = useState(false);
  const addToast = useStore((s) => s.addToast);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !targetPath.trim()) return;
    setSaving(true);
    try {
      await api.createSymlink(parentPath, name.trim(), targetPath.trim());
      addToast(t('Enlace simbólico creado'), 'success');
      onCreated();
      onClose();
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('No se pudo crear el enlace simbólico'), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell title={t('Nuevo enlace simbólico')} onClose={onClose} maxWidth="max-w-md">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="block text-[13px] font-medium text-[var(--text-primary)] mb-1.5">
            {t('Nombre del enlace')}
          </label>
          <input
            autoFocus
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('acceso-directo')}
            className="w-full px-3.5 py-2 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[13.5px] text-[var(--text-primary)] outline-none focus:border-[var(--primary)]"
          />
        </div>

        <div>
          <label className="block text-[13px] font-medium text-[var(--text-primary)] mb-1.5">
            {t('Ruta destino (dentro de las raíces permitidas)')}
          </label>
          <input
            required
            value={targetPath}
            onChange={(e) => setTargetPath(e.target.value)}
            placeholder={t('/data/carpeta-o-archivo')}
            className="w-full px-3.5 py-2 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[13px] font-mono text-[var(--text-primary)] outline-none focus:border-[var(--primary)]"
          />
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
            {saving ? t('Creando...') : t('Crear enlace')}
          </button>
        </div>
      </form>
    </ModalShell>
  );
};

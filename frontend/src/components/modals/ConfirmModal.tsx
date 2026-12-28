import React, { useState } from 'react';
import { useI18n } from '../../i18n';
import { ModalShell } from './ModalShell';

interface ConfirmModalProps {
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  permanentToggle?: boolean;
  onConfirm: (permanent: boolean) => void;
  onClose: () => void;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  title,
  message,
  confirmLabel,
  danger = false,
  permanentToggle = false,
  onConfirm,
  onClose,
}) => {
  const { t } = useI18n();
  const [permanent, setPermanent] = useState(false);

  const effectiveLabel = permanentToggle
    ? permanent
      ? t('Eliminar permanentemente')
      : t('Mover a la papelera')
    : confirmLabel ?? t('Confirmar');

  const isDanger = permanentToggle ? permanent : danger;

  return (
    <ModalShell title={title} onClose={onClose} maxWidth="max-w-sm">
      <p className="text-[14px] text-[var(--text-secondary)] mb-4 leading-relaxed">{message}</p>

      {permanentToggle && (
        <label className="flex items-start gap-2.5 mb-5 p-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={permanent}
            onChange={(e) => setPermanent(e.target.checked)}
            className="mt-0.5 w-4 h-4 accent-red-600"
          />
          <span className="text-[12.5px] text-[var(--text-primary)] leading-snug">
            {t('Eliminar permanentemente')} <span className="text-[var(--text-secondary)]">{t('(no se puede deshacer)')}</span>
          </span>
        </label>
      )}

      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="px-4 py-2 rounded-full text-[13.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
        >
          {t('Cancelar')}
        </button>
        <button
          type="button"
          onClick={() => {
            onConfirm(permanent);
            onClose();
          }}
          className={`px-4 py-2 rounded-full text-[13.5px] font-medium text-white transition-colors ${
            isDanger ? 'bg-red-600 hover:bg-red-700' : 'bg-[var(--primary)] hover:bg-[var(--primary-hover)]'
          }`}
        >
          {effectiveLabel}
        </button>
      </div>
    </ModalShell>
  );
};

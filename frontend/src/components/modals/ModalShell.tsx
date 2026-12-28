import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '../../i18n';

interface ModalShellProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidth?: string;
}

export const ModalShell: React.FC<ModalShellProps> = ({
  title,
  onClose,
  children,
  maxWidth = 'max-w-md',
}) => {
  const { t } = useI18n();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-2 sm:p-4">
      <div
        className="fixed inset-0 bg-black/50"
        onClick={onClose}
      />
      <div
        className={`relative z-10 w-full ${maxWidth} max-h-[92dvh] flex flex-col bg-[var(--bg-elevated)] border border-[var(--border-menu)] rounded-2xl menu-shadow overflow-hidden`}
      >
        <div className="shrink-0 flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-[var(--border-subtle)]">
          <h3 className="text-[15px] font-semibold text-[var(--text-primary)] truncate">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('Cerrar')}
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-3.5 sm:py-4">{children}</div>
      </div>
    </div>
  );
};

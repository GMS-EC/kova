import React, { useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import { ModalShell } from './ModalShell';

interface InputModalProps {
  title: string;
  label: string;
  defaultValue?: string;
  placeholder?: string;
  submitLabel?: string;
  extraFormatSelect?: boolean;
  onSubmit: (value: string, format?: 'zip' | 'tar.gz') => void;
  onClose: () => void;
}

export const InputModal: React.FC<InputModalProps> = ({
  title,
  label,
  defaultValue = '',
  placeholder = '',
  submitLabel,
  extraFormatSelect = false,
  onSubmit,
  onClose,
}) => {
  const { t } = useI18n();
  const [value, setValue] = useState(defaultValue);
  const [format, setFormat] = useState<'zip' | 'tar.gz'>('zip');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 20);
  }, []);

  const handleForm = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) return;
    onSubmit(trimmed, format);
    onClose();
  };

  return (
    <ModalShell title={title} onClose={onClose} maxWidth="max-w-sm">
      <form onSubmit={handleForm} className="space-y-4">
        <div>
          <label className="block text-[13px] font-medium text-[var(--text-primary)] mb-1.5">
            {label}
          </label>
          <input
            ref={inputRef}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={placeholder}
            className="w-full px-3.5 py-2 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[var(--text-primary)] text-[14px] outline-none focus:border-[var(--primary)]"
          />
        </div>

        {extraFormatSelect && (
          <div>
            <label className="block text-[13px] font-medium text-[var(--text-primary)] mb-1.5">
              {t('Formato')}
            </label>
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value as 'zip' | 'tar.gz')}
              className="w-full px-3.5 py-2 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[var(--text-primary)] text-[14px] outline-none focus:border-[var(--primary)]"
            >
              <option value="zip">{t('.zip (Estándar)')}</option>
              <option value="tar.gz">{t('.tar.gz (Linux)')}</option>
            </select>
          </div>
        )}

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
            className="px-4 py-2 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-[13.5px] font-medium"
          >
            {submitLabel ?? t('Guardar')}
          </button>
        </div>
      </form>
    </ModalShell>
  );
};

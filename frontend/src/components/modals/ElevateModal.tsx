import React, { useEffect, useState } from 'react';
import { Fingerprint, ShieldAlert } from 'lucide-react';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import { useStore } from '../../store/useStore';
import { getPasskeyAssertion, isWebAuthnSupported } from '../../utils/webauthn';
import { ModalShell } from './ModalShell';

interface ElevateModalProps {
  onSuccess: () => void;
  onCancel: () => void;
}

export const ElevateModal: React.FC<ElevateModalProps> = ({ onSuccess, onCancel }) => {
  const { t } = useI18n();
  const { user, elevationTtlMinutes, setAuthState, addToast } = useStore();
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [hasPasskeys, setHasPasskeys] = useState(false);
  const [passkeyLoading, setPasskeyLoading] = useState(false);

  useEffect(() => {
    if (!isWebAuthnSupported()) return;
    let active = true;
    api
      .listPasskeys()
      .then((res) => {
        if (active && res.passkeys.length > 0) setHasPasskeys(true);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const handlePasskeyElevate = async () => {
    setPasskeyLoading(true);
    setError('');
    try {
      const opts = await api.elevatePasskeyOptions();
      const credential = await getPasskeyAssertion(opts.options);
      const res = await api.elevatePasskeyVerify(opts.challenge_id, credential);
      setAuthState({
        elevated: res.elevated,
        elevatedUntil: res.elevated_until,
        elevationTtlMinutes: res.ttl_minutes,
      });
      addToast(t('Modo elevado activado ({min} min)', { min: res.ttl_minutes }), 'success');
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('No se pudo activar el modo elevado'));
    } finally {
      setPasskeyLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) return;
    setSubmitting(true);
    setError('');
    try {
      const res = await api.elevate(password, totpCode.trim() || undefined);
      setAuthState({
        elevated: res.elevated,
        elevatedUntil: res.elevated_until,
        elevationTtlMinutes: res.ttl_minutes,
      });
      addToast(t('Modo elevado activado ({min} min)', { min: res.ttl_minutes }), 'success');
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('No se pudo activar el modo elevado'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell title={t('Confirmar modo elevado (root)')} onClose={onCancel} maxWidth="max-w-sm">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-[12.5px] text-[var(--text-primary)]">
          <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
          <p className="leading-snug">
            {t(
              'Esta acción modifica archivos protegidos del sistema o permisos de propietario. Confirma tu contraseña para habilitar el modo elevado durante {min} minutos.',
              { min: elevationTtlMinutes }
            )}
          </p>
        </div>

        {hasPasskeys && (
          <button
            type="button"
            disabled={passkeyLoading || submitting}
            onClick={() => void handlePasskeyElevate()}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-hover)] text-[13px] font-medium text-[var(--text-primary)] disabled:opacity-50 transition-colors cursor-pointer"
          >
            <Fingerprint className="w-4 h-4 text-[var(--accent)]" />
            {passkeyLoading ? t('Verificando...') : t('Confirmar con Passkey / biometría')}
          </button>
        )}

        <div>
          <label className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
            {t('Contraseña de administrador')}
          </label>
          <input
            type="password"
            autoFocus={!hasPasskeys}
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            className="w-full px-3 py-2 text-[13.5px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-primary)] outline-none focus:border-[var(--primary)]"
          />
        </div>

        {user?.totp_enabled && (
          <div>
            <label className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
              {t('Código 2FA (TOTP)')}
            </label>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value)}
              placeholder="123456"
              className="w-full px-3 py-2 text-[13.5px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-primary)] outline-none focus:border-[var(--primary)] font-mono"
            />
          </div>
        )}

        {error && (
          <p className="text-[12.5px] text-red-500 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2">
            {error}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="px-3.5 py-2 rounded-xl text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] transition-colors"
          >
            {t('Cancelar')}
          </button>
          <button
            type="submit"
            disabled={submitting || passkeyLoading || !password}
            className="px-4 py-2 rounded-xl text-[13px] font-medium bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white transition-colors cursor-pointer"
          >
            {submitting ? t('Verificando...') : t('Activar modo elevado')}
          </button>
        </div>
      </form>
    </ModalShell>
  );
};

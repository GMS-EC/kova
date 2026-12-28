import React, { useState } from 'react';
import { Fingerprint, Moon, ShieldCheck, Sun } from 'lucide-react';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import { useStore } from '../../store/useStore';
import { getPasskeyAssertion, isWebAuthnSupported } from '../../utils/webauthn';

interface AuthScreenProps {
  setupRequired: boolean;
  onSuccess: () => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  setupRequired,
  onSuccess,
}) => {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [needs2fa, setNeeds2fa] = useState(false);
  const [loading, setLoading] = useState(false);
  const [passkeyLoading, setPasskeyLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const addToast = useStore((s) => s.addToast);
  const darkMode = useStore((s) => s.darkMode);
  const setDarkMode = useStore((s) => s.setDarkMode);
  const { lang, setLang, t } = useI18n();
  const webauthnOk = isWebAuthnSupported();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (setupRequired && password !== confirmPassword) {
      setError(t('Las contraseñas no coinciden'));
      return;
    }

    setLoading(true);
    try {
      if (setupRequired) {
        await api.setupAdmin(username.trim(), password);
        addToast(t('Cuenta de administrador creada'), 'success');
      } else {
        await api.login(username.trim(), password, totpCode.trim() || undefined);
      }
      onSuccess();
    } catch (err) {
      const msg = err instanceof Error ? err.message : t('Error de autenticación');
      if (msg.toLowerCase().includes('2fa')) {
        setNeeds2fa(true);
      }
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const handlePasskeyLogin = async () => {
    setError(null);
    if (!webauthnOk) {
      setError(t('Passkeys requiere HTTPS (por ejemplo Cloudflare Tunnel) o localhost.'));
      return;
    }
    setPasskeyLoading(true);
    try {
      const optsRes = await api.passkeyLoginOptions();
      const assertion = await getPasskeyAssertion(optsRes.options);
      await api.passkeyLoginVerify(optsRes.challenge_id, assertion);
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('No se pudo iniciar sesión con Passkey'));
    } finally {
      setPasskeyLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--bg-sidebar)] px-4 relative">
      <div className="absolute top-4 right-4 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setDarkMode(!darkMode)}
          title={darkMode ? t('Cambiar a modo claro') : t('Cambiar a modo oscuro')}
          aria-label={darkMode ? t('Cambiar a modo claro') : t('Cambiar a modo oscuro')}
          className="p-1.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-menu)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
        >
          {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
        </button>
        <div className="inline-flex items-center p-0.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-menu)] text-[11.5px] font-medium">
          <button
            type="button"
            onClick={() => setLang('es')}
            className={`px-2.5 py-1 rounded-full transition-colors ${lang === 'es' ? 'bg-[var(--primary)] text-white' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}`}
          >
            ES
          </button>
          <button
            type="button"
            onClick={() => setLang('en')}
            className={`px-2.5 py-1 rounded-full transition-colors ${lang === 'en' ? 'bg-[var(--primary)] text-white' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}`}
          >
            EN
          </button>
        </div>
      </div>
      <div className="w-full max-w-sm bg-[var(--bg-elevated)] border border-[var(--border-menu)] rounded-2xl p-7 menu-shadow">
        <div className="flex flex-col items-center text-center mb-6">
          <img src="/logo.svg" alt="Kova" className="w-12 h-12 mb-3" />
          <h1 className="text-[18px] font-semibold text-[var(--text-primary)] tracking-tight">
            {setupRequired ? t('Configura tu cuenta') : 'Kova'}
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)] mt-1">
            {setupRequired
              ? t('Crea el usuario administrador para proteger tus archivos.')
              : t('Inicia sesión para acceder a tus archivos del servidor.')}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-[12.5px] font-medium text-[var(--text-primary)] mb-1">
              {t('Usuario')}
            </label>
            <input
              type="text"
              required
              autoFocus={!needs2fa}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full px-3.5 py-2 rounded-lg border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[var(--text-primary)] text-[14px] outline-none focus:border-[var(--primary)]"
              placeholder="admin"
            />
          </div>

          <div>
            <label className="block text-[12.5px] font-medium text-[var(--text-primary)] mb-1">
              {t('Contraseña')}
            </label>
            <input
              type="password"
              required
              minLength={4}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3.5 py-2 rounded-lg border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[var(--text-primary)] text-[14px] outline-none focus:border-[var(--primary)]"
              placeholder="••••••••"
            />
          </div>

          {setupRequired && (
            <div>
              <label className="block text-[12.5px] font-medium text-[var(--text-primary)] mb-1">
                {t('Confirmar contraseña')}
              </label>
              <input
                type="password"
                required
                minLength={4}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[var(--text-primary)] text-[14px] outline-none focus:border-[var(--primary)]"
                placeholder="••••••••"
              />
            </div>
          )}

          {!setupRequired && needs2fa && (
            <div>
              <label className="flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--text-primary)] mb-1">
                <ShieldCheck className="w-3.5 h-3.5 text-[var(--accent)]" />
                {t('Código 2FA (o recuperación)')}
              </label>
              <input
                type="text"
                required
                autoFocus
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                placeholder="123456 o ABCD-1234"
                className="w-full px-3.5 py-2 rounded-lg border border-[var(--primary)] bg-[var(--bg-canvas)] text-[var(--text-primary)] font-mono text-[14px] text-center tracking-wider outline-none"
              />
            </div>
          )}

          {error && (
            <div className="text-[12.5px] text-red-600 bg-red-50 dark:bg-red-950/40 rounded-lg px-3 py-2">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading || passkeyLoading}
            className="w-full py-2.5 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] active:scale-[0.98] disabled:opacity-60 text-white text-[14px] font-medium transition-all cursor-pointer"
          >
            {loading ? t('Verificando...') : setupRequired ? t('Crear administrador') : t('Iniciar sesión')}
          </button>

          {!setupRequired && (
            <>
              <div className="flex items-center gap-3 py-0.5 text-[11.5px] text-[var(--text-secondary)]">
                <span className="h-px flex-1 bg-[var(--border-subtle)]" />
                <span>o</span>
                <span className="h-px flex-1 bg-[var(--border-subtle)]" />
              </div>

              <button
                type="button"
                disabled={loading || passkeyLoading}
                onClick={() => void handlePasskeyLogin()}
                className="w-full py-2.5 rounded-lg border border-[var(--border-menu)] hover:bg-[var(--bg-hover)] disabled:opacity-60 text-[var(--text-primary)] text-[13.5px] font-medium transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                <Fingerprint className="w-4 h-4 text-[var(--accent)]" />
                {passkeyLoading ? t('Verificando...') : t('Entrar con Passkey')}
              </button>
            </>
          )}
        </form>
      </div>
    </div>
  );
};

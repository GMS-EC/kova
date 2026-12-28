import React from 'react';
import { ArrowLeft, Ban, Clock, FileQuestion, FileX, Moon, RefreshCw, Sun, Unlink } from 'lucide-react';
import { useI18n, type TranslationKey } from '../../i18n';
import { useStore } from '../../store/useStore';

export type ErrorVariant =
  | 'expired'
  | 'limit'
  | 'deleted'
  | 'link_not_found'
  | 'page_not_found'
  | 'generic';

interface ErrorPageProps {
  variant: ErrorVariant;
  statusCode?: number | null;
  detail?: string | null;
  path?: string;
  onRetry?: () => void;
}

const META: Record<
  ErrorVariant,
  {
    code: string;
    label: string;
    titleKey: TranslationKey;
    descKey: TranslationKey;
    icon: React.FC<{ className?: string }>;
  }
> = {
  expired: {
    code: '410',
    label: 'GONE',
    titleKey: 'Enlace caducado',
    descKey: 'El tiempo de validez de este enlace ha terminado. Solicita uno nuevo al propietario del archivo.',
    icon: Clock,
  },
  limit: {
    code: '410',
    label: 'GONE',
    titleKey: 'Límite de descargas alcanzado',
    descKey: 'Este enlace alcanzó el máximo de descargas permitido y ya no está disponible.',
    icon: Ban,
  },
  deleted: {
    code: '404',
    label: 'NOT FOUND',
    titleKey: 'Archivo eliminado',
    descKey: 'El archivo o carpeta original fue movido o eliminado del servidor.',
    icon: FileX,
  },
  link_not_found: {
    code: '404',
    label: 'NOT FOUND',
    titleKey: 'Enlace no encontrado',
    descKey: 'El enlace no existe, fue revocado o la dirección está incompleta.',
    icon: Unlink,
  },
  page_not_found: {
    code: '404',
    label: 'NOT FOUND',
    titleKey: 'Página no encontrada',
    descKey: 'La ruta solicitada no corresponde a ninguna sección de Kova.',
    icon: FileQuestion,
  },
  generic: {
    code: 'ERROR',
    label: 'UNAVAILABLE',
    titleKey: 'No disponible',
    descKey: 'No se pudo completar la solicitud en este momento.',
    icon: FileQuestion,
  },
};

export const ErrorPage: React.FC<ErrorPageProps> = ({
  variant,
  statusCode,
  detail,
  path,
  onRetry,
}) => {
  const { lang, setLang, t } = useI18n();
  const darkMode = useStore((s) => s.darkMode);
  const setDarkMode = useStore((s) => s.setDarkMode);
  const info = META[variant];
  const Icon = info.icon;
  const displayCode = statusCode ? String(statusCode) : info.code;

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col">
      <header className="w-full max-w-2xl mx-auto px-5 pt-6 flex items-center justify-between">
        <a href="/" className="inline-flex items-center gap-2 text-[var(--text-primary)]">
          <img src="/logo.svg" alt="Kova" className="w-6 h-6" />
          <span className="text-[14px] font-semibold tracking-tight">Kova</span>
        </a>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setDarkMode(!darkMode)}
            title={darkMode ? t('Cambiar a modo claro') : t('Cambiar a modo oscuro')}
            aria-label={darkMode ? t('Cambiar a modo claro') : t('Cambiar a modo oscuro')}
            className="p-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
          >
            {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
          <div className="inline-flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[11px] font-medium">
            <button
              type="button"
              onClick={() => setLang('es')}
              className={`px-2 py-0.5 rounded transition-colors ${
                lang === 'es'
                  ? 'bg-[var(--bg-active)] text-[var(--text-active)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              ES
            </button>
            <button
              type="button"
              onClick={() => setLang('en')}
              className={`px-2 py-0.5 rounded transition-colors ${
                lang === 'en'
                  ? 'bg-[var(--bg-active)] text-[var(--text-active)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              EN
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-5 pb-16">
        <div className="w-full max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-7">
          <div className="flex items-center justify-between mb-5">
            <span className="inline-flex items-center gap-2 font-mono text-[12px] font-medium text-[var(--text-secondary)]">
              <span className="text-[var(--text-primary)]">{displayCode}</span>
              <span className="opacity-40">/</span>
              <span>{info.label}</span>
            </span>
            <Icon className="w-5 h-5 text-[var(--text-secondary)]" />
          </div>

          <h1 className="text-[20px] font-semibold tracking-tight text-[var(--text-primary)] mb-2">
            {t(info.titleKey)}
          </h1>
          <p className="text-[13.5px] leading-relaxed text-[var(--text-secondary)]">
            {variant === 'generic' && detail ? detail : t(info.descKey)}
          </p>

          {path && (
            <div className="mt-4 px-3 py-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] font-mono text-[12px] text-[var(--text-secondary)] break-all">
              {path}
            </div>
          )}

          <div className="mt-6 pt-5 border-t border-[var(--border-subtle)] flex items-center gap-2.5 flex-wrap">
            {variant === 'page_not_found' ? (
              <a
                href="/"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-[13px] font-medium transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                {t('Volver al inicio')}
              </a>
            ) : (
              <>
                {onRetry && (
                  <button
                    type="button"
                    onClick={onRetry}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] text-[13px] font-medium transition-colors"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    {t('Reintentar')}
                  </button>
                )}
                <a
                  href="/"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] text-[13px] font-medium transition-colors"
                >
                  {t('Ir a Kova')}
                </a>
              </>
            )}
          </div>
        </div>
      </main>
    </div>
  );
};

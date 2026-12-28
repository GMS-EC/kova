import React, { useEffect, useState } from 'react';
import { Check, Copy, Link2, ShieldCheck } from 'lucide-react';
import { api } from '../../api/client';
import { useI18n, type TranslationKey } from '../../i18n';
import { useStore } from '../../store/useStore';
import type { FileItem } from '../../types';
import { copyToClipboard } from '../../utils/compat';
import { formatBytes, formatDateSpanish } from '../../utils/format';
import { ModalShell } from './ModalShell';

interface PropertiesChmodModalProps {
  item: FileItem;
  onUpdated: () => void;
  onClose: () => void;
}

function parseOctalToBits(octal: string): number {
  const cleaned = octal.replace(/[^0-7]/g, '').slice(-3).padStart(3, '0');
  const val = parseInt(cleaned, 8);
  return Number.isNaN(val) ? 0o644 : val & 0o777;
}

function bitsToOctal(bits: number, prefix = ''): string {
  const base = (bits & 0o777).toString(8).padStart(3, '0');
  return prefix ? `${prefix}${base}` : base;
}

function bitsToSymbolic(bits: number): string {
  const seg = (val: number) => `${val & 4 ? 'r' : '-'}${val & 2 ? 'w' : '-'}${val & 1 ? 'x' : '-'}`;
  return `${seg((bits >> 6) & 7)}${seg((bits >> 3) & 7)}${seg(bits & 7)}`;
}

const PERM_ROWS: { labelKey: TranslationKey; shift: number }[] = [
  { labelKey: 'Propietario', shift: 6 },
  { labelKey: 'Grupo', shift: 3 },
  { labelKey: 'Otros', shift: 0 },
];

export const PropertiesChmodModal: React.FC<PropertiesChmodModalProps> = ({
  item,
  onUpdated,
  onClose,
}) => {
  const { t } = useI18n();
  const { authEnabled, user } = useStore();
  const [statItem, setStatItem] = useState<FileItem>(item);
  const canUseChown = Boolean(statItem.can_chown) && (!authEnabled || user?.role === 'admin');
  const [calcLoading, setCalcLoading] = useState(false);
  const [modeOctal, setModeOctal] = useState(item.mode_octal || '644');
  const [recursive, setRecursive] = useState(false);
  const [saving, setSaving] = useState(false);

  const [ownerInput, setOwnerInput] = useState(item.owner || '');
  const [groupInput, setGroupInput] = useState(item.group || '');
  const [chownRecursive, setChownRecursive] = useState(false);
  const [savingChown, setSavingChown] = useState(false);

  const [algo, setAlgo] = useState<'sha256' | 'md5'>('sha256');
  const [hashLoading, setHashLoading] = useState(false);
  const [computedHash, setComputedHash] = useState<string | null>(null);
  const [verifyHash, setVerifyHash] = useState('');

  const addToast = useStore((s) => s.addToast);

  useEffect(() => {
    setStatItem(item);
    setModeOctal(item.mode_octal || '644');
    setOwnerInput(item.owner || '');
    setGroupInput(item.group || '');
    setComputedHash(null);
    setVerifyHash('');

    let active = true;
    void api
      .stat(item.path, false)
      .then((res) => {
        if (!active) return;
        setStatItem(res.item);
        setModeOctal(res.item.mode_octal || '644');
        setOwnerInput(res.item.owner || '');
        setGroupInput(res.item.group || '');
      })
      .catch(() => {
      });
    return () => {
      active = false;
    };
  }, [item]);

  const bits = parseOctalToBits(modeOctal);
  const specialPrefix = modeOctal.length === 4 ? modeOctal[0] : '';

  const toggleBit = (shift: number, bit: number) => {
    const mask = bit << shift;
    const next = bits ^ mask;
    setModeOctal(bitsToOctal(next, specialPrefix));
  };

  const handleCalcSize = async () => {
    setCalcLoading(true);
    try {
      const res = await api.stat(item.path, true);
      setStatItem(res.item);
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('No se pudo calcular el tamaño'), 'error');
    } finally {
      setCalcLoading(false);
    }
  };

  const handleSaveChmod = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.chmod(item.path, modeOctal.trim(), recursive);
      setStatItem((prev) => ({ ...res.item, can_chown: prev.can_chown }));
      addToast(t('Permisos actualizados'), 'success');
      onUpdated();
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('No se pudieron cambiar los permisos'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveChown = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingChown(true);
    try {
      const res = await api.chown(
        item.path,
        ownerInput.trim() || null,
        groupInput.trim() || null,
        chownRecursive
      );
      setStatItem((prev) => ({ ...res.item, can_chown: prev.can_chown }));
      addToast(t('Propietario actualizado'), 'success');
      onUpdated();
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('No se pudo cambiar el propietario'), 'error');
    } finally {
      setSavingChown(false);
    }
  };

  const handleCalcChecksum = async () => {
    setHashLoading(true);
    try {
      const res = await api.checksum(item.path, algo);
      setComputedHash(res.hash);
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('No se pudo calcular el checksum'), 'error');
    } finally {
      setHashLoading(false);
    }
  };

  const handleCopyHash = async () => {
    if (!computedHash) return;
    const ok = await copyToClipboard(computedHash);
    addToast(ok ? t('Hash copiado') : t('No se pudo copiar el hash'), ok ? 'success' : 'error');
  };

  const normalizedVerify = verifyHash.trim().toLowerCase();
  const hashMatches =
    computedHash && normalizedVerify ? computedHash.toLowerCase() === normalizedVerify : null;

  return (
    <ModalShell title={t('Propiedades y permisos')} onClose={onClose} maxWidth="max-w-lg">
      <div className="space-y-4 text-[13.5px] max-h-[78vh] overflow-y-auto pr-1">
        <div className="grid grid-cols-[110px_1fr] gap-y-2 gap-x-3">
          <span className="text-[var(--text-secondary)]">{t('Nombre')}</span>
          <span className="font-medium text-[var(--text-primary)] break-all">{statItem.name}</span>

          <span className="text-[var(--text-secondary)]">{t('Ruta')}</span>
          <span className="font-mono text-[12px] text-[var(--text-primary)] break-all">{statItem.path}</span>

          <span className="text-[var(--text-secondary)]">{t('Tipo')}</span>
          <span className="text-[var(--text-primary)]">
            {statItem.is_symlink ? t('Enlace simbólico') : statItem.is_dir ? t('Carpeta') : statItem.mime_type}
          </span>

          {statItem.is_symlink && (
            <>
              <span className="text-[var(--text-secondary)] flex items-center gap-1">
                <Link2 className="w-3.5 h-3.5" />
                {t('Destino')}
              </span>
              <span
                className={`font-mono text-[12px] break-all ${
                  statItem.symlink_broken ? 'text-red-500' : 'text-[var(--text-primary)]'
                }`}
              >
                {statItem.symlink_target || '—'}
                {statItem.symlink_broken ? ` ${t('(enlace roto)')}` : ''}
              </span>
            </>
          )}

          <span className="text-[var(--text-secondary)]">{t('Tamaño')}</span>
          <div className="flex items-center gap-2">
            <span className="text-[var(--text-primary)] tabular-nums">
              {statItem.is_dir && statItem.recursive_size === undefined
                ? '—'
                : formatBytes(statItem.recursive_size ?? statItem.size)}
            </span>
            {statItem.is_dir && statItem.recursive_size === undefined && (
              <button
                type="button"
                onClick={() => void handleCalcSize()}
                disabled={calcLoading}
                className="text-[12px] text-[var(--primary)] hover:underline"
              >
                {calcLoading ? t('Calculando...') : t('Calcular')}
              </button>
            )}
          </div>

          {statItem.is_dir && statItem.file_count !== undefined && (
            <>
              <span className="text-[var(--text-secondary)]">{t('Contenido')}</span>
              <span className="text-[var(--text-primary)]">
                {t('{files} archivo(s), {dirs} carpeta(s)', {
                  files: statItem.file_count,
                  dirs: statItem.dir_count ?? 0,
                })}
              </span>
            </>
          )}

          <span className="text-[var(--text-secondary)]">{t('Propietario')}</span>
          <span className="text-[var(--text-primary)]">
            {statItem.owner}
            {statItem.group ? ` : ${statItem.group}` : ''}
          </span>

          <span className="text-[var(--text-secondary)]">{t('Modificado')}</span>
          <span className="text-[var(--text-primary)]">{formatDateSpanish(statItem.mtime)}</span>
        </div>

        <form onSubmit={handleSaveChmod} className="pt-4 border-t border-[var(--border-subtle)] space-y-3">
          <div className="flex items-center justify-between gap-3">
            <label className="text-[13px] font-semibold text-[var(--text-primary)]">
              {t('Permisos (chmod)')}
            </label>
            <div className="flex items-center gap-2">
              <span className="font-mono text-[12px] text-[var(--text-secondary)]">
                {bitsToSymbolic(bits)}
              </span>
              <input
                value={modeOctal}
                onChange={(e) => setModeOctal(e.target.value.replace(/[^0-7]/g, '').slice(0, 4))}
                className="w-20 px-2.5 py-1 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[var(--text-primary)] font-mono text-[13px] text-center outline-none focus:border-[var(--primary)]"
                placeholder="755"
              />
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border-subtle)] overflow-hidden">
            <table className="w-full text-[12.5px]">
              <thead className="bg-[var(--bg-sidebar)] text-[var(--text-secondary)]">
                <tr>
                  <th className="py-1.5 px-3 text-left font-medium">{t('Ámbito')}</th>
                  <th className="py-1.5 px-2 text-center font-medium">{t('Lectura (r)')}</th>
                  <th className="py-1.5 px-2 text-center font-medium">{t('Escritura (w)')}</th>
                  <th className="py-1.5 px-2 text-center font-medium">{t('Ejecución (x)')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]/60">
                {PERM_ROWS.map((row) => {
                  const val = (bits >> row.shift) & 7;
                  return (
                    <tr key={row.labelKey}>
                      <td className="py-1.5 px-3 text-[var(--text-primary)] font-medium">{t(row.labelKey)}</td>
                      {[4, 2, 1].map((bit) => (
                        <td key={bit} className="py-1.5 px-2 text-center">
                          <input
                            type="checkbox"
                            checked={Boolean(val & bit)}
                            onChange={() => toggleBit(row.shift, bit)}
                            className="w-4 h-4 accent-[var(--primary)] cursor-pointer"
                          />
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {statItem.is_dir && (
            <label className="flex items-center gap-2 text-[12.5px] text-[var(--text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={recursive}
                onChange={(e) => setRecursive(e.target.checked)}
                className="rounded border-slate-300"
              />
              {t('Aplicar recursivamente a subcarpetas y archivos')}
            </label>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-1.5 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] disabled:opacity-60 text-white text-[13px] font-medium"
            >
              {saving ? t('Aplicando...') : t('Aplicar permisos')}
            </button>
          </div>
        </form>

        {canUseChown && (
          <form onSubmit={handleSaveChown} className="pt-4 border-t border-[var(--border-subtle)] space-y-3">
            <p className="text-[13px] font-semibold text-[var(--text-primary)]">
              {t('Propietario y grupo (chown)')}
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <input
                value={ownerInput}
                onChange={(e) => setOwnerInput(e.target.value)}
                placeholder={t('Usuario o UID')}
                className="px-3 py-1.5 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[13px] text-[var(--text-primary)] outline-none focus:border-[var(--primary)]"
              />
              <input
                value={groupInput}
                onChange={(e) => setGroupInput(e.target.value)}
                placeholder={t('Grupo o GID')}
                className="px-3 py-1.5 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[13px] text-[var(--text-primary)] outline-none focus:border-[var(--primary)]"
              />
            </div>
            {statItem.is_dir && (
              <label className="flex items-center gap-2 text-[12.5px] text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={chownRecursive}
                  onChange={(e) => setChownRecursive(e.target.checked)}
                  className="rounded border-slate-300"
                />
                {t('Aplicar recursivamente')}
              </label>
            )}
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingChown}
                className="px-4 py-1.5 rounded-full border border-[var(--border-menu)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] text-[13px] font-medium"
              >
                {savingChown ? t('Aplicando...') : t('Cambiar propietario')}
              </button>
            </div>
          </form>
        )}

        {!statItem.is_dir && (
          <div className="pt-4 border-t border-[var(--border-subtle)] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[var(--accent)]" />
                Checksum
              </span>
              <div className="flex items-center gap-2">
                <select
                  value={algo}
                  onChange={(e) => {
                    setAlgo(e.target.value as 'sha256' | 'md5');
                    setComputedHash(null);
                  }}
                  className="px-2.5 py-1 rounded-lg border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[12px] text-[var(--text-primary)] outline-none"
                >
                  <option value="sha256">SHA-256</option>
                  <option value="md5">MD5</option>
                </select>
                <button
                  type="button"
                  onClick={() => void handleCalcChecksum()}
                  disabled={hashLoading}
                  className="px-3 py-1 rounded-full bg-[var(--bg-active)] text-[var(--text-active)] text-[12px] font-medium hover:opacity-90 disabled:opacity-60"
                >
                  {hashLoading ? t('Calculando...') : t('Calcular')}
                </button>
              </div>
            </div>

            {computedHash && (
              <div className="space-y-2">
                <div className="flex items-center gap-2 p-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)]">
                  <code className="flex-1 text-[11px] font-mono break-all text-[var(--text-primary)]">
                    {computedHash}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopyHash()}
                    title={t('Copiar hash')}
                    className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] shrink-0"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    value={verifyHash}
                    onChange={(e) => setVerifyHash(e.target.value)}
                    placeholder={t('Pega un hash para verificar coincidencia...')}
                    className="flex-1 px-3 py-1.5 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[12px] font-mono text-[var(--text-primary)] outline-none focus:border-[var(--primary)]"
                  />
                  {hashMatches !== null && (
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11.5px] font-semibold shrink-0 ${
                        hashMatches
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                      }`}
                    >
                      {hashMatches && <Check className="w-3 h-3" />}
                      {hashMatches ? t('Coincide') : t('Distinto')}
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="flex items-center justify-end pt-2 border-t border-[var(--border-subtle)]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-full text-[13.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            {t('Cerrar')}
          </button>
        </div>
      </div>
    </ModalShell>
  );
};

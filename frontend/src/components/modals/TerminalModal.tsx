import React, { useEffect, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal as XTerm } from '@xterm/xterm';
import { KeyRound, Plus, Terminal, Trash2, X } from 'lucide-react';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import { useStore } from '../../store/useStore';
import type { SshProfile } from '../../types';

interface TerminalModalProps {
  cwd?: string;
  initialSshHost?: string;
  initialSshPort?: number;
  initialSshUser?: string;
  onClose: () => void;
}

function normalizeHostPath(raw?: string): string {
  if (!raw) return '';
  if (raw === '/host') return '/';
  if (raw.startsWith('/host/')) return raw.slice(5);
  return raw;
}

export const TerminalModal: React.FC<TerminalModalProps> = ({
  cwd,
  initialSshHost = '',
  initialSshPort = 22,
  initialSshUser = 'root',
  onClose,
}) => {
  const { t } = useI18n();
  const addToast = useStore((s) => s.addToast);
  const targetDir = normalizeHostPath(cwd);
  const [connected, setConnected] = useState(false);

  const [profiles, setProfiles] = useState<SshProfile[]>([]);
  const [profileName, setProfileName] = useState('');
  const [host, setHost] = useState(
    initialSshHost || (typeof window !== 'undefined' ? window.location.hostname : '')
  );
  const [port, setPort] = useState(initialSshPort);
  const [username, setUsername] = useState(initialSshUser);
  const [authType, setAuthType] = useState<'password' | 'key'>('password');
  const [password, setPassword] = useState('');
  const [privateKey, setPrivateKey] = useState('');
  const [passphrase, setPassphrase] = useState('');

  const termContainerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  const loadProfiles = async () => {
    try {
      const res = await api.listSshProfiles();
      setProfiles(res.profiles);
    } catch {
    }
  };

  useEffect(() => {
    void loadProfiles();
  }, []);

  const cleanupTerminal = () => {
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
      }
      wsRef.current = null;
    }
    if (termRef.current) {
      try {
        termRef.current.dispose();
      } catch {
      }
      termRef.current = null;
    }
    fitRef.current = null;
  };

  const handleDisconnect = () => {
    cleanupTerminal();
    setConnected(false);
  };

  const handleConnectSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!host.trim() || !username.trim()) {
      addToast(t('Indica host y usuario SSH'), 'error');
      return;
    }
    setConnected(true);
  };

  useEffect(() => {
    if (!connected || !termContainerRef.current) return;

    cleanupTerminal();
    const container = termContainerRef.current;

    const term = new XTerm({
      cursorBlink: true,
      fontFamily: "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
      fontSize: 13,
      lineHeight: 1.25,
      scrollback: 5000,
      theme: {
        background: '#0b0d10',
        foreground: '#e2e8f0',
        cursor: '#24b8d4',
        selectionBackground: 'rgba(36, 184, 212, 0.35)',
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(container);
    termRef.current = term;
    fitRef.current = fit;

    const sendResize = () => {
      try {
        fit.fit();
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({
              type: 'resize',
              cols: term.cols,
              rows: term.rows,
            })
          );
        }
      } catch {
      }
    };

    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${window.location.host}/ws/ssh`);
    wsRef.current = ws;

    ws.onopen = () => {
      try {
        fit.fit();
      } catch {
      }
      ws.send(
        JSON.stringify({
          host: host.trim(),
          port: Number(port) || 22,
          username: username.trim(),
          auth_type: authType,
          password: authType === 'password' ? password : '',
          private_key: authType === 'key' ? privateKey : '',
          passphrase: authType === 'key' ? passphrase : '',
          cols: term.cols || 80,
          rows: term.rows || 24,
        })
      );
      term.focus();
      if (targetDir && targetDir.startsWith('/') && targetDir !== '/') {
        const sanitized = targetDir.replace(/[\x00-\x1f\x7f]/g, '');
        if (sanitized && sanitized.startsWith('/')) {
          const escaped = sanitized.replace(/'/g, "'\\''");
          window.setTimeout(() => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(`cd '${escaped}' 2>/dev/null || true\r`);
            }
          }, 700);
        }
      }
    };

    ws.onmessage = (ev) => term.write(ev.data);
    ws.onclose = () => {
      term.write(`\r\n\x1b[90m${t('[Sesión SSH cerrada]')}\x1b[0m\r\n`);
    };
    term.onData((data) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(data);
    });

    const resizeObserver = new ResizeObserver(() => sendResize());
    resizeObserver.observe(container);
    window.setTimeout(sendResize, 50);

    return () => {
      resizeObserver.disconnect();
      cleanupTerminal();
    };
  }, [connected]);

  const handleSaveProfile = async () => {
    if (!host.trim() || !username.trim()) {
      addToast(t('Completa host y usuario antes de guardar'), 'error');
      return;
    }
    try {
      await api.createSshProfile({
        name: profileName.trim() || `${username}@${host}`,
        host: host.trim(),
        port: Number(port) || 22,
        username: username.trim(),
        remote_path: targetDir || '/',
      });
      setProfileName('');
      await loadProfiles();
      addToast(t('Perfil SSH guardado (sin contraseña)'), 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('No se pudo guardar el perfil'), 'error');
    }
  };

  const handleDeleteProfile = async (id: number) => {
    try {
      await api.deleteSshProfile(id);
      await loadProfiles();
    } catch {
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-2 md:p-6">
      <div className="w-full max-w-5xl h-[80vh] bg-[#0b0d10] text-slate-100 rounded-2xl border border-slate-800 shadow-2xl flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-4 py-2.5 bg-[#12151a] border-b border-slate-800 gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Terminal className="w-4 h-4 text-[#24b8d4] shrink-0" />
            <span className="text-[13px] font-semibold text-white">{t('Terminal SSH')}</span>
            <span className="text-[12px] font-mono text-slate-400 truncate hidden sm:inline">
              {host ? `${username}@${host}:${port}` : t('Solo administradores')}
              {targetDir && targetDir !== '/' ? ` · ${targetDir}` : ''}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {connected && (
              <button
                type="button"
                onClick={handleDisconnect}
                className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-[12px] text-slate-200"
              >
                {t('Desconectar')}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={t('Cerrar terminal')}
              className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {!connected ? (
          <div className="flex-1 overflow-y-auto p-5 grid grid-cols-1 md:grid-cols-3 gap-5">
            <div className="md:col-span-1 space-y-2.5">
              <p className="text-[12px] font-semibold text-slate-400">{t('Perfiles guardados')}</p>
              {profiles.length === 0 ? (
                <p className="text-[12.5px] text-slate-500">
                  {t('Aún no hay perfiles SSH. Guarda uno para no repetir host y usuario.')}
                </p>
              ) : (
                <div className="space-y-1.5">
                  {profiles.map((p) => (
                    <div
                      key={p.id}
                      onClick={() => {
                        setHost(p.host);
                        setPort(p.port);
                        setUsername(p.username);
                      }}
                      className="group flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#161a21] border border-slate-800 hover:border-[#24b8d4]/60 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <p className="text-[13px] font-medium text-white truncate">{p.name}</p>
                        <p className="text-[11px] font-mono text-slate-400 truncate">
                          {p.username}@{p.host}:{p.port}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteProfile(p.id);
                        }}
                        className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-red-950/60 text-red-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <form onSubmit={handleConnectSubmit} className="md:col-span-2 space-y-3 text-[13px]">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-[11.5px] text-slate-400 mb-1">{t('Host / IP')}</label>
                  <input
                    required
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    placeholder={t('192.168.1.50 o servidor.local')}
                    className="w-full px-3 py-2 rounded-lg bg-[#161a21] border border-slate-700 text-white font-mono text-[13px] outline-none focus:border-[#24b8d4]"
                  />
                </div>
                <div>
                  <label className="block text-[11.5px] text-slate-400 mb-1">{t('Puerto')}</label>
                  <input
                    type="number"
                    min={1}
                    max={65535}
                    value={port}
                    onChange={(e) => setPort(Number(e.target.value) || 22)}
                    className="w-full px-3 py-2 rounded-lg bg-[#161a21] border border-slate-700 text-white font-mono text-[13px] outline-none focus:border-[#24b8d4]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11.5px] text-slate-400 mb-1">{t('Usuario')}</label>
                  <input
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="root"
                    className="w-full px-3 py-2 rounded-lg bg-[#161a21] border border-slate-700 text-white font-mono text-[13px] outline-none focus:border-[#24b8d4]"
                  />
                </div>
                <div>
                  <label className="block text-[11.5px] text-slate-400 mb-1">{t('Autenticación')}</label>
                  <select
                    value={authType}
                    onChange={(e) => setAuthType(e.target.value as 'password' | 'key')}
                    className="w-full px-3 py-2 rounded-lg bg-[#161a21] border border-slate-700 text-white text-[13px] outline-none focus:border-[#24b8d4]"
                  >
                    <option value="password">{t('Contraseña')}</option>
                    <option value="key">{t('Clave privada (PEM / OpenSSH)')}</option>
                  </select>
                </div>
              </div>

              {authType === 'password' ? (
                <div>
                  <label className="block text-[11.5px] text-slate-400 mb-1">
                    {t('Contraseña (solo en memoria, no se guarda)')}
                  </label>
                  <input
                    type="password"
                    autoFocus
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-3 py-2 rounded-lg bg-[#161a21] border border-slate-700 text-white text-[13px] outline-none focus:border-[#24b8d4]"
                  />
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div>
                    <label className="flex items-center gap-1 text-[11.5px] text-slate-400 mb-1">
                      <KeyRound className="w-3 h-3" />
                      {t('Clave privada (no se guarda)')}
                    </label>
                    <textarea
                      rows={4}
                      value={privateKey}
                      onChange={(e) => setPrivateKey(e.target.value)}
                      placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                      className="w-full px-3 py-2 rounded-lg bg-[#161a21] border border-slate-700 text-white font-mono text-[11.5px] outline-none focus:border-[#24b8d4]"
                    />
                  </div>
                  <input
                    type="password"
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder={t('Passphrase de la clave (opcional)')}
                    className="w-full px-3 py-2 rounded-lg bg-[#161a21] border border-slate-700 text-white text-[13px] outline-none focus:border-[#24b8d4]"
                  />
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
                <div className="flex items-center gap-2">
                  <input
                    value={profileName}
                    onChange={(e) => setProfileName(e.target.value)}
                    placeholder={t('Nombre del perfil')}
                    className="w-40 px-2.5 py-1.5 rounded-lg bg-[#161a21] border border-slate-700 text-white text-[12px] outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSaveProfile()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-[12px] text-slate-200"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {t('Guardar perfil')}
                  </button>
                </div>

                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#0e7490] hover:bg-[#0891b2] text-white text-[13px] font-medium"
                >
                  {t('Conectar SSH')}
                </button>
              </div>
            </form>
          </div>
        ) : (
          <div ref={termContainerRef} className="flex-1 min-h-0 p-2 overflow-hidden bg-[#0b0d10]" />
        )}
      </div>
    </div>
  );
};

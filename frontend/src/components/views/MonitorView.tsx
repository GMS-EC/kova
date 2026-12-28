import React, { useEffect, useRef, useState } from 'react';
import { Activity, Cpu, HardDrive, MemoryStick, Network, RefreshCw, Thermometer } from 'lucide-react';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import { useStore } from '../../store/useStore';
import type { SmartStatus, SystemMetrics } from '../../types';
import { formatBytes } from '../../utils/format';

const MAX_POINTS = 30;

function formatUptime(sec: number): string {
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

function MiniChart({ values, color, label }: { values: number[]; color: string; label: string }) {
  const width = 320;
  const height = 76;
  const pts = values.length > 1 ? values : [0, values[0] ?? 0];
  const stepX = width / Math.max(1, MAX_POINTS - 1);
  const offset = MAX_POINTS - pts.length;
  const coords = pts.map((v, i) => {
    const x = (offset + i) * stepX;
    const clamped = Math.max(0, Math.min(100, v));
    const y = height - (clamped / 100) * (height - 8) - 4;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const polyline = coords.join(' ');
  const firstX = (offset * stepX).toFixed(1);
  const lastX = ((offset + pts.length - 1) * stepX).toFixed(1);
  const area = `${firstX},${height} ${polyline} ${lastX},${height}`;

  return (
    <div className="rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] p-2">
      <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)] mb-1">
        <span>{label}</span>
        <span className="font-mono font-semibold text-[var(--text-primary)]">
          {(values[values.length - 1] ?? 0).toFixed(1)}%
        </span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-[76px] overflow-visible">
        <polygon points={area} fill={color} fillOpacity="0.16" />
        <polyline points={polyline} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

export const MonitorView: React.FC = () => {
  const { t } = useI18n();
  const { activeNodeId, nodes } = useStore();
  const [metrics, setMetrics] = useState<SystemMetrics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cpuHistory, setCpuHistory] = useState<number[]>([]);
  const [memHistory, setMemHistory] = useState<number[]>([]);
  const [netRate, setNetRate] = useState<{ rx: number; tx: number }>({ rx: 0, tx: 0 });
  const [smart, setSmart] = useState<SmartStatus | null>(null);
  const prevNetRef = useRef<{ ts: number; rx: number; tx: number } | null>(null);

  useEffect(() => {
    let active = true;
    api
      .systemSmart()
      .then((res) => {
        if (active) setSmart(res);
      })
      .catch(() => {
        if (active) setSmart(null);
      });
    return () => {
      active = false;
    };
  }, [activeNodeId]);

  const activeNodeName =
    nodes.find((n) => n.id === activeNodeId)?.name || metrics?.hostname || t('Servidor local');

  useEffect(() => {
    setMetrics(null);
    setCpuHistory([]);
    setMemHistory([]);
    setNetRate({ rx: 0, tx: 0 });
    prevNetRef.current = null;
    setError(null);

    let active = true;
    const poll = async () => {
      try {
        const data = await api.systemMetrics();
        if (!active) return;
        setMetrics(data);
        setError(null);
        setCpuHistory((prev) => [...prev, data.cpu_percent].slice(-MAX_POINTS));
        setMemHistory((prev) => [...prev, data.memory.percent].slice(-MAX_POINTS));

        const prevNet = prevNetRef.current;
        if (prevNet && data.timestamp > prevNet.ts) {
          const dt = data.timestamp - prevNet.ts;
          setNetRate({
            rx: Math.max(0, (data.network.bytes_recv - prevNet.rx) / dt),
            tx: Math.max(0, (data.network.bytes_sent - prevNet.tx) / dt),
          });
        }
        prevNetRef.current = {
          ts: data.timestamp,
          rx: data.network.bytes_recv,
          tx: data.network.bytes_sent,
        };
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : t('No se pudieron obtener las métricas'));
      }
    };

    void poll();
    const id = window.setInterval(() => void poll(), 2000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [activeNodeId, t]);

  return (
    <div className="h-full overflow-y-auto p-4 md:p-6 space-y-5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2.5">
          <Activity className="w-5 h-5 text-[var(--accent)]" />
          <div>
            <h2 className="text-[18px] font-semibold text-[var(--text-primary)] leading-tight">
              {t('Monitor de recursos')}
            </h2>
            <p className="text-[12px] text-[var(--text-secondary)]">
              {activeNodeName}
              {metrics ? ` · ${t('Activo')}: ${formatUptime(metrics.uptime_seconds)}` : ''}
            </p>
          </div>
        </div>
        {!metrics && !error && (
          <RefreshCw className="w-4 h-4 animate-spin text-[var(--text-secondary)]" />
        )}
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/25 text-[13px] text-red-600 dark:text-red-400">
          {error}
        </div>
      )}

      {metrics && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="p-4 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-1.5">
              <div className="flex items-center justify-between text-[12px] text-[var(--text-secondary)]">
                <span>CPU ({metrics.cpu_count} {t('hilos')})</span>
                <Cpu className="w-4 h-4 text-[var(--accent)]" />
              </div>
              <p className="text-2xl font-semibold font-mono text-[var(--text-primary)]">
                {metrics.cpu_percent.toFixed(1)}%
              </p>
              <p className="text-[11px] font-mono text-[var(--text-secondary)]">
                load: {metrics.load_avg.join(' / ')}
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-1.5">
              <div className="flex items-center justify-between text-[12px] text-[var(--text-secondary)]">
                <span>RAM</span>
                <MemoryStick className="w-4 h-4 text-emerald-500" />
              </div>
              <p className="text-2xl font-semibold font-mono text-[var(--text-primary)]">
                {metrics.memory.percent.toFixed(1)}%
              </p>
              <p className="text-[11px] font-mono text-[var(--text-secondary)]">
                {formatBytes(metrics.memory.used)} / {formatBytes(metrics.memory.total)}
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-1.5">
              <div className="flex items-center justify-between text-[12px] text-[var(--text-secondary)]">
                <span>{t('Red en vivo')}</span>
                <Network className="w-4 h-4 text-sky-500" />
              </div>
              <p className="text-[14px] font-semibold font-mono text-[var(--text-primary)]">
                ↓ {formatBytes(netRate.rx)}/s
              </p>
              <p className="text-[14px] font-semibold font-mono text-[var(--text-secondary)]">
                ↑ {formatBytes(netRate.tx)}/s
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-1.5">
              <div className="flex items-center justify-between text-[12px] text-[var(--text-secondary)]">
                <span>Swap / I/O</span>
                <HardDrive className="w-4 h-4 text-amber-500" />
              </div>
              <p className="text-2xl font-semibold font-mono text-[var(--text-primary)]">
                {metrics.swap.percent.toFixed(1)}%
              </p>
              <p className="text-[11px] font-mono text-[var(--text-secondary)]">
                {formatBytes(metrics.swap.used)} / {formatBytes(metrics.swap.total)}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="p-4 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
              <MiniChart values={cpuHistory} color="#0E7490" label={t('Historial de CPU')} />
            </div>
            <div className="p-4 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
              <MiniChart values={memHistory} color="#10B981" label={t('Historial de RAM')} />
            </div>
          </div>

          {metrics.temperatures.length > 0 && (
            <div className="p-4 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-2.5">
              <p className="text-[13px] font-semibold text-[var(--text-primary)] flex items-center gap-2">
                <Thermometer className="w-4 h-4 text-amber-500" />
                {t('Temperaturas')}
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {metrics.temperatures.map((tp, idx) => (
                  <div
                    key={`${tp.label}-${idx}`}
                    className="px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)]"
                  >
                    <p className="text-[11px] text-[var(--text-secondary)] truncate">{tp.label}</p>
                    <p className="text-[14px] font-mono font-semibold text-[var(--text-primary)]">
                      {tp.current.toFixed(1)} °C
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {smart && (
            <div className="p-4 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-2.5">
              <p className="text-[13px] font-semibold text-[var(--text-primary)] flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-[var(--accent)]" />
                {t('Salud S.M.A.R.T.')}
              </p>
              {!smart.available ? (
                <p className="text-[12px] text-[var(--text-secondary)]">
                  {t('smartctl no está instalado en este servidor.')}
                </p>
              ) : smart.disks.length === 0 ? (
                <p className="text-[12px] text-[var(--text-secondary)]">
                  {t('No se detectaron discos compatibles con S.M.A.R.T.')}
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {smart.disks.map((d) => (
                    <div
                      key={d.device}
                      className="px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-[12.5px] font-medium text-[var(--text-primary)] truncate">{d.model}</p>
                        <p className="text-[11px] font-mono text-[var(--text-secondary)] truncate">
                          {d.device}
                          {d.temperature !== null ? ` · ${d.temperature} °C` : ''}
                          {d.power_on_hours !== null ? ` · ${d.power_on_hours}h` : ''}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 px-2 py-0.5 rounded-full text-[10.5px] font-semibold ${
                          d.passed === true
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            : d.passed === false
                              ? 'bg-red-500/15 text-red-600 dark:text-red-400'
                              : 'bg-slate-500/15 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {d.passed === true ? 'OK' : d.passed === false ? t('Alerta') : '—'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
};

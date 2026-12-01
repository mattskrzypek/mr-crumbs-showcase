'use client';

import React, { useState } from 'react';
import {
  Activity,
  Cpu,
  HardDrive,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Shield,
  ShieldAlert,
  X,
  ArrowUpRight,
} from 'lucide-react';
import type {
  ContainerLogsResponse,
  ContainerSummary,
  PigeonCoopHealthSnapshot,
} from '@/lib/contracts';

interface PigeonCoopStatusViewProps {
  snapshot: PigeonCoopHealthSnapshot | null;
  onRefresh: () => void;
  onRestartQueued: (approvalId: string) => void;
}

function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  if (days > 0) return `${days}d ${hours}h`;
  const mins = Math.floor((seconds % 3600) / 60);
  return `${hours}h ${mins}m`;
}

function formatGiB(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GiB`;
}

export function PigeonCoopStatusView({
  snapshot,
  onRefresh,
  onRestartQueued,
}: PigeonCoopStatusViewProps) {
  const [logsModal, setLogsModal] = useState<{
    open: boolean;
    container: string;
    loading: boolean;
    data: ContainerLogsResponse | null;
    error: string | null;
  }>({ open: false, container: '', loading: false, data: null, error: null });

  const [restartTarget, setRestartTarget] = useState<ContainerSummary | null>(null);
  const [restartReason, setRestartReason] = useState('');
  const [submittingRestart, setSubmittingRestart] = useState(false);
  const [queuedNotice, setQueuedNotice] = useState<{
    approvalId: string;
    container: string;
  } | null>(null);

  const openLogs = async (containerName: string) => {
    setLogsModal({
      open: true,
      container: containerName,
      loading: true,
      data: null,
      error: null,
    });
    try {
      const res = await fetch(
        `/api/pigeoncoop/logs?container=${encodeURIComponent(containerName)}&tail=100`,
      );
      if (!res.ok) throw new Error(`Failed to fetch logs (${res.status})`);
      const data = (await res.json()) as ContainerLogsResponse;
      setLogsModal({
        open: true,
        container: containerName,
        loading: false,
        data,
        error: null,
      });
    } catch (err) {
      setLogsModal({
        open: true,
        container: containerName,
        loading: false,
        data: null,
        error: err instanceof Error ? err.message : 'Unable to fetch container logs',
      });
    }
  };

  const handleQueueRestart = async () => {
    if (!restartTarget) return;
    setSubmittingRestart(true);
    try {
      const res = await fetch('/api/pigeoncoop/restart', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          container: restartTarget.name,
          reason:
            restartReason.trim() ||
            `Gated restart requested for ${restartTarget.name} from PigeonCoop UI`,
          timeout_seconds: 15,
        }),
      });
      const data = (await res.json()) as { approval?: { id: string } };
      if (res.ok && data.approval?.id) {
        setQueuedNotice({
          approvalId: data.approval.id,
          container: restartTarget.name,
        });
        setRestartTarget(null);
        setRestartReason('');
        onRestartQueued(data.approval.id);
      }
    } finally {
      setSubmittingRestart(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.16em] text-[#D9A441]">
            Unraid · Scoped Docker Socket Proxy
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-100">
            PigeonCoop Status
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Read-only container telemetry via <code className="font-mono text-slate-300">docker-socket-proxy</code>.
            Restarts always route through the Approval Gate.
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#11151E] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-[#D9A441]/40 hover:text-[#F5D076]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh Telemetry
        </button>
      </div>

      {queuedNotice && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#D9A441]/45 bg-[#D9A441]/12 px-4 py-3 text-xs text-[#F8DF9F]">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>
              Gated restart for <strong className="font-mono">{queuedNotice.container}</strong> queued
              as <strong className="font-mono">{queuedNotice.approvalId}</strong>.
            </span>
          </div>
          <button
            type="button"
            onClick={() => onRestartQueued(queuedNotice.approvalId)}
            className="inline-flex items-center gap-1 rounded-lg bg-[#D9A441] px-3 py-1 font-semibold text-[#0B0D12] hover:bg-[#EBC674]"
          >
            Review in Approvals
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Host Metrics Cards */}
      {snapshot ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-white/[0.07] bg-[#11151E] p-4 shadow-panel">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>CPU Utilization</span>
              <Cpu className="h-4 w-4 text-[#D9A441]" />
            </div>
            <p className="mt-2 font-mono text-2xl font-semibold text-slate-100">
              {snapshot.metrics.cpu_percent.toFixed(1)}%
            </p>
            <p className="mt-1 font-mono text-[11px] text-slate-500">
              Load {snapshot.metrics.load_avg_1m.toFixed(2)} ·{' '}
              {snapshot.metrics.load_avg_5m.toFixed(2)} ·{' '}
              {snapshot.metrics.load_avg_15m.toFixed(2)}
            </p>
          </div>

          <div className="rounded-2xl border border-white/[0.07] bg-[#11151E] p-4 shadow-panel">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Memory</span>
              <HardDrive className="h-4 w-4 text-[#34D399]" />
            </div>
            <p className="mt-2 font-mono text-2xl font-semibold text-slate-100">
              {snapshot.metrics.memory_percent.toFixed(1)}%
            </p>
            <p className="mt-1 font-mono text-[11px] text-slate-500">
              {formatGiB(snapshot.metrics.memory_used_bytes)} /{' '}
              {formatGiB(snapshot.metrics.memory_total_bytes)}
            </p>
          </div>

          <div className="rounded-2xl border border-white/[0.07] bg-[#11151E] p-4 shadow-panel">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Containers</span>
              <Activity className="h-4 w-4 text-[#A855F7]" />
            </div>
            <p className="mt-2 font-mono text-2xl font-semibold text-slate-100">
              {snapshot.metrics.containers_running} / {snapshot.metrics.containers_total}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              {snapshot.metrics.containers_unhealthy > 0 ? (
                <span className="text-amber-300">
                  {snapshot.metrics.containers_unhealthy} unhealthy
                </span>
              ) : (
                <span className="text-[#34D399]">All healthy</span>
              )}
            </p>
          </div>

          <div className="rounded-2xl border border-white/[0.07] bg-[#11151E] p-4 shadow-panel">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Host Uptime</span>
              <Shield className="h-4 w-4 text-[#34D399]" />
            </div>
            <p className="mt-2 font-mono text-2xl font-semibold text-slate-100">
              {formatUptime(snapshot.metrics.uptime_seconds)}
            </p>
            <p className="mt-1 font-mono text-[11px] text-slate-500">
              {snapshot.metrics.hostname} · Tailnet only
            </p>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-white/[0.07] bg-[#11151E] p-6 text-sm text-slate-400">
          Fetching PigeonCoop snapshot…
        </div>
      )}

      {/* Containers Table */}
      {snapshot && (
        <div className="overflow-hidden rounded-2xl border border-white/[0.07] bg-[#11151E] shadow-panel">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/[0.06] bg-[#171C28]/75 text-[11px] uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-medium">Container</th>
                  <th className="px-4 py-3 font-medium">Health</th>
                  <th className="hidden px-4 py-3 font-medium md:table-cell">Status</th>
                  <th className="hidden px-4 py-3 font-medium sm:table-cell">Exposure</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {snapshot.containers.map((c) => (
                  <tr key={c.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-3.5">
                      <p className="font-mono font-medium text-slate-100">{c.name}</p>
                      <p className="mt-0.5 max-w-[240px] truncate font-mono text-[11px] text-slate-500">
                        {c.image}
                      </p>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                          c.health === 'healthy'
                            ? 'border-[#10B981]/30 bg-[#10B981]/10 text-[#6EE7B7]'
                            : c.health === 'unhealthy'
                              ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                              : 'border-slate-500/30 bg-slate-500/10 text-slate-300'
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            c.health === 'healthy'
                              ? 'bg-[#34D399]'
                              : c.health === 'unhealthy'
                                ? 'bg-amber-400'
                                : 'bg-slate-400'
                          }`}
                        />
                        {c.health}
                      </span>
                    </td>
                    <td className="hidden px-4 py-3.5 text-slate-300 md:table-cell">
                      {c.status_text}
                    </td>
                    <td className="hidden whitespace-nowrap px-4 py-3.5 sm:table-cell">
                      <span className="rounded-md border border-white/[0.07] bg-[#171C28] px-2 py-0.5 font-mono text-[11px] text-slate-300">
                        {c.ports_exposed ? 'Host port' : '0 host ports'}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openLogs(c.name)}
                          className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#171C28] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 transition-colors hover:border-[#34D399]/40 hover:text-[#6EE7B7]"
                        >
                          <ScrollText className="h-3.5 w-3.5" />
                          Logs
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRestartTarget(c);
                            setRestartReason('');
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#D9A441]/35 bg-[#D9A441]/10 px-2.5 py-1.5 text-[11px] font-medium text-[#F5D076] transition-colors hover:bg-[#D9A441]/20"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Restart
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Bounded Container Log Drawer / Modal */}
      {logsModal.open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label={`Logs for ${logsModal.container}`}
        >
          <div className="flex max-h-[82vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#11151E] shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/[0.07] bg-[#171C28] px-5 py-3.5">
              <div>
                <h2 className="font-mono text-sm font-semibold text-slate-100">
                  {logsModal.container} — Bounded Logs
                </h2>
                <p className="text-[11px] text-slate-400">
                  Capped at {logsModal.data?.max_lines ?? 200} trailing lines · Untrusted output
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLogsModal((s) => ({ ...s, open: false }))}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-white/[0.06] hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-auto bg-[#0B0D12] p-4 font-mono text-xs leading-relaxed text-slate-300">
              {logsModal.loading && <p className="text-slate-400">Loading container logs…</p>}
              {logsModal.error && <p className="text-rose-400">{logsModal.error}</p>}
              {logsModal.data && (
                <pre className="whitespace-pre-wrap">{logsModal.data.lines.join('\n')}</pre>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Gated Restart Modal */}
      {restartTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label={`Queue gated restart for ${restartTarget.name}`}
        >
          <div className="w-full max-w-md rounded-2xl border border-[#D9A441]/35 bg-[#11151E] p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="inline-flex items-center gap-2 text-base font-semibold text-slate-100">
                <ShieldAlert className="h-4 w-4 text-[#D9A441]" />
                Queue Gated Restart
              </h2>
              <button
                type="button"
                onClick={() => setRestartTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-white/[0.06] hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-2 text-xs leading-relaxed text-slate-400">
              Restarting <code className="font-mono text-slate-200">{restartTarget.name}</code> is
              a mutating action. This will create a pending request in the{' '}
              <strong className="text-[#F5D076]">Approval Gate</strong> for your final sign-off.
            </p>

            <label className="mt-4 block text-xs font-medium text-slate-300">
              Reason for audit trail
              <input
                type="text"
                value={restartReason}
                onChange={(e) => setRestartReason(e.target.value)}
                placeholder="e.g. Clear stalled thumbnail worker"
                className="mt-1.5 w-full rounded-xl border border-white/10 bg-[#0B0D12] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-[#D9A441]/50 focus:outline-none"
              />
            </label>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRestartTarget(null)}
                className="rounded-xl border border-white/10 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-white/[0.05]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submittingRestart}
                onClick={handleQueueRestart}
                className="rounded-xl bg-[#D9A441] px-4 py-2 text-xs font-semibold text-[#0B0D12] hover:bg-[#EBC674] disabled:opacity-50"
              >
                {submittingRestart ? 'Queueing…' : 'Create Approval Request'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

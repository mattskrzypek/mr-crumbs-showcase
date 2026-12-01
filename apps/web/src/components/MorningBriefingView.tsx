'use client';

import React from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Calendar,
  Mail,
  MessageSquare,
  Mic,
  Server,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type {
  ApprovalRequest,
  AvatarState,
  PigeonCoopHealthSnapshot,
} from '@/lib/contracts';
import { CrumbsAvatar } from './CrumbsAvatar';

interface MorningBriefingViewProps {
  avatarState: AvatarState;
  approvals: ApprovalRequest[];
  coopHealth: PigeonCoopHealthSnapshot | null;
  onNavigate: (tab: 'chat' | 'approvals' | 'coop' | 'cron' | 'memory') => void;
}

export function MorningBriefingView({
  avatarState,
  approvals,
  coopHealth,
  onNavigate,
}: MorningBriefingViewProps) {
  const pendingCount = approvals.filter((a) => a.status === 'pending').length;
  const unhealthyContainers =
    coopHealth?.containers.filter((c) => c.health === 'unhealthy') ?? [];

  return (
    <div className="space-y-6">
      {/* Hero Briefing Card */}
      <section className="relative overflow-hidden rounded-3xl border border-[#D9A441]/25 bg-gradient-to-br from-[#141926] via-[#11151E] to-[#0E121B] p-5 shadow-panel sm:p-7">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-[#D9A441]/10 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 left-1/3 h-56 w-56 rounded-full bg-[#10B981]/10 blur-3xl"
        />

        <div className="relative flex flex-col items-start gap-6 md:flex-row md:items-center">
          <div className="shrink-0 self-center md:self-auto">
            <CrumbsAvatar state={avatarState} size="lg" showStatusBadge />
          </div>

          <div className="min-w-0 flex-1 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#D9A441]/30 bg-[#D9A441]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#F5D076]">
                <Sparkles className="h-3 w-3" />
                Morning Briefing · 07:30 ET
              </span>
              <span className="font-mono text-[11px] text-slate-400">
                PigeonCoop · Tailnet Private
              </span>
            </div>

            <h1 className="text-2xl font-semibold tracking-tight text-slate-100 sm:text-3xl">
              Good morning, Matt.
            </h1>

            <p className="max-w-2xl text-sm leading-relaxed text-slate-300">
              I’ve pecked through your inbox and swept the coop before coffee. You have{' '}
              <strong className="text-[#F5D076]">
                {pendingCount} pending {pendingCount === 1 ? 'approval' : 'approvals'}
              </strong>{' '}
              awaiting sign-off, a Thursday 14:00 calendar collision I’ve already drafted a clean
              move for, and{' '}
              {unhealthyContainers.length > 0 ? (
                <>
                  one container (<code className="font-mono text-amber-300">{unhealthyContainers[0].name}</code>)
                  showing a stalled thumbnail queue.
                </>
              ) : (
                <>every PigeonCoop container reporting nominal with zero exposed host ports.</>
              )}
            </p>

            {/* Quick Actions */}
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => onNavigate('chat')}
                className="inline-flex items-center gap-2 rounded-xl bg-[#D9A441] px-4 py-2 text-xs font-semibold text-[#0B0D12] transition-colors hover:bg-[#EBC674]"
              >
                <MessageSquare className="h-3.5 w-3.5" />
                Open Chat
              </button>

              <Link
                href="/voice"
                className="inline-flex items-center gap-2 rounded-xl border border-[#8B5CF6]/40 bg-[#8B5CF6]/15 px-4 py-2 text-xs font-semibold text-[#DDD6FE] transition-colors hover:bg-[#8B5CF6]/25"
              >
                <Mic className="h-3.5 w-3.5 text-[#C4B5FD]" />
                Live Voice Mode
              </Link>

              <button
                type="button"
                onClick={() => onNavigate('approvals')}
                className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#171C28] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-[#D9A441]/40 hover:text-[#F5D076]"
              >
                <ShieldAlert className="h-3.5 w-3.5 text-[#D9A441]" />
                Review Approvals ({pendingCount})
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Three-column Briefing Grid */}
      <div className="grid gap-4 lg:grid-cols-3">
        {/* Inbox Highlights */}
        <div className="rounded-2xl border border-white/[0.07] bg-[#11151E] p-5 shadow-panel">
          <div className="flex items-center justify-between">
            <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-slate-100">
              <Mail className="h-4 w-4 text-[#D9A441]" />
              Inbox Highlights
            </h2>
            <span className="font-mono text-[11px] text-slate-500">2 actionable</span>
          </div>

          <ul className="mt-4 space-y-3 text-xs">
            <li className="rounded-xl border border-white/[0.06] bg-[#171C28]/75 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-slate-100">FiberCoop Billing</span>
                <span className="rounded bg-[#D9A441]/15 px-1.5 py-0.5 font-mono text-[10px] text-[#F5D076]">
                  Reply queued
                </span>
              </div>
              <p className="mt-1 text-slate-400">
                Static /29 IP allocation renewal for PigeonCoop. Draft reply held in Approval Gate.
              </p>
            </li>
            <li className="rounded-xl border border-white/[0.06] bg-[#171C28]/75 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-slate-100">Unraid Release Notes</span>
                <span className="font-mono text-[10px] text-slate-500">FYI</span>
              </div>
              <p className="mt-1 text-slate-400">
                Minor ZFS scrub & Docker engine maintenance patch available — no urgent CVEs.
              </p>
            </li>
          </ul>
        </div>

        {/* Today's Schedule */}
        <div className="rounded-2xl border border-white/[0.07] bg-[#11151E] p-5 shadow-panel">
          <div className="flex items-center justify-between">
            <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-slate-100">
              <Calendar className="h-4 w-4 text-[#34D399]" />
              Today’s Schedule
            </h2>
            <span className="font-mono text-[11px] text-slate-500">3 blocks</span>
          </div>

          <ul className="mt-4 space-y-2.5 text-xs">
            <li className="flex items-start gap-3 rounded-xl border border-white/[0.06] bg-[#171C28]/75 p-3">
              <span className="font-mono text-[11px] text-[#34D399]">09:30</span>
              <div>
                <p className="font-medium text-slate-100">Architecture Standup</p>
                <p className="text-slate-400">Google Meet · 30 min</p>
              </div>
            </li>
            <li className="flex items-start gap-3 rounded-xl border border-[#D9A441]/25 bg-[#D9A441]/[0.06] p-3">
              <span className="font-mono text-[11px] text-[#F5D076]">14:00</span>
              <div>
                <p className="font-medium text-slate-100">
                  Design Review — FatPigeon Dashboard
                </p>
                <p className="text-[#EBC674]/90">
                  Conflicts with Dentist — proposed shift to 15:30 in Approvals.
                </p>
              </div>
            </li>
            <li className="flex items-start gap-3 rounded-xl border border-white/[0.06] bg-[#171C28]/75 p-3">
              <span className="font-mono text-[11px] text-slate-400">17:00</span>
              <div>
                <p className="font-medium text-slate-100">Deep Work: PigeonCoop Automation</p>
                <p className="text-slate-400">Focus block · 60 min</p>
              </div>
            </li>
          </ul>
        </div>

        {/* Coop Health Glance */}
        <div className="flex flex-col justify-between rounded-2xl border border-white/[0.07] bg-[#11151E] p-5 shadow-panel">
          <div>
            <div className="flex items-center justify-between">
              <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-slate-100">
                <Server className="h-4 w-4 text-[#A855F7]" />
                PigeonCoop Glance
              </h2>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                  coopHealth?.status === 'nominal'
                    ? 'bg-[#10B981]/15 text-[#6EE7B7]'
                    : 'bg-amber-500/15 text-amber-300'
                }`}
              >
                {coopHealth?.status ?? 'checking'}
              </span>
            </div>

            {coopHealth ? (
              <div className="mt-4 grid grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-white/[0.06] bg-[#171C28]/75 p-3">
                  <p className="text-[11px] text-slate-400">CPU Load</p>
                  <p className="mt-1 font-mono text-lg font-semibold text-slate-100">
                    {coopHealth.metrics.cpu_percent.toFixed(1)}%
                  </p>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-[#171C28]/75 p-3">
                  <p className="text-[11px] text-slate-400">Memory</p>
                  <p className="mt-1 font-mono text-lg font-semibold text-slate-100">
                    {coopHealth.metrics.memory_percent.toFixed(1)}%
                  </p>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-[#171C28]/75 p-3">
                  <p className="text-[11px] text-slate-400">Containers</p>
                  <p className="mt-1 font-mono text-lg font-semibold text-[#34D399]">
                    {coopHealth.metrics.containers_running}/{coopHealth.metrics.containers_total}
                  </p>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-[#171C28]/75 p-3">
                  <p className="text-[11px] text-slate-400">Host Ports</p>
                  <p className="mt-1 font-mono text-lg font-semibold text-slate-100">0</p>
                </div>
              </div>
            ) : (
              <p className="mt-4 text-xs text-slate-400">Loading host telemetry…</p>
            )}
          </div>

          <button
            type="button"
            onClick={() => onNavigate('coop')}
            className="mt-4 inline-flex items-center justify-between rounded-xl border border-white/[0.07] bg-[#171C28] px-3.5 py-2.5 text-xs font-medium text-slate-200 transition-colors hover:border-[#D9A441]/35 hover:text-[#F5D076]"
          >
            <span>Inspect containers & logs</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}

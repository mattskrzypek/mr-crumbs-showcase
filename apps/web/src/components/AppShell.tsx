'use client';

import React from 'react';
import Link from 'next/link';
import {
  BookOpen,
  CalendarClock,
  Lock,
  MessageSquare,
  Mic,
  Server,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type { AvatarState } from '@/lib/contracts';
import { CrumbsAvatar } from './CrumbsAvatar';

export type NavTab =
  | 'briefing'
  | 'chat'
  | 'approvals'
  | 'coop'
  | 'cron'
  | 'memory';

interface AppShellProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  avatarState: AvatarState;
  pendingApprovalsCount: number;
  isMockMode: boolean;
  children: React.ReactNode;
}

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'briefing', label: 'Morning Briefing', shortLabel: 'Briefing', icon: Sparkles },
  { id: 'chat', label: 'Chat', shortLabel: 'Chat', icon: MessageSquare },
  { id: 'approvals', label: 'Approvals', shortLabel: 'Approvals', icon: ShieldAlert },
  { id: 'coop', label: 'Homeserver', shortLabel: 'Coop', icon: Server },
  { id: 'cron', label: 'Cron Routines', shortLabel: 'Cron', icon: CalendarClock },
  { id: 'memory', label: 'Memory Inspector', shortLabel: 'Memory', icon: BookOpen },
];

export function AppShell({
  activeTab,
  onSelectTab,
  avatarState,
  pendingApprovalsCount,
  isMockMode,
  children,
}: AppShellProps) {
  return (
    <div className="flex min-h-screen bg-[#0B0D12] text-[#E6EBF5]">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-white/[0.06] bg-[#0E1118] lg:flex">
        <div className="flex items-center gap-3 border-b border-white/[0.06] px-5 py-4">
          <CrumbsAvatar state={avatarState} size="sm" />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold tracking-tight text-slate-100">
              Mr. Crumbs
            </p>
            <p className="truncate font-mono text-[11px] text-slate-400">
              Homeserver Butler
            </p>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3" aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-xs font-medium transition-colors ${
                  active
                    ? 'border border-[#D9A441]/30 bg-[#171C28] text-[#F5D076]'
                    : 'border border-transparent text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Icon
                    className={`h-4 w-4 ${active ? 'text-[#D9A441]' : 'text-slate-500'}`}
                  />
                  {item.label}
                </span>

                {item.id === 'approvals' && pendingApprovalsCount > 0 && (
                  <span className="rounded-full bg-[#D9A441] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#0B0D12]">
                    {pendingApprovalsCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Live Voice Quick Launch */}
        <div className="border-t border-white/[0.06] p-3">
          <Link
            href="/voice"
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#8B5CF6]/40 bg-gradient-to-r from-[#10B981]/15 via-[#8B5CF6]/15 to-[#D9A441]/15 px-3 py-2.5 text-xs font-semibold text-slate-100 transition-colors hover:border-[#A855F7]/60"
          >
            <Mic className="h-4 w-4 text-[#34D399]" />
            Enter Live Voice Mode
          </Link>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Command Header */}
        <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-white/[0.06] bg-[#0B0D12]/90 px-4 py-3 backdrop-blur-md sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="lg:hidden">
              <CrumbsAvatar state={avatarState} size={34} />
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#10B981]/30 bg-[#10B981]/10 px-3 py-1 text-[11px] font-medium text-[#6EE7B7]">
              <Lock className="h-3 w-3" />
              Tailscale Private · Workstation
            </span>
          </div>

          <div className="flex items-center gap-2">
            {isMockMode ? (
              <span className="rounded-full border border-[#D9A441]/40 bg-[#D9A441]/12 px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#F5D076]">
                Mock Mode
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#11151E] px-2.5 py-1 font-mono text-[10px] text-slate-300">
                <span className="h-1.5 w-1.5 rounded-full bg-[#34D399]" />
                Live
              </span>
            )}

            <Link
              href="/voice"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#8B5CF6]/35 bg-[#8B5CF6]/15 px-2.5 py-1.5 text-xs font-medium text-[#DDD6FE] transition-colors hover:bg-[#8B5CF6]/25 lg:hidden"
              aria-label="Open Live Voice Mode"
            >
              <Mic className="h-3.5 w-3.5" />
              <span>Voice</span>
            </Link>
          </div>
        </header>

        {/* Active View */}
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-24 pt-5 sm:px-6 lg:pb-10 lg:pt-7">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-white/[0.08] bg-[#0E1118]/95 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1.5 backdrop-blur-md lg:hidden"
      >
        <div className="grid grid-cols-6 gap-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`relative flex flex-col items-center justify-center rounded-xl py-1.5 text-[10px] font-medium transition-colors ${
                  active ? 'text-[#F5D076]' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-4 w-4" />
                <span className="mt-1 truncate">{item.shortLabel}</span>
                {item.id === 'approvals' && pendingApprovalsCount > 0 && (
                  <span className="absolute right-2 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#D9A441] px-1 font-mono text-[9px] font-bold text-[#0B0D12]">
                    {pendingApprovalsCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

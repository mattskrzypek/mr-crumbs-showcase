'use client';

import React from 'react';
import { CalendarClock, CheckCircle2, Cpu, Sparkles } from 'lucide-react';
import { MOCK_CRON_ROUTINES } from '@/lib/mock-store';

export function CronRoutinesView() {
  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium uppercase tracking-[0.16em] text-[#D9A441]">
          Scheduled Butler Routines
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-100">
          Cron Routines
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Automated Hermes briefings running on <code className="font-mono text-slate-200">gemini-2.5-flash</code>.
          Read-only checks execute automatically; any mutating follow-ups queue in the Approval Gate.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {MOCK_CRON_ROUTINES.map((routine) => (
          <article
            key={routine.id}
            className="flex flex-col justify-between rounded-2xl border border-white/[0.07] bg-[#11151E] p-5 shadow-panel"
          >
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <CalendarClock className="h-4 w-4 text-[#D9A441]" />
                    <h2 className="text-base font-semibold text-slate-100">
                      {routine.name}
                    </h2>
                  </div>
                  <p className="mt-1 text-xs text-slate-400">{routine.scheduleHuman}</p>
                </div>

                <span className="inline-flex items-center gap-1 rounded-full border border-[#10B981]/35 bg-[#10B981]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#6EE7B7]">
                  <CheckCircle2 className="h-3 w-3" />
                  Active
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="rounded-md border border-white/[0.08] bg-[#171C28] px-2 py-0.5 font-mono text-slate-300">
                  cron: {routine.schedule}
                </span>
                <span className="inline-flex items-center gap-1 rounded-md border border-[#8B5CF6]/30 bg-[#8B5CF6]/10 px-2 py-0.5 font-mono text-[#DDD6FE]">
                  <Cpu className="h-3 w-3" />
                  {routine.model}
                </span>
              </div>

              <div className="rounded-xl border border-white/[0.06] bg-[#0B0D12]/90 p-3.5">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Prompt Preview
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                  {routine.promptPreview}
                </p>
              </div>
            </div>

            <div className="mt-4 border-t border-white/[0.06] pt-3.5">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span className="inline-flex items-center gap-1 font-medium text-[#EBC674]">
                  <Sparkles className="h-3 w-3" />
                  Last Run Summary
                </span>
                <span className="font-mono text-slate-500">
                  {routine.lastRunAt} · {routine.lastRunDuration}
                </span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                {routine.lastSummary}
              </p>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

'use client';

import React from 'react';
import {
  CheckCircle2,
  Loader2,
  ShieldAlert,
  XCircle,
  Ban,
  ArrowUpRight,
} from 'lucide-react';
import type { HermesToolProgressEvent, ToolProgressStatus } from '@/lib/contracts';

interface ToolProgressPillProps {
  event: HermesToolProgressEvent;
  onInspectApproval?: (approvalId: string) => void;
}

const STATUS_STYLE: Record<
  ToolProgressStatus,
  { border: string; bg: string; text: string; label: string }
> = {
  running: {
    border: 'border-[#34D399]/30',
    bg: 'bg-[#10B981]/10',
    text: 'text-[#6EE7B7]',
    label: 'Running',
  },
  awaiting_approval: {
    border: 'border-[#D9A441]/45',
    bg: 'bg-[#D9A441]/12',
    text: 'text-[#F6D58B]',
    label: 'Awaiting approval',
  },
  completed: {
    border: 'border-white/10',
    bg: 'bg-[#171C28]',
    text: 'text-slate-300',
    label: 'Done',
  },
  failed: {
    border: 'border-rose-500/35',
    bg: 'bg-rose-500/10',
    text: 'text-rose-300',
    label: 'Failed',
  },
  rejected: {
    border: 'border-rose-400/30',
    bg: 'bg-rose-500/10',
    text: 'text-rose-300',
    label: 'Rejected',
  },
};

export function ToolProgressPill({
  event,
  onInspectApproval,
}: ToolProgressPillProps) {
  const style = STATUS_STYLE[event.status];

  return (
    <div
      className={`inline-flex flex-wrap items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${style.border} ${style.bg}`}
    >
      <span className={`inline-flex items-center gap-1.5 font-medium ${style.text}`}>
        {event.status === 'running' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        {event.status === 'awaiting_approval' && <ShieldAlert className="h-3.5 w-3.5" />}
        {event.status === 'completed' && (
          <CheckCircle2 className="h-3.5 w-3.5 text-[#34D399]" />
        )}
        {event.status === 'failed' && <XCircle className="h-3.5 w-3.5" />}
        {event.status === 'rejected' && <Ban className="h-3.5 w-3.5" />}
        <span className="font-mono text-[11px]">{event.tool_name}</span>
      </span>

      <span className="text-[11px] text-slate-400">{event.summary}</span>

      {event.duration_ms !== undefined && event.status === 'completed' && (
        <span className="font-mono text-[10px] text-slate-500">{event.duration_ms}ms</span>
      )}

      {event.status === 'awaiting_approval' && event.approval_id && onInspectApproval && (
        <button
          type="button"
          onClick={() => onInspectApproval(event.approval_id!)}
          className="ml-1 inline-flex items-center gap-1 rounded-md border border-[#D9A441]/40 bg-[#D9A441]/15 px-2 py-0.5 text-[11px] font-medium text-[#F8DF9F] transition-colors hover:bg-[#D9A441]/25"
        >
          Review {event.approval_id}
          <ArrowUpRight className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}

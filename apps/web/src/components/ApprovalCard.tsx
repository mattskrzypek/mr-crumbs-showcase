'use client';

import React, { useEffect, useState } from 'react';
import {
  Check,
  Clock,
  Code2,
  Edit3,
  ShieldAlert,
  ShieldCheck,
  X,
  AlertTriangle,
} from 'lucide-react';
import type { ApprovalRequest, RiskLevel } from '@/lib/contracts';

interface ApprovalCardProps {
  approval: ApprovalRequest;
  highlighted?: boolean;
  onApprove: (
    id: string,
    editedArgs?: Record<string, unknown>,
    note?: string,
  ) => Promise<void>;
  onReject: (id: string, reason?: string) => Promise<void>;
}

const RISK_STYLES: Record<RiskLevel, string> = {
  low: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  medium: 'border-[#D9A441]/40 bg-[#D9A441]/12 text-[#F5D076]',
  high: 'border-amber-500/45 bg-amber-500/15 text-amber-300',
  critical: 'border-rose-500/45 bg-rose-500/15 text-rose-300',
};

const STATUS_STYLES: Record<string, string> = {
  pending: 'border-[#D9A441]/40 bg-[#D9A441]/10 text-[#F5D076]',
  approved: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300',
  executed: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300',
  rejected: 'border-rose-500/35 bg-rose-500/10 text-rose-300',
  expired: 'border-slate-500/30 bg-slate-500/10 text-slate-400',
  failed: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
};

function formatRemaining(expiresAt: string, nowMs: number): string {
  const diffSec = Math.floor((new Date(expiresAt).getTime() - nowMs) / 1000);
  if (diffSec <= 0) return 'Expired';
  const m = Math.floor(diffSec / 60);
  const s = diffSec % 60;
  return `${m}m ${s.toString().padStart(2, '0')}s`;
}

export function ApprovalCard({
  approval,
  highlighted = false,
  onApprove,
  onReject,
}: ApprovalCardProps) {
  const isPending = approval.status === 'pending';
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [editing, setEditing] = useState(false);
  const [argsText, setArgsText] = useState(() =>
    JSON.stringify(approval.edited_args ?? approval.original_args, null, 2),
  );
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);

  useEffect(() => {
    if (!isPending) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [isPending]);

  const handleApprove = async (withEdits: boolean) => {
    setJsonError(null);
    let parsed: Record<string, unknown> | undefined;
    if (withEdits) {
      try {
        const candidate = JSON.parse(argsText);
        if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
          setJsonError('Arguments must be a valid JSON object.');
          return;
        }
        parsed = candidate as Record<string, unknown>;
      } catch (err) {
        setJsonError(err instanceof Error ? err.message : 'Invalid JSON syntax');
        return;
      }
    }

    setBusy('approve');
    try {
      await onApprove(approval.id, parsed, note.trim() || undefined);
      setEditing(false);
    } finally {
      setBusy(null);
    }
  };

  const handleReject = async () => {
    setBusy('reject');
    try {
      await onReject(approval.id, note.trim() || undefined);
    } finally {
      setBusy(null);
    }
  };

  return (
    <article
      className={`rounded-2xl border bg-[#11151E] p-4 shadow-panel transition-colors sm:p-5 ${
        highlighted
          ? 'border-[#D9A441]/60 ring-1 ring-[#D9A441]/30'
          : isPending
            ? 'border-[#D9A441]/25'
            : 'border-white/[0.07]'
      }`}
    >
      {/* Top metadata row */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider ${RISK_STYLES[approval.risk_level]}`}
            >
              <ShieldAlert className="h-3 w-3" />
              {approval.risk_level} risk
            </span>
            <span
              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize ${STATUS_STYLES[approval.status] ?? STATUS_STYLES.pending}`}
            >
              {approval.status}
            </span>
            <span className="rounded-md border border-white/[0.07] bg-[#171C28] px-2 py-0.5 font-mono text-[11px] text-slate-300">
              {approval.server}
            </span>
            <span className="font-mono text-xs text-[#EBC674]">{approval.tool_name}</span>
          </div>

          <h3 className="text-sm font-medium leading-snug text-slate-100 sm:text-base">
            {approval.summary}
          </h3>
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-400">
          {isPending ? (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#D9A441]/30 bg-[#D9A441]/10 px-2.5 py-1 font-mono text-[11px] text-[#F5D076]">
              <Clock className="h-3.5 w-3.5" />
              TTL {formatRemaining(approval.expires_at, nowMs)}
            </span>
          ) : (
            <span className="font-mono text-[11px] text-slate-500">{approval.id}</span>
          )}
        </div>
      </div>

      {/* Arguments Inspector / Editor */}
      <div className="mt-4 rounded-xl border border-white/[0.07] bg-[#0B0D12]/90">
        <div className="flex items-center justify-between border-b border-white/[0.06] px-3 py-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-400">
            <Code2 className="h-3.5 w-3.5 text-[#D9A441]" />
            Tool Arguments {approval.edited_args ? '(Edited)' : ''}
          </span>
          {isPending && (
            <button
              type="button"
              onClick={() => {
                setEditing((v) => !v);
                setJsonError(null);
              }}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-300 transition-colors hover:bg-white/[0.06] hover:text-[#F5D076]"
            >
              <Edit3 className="h-3 w-3" />
              {editing ? 'Preview JSON' : 'Edit JSON'}
            </button>
          )}
        </div>

        {editing && isPending ? (
          <div className="p-3">
            <textarea
              value={argsText}
              onChange={(e) => setArgsText(e.target.value)}
              rows={7}
              spellCheck={false}
              className="w-full rounded-lg border border-[#D9A441]/35 bg-[#11151E] p-2.5 font-mono text-xs leading-relaxed text-slate-200 focus:border-[#D9A441] focus:outline-none"
            />
            {jsonError && (
              <p className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-rose-400">
                <AlertTriangle className="h-3.5 w-3.5" />
                {jsonError}
              </p>
            )}
          </div>
        ) : (
          <pre className="max-h-56 overflow-auto p-3 font-mono text-xs leading-relaxed text-slate-300">
            {JSON.stringify(approval.edited_args ?? approval.original_args, null, 2)}
          </pre>
        )}
      </div>

      {/* Decision metadata for historical entries */}
      {!isPending && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
          <div className="flex flex-wrap items-center gap-2">
            <ShieldCheck className="h-3.5 w-3.5 text-slate-500" />
            <span>
              Decided by <strong className="text-slate-200">{approval.decided_by || 'policy'}</strong>
            </span>
            {approval.decision_reason && (
              <span className="text-slate-400">· “{approval.decision_reason}”</span>
            )}
          </div>
          {approval.decided_at && (
            <span className="font-mono text-[11px] text-slate-500">
              {new Date(approval.decided_at).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </span>
          )}
        </div>
      )}

      {/* Action Controls for Pending Approvals */}
      {isPending && (
        <div className="mt-4 space-y-3 border-t border-white/[0.06] pt-3.5">
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Optional reviewer note or rejection reason for the audit log…"
            className="w-full rounded-xl border border-white/[0.08] bg-[#0B0D12] px-3 py-2 text-xs text-slate-200 placeholder:text-slate-500 focus:border-[#D9A441]/50 focus:outline-none"
          />

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => handleApprove(false)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#D9A441] px-3.5 py-2 text-xs font-semibold text-[#0B0D12] transition-colors hover:bg-[#EBC674] disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" />
              {busy === 'approve' ? 'Executing…' : 'Approve'}
            </button>

            {editing && (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => handleApprove(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#10B981]/40 bg-[#10B981]/15 px-3.5 py-2 text-xs font-semibold text-[#6EE7B7] transition-colors hover:bg-[#10B981]/25 disabled:opacity-50"
              >
                <Edit3 className="h-3.5 w-3.5" />
                Approve with Edits
              </button>
            )}

            <button
              type="button"
              disabled={busy !== null}
              onClick={handleReject}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500/20 disabled:opacity-50"
            >
              <X className="h-3.5 w-3.5" />
              {busy === 'reject' ? 'Rejecting…' : 'Reject'}
            </button>
          </div>
        </div>
      )}
    </article>
  );
}

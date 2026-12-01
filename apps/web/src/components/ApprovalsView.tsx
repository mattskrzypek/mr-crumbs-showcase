'use client';

import React, { useState } from 'react';
import { History, ShieldCheck, ShieldAlert, FileText } from 'lucide-react';
import type { ApprovalRequest, AuditLogEntry } from '@/lib/contracts';
import { ApprovalCard } from './ApprovalCard';

interface ApprovalsViewProps {
  approvals: ApprovalRequest[];
  audit: AuditLogEntry[];
  highlightedApprovalId?: string | null;
  onApprove: (
    id: string,
    editedArgs?: Record<string, unknown>,
    note?: string,
  ) => Promise<void>;
  onReject: (id: string, reason?: string) => Promise<void>;
}

export function ApprovalsView({
  approvals,
  audit,
  highlightedApprovalId,
  onApprove,
  onReject,
}: ApprovalsViewProps) {
  const [subTab, setSubTab] = useState<'pending' | 'history' | 'audit'>('pending');

  const pending = approvals.filter((a) => a.status === 'pending');
  const history = approvals.filter((a) => a.status !== 'pending');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.16em] text-[#D9A441]">
            Human-in-the-Loop Gate
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-100">
            Approval Queue & Audit Trail
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Fail-closed policy enforcement. Mutating, external-sending, and container-restart tools
            hold here until you sign off.
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-white/[0.08] bg-[#11151E] p-1 text-xs">
          <button
            type="button"
            onClick={() => setSubTab('pending')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors ${
              subTab === 'pending'
                ? 'bg-[#171C28] text-[#F5D076]'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            Pending ({pending.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('history')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors ${
              subTab === 'history'
                ? 'bg-[#171C28] text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            History ({history.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('audit')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors ${
              subTab === 'audit'
                ? 'bg-[#171C28] text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            Audit ({audit.length})
          </button>
        </div>
      </div>

      {subTab === 'pending' && (
        <div className="space-y-4">
          {pending.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-white/[0.07] bg-[#11151E] px-6 py-12 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full border border-[#10B981]/30 bg-[#10B981]/10 text-[#34D399]">
                <ShieldCheck className="h-6 w-6" />
              </div>
              <h2 className="mt-3 text-base font-medium text-slate-100">
                Clear skies — no pending approvals
              </h2>
              <p className="mt-1 max-w-md text-sm text-slate-400">
                Everything queued has been settled. Any outbound email, calendar change, or
                container restart will appear here first.
              </p>
            </div>
          ) : (
            pending.map((item) => (
              <ApprovalCard
                key={item.id}
                approval={item}
                highlighted={highlightedApprovalId === item.id}
                onApprove={onApprove}
                onReject={onReject}
              />
            ))
          )}
        </div>
      )}

      {subTab === 'history' && (
        <div className="space-y-4">
          {history.length === 0 ? (
            <p className="rounded-2xl border border-white/[0.07] bg-[#11151E] p-6 text-sm text-slate-400">
              No historical decisions recorded yet.
            </p>
          ) : (
            history.map((item) => (
              <ApprovalCard
                key={item.id}
                approval={item}
                onApprove={onApprove}
                onReject={onReject}
              />
            ))
          )}
        </div>
      )}

      {subTab === 'audit' && (
        <div className="overflow-hidden rounded-2xl border border-white/[0.07] bg-[#11151E]">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/[0.06] bg-[#171C28]/70 text-[11px] uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-medium">Time</th>
                  <th className="px-4 py-3 font-medium">Event</th>
                  <th className="px-4 py-3 font-medium">Tool</th>
                  <th className="px-4 py-3 font-medium">Actor</th>
                  <th className="px-4 py-3 font-medium">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {audit.map((entry) => (
                  <tr key={entry.id} className="hover:bg-white/[0.02]">
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-slate-400">
                      {new Date(entry.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <span className="rounded-md border border-white/[0.08] bg-[#171C28] px-2 py-0.5 font-mono text-[11px] text-slate-300">
                        {entry.event_type}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-[#EBC674]">
                      {entry.tool_name}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-300">{entry.actor}</td>
                    <td className="px-4 py-3 text-slate-300">{entry.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

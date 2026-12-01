'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  deriveAvatarState,
  type ApprovalRequest,
  type AuditLogEntry,
  type PigeonCoopHealthSnapshot,
} from '@/lib/contracts';
import { AppShell, type NavTab } from '@/components/AppShell';
import { MorningBriefingView } from '@/components/MorningBriefingView';
import { ChatView } from '@/components/ChatView';
import { ApprovalsView } from '@/components/ApprovalsView';
import { PigeonCoopStatusView } from '@/components/PigeonCoopStatusView';
import { CronRoutinesView } from '@/components/CronRoutinesView';
import { MemoryInspectorView } from '@/components/MemoryInspectorView';

const IS_MOCK = process.env.NEXT_PUBLIC_MOCK_MODE === 'true';

export default function HomePage() {
  const [activeTab, setActiveTab] = useState<NavTab>('briefing');
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [audit, setAudit] = useState<AuditLogEntry[]>([]);
  const [coopHealth, setCoopHealth] = useState<PigeonCoopHealthSnapshot | null>(null);
  const [highlightedApprovalId, setHighlightedApprovalId] = useState<string | null>(null);

  const fetchApprovals = useCallback(async () => {
    try {
      const res = await fetch('/api/approvals?include_audit=true', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as {
        approvals?: ApprovalRequest[];
        audit?: AuditLogEntry[];
      };
      setApprovals(data.approvals ?? []);
      setAudit(data.audit ?? []);
    } catch {
      // Keep previous state on transient network error
    }
  }, []);

  const fetchCoopHealth = useCallback(async () => {
    try {
      const res = await fetch('/api/pigeoncoop/health', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as PigeonCoopHealthSnapshot;
      setCoopHealth(data);
    } catch {
      // Keep previous state
    }
  }, []);

  useEffect(() => {
    fetchApprovals();
    fetchCoopHealth();
  }, [fetchApprovals, fetchCoopHealth]);

  const handleApprove = async (
    id: string,
    editedArgs?: Record<string, unknown>,
    note?: string,
  ) => {
    const res = await fetch(`/api/approvals/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ edited_args: editedArgs, note }),
    });
    if (res.ok) {
      await Promise.all([fetchApprovals(), fetchCoopHealth()]);
    }
  };

  const handleReject = async (id: string, reason?: string) => {
    const res = await fetch(`/api/approvals/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason }),
    });
    if (res.ok) {
      await fetchApprovals();
    }
  };

  const handleInspectApproval = (approvalId: string) => {
    setHighlightedApprovalId(approvalId);
    setActiveTab('approvals');
    fetchApprovals();
  };

  const pendingApprovalsCount = approvals.filter((a) => a.status === 'pending').length;
  const globalAvatarState = deriveAvatarState({ pendingApprovalsCount });

  return (
    <AppShell
      activeTab={activeTab}
      onSelectTab={(tab) => {
        setActiveTab(tab);
        if (tab !== 'approvals') setHighlightedApprovalId(null);
      }}
      avatarState={globalAvatarState}
      pendingApprovalsCount={pendingApprovalsCount}
      isMockMode={IS_MOCK}
    >
      {activeTab === 'briefing' && (
        <MorningBriefingView
          avatarState={globalAvatarState}
          approvals={approvals}
          coopHealth={coopHealth}
          onNavigate={(tab) => setActiveTab(tab)}
        />
      )}

      {activeTab === 'chat' && (
        <ChatView
          pendingApprovalsCount={pendingApprovalsCount}
          isMockMode={IS_MOCK}
          onRefreshApprovals={fetchApprovals}
          onInspectApproval={handleInspectApproval}
        />
      )}

      {activeTab === 'approvals' && (
        <ApprovalsView
          approvals={approvals}
          audit={audit}
          highlightedApprovalId={highlightedApprovalId}
          onApprove={handleApprove}
          onReject={handleReject}
        />
      )}

      {activeTab === 'coop' && (
        <PigeonCoopStatusView
          snapshot={coopHealth}
          onRefresh={fetchCoopHealth}
          onRestartQueued={handleInspectApproval}
        />
      )}

      {activeTab === 'cron' && <CronRoutinesView />}

      {activeTab === 'memory' && <MemoryInspectorView isMockMode={IS_MOCK} />}
    </AppShell>
  );
}

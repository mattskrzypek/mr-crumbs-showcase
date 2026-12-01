/**
 * Approval Gate REST API & Policy contracts.
 */

export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';

export type ApprovalStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'expired'
  | 'executed'
  | 'failed';

export type PolicyAction = 'allow' | 'require_approval' | 'deny';

export interface PolicyRule {
  id: string;
  server: string;
  /** Exact tool name or glob pattern (e.g., `gmail.send_*`, `*`). */
  tool_pattern: string;
  action: PolicyAction;
  risk_level: RiskLevel;
  ttl_seconds?: number;
  description: string;
}

export interface ApprovalRequest {
  id: string;
  tool_call_id: string;
  server: string;
  tool_name: string;
  original_args: Record<string, unknown>;
  edited_args?: Record<string, unknown>;
  summary: string;
  risk_level: RiskLevel;
  status: ApprovalStatus;
  requested_by: string;
  session_id?: string;
  channel?: 'chat' | 'voice' | 'cron';
  created_at: string;
  expires_at: string;
  decided_at?: string;
  decided_by?: string;
  decision_reason?: string;
  execution_result?: unknown;
  execution_error?: string;
}

export interface ApprovalDecision {
  decision: 'approve' | 'reject';
  decided_by: string;
  edited_args?: Record<string, unknown>;
  reason?: string;
}

export type AuditEventType =
  | 'tool_auto_allowed'
  | 'tool_denied_by_policy'
  | 'approval_requested'
  | 'approval_approved'
  | 'approval_rejected'
  | 'approval_expired'
  | 'tool_executed'
  | 'tool_failed';

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  event_type: AuditEventType;
  approval_id?: string;
  server: string;
  tool_name: string;
  actor: string;
  status: ApprovalStatus | 'allowed' | 'denied';
  risk_level: RiskLevel;
  summary: string;
  metadata?: Record<string, unknown>;
}

/**
 * Canonical REST route paths exposed by `services/approval-gate`.
 */
export const APPROVAL_API_ROUTES = {
  list: '/api/approvals',
  detail: '/api/approvals/:id',
  approve: '/api/approvals/:id/approve',
  reject: '/api/approvals/:id/reject',
  audit: '/api/approvals/audit',
  health: '/health',
} as const;

export interface ListApprovalsQuery {
  status?: ApprovalStatus | 'all';
  server?: string;
  limit?: number;
}

export interface ListApprovalsResponse {
  approvals: ApprovalRequest[];
  total: number;
}

export interface GetApprovalResponse {
  approval: ApprovalRequest;
}

export interface ApproveRequestBody {
  /** Optional modified arguments that override `original_args` before tool execution. */
  edited_args?: Record<string, unknown>;
  /** Optional reviewer note recorded in the audit trail. */
  note?: string;
}

export interface ApproveResponse {
  approval: ApprovalRequest;
}

export interface RejectRequestBody {
  reason?: string;
}

export interface RejectResponse {
  approval: ApprovalRequest;
}

export interface ListAuditQuery {
  limit?: number;
  server?: string;
  event_type?: AuditEventType;
}

export interface ListAuditResponse {
  entries: AuditLogEntry[];
  total: number;
}

export interface HealthResponse {
  status: 'ok' | 'degraded';
  service: string;
  version: string;
  timestamp: string;
  uptime_seconds: number;
  checks?: Record<string, 'ok' | 'fail'>;
}

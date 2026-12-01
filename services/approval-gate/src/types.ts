/**
 * Approval Gate contracts — strictly aligned with
 * `packages/contracts/src/approvals.ts` and `packages/contracts/schemas/approvals.schema.json`.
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
  /** Exact tool name or glob pattern (e.g., `gmail_send_*`, `*`). */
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
  edited_args?: Record<string, unknown>;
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

export interface McpToolCallInput {
  server: string;
  tool_name: string;
  args: Record<string, unknown>;
  tool_call_id?: string;
  summary?: string;
  requested_by?: string;
  session_id?: string;
  channel?: 'chat' | 'voice' | 'cron';
  wait?: boolean;
  wait_timeout_ms?: number;
}

export interface McpToolCallResponse {
  status: 'executed' | 'awaiting_approval' | 'rejected' | 'expired' | 'denied' | 'failed';
  policy_action: PolicyAction;
  server: string;
  tool_name: string;
  approval_id?: string;
  approval?: ApprovalRequest;
  result?: unknown;
  error?: string;
}

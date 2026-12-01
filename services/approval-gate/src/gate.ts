import { randomUUID } from 'node:crypto';
import type { ApprovalStore } from './db.js';
import { normalizeServerName, type PolicyEngine } from './policy.js';
import type {
  ApprovalRequest,
  ApproveRequestBody,
  ListApprovalsQuery,
  ListAuditQuery,
  McpToolCallInput,
  McpToolCallResponse,
  RejectRequestBody,
} from './types.js';
import type { UpstreamExecutor } from './upstream.js';

export class GateConflictError extends Error {
  readonly code: 'approval_expired' | 'approval_not_pending';
  readonly approval: ApprovalRequest;

  constructor(code: 'approval_expired' | 'approval_not_pending', message: string, approval: ApprovalRequest) {
    super(message);
    this.name = 'GateConflictError';
    this.code = code;
    this.approval = approval;
  }
}

export class GateNotFoundError extends Error {
  constructor(id: string) {
    super(`Approval request "${id}" not found`);
    this.name = 'GateNotFoundError';
  }
}

type Waiter = (approval: ApprovalRequest) => void;

export interface ApprovalGateOptions {
  expirationSweepIntervalMs?: number;
  now?: () => Date;
}

export class ApprovalGateService {
  private readonly store: ApprovalStore;
  private readonly policy: PolicyEngine;
  private readonly upstream: UpstreamExecutor;
  private readonly now: () => Date;
  private readonly waiters = new Map<string, Set<Waiter>>();
  private sweepTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    store: ApprovalStore,
    policy: PolicyEngine,
    upstream: UpstreamExecutor,
    options: ApprovalGateOptions = {},
  ) {
    this.store = store;
    this.policy = policy;
    this.upstream = upstream;
    this.now = options.now ?? (() => new Date());

    const intervalMs = options.expirationSweepIntervalMs ?? 5_000;
    if (intervalMs > 0) {
      this.sweepTimer = setInterval(() => {
        this.expireStaleRequests();
      }, intervalMs);
      this.sweepTimer.unref();
    }
  }

  stop(): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
    this.waiters.clear();
  }

  expireStaleRequests(): ApprovalRequest[] {
    const expired = this.store.expireStaleRequests(this.now());
    for (const approval of expired) {
      this.notifyWaiters(approval);
    }
    return expired;
  }

  private notifyWaiters(approval: ApprovalRequest): void {
    const set = this.waiters.get(approval.id);
    if (!set) return;
    this.waiters.delete(approval.id);
    for (const resolve of set) {
      resolve(approval);
    }
  }

  private waitForDecision(approval: ApprovalRequest, timeoutMs?: number): Promise<ApprovalRequest> {
    const currentNow = this.now().getTime();
    const expiresAtMs = Date.parse(approval.expires_at);
    const remainingMs = Math.max(0, expiresAtMs - currentNow);
    const effectiveWaitMs =
      timeoutMs !== undefined && Number.isFinite(timeoutMs) && timeoutMs > 0
        ? Math.min(timeoutMs, remainingMs + 250)
        : remainingMs + 250;

    return new Promise<ApprovalRequest>((resolve) => {
      let settled = false;

      const finish = (finalApproval: ApprovalRequest) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const set = this.waiters.get(approval.id);
        if (set) {
          set.delete(finish);
          if (set.size === 0) this.waiters.delete(approval.id);
        }
        resolve(finalApproval);
      };

      const set = this.waiters.get(approval.id) ?? new Set<Waiter>();
      set.add(finish);
      this.waiters.set(approval.id, set);

      const timer = setTimeout(() => {
        this.expireStaleRequests();
        const latest = this.store.getApprovalById(approval.id) ?? approval;
        finish(latest);
      }, effectiveWaitMs);
      timer.unref();
    });
  }

  listApprovals(query: ListApprovalsQuery = {}) {
    this.expireStaleRequests();
    const normalizedQuery: ListApprovalsQuery = {
      ...query,
      ...(query.server ? { server: normalizeServerName(query.server) } : {}),
    };
    return this.store.listApprovals(normalizedQuery);
  }

  getApproval(id: string): ApprovalRequest {
    this.expireStaleRequests();
    const approval = this.store.getApprovalById(id);
    if (!approval) {
      throw new GateNotFoundError(id);
    }
    return approval;
  }

  listAudit(query: ListAuditQuery = {}) {
    this.expireStaleRequests();
    const normalizedQuery: ListAuditQuery = {
      ...query,
      ...(query.server ? { server: normalizeServerName(query.server) } : {}),
    };
    return this.store.listAudit(normalizedQuery);
  }

  listUpstreamTools(server: string): Promise<unknown> {
    if (!this.upstream.listTools) {
      return Promise.resolve({ tools: [] });
    }
    return this.upstream.listTools(normalizeServerName(server));
  }

  /**
   * Main MCP proxy entry point. Evaluates policy, either executes immediately
   * (auto-allow), rejects (deny), or queues a pending approval in SQLite (fail-closed).
   */
  async handleToolCall(input: McpToolCallInput): Promise<McpToolCallResponse> {
    this.expireStaleRequests();

    const evaluation = this.policy.evaluate(input.server, input.tool_name);
    const toolCallId = input.tool_call_id ?? `tc_${randomUUID()}`;
    const actor = input.requested_by ?? 'hermes-agent';
    const summary =
      input.summary && input.summary.trim().length > 0
        ? input.summary.trim()
        : `${evaluation.server}.${evaluation.tool_name}`;

    // 1. Explicit deny rule
    if (evaluation.action === 'deny') {
      this.store.appendAudit({
        event_type: 'tool_denied_by_policy',
        server: evaluation.server,
        tool_name: evaluation.tool_name,
        actor,
        status: 'denied',
        risk_level: evaluation.risk_level,
        summary: `Denied by policy (${evaluation.matched_rule_id}): ${summary}`,
        metadata: {
          tool_call_id: toolCallId,
          matched_rule_id: evaluation.matched_rule_id,
        },
        timestamp: this.now().toISOString(),
      });

      return {
        status: 'denied',
        policy_action: 'deny',
        server: evaluation.server,
        tool_name: evaluation.tool_name,
        error: `Tool "${evaluation.tool_name}" on "${evaluation.server}" is denied by policy (${evaluation.matched_rule_id}).`,
      };
    }

    // 2. Auto-allow read-only tool
    if (evaluation.action === 'allow') {
      try {
        const result = await this.upstream.execute({
          server: evaluation.server,
          tool_name: evaluation.tool_name,
          args: input.args,
          tool_call_id: toolCallId,
        });

        this.store.appendAudit({
          event_type: 'tool_auto_allowed',
          server: evaluation.server,
          tool_name: evaluation.tool_name,
          actor,
          status: 'allowed',
          risk_level: evaluation.risk_level,
          summary,
          metadata: {
            tool_call_id: toolCallId,
            matched_rule_id: evaluation.matched_rule_id,
            args: input.args,
          },
          timestamp: this.now().toISOString(),
        });

        return {
          status: 'executed',
          policy_action: 'allow',
          server: evaluation.server,
          tool_name: evaluation.tool_name,
          result,
        };
      } catch (err) {
        const errorMessage = err instanceof Error ? err.message : String(err);
        this.store.appendAudit({
          event_type: 'tool_failed',
          server: evaluation.server,
          tool_name: evaluation.tool_name,
          actor,
          status: 'failed',
          risk_level: evaluation.risk_level,
          summary: `Auto-allowed tool failed: ${summary}`,
          metadata: {
            tool_call_id: toolCallId,
            matched_rule_id: evaluation.matched_rule_id,
            error: errorMessage,
          },
          timestamp: this.now().toISOString(),
        });

        return {
          status: 'failed',
          policy_action: 'allow',
          server: evaluation.server,
          tool_name: evaluation.tool_name,
          error: errorMessage,
        };
      }
    }

    // 3. Require human approval (includes all unknown/unmapped tools — fail-closed)
    const createdAt = this.now();
    const expiresAt = new Date(createdAt.getTime() + evaluation.ttl_seconds * 1000);

    const approval = this.store.createApproval({
      tool_call_id: toolCallId,
      server: evaluation.server,
      tool_name: evaluation.tool_name,
      original_args: input.args,
      summary,
      risk_level: evaluation.risk_level,
      requested_by: actor,
      session_id: input.session_id,
      channel: input.channel,
      created_at: createdAt.toISOString(),
      expires_at: expiresAt.toISOString(),
    });

    this.store.appendAudit({
      event_type: 'approval_requested',
      approval_id: approval.id,
      server: approval.server,
      tool_name: approval.tool_name,
      actor,
      status: 'pending',
      risk_level: approval.risk_level,
      summary: approval.summary,
      metadata: {
        tool_call_id: toolCallId,
        matched_rule_id: evaluation.matched_rule_id,
        expires_at: approval.expires_at,
        original_args: approval.original_args,
      },
      timestamp: createdAt.toISOString(),
    });

    if (!input.wait) {
      return {
        status: 'awaiting_approval',
        policy_action: 'require_approval',
        server: approval.server,
        tool_name: approval.tool_name,
        approval_id: approval.id,
        approval,
      };
    }

    // Optional long-poll until approved+executed, rejected, failed, or expired
    const finalApproval = await this.waitForDecision(approval, input.wait_timeout_ms);

    if (finalApproval.status === 'executed') {
      return {
        status: 'executed',
        policy_action: 'require_approval',
        server: finalApproval.server,
        tool_name: finalApproval.tool_name,
        approval_id: finalApproval.id,
        approval: finalApproval,
        result: finalApproval.execution_result,
      };
    }

    if (finalApproval.status === 'rejected') {
      return {
        status: 'rejected',
        policy_action: 'require_approval',
        server: finalApproval.server,
        tool_name: finalApproval.tool_name,
        approval_id: finalApproval.id,
        approval: finalApproval,
        error: finalApproval.decision_reason ?? 'Rejected by human reviewer',
      };
    }

    if (finalApproval.status === 'expired') {
      return {
        status: 'expired',
        policy_action: 'require_approval',
        server: finalApproval.server,
        tool_name: finalApproval.tool_name,
        approval_id: finalApproval.id,
        approval: finalApproval,
        error: finalApproval.decision_reason ?? 'Approval request expired (fail-closed)',
      };
    }

    if (finalApproval.status === 'failed') {
      return {
        status: 'failed',
        policy_action: 'require_approval',
        server: finalApproval.server,
        tool_name: finalApproval.tool_name,
        approval_id: finalApproval.id,
        approval: finalApproval,
        error: finalApproval.execution_error ?? 'Upstream tool execution failed',
      };
    }

    // wait_timeout_ms elapsed while still pending
    return {
      status: 'awaiting_approval',
      policy_action: 'require_approval',
      server: finalApproval.server,
      tool_name: finalApproval.tool_name,
      approval_id: finalApproval.id,
      approval: finalApproval,
    };
  }

  /**
   * Approve a pending request (optionally overriding args with `edited_args`)
   * and immediately execute the upstream MCP tool call.
   */
  async approve(id: string, decidedBy: string, body: ApproveRequestBody = {}): Promise<ApprovalRequest> {
    this.expireStaleRequests();

    const existing = this.store.getApprovalById(id);
    if (!existing) {
      throw new GateNotFoundError(id);
    }
    if (existing.status === 'expired') {
      throw new GateConflictError(
        'approval_expired',
        `Approval "${id}" expired at ${existing.expires_at} and cannot be approved (fail-closed).`,
        existing,
      );
    }
    if (existing.status !== 'pending') {
      throw new GateConflictError(
        'approval_not_pending',
        `Approval "${id}" is already "${existing.status}" and cannot be approved.`,
        existing,
      );
    }

    const decidedAtIso = this.now().toISOString();
    const approved = this.store.markApproved(id, decidedBy, {
      editedArgs: body.edited_args,
      note: body.note,
      decidedAt: decidedAtIso,
    });

    if (!approved) {
      const latest = this.store.getApprovalById(id) ?? existing;
      throw new GateConflictError(
        latest.status === 'expired' ? 'approval_expired' : 'approval_not_pending',
        `Approval "${id}" is no longer pending (current status: ${latest.status}).`,
        latest,
      );
    }

    this.store.appendAudit({
      event_type: 'approval_approved',
      approval_id: approved.id,
      server: approved.server,
      tool_name: approved.tool_name,
      actor: decidedBy,
      status: 'approved',
      risk_level: approved.risk_level,
      summary: approved.summary,
      metadata: {
        edited: body.edited_args !== undefined,
        ...(body.edited_args !== undefined ? { edited_args: body.edited_args } : {}),
        ...(body.note ? { note: body.note } : {}),
      },
      timestamp: decidedAtIso,
    });

    // Execute upstream using edited_args if provided, otherwise original_args
    const effectiveArgs = approved.edited_args ?? approved.original_args;
    try {
      const result = await this.upstream.execute({
        server: approved.server,
        tool_name: approved.tool_name,
        args: effectiveArgs,
        tool_call_id: approved.tool_call_id,
      });

      const executed = this.store.markExecuted(approved.id, result);
      this.store.appendAudit({
        event_type: 'tool_executed',
        approval_id: executed.id,
        server: executed.server,
        tool_name: executed.tool_name,
        actor: decidedBy,
        status: 'executed',
        risk_level: executed.risk_level,
        summary: executed.summary,
        metadata: {
          args_used: effectiveArgs,
          edited: approved.edited_args !== undefined,
        },
        timestamp: this.now().toISOString(),
      });

      this.notifyWaiters(executed);
      return executed;
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      const failed = this.store.markFailed(approved.id, errorMessage);
      this.store.appendAudit({
        event_type: 'tool_failed',
        approval_id: failed.id,
        server: failed.server,
        tool_name: failed.tool_name,
        actor: decidedBy,
        status: 'failed',
        risk_level: failed.risk_level,
        summary: `Approved tool execution failed: ${failed.summary}`,
        metadata: {
          error: errorMessage,
          args_used: effectiveArgs,
        },
        timestamp: this.now().toISOString(),
      });

      this.notifyWaiters(failed);
      return failed;
    }
  }

  /**
   * Reject a pending request. Upstream tool is NEVER executed.
   */
  reject(id: string, decidedBy: string, body: RejectRequestBody = {}): ApprovalRequest {
    this.expireStaleRequests();

    const existing = this.store.getApprovalById(id);
    if (!existing) {
      throw new GateNotFoundError(id);
    }
    if (existing.status === 'expired') {
      throw new GateConflictError(
        'approval_expired',
        `Approval "${id}" expired at ${existing.expires_at}.`,
        existing,
      );
    }
    if (existing.status !== 'pending') {
      throw new GateConflictError(
        'approval_not_pending',
        `Approval "${id}" is already "${existing.status}" and cannot be rejected.`,
        existing,
      );
    }

    const decidedAtIso = this.now().toISOString();
    const rejected = this.store.markRejected(id, decidedBy, {
      reason: body.reason,
      decidedAt: decidedAtIso,
    });

    if (!rejected) {
      const latest = this.store.getApprovalById(id) ?? existing;
      throw new GateConflictError(
        latest.status === 'expired' ? 'approval_expired' : 'approval_not_pending',
        `Approval "${id}" is no longer pending (current status: ${latest.status}).`,
        latest,
      );
    }

    this.store.appendAudit({
      event_type: 'approval_rejected',
      approval_id: rejected.id,
      server: rejected.server,
      tool_name: rejected.tool_name,
      actor: decidedBy,
      status: 'rejected',
      risk_level: rejected.risk_level,
      summary: rejected.summary,
      metadata: body.reason ? { reason: body.reason } : undefined,
      timestamp: decidedAtIso,
    });

    this.notifyWaiters(rejected);
    return rejected;
  }
}

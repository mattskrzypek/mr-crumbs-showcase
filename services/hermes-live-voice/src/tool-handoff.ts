import { randomUUID } from 'node:crypto';
import type {
  ApprovalRequest,
  HermesToolProgressEvent,
  RiskLevel,
} from './contracts.js';
import type { VoiceServiceConfig } from './config.js';

export interface VoiceToolCallRequest {
  toolCallId: string;
  toolName: string;
  args: Record<string, unknown>;
  sessionId: string;
  userLogin?: string;
}

export interface VoiceToolCallCallbacks {
  onToolProgress: (event: HermesToolProgressEvent) => void;
  onApprovalRequired: (approval: ApprovalRequest) => void;
}

export interface VoiceToolCallResult {
  status: 'completed' | 'awaiting_approval' | 'failed';
  output: Record<string, unknown>;
  approval?: ApprovalRequest;
}

interface ToolMapping {
  server: string;
  mcpToolName: string;
  readOnly: boolean;
  riskLevel: RiskLevel;
  summarize: (args: Record<string, unknown>) => string;
}

const TOOL_MAPPINGS: Record<string, ToolMapping> = {
  homeserver_health: {
    server: 'mcp-homeserver',
    mcpToolName: 'homeserver_health_snapshot',
    readOnly: true,
    riskLevel: 'low',
    summarize: () => 'Check Homeserver server and container health',
  },
  homeserver_container_logs: {
    server: 'mcp-homeserver',
    mcpToolName: 'homeserver_container_logs',
    readOnly: true,
    riskLevel: 'low',
    summarize: (args) =>
      `Read bounded logs for "${String(args.container ?? 'unknown')}" on Homeserver`,
  },
  homeserver_inspect_container: {
    server: 'mcp-homeserver',
    mcpToolName: 'homeserver_inspect_container',
    readOnly: true,
    riskLevel: 'low',
    summarize: (args) =>
      `Inspect container "${String(args.container ?? 'unknown')}" on Homeserver`,
  },
  homeserver_restart_container: {
    server: 'mcp-homeserver',
    mcpToolName: 'homeserver_restart_container',
    readOnly: false,
    riskLevel: 'high',
    summarize: (args) =>
      `Restart Docker container "${String(args.container ?? 'unknown')}" on Homeserver`,
  },
  homeserver_start_container: {
    server: 'mcp-homeserver',
    mcpToolName: 'homeserver_start_container',
    readOnly: false,
    riskLevel: 'high',
    summarize: (args) =>
      `Start Docker container "${String(args.container ?? 'unknown')}" on Homeserver`,
  },
  homeserver_stop_container: {
    server: 'mcp-homeserver',
    mcpToolName: 'homeserver_stop_container',
    readOnly: false,
    riskLevel: 'high',
    summarize: (args) =>
      `Stop Docker container "${String(args.container ?? 'unknown')}" on Homeserver`,
  },
  homeserver_remove_container: {
    server: 'mcp-homeserver',
    mcpToolName: 'homeserver_remove_container',
    readOnly: false,
    riskLevel: 'critical',
    summarize: (args) =>
      `Shut down and remove Docker container "${String(args.container ?? 'unknown')}" on Homeserver (volumes preserved)`,
  },
  gmail_triage: {
    server: 'mcp-google-workspace',
    mcpToolName: 'gmail_list_messages',
    readOnly: true,
    riskLevel: 'low',
    summarize: () => 'Inspect recent unread Gmail messages',
  },
  gmail_send_message: {
    server: 'mcp-google-workspace',
    mcpToolName: 'gmail_send_message',
    readOnly: false,
    riskLevel: 'high',
    summarize: (args) =>
      `Send email to ${String(args.to ?? 'recipient')} — "${String(args.subject ?? '(no subject)')}"`,
  },
  calendar_upcoming: {
    server: 'mcp-google-workspace',
    mcpToolName: 'calendar_list_events',
    readOnly: true,
    riskLevel: 'low',
    summarize: () => 'Check upcoming Google Calendar events',
  },
  hermes_delegate: {
    server: 'hermes-agent',
    mcpToolName: 'hermes.chat',
    readOnly: true,
    riskLevel: 'low',
    summarize: (args) =>
      `Delegate query to Hermes Agent: ${String(args.prompt ?? '').slice(0, 80)}`,
  },
  ultra_ask: {
    server: 'agy-ultra',
    mcpToolName: 'ultra_ask',
    readOnly: true,
    riskLevel: 'low',
    summarize: (args) =>
      `Run read-only Antigravity Ultra analysis: ${String(args.prompt ?? '').slice(0, 80)}`,
  },
  ultra_run_task: {
    server: 'agy-ultra',
    mcpToolName: 'ultra_run_task',
    readOnly: false,
    riskLevel: 'high',
    summarize: (args) =>
      `Run Antigravity Ultra coding/maintenance task: ${String(args.prompt ?? '').slice(0, 80)}`,
  },
};

export interface ToolHandoffExecutor {
  execute(
    req: VoiceToolCallRequest,
    callbacks: VoiceToolCallCallbacks,
  ): Promise<VoiceToolCallResult>;
}

/**
 * Routes voice tool calls to `approval-gate` / `hermes-agent`.
 * Fail-closed: any unknown or mutating tool requires human approval.
 */
export class DefaultToolHandoffExecutor implements ToolHandoffExecutor {
  constructor(private readonly config: VoiceServiceConfig) {}

  async execute(
    req: VoiceToolCallRequest,
    callbacks: VoiceToolCallCallbacks,
  ): Promise<VoiceToolCallResult> {
    const startedAt = new Date().toISOString();
    const startedMs = Date.now();
    const mapping = TOOL_MAPPINGS[req.toolName];
    const server = mapping?.server ?? 'unknown';
    const mcpToolName = mapping?.mcpToolName ?? req.toolName;
    const summary = mapping
      ? mapping.summarize(req.args)
      : `Execute unmapped tool "${req.toolName}" (approval required)`;

    callbacks.onToolProgress({
      type: 'hermes.tool.progress',
      tool_call_id: req.toolCallId,
      tool_name: mcpToolName,
      server,
      status: 'running',
      summary,
      started_at: startedAt,
    });

    // In mock mode, simulate realistic read-only vs fail-closed approval-gated flows
    if (this.config.mockMode) {
      return this.executeMock(req, {
        server,
        mcpToolName,
        readOnly: mapping?.readOnly ?? false,
        riskLevel: mapping?.riskLevel ?? 'high',
        summary,
        startedAt,
        startedMs,
      }, callbacks);
    }

    // Live mode: hermes_delegate goes to Hermes OpenAI-compatible chat endpoint
    if (req.toolName === 'hermes_delegate') {
      return this.callHermesAgent(req, summary, startedAt, startedMs, callbacks);
    }

    // All MCP tools route through approval-gate (`/mcp/call`), never directly to host APIs
    return this.callApprovalGate(
      req,
      {
        server,
        mcpToolName,
        riskLevel: mapping?.riskLevel ?? 'high',
        summary,
        startedAt,
        startedMs,
      },
      callbacks,
    );
  }

  private async executeMock(
    req: VoiceToolCallRequest,
    meta: {
      server: string;
      mcpToolName: string;
      readOnly: boolean;
      riskLevel: RiskLevel;
      summary: string;
      startedAt: string;
      startedMs: number;
    },
    callbacks: VoiceToolCallCallbacks,
  ): Promise<VoiceToolCallResult> {
    if (!meta.readOnly) {
      const now = new Date();
      const expires = new Date(now.getTime() + 10 * 60 * 1000);
      const approval: ApprovalRequest = {
        id: `apr-${randomUUID().slice(0, 8)}`,
        tool_call_id: req.toolCallId,
        server: meta.server,
        tool_name: meta.mcpToolName,
        original_args: req.args,
        summary: meta.summary,
        risk_level: meta.riskLevel,
        status: 'pending',
        requested_by: req.userLogin ?? 'matt@tailnet',
        session_id: req.sessionId,
        channel: 'voice',
        created_at: now.toISOString(),
        expires_at: expires.toISOString(),
      };

      callbacks.onToolProgress({
        type: 'hermes.tool.progress',
        tool_call_id: req.toolCallId,
        tool_name: meta.mcpToolName,
        server: meta.server,
        status: 'awaiting_approval',
        summary: `${meta.summary} — awaiting human approval`,
        approval_id: approval.id,
        started_at: meta.startedAt,
        duration_ms: Date.now() - meta.startedMs,
      });

      callbacks.onApprovalRequired(approval);

      return {
        status: 'awaiting_approval',
        approval,
        output: {
          status: 'awaiting_approval',
          approval_id: approval.id,
          message:
            'Action queued on Matt’s screen for explicit human approval. Do not claim it has already executed.',
        },
      };
    }

    const mockData =
      req.toolName === 'homeserver_health'
        ? {
            status: 'degraded',
            containers_running: 14,
            containers_unhealthy: 1,
            unhealthy: ['immich-server'],
            cpu_percent: 18,
            memory_percent: 61,
          }
        : req.toolName === 'gmail_triage'
          ? {
              unread_count: 3,
              highlights: ['Unraid parity check finished cleanly', 'Dentist appointment reminder for Thursday'],
            }
          : {
              ok: true,
              summary: 'All clear from the ledge.',
            };

    callbacks.onToolProgress({
      type: 'hermes.tool.progress',
      tool_call_id: req.toolCallId,
      tool_name: meta.mcpToolName,
      server: meta.server,
      status: 'completed',
      summary: meta.summary,
      started_at: meta.startedAt,
      completed_at: new Date().toISOString(),
      duration_ms: Date.now() - meta.startedMs,
    });

    return {
      status: 'completed',
      output: mockData,
    };
  }

  private async callApprovalGate(
    req: VoiceToolCallRequest,
    meta: {
      server: string;
      mcpToolName: string;
      riskLevel: RiskLevel;
      summary: string;
      startedAt: string;
      startedMs: number;
    },
    callbacks: VoiceToolCallCallbacks,
  ): Promise<VoiceToolCallResult> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
    };
    if (this.config.approvalGateSecret) {
      headers.authorization = `Bearer ${this.config.approvalGateSecret}`;
    }
    if (req.userLogin) {
      headers['tailscale-user-login'] = req.userLogin;
    }

    try {
      const response = await fetch(`${this.config.approvalGateUrl}/mcp/call`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          server: meta.server,
          tool_name: meta.mcpToolName,
          args: req.args,
          tool_call_id: req.toolCallId,
          session_id: req.sessionId,
          channel: 'voice',
          requested_by: req.userLogin ?? 'voice-session',
        }),
      });

      const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;

      // Approval Gate returns 202 (or status: awaiting_approval) when queued for human review
      const approvalObj = body.approval as ApprovalRequest | undefined;
      if (
        response.status === 202 ||
        body.status === 'awaiting_approval' ||
        approvalObj?.status === 'pending'
      ) {
        const approval: ApprovalRequest = approvalObj ?? {
          id: `apr-${randomUUID().slice(0, 8)}`,
          tool_call_id: req.toolCallId,
          server: meta.server,
          tool_name: meta.mcpToolName,
          original_args: req.args,
          summary: meta.summary,
          risk_level: meta.riskLevel,
          status: 'pending',
          requested_by: req.userLogin ?? 'voice-session',
          session_id: req.sessionId,
          channel: 'voice',
          created_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + 600_000).toISOString(),
        };

        callbacks.onToolProgress({
          type: 'hermes.tool.progress',
          tool_call_id: req.toolCallId,
          tool_name: meta.mcpToolName,
          server: meta.server,
          status: 'awaiting_approval',
          summary: approval.summary,
          approval_id: approval.id,
          started_at: meta.startedAt,
          duration_ms: Date.now() - meta.startedMs,
        });

        callbacks.onApprovalRequired(approval);

        return {
          status: 'awaiting_approval',
          approval,
          output: {
            status: 'awaiting_approval',
            approval_id: approval.id,
            message: 'Queued on Matt’s screen for human approval.',
          },
        };
      }

      if (!response.ok) {
        const errorMsg = String(body.error ?? body.message ?? `Approval Gate HTTP ${response.status}`);
        callbacks.onToolProgress({
          type: 'hermes.tool.progress',
          tool_call_id: req.toolCallId,
          tool_name: meta.mcpToolName,
          server: meta.server,
          status: 'failed',
          summary: errorMsg,
          started_at: meta.startedAt,
          completed_at: new Date().toISOString(),
          duration_ms: Date.now() - meta.startedMs,
        });
        return { status: 'failed', output: { error: errorMsg } };
      }

      callbacks.onToolProgress({
        type: 'hermes.tool.progress',
        tool_call_id: req.toolCallId,
        tool_name: meta.mcpToolName,
        server: meta.server,
        status: 'completed',
        summary: meta.summary,
        started_at: meta.startedAt,
        completed_at: new Date().toISOString(),
        duration_ms: Date.now() - meta.startedMs,
      });

      return {
        status: 'completed',
        output: body,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Approval Gate unreachable';
      callbacks.onToolProgress({
        type: 'hermes.tool.progress',
        tool_call_id: req.toolCallId,
        tool_name: meta.mcpToolName,
        server: meta.server,
        status: 'failed',
        summary: message,
        started_at: meta.startedAt,
        completed_at: new Date().toISOString(),
        duration_ms: Date.now() - meta.startedMs,
      });
      return { status: 'failed', output: { error: message } };
    }
  }

  private async callHermesAgent(
    req: VoiceToolCallRequest,
    summary: string,
    startedAt: string,
    startedMs: number,
    callbacks: VoiceToolCallCallbacks,
  ): Promise<VoiceToolCallResult> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
    };
    if (this.config.hermesApiKey) {
      headers.authorization = `Bearer ${this.config.hermesApiKey}`;
    }

    try {
      const response = await fetch(`${this.config.hermesApiUrl}/v1/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          messages: [{ role: 'user', content: String(req.args.prompt ?? '') }],
          stream: false,
          session_id: req.sessionId,
          channel: 'voice',
          user: req.userLogin,
        }),
      });

      if (!response.ok) {
        throw new Error(`Hermes Agent HTTP ${response.status}`);
      }

      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const reply = data.choices?.[0]?.message?.content ?? 'No reply from Hermes.';

      callbacks.onToolProgress({
        type: 'hermes.tool.progress',
        tool_call_id: req.toolCallId,
        tool_name: 'hermes.chat',
        server: 'hermes-agent',
        status: 'completed',
        summary,
        started_at: startedAt,
        completed_at: new Date().toISOString(),
        duration_ms: Date.now() - startedMs,
      });

      return { status: 'completed', output: { reply } };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Hermes Agent unreachable';
      callbacks.onToolProgress({
        type: 'hermes.tool.progress',
        tool_call_id: req.toolCallId,
        tool_name: 'hermes.chat',
        server: 'hermes-agent',
        status: 'failed',
        summary: message,
        started_at: startedAt,
        completed_at: new Date().toISOString(),
        duration_ms: Date.now() - startedMs,
      });
      return { status: 'failed', output: { error: message } };
    }
  }
}

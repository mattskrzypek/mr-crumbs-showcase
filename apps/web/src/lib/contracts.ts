/**
 * Local mirror of `packages/contracts/src/*` for self-contained Next.js standalone builds.
 * Strictly conforms to `packages/contracts/src/{chat,approvals,pigeoncoop,voice}.ts`.
 */

// --- Chat & Avatar Contracts -------------------------------------------------

export type ChatRole = 'system' | 'user' | 'assistant' | 'tool';

export interface ChatMessage {
  role: ChatRole;
  content: string;
  name?: string;
  tool_call_id?: string;
}

export interface ChatCompletionRequest {
  model?: string;
  messages: ChatMessage[];
  stream?: boolean;
  temperature?: number;
  max_tokens?: number;
  user?: string;
  session_id?: string;
  channel?: 'chat' | 'voice' | 'cron';
}

export interface ChatCompletionChoiceDelta {
  role?: 'assistant';
  content?: string | null;
}

export interface ChatCompletionChoice {
  index: number;
  delta: ChatCompletionChoiceDelta;
  finish_reason: 'stop' | 'length' | 'tool_calls' | 'content_filter' | null;
}

export interface ChatUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

export interface ChatCompletionChunk {
  id: string;
  object: 'chat.completion.chunk';
  created: number;
  model: string;
  choices: ChatCompletionChoice[];
  usage?: ChatUsage;
}

export type ToolProgressStatus =
  | 'running'
  | 'awaiting_approval'
  | 'completed'
  | 'failed'
  | 'rejected';

export interface HermesToolProgressEvent {
  type: 'hermes.tool.progress';
  tool_call_id: string;
  tool_name: string;
  server: string;
  status: ToolProgressStatus;
  summary: string;
  approval_id?: string;
  started_at: string;
  completed_at?: string;
  duration_ms?: number;
}

export type AvatarState =
  | 'idle'
  | 'thinking'
  | 'listening'
  | 'speaking'
  | 'awaiting_approval';

export const AVATAR_STATES: readonly AvatarState[] = [
  'idle',
  'thinking',
  'listening',
  'speaking',
  'awaiting_approval',
] as const;

export interface AvatarStateInput {
  pendingApprovalsCount?: number;
  toolEvents?: readonly HermesToolProgressEvent[];
  isVoiceSpeaking?: boolean;
  isVoiceListening?: boolean;
  isStreamingText?: boolean;
  isRequestInFlight?: boolean;
}

export function deriveAvatarState(input: AvatarStateInput): AvatarState {
  const hasAwaitingTool = (input.toolEvents ?? []).some(
    (event) => event.status === 'awaiting_approval',
  );
  if ((input.pendingApprovalsCount ?? 0) > 0 || hasAwaitingTool) {
    return 'awaiting_approval';
  }

  if (input.isVoiceSpeaking) {
    return 'speaking';
  }

  if (input.isVoiceListening) {
    return 'listening';
  }

  const hasRunningTool = (input.toolEvents ?? []).some(
    (event) => event.status === 'running',
  );
  if (hasRunningTool || input.isRequestInFlight || input.isStreamingText) {
    return 'thinking';
  }

  return 'idle';
}

// --- Approval Gate Contracts -------------------------------------------------

export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';

export type ApprovalStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'expired'
  | 'executed'
  | 'failed';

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

export interface ListApprovalsResponse {
  approvals: ApprovalRequest[];
  total: number;
  audit?: AuditLogEntry[];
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

export interface HealthResponse {
  status: 'ok' | 'degraded';
  service: string;
  version: string;
  timestamp: string;
  uptime_seconds: number;
  checks?: Record<string, 'ok' | 'fail'>;
}

// --- PigeonCoop Contracts ----------------------------------------------------

export type ContainerState =
  | 'running'
  | 'exited'
  | 'restarting'
  | 'paused'
  | 'dead'
  | 'created'
  | 'removing';

export type ContainerHealthStatus = 'healthy' | 'unhealthy' | 'starting' | 'none';

export interface ContainerSummary {
  id: string;
  name: string;
  image: string;
  state: ContainerState;
  health: ContainerHealthStatus;
  status_text: string;
  created_at: string;
  started_at?: string;
  uptime_seconds?: number;
  restart_count?: number;
  ports_exposed: boolean;
}

export interface SystemMetrics {
  hostname: string;
  timestamp: string;
  uptime_seconds: number;
  cpu_percent: number;
  load_avg_1m: number;
  load_avg_5m: number;
  load_avg_15m: number;
  memory_used_bytes: number;
  memory_total_bytes: number;
  memory_percent: number;
  containers_total: number;
  containers_running: number;
  containers_unhealthy: number;
}

export type CoopHealthStatus = 'nominal' | 'degraded' | 'critical';

export interface PigeonCoopHealthSnapshot {
  status: CoopHealthStatus;
  checked_at: string;
  metrics: SystemMetrics;
  containers: ContainerSummary[];
}

export const PIGEONCOOP_DEFAULT_LOG_LINES = 100 as const;
export const PIGEONCOOP_MAX_LOG_LINES = 200 as const;

export interface ContainerLogsResponse {
  container: string;
  container_id: string;
  lines: string[];
  line_count: number;
  truncated: boolean;
  max_lines: number;
  fetched_at: string;
}

export interface ContainerRestartRequest {
  container: string;
  reason: string;
  timeout_seconds?: number;
}

// --- Voice Contracts ---------------------------------------------------------

export const VOICE_WS_PATH = '/voice' as const;
export const VOICE_IDLE_TIMEOUT_MIN_SECONDS = 180 as const;
export const VOICE_IDLE_TIMEOUT_MAX_SECONDS = 300 as const;
export const VOICE_IDLE_TIMEOUT_DEFAULT_SECONDS = 240 as const;

export interface VoiceTranscriptEntry {
  id: string;
  speaker: 'user' | 'assistant';
  text: string;
  timestamp: string;
  final: boolean;
}

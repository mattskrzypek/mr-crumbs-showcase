/**
 * Shared contract types for `hermes-live-voice`.
 * Strictly conforms to `packages/contracts/src/{voice,chat,approvals}.ts`.
 */

export type AvatarState =
  | 'idle'
  | 'thinking'
  | 'listening'
  | 'speaking'
  | 'awaiting_approval';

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

export interface HealthResponse {
  status: 'ok' | 'degraded';
  service: string;
  version: string;
  timestamp: string;
  uptime_seconds: number;
  checks?: Record<string, 'ok' | 'fail'>;
}

export const VOICE_WS_PATH = '/voice' as const;
export const VOICE_IDLE_TIMEOUT_MIN_SECONDS = 180 as const;
export const VOICE_IDLE_TIMEOUT_MAX_SECONDS = 300 as const;
export const VOICE_IDLE_TIMEOUT_DEFAULT_SECONDS = 240 as const;

export function clampVoiceIdleTimeout(seconds?: number): number {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) {
    return VOICE_IDLE_TIMEOUT_DEFAULT_SECONDS;
  }
  const rounded = Math.round(seconds);
  if (rounded < VOICE_IDLE_TIMEOUT_MIN_SECONDS) {
    return VOICE_IDLE_TIMEOUT_MIN_SECONDS;
  }
  if (rounded > VOICE_IDLE_TIMEOUT_MAX_SECONDS) {
    return VOICE_IDLE_TIMEOUT_MAX_SECONDS;
  }
  return rounded;
}

export type VoiceAudioEncoding = 'pcm16' | 'opus';

// --- Client -> Server Messages ----------------------------------------------

export interface VoiceSessionStartMessage {
  type: 'session.start';
  session_id?: string;
  sample_rate: number;
  channels: 1;
  encoding: VoiceAudioEncoding;
  idle_timeout_seconds?: number;
  user_login?: string;
}

export interface VoiceClientAudioChunkMessage {
  type: 'audio.chunk';
  seq: number;
  pcm_base64: string;
  timestamp_ms: number;
}

export interface VoiceBargeInMessage {
  type: 'barge_in';
  reason?: 'user_speech' | 'manual_interrupt';
  timestamp_ms: number;
}

export interface VoiceSessionEndMessage {
  type: 'session.end';
  reason?: 'user_hangup' | 'navigated_away';
}

export type VoiceClientMessage =
  | VoiceSessionStartMessage
  | VoiceClientAudioChunkMessage
  | VoiceBargeInMessage
  | VoiceSessionEndMessage;

// --- Server -> Client Messages ----------------------------------------------

export interface VoiceSessionReadyMessage {
  type: 'session.ready';
  session_id: string;
  model: string;
  sample_rate: number;
  idle_timeout_seconds: number;
  server_time: string;
}

export interface VoiceAvatarStateMessage {
  type: 'avatar.state';
  state: AvatarState;
  reason?: string;
  timestamp: string;
}

export interface VoiceTranscriptDeltaMessage {
  type: 'transcript.delta';
  speaker: 'user' | 'assistant';
  turn_id: string;
  delta: string;
  timestamp: string;
}

export interface VoiceTranscriptFinalMessage {
  type: 'transcript.final';
  speaker: 'user' | 'assistant';
  turn_id: string;
  text: string;
  timestamp: string;
}

export interface VoiceServerAudioChunkMessage {
  type: 'audio.chunk';
  seq: number;
  pcm_base64: string;
  sample_rate: number;
  turn_id: string;
}

export interface VoiceToolProgressMessage {
  type: 'tool.progress';
  event: HermesToolProgressEvent;
}

export interface VoiceApprovalRequiredMessage {
  type: 'approval.required';
  approval: ApprovalRequest;
}

export interface VoiceSessionIdleWarningMessage {
  type: 'session.idle_warning';
  seconds_remaining: number;
  message: string;
}

export type VoiceSessionEndReason =
  | 'client_closed'
  | 'idle_timeout'
  | 'server_shutdown'
  | 'error';

export interface VoiceSessionEndedMessage {
  type: 'session.ended';
  session_id: string;
  reason: VoiceSessionEndReason;
  duration_ms: number;
}

export interface VoiceErrorMessage {
  type: 'error';
  code: string;
  message: string;
  recoverable: boolean;
}

export type VoiceServerMessage =
  | VoiceSessionReadyMessage
  | VoiceAvatarStateMessage
  | VoiceTranscriptDeltaMessage
  | VoiceTranscriptFinalMessage
  | VoiceServerAudioChunkMessage
  | VoiceToolProgressMessage
  | VoiceApprovalRequiredMessage
  | VoiceSessionIdleWarningMessage
  | VoiceSessionEndedMessage
  | VoiceErrorMessage;

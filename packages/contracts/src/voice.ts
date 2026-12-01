/**
 * Live Voice WebSocket (`/voice`) session protocol contracts.
 */

import type { ApprovalRequest } from './approvals.js';
import type { AvatarState, HermesToolProgressEvent } from './chat.js';

export const VOICE_WS_PATH = '/voice' as const;

/** Idle auto-timeout bounds in seconds (180–300s, default 240s). */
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
  /** Requested idle timeout in seconds (clamped server-side to 180–300s, default 240s). */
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

import { randomUUID } from 'node:crypto';
import type WebSocket from 'ws';
import {
  clampVoiceIdleTimeout,
  type AvatarState,
  type VoiceClientMessage,
  type VoiceServerMessage,
  type VoiceSessionEndReason,
} from './contracts.js';
import type { VoiceServiceConfig } from './config.js';
import {
  GeminiLiveBridge,
  MockVoiceBridge,
  type MockVoiceBridgeOptions,
  type VoiceUpstreamBridge,
  type VoiceUpstreamCallbacks,
} from './gemini-bridge.js';
import type { ToolHandoffExecutor } from './tool-handoff.js';

export interface VoiceSessionOptions {
  /** Override idle timeout timer duration in milliseconds (for fast automated tests). */
  idleTimeoutOverrideMs?: number;
  /** Override warning lead duration in milliseconds (for fast automated tests). */
  idleWarningLeadOverrideMs?: number;
  /** Optional mock bridge tuning (for tests). */
  mockBridgeOptions?: MockVoiceBridgeOptions;
  /** Optional Tailscale-User-Login extracted from HTTP upgrade headers. */
  headerUserLogin?: string;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

export function parseVoiceClientMessage(raw: string): VoiceClientMessage | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isPlainObject(parsed) || typeof parsed.type !== 'string') {
    return null;
  }

  switch (parsed.type) {
    case 'session.start': {
      const sampleRate = parsed.sample_rate;
      const channels = parsed.channels;
      const encoding = parsed.encoding;
      if (
        typeof sampleRate !== 'number' ||
        ![16000, 24000, 48000].includes(sampleRate) ||
        channels !== 1 ||
        (encoding !== 'pcm16' && encoding !== 'opus')
      ) {
        return null;
      }
      return {
        type: 'session.start',
        session_id: typeof parsed.session_id === 'string' ? parsed.session_id : undefined,
        sample_rate: sampleRate,
        channels: 1,
        encoding,
        idle_timeout_seconds:
          typeof parsed.idle_timeout_seconds === 'number'
            ? parsed.idle_timeout_seconds
            : undefined,
        user_login: typeof parsed.user_login === 'string' ? parsed.user_login : undefined,
      };
    }

    case 'audio.chunk': {
      if (
        typeof parsed.seq !== 'number' ||
        parsed.seq < 0 ||
        typeof parsed.pcm_base64 !== 'string' ||
        parsed.pcm_base64.length === 0 ||
        typeof parsed.timestamp_ms !== 'number' ||
        parsed.timestamp_ms < 0
      ) {
        return null;
      }
      return {
        type: 'audio.chunk',
        seq: parsed.seq,
        pcm_base64: parsed.pcm_base64,
        timestamp_ms: parsed.timestamp_ms,
      };
    }

    case 'barge_in': {
      if (typeof parsed.timestamp_ms !== 'number' || parsed.timestamp_ms < 0) {
        return null;
      }
      const reason =
        parsed.reason === 'user_speech' || parsed.reason === 'manual_interrupt'
          ? parsed.reason
          : undefined;
      return {
        type: 'barge_in',
        reason,
        timestamp_ms: parsed.timestamp_ms,
      };
    }

    case 'session.end': {
      const reason =
        parsed.reason === 'user_hangup' || parsed.reason === 'navigated_away'
          ? parsed.reason
          : undefined;
      return {
        type: 'session.end',
        reason,
      };
    }

    default:
      return null;
  }
}

export class VoiceSession {
  readonly id: string;
  private started = false;
  private ended = false;
  private startedAtMs = Date.now();
  private sampleRate = 16000;
  private idleTimeoutSeconds: number;
  private outboundAudioSeq = 0;
  private currentState: AvatarState = 'idle';
  private upstream: VoiceUpstreamBridge | null = null;
  private idleWarningTimer: ReturnType<typeof setTimeout> | null = null;
  private idleTimeoutTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly ws: WebSocket,
    private readonly config: VoiceServiceConfig,
    private readonly toolExecutor: ToolHandoffExecutor,
    private readonly onClosed: () => void,
    private readonly options: VoiceSessionOptions = {},
  ) {
    this.id = `vs-${randomUUID().slice(0, 12)}`;
    this.idleTimeoutSeconds = config.idleTimeoutSeconds;

    ws.on('message', (data) => {
      void this.handleClientMessage(data.toString());
    });

    ws.on('close', () => {
      this.cleanup();
    });

    ws.on('error', () => {
      this.cleanup();
    });
  }

  shutdown(reason: VoiceSessionEndReason = 'server_shutdown'): void {
    this.endSession(reason);
  }

  private send(message: VoiceServerMessage): void {
    if (this.ws.readyState === this.ws.OPEN) {
      this.ws.send(JSON.stringify(message));
    }
  }

  private emitAvatarState(state: AvatarState, reason?: string): void {
    this.currentState = state;
    this.send({
      type: 'avatar.state',
      state,
      reason,
      timestamp: new Date().toISOString(),
    });
  }

  private async handleClientMessage(raw: string): Promise<void> {
    if (this.ended) return;

    const msg = parseVoiceClientMessage(raw);
    if (!msg) {
      this.send({
        type: 'error',
        code: 'INVALID_MESSAGE',
        message: 'Malformed VoiceClientMessage payload.',
        recoverable: true,
      });
      return;
    }

    switch (msg.type) {
      case 'session.start':
        await this.handleSessionStart(msg);
        break;

      case 'audio.chunk':
        if (!this.started || !this.upstream) {
          this.send({
            type: 'error',
            code: 'SESSION_NOT_STARTED',
            message: 'Send session.start before streaming audio.chunk.',
            recoverable: true,
          });
          return;
        }
        this.resetIdleTimers();
        this.upstream.sendAudioChunk(msg.pcm_base64, this.sampleRate);
        break;

      case 'barge_in':
        if (!this.started || !this.upstream) {
          return;
        }
        this.resetIdleTimers();
        this.upstream.bargeIn(msg.reason);
        break;

      case 'session.end':
        this.endSession('client_closed');
        break;
    }
  }

  private async handleSessionStart(
    msg: Extract<VoiceClientMessage, { type: 'session.start' }>,
  ): Promise<void> {
    if (this.started) {
      this.send({
        type: 'error',
        code: 'SESSION_ALREADY_STARTED',
        message: 'Voice session is already active.',
        recoverable: true,
      });
      return;
    }

    this.started = true;
    this.startedAtMs = Date.now();
    this.sampleRate = msg.sample_rate;
    const requestedTimeout =
      msg.idle_timeout_seconds ?? this.config.idleTimeoutSeconds;
    this.idleTimeoutSeconds = clampVoiceIdleTimeout(requestedTimeout);

    const sessionId = msg.session_id?.trim() || this.id;
    const userLogin = this.options.headerUserLogin ?? msg.user_login;

    const callbacks: VoiceUpstreamCallbacks = {
      onAvatarState: (state, reason) => {
        if (!this.ended) {
          this.emitAvatarState(state, reason);
        }
      },
      onTranscriptDelta: (speaker, turnId, delta) => {
        if (!this.ended) {
          this.resetIdleTimers();
          this.send({
            type: 'transcript.delta',
            speaker,
            turn_id: turnId,
            delta,
            timestamp: new Date().toISOString(),
          });
        }
      },
      onTranscriptFinal: (speaker, turnId, text) => {
        if (!this.ended) {
          this.resetIdleTimers();
          this.send({
            type: 'transcript.final',
            speaker,
            turn_id: turnId,
            text,
            timestamp: new Date().toISOString(),
          });
        }
      },
      onAudioChunk: (pcmBase64, sampleRate, turnId) => {
        if (!this.ended) {
          this.resetIdleTimers();
          this.send({
            type: 'audio.chunk',
            seq: this.outboundAudioSeq++,
            pcm_base64: pcmBase64,
            sample_rate: sampleRate,
            turn_id: turnId,
          });
        }
      },
      onToolProgress: (event) => {
        if (!this.ended) {
          this.resetIdleTimers();
          this.send({
            type: 'tool.progress',
            event,
          });
        }
      },
      onApprovalRequired: (approval) => {
        if (!this.ended) {
          this.resetIdleTimers();
          this.send({
            type: 'approval.required',
            approval,
          });
        }
      },
      onError: (code, message, recoverable) => {
        if (!this.ended) {
          this.send({
            type: 'error',
            code,
            message,
            recoverable,
          });
          if (!recoverable) {
            this.endSession('error');
          }
        }
      },
    };

    this.upstream = this.config.mockMode
      ? new MockVoiceBridge(
          this.config,
          this.toolExecutor,
          callbacks,
          this.options.mockBridgeOptions,
        )
      : new GeminiLiveBridge(this.config, this.toolExecutor, callbacks);

    try {
      await this.upstream.connect(sessionId, this.sampleRate, userLogin);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to connect to voice upstream';
      this.send({
        type: 'error',
        code: 'UPSTREAM_CONNECT_FAILED',
        message,
        recoverable: false,
      });
      this.endSession('error');
      return;
    }

    this.send({
      type: 'session.ready',
      session_id: sessionId,
      model: this.upstream.model,
      sample_rate: this.sampleRate,
      idle_timeout_seconds: this.idleTimeoutSeconds,
      server_time: new Date().toISOString(),
    });

    this.emitAvatarState('listening', 'session_ready');
    this.resetIdleTimers();
  }

  private resetIdleTimers(): void {
    this.clearIdleTimers();
    if (this.ended || !this.started) return;

    const timeoutMs =
      this.options.idleTimeoutOverrideMs ?? this.idleTimeoutSeconds * 1000;
    const warningLeadMs =
      this.options.idleWarningLeadOverrideMs ??
      Math.min(this.config.idleWarningLeadSeconds * 1000, Math.floor(timeoutMs / 2));
    const warningDelayMs = Math.max(0, timeoutMs - warningLeadMs);
    const secondsRemaining = Math.max(1, Math.round(warningLeadMs / 1000));

    this.idleWarningTimer = setTimeout(() => {
      if (this.ended) return;
      this.send({
        type: 'session.idle_warning',
        seconds_remaining: secondsRemaining,
        message: `Voice session will close in ${secondsRemaining}s due to inactivity to save audio tokens.`,
      });
    }, warningDelayMs);

    this.idleTimeoutTimer = setTimeout(() => {
      if (this.ended) return;
      this.endSession('idle_timeout');
    }, timeoutMs);
  }

  private clearIdleTimers(): void {
    if (this.idleWarningTimer) {
      clearTimeout(this.idleWarningTimer);
      this.idleWarningTimer = null;
    }
    if (this.idleTimeoutTimer) {
      clearTimeout(this.idleTimeoutTimer);
      this.idleTimeoutTimer = null;
    }
  }

  private endSession(reason: VoiceSessionEndReason): void {
    if (this.ended) return;
    this.ended = true;
    this.clearIdleTimers();

    if (this.currentState !== 'idle') {
      this.emitAvatarState('idle', reason);
    }

    this.send({
      type: 'session.ended',
      session_id: this.id,
      reason,
      duration_ms: Math.max(0, Date.now() - this.startedAtMs),
    });

    this.upstream?.close();
    this.upstream = null;

    if (this.ws.readyState === this.ws.OPEN || this.ws.readyState === this.ws.CONNECTING) {
      this.ws.close(1000, reason);
    }
    this.onClosed();
  }

  private cleanup(): void {
    if (this.ended) return;
    this.ended = true;
    this.clearIdleTimers();
    this.upstream?.close();
    this.upstream = null;
    this.onClosed();
  }
}

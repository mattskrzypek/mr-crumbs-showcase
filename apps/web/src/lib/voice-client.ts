'use client';

import {
  VOICE_IDLE_TIMEOUT_DEFAULT_SECONDS,
  VOICE_WS_PATH,
  type ApprovalRequest,
  type AvatarState,
  type HermesToolProgressEvent,
  type VoiceTranscriptEntry,
} from './contracts';

// --- Wire Protocol Types (strict mirror of packages/contracts/src/voice.ts) ---

export type VoiceConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'mock';

export interface VoiceIdleWarning {
  secondsRemaining: number;
  message: string;
}

type VoiceClientMessage =
  | {
      type: 'session.start';
      session_id?: string;
      sample_rate: 16000 | 24000 | 48000;
      channels: 1;
      encoding: 'pcm16' | 'opus';
      idle_timeout_seconds?: number;
      user_login?: string;
    }
  | {
      type: 'audio.chunk';
      seq: number;
      pcm_base64: string;
      timestamp_ms: number;
    }
  | {
      type: 'barge_in';
      reason?: 'user_speech' | 'manual_interrupt';
      timestamp_ms: number;
    }
  | {
      type: 'session.end';
      reason?: 'user_hangup' | 'navigated_away';
    };

type VoiceServerMessage =
  | {
      type: 'session.ready';
      session_id: string;
      model: string;
      sample_rate: number;
      idle_timeout_seconds: number;
      server_time: string;
    }
  | {
      type: 'avatar.state';
      state: AvatarState;
      reason?: string;
      timestamp: string;
    }
  | {
      type: 'transcript.delta';
      speaker: 'user' | 'assistant';
      turn_id: string;
      delta: string;
      timestamp: string;
    }
  | {
      type: 'transcript.final';
      speaker: 'user' | 'assistant';
      turn_id: string;
      text: string;
      timestamp: string;
    }
  | {
      type: 'audio.chunk';
      seq: number;
      pcm_base64: string;
      sample_rate: number;
      turn_id: string;
    }
  | {
      type: 'tool.progress';
      event: HermesToolProgressEvent;
    }
  | {
      type: 'approval.required';
      approval: ApprovalRequest;
    }
  | {
      type: 'session.idle_warning';
      seconds_remaining: number;
      message: string;
    }
  | {
      type: 'session.ended';
      session_id: string;
      reason: 'client_closed' | 'idle_timeout' | 'server_shutdown' | 'error';
      duration_ms: number;
    }
  | {
      type: 'error';
      code: string;
      message: string;
      recoverable: boolean;
    };

export interface VoiceClientCallbacks {
  onStatusChange: (status: VoiceConnectionStatus) => void;
  onAvatarStateChange: (state: AvatarState) => void;
  onAudioLevelChange: (level: number) => void;
  onTranscriptUpdate: (updater: (prev: VoiceTranscriptEntry[]) => VoiceTranscriptEntry[]) => void;
  onToolProgress: (event: HermesToolProgressEvent | null) => void;
  onApprovalRequired: (approval: ApprovalRequest | null) => void;
  onIdleCountdownChange: (seconds: number) => void;
  onIdleWarning: (warning: VoiceIdleWarning | null) => void;
  onError: (message: string | null) => void;
  onSessionActiveChange: (active: boolean) => void;
}

// --- PCM16 & Base64 Utilities -----------------------------------------------

function formatClock(iso?: string): string {
  const date = iso ? new Date(iso) : new Date();
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function downsampleToPcm16(
  input: Float32Array,
  inputRate: number,
  targetRate: number,
): Int16Array {
  if (inputRate === targetRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const clamped = Math.max(-1, Math.min(1, input[i] ?? 0));
      out[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    }
    return out;
  }

  const ratio = inputRate / targetRate;
  const outLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += input[j] ?? 0;
      count++;
    }
    const sample = count > 0 ? sum / count : 0;
    const clamped = Math.max(-1, Math.min(1, sample));
    out[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
  }
  return out;
}

function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i] ?? 0;
    sumSq += s * s;
  }
  const rms = Math.sqrt(sumSq / samples.length);
  // Scale typical speech RMS (~0.02–0.25) into a lively 0..1 visual meter
  return Math.max(0, Math.min(1, rms * 4.5));
}

function int16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

function base64ToFloat32Pcm16(base64: string): Float32Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const floats = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    floats[i] = view.getInt16(i * 2, true) / 32768;
  }
  return floats;
}

export function resolveVoiceWsUrl(): string {
  const explicit = process.env.NEXT_PUBLIC_VOICE_WS_URL?.trim();
  if (explicit) return explicit;
  const wsPath = process.env.NEXT_PUBLIC_VOICE_WS_PATH?.trim() || '/ws/voice';
  if (typeof window === 'undefined') {
    return `ws://127.0.0.1:8710${VOICE_WS_PATH}`;
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}${wsPath}`;
}

// --- Live Voice Client ------------------------------------------------------

export class VoiceSessionClient {
  private ws: WebSocket | null = null;
  private captureCtx: AudioContext | null = null;
  private playbackCtx: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private activePlaybackNodes = new Set<AudioBufferSourceNode>();
  private nextPlaybackTime = 0;

  private seq = 0;
  private muted = false;
  private active = false;
  private idleTimeoutSeconds: number = VOICE_IDLE_TIMEOUT_DEFAULT_SECONDS;
  private lastActivityMs = Date.now();
  private countdownTimer: ReturnType<typeof setInterval> | null = null;
  private mockTimers = new Set<ReturnType<typeof setTimeout>>();
  private mockWaveTimer: ReturnType<typeof setInterval> | null = null;
  private mockTurnCount = 0;

  constructor(
    private readonly callbacks: VoiceClientCallbacks,
    private readonly mockMode: boolean,
  ) {}

  async start(): Promise<void> {
    if (this.active) return;
    this.callbacks.onError(null);
    this.callbacks.onIdleWarning(null);
    this.callbacks.onApprovalRequired(null);
    this.callbacks.onToolProgress(null);

    if (this.mockMode) {
      this.startMockSession();
      return;
    }

    this.callbacks.onStatusChange('connecting');
    const url = resolveVoiceWsUrl();

    try {
      await this.initMicrophone();
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Microphone access was denied. Enable mic permissions to use Live Voice.';
      this.callbacks.onError(msg);
      this.callbacks.onStatusChange('disconnected');
      this.callbacks.onSessionActiveChange(false);
      return;
    }

    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      this.active = true;
      this.seq = 0;
      this.lastActivityMs = Date.now();
      this.callbacks.onSessionActiveChange(true);
      this.send({
        type: 'session.start',
        sample_rate: 16000,
        channels: 1,
        encoding: 'pcm16',
        idle_timeout_seconds: VOICE_IDLE_TIMEOUT_DEFAULT_SECONDS,
      });
    };

    ws.onmessage = (event) => {
      if (typeof event.data !== 'string') return;
      try {
        const msg = JSON.parse(event.data) as VoiceServerMessage;
        this.handleServerMessage(msg);
      } catch {
        // Ignore non-JSON frames
      }
    };

    ws.onerror = () => {
      this.callbacks.onError('Could not connect to Live Voice gateway (/voice).');
    };

    ws.onclose = () => {
      this.cleanup(false);
    };
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) {
      this.callbacks.onAudioLevelChange(0.05);
    }
    if (this.mockMode && this.active) {
      this.callbacks.onAvatarStateChange(muted ? 'idle' : 'listening');
    }
  }

  bargeIn(reason: 'user_speech' | 'manual_interrupt' = 'manual_interrupt'): void {
    this.stopAllPlayback();
    this.touchActivity();
    this.callbacks.onIdleWarning(null);

    if (this.mockMode) {
      this.clearMockTimers();
      this.callbacks.onAvatarStateChange('listening');
      this.callbacks.onTranscriptUpdate((prev) => [
        ...prev,
        {
          id: `vt-barge-${Date.now()}`,
          speaker: 'user',
          text: '[Interrupted — listening for your next instruction]',
          timestamp: formatClock(),
          final: true,
        },
      ]);
      return;
    }

    if (!this.active) return;
    this.send({
      type: 'barge_in',
      reason,
      timestamp_ms: Date.now(),
    });
    this.callbacks.onAvatarStateChange('listening');
  }

  end(reason: 'user_hangup' | 'navigated_away' = 'user_hangup'): void {
    if (this.mockMode) {
      this.cleanup(false);
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.send({ type: 'session.end', reason });
    }
    this.cleanup(true);
  }

  dispose(): void {
    this.end('navigated_away');
  }

  // --- Internal WS & Audio Handlers -----------------------------------------

  private send(msg: VoiceClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private handleServerMessage(msg: VoiceServerMessage): void {
    switch (msg.type) {
      case 'session.ready':
        this.idleTimeoutSeconds = msg.idle_timeout_seconds;
        this.callbacks.onStatusChange('connected');
        this.callbacks.onIdleCountdownChange(msg.idle_timeout_seconds);
        this.startCountdownTicker();
        break;

      case 'avatar.state':
        this.callbacks.onAvatarStateChange(msg.state);
        break;

      case 'transcript.delta':
        this.touchActivity();
        this.callbacks.onTranscriptUpdate((prev) => {
          const idx = prev.findIndex((e) => e.id === msg.turn_id);
          if (idx >= 0) {
            const copy = [...prev];
            const existing = copy[idx]!;
            copy[idx] = { ...existing, text: existing.text + msg.delta, final: false };
            return copy;
          }
          return [
            ...prev,
            {
              id: msg.turn_id,
              speaker: msg.speaker,
              text: msg.delta,
              timestamp: formatClock(msg.timestamp),
              final: false,
            },
          ];
        });
        break;

      case 'transcript.final':
        this.touchActivity();
        this.callbacks.onTranscriptUpdate((prev) => {
          const idx = prev.findIndex((e) => e.id === msg.turn_id);
          if (idx >= 0) {
            const copy = [...prev];
            const existing = copy[idx]!;
            copy[idx] = {
              ...existing,
              text: msg.text,
              timestamp: formatClock(msg.timestamp),
              final: true,
            };
            return copy;
          }
          return [
            ...prev,
            {
              id: msg.turn_id,
              speaker: msg.speaker,
              text: msg.text,
              timestamp: formatClock(msg.timestamp),
              final: true,
            },
          ];
        });
        break;

      case 'audio.chunk':
        this.touchActivity();
        this.playPcmChunk(msg.pcm_base64, msg.sample_rate);
        break;

      case 'tool.progress':
        this.touchActivity();
        this.callbacks.onToolProgress(msg.event);
        break;

      case 'approval.required':
        this.touchActivity();
        this.callbacks.onApprovalRequired(msg.approval);
        break;

      case 'session.idle_warning':
        this.callbacks.onIdleWarning({
          secondsRemaining: msg.seconds_remaining,
          message: msg.message,
        });
        this.callbacks.onIdleCountdownChange(msg.seconds_remaining);
        break;

      case 'session.ended':
        if (msg.reason === 'idle_timeout') {
          this.callbacks.onError('Voice session closed automatically after inactivity.');
        }
        this.cleanup(false);
        break;

      case 'error':
        this.callbacks.onError(msg.message);
        if (!msg.recoverable) {
          this.cleanup(true);
        }
        break;
    }
  }

  private async initMicrophone(): Promise<void> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('Browser does not support Web Audio microphone capture.');
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    this.mediaStream = stream;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    this.captureCtx = ctx;

    const source = ctx.createMediaStreamSource(stream);
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    this.sourceNode = source;
    this.processorNode = processor;

    processor.onaudioprocess = (e) => {
      if (!this.active || this.muted) return;
      const channelData = e.inputBuffer.getChannelData(0);
      const level = computeRms(channelData);
      this.callbacks.onAudioLevelChange(level);

      const pcm16 = downsampleToPcm16(channelData, ctx.sampleRate, 16000);
      const pcmBase64 = int16ToBase64(pcm16);
      this.touchActivity();
      this.send({
        type: 'audio.chunk',
        seq: this.seq++,
        pcm_base64: pcmBase64,
        timestamp_ms: Date.now(),
      });
    };

    source.connect(processor);
    processor.connect(ctx.destination);
  }

  private playPcmChunk(pcmBase64: string, sampleRate: number): void {
    if (typeof window === 'undefined') return;
    try {
      if (!this.playbackCtx) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        this.playbackCtx = new AudioCtx();
      }
      const ctx = this.playbackCtx;
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }

      const floats = base64ToFloat32Pcm16(pcmBase64);
      const rms = computeRms(floats);
      this.callbacks.onAudioLevelChange(Math.max(0.2, rms));

      const audioBuffer = ctx.createBuffer(1, floats.length, sampleRate);
      audioBuffer.getChannelData(0).set(floats);

      const src = ctx.createBufferSource();
      src.buffer = audioBuffer;
      src.connect(ctx.destination);

      const startAt = Math.max(ctx.currentTime, this.nextPlaybackTime);
      src.start(startAt);
      this.nextPlaybackTime = startAt + audioBuffer.duration;

      this.activePlaybackNodes.add(src);
      src.onended = () => {
        this.activePlaybackNodes.delete(src);
      };
    } catch {
      // Ignore audio decode hiccups
    }
  }

  private stopAllPlayback(): void {
    for (const node of this.activePlaybackNodes) {
      try {
        node.stop();
        node.disconnect();
      } catch {
        // already stopped
      }
    }
    this.activePlaybackNodes.clear();
    if (this.playbackCtx) {
      this.nextPlaybackTime = this.playbackCtx.currentTime;
    }
  }

  private touchActivity(): void {
    this.lastActivityMs = Date.now();
    this.callbacks.onIdleWarning(null);
  }

  private startCountdownTicker(): void {
    if (this.countdownTimer) clearInterval(this.countdownTimer);
    this.countdownTimer = setInterval(() => {
      if (!this.active) return;
      const elapsedSec = Math.floor((Date.now() - this.lastActivityMs) / 1000);
      const remaining = Math.max(0, this.idleTimeoutSeconds - elapsedSec);
      this.callbacks.onIdleCountdownChange(remaining);
    }, 1000);
  }

  private cleanup(closeWs: boolean): void {
    this.active = false;
    this.clearMockTimers();
    if (this.mockWaveTimer) {
      clearInterval(this.mockWaveTimer);
      this.mockWaveTimer = null;
    }
    if (this.countdownTimer) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
    this.stopAllPlayback();

    if (this.processorNode) {
      try {
        this.processorNode.disconnect();
      } catch {
        // ignore
      }
      this.processorNode = null;
    }
    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // ignore
      }
      this.sourceNode = null;
    }
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        track.stop();
      }
      this.mediaStream = null;
    }
    if (this.captureCtx) {
      void this.captureCtx.close().catch(() => {});
      this.captureCtx = null;
    }
    if (this.playbackCtx) {
      void this.playbackCtx.close().catch(() => {});
      this.playbackCtx = null;
    }
    if (closeWs && this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
    }
    this.ws = null;

    this.callbacks.onSessionActiveChange(false);
    this.callbacks.onAvatarStateChange('idle');
    this.callbacks.onAudioLevelChange(0.1);
    this.callbacks.onStatusChange(this.mockMode ? 'mock' : 'disconnected');
  }

  // --- Graceful Mock-Mode Simulation ----------------------------------------

  private scheduleMock(fn: () => void, ms: number): void {
    const t = setTimeout(() => {
      this.mockTimers.delete(t);
      if (this.active) fn();
    }, ms);
    this.mockTimers.add(t);
  }

  private clearMockTimers(): void {
    for (const t of this.mockTimers) {
      clearTimeout(t);
    }
    this.mockTimers.clear();
  }

  private startMockSession(): void {
    this.active = true;
    this.lastActivityMs = Date.now();
    this.mockTurnCount += 1;
    this.callbacks.onStatusChange('mock');
    this.callbacks.onSessionActiveChange(true);
    this.callbacks.onAvatarStateChange('listening');
    this.callbacks.onIdleCountdownChange(VOICE_IDLE_TIMEOUT_DEFAULT_SECONDS);
    this.startCountdownTicker();

    this.mockWaveTimer = setInterval(() => {
      if (!this.active || this.muted) return;
      this.callbacks.onAudioLevelChange(0.24 + Math.random() * 0.66);
    }, 150);

    const turnId = `mock-turn-${Date.now()}`;
    const isApprovalDemo = this.mockTurnCount % 2 === 0;

    this.scheduleMock(() => {
      this.callbacks.onTranscriptUpdate((prev) => [
        ...prev,
        {
          id: `${turnId}-u`,
          speaker: 'user',
          text: isApprovalDemo
            ? 'Go ahead and restart immich-server on PigeonCoop.'
            : 'Give me a quick check on PigeonCoop.',
          timestamp: formatClock(),
          final: true,
        },
      ]);
      this.callbacks.onAvatarStateChange('thinking');
      this.callbacks.onToolProgress({
        type: 'hermes.tool.progress',
        tool_call_id: `tc-${turnId}`,
        tool_name: isApprovalDemo ? 'pigeoncoop.restart_container' : 'pigeoncoop.get_health',
        server: 'mcp-pigeoncoop',
        status: 'running',
        summary: isApprovalDemo
          ? 'Queueing restart for immich-server'
          : 'Checking PigeonCoop container health',
        started_at: new Date().toISOString(),
      });
    }, 900);

    this.scheduleMock(() => {
      if (isApprovalDemo) {
        const now = new Date();
        const approval: ApprovalRequest = {
          id: `apr-mock-${Date.now().toString().slice(-4)}`,
          tool_call_id: `tc-${turnId}`,
          server: 'mcp-pigeoncoop',
          tool_name: 'pigeoncoop.restart_container',
          original_args: { container: 'immich-server', reason: 'Requested via Live Voice' },
          summary: 'Restart Docker container "immich-server" on PigeonCoop',
          risk_level: 'high',
          status: 'pending',
          requested_by: 'matt@tailnet',
          channel: 'voice',
          created_at: now.toISOString(),
          expires_at: new Date(now.getTime() + 600_000).toISOString(),
        };
        this.callbacks.onToolProgress({
          type: 'hermes.tool.progress',
          tool_call_id: `tc-${turnId}`,
          tool_name: 'pigeoncoop.restart_container',
          server: 'mcp-pigeoncoop',
          status: 'awaiting_approval',
          summary: 'Restart immich-server — awaiting human approval',
          approval_id: approval.id,
          started_at: now.toISOString(),
        });
        this.callbacks.onApprovalRequired(approval);
        this.callbacks.onAvatarStateChange('awaiting_approval');
        this.callbacks.onTranscriptUpdate((prev) => [
          ...prev,
          {
            id: `${turnId}-a`,
            speaker: 'assistant',
            text: 'I have queued the immich-server restart on your screen for approval, Matt. Tap approve on the Command Deck whenever you are ready.',
            timestamp: formatClock(),
            final: true,
          },
        ]);
      } else {
        this.callbacks.onToolProgress({
          type: 'hermes.tool.progress',
          tool_call_id: `tc-${turnId}`,
          tool_name: 'pigeoncoop.get_health',
          server: 'mcp-pigeoncoop',
          status: 'completed',
          summary: '14 containers running, 1 unhealthy (immich-server)',
          started_at: new Date().toISOString(),
          completed_at: new Date().toISOString(),
        });
        this.callbacks.onAvatarStateChange('speaking');
        this.callbacks.onTranscriptUpdate((prev) => [
          ...prev,
          {
            id: `${turnId}-a`,
            speaker: 'assistant',
            text: 'The coop is mostly nominal: fourteen containers up, though immich-server is marked unhealthy. Shall I queue a restart?',
            timestamp: formatClock(),
            final: true,
          },
        ]);
        this.scheduleMock(() => {
          this.callbacks.onAvatarStateChange('listening');
        }, 2600);
      }
    }, 1800);
  }
}

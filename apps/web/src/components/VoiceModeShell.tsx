'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  Hand,
  Lock,
  Mic,
  MicOff,
  PhoneOff,
  ShieldAlert,
  Volume2,
  Wrench,
} from 'lucide-react';
import {
  AVATAR_STATES,
  VOICE_IDLE_TIMEOUT_DEFAULT_SECONDS,
  VOICE_WS_PATH,
  type ApprovalRequest,
  type AvatarState,
  type HermesToolProgressEvent,
  type VoiceTranscriptEntry,
} from '@/lib/contracts';
import type { VoiceIdleWarning } from '@/lib/voice-client';
import { CrumbsAvatar } from './CrumbsAvatar';

export interface VoiceModeShellProps {
  /** Controlled state override for WebSocket integration (`hermes-live-voice`). */
  externalState?: AvatarState;
  externalAudioLevel?: number;
  externalTranscript?: VoiceTranscriptEntry[];
  connectionStatus?: 'disconnected' | 'connecting' | 'connected' | 'mock';
  idleSecondsRemaining?: number;
  sessionActive?: boolean;
  idleWarning?: VoiceIdleWarning | null;
  activeToolProgress?: HermesToolProgressEvent | null;
  pendingApproval?: ApprovalRequest | null;
  errorMessage?: string | null;
  onStartSession?: () => void;
  onEndSession?: () => void;
  onBargeIn?: () => void;
  onToggleMute?: (muted: boolean) => void;
}

const INITIAL_MOCK_TRANSCRIPT: VoiceTranscriptEntry[] = [
  {
    id: 'vt-1',
    speaker: 'assistant',
    text: 'Good morning, Matt. Tap the mic below to start a live voice session whenever you’re ready.',
    timestamp: '07:31',
    final: true,
  },
];

export function VoiceModeShell({
  externalState,
  externalAudioLevel,
  externalTranscript,
  connectionStatus,
  idleSecondsRemaining,
  sessionActive: controlledSessionActive,
  idleWarning,
  activeToolProgress,
  pendingApproval,
  errorMessage,
  onStartSession,
  onEndSession,
  onBargeIn,
  onToggleMute,
}: VoiceModeShellProps) {
  const isMock = process.env.NEXT_PUBLIC_MOCK_MODE === 'true';

  // Local fallback state when rendered standalone without a live controller
  const [localState, setLocalState] = useState<AvatarState>('idle');
  const [localAudioLevel, setLocalAudioLevel] = useState(0.45);
  const [muted, setMuted] = useState(false);
  const [localSessionActive, setLocalSessionActive] = useState(false);
  const [transcript, setTranscript] = useState<VoiceTranscriptEntry[]>(
    INITIAL_MOCK_TRANSCRIPT,
  );

  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  const sessionActive = controlledSessionActive ?? localSessionActive;
  const activeState = externalState ?? localState;
  const activeAudioLevel = externalAudioLevel ?? localAudioLevel;
  const activeTranscript = externalTranscript ?? transcript;
  const statusLabel =
    connectionStatus ?? (isMock ? 'mock' : sessionActive ? 'connected' : 'disconnected');
  const idleCountdown = idleSecondsRemaining ?? VOICE_IDLE_TIMEOUT_DEFAULT_SECONDS;

  // Auto-scroll live transcript to latest entry
  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeTranscript]);

  // Subtle simulated waveform animation when previewing standalone without externalAudioLevel
  useEffect(() => {
    if (externalAudioLevel !== undefined) return;
    if (activeState !== 'listening' && activeState !== 'speaking') return;

    const id = setInterval(() => {
      setLocalAudioLevel(0.28 + Math.random() * 0.62);
    }, 160);
    return () => clearInterval(id);
  }, [activeState, externalAudioLevel]);

  const handleToggleSession = () => {
    if (sessionActive) {
      if (controlledSessionActive === undefined) {
        setLocalSessionActive(false);
        setLocalState('idle');
      }
      onEndSession?.();
    } else {
      if (controlledSessionActive === undefined) {
        setLocalSessionActive(true);
        setLocalState('listening');
      }
      onStartSession?.();
    }
  };

  const handleInterrupt = () => {
    if (onBargeIn) {
      onBargeIn();
      return;
    }
    setLocalState('listening');
    setTranscript((prev) => [
      ...prev,
      {
        id: `vt-${Date.now()}`,
        speaker: 'user',
        text: '[Interrupted — listening for your next instruction]',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        final: true,
      },
    ]);
  };

  const handleMuteToggle = () => {
    const next = !muted;
    setMuted(next);
    if (controlledSessionActive === undefined) {
      if (next && localState === 'listening') {
        setLocalState('idle');
      } else if (!next && sessionActive) {
        setLocalState('listening');
      }
    }
    onToggleMute?.(next);
  };

  return (
    <div className="relative flex min-h-[100dvh] flex-col justify-between overflow-hidden bg-[#0B0D12] px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-4 text-[#E6EBF5] sm:px-6">
      {/* Ambient radial lighting */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/3 h-[380px] w-[380px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-gradient-to-tr from-[#10B981]/12 via-[#8B5CF6]/12 to-[#D9A441]/12 blur-3xl"
      />

      {/* Top Bar */}
      <header className="relative z-10 mx-auto flex w-full max-w-2xl items-center justify-between gap-3">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#11151E]/90 px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-[#D9A441]/40 hover:text-[#F5D076]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Command Deck
        </Link>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#10B981]/30 bg-[#10B981]/10 px-2.5 py-1 text-[11px] font-medium text-[#6EE7B7]">
            <Lock className="h-3 w-3" />
            Tailscale Private
          </span>
          <span className="rounded-full border border-white/10 bg-[#11151E] px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-slate-300">
            {statusLabel} · {VOICE_WS_PATH}
          </span>
        </div>
      </header>

      {/* Center Stage: Large Mr. Crumbs Avatar + Alerts + Live Transcript */}
      <main className="relative z-10 mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center py-6 text-center">
        {/* Idle Timeout Warning Banner */}
        {idleWarning && (
          <div
            role="status"
            className="mb-4 flex w-full items-center justify-between gap-3 rounded-xl border border-[#D9A441]/45 bg-[#D9A441]/15 px-3.5 py-2.5 text-left text-xs text-[#F5D076]"
          >
            <span className="inline-flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{idleWarning.message}</span>
            </span>
            <button
              type="button"
              onClick={handleInterrupt}
              className="shrink-0 rounded-lg border border-[#D9A441]/50 bg-[#D9A441]/20 px-2.5 py-1 font-medium text-[#F5D076] hover:bg-[#D9A441]/30"
            >
              Keep Alive
            </button>
          </div>
        )}

        {/* Error Banner */}
        {errorMessage && (
          <div
            role="alert"
            className="mb-4 flex w-full items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3.5 py-2.5 text-left text-xs text-rose-200"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
            <span>{errorMessage}</span>
          </div>
        )}

        <CrumbsAvatar
          state={activeState}
          audioLevel={activeAudioLevel}
          size="xl"
          showStatusBadge
        />

        <p className="mt-4 font-mono text-[11px] text-slate-500">
          Idle auto-timeout: {idleCountdown}s · Spoken responses kept to 1–3 crisp sentences
        </p>

        {/* Active Tool Progress Pill */}
        {activeToolProgress && (
          <div className="mt-3 inline-flex items-center gap-2 rounded-full border border-white/10 bg-[#11151E]/90 px-3 py-1 text-[11px] text-slate-300">
            <Wrench className="h-3 w-3 text-[#D9A441]" />
            <span className="font-mono text-slate-400">{activeToolProgress.tool_name}</span>
            <span className="text-slate-500">·</span>
            <span>{activeToolProgress.summary}</span>
          </div>
        )}

        {/* Approval Handoff Card */}
        {pendingApproval && (
          <div className="mt-3 flex w-full items-center justify-between gap-3 rounded-xl border border-amber-400/40 bg-amber-500/10 px-3.5 py-2.5 text-left text-xs text-amber-100">
            <div className="flex items-start gap-2">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <div>
                <p className="font-semibold text-amber-200">Approval Queued on Screen</p>
                <p className="text-amber-100/80">{pendingApproval.summary}</p>
              </div>
            </div>
            <Link
              href="/"
              className="shrink-0 rounded-lg border border-amber-400/45 bg-amber-400/20 px-2.5 py-1 font-medium text-amber-100 hover:bg-amber-400/30"
            >
              Review
            </Link>
          </div>
        )}

        {/* Transcript Card */}
        <div className="mt-5 w-full rounded-2xl border border-white/[0.08] bg-[#11151E]/85 p-4 text-left shadow-panel backdrop-blur-sm">
          <div className="mb-2 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <Volume2 className="h-3 w-3 text-[#D9A441]" />
              Live Transcript
            </span>
            <span className="font-mono">{activeState}</span>
          </div>
          <div className="max-h-40 space-y-2 overflow-y-auto text-sm leading-relaxed">
            {activeTranscript.map((line) => (
              <p
                key={line.id}
                className={
                  line.speaker === 'assistant' ? 'text-slate-200' : 'text-[#F5D076]'
                }
              >
                <span className="mr-2 font-mono text-[11px] text-slate-500">
                  {line.speaker === 'assistant' ? 'Crumbs' : 'Matt'}
                </span>
                {line.text}
                {!line.final && (
                  <span className="ml-1 inline-block h-3 w-1 animate-pulse bg-[#D9A441]/70 align-middle" />
                )}
              </p>
            ))}
            <div ref={transcriptEndRef} />
          </div>
        </div>

        {/* State Inspection Pills (only shown in standalone / mock preview) */}
        {externalState === undefined && (
          <div className="mt-4 flex flex-wrap items-center justify-center gap-1.5">
            {AVATAR_STATES.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setLocalState(st)}
                className={`rounded-full border px-2.5 py-1 font-mono text-[10px] transition-colors ${
                  activeState === st
                    ? 'border-[#D9A441]/50 bg-[#D9A441]/15 text-[#F5D076]'
                    : 'border-white/[0.07] bg-[#11151E] text-slate-400 hover:text-slate-200'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        )}
      </main>

      {/* Bottom Primary Voice Controls */}
      <footer className="relative z-10 mx-auto flex w-full max-w-md items-center justify-center gap-4 pt-2">
        <button
          type="button"
          onClick={handleMuteToggle}
          disabled={!sessionActive}
          aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
          className={`flex h-12 w-12 items-center justify-center rounded-full border transition-colors disabled:opacity-40 ${
            muted
              ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
              : 'border-white/10 bg-[#171C28] text-slate-200 hover:border-white/25'
          }`}
        >
          {muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
        </button>

        {/* Tap-to-Interrupt / Barge-In */}
        <button
          type="button"
          onClick={handleInterrupt}
          disabled={!sessionActive}
          className="inline-flex h-14 items-center gap-2 rounded-full border border-[#D9A441]/45 bg-[#D9A441] px-6 text-sm font-semibold text-[#0B0D12] shadow-brass transition-colors hover:bg-[#EBC674] disabled:opacity-45"
        >
          <Hand className="h-4 w-4" />
          Tap to Interrupt
        </button>

        <button
          type="button"
          onClick={handleToggleSession}
          aria-label={sessionActive ? 'End voice session' : 'Start voice session'}
          className={`flex h-12 w-12 items-center justify-center rounded-full border transition-colors ${
            sessionActive
              ? 'border-rose-500/50 bg-rose-500/20 text-rose-300 hover:bg-rose-500/30'
              : 'border-[#10B981]/45 bg-[#10B981]/15 text-[#6EE7B7] hover:bg-[#10B981]/25'
          }`}
        >
          {sessionActive ? <PhoneOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
        </button>
      </footer>
    </div>
  );
}

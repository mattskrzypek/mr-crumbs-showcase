'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  Hand,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  PhoneOff,
  Send,
  Server,
  ShieldAlert,
  Volume2,
  Wrench,
  X,
} from 'lucide-react';
import {
  VOICE_IDLE_TIMEOUT_DEFAULT_SECONDS,
  type ApprovalRequest,
  type AvatarState,
  type HermesToolProgressEvent,
  type PigeonCoopHealthSnapshot,
  type RiskLevel,
  type VoiceTranscriptEntry,
} from '@/lib/contracts';
import {
  VoiceSessionClient,
  type VoiceConnectionStatus,
  type VoiceIdleWarning,
} from '@/lib/voice-client';
import { CrumbsAvatar } from './CrumbsAvatar';

interface FeedItem {
  id: string;
  speaker: 'user' | 'assistant';
  text: string;
  timestamp: string;
  final: boolean;
  source: 'voice' | 'chat';
  tools?: HermesToolProgressEvent[];
}

interface ClockDisplay {
  time: string;
  date: string;
}

const RISK_BADGE_STYLES: Record<RiskLevel, string> = {
  low: 'border-[#10B981]/35 bg-[#10B981]/12 text-[#6EE7B7]',
  medium: 'border-[#D9A441]/40 bg-[#D9A441]/15 text-[#F5D076]',
  high: 'border-amber-500/45 bg-amber-500/15 text-amber-300',
  critical: 'border-rose-500/50 bg-rose-500/20 text-rose-200',
};

function formatShortTime(date: Date = new Date()): string {
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatClockDisplay(date: Date = new Date()): ClockDisplay {
  return {
    time: date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    date: date.toLocaleDateString([], {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    }),
  };
}

export function WidgetDeck() {
  const isMock = process.env.NEXT_PUBLIC_MOCK_MODE === 'true';

  // Transparent outer-canvas mode (?transparent=1 for frameless Electron widget)
  const [isTransparent, setIsTransparent] = useState(false);

  // Live local clock (client-only initialization to avoid SSR hydration mismatch)
  const [clock, setClock] = useState<ClockDisplay>({ time: '--:--', date: '' });

  // PigeonCoop health pill state
  const [coopHealth, setCoopHealth] = useState<PigeonCoopHealthSnapshot | null>(null);
  const [coopStatus, setCoopStatus] = useState<'loading' | 'ok' | 'error'>('loading');

  // Voice session state
  const [voiceAvatarState, setVoiceAvatarState] = useState<AvatarState>('idle');
  const [audioLevel, setAudioLevel] = useState(0.15);
  const [connectionStatus, setConnectionStatus] = useState<VoiceConnectionStatus>(
    isMock ? 'mock' : 'disconnected',
  );
  const [sessionActive, setSessionActive] = useState(false);
  const [muted, setMuted] = useState(false);
  const [idleSecondsRemaining, setIdleSecondsRemaining] = useState<number>(
    VOICE_IDLE_TIMEOUT_DEFAULT_SECONDS,
  );
  const [idleWarning, setIdleWarning] = useState<VoiceIdleWarning | null>(null);
  const [voiceToolProgress, setVoiceToolProgress] =
    useState<HermesToolProgressEvent | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  // Approvals state (polled every 10s + merged with live voice approval events)
  const [pendingApprovals, setPendingApprovals] = useState<ApprovalRequest[]>([]);
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [approvalFeedback, setApprovalFeedback] = useState<string | null>(null);

  // Unified conversation feed (voice transcripts + quick text chat)
  const [feed, setFeed] = useState<FeedItem[]>([
    {
      id: 'widget-welcome',
      speaker: 'assistant',
      text: 'At the ready, Matt. Click my portrait to talk, or type a quick request below.',
      timestamp: '--:--',
      final: true,
      source: 'chat',
    },
  ]);

  // Quick Ask chat state
  const [chatInput, setChatInput] = useState('');
  const [isChatStreaming, setIsChatStreaming] = useState(false);
  const [chatToolProgress, setChatToolProgress] =
    useState<HermesToolProgressEvent | null>(null);

  const clientRef = useRef<VoiceSessionClient | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);

  // --- Transparent outer-canvas detection (?transparent=1) ---
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const transparent =
      params.get('transparent') === '1' || params.get('transparent') === 'true';
    setIsTransparent(transparent);
    if (transparent) {
      document.documentElement.classList.add('widget-transparent');
      document.body.classList.add('widget-transparent');
    } else {
      document.documentElement.classList.remove('widget-transparent');
      document.body.classList.remove('widget-transparent');
    }
    return () => {
      document.documentElement.classList.remove('widget-transparent');
      document.body.classList.remove('widget-transparent');
    };
  }, []);

  // --- Clock ticker (every 30s) ---
  useEffect(() => {
    const updateClock = () => setClock(formatClockDisplay(new Date()));
    updateClock();
    const id = setInterval(updateClock, 30_000);
    return () => clearInterval(id);
  }, []);

  // --- Poll PigeonCoop health (every 30s) ---
  const fetchCoopHealth = useCallback(async () => {
    try {
      const res = await fetch('/api/pigeoncoop/health', { cache: 'no-store' });
      if (!res.ok) {
        setCoopStatus('error');
        return;
      }
      const data = (await res.json()) as PigeonCoopHealthSnapshot;
      if (data && data.metrics) {
        setCoopHealth(data);
        setCoopStatus('ok');
      } else {
        setCoopStatus('error');
      }
    } catch {
      setCoopStatus('error');
    }
  }, []);

  useEffect(() => {
    void fetchCoopHealth();
    const id = setInterval(() => {
      void fetchCoopHealth();
    }, 30_000);
    return () => clearInterval(id);
  }, [fetchCoopHealth]);

  // --- Poll pending approvals (every 10s) ---
  const fetchPendingApprovals = useCallback(async () => {
    try {
      const res = await fetch('/api/approvals?status=pending', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as { approvals?: ApprovalRequest[] };
      const list = Array.isArray(data.approvals) ? data.approvals : [];
      setPendingApprovals(list.filter((a) => a.status === 'pending'));
    } catch {
      // Keep last known approvals on transient network hiccup
    }
  }, []);

  useEffect(() => {
    void fetchPendingApprovals();
    const id = setInterval(() => {
      void fetchPendingApprovals();
    }, 10_000);
    return () => clearInterval(id);
  }, [fetchPendingApprovals]);

  // --- Wire VoiceSessionClient ---
  useEffect(() => {
    const client = new VoiceSessionClient(
      {
        onStatusChange: setConnectionStatus,
        onAvatarStateChange: setVoiceAvatarState,
        onAudioLevelChange: setAudioLevel,
        onTranscriptUpdate: (updater) => {
          setFeed((prev) => {
            const voiceOnly: VoiceTranscriptEntry[] = prev
              .filter((item) => item.source === 'voice')
              .map(({ id, speaker, text, timestamp, final }) => ({
                id,
                speaker,
                text,
                timestamp,
                final,
              }));
            const nextVoice = updater(voiceOnly);
            const nextVoiceById = new Map(nextVoice.map((v) => [v.id, v]));
            const seen = new Set<string>();

            const merged: FeedItem[] = [];
            for (const item of prev) {
              if (item.source !== 'voice') {
                merged.push(item);
                continue;
              }
              const updated = nextVoiceById.get(item.id);
              if (updated) {
                seen.add(item.id);
                merged.push({ ...updated, source: 'voice' });
              }
            }
            for (const entry of nextVoice) {
              if (!seen.has(entry.id)) {
                merged.push({ ...entry, source: 'voice' });
              }
            }
            return merged;
          });
        },
        onToolProgress: setVoiceToolProgress,
        onApprovalRequired: (approval) => {
          if (!approval) return;
          setPendingApprovals((prev) => {
            if (prev.some((a) => a.id === approval.id)) return prev;
            return [approval, ...prev];
          });
          void fetchPendingApprovals();
        },
        onIdleCountdownChange: setIdleSecondsRemaining,
        onIdleWarning: setIdleWarning,
        onError: setVoiceError,
        onSessionActiveChange: (active) => {
          setSessionActive(active);
          if (!active) {
            setMuted(false);
            setVoiceToolProgress(null);
          }
        },
      },
      isMock,
    );
    clientRef.current = client;

    return () => {
      client.dispose();
      clientRef.current = null;
    };
  }, [isMock, fetchPendingApprovals]);

  // Auto-scroll conversation feed
  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [feed, isChatStreaming]);

  // --- Voice controls ---
  const handleStartSession = useCallback(() => {
    setVoiceError(null);
    void clientRef.current?.start();
  }, []);

  const handleEndSession = useCallback(() => {
    clientRef.current?.end('user_hangup');
  }, []);

  const handleBargeIn = useCallback(() => {
    clientRef.current?.bargeIn('manual_interrupt');
  }, []);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      clientRef.current?.setMuted(next);
      return next;
    });
  }, []);

  // --- Inline Approval Decision ---
  const handleApprovalDecision = useCallback(
    async (approvalId: string, action: 'approve' | 'reject') => {
      if (decidingId) return;
      setDecidingId(approvalId);
      setApprovalFeedback(null);
      try {
        const res = await fetch(
          `/api/approvals/${encodeURIComponent(approvalId)}/${action}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(
              action === 'approve'
                ? { note: 'Approved from Mr. Crumbs Desktop Widget' }
                : { reason: 'Rejected from Mr. Crumbs Desktop Widget' },
            ),
          },
        );
        if (!res.ok) {
          setApprovalFeedback(`Could not ${action} request (${res.status}).`);
          return;
        }
        setPendingApprovals((prev) => prev.filter((a) => a.id !== approvalId));
        void fetchPendingApprovals();
      } catch {
        setApprovalFeedback(`Network error while trying to ${action} request.`);
      } finally {
        setDecidingId(null);
      }
    },
    [decidingId, fetchPendingApprovals],
  );

  // --- Quick Ask SSE Chat ---
  const handleSendChat = useCallback(async () => {
    const content = chatInput.trim();
    if (!content || isChatStreaming) return;

    setChatInput('');
    const nowTime = formatShortTime();
    const userId = `chat-u-${Date.now()}`;
    const assistantId = `chat-a-${Date.now() + 1}`;

    const historyMessages = feed
      .filter((m) => m.id !== 'widget-welcome' && m.text.trim().length > 0)
      .slice(-10)
      .map((m) => ({
        role: m.speaker === 'user' ? ('user' as const) : ('assistant' as const),
        content: m.text,
      }));

    setFeed((prev) => [
      ...prev,
      {
        id: userId,
        speaker: 'user',
        text: content,
        timestamp: nowTime,
        final: true,
        source: 'chat',
      },
      {
        id: assistantId,
        speaker: 'assistant',
        text: '',
        timestamp: nowTime,
        final: false,
        source: 'chat',
        tools: [],
      },
    ]);
    setIsChatStreaming(true);
    setChatToolProgress(null);

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [...historyMessages, { role: 'user', content }],
          stream: true,
          channel: 'chat',
        }),
      });

      if (!res.ok || !res.body) {
        throw new Error(`Chat request failed (${res.status})`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split('\n\n');
        buffer = frames.pop() ?? '';

        for (const frame of frames) {
          const lines = frame.split('\n');
          let currentEvent = 'message';
          let dataLine = '';
          for (const line of lines) {
            if (line.startsWith('event:')) {
              currentEvent = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLine += line.slice(5).trim();
            }
          }

          if (!dataLine || dataLine === '[DONE]') continue;

          if (currentEvent === 'hermes.tool.progress') {
            try {
              const evt = JSON.parse(dataLine) as HermesToolProgressEvent;
              setChatToolProgress(evt);
              setFeed((prev) =>
                prev.map((m) => {
                  if (m.id !== assistantId) return m;
                  const tools = m.tools ?? [];
                  const idx = tools.findIndex((t) => t.tool_call_id === evt.tool_call_id);
                  const nextTools =
                    idx >= 0
                      ? tools.map((t, i) => (i === idx ? evt : t))
                      : [...tools, evt];
                  return { ...m, tools: nextTools };
                }),
              );
              if (evt.status === 'awaiting_approval') {
                void fetchPendingApprovals();
              }
            } catch {
              // Ignore malformed progress event
            }
          } else {
            try {
              const chunk = JSON.parse(dataLine) as {
                choices?: Array<{ delta?: { content?: string | null } }>;
              };
              const delta = chunk.choices?.[0]?.delta?.content;
              if (delta) {
                setFeed((prev) =>
                  prev.map((m) =>
                    m.id === assistantId ? { ...m, text: m.text + delta } : m,
                  ),
                );
              }
            } catch {
              // Ignore non-JSON data line
            }
          }
        }
      }

      setFeed((prev) =>
        prev.map((m) => (m.id === assistantId ? { ...m, final: true } : m)),
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to reach Mr. Crumbs backend.';
      setFeed((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? {
                ...m,
                text: `A brief hiccup on the line: ${msg}`,
                final: true,
              }
            : m,
        ),
      );
    } finally {
      setIsChatStreaming(false);
      setChatToolProgress(null);
      void fetchPendingApprovals();
    }
  }, [chatInput, isChatStreaming, feed, fetchPendingApprovals]);

  // --- Derive effective 5-state AvatarState ---
  const hasPendingApprovals = pendingApprovals.length > 0;
  const effectiveAvatarState: AvatarState = (() => {
    if (sessionActive) {
      if (voiceAvatarState === 'speaking') return 'speaking';
      if (hasPendingApprovals) return 'awaiting_approval';
      return voiceAvatarState;
    }
    if (hasPendingApprovals || chatToolProgress?.status === 'awaiting_approval') {
      return 'awaiting_approval';
    }
    if (isChatStreaming) return 'thinking';
    return 'idle';
  })();

  const activeTool = voiceToolProgress ?? chatToolProgress;
  const topApproval = pendingApprovals[0] ?? null;
  const isConnecting = connectionStatus === 'connecting';

  const handleAvatarClick = () => {
    if (!sessionActive) {
      handleStartSession();
    } else if (effectiveAvatarState === 'speaking') {
      handleBargeIn();
    }
  };

  return (
    <div
      className={`relative flex h-[100dvh] w-full flex-col overflow-hidden text-[#E6EBF5] ${
        isTransparent ? 'bg-transparent' : 'bg-[#0B0D12]'
      }`}
    >
      {/* Subtle ambient radial glow (omitted in transparent desktop widget mode) */}
      {!isTransparent && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-[28%] h-[340px] w-[340px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-gradient-to-tr from-[#10B981]/10 via-[#8B5CF6]/10 to-[#D9A441]/12 blur-3xl"
        />
      )}

      <div className="relative z-10 mx-auto flex h-full w-full max-w-lg flex-col gap-2.5 px-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] pt-3">
        {/* 1. Compact Header Strip */}
        <header
          className={`flex shrink-0 items-center justify-between gap-2 rounded-2xl border px-3 py-2 ${
            isTransparent
              ? 'widget-drag-region border-white/10 bg-[#0E121B]/95 shadow-2xl'
              : 'border-white/[0.07] bg-[#11151E]/90 shadow-panel backdrop-blur-md'
          }`}
        >
          <div className="min-w-0">
            <p className="font-mono text-sm font-semibold leading-tight tabular-nums text-slate-100">
              {clock.time}
            </p>
            <p className="truncate text-[11px] leading-tight text-slate-400">
              {clock.date || 'Mr. Crumbs'}
            </p>
          </div>

          <div className="widget-no-drag flex items-center gap-1.5">
            {/* PigeonCoop Status Pill */}
            <button
              type="button"
              onClick={() => void fetchCoopHealth()}
              title="Refresh PigeonCoop container health"
              className={`widget-no-drag inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10px] font-medium transition-colors ${
                coopStatus === 'error'
                  ? 'border-rose-500/35 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
                  : coopHealth && coopHealth.metrics.containers_unhealthy > 0
                    ? 'border-amber-500/40 bg-amber-500/12 text-amber-200 hover:bg-amber-500/20'
                    : coopStatus === 'ok'
                      ? 'border-[#10B981]/35 bg-[#10B981]/10 text-[#6EE7B7] hover:bg-[#10B981]/20'
                      : 'border-white/10 bg-[#171C28] text-slate-400'
              }`}
            >
              <Server className="h-3 w-3 shrink-0" />
              {coopStatus === 'loading' && <span>Coop…</span>}
              {coopStatus === 'error' && <span>Coop offline</span>}
              {coopStatus === 'ok' && coopHealth && (
                <span>
                  {coopHealth.metrics.containers_running}/{coopHealth.metrics.containers_total}
                  {coopHealth.metrics.containers_unhealthy > 0 && (
                    <span className="ml-1 text-amber-300">
                      · {coopHealth.metrics.containers_unhealthy} unhealthy
                    </span>
                  )}
                </span>
              )}
            </button>

            {/* Full Command Deck link */}
            {isTransparent ? (
              <a
                href="/"
                target="_blank"
                rel="noopener noreferrer"
                className="widget-no-drag inline-flex items-center gap-1 rounded-full border border-white/10 bg-[#171C28] px-2.5 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:border-[#D9A441]/45 hover:text-[#F5D076]"
                title="Open full Command Deck in browser"
              >
                <ArrowUpRight className="h-3 w-3" />
                <span>Deck</span>
              </a>
            ) : (
              <Link
                href="/"
                className="widget-no-drag inline-flex items-center gap-1 rounded-full border border-white/10 bg-[#171C28] px-2.5 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:border-[#D9A441]/45 hover:text-[#F5D076]"
                title="Open full Command Deck"
              >
                <ArrowUpRight className="h-3 w-3" />
                <span>Deck</span>
              </Link>
            )}

            {/* Close button (shown in frameless transparent Electron widget mode) */}
            {isTransparent && (
              <button
                type="button"
                onClick={() => window.close()}
                aria-label="Close widget"
                title="Close Mr. Crumbs widget"
                className="widget-no-drag inline-flex h-6 w-6 items-center justify-center rounded-full border border-white/10 bg-[#171C28] text-slate-400 transition-colors hover:border-rose-500/45 hover:bg-rose-500/15 hover:text-rose-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </header>

        {/* 2. Centerpiece Avatar & Live Voice Controls */}
        <section
          className={`flex shrink-0 flex-col items-center text-center ${
            isTransparent
              ? 'rounded-2xl border border-white/10 bg-[#0E121B]/95 px-3 py-3 shadow-2xl'
              : 'pt-1'
          }`}
        >
          {/* Idle Warning Banner */}
          {idleWarning && (
            <div
              role="status"
              className="mb-2 flex w-full items-center justify-between gap-2 rounded-xl border border-[#D9A441]/45 bg-[#D9A441]/15 px-3 py-1.5 text-left text-[11px] text-[#F5D076]"
            >
              <span className="inline-flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{idleWarning.message}</span>
              </span>
              <button
                type="button"
                onClick={handleBargeIn}
                className="shrink-0 rounded-lg border border-[#D9A441]/50 bg-[#D9A441]/20 px-2 py-0.5 font-medium text-[#F5D076] hover:bg-[#D9A441]/30"
              >
                Keep Alive
              </button>
            </div>
          )}

          {/* Voice Error Banner */}
          {voiceError && (
            <div
              role="alert"
              className="mb-2 flex w-full items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-left text-[11px] text-rose-200"
            >
              <span className="inline-flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                <span>{voiceError}</span>
              </span>
              <button
                type="button"
                onClick={() => setVoiceError(null)}
                aria-label="Dismiss error"
                className="rounded p-0.5 text-rose-300 hover:bg-rose-500/20"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Clickable Animated Mr. Crumbs Avatar */}
          <button
            type="button"
            onClick={handleAvatarClick}
            disabled={isConnecting}
            aria-label={
              sessionActive
                ? effectiveAvatarState === 'speaking'
                  ? 'Interrupt Mr. Crumbs'
                  : 'Live Voice session active'
                : 'Start Live Voice session with Mr. Crumbs'
            }
            className="group relative rounded-full p-1 transition-transform focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D9A441]/60 active:scale-[0.98]"
          >
            <CrumbsAvatar
              state={effectiveAvatarState}
              audioLevel={audioLevel}
              size={154}
              showStatusBadge
            />
          </button>

          {/* Active Tool Progress Pill */}
          {activeTool && (
            <div className="mt-2 inline-flex max-w-full items-center gap-1.5 rounded-full border border-white/10 bg-[#11151E]/90 px-2.5 py-1 text-[10px] text-slate-300">
              <Wrench className="h-3 w-3 shrink-0 text-[#D9A441]" />
              <span className="truncate font-mono text-slate-400">
                {activeTool.tool_name}
              </span>
              <span className="text-slate-600">·</span>
              <span className="truncate">{activeTool.summary}</span>
            </div>
          )}

          {/* Primary Voice Control Bar */}
          <div className="mt-2.5 flex flex-wrap items-center justify-center gap-2">
            {!sessionActive ? (
              <button
                type="button"
                onClick={handleStartSession}
                disabled={isConnecting}
                className="inline-flex h-10 items-center gap-2 rounded-full border border-[#D9A441]/55 bg-[#D9A441] px-5 text-xs font-semibold text-[#0B0D12] shadow-brass transition-colors hover:bg-[#EBC674] disabled:opacity-60"
              >
                {isConnecting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Connecting…
                  </>
                ) : (
                  <>
                    <Mic className="h-4 w-4" />
                    Talk to Mr. Crumbs
                  </>
                )}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleToggleMute}
                  aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium transition-colors ${
                    muted
                      ? 'border-rose-500/45 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25'
                      : 'border-white/10 bg-[#171C28] text-slate-200 hover:border-white/25'
                  }`}
                >
                  {muted ? (
                    <MicOff className="h-3.5 w-3.5" />
                  ) : (
                    <Mic className="h-3.5 w-3.5 text-[#34D399]" />
                  )}
                  <span>{muted ? 'Muted' : 'Mute'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleBargeIn}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[#D9A441]/50 bg-[#D9A441] px-4 text-xs font-semibold text-[#0B0D12] shadow-brass transition-colors hover:bg-[#EBC674]"
                >
                  <Hand className="h-3.5 w-3.5" />
                  <span>Interrupt</span>
                </button>

                <button
                  type="button"
                  onClick={handleEndSession}
                  aria-label="End voice session"
                  className="inline-flex h-9 items-center gap-1.5 rounded-full border border-rose-500/45 bg-rose-500/15 px-3.5 text-xs font-medium text-rose-200 transition-colors hover:bg-rose-500/25"
                >
                  <PhoneOff className="h-3.5 w-3.5" />
                  <span>End</span>
                </button>

                <span className="rounded-full border border-white/10 bg-[#11151E] px-2.5 py-1 font-mono text-[10px] tabular-nums text-slate-400">
                  {idleSecondsRemaining}s
                </span>
              </>
            )}
          </div>
        </section>

        {/* 3. Inline Approval Drawer (shown automatically when approvals are pending) */}
        {topApproval && (
          <section
            aria-label="Pending approval"
            className={`shrink-0 rounded-2xl border p-3 ${
              isTransparent
                ? 'border-[#F59E0B]/50 bg-[#0E121B]/95 shadow-2xl'
                : 'border-[#F59E0B]/45 bg-gradient-to-b from-[#D9A441]/14 to-[#11151E]/95 shadow-panel'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <ShieldAlert className="h-4 w-4 shrink-0 text-[#F59E0B]" />
                <span className="text-xs font-semibold text-[#FDE68A]">
                  Approval Required
                </span>
                {pendingApprovals.length > 1 && (
                  <span className="rounded-full bg-[#D9A441] px-1.5 py-0.5 font-mono text-[9px] font-bold text-[#0B0D12]">
                    +{pendingApprovals.length - 1}
                  </span>
                )}
              </div>
              <span
                className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wider ${
                  RISK_BADGE_STYLES[topApproval.risk_level]
                }`}
              >
                {topApproval.risk_level}
              </span>
            </div>

            <p className="mt-1.5 text-xs leading-snug text-slate-100">
              {topApproval.summary}
            </p>
            <p className="mt-1 truncate font-mono text-[10px] text-slate-400">
              {topApproval.server} · {topApproval.tool_name}
            </p>

            {approvalFeedback && (
              <p className="mt-1.5 text-[11px] text-rose-300">{approvalFeedback}</p>
            )}

            <div className="mt-2.5 flex items-center gap-2">
              <button
                type="button"
                disabled={decidingId === topApproval.id}
                onClick={() => void handleApprovalDecision(topApproval.id, 'approve')}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#D9A441] px-3 py-1.5 text-xs font-semibold text-[#0B0D12] transition-colors hover:bg-[#EBC674] disabled:opacity-50"
              >
                {decidingId === topApproval.id ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                Approve
              </button>
              <button
                type="button"
                disabled={decidingId === topApproval.id}
                onClick={() => void handleApprovalDecision(topApproval.id, 'reject')}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/12 px-3 py-1.5 text-xs font-medium text-rose-200 transition-colors hover:bg-rose-500/22 disabled:opacity-50"
              >
                <X className="h-3.5 w-3.5" />
                Reject
              </button>
            </div>
          </section>
        )}

        {/* 4. Compact Conversation Feed (Voice + Quick Chat) */}
        <section
          className={`flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border ${
            isTransparent
              ? 'border-white/10 bg-[#0E121B]/95 shadow-2xl'
              : 'border-white/[0.08] bg-[#11151E]/85 shadow-panel backdrop-blur-sm'
          }`}
        >
          <div className="flex shrink-0 items-center justify-between border-b border-white/[0.06] px-3 py-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              {sessionActive ? (
                <Volume2 className="h-3 w-3 text-[#34D399]" />
              ) : (
                <MessageSquare className="h-3 w-3 text-[#D9A441]" />
              )}
              <span>Companion Feed</span>
            </span>
            <span className="font-mono text-[10px] text-slate-400">
              {sessionActive ? `${connectionStatus} · live` : isMock ? 'mock' : 'ready'}
            </span>
          </div>

          <div className="flex-1 space-y-2 overflow-y-auto px-3 py-2.5 text-xs leading-relaxed">
            {feed.map((item) => (
              <div
                key={item.id}
                className={`flex flex-col ${
                  item.speaker === 'user' ? 'items-end' : 'items-start'
                }`}
              >
                <div
                  className={`max-w-[90%] rounded-xl px-3 py-2 ${
                    item.speaker === 'user'
                      ? 'border border-[#D9A441]/30 bg-[#1B2130] text-[#F8E2B0]'
                      : 'border border-white/[0.06] bg-[#171C28]/90 text-slate-200'
                  }`}
                >
                  {item.tools && item.tools.length > 0 && (
                    <div className="mb-1.5 space-y-1">
                      {item.tools.map((t) => (
                        <div
                          key={t.tool_call_id}
                          className="inline-flex max-w-full items-center gap-1 rounded-md border border-white/[0.08] bg-[#0B0D12]/60 px-2 py-0.5 font-mono text-[10px] text-slate-400"
                        >
                          <Wrench className="h-2.5 w-2.5 shrink-0 text-[#D9A441]" />
                          <span className="truncate">{t.summary || t.tool_name}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  <p className="whitespace-pre-wrap break-words">
                    {item.text || (
                      <span className="text-slate-400">Thinking…</span>
                    )}
                    {!item.final && (
                      <span className="ml-1 inline-block h-3 w-1 animate-pulse bg-[#D9A441]/80 align-middle" />
                    )}
                  </p>
                </div>
                <span className="mt-0.5 px-1 font-mono text-[9px] text-slate-500">
                  {item.speaker === 'user' ? 'Matt' : 'Crumbs'}
                  {item.source === 'voice' ? ' · voice' : ''}
                  {item.timestamp !== '--:--' ? ` · ${item.timestamp}` : ''}
                </span>
              </div>
            ))}
            <div ref={feedEndRef} />
          </div>
        </section>

        {/* 5. Bottom Quick Ask Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSendChat();
          }}
          className={`widget-no-drag flex shrink-0 items-center gap-2 rounded-2xl border p-1.5 focus-within:border-[#D9A441]/50 ${
            isTransparent
              ? 'border-white/10 bg-[#0E121B]/95 shadow-2xl'
              : 'border-white/[0.09] bg-[#11151E] shadow-panel'
          }`}
        >
          <input
            type="text"
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            placeholder="Ask Mr. Crumbs…"
            disabled={isChatStreaming}
            aria-label="Ask Mr. Crumbs"
            className="min-w-0 flex-1 bg-transparent px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={isChatStreaming || !chatInput.trim()}
            aria-label="Send message"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#D9A441] text-[#0B0D12] transition-colors hover:bg-[#EBC674] disabled:opacity-40"
          >
            {isChatStreaming ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
          </button>
        </form>
      </div>
    </div>
  );
}

'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Send, Sparkles, SlidersHorizontal } from 'lucide-react';
import {
  AVATAR_STATES,
  deriveAvatarState,
  type AvatarState,
  type HermesToolProgressEvent,
} from '@/lib/contracts';
import { CrumbsAvatar } from './CrumbsAvatar';
import { ToolProgressPill } from './ToolProgressPill';

interface UiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  tools?: HermesToolProgressEvent[];
  timestamp: string;
}

interface ChatViewProps {
  pendingApprovalsCount: number;
  isMockMode: boolean;
  onRefreshApprovals: () => void;
  onInspectApproval: (approvalId: string) => void;
}

const SUGGESTIONS = [
  'How is PigeonCoop looking right now?',
  'Restart immich-server to clear the thumbnail queue',
  'Draft an email update to ops@pigeoncoop.local',
];

export function ChatView({
  pendingApprovalsCount,
  isMockMode,
  onRefreshApprovals,
  onInspectApproval,
}: ChatViewProps) {
  const [messages, setMessages] = useState<UiChatMessage[]>([
    {
      id: 'welcome-1',
      role: 'assistant',
      content:
        'Good morning, Matt. The coop is humming along nicely — aside from `immich-server` nursing a stalled thumbnail worker. Ask me to check host metrics, triage your inbox, or queue a gated container restart.',
      timestamp: '07:30',
    },
  ]);
  const [input, setInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [activeTools, setActiveTools] = useState<HermesToolProgressEvent[]>([]);

  // Mock-mode subtle 5-state avatar preview override
  const [previewState, setPreviewState] = useState<AvatarState | null>(null);
  const [previewAudio, setPreviewAudio] = useState(0.55);

  const scrollEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isStreaming]);

  const derivedState = deriveAvatarState({
    pendingApprovalsCount,
    toolEvents: activeTools,
    isStreamingText: isStreaming,
    isRequestInFlight: isStreaming,
  });

  const effectiveAvatarState = previewState ?? derivedState;

  const sendMessage = async (textToSend?: string) => {
    const content = (textToSend ?? input).trim();
    if (!content || isStreaming) return;

    setPreviewState(null);
    setInput('');
    const nowTime = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });

    const userMsg: UiChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content,
      timestamp: nowTime,
    };
    const assistantId = `a-${Date.now() + 1}`;
    const assistantPlaceholder: UiChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      tools: [],
      timestamp: nowTime,
    };

    const nextHistory = [...messages, userMsg];
    setMessages([...nextHistory, assistantPlaceholder]);
    setIsStreaming(true);
    setActiveTools([]);

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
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
      let currentEventName = 'message';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split('\n\n');
        buffer = frames.pop() ?? '';

        for (const frame of frames) {
          const lines = frame.split('\n');
          currentEventName = 'message';
          let dataLine = '';
          for (const line of lines) {
            if (line.startsWith('event:')) {
              currentEventName = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLine += line.slice(5).trim();
            }
          }

          if (!dataLine || dataLine === '[DONE]') continue;

          if (currentEventName === 'hermes.tool.progress') {
            try {
              const evt = JSON.parse(dataLine) as HermesToolProgressEvent;
              setActiveTools((prev) => {
                const idx = prev.findIndex((t) => t.tool_call_id === evt.tool_call_id);
                if (idx >= 0) {
                  const copy = [...prev];
                  copy[idx] = evt;
                  return copy;
                }
                return [...prev, evt];
              });

              setMessages((prev) =>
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
                onRefreshApprovals();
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
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === assistantId ? { ...m, content: m.content + delta } : m,
                  ),
                );
              }
            } catch {
              // Ignore non-JSON data line
            }
          }
        }
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to reach Mr. Crumbs backend.';
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? {
                ...m,
                content: `A brief hiccup on the line: ${msg}. Verify Hermes or enable mock mode.`,
              }
            : m,
        ),
      );
    } finally {
      setIsStreaming(false);
      onRefreshApprovals();
    }
  };

  return (
    <div className="flex h-[calc(100vh-11.5rem)] min-h-[520px] flex-col gap-4 lg:h-[calc(100vh-8.5rem)]">
      {/* Top Butler Bar + Optional Mock State Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/[0.07] bg-[#11151E] px-4 py-3 shadow-panel">
        <div className="flex items-center gap-3.5">
          <CrumbsAvatar
            state={effectiveAvatarState}
            audioLevel={previewAudio}
            size="md"
          />
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-semibold text-slate-100">Mr. Crumbs</h1>
              <span className="rounded-full border border-[#D9A441]/30 bg-[#D9A441]/10 px-2 py-0.5 font-mono text-[10px] text-[#F5D076]">
                {effectiveAvatarState}
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Hermes SSE stream · Tool calls gated via Approval Gate
            </p>
          </div>
        </div>

        {isMockMode && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.06] bg-[#0B0D12]/80 px-2.5 py-1.5">
            <span className="inline-flex items-center gap-1 text-[10px] font-medium uppercase tracking-wider text-slate-400">
              <SlidersHorizontal className="h-3 w-3 text-[#D9A441]" />
              Preview State
            </span>
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => setPreviewState(null)}
                className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${
                  previewState === null
                    ? 'bg-[#D9A441]/20 text-[#F5D076]'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Auto
              </button>
              {AVATAR_STATES.map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setPreviewState(st)}
                  className={`rounded-md px-2 py-0.5 font-mono text-[10px] transition-colors ${
                    previewState === st
                      ? 'bg-[#171C28] text-[#34D399] ring-1 ring-[#34D399]/40'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
            {(previewState === 'listening' || previewState === 'speaking') && (
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={previewAudio}
                onChange={(e) => setPreviewAudio(Number(e.target.value))}
                aria-label="Simulated audio level"
                className="h-1 w-16 accent-[#34D399]"
              />
            )}
          </div>
        )}
      </div>

      {/* Message Stream */}
      <div className="flex-1 space-y-4 overflow-y-auto rounded-2xl border border-white/[0.07] bg-[#11151E]/85 p-4 sm:p-5">
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
          >
            <div
              className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-relaxed sm:max-w-[78%] ${
                msg.role === 'user'
                  ? 'border border-[#D9A441]/30 bg-[#1B2130] text-slate-100'
                  : 'border border-white/[0.07] bg-[#171C28] text-slate-200'
              }`}
            >
              {msg.tools && msg.tools.length > 0 && (
                <div className="mb-2.5 flex flex-col gap-1.5">
                  {msg.tools.map((t) => (
                    <ToolProgressPill
                      key={t.tool_call_id}
                      event={t}
                      onInspectApproval={onInspectApproval}
                    />
                  ))}
                </div>
              )}

              <div className="whitespace-pre-wrap">
                {msg.content || (
                  <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
                    <Sparkles className="h-3.5 w-3.5 text-[#D9A441]" />
                    Composing response…
                  </span>
                )}
              </div>
            </div>
            <span className="mt-1 px-1 font-mono text-[10px] text-slate-500">
              {msg.role === 'user' ? 'Matt' : 'Mr. Crumbs'} · {msg.timestamp}
            </span>
          </div>
        ))}
        <div ref={scrollEndRef} />
      </div>

      {/* Prompt Suggestions & Composer */}
      <div className="space-y-2">
        <div className="flex flex-wrap gap-1.5">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              disabled={isStreaming}
              onClick={() => sendMessage(s)}
              className="rounded-full border border-white/[0.08] bg-[#11151E] px-3 py-1 text-[11px] text-slate-300 transition-colors hover:border-[#D9A441]/40 hover:text-[#F5D076] disabled:opacity-50"
            >
              {s}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage();
          }}
          className="flex items-center gap-2 rounded-2xl border border-white/[0.09] bg-[#11151E] p-2 focus-within:border-[#D9A441]/45"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask Mr. Crumbs to check PigeonCoop, triage Gmail, or queue an action…"
            className="flex-1 bg-transparent px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={isStreaming || !input.trim()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#D9A441] px-4 py-2 text-xs font-semibold text-[#0B0D12] transition-colors hover:bg-[#EBC674] disabled:opacity-45"
          >
            <Send className="h-3.5 w-3.5" />
            Send
          </button>
        </form>
      </div>
    </div>
  );
}

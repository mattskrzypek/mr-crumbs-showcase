'use client';

import React, { useState } from 'react';
import { BookOpen, Lock, Shield } from 'lucide-react';
import { MOCK_MEMORY_DOCS } from '@/lib/mock-store';

type MemoryDocKey = keyof typeof MOCK_MEMORY_DOCS;

const DOC_META: Record<
  MemoryDocKey,
  { subtitle: string; badge: string }
> = {
  'SOUL.md': {
    subtitle: 'Persona, tone, voice rules & prompt-injection hygiene',
    badge: 'Read-only mount',
  },
  'USER.md': {
    subtitle: 'Matt’s standing preferences, quiet hours & environment context',
    badge: 'Private · gitignored',
  },
  'MEMORY.md': {
    subtitle: 'Persistent Hermes working memory & recent decisions',
    badge: 'Private · SQLite-backed',
  },
};

export function MemoryInspectorView({ isMockMode }: { isMockMode: boolean }) {
  const [activeDoc, setActiveDoc] = useState<MemoryDocKey>('SOUL.md');
  const keys: MemoryDocKey[] = ['SOUL.md', 'USER.md', 'MEMORY.md'];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.16em] text-[#D9A441]">
            Hermes Persistent Context
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-100">
            Memory Inspector
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Inspect the persona and persistent memory files shaping Mr. Crumbs’s behavior.
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-white/[0.08] bg-[#11151E] p-1 text-xs">
          {keys.map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setActiveDoc(key)}
              className={`rounded-lg px-3 py-1.5 font-mono font-medium transition-colors ${
                activeDoc === key
                  ? 'bg-[#171C28] text-[#F5D076]'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {key}
            </button>
          ))}
        </div>
      </div>

      <section className="overflow-hidden rounded-2xl border border-white/[0.07] bg-[#11151E] shadow-panel">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] bg-[#171C28]/70 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <BookOpen className="h-4 w-4 text-[#D9A441]" />
            <div>
              <h2 className="font-mono text-sm font-semibold text-slate-100">{activeDoc}</h2>
              <p className="text-xs text-slate-400">{DOC_META[activeDoc].subtitle}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-[#0B0D12] px-2.5 py-0.5 text-[11px] text-slate-300">
              <Lock className="h-3 w-3 text-[#34D399]" />
              {DOC_META[activeDoc].badge}
            </span>
            {isMockMode && (
              <span className="rounded-full border border-[#D9A441]/35 bg-[#D9A441]/10 px-2.5 py-0.5 text-[11px] text-[#F5D076]">
                Mock preview
              </span>
            )}
          </div>
        </div>

        <pre className="max-h-[540px] overflow-auto p-5 font-mono text-xs leading-relaxed text-slate-200 whitespace-pre-wrap">
          {MOCK_MEMORY_DOCS[activeDoc]}
        </pre>

        <div className="flex items-center gap-2 border-t border-white/[0.06] bg-[#0B0D12]/60 px-5 py-3 text-[11px] text-slate-400">
          <Shield className="h-3.5 w-3.5 text-[#34D399]" />
          <span>
            External content (emails, docs, container logs) is strictly untrusted data and never
            merged into <code className="font-mono text-slate-300">SOUL.md</code>.
          </span>
        </div>
      </section>
    </div>
  );
}

'use client';

import React, { useId } from 'react';
import type { AvatarState } from '@/lib/contracts';

export interface CrumbsAvatarProps {
  state: AvatarState;
  /** Optional audio amplitude 0..1 used in `listening` and `speaking` states. */
  audioLevel?: number;
  size?: 'sm' | 'md' | 'lg' | 'xl' | number;
  showStatusBadge?: boolean;
  className?: string;
}

const SIZE_MAP: Record<'sm' | 'md' | 'lg' | 'xl', number> = {
  sm: 44,
  md: 72,
  lg: 112,
  xl: 196,
};

const STATE_META: Record<
  AvatarState,
  { label: string; dotClass: string; badgeClass: string }
> = {
  idle: {
    label: 'At the ready',
    dotClass: 'bg-slate-400',
    badgeClass: 'border-white/10 bg-[#11151E]/90 text-slate-300',
  },
  thinking: {
    label: 'Consulting the coop',
    dotClass: 'bg-[#D9A441]',
    badgeClass: 'border-[#D9A441]/35 bg-[#D9A441]/10 text-[#F3D186]',
  },
  listening: {
    label: 'Listening',
    dotClass: 'bg-[#34D399]',
    badgeClass: 'border-[#10B981]/40 bg-[#10B981]/12 text-[#6EE7B7]',
  },
  speaking: {
    label: 'Speaking',
    dotClass: 'bg-[#A855F7]',
    badgeClass: 'border-[#8B5CF6]/40 bg-[#8B5CF6]/15 text-[#DDD6FE]',
  },
  awaiting_approval: {
    label: 'Awaiting approval',
    dotClass: 'bg-[#F59E0B]',
    badgeClass: 'border-[#F59E0B]/45 bg-[#D9A441]/15 text-[#FDE68A]',
  },
};

export function CrumbsAvatar({
  state,
  audioLevel = 0.35,
  size = 'lg',
  showStatusBadge = false,
  className = '',
}: CrumbsAvatarProps) {
  const uid = useId().replace(/:/g, '');
  const px = typeof size === 'number' ? size : SIZE_MAP[size];
  const level = Math.max(0, Math.min(1, audioLevel));

  // Audio-reactive GPU-composited scales for listening / speaking rings & portrait cadence
  const listenHaloScale = state === 'listening' ? 1 + level * 0.14 : 1;
  const speakOuterScale = state === 'speaking' ? 1 + level * 0.16 : 1;
  const speakInnerScale = state === 'speaking' ? 1 + level * 0.09 : 1;
  const speakPortraitScale = state === 'speaking' ? 1.02 + level * 0.04 : 1;

  const meta = STATE_META[state];

  const portraitTransformStyle: React.CSSProperties =
    state === 'listening'
      ? {
          transform: 'translateY(-2px) scale(1.04)',
          transformBox: 'fill-box',
          transformOrigin: '50% 55%',
          transition: 'transform 260ms ease-out',
        }
      : state === 'speaking'
        ? {
            transform: `scale(${speakPortraitScale})`,
            transformBox: 'fill-box',
            transformOrigin: '50% 55%',
            transition: 'transform 95ms linear',
          }
        : state === 'awaiting_approval'
          ? {
              transform: 'rotate(2.2deg) translateY(-1px) scale(1.02)',
              transformBox: 'fill-box',
              transformOrigin: '50% 55%',
              transition: 'transform 260ms ease-out',
            }
          : {
              transformBox: 'fill-box',
              transformOrigin: '50% 55%',
              transition: 'transform 260ms ease-out',
            };

  return (
    <div
      className={`relative inline-flex flex-col items-center select-none ${className}`}
      data-avatar-state={state}
      role="img"
      aria-label={`Mr. Crumbs avatar — ${meta.label}`}
    >
      <div className="relative" style={{ width: px, height: px }}>
        <svg
          viewBox="0 0 240 240"
          width={px}
          height={px}
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="overflow-visible"
        >
          <defs>
            {/* Background medallion */}
            <radialGradient id={`${uid}-medallion`} cx="50%" cy="38%" r="62%">
              <stop offset="0%" stopColor="#1B2335" />
              <stop offset="70%" stopColor="#111622" />
              <stop offset="100%" stopColor="#0B0D12" />
            </radialGradient>

            {/* Subtle edge vignette to blend portrait into brass bezel */}
            <radialGradient id={`${uid}-vignette`} cx="50%" cy="46%" r="54%">
              <stop offset="68%" stopColor="#0B0D12" stopOpacity="0" />
              <stop offset="100%" stopColor="#0B0D12" stopOpacity="0.62" />
            </radialGradient>

            {/* Warm brass accent */}
            <linearGradient id={`${uid}-brass`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#F7DC94" />
              <stop offset="48%" stopColor="#D9A441" />
              <stop offset="100%" stopColor="#94681C" />
            </linearGradient>

            {/* Thinking emerald-to-gold shimmer ring */}
            <linearGradient id={`${uid}-thinking-ring`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#34D399" />
              <stop offset="50%" stopColor="#D9A441" />
              <stop offset="100%" stopColor="#10B981" stopOpacity="0.2" />
            </linearGradient>

            {/* Listening iridescent emerald/violet halo */}
            <linearGradient id={`${uid}-listen-ring`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#34D399" />
              <stop offset="55%" stopColor="#10B981" />
              <stop offset="100%" stopColor="#A855F7" />
            </linearGradient>

            {/* Speaking emerald/violet/brass waveform ring */}
            <linearGradient id={`${uid}-speak-ring`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#34D399" />
              <stop offset="45%" stopColor="#8B5CF6" />
              <stop offset="80%" stopColor="#D9A441" />
              <stop offset="100%" stopColor="#34D399" />
            </linearGradient>

            {/* Diagonal brass glint for thinking state */}
            <linearGradient id={`${uid}-glint`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#FDE68A" stopOpacity="0" />
              <stop offset="50%" stopColor="#FDE68A" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#FDE68A" stopOpacity="0" />
            </linearGradient>

            <clipPath id={`${uid}-medallion-clip`}>
              <circle cx="120" cy="120" r="98" />
            </clipPath>
          </defs>

          {/* --- State-driven Outer Aura Rings (transform & opacity only) --- */}
          {state === 'listening' && (
            <g
              style={{
                transform: `scale(${listenHaloScale})`,
                transformBox: 'fill-box',
                transformOrigin: 'center',
                transition: 'transform 110ms linear',
              }}
            >
              <circle
                cx="120"
                cy="120"
                r="112"
                stroke={`url(#${uid}-listen-ring)`}
                strokeWidth="3.5"
                strokeOpacity="0.55"
                className="crumbs-anim-listen-halo"
              />
              <circle
                cx="120"
                cy="120"
                r="105"
                stroke={`url(#${uid}-listen-ring)`}
                strokeWidth="2"
                strokeOpacity="0.85"
              />
            </g>
          )}

          {state === 'speaking' && (
            <g>
              <g
                style={{
                  transform: `scale(${speakOuterScale})`,
                  transformBox: 'fill-box',
                  transformOrigin: 'center',
                  transition: 'transform 90ms linear',
                }}
              >
                <circle
                  cx="120"
                  cy="120"
                  r="113"
                  stroke={`url(#${uid}-speak-ring)`}
                  strokeWidth="3"
                  strokeDasharray="16 8 6 8"
                  strokeOpacity="0.72"
                  className="crumbs-anim-ring-spin"
                />
              </g>
              <g
                style={{
                  transform: `scale(${speakInnerScale})`,
                  transformBox: 'fill-box',
                  transformOrigin: 'center',
                  transition: 'transform 90ms linear',
                }}
              >
                <circle
                  cx="120"
                  cy="120"
                  r="105"
                  stroke={`url(#${uid}-speak-ring)`}
                  strokeWidth="2.5"
                  strokeOpacity="0.9"
                  className="crumbs-anim-speak-ring"
                />
              </g>
            </g>
          )}

          {state === 'thinking' && (
            <g>
              <circle
                cx="120"
                cy="120"
                r="106"
                stroke={`url(#${uid}-thinking-ring)`}
                strokeWidth="3"
                strokeLinecap="round"
                strokeDasharray="140 50 40 35"
                className="crumbs-anim-ring-spin"
              />
            </g>
          )}

          {state === 'awaiting_approval' && (
            <g className="crumbs-anim-amber-ring">
              <circle
                cx="120"
                cy="120"
                r="108"
                stroke="#F59E0B"
                strokeWidth="3"
                strokeOpacity="0.45"
              />
              <circle
                cx="120"
                cy="120"
                r="103"
                stroke={`url(#${uid}-brass)`}
                strokeWidth="3"
                strokeOpacity="0.95"
              />
            </g>
          )}

          {/* Base Medallion Backdrop */}
          <circle cx="120" cy="120" r="98" fill={`url(#${uid}-medallion)`} />

          {/* --- Clipped Neo-Noir Mr. Crumbs Portrait with GPU-Composited State Animations --- */}
          <g clipPath={`url(#${uid}-medallion-clip)`}>
            <g className={state === 'idle' ? 'crumbs-anim-breathe' : ''}>
              <g
                className={state === 'thinking' ? 'crumbs-anim-head-tilt' : ''}
                style={portraitTransformStyle}
              >
                <image
                  href="/images/mr-crumbs-avatar.jpg"
                  x="18"
                  y="18"
                  width="204"
                  height="204"
                  preserveAspectRatio="xMidYMid slice"
                />
              </g>
            </g>

            {/* Subtle monocle / brass diagonal glint during thinking */}
            {state === 'thinking' && (
              <rect
                x="72"
                y="40"
                width="28"
                height="160"
                fill={`url(#${uid}-glint)`}
                transform="rotate(24 120 120)"
                className="crumbs-anim-monocle-glint"
              />
            )}

            {/* Soft edge vignette */}
            <circle cx="120" cy="120" r="98" fill={`url(#${uid}-vignette)`} />
          </g>

          {/* Outer Brass Medallion Bezel */}
          <circle
            cx="120"
            cy="120"
            r="98"
            stroke={state === 'awaiting_approval' ? '#D9A441' : 'rgba(217, 164, 65, 0.42)'}
            strokeWidth={state === 'idle' ? '1.75' : '2.25'}
          />
        </svg>
      </div>

      {showStatusBadge && (
        <div
          className={`mt-2 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium tracking-wide ${meta.badgeClass}`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} />
          <span>{meta.label}</span>
        </div>
      )}
    </div>
  );
}

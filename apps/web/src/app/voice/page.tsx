'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  VOICE_IDLE_TIMEOUT_DEFAULT_SECONDS,
  type ApprovalRequest,
  type AvatarState,
  type HermesToolProgressEvent,
  type VoiceTranscriptEntry,
} from '@/lib/contracts';
import {
  VoiceSessionClient,
  type VoiceConnectionStatus,
  type VoiceIdleWarning,
} from '@/lib/voice-client';
import { VoiceModeShell } from '@/components/VoiceModeShell';

const INITIAL_TRANSCRIPT: VoiceTranscriptEntry[] = [
  {
    id: 'vt-welcome',
    speaker: 'assistant',
    text: 'At your service, Matt. Tap the green microphone button below to open a Live Voice session.',
    timestamp: '--:--',
    final: true,
  },
];

/**
 * Live Voice Mode entry route (`/voice`).
 * Connects browser Web Audio (PCM16 mic capture + playback) to `hermes-live-voice` over WS/WSS,
 * with graceful mock-mode simulation when `NEXT_PUBLIC_MOCK_MODE=true`.
 */
export default function VoicePage() {
  const isMock = process.env.NEXT_PUBLIC_MOCK_MODE === 'true';

  const [avatarState, setAvatarState] = useState<AvatarState>('idle');
  const [audioLevel, setAudioLevel] = useState(0.15);
  const [connectionStatus, setConnectionStatus] = useState<VoiceConnectionStatus>(
    isMock ? 'mock' : 'disconnected',
  );
  const [sessionActive, setSessionActive] = useState(false);
  const [idleSecondsRemaining, setIdleSecondsRemaining] = useState<number>(
    VOICE_IDLE_TIMEOUT_DEFAULT_SECONDS,
  );
  const [idleWarning, setIdleWarning] = useState<VoiceIdleWarning | null>(null);
  const [toolProgress, setToolProgress] = useState<HermesToolProgressEvent | null>(null);
  const [pendingApproval, setPendingApproval] = useState<ApprovalRequest | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<VoiceTranscriptEntry[]>(INITIAL_TRANSCRIPT);

  const clientRef = useRef<VoiceSessionClient | null>(null);

  useEffect(() => {
    const client = new VoiceSessionClient(
      {
        onStatusChange: setConnectionStatus,
        onAvatarStateChange: setAvatarState,
        onAudioLevelChange: setAudioLevel,
        onTranscriptUpdate: setTranscript,
        onToolProgress: setToolProgress,
        onApprovalRequired: setPendingApproval,
        onIdleCountdownChange: setIdleSecondsRemaining,
        onIdleWarning: setIdleWarning,
        onError: setErrorMessage,
        onSessionActiveChange: setSessionActive,
      },
      isMock,
    );
    clientRef.current = client;

    return () => {
      client.dispose();
      clientRef.current = null;
    };
  }, [isMock]);

  const handleStartSession = useCallback(() => {
    void clientRef.current?.start();
  }, []);

  const handleEndSession = useCallback(() => {
    clientRef.current?.end('user_hangup');
  }, []);

  const handleBargeIn = useCallback(() => {
    clientRef.current?.bargeIn('manual_interrupt');
  }, []);

  const handleToggleMute = useCallback((muted: boolean) => {
    clientRef.current?.setMuted(muted);
  }, []);

  return (
    <VoiceModeShell
      externalState={avatarState}
      externalAudioLevel={audioLevel}
      externalTranscript={transcript}
      connectionStatus={connectionStatus}
      idleSecondsRemaining={idleSecondsRemaining}
      sessionActive={sessionActive}
      idleWarning={idleWarning}
      activeToolProgress={toolProgress}
      pendingApproval={pendingApproval}
      errorMessage={errorMessage}
      onStartSession={handleStartSession}
      onEndSession={handleEndSession}
      onBargeIn={handleBargeIn}
      onToggleMute={handleToggleMute}
    />
  );
}

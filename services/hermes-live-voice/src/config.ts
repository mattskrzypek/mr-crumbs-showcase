import { clampVoiceIdleTimeout } from './contracts.js';

export interface VoiceServiceConfig {
  port: number;
  host: string;
  idleTimeoutSeconds: number;
  idleWarningLeadSeconds: number;
  geminiApiKey: string | undefined;
  geminiLiveModel: string;
  geminiVoiceName: string;
  mockMode: boolean;
  hermesApiUrl: string;
  hermesApiKey: string | undefined;
  approvalGateUrl: string;
  approvalGateSecret: string | undefined;
  version: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): VoiceServiceConfig {
  const portRaw = Number(env.VOICE_PORT ?? 8710);
  const port = Number.isInteger(portRaw) && portRaw >= 0 && portRaw <= 65535 ? portRaw : 8710;

  const idleRaw = env.VOICE_IDLE_TIMEOUT_SECONDS
    ? Number(env.VOICE_IDLE_TIMEOUT_SECONDS)
    : undefined;
  const idleTimeoutSeconds = clampVoiceIdleTimeout(idleRaw);

  const geminiApiKey = env.GEMINI_API_KEY?.trim() || undefined;
  const isPlaceholderKey =
    !geminiApiKey ||
    geminiApiKey === 'REPLACE_ME' ||
    geminiApiKey.startsWith('REPLACE_');

  const explicitMock = env.VOICE_MOCK_MODE?.toLowerCase() === 'true';
  const mockMode = explicitMock || isPlaceholderKey;

  return {
    port,
    host: env.VOICE_HOST?.trim() || '0.0.0.0',
    idleTimeoutSeconds,
    idleWarningLeadSeconds: 30,
    geminiApiKey: isPlaceholderKey ? undefined : geminiApiKey,
    geminiLiveModel: env.GEMINI_LIVE_MODEL?.trim() || 'gemini-3.8-live',
    geminiVoiceName: env.GEMINI_VOICE_NAME?.trim() || 'Orus',
    mockMode,
    hermesApiUrl: (env.HERMES_API_URL?.trim() || 'http://hermes-agent:8642').replace(/\/+$/, ''),
    hermesApiKey: env.HERMES_API_KEY?.trim() || undefined,
    approvalGateUrl: (env.APPROVAL_GATE_URL?.trim() || 'http://approval-gate:8700').replace(
      /\/+$/,
      '',
    ),
    approvalGateSecret: env.APPROVAL_GATE_SECRET?.trim() || undefined,
    version: '0.1.0',
  };
}

/**
 * OpenAI-compatible SSE Chat, `hermes.tool.progress` events, and 5-state AvatarState contracts.
 */

export type ChatRole = 'system' | 'user' | 'assistant' | 'tool';

export interface ChatMessage {
  role: ChatRole;
  content: string;
  name?: string;
  tool_call_id?: string;
}

export interface ChatCompletionRequest {
  model?: string;
  messages: ChatMessage[];
  stream?: boolean;
  temperature?: number;
  max_tokens?: number;
  user?: string;
  /** Optional Hermes session identifier for persistent memory continuity. */
  session_id?: string;
  /** Channel hint (`chat` | `voice` | `cron`) for persona formatting rules. */
  channel?: 'chat' | 'voice' | 'cron';
}

export interface ChatCompletionChoiceDelta {
  role?: 'assistant';
  content?: string | null;
}

export interface ChatCompletionChoice {
  index: number;
  delta: ChatCompletionChoiceDelta;
  finish_reason: 'stop' | 'length' | 'tool_calls' | 'content_filter' | null;
}

export interface ChatUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

export interface ChatCompletionChunk {
  id: string;
  object: 'chat.completion.chunk';
  created: number;
  model: string;
  choices: ChatCompletionChoice[];
  usage?: ChatUsage;
}

export type ToolProgressStatus =
  | 'running'
  | 'awaiting_approval'
  | 'completed'
  | 'failed'
  | 'rejected';

export interface HermesToolProgressEvent {
  type: 'hermes.tool.progress';
  tool_call_id: string;
  tool_name: string;
  server: string;
  status: ToolProgressStatus;
  summary: string;
  approval_id?: string;
  started_at: string;
  completed_at?: string;
  duration_ms?: number;
}

export type ChatSseEvent =
  | { event: 'message'; data: ChatCompletionChunk }
  | { event: 'hermes.tool.progress'; data: HermesToolProgressEvent }
  | { event: 'done'; data: '[DONE]' }
  | { event: 'error'; data: { code: string; message: string } };

/**
 * Canonical 5-state avatar state machine shared by `crumbs-web` and `hermes-live-voice`.
 */
export type AvatarState =
  | 'idle'
  | 'thinking'
  | 'listening'
  | 'speaking'
  | 'awaiting_approval';

export const AVATAR_STATES: readonly AvatarState[] = [
  'idle',
  'thinking',
  'listening',
  'speaking',
  'awaiting_approval',
] as const;

export interface AvatarStateInput {
  /** Number of currently pending human approvals across the session. */
  pendingApprovalsCount?: number;
  /** Active or recent tool progress events for the current turn. */
  toolEvents?: readonly HermesToolProgressEvent[];
  /** True while assistant audio is actively playing in Live Voice mode. */
  isVoiceSpeaking?: boolean;
  /** True while the user's microphone is open / capturing speech. */
  isVoiceListening?: boolean;
  /** True while assistant text tokens are actively streaming in chat mode. */
  isStreamingText?: boolean;
  /** True when a user turn has been submitted and is awaiting first token or tool completion. */
  isRequestInFlight?: boolean;
}

/**
 * Deterministic state-mapping helper for the 5-state Mr. Crumbs avatar.
 *
 * Priority order:
 * 1. `awaiting_approval` — any pending approval or tool in `awaiting_approval`
 * 2. `speaking` — active Live Voice assistant audio output
 * 3. `listening` — active user microphone capture
 * 4. `thinking` — running tool, in-flight request, or streaming text turn
 * 5. `idle` — resting state
 */
export function deriveAvatarState(input: AvatarStateInput): AvatarState {
  const hasAwaitingTool = (input.toolEvents ?? []).some(
    (event) => event.status === 'awaiting_approval',
  );
  if ((input.pendingApprovalsCount ?? 0) > 0 || hasAwaitingTool) {
    return 'awaiting_approval';
  }

  if (input.isVoiceSpeaking) {
    return 'speaking';
  }

  if (input.isVoiceListening) {
    return 'listening';
  }

  const hasRunningTool = (input.toolEvents ?? []).some(
    (event) => event.status === 'running',
  );
  if (hasRunningTool || input.isRequestInFlight || input.isStreamingText) {
    return 'thinking';
  }

  return 'idle';
}

/**
 * Maps a list of `hermes.tool.progress` events to the resulting AvatarState.
 */
export function mapToolProgressToAvatarState(
  events: readonly HermesToolProgressEvent[],
  fallback: AvatarState = 'idle',
): AvatarState {
  if (events.some((event) => event.status === 'awaiting_approval')) {
    return 'awaiting_approval';
  }
  if (events.some((event) => event.status === 'running')) {
    return 'thinking';
  }
  return fallback;
}

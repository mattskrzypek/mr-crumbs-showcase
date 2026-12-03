import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import type {
  ApprovalRequest,
  AvatarState,
  HermesToolProgressEvent,
} from './contracts.js';
import type { VoiceServiceConfig } from './config.js';
import { buildVoiceSystemInstruction, VOICE_TOOL_DECLARATIONS } from './persona.js';
import type { ToolHandoffExecutor } from './tool-handoff.js';

export interface VoiceUpstreamCallbacks {
  onAvatarState: (state: AvatarState, reason?: string) => void;
  onTranscriptDelta: (speaker: 'user' | 'assistant', turnId: string, delta: string) => void;
  onTranscriptFinal: (speaker: 'user' | 'assistant', turnId: string, text: string) => void;
  onAudioChunk: (pcmBase64: string, sampleRate: number, turnId: string) => void;
  onToolProgress: (event: HermesToolProgressEvent) => void;
  onApprovalRequired: (approval: ApprovalRequest) => void;
  onError: (code: string, message: string, recoverable: boolean) => void;
}

export interface VoiceUpstreamBridge {
  readonly model: string;
  connect(sessionId: string, sampleRate: number, userLogin?: string): Promise<void>;
  sendAudioChunk(pcmBase64: string, sampleRate: number): void;
  bargeIn(reason?: string): void;
  close(): void;
}

/**
 * Generates a short synthetic PCM16 sine wave encoded as base64.
 * Used in mock/simulation mode so browser Web Audio playback works end-to-end.
 */
export function generateSyntheticPcm16Base64(
  sampleRate = 24000,
  durationMs = 80,
  freqHz = 330,
  amplitude = 0.12,
): string {
  const numSamples = Math.max(1, Math.floor((sampleRate * durationMs) / 1000));
  const buf = Buffer.alloc(numSamples * 2);
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const envelope = Math.sin((Math.PI * i) / numSamples);
    const val = Math.sin(2 * Math.PI * freqHz * t) * amplitude * envelope;
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(val * 32767))), i * 2);
  }
  return buf.toString('base64');
}

export interface MockVoiceBridgeOptions {
  /** Number of incoming audio chunks before triggering a simulated assistant turn (default: 3). */
  chunksPerTurn?: number;
  /** Delay between simulated speech chunks in ms (default: 35). */
  chunkIntervalMs?: number;
  /** Number of assistant audio chunks per response (default: 4). */
  responseChunks?: number;
}

/**
 * Realistic local voice simulator for tests and mock-mode development without live Gemini keys.
 * Exercises full turn lifecycle, barge-in interruption, and read-only / approval-gated tool handoffs.
 */
export class MockVoiceBridge implements VoiceUpstreamBridge {
  readonly model: string;
  private sessionId = '';
  private userLogin?: string;
  private closed = false;
  private chunkCounter = 0;
  private turnCounter = 0;
  private activeTurnCancelled = false;
  private pendingTimers = new Set<ReturnType<typeof setTimeout>>();
  private isSpeaking = false;

  private readonly chunksPerTurn: number;
  private readonly chunkIntervalMs: number;
  private readonly responseChunks: number;

  constructor(
    private readonly config: VoiceServiceConfig,
    private readonly toolExecutor: ToolHandoffExecutor,
    private readonly callbacks: VoiceUpstreamCallbacks,
    options: MockVoiceBridgeOptions = {},
  ) {
    this.model = `${config.geminiLiveModel} (mock)`;
    this.chunksPerTurn = options.chunksPerTurn ?? 3;
    this.chunkIntervalMs = options.chunkIntervalMs ?? 35;
    this.responseChunks = options.responseChunks ?? 4;
  }

  async connect(sessionId: string, _sampleRate: number, userLogin?: string): Promise<void> {
    this.sessionId = sessionId;
    this.userLogin = userLogin;
    this.closed = false;
  }

  sendAudioChunk(_pcmBase64: string, _sampleRate: number): void {
    if (this.closed) return;
    this.chunkCounter += 1;
    if (this.isSpeaking) {
      // Wait for barge_in or turn completion
      return;
    }
    if (this.chunkCounter >= this.chunksPerTurn) {
      this.chunkCounter = 0;
      void this.runSimulatedTurn();
    }
  }

  bargeIn(_reason?: string): void {
    this.activeTurnCancelled = true;
    this.isSpeaking = false;
    this.clearTimers();
    this.callbacks.onAvatarState('listening', 'barge_in');
  }

  close(): void {
    this.closed = true;
    this.activeTurnCancelled = true;
    this.isSpeaking = false;
    this.clearTimers();
  }

  private schedule(fn: () => void, ms: number): void {
    const t = setTimeout(() => {
      this.pendingTimers.delete(t);
      if (!this.closed && !this.activeTurnCancelled) {
        fn();
      }
    }, ms);
    this.pendingTimers.add(t);
  }

  private clearTimers(): void {
    for (const t of this.pendingTimers) {
      clearTimeout(t);
    }
    this.pendingTimers.clear();
  }

  private async runSimulatedTurn(): Promise<void> {
    this.turnCounter += 1;
    this.activeTurnCancelled = false;
    const turnId = `turn-${this.turnCounter}-${randomUUID().slice(0, 6)}`;

    const isApprovalTurn = this.turnCounter % 2 === 0;
    const userUtterance = isApprovalTurn
      ? 'Restart immich-server on Homeserver.'
      : 'How is Homeserver looking this morning?';

    this.callbacks.onTranscriptFinal('user', `${turnId}-user`, userUtterance);
    this.callbacks.onAvatarState('thinking', 'processing_user_turn');

    const toolName = isApprovalTurn ? 'homeserver_restart_container' : 'homeserver_health';
    const toolArgs: Record<string, unknown> = isApprovalTurn
      ? { container: 'immich-server', reason: 'Requested via Live Voice' }
      : {};

    const toolResult = await this.toolExecutor.execute(
      {
        toolCallId: `tc-${randomUUID().slice(0, 8)}`,
        toolName,
        args: toolArgs,
        sessionId: this.sessionId,
        userLogin: this.userLogin,
      },
      {
        onToolProgress: (ev) => {
          if (!this.closed && !this.activeTurnCancelled) {
            this.callbacks.onToolProgress(ev);
          }
        },
        onApprovalRequired: (apr) => {
          if (!this.closed && !this.activeTurnCancelled) {
            this.callbacks.onApprovalRequired(apr);
          }
        },
      },
    );

    if (this.closed || this.activeTurnCancelled) return;

    const spokenText =
      toolResult.status === 'awaiting_approval'
        ? 'I have queued the immich-server restart on your screen for approval, Matt. Say the word or tap approve whenever you are ready.'
        : 'The coop is mostly nominal, Matt: fourteen containers running, though immich-server is marked unhealthy. Shall I queue a restart?';

    if (toolResult.status === 'awaiting_approval') {
      this.callbacks.onAvatarState('awaiting_approval', 'approval_queued');
    } else {
      this.callbacks.onAvatarState('speaking', 'assistant_audio_output');
    }

    this.isSpeaking = true;
    const words = spokenText.split(' ');
    const chunkCount = Math.max(1, this.responseChunks);
    const wordsPerChunk = Math.ceil(words.length / chunkCount);

    for (let i = 0; i < chunkCount; i++) {
      this.schedule(() => {
        const slice = words.slice(i * wordsPerChunk, (i + 1) * wordsPerChunk).join(' ');
        if (slice) {
          this.callbacks.onTranscriptDelta(
            'assistant',
            turnId,
            i === 0 ? slice : ` ${slice}`,
          );
        }
        const pcm = generateSyntheticPcm16Base64(24000, 70, 290 + i * 25);
        this.callbacks.onAudioChunk(pcm, 24000, turnId);

        if (i === chunkCount - 1) {
          this.isSpeaking = false;
          this.callbacks.onTranscriptFinal('assistant', turnId, spokenText);
          if (toolResult.status === 'awaiting_approval') {
            this.callbacks.onAvatarState('awaiting_approval', 'awaiting_human_decision');
          } else {
            this.callbacks.onAvatarState('listening', 'turn_complete');
          }
        }
      }, (i + 1) * this.chunkIntervalMs);
    }
  }
}

/**
 * Live WebSocket bridge to the Gemini Multimodal Live API (`BidiGenerateContent`).
 * Streams PCM16 audio bidirectionally and routes function calls through `ToolHandoffExecutor`.
 */
export class GeminiLiveBridge implements VoiceUpstreamBridge {
  readonly model: string;
  private ws: WebSocket | null = null;
  private sessionId = '';
  private userLogin?: string;
  private activeTurnId = `turn-${randomUUID().slice(0, 8)}`;
  private assistantTranscriptBuffer = '';
  private awaitingApproval = false;
  private closed = false;

  constructor(
    private readonly config: VoiceServiceConfig,
    private readonly toolExecutor: ToolHandoffExecutor,
    private readonly callbacks: VoiceUpstreamCallbacks,
  ) {
    this.model = config.geminiLiveModel;
  }

  async connect(sessionId: string, _sampleRate: number, userLogin?: string): Promise<void> {
    this.sessionId = sessionId;
    this.userLogin = userLogin;
    this.closed = false;

    const apiKey = this.config.geminiApiKey;
    if (!apiKey) {
      throw new Error('GEMINI_API_KEY is required for live Gemini Live API mode');
    }

    const endpoint =
      `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(apiKey)}`;

    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(endpoint);
      this.ws = ws;

      const onOpen = () => {
        cleanupListeners();
        this.sendSetupFrame();
        resolve();
      };

      const onError = (err: Error) => {
        cleanupListeners();
        reject(err);
      };

      const cleanupListeners = () => {
        ws.off('open', onOpen);
        ws.off('error', onError);
      };

      ws.once('open', onOpen);
      ws.once('error', onError);

      ws.on('message', (data) => {
        this.handleUpstreamMessage(data.toString());
      });

      ws.on('error', (err) => {
        if (!this.closed) {
          this.callbacks.onError('GEMINI_WS_ERROR', err.message, true);
        }
      });

      ws.on('close', (code, reason) => {
        if (!this.closed) {
          this.callbacks.onError(
            'GEMINI_WS_CLOSED',
            `Gemini Live upstream closed (${code}): ${reason.toString() || 'connection closed'}`,
            false,
          );
        }
      });
    });
  }

  sendAudioChunk(pcmBase64: string, sampleRate: number): void {
    if (this.closed || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(
      JSON.stringify({
        realtimeInput: {
          audio: {
            mimeType: `audio/pcm;rate=${sampleRate}`,
            data: pcmBase64,
          },
        },
      }),
    );
  }

  bargeIn(_reason?: string): void {
    this.assistantTranscriptBuffer = '';
    this.activeTurnId = `turn-${randomUUID().slice(0, 8)}`;
    this.callbacks.onAvatarState('listening', 'barge_in');

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      // Signal client turn interruption to Gemini Live
      this.ws.send(
        JSON.stringify({
          clientContent: {
            turnComplete: false,
          },
        }),
      );
    }
  }

  close(): void {
    this.closed = true;
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }

  private sendSetupFrame(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    const modelPath = this.model.startsWith('models/') ? this.model : `models/${this.model}`;
    this.ws.send(
      JSON.stringify({
        setup: {
          model: modelPath,
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              languageCode: 'en-GB',
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: this.config.geminiVoiceName,
                },
              },
            },
          },
          systemInstruction: {
            parts: [{ text: buildVoiceSystemInstruction() }],
          },
          tools: [
            {
              functionDeclarations: VOICE_TOOL_DECLARATIONS,
            },
          ],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
        },
      }),
    );
  }

  private handleUpstreamMessage(raw: string): void {
    if (this.closed) return;

    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }

    // Handle serverContent (audio chunks, transcripts, interruptions, turnComplete)
    const serverContent = msg.serverContent as Record<string, unknown> | undefined;
    if (serverContent) {
      if (serverContent.interrupted === true) {
        this.assistantTranscriptBuffer = '';
        this.activeTurnId = `turn-${randomUUID().slice(0, 8)}`;
        this.callbacks.onAvatarState('listening', 'upstream_interrupted');
        return;
      }

      const inputTranscription = serverContent.inputTranscription as { text?: string } | undefined;
      if (inputTranscription?.text) {
        this.callbacks.onTranscriptDelta(
          'user',
          `${this.activeTurnId}-user`,
          inputTranscription.text,
        );
      }

      const outputTranscription = serverContent.outputTranscription as { text?: string } | undefined;
      if (outputTranscription?.text) {
        this.assistantTranscriptBuffer += outputTranscription.text;
        this.callbacks.onTranscriptDelta(
          'assistant',
          this.activeTurnId,
          outputTranscription.text,
        );
      }

      const modelTurn = serverContent.modelTurn as
        | { parts?: Array<{ text?: string; inlineData?: { mimeType?: string; data?: string } }> }
        | undefined;

      if (modelTurn?.parts) {
        for (const part of modelTurn.parts) {
          if (part.inlineData?.data) {
            if (!this.awaitingApproval) {
              this.callbacks.onAvatarState('speaking', 'assistant_audio_output');
            }
            this.callbacks.onAudioChunk(part.inlineData.data, 24000, this.activeTurnId);
          } else if (part.text) {
            this.assistantTranscriptBuffer += part.text;
            this.callbacks.onTranscriptDelta('assistant', this.activeTurnId, part.text);
          }
        }
      }

      if (serverContent.turnComplete === true) {
        if (this.assistantTranscriptBuffer.trim().length > 0) {
          this.callbacks.onTranscriptFinal(
            'assistant',
            this.activeTurnId,
            this.assistantTranscriptBuffer.trim(),
          );
        }
        this.assistantTranscriptBuffer = '';
        this.activeTurnId = `turn-${randomUUID().slice(0, 8)}`;
        if (this.awaitingApproval) {
          this.callbacks.onAvatarState('awaiting_approval', 'awaiting_human_decision');
        } else {
          this.callbacks.onAvatarState('listening', 'turn_complete');
        }
      }
    }

    // Handle toolCall requests from Gemini Live
    const toolCall = msg.toolCall as
      | { functionCalls?: Array<{ id?: string; name?: string; args?: Record<string, unknown> }> }
      | undefined;
    if (toolCall?.functionCalls && toolCall.functionCalls.length > 0) {
      void this.handleFunctionCalls(toolCall.functionCalls);
    }
  }

  private async handleFunctionCalls(
    calls: Array<{ id?: string; name?: string; args?: Record<string, unknown> }>,
  ): Promise<void> {
    this.callbacks.onAvatarState('thinking', 'executing_tool');
    const functionResponses: Array<{
      id: string;
      name: string;
      response: Record<string, unknown>;
    }> = [];

    for (const call of calls) {
      const toolCallId = call.id ?? `tc-${randomUUID().slice(0, 8)}`;
      const toolName = call.name ?? 'unknown_tool';
      const args = call.args ?? {};

      const result = await this.toolExecutor.execute(
        {
          toolCallId,
          toolName,
          args,
          sessionId: this.sessionId,
          userLogin: this.userLogin,
        },
        {
          onToolProgress: (ev) => this.callbacks.onToolProgress(ev),
          onApprovalRequired: (apr) => {
            this.awaitingApproval = true;
            this.callbacks.onApprovalRequired(apr);
            this.callbacks.onAvatarState('awaiting_approval', 'approval_queued');
          },
        },
      );

      functionResponses.push({
        id: toolCallId,
        name: toolName,
        response: result.output,
      });
    }

    if (!this.closed && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(
        JSON.stringify({
          toolResponse: {
            functionResponses,
          },
        }),
      );
    }
  }
}

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import {
  clampVoiceIdleTimeout,
  type ApprovalRequest,
  type HealthResponse,
  type HermesToolProgressEvent,
  type VoiceServerMessage,
} from '../contracts.js';
import { loadConfig } from '../config.js';
import { startVoiceServer } from '../server.js';
import { DefaultToolHandoffExecutor } from '../tool-handoff.js';

function connectWs(url: string): Promise<{
  ws: WebSocket;
  messages: VoiceServerMessage[];
  waitFor: (
    predicate: (msg: VoiceServerMessage) => boolean,
    timeoutMs?: number,
  ) => Promise<VoiceServerMessage>;
  send: (msg: unknown) => void;
}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages: VoiceServerMessage[] = [];
    const waiters: Array<{
      predicate: (msg: VoiceServerMessage) => boolean;
      resolve: (msg: VoiceServerMessage) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }> = [];

    ws.on('message', (data) => {
      const parsed = JSON.parse(data.toString()) as VoiceServerMessage;
      messages.push(parsed);
      for (let i = waiters.length - 1; i >= 0; i--) {
        const w = waiters[i]!;
        if (w.predicate(parsed)) {
          clearTimeout(w.timer);
          waiters.splice(i, 1);
          w.resolve(parsed);
        }
      }
    });

    ws.once('open', () => {
      resolve({
        ws,
        messages,
        waitFor: (predicate, timeoutMs = 4000) => {
          const existing = messages.find(predicate);
          if (existing) return Promise.resolve(existing);
          return new Promise<VoiceServerMessage>((res, rej) => {
            const timer = setTimeout(() => {
              const idx = waiters.findIndex((w) => w.resolve === res);
              if (idx >= 0) waiters.splice(idx, 1);
              rej(
                new Error(
                  `Timed out after ${timeoutMs}ms waiting for message. Seen: ${messages
                    .map((m) => m.type)
                    .join(', ')}`,
                ),
              );
            }, timeoutMs);
            waiters.push({ predicate, resolve: res, reject: rej, timer });
          });
        },
        send: (msg: unknown) => ws.send(JSON.stringify(msg)),
      });
    });

    ws.once('error', reject);
  });
}

const SAMPLE_PCM_B64 = Buffer.alloc(640).toString('base64');

describe('hermes-live-voice', () => {
  it('clamps idle timeout strictly to 180-300s with 240s default', () => {
    assert.equal(clampVoiceIdleTimeout(undefined), 240);
    assert.equal(clampVoiceIdleTimeout(Number.NaN), 240);
    assert.equal(clampVoiceIdleTimeout(30), 180);
    assert.equal(clampVoiceIdleTimeout(180), 180);
    assert.equal(clampVoiceIdleTimeout(240), 240);
    assert.equal(clampVoiceIdleTimeout(300), 300);
    assert.equal(clampVoiceIdleTimeout(900), 300);
  });

  it('exposes GET /health with valid HealthResponse', async () => {
    const config = loadConfig({ VOICE_PORT: '0', VOICE_MOCK_MODE: 'true' });
    const server = await startVoiceServer({ config });
    try {
      const res = await fetch(`${server.url}/health`);
      assert.equal(res.status, 200);
      const body = (await res.json()) as HealthResponse;
      assert.equal(body.status, 'ok');
      assert.equal(body.service, 'hermes-live-voice');
      assert.equal(body.checks?.websocket, 'ok');
    } finally {
      await server.close();
    }
  });

  it('completes full voice session lifecycle with transcript, audio, tool progress, and clean end', async () => {
    const config = loadConfig({ VOICE_PORT: '0', VOICE_MOCK_MODE: 'true' });
    const server = await startVoiceServer({
      config,
      sessionOptions: {
        mockBridgeOptions: {
          chunksPerTurn: 2,
          chunkIntervalMs: 20,
          responseChunks: 3,
        },
      },
    });

    try {
      const client = await connectWs(server.wsUrl);
      client.send({
        type: 'session.start',
        sample_rate: 16000,
        channels: 1,
        encoding: 'pcm16',
        idle_timeout_seconds: 90, // should clamp to 180
        user_login: 'matt@example.com',
      });

      const ready = await client.waitFor((m) => m.type === 'session.ready');
      assert.equal(ready.type, 'session.ready');
      assert.equal(ready.idle_timeout_seconds, 180);
      assert.equal(ready.sample_rate, 16000);

      await client.waitFor((m) => m.type === 'avatar.state' && m.state === 'listening');

      // Stream 2 audio chunks to trigger simulated turn 1 (read-only homeserver_health)
      client.send({ type: 'audio.chunk', seq: 0, pcm_base64: SAMPLE_PCM_B64, timestamp_ms: 100 });
      client.send({ type: 'audio.chunk', seq: 1, pcm_base64: SAMPLE_PCM_B64, timestamp_ms: 150 });

      await client.waitFor((m) => m.type === 'avatar.state' && m.state === 'thinking');
      const toolDone = await client.waitFor(
        (m) => m.type === 'tool.progress' && m.event.status === 'completed',
      );
      assert.equal(toolDone.type, 'tool.progress');
      assert.equal(toolDone.event.tool_name, 'homeserver_health_snapshot');

      await client.waitFor((m) => m.type === 'avatar.state' && m.state === 'speaking');
      await client.waitFor((m) => m.type === 'audio.chunk');
      const finalAssistant = await client.waitFor(
        (m) => m.type === 'transcript.final' && m.speaker === 'assistant',
      );
      assert.equal(finalAssistant.type, 'transcript.final');
      assert.ok(finalAssistant.text.length > 10);

      // End session cleanly
      client.send({ type: 'session.end', reason: 'user_hangup' });
      const ended = await client.waitFor((m) => m.type === 'session.ended');
      assert.equal(ended.type, 'session.ended');
      assert.equal(ended.reason, 'client_closed');
    } finally {
      await server.close();
    }
  });

  it('interrupts active speech immediately on barge_in and returns avatar to listening', async () => {
    const config = loadConfig({ VOICE_PORT: '0', VOICE_MOCK_MODE: 'true' });
    const server = await startVoiceServer({
      config,
      sessionOptions: {
        mockBridgeOptions: {
          chunksPerTurn: 1,
          chunkIntervalMs: 80,
          responseChunks: 6,
        },
      },
    });

    try {
      const client = await connectWs(server.wsUrl);
      client.send({
        type: 'session.start',
        sample_rate: 16000,
        channels: 1,
        encoding: 'pcm16',
      });
      await client.waitFor((m) => m.type === 'session.ready');

      // Trigger assistant speech
      client.send({ type: 'audio.chunk', seq: 0, pcm_base64: SAMPLE_PCM_B64, timestamp_ms: 100 });
      await client.waitFor((m) => m.type === 'avatar.state' && m.state === 'speaking');
      await client.waitFor((m) => m.type === 'audio.chunk');

      // Interrupt mid-speech
      const countBeforeBargeIn = client.messages.filter((m) => m.type === 'audio.chunk').length;
      client.send({
        type: 'barge_in',
        reason: 'manual_interrupt',
        timestamp_ms: Date.now(),
      });

      const listeningAfterBargeIn = await client.waitFor(
        (m) => m.type === 'avatar.state' && m.state === 'listening' && m.reason === 'barge_in',
      );
      assert.equal(listeningAfterBargeIn.type, 'avatar.state');

      // Wait briefly to prove remaining scheduled audio chunks were cancelled
      await new Promise((r) => setTimeout(r, 220));
      const countAfterBargeIn = client.messages.filter((m) => m.type === 'audio.chunk').length;
      assert.equal(
        countAfterBargeIn,
        countBeforeBargeIn,
        'No further assistant audio chunks should emit after barge_in',
      );

      client.send({ type: 'session.end', reason: 'user_hangup' });
      await client.waitFor((m) => m.type === 'session.ended');
    } finally {
      await server.close();
    }
  });

  it('emits session.idle_warning before closing cleanly with idle_timeout', async () => {
    const config = loadConfig({ VOICE_PORT: '0', VOICE_MOCK_MODE: 'true' });
    const server = await startVoiceServer({
      config,
      sessionOptions: {
        idleTimeoutOverrideMs: 220,
        idleWarningLeadOverrideMs: 100,
      },
    });

    try {
      const client = await connectWs(server.wsUrl);
      client.send({
        type: 'session.start',
        sample_rate: 16000,
        channels: 1,
        encoding: 'pcm16',
      });
      await client.waitFor((m) => m.type === 'session.ready');

      const warning = await client.waitFor((m) => m.type === 'session.idle_warning', 1000);
      assert.equal(warning.type, 'session.idle_warning');
      assert.ok(warning.seconds_remaining >= 1);

      const ended = await client.waitFor((m) => m.type === 'session.ended', 1000);
      assert.equal(ended.type, 'session.ended');
      assert.equal(ended.reason, 'idle_timeout');
    } finally {
      await server.close();
    }
  });

  it('hands off mutating tools to approval-gate and emits approval.required + awaiting_approval', async () => {
    const config = loadConfig({ VOICE_PORT: '0', VOICE_MOCK_MODE: 'true' });
    const server = await startVoiceServer({
      config,
      sessionOptions: {
        mockBridgeOptions: {
          chunksPerTurn: 1,
          chunkIntervalMs: 15,
          responseChunks: 2,
        },
      },
    });

    try {
      const client = await connectWs(server.wsUrl);
      client.send({
        type: 'session.start',
        sample_rate: 16000,
        channels: 1,
        encoding: 'pcm16',
        user_login: 'matt@example.com',
      });
      await client.waitFor((m) => m.type === 'session.ready');

      // Turn 1 (read-only health check)
      client.send({ type: 'audio.chunk', seq: 0, pcm_base64: SAMPLE_PCM_B64, timestamp_ms: 100 });
      await client.waitFor(
        (m) => m.type === 'transcript.final' && m.speaker === 'assistant',
      );

      // Turn 2 (approval-gated container restart)
      client.send({ type: 'audio.chunk', seq: 1, pcm_base64: SAMPLE_PCM_B64, timestamp_ms: 200 });

      const approvalMsg = await client.waitFor((m) => m.type === 'approval.required');
      assert.equal(approvalMsg.type, 'approval.required');
      assert.equal(approvalMsg.approval.tool_name, 'homeserver_restart_container');
      assert.equal(approvalMsg.approval.status, 'pending');
      assert.equal(approvalMsg.approval.channel, 'voice');

      await client.waitFor((m) => m.type === 'avatar.state' && m.state === 'awaiting_approval');
      const progressMsg = await client.waitFor(
        (m) => m.type === 'tool.progress' && m.event.status === 'awaiting_approval',
      );
      assert.equal(progressMsg.type, 'tool.progress');
      assert.equal(progressMsg.event.approval_id, approvalMsg.approval.id);

      client.send({ type: 'session.end', reason: 'user_hangup' });
      await client.waitFor((m) => m.type === 'session.ended');
    } finally {
      await server.close();
    }
  });

  it('fails closed for unknown tools in ToolHandoffExecutor', async () => {
    const config = loadConfig({ VOICE_MOCK_MODE: 'true' });
    const executor = new DefaultToolHandoffExecutor(config);
    const events: HermesToolProgressEvent[] = [];
    const approvals: ApprovalRequest[] = [];

    const result = await executor.execute(
      {
        toolCallId: 'tc-unknown-1',
        toolName: 'unmapped_destructive_tool',
        args: { target: 'all' },
        sessionId: 'vs-test',
        userLogin: 'matt@example.com',
      },
      {
        onToolProgress: (ev) => events.push(ev),
        onApprovalRequired: (apr) => approvals.push(apr),
      },
    );

    assert.equal(result.status, 'awaiting_approval');
    assert.equal(approvals.length, 1);
    assert.equal(approvals[0]?.status, 'pending');
    assert.ok(events.some((e) => e.status === 'awaiting_approval'));
  });

  it('returns recoverable error for malformed client payloads without crashing', async () => {
    const config = loadConfig({ VOICE_PORT: '0', VOICE_MOCK_MODE: 'true' });
    const server = await startVoiceServer({ config });
    try {
      const client = await connectWs(server.wsUrl);
      client.ws.send('not-json{{{');
      const errMsg = await client.waitFor((m) => m.type === 'error');
      assert.equal(errMsg.type, 'error');
      assert.equal(errMsg.code, 'INVALID_MESSAGE');
      assert.equal(errMsg.recoverable, true);

      // Session still accepts valid session.start afterwards
      client.send({
        type: 'session.start',
        sample_rate: 16000,
        channels: 1,
        encoding: 'pcm16',
      });
      await client.waitFor((m) => m.type === 'session.ready');

      client.send({ type: 'session.end', reason: 'user_hangup' });
      await client.waitFor((m) => m.type === 'session.ended');
    } finally {
      await server.close();
    }
  });
});

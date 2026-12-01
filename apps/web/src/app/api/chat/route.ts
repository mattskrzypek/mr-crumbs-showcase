import { NextRequest, NextResponse } from 'next/server';
import { isMockMode, verifyTailscaleUser } from '@/lib/auth';
import type {
  ChatCompletionChunk,
  ChatCompletionRequest,
  HermesToolProgressEvent,
} from '@/lib/contracts';
import { getMockPigeonCoopHealth, queueMockApproval } from '@/lib/mock-store';

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatSse(event: string | null, data: string): string {
  return event ? `event: ${event}\ndata: ${data}\n\n` : `data: ${data}\n\n`;
}

export async function POST(req: NextRequest) {
  const auth = verifyTailscaleUser(req);
  if (!auth.allowed && auth.response) {
    return auth.response;
  }

  let body: ChatCompletionRequest;
  try {
    body = (await req.json()) as ChatCompletionRequest;
  } catch {
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }

  if (!isMockMode()) {
    const hermesUrl = process.env.HERMES_API_URL || 'http://hermes-agent:8642';
    const hermesKey = process.env.HERMES_API_KEY;
    try {
      const upstream = await fetch(`${hermesUrl.replace(/\/$/, '')}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(hermesKey ? { Authorization: `Bearer ${hermesKey}` } : {}),
          'Tailscale-User-Login': auth.userLogin,
        },
        body: JSON.stringify({
          ...body,
          stream: true,
          user: auth.userLogin,
        }),
      });

      if (!upstream.ok || !upstream.body) {
        const text = await upstream.text().catch(() => '');
        return NextResponse.json(
          { error: 'upstream_error', detail: text || `Hermes returned ${upstream.status}` },
          { status: upstream.status || 502 },
        );
      }

      return new Response(upstream.body, {
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        },
      });
    } catch (err) {
      return NextResponse.json(
        {
          error: 'hermes_unreachable',
          detail: err instanceof Error ? err.message : 'Failed to reach hermes-agent',
        },
        { status: 502 },
      );
    }
  }

  // Mock Mode: OpenAI-compatible SSE stream with live hermes.tool.progress events
  const lastUserMsg =
    [...(body.messages ?? [])].reverse().find((m) => m.role === 'user')?.content ?? '';
  const lower = lastUserMsg.toLowerCase();

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const sendChunk = (content: string, finish_reason: 'stop' | null = null) => {
        const chunk: ChatCompletionChunk = {
          id: `chatcmpl-mock-${Date.now()}`,
          object: 'chat.completion.chunk',
          created: Math.floor(Date.now() / 1000),
          model: body.model || 'gemini-2.5-flash',
          choices: [
            {
              index: 0,
              delta: finish_reason ? {} : { role: 'assistant', content },
              finish_reason,
            },
          ],
        };
        controller.enqueue(encoder.encode(formatSse(null, JSON.stringify(chunk))));
      };

      const sendTool = (evt: HermesToolProgressEvent) => {
        controller.enqueue(
          encoder.encode(formatSse('hermes.tool.progress', JSON.stringify(evt))),
        );
      };

      const started = new Date().toISOString();
      let replyText = '';

      if (lower.includes('restart') || lower.includes('immich')) {
        const containerName = lower.includes('plex') ? 'plex' : 'immich-server';
        const tcId = `tc-restart-${Date.now()}`;
        sendTool({
          type: 'hermes.tool.progress',
          tool_call_id: tcId,
          tool_name: 'pigeoncoop.restart_container',
          server: 'mcp-pigeoncoop',
          status: 'running',
          summary: `Preparing gated restart for ${containerName}`,
          started_at: started,
        });
        await sleep(420);

        const approval = queueMockApproval({
          server: 'mcp-pigeoncoop',
          tool_name: 'pigeoncoop.restart_container',
          args: {
            container: containerName,
            reason: `Requested via chat by ${auth.userLogin}`,
            timeout_seconds: 15,
          },
          summary: `Restart container ${containerName} (graceful timeout 15s)`,
          risk_level: 'high',
          channel: 'chat',
        });

        sendTool({
          type: 'hermes.tool.progress',
          tool_call_id: tcId,
          tool_name: 'pigeoncoop.restart_container',
          server: 'mcp-pigeoncoop',
          status: 'awaiting_approval',
          summary: `Waiting for approval to restart ${containerName}`,
          approval_id: approval.id,
          started_at: started,
        });

        replyText = `I've queued a graceful restart for \`${containerName}\` under approval **${approval.id}**. Review and sign off in the Approvals tab whenever you're ready — I won't touch the container until you say the word.`;
      } else if (lower.includes('email') || lower.includes('send') || lower.includes('mail')) {
        const tcId = `tc-mail-${Date.now()}`;
        sendTool({
          type: 'hermes.tool.progress',
          tool_call_id: tcId,
          tool_name: 'gmail.send_email',
          server: 'mcp-google-workspace',
          status: 'running',
          summary: 'Drafting outbound Gmail message via approval-gate',
          started_at: started,
        });
        await sleep(380);

        const approval = queueMockApproval({
          server: 'mcp-google-workspace',
          tool_name: 'gmail.send_email',
          args: {
            to: 'ops@pigeoncoop.local',
            subject: 'Quick follow-up from Matt',
            body: lastUserMsg,
          },
          summary: 'Send outbound email drafted from chat request',
          risk_level: 'high',
          channel: 'chat',
        });

        sendTool({
          type: 'hermes.tool.progress',
          tool_call_id: tcId,
          tool_name: 'gmail.send_email',
          server: 'mcp-google-workspace',
          status: 'awaiting_approval',
          summary: 'Outbound email held by approval-gate',
          approval_id: approval.id,
          started_at: started,
        });

        replyText = `I've drafted the message and placed it in the Approval Queue (**${approval.id}**). You can inspect or edit the JSON arguments before letting it leave the coop.`;
      } else if (lower.includes('coop') || lower.includes('health') || lower.includes('docker') || lower.includes('status')) {
        const tcId = `tc-health-${Date.now()}`;
        sendTool({
          type: 'hermes.tool.progress',
          tool_call_id: tcId,
          tool_name: 'pigeoncoop.get_health',
          server: 'mcp-pigeoncoop',
          status: 'running',
          summary: 'Querying PigeonCoop container health via docker-socket-proxy',
          started_at: started,
        });
        await sleep(360);
        const snap = getMockPigeonCoopHealth();
        sendTool({
          type: 'hermes.tool.progress',
          tool_call_id: tcId,
          tool_name: 'pigeoncoop.get_health',
          server: 'mcp-pigeoncoop',
          status: 'completed',
          summary: `Coop status: ${snap.status} (${snap.metrics.containers_running}/${snap.metrics.containers_total} running)`,
          started_at: started,
          completed_at: new Date().toISOString(),
          duration_ms: 360,
        });

        const unhealthy = snap.containers.filter((c) => c.health === 'unhealthy');
        replyText =
          unhealthy.length > 0
            ? `PigeonCoop is **${snap.status}** — CPU at ${snap.metrics.cpu_percent}%, RAM at ${snap.metrics.memory_percent}%, and ${snap.metrics.containers_running}/${snap.metrics.containers_total} containers running with zero public host ports. One wrinkle spotted from the ledge: \`${unhealthy[0].name}\` is reporting unhealthy (${unhealthy[0].status_text}). Say the word and I'll queue a restart.`
            : `The coop is **nominal**, sir. All ${snap.metrics.containers_running} containers are healthy, CPU is idling at ${snap.metrics.cpu_percent}%, and zero host ports are exposed.`;
      } else {
        const tcId = `tc-inbox-${Date.now()}`;
        sendTool({
          type: 'hermes.tool.progress',
          tool_call_id: tcId,
          tool_name: 'gmail.list_threads',
          server: 'mcp-google-workspace',
          status: 'running',
          summary: 'Checking recent inbox & calendar context',
          started_at: started,
        });
        await sleep(320);
        sendTool({
          type: 'hermes.tool.progress',
          tool_call_id: tcId,
          tool_name: 'gmail.list_threads',
          server: 'mcp-google-workspace',
          status: 'completed',
          summary: 'Read-only context refreshed',
          started_at: started,
          completed_at: new Date().toISOString(),
          duration_ms: 320,
        });

        replyText = `At your service, Matt. I've pecked through the latest telemetry and your morning queue — two approvals are awaiting your eye (the FiberCoop static IP reply and Thursday's calendar shift), and \`immich-server\` could use a gentle restart when you're ready. What would you like me to tackle first?`;
      }

      const words = replyText.split(/(\s+)/);
      for (let i = 0; i < words.length; i += 3) {
        const piece = words.slice(i, i + 3).join('');
        sendChunk(piece);
        await sleep(28);
      }

      sendChunk('', 'stop');
      controller.enqueue(encoder.encode(formatSse(null, '[DONE]')));
      controller.close();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}

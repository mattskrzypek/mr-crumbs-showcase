import { NextRequest, NextResponse } from 'next/server';
import { isMockMode, verifyTailscaleUser } from '@/lib/auth';
import type { ContainerRestartRequest } from '@/lib/contracts';
import { queueMockApproval } from '@/lib/mock-store';

/**
 * Approval-gated container restart entry point.
 * NEVER bypasses approval-gate: always queues a pending ApprovalRequest.
 */
export async function POST(req: NextRequest) {
  const auth = verifyTailscaleUser(req);
  if (!auth.allowed && auth.response) {
    return auth.response;
  }

  let body: ContainerRestartRequest;
  try {
    body = (await req.json()) as ContainerRestartRequest;
  } catch {
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }

  if (!body.container?.trim()) {
    return NextResponse.json({ error: 'missing_container' }, { status: 400 });
  }

  const timeoutSeconds = Math.min(Math.max(1, body.timeout_seconds ?? 15), 60);
  const reason = body.reason?.trim() || `Restart requested from PigeonCoop UI by ${auth.userLogin}`;

  if (isMockMode()) {
    const approval = queueMockApproval({
      server: 'mcp-pigeoncoop',
      tool_name: 'pigeoncoop.restart_container',
      args: {
        container: body.container.trim(),
        reason,
        timeout_seconds: timeoutSeconds,
      },
      summary: `Restart container ${body.container.trim()} (${reason})`,
      risk_level: 'high',
      channel: 'chat',
    });

    return NextResponse.json({ approval, gated: true }, { status: 202 });
  }

  const gateUrl = (process.env.APPROVAL_GATE_URL || 'http://approval-gate:8700').replace(
    /\/$/,
    '',
  );
  const secret = process.env.APPROVAL_GATE_SECRET;

  try {
    const res = await fetch(`${gateUrl}/api/approvals`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(secret ? { Authorization: `Bearer ${secret}` } : {}),
        'Tailscale-User-Login': auth.userLogin,
      },
      body: JSON.stringify({
        server: 'mcp-pigeoncoop',
        tool_name: 'pigeoncoop.restart_container',
        args: {
          container: body.container.trim(),
          reason,
          timeout_seconds: timeoutSeconds,
        },
        summary: `Restart container ${body.container.trim()} (${reason})`,
      }),
    });

    const data = await res.json().catch(() => ({}));
    return NextResponse.json(data, { status: res.status });
  } catch (err) {
    return NextResponse.json(
      {
        error: 'approval_gate_unreachable',
        detail: err instanceof Error ? err.message : 'Unable to queue gated restart',
      },
      { status: 502 },
    );
  }
}

import { NextRequest, NextResponse } from 'next/server';
import { isMockMode, verifyTailscaleUser } from '@/lib/auth';
import { getMockHomeserverHealth } from '@/lib/mock-store';

export async function GET(req: NextRequest) {
  const auth = verifyTailscaleUser(req);
  if (!auth.allowed && auth.response) {
    return auth.response;
  }

  if (isMockMode()) {
    return NextResponse.json(getMockHomeserverHealth());
  }

  const gateUrl = (process.env.APPROVAL_GATE_URL || 'http://approval-gate:8700').replace(
    /\/$/,
    '',
  );
  const mcpUrl = (process.env.MCP_HOMESERVER_URL || 'http://mcp-homeserver:8720').replace(
    /\/$/,
    '',
  );
  const secret = process.env.APPROVAL_GATE_SECRET;

  try {
    // Prefer approval-gate proxied read or mcp-homeserver health snapshot endpoint
    const target = `${mcpUrl}/api/health-snapshot`;
    const res = await fetch(target, {
      headers: {
        ...(secret ? { Authorization: `Bearer ${secret}` } : {}),
        'Tailscale-User-Login': auth.userLogin,
      },
      cache: 'no-store',
    });

    if (res.ok) {
      const data = await res.json();
      return NextResponse.json(data);
    }

    // Fallback: report degraded status without crashing UI
    return NextResponse.json(
      {
        error: 'homeserver_unavailable',
        upstream_status: res.status,
        gate_url: gateUrl,
      },
      { status: 502 },
    );
  } catch (err) {
    return NextResponse.json(
      {
        error: 'homeserver_unreachable',
        detail: err instanceof Error ? err.message : 'Failed to query Homeserver health',
      },
      { status: 502 },
    );
  }
}

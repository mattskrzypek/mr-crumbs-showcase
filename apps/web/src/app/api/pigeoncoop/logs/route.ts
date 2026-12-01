import { NextRequest, NextResponse } from 'next/server';
import { isMockMode, verifyTailscaleUser } from '@/lib/auth';
import { PIGEONCOOP_DEFAULT_LOG_LINES, PIGEONCOOP_MAX_LOG_LINES } from '@/lib/contracts';
import { getMockContainerLogs } from '@/lib/mock-store';

export async function GET(req: NextRequest) {
  const auth = verifyTailscaleUser(req);
  if (!auth.allowed && auth.response) {
    return auth.response;
  }

  const container = req.nextUrl.searchParams.get('container')?.trim();
  if (!container) {
    return NextResponse.json({ error: 'missing_container' }, { status: 400 });
  }

  const tailRaw = Number(req.nextUrl.searchParams.get('tail') ?? PIGEONCOOP_DEFAULT_LOG_LINES);
  const tail = Number.isFinite(tailRaw)
    ? Math.min(Math.max(1, Math.round(tailRaw)), PIGEONCOOP_MAX_LOG_LINES)
    : PIGEONCOOP_DEFAULT_LOG_LINES;

  if (isMockMode()) {
    return NextResponse.json(getMockContainerLogs(container, tail));
  }

  const mcpUrl = (process.env.MCP_PIGEONCOOP_URL || 'http://mcp-pigeoncoop:8720').replace(
    /\/$/,
    '',
  );
  try {
    const res = await fetch(
      `${mcpUrl}/api/containers/${encodeURIComponent(container)}/logs?tail=${tail}`,
      {
        headers: { 'Tailscale-User-Login': auth.userLogin },
        cache: 'no-store',
      },
    );
    const data = await res.json().catch(() => ({}));
    return NextResponse.json(data, { status: res.status });
  } catch (err) {
    return NextResponse.json(
      {
        error: 'pigeoncoop_logs_unreachable',
        detail: err instanceof Error ? err.message : 'Unable to fetch logs',
      },
      { status: 502 },
    );
  }
}

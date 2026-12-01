import { NextRequest, NextResponse } from 'next/server';
import { isMockMode, verifyTailscaleUser } from '@/lib/auth';
import type { ApproveRequestBody } from '@/lib/contracts';
import { approveMockRequest } from '@/lib/mock-store';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = verifyTailscaleUser(req);
  if (!auth.allowed && auth.response) {
    return auth.response;
  }

  const { id } = await context.params;
  let body: ApproveRequestBody = {};
  try {
    body = (await req.json()) as ApproveRequestBody;
  } catch {
    // Optional body
  }

  if (isMockMode()) {
    const updated = approveMockRequest(id, auth.userLogin, body.edited_args, body.note);
    if (!updated) {
      return NextResponse.json({ error: 'not_found' }, { status: 404 });
    }
    return NextResponse.json({ approval: updated });
  }

  const gateUrl = (process.env.APPROVAL_GATE_URL || 'http://approval-gate:8700').replace(
    /\/$/,
    '',
  );
  const secret = process.env.APPROVAL_GATE_SECRET;

  try {
    const res = await fetch(`${gateUrl}/api/approvals/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(secret ? { Authorization: `Bearer ${secret}` } : {}),
        'Tailscale-User-Login': auth.userLogin,
      },
      body: JSON.stringify(body),
    });

    const data = await res.json().catch(() => ({}));
    return NextResponse.json(data, { status: res.status });
  } catch (err) {
    return NextResponse.json(
      {
        error: 'approval_gate_unreachable',
        detail: err instanceof Error ? err.message : 'Unable to reach approval-gate',
      },
      { status: 502 },
    );
  }
}

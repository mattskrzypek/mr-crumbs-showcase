import { NextRequest, NextResponse } from 'next/server';
import { isMockMode, verifyTailscaleUser } from '@/lib/auth';
import { getMockStore } from '@/lib/mock-store';

export async function GET(req: NextRequest) {
  const auth = verifyTailscaleUser(req);
  if (!auth.allowed && auth.response) {
    return auth.response;
  }

  const statusParam = req.nextUrl.searchParams.get('status') || 'all';
  const includeAudit = req.nextUrl.searchParams.get('include_audit') === 'true';

  if (isMockMode()) {
    const store = getMockStore();
    const filtered =
      statusParam === 'all'
        ? store.approvals
        : store.approvals.filter((a) => a.status === statusParam);

    return NextResponse.json({
      approvals: filtered,
      total: filtered.length,
      ...(includeAudit ? { audit: store.audit } : {}),
    });
  }

  const gateUrl = (process.env.APPROVAL_GATE_URL || 'http://approval-gate:8700').replace(
    /\/$/,
    '',
  );
  const secret = process.env.APPROVAL_GATE_SECRET;
  const headers: HeadersInit = {
    ...(secret ? { Authorization: `Bearer ${secret}` } : {}),
    'Tailscale-User-Login': auth.userLogin,
  };

  try {
    const qs = statusParam !== 'all' ? `?status=${encodeURIComponent(statusParam)}` : '';
    const [listRes, auditRes] = await Promise.all([
      fetch(`${gateUrl}/api/approvals${qs}`, { headers, cache: 'no-store' }),
      includeAudit
        ? fetch(`${gateUrl}/api/approvals/audit?limit=40`, { headers, cache: 'no-store' })
        : Promise.resolve(null),
    ]);

    if (!listRes.ok) {
      return NextResponse.json(
        { error: 'approval_gate_error', status: listRes.status },
        { status: listRes.status },
      );
    }

    const listData = await listRes.json();
    let auditData: { entries?: unknown[] } | null = null;
    if (auditRes && auditRes.ok) {
      auditData = await auditRes.json();
    }

    return NextResponse.json({
      ...listData,
      ...(auditData ? { audit: auditData.entries ?? [] } : {}),
    });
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

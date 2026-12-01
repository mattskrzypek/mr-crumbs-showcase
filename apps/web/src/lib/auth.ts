import { NextRequest, NextResponse } from 'next/server';

export function isMockMode(): boolean {
  return process.env.NEXT_PUBLIC_MOCK_MODE === 'true';
}

export interface TailscaleAuthResult {
  allowed: boolean;
  userLogin: string;
  response?: NextResponse;
}

/**
 * Validates the `Tailscale-User-Login` header injected by Tailscale Serve
 * when `TS_ALLOWED_USERS` is configured and mock mode is disabled.
 */
export function verifyTailscaleUser(req: NextRequest): TailscaleAuthResult {
  const headerLogin = req.headers.get('tailscale-user-login')?.trim() || '';

  if (isMockMode()) {
    return {
      allowed: true,
      userLogin: headerLogin || 'matt@pigeoncoop.ts.net',
    };
  }

  const allowedRaw = process.env.TS_ALLOWED_USERS?.trim();
  if (!allowedRaw) {
    return {
      allowed: true,
      userLogin: headerLogin || 'tailnet-user',
    };
  }

  const allowedUsers = allowedRaw
    .split(',')
    .map((u) => u.trim().toLowerCase())
    .filter(Boolean);

  if (!headerLogin || !allowedUsers.includes(headerLogin.toLowerCase())) {
    return {
      allowed: false,
      userLogin: headerLogin,
      response: NextResponse.json(
        {
          error: 'forbidden',
          message: 'Tailscale-User-Login is missing or not authorized for Mr. Crumbs.',
        },
        { status: 403 },
      ),
    };
  }

  return {
    allowed: true,
    userLogin: headerLogin,
  };
}

import { NextResponse } from 'next/server';
import type { HealthResponse } from '@/lib/contracts';
import { isMockMode } from '@/lib/auth';
import { getMockStore } from '@/lib/mock-store';

export async function GET() {
  const store = getMockStore();
  const payload: HealthResponse = {
    status: 'ok',
    service: 'crumbs-web',
    version: '0.1.0',
    timestamp: new Date().toISOString(),
    uptime_seconds: Math.floor((Date.now() - store.startedAt) / 1000),
    checks: {
      mode: 'ok',
      ...(isMockMode() ? { mock_store: 'ok' } : {}),
    },
  };
  return NextResponse.json(payload);
}

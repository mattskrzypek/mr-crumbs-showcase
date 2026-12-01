import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApprovalStore } from '../db.js';
import { ApprovalGateService } from '../gate.js';
import { PolicyEngine } from '../policy.js';
import { createApprovalServer } from '../server.js';
import { HttpUpstreamExecutor } from '../upstream.js';
import type {
  ApproveResponse,
  GetApprovalResponse,
  HealthResponse,
  ListApprovalsResponse,
  ListAuditResponse,
  McpToolCallResponse,
  RejectResponse,
} from '../types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const POLICY_PATH = resolve(__dirname, '..', '..', 'policy.yaml');

interface UpstreamCallRecord {
  server: string;
  tool_name: string;
  args: Record<string, unknown>;
}

interface TestHarness {
  baseUrl: string;
  secret: string;
  calls: UpstreamCallRecord[];
  advanceClockMs: (deltaMs: number) => void;
  close: () => Promise<void>;
}

async function startMockUpstream(
  serverName: string,
  calls: UpstreamCallRecord[],
): Promise<{ server: Server; url: string }> {
  const srv = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as {
        tool_name?: string;
        args?: Record<string, unknown>;
      };
      const tool_name = body.tool_name ?? 'unknown';
      const args = body.args ?? {};
      calls.push({ server: serverName, tool_name, args });

      const payload = JSON.stringify({
        ok: true,
        server: serverName,
        tool_name,
        echoed_args: args,
      });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(payload);
    });
  });

  await new Promise<void>((resolveListen) => srv.listen(0, '127.0.0.1', resolveListen));
  const addr = srv.address() as AddressInfo;
  return { server: srv, url: `http://127.0.0.1:${addr.port}` };
}

async function createHarness(options: { secret?: string; defaultTtlSeconds?: number } = {}): Promise<TestHarness> {
  const secret = options.secret ?? 'test-gate-secret-123';
  const calls: UpstreamCallRecord[] = [];
  let currentTimeMs = Date.parse('2026-12-01T12:00:00.000Z');

  const mockPigeoncoop = await startMockUpstream('pigeoncoop', calls);
  const mockGoogle = await startMockUpstream('google-workspace', calls);

  const policy = PolicyEngine.fromFile(POLICY_PATH, options.defaultTtlSeconds ?? 600);
  const store = new ApprovalStore(':memory:');
  const upstream = new HttpUpstreamExecutor({
    servers: {
      pigeoncoop: mockPigeoncoop.url,
      'google-workspace': mockGoogle.url,
    },
  });

  const gate = new ApprovalGateService(store, policy, upstream, {
    expirationSweepIntervalMs: 0,
    now: () => new Date(currentTimeMs),
  });

  const appServer = createApprovalServer({
    gate,
    store,
    policy,
    secret,
  });

  await new Promise<void>((resolveListen) => appServer.listen(0, '127.0.0.1', resolveListen));
  const addr = appServer.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    secret,
    calls,
    advanceClockMs: (deltaMs: number) => {
      currentTimeMs += deltaMs;
    },
    close: async () => {
      gate.stop();
      await Promise.all([
        new Promise<void>((r) => appServer.close(() => r())),
        new Promise<void>((r) => mockPigeoncoop.server.close(() => r())),
        new Promise<void>((r) => mockGoogle.server.close(() => r())),
      ]);
      store.close();
    },
  };
}

describe('Approval Gate Integration', () => {
  let harness: TestHarness | null = null;

  afterEach(async () => {
    if (harness) {
      await harness.close();
      harness = null;
    }
  });

  it('keeps /health open and enforces APPROVAL_GATE_SECRET on protected endpoints', async () => {
    harness = await createHarness();

    // /health works without secret
    const healthRes = await fetch(`${harness.baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as HealthResponse;
    assert.equal(health.status, 'ok');
    assert.equal(health.service, 'approval-gate');
    assert.equal(health.checks?.sqlite, 'ok');
    assert.equal(health.checks?.policy, 'ok');

    // /api/approvals fails without secret
    const unauthRes = await fetch(`${harness.baseUrl}/api/approvals`);
    assert.equal(unauthRes.status, 401);

    // Bearer auth succeeds
    const bearerRes = await fetch(`${harness.baseUrl}/api/approvals`, {
      headers: { Authorization: `Bearer ${harness.secret}` },
    });
    assert.equal(bearerRes.status, 200);

    // X-Approval-Secret succeeds
    const xHeaderRes = await fetch(`${harness.baseUrl}/api/approvals`, {
      headers: { 'X-Approval-Secret': harness.secret },
    });
    assert.equal(xHeaderRes.status, 200);

    // X-Approval-Gate-Secret (Hermes config.yaml) succeeds
    const xGateRes = await fetch(`${harness.baseUrl}/api/approvals`, {
      headers: { 'X-Approval-Gate-Secret': harness.secret },
    });
    assert.equal(xGateRes.status, 200);
  });

  it('auto-allows read-only tools immediately and records them in the audit log', async () => {
    harness = await createHarness();

    const callRes = await fetch(`${harness.baseUrl}/mcp/pigeoncoop/call`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Approval-Secret': harness.secret,
      },
      body: JSON.stringify({
        tool_name: 'pigeoncoop_list_containers',
        args: { include_stopped: false },
        requested_by: 'hermes-agent',
      }),
    });

    assert.equal(callRes.status, 200);
    const payload = (await callRes.json()) as McpToolCallResponse;
    assert.equal(payload.status, 'executed');
    assert.equal(payload.policy_action, 'allow');
    assert.equal(harness.calls.length, 1);
    assert.equal(harness.calls[0]?.tool_name, 'pigeoncoop_list_containers');

    // Verify audit log recorded tool_auto_allowed
    const auditRes = await fetch(`${harness.baseUrl}/api/approvals/audit?event_type=tool_auto_allowed`, {
      headers: { 'X-Approval-Secret': harness.secret },
    });
    assert.equal(auditRes.status, 200);
    const audit = (await auditRes.json()) as ListAuditResponse;
    assert.equal(audit.total, 1);
    assert.equal(audit.entries[0]?.tool_name, 'pigeoncoop_list_containers');
    assert.equal(audit.entries[0]?.status, 'allowed');
  });

  it('blocks write tools in SQLite until approved, then executes upstream and audits lifecycle', async () => {
    harness = await createHarness();

    const callRes = await fetch(`${harness.baseUrl}/mcp/pigeoncoop/call`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Approval-Secret': harness.secret,
      },
      body: JSON.stringify({
        tool_name: 'pigeoncoop_restart_container',
        args: { container_name: 'plex' },
        summary: 'Restart plex container',
        channel: 'chat',
      }),
    });

    assert.equal(callRes.status, 202);
    const queued = (await callRes.json()) as McpToolCallResponse;
    assert.equal(queued.status, 'awaiting_approval');
    assert.ok(queued.approval_id);
    assert.equal(harness.calls.length, 0, 'Upstream MUST NOT be called before approval');

    // Listed under pending approvals
    const listRes = await fetch(`${harness.baseUrl}/api/approvals?status=pending`, {
      headers: { 'X-Approval-Secret': harness.secret },
    });
    const list = (await listRes.json()) as ListApprovalsResponse;
    assert.equal(list.total, 1);
    assert.equal(list.approvals[0]?.id, queued.approval_id);

    // Human approves via REST API with Tailscale-User-Login
    const approveRes = await fetch(`${harness.baseUrl}/api/approvals/${queued.approval_id}/approve`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Approval-Secret': harness.secret,
        'Tailscale-User-Login': 'matt@pigeoncoop.ts.net',
      },
      body: JSON.stringify({ note: 'Go ahead, restart plex' }),
    });

    assert.equal(approveRes.status, 200);
    const approved = (await approveRes.json()) as ApproveResponse;
    assert.equal(approved.approval.status, 'executed');
    assert.equal(approved.approval.decided_by, 'matt@pigeoncoop.ts.net');
    assert.equal(approved.approval.decision_reason, 'Go ahead, restart plex');
    assert.equal(harness.calls.length, 1);
    assert.deepEqual(harness.calls[0]?.args, { container_name: 'plex' });

    // Audit trail contains approval_requested, approval_approved, tool_executed
    const auditRes = await fetch(`${harness.baseUrl}/api/approvals/audit`, {
      headers: { 'X-Approval-Secret': harness.secret },
    });
    const audit = (await auditRes.json()) as ListAuditResponse;
    const events = audit.entries.map((e) => e.event_type);
    assert.ok(events.includes('approval_requested'));
    assert.ok(events.includes('approval_approved'));
    assert.ok(events.includes('tool_executed'));
  });

  it('forwards edited_args when human approves with edits', async () => {
    harness = await createHarness();

    const callRes = await fetch(`${harness.baseUrl}/mcp/call`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Approval-Secret': harness.secret,
      },
      body: JSON.stringify({
        server: 'google-workspace',
        tool_name: 'gmail_send_message',
        args: {
          to: 'team@example.com',
          subject: 'Draft subject',
          body: 'Original body',
        },
        summary: 'Send email to team@example.com',
      }),
    });

    assert.equal(callRes.status, 202);
    const queued = (await callRes.json()) as McpToolCallResponse;
    assert.ok(queued.approval_id);
    assert.equal(harness.calls.length, 0);

    const editedArgs = {
      to: 'matt@example.com',
      subject: 'Edited subject',
      body: 'Approved edited body',
    };

    const approveRes = await fetch(`${harness.baseUrl}/api/approvals/${queued.approval_id}/approve`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Approval-Secret': harness.secret,
        'Tailscale-User-Login': 'matt@pigeoncoop.ts.net',
      },
      body: JSON.stringify({
        edited_args: editedArgs,
        note: 'Changed recipient to myself first',
      }),
    });

    assert.equal(approveRes.status, 200);
    const approved = (await approveRes.json()) as ApproveResponse;
    assert.equal(approved.approval.status, 'executed');
    assert.deepEqual(approved.approval.original_args, {
      to: 'team@example.com',
      subject: 'Draft subject',
      body: 'Original body',
    });
    assert.deepEqual(approved.approval.edited_args, editedArgs);
    assert.equal(harness.calls.length, 1);
    assert.deepEqual(harness.calls[0]?.args, editedArgs);
  });

  it('never executes upstream when a pending request is rejected', async () => {
    harness = await createHarness();

    const callRes = await fetch(`${harness.baseUrl}/mcp/google-workspace/call`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Approval-Secret': harness.secret,
      },
      body: JSON.stringify({
        tool_name: 'drive_share_file',
        args: { file_id: 'abc123', role: 'writer', email: 'external@example.com' },
      }),
    });

    assert.equal(callRes.status, 202);
    const queued = (await callRes.json()) as McpToolCallResponse;
    assert.equal(queued.approval?.risk_level, 'critical');

    const rejectRes = await fetch(`${harness.baseUrl}/api/approvals/${queued.approval_id}/reject`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Approval-Secret': harness.secret,
        'Tailscale-User-Login': 'matt@pigeoncoop.ts.net',
      },
      body: JSON.stringify({ reason: 'Do not share externally' }),
    });

    assert.equal(rejectRes.status, 200);
    const rejected = (await rejectRes.json()) as RejectResponse;
    assert.equal(rejected.approval.status, 'rejected');
    assert.equal(rejected.approval.decision_reason, 'Do not share externally');
    assert.equal(harness.calls.length, 0, 'Rejected tool MUST NEVER execute upstream');

    // Subsequent approve attempt must fail with 409 Conflict
    const lateApprove = await fetch(`${harness.baseUrl}/api/approvals/${queued.approval_id}/approve`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Approval-Secret': harness.secret,
      },
      body: JSON.stringify({}),
    });
    assert.equal(lateApprove.status, 409);
    assert.equal(harness.calls.length, 0);
  });

  it('expires pending requests past TTL (fail-closed) and blocks late approval', async () => {
    harness = await createHarness({ defaultTtlSeconds: 600 });

    const callRes = await fetch(`${harness.baseUrl}/mcp/pigeoncoop/call`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Approval-Secret': harness.secret,
      },
      body: JSON.stringify({
        tool_name: 'pigeoncoop_restart_container',
        args: { container_name: 'sonarr' },
      }),
    });

    assert.equal(callRes.status, 202);
    const queued = (await callRes.json()) as McpToolCallResponse;
    assert.ok(queued.approval_id);

    // Advance clock past the 600s TTL
    harness.advanceClockMs(601_000);

    // Fetching detail reflects expired status
    const detailRes = await fetch(`${harness.baseUrl}/api/approvals/${queued.approval_id}`, {
      headers: { 'X-Approval-Secret': harness.secret },
    });
    assert.equal(detailRes.status, 200);
    const detail = (await detailRes.json()) as GetApprovalResponse;
    assert.equal(detail.approval.status, 'expired');

    // Attempting to approve an expired request fails closed with 409
    const approveRes = await fetch(`${harness.baseUrl}/api/approvals/${queued.approval_id}/approve`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Approval-Secret': harness.secret,
      },
      body: JSON.stringify({}),
    });
    assert.equal(approveRes.status, 409);
    const errBody = (await approveRes.json()) as { code: string };
    assert.equal(errBody.code, 'approval_expired');
    assert.equal(harness.calls.length, 0, 'Expired tool MUST NEVER execute upstream');

    // Audit log has approval_expired event
    const auditRes = await fetch(`${harness.baseUrl}/api/approvals/audit?event_type=approval_expired`, {
      headers: { 'X-Approval-Secret': harness.secret },
    });
    const audit = (await auditRes.json()) as ListAuditResponse;
    assert.equal(audit.total, 1);
  });

  it('fails closed (require_approval) for unknown/unmapped tools', async () => {
    harness = await createHarness();

    const callRes = await fetch(`${harness.baseUrl}/mcp/pigeoncoop/call`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Approval-Secret': harness.secret,
      },
      body: JSON.stringify({
        tool_name: 'pigeoncoop_unmapped_dangerous_action',
        args: { force: true },
      }),
    });

    assert.equal(callRes.status, 202);
    const payload = (await callRes.json()) as McpToolCallResponse;
    assert.equal(payload.status, 'awaiting_approval');
    assert.equal(payload.policy_action, 'require_approval');
    assert.equal(payload.approval?.risk_level, 'high');
    assert.equal(harness.calls.length, 0);
  });

  it('supports wait=true long-poll until human approves', async () => {
    harness = await createHarness();

    // Start long-poll MCP call without awaiting yet
    const waitCallPromise = fetch(`${harness.baseUrl}/mcp/pigeoncoop/call?wait=true`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Approval-Secret': harness.secret,
      },
      body: JSON.stringify({
        tool_name: 'pigeoncoop_restart_container',
        args: { container_name: 'radarr' },
      }),
    });

    // Poll briefly until the pending approval appears in SQLite
    let approvalId: string | undefined;
    for (let i = 0; i < 20; i++) {
      const listRes = await fetch(`${harness.baseUrl}/api/approvals?status=pending`, {
        headers: { 'X-Approval-Secret': harness.secret },
      });
      const list = (await listRes.json()) as ListApprovalsResponse;
      if (list.approvals.length > 0) {
        approvalId = list.approvals[0]?.id;
        break;
      }
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.ok(approvalId, 'Pending approval should be created while waiter is blocked');

    // Approve it
    const approveRes = await fetch(`${harness.baseUrl}/api/approvals/${approvalId}/approve`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Approval-Secret': harness.secret,
        'Tailscale-User-Login': 'matt@pigeoncoop.ts.net',
      },
      body: JSON.stringify({}),
    });
    assert.equal(approveRes.status, 200);

    // Long-poll call should now resolve with 200 + execution result
    const waitRes = await waitCallPromise;
    assert.equal(waitRes.status, 200);
    const waitPayload = (await waitRes.json()) as McpToolCallResponse;
    assert.equal(waitPayload.status, 'executed');
    assert.equal(waitPayload.approval_id, approvalId);
    assert.equal(harness.calls.length, 1);
  });
});

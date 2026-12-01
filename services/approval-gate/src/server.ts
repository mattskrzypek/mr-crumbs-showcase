import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import type { ApprovalStore } from './db.js';
import {
  ApprovalGateService,
  GateConflictError,
  GateNotFoundError,
} from './gate.js';
import type { PolicyEngine } from './policy.js';
import type {
  ApprovalStatus,
  ApproveRequestBody,
  ApproveResponse,
  AuditEventType,
  GetApprovalResponse,
  HealthResponse,
  ListApprovalsResponse,
  ListAuditResponse,
  McpToolCallInput,
  RejectRequestBody,
  RejectResponse,
} from './types.js';

export const SERVICE_NAME = 'approval-gate';
export const SERVICE_VERSION = '0.1.0';

const MAX_BODY_BYTES = 1_048_576; // 1 MiB

const VALID_APPROVAL_STATUSES = new Set<string>([
  'pending',
  'approved',
  'rejected',
  'expired',
  'executed',
  'failed',
  'all',
]);

const VALID_AUDIT_EVENTS = new Set<string>([
  'tool_auto_allowed',
  'tool_denied_by_policy',
  'approval_requested',
  'approval_approved',
  'approval_rejected',
  'approval_expired',
  'tool_executed',
  'tool_failed',
]);

const VALID_CHANNELS = new Set<string>(['chat', 'voice', 'cron']);

export interface ApprovalServerConfig {
  gate: ApprovalGateService;
  store: ApprovalStore;
  policy: PolicyEngine;
  secret?: string;
  startedAtMs?: number;
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  });
  res.end(payload);
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function getHeaderString(req: IncomingMessage, name: string): string | undefined {
  const val = req.headers[name.toLowerCase()];
  if (typeof val === 'string' && val.trim().length > 0) return val.trim();
  if (Array.isArray(val) && val.length > 0 && val[0] && val[0].trim().length > 0) {
    return val[0].trim();
  }
  return undefined;
}

function checkAuth(req: IncomingMessage, secret?: string): boolean {
  if (!secret || secret.trim().length === 0) {
    return true;
  }

  const authHeader = getHeaderString(req, 'authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (constantTimeEquals(token, secret)) return true;
  }

  const xSecret = getHeaderString(req, 'x-approval-secret');
  if (xSecret && constantTimeEquals(xSecret, secret)) return true;

  const xGateSecret = getHeaderString(req, 'x-approval-gate-secret');
  if (xGateSecret && constantTimeEquals(xGateSecret, secret)) return true;

  return false;
}

function extractActor(req: IncomingMessage, fallback: string): string {
  return (
    getHeaderString(req, 'tailscale-user-login') ??
    getHeaderString(req, 'x-tailscale-user-login') ??
    getHeaderString(req, 'x-actor') ??
    fallback
  );
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

class HttpBadRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HttpBadRequestError';
  }
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      throw new HttpBadRequestError('Request body exceeds 1 MiB limit');
    }
    chunks.push(buf);
  }

  if (chunks.length === 0) {
    return {};
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (raw.length === 0) {
    return {};
  }

  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new HttpBadRequestError('Request body is not valid JSON');
  }
}

function parsePositiveInt(raw: string | null): number | undefined {
  if (raw === null || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new HttpBadRequestError(`Invalid positive integer parameter: "${raw}"`);
  }
  return parsed;
}

export function createApprovalServer(config: ApprovalServerConfig): Server {
  const startedAtMs = config.startedAtMs ?? Date.now();
  const { gate, store, policy, secret } = config;

  const handleRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = (req.method ?? 'GET').toUpperCase();
    const url = new URL(req.url ?? '/', 'http://localhost');
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    // 1. Health endpoint is always open for Docker/Unraid healthchecks
    if (method === 'GET' && pathname === '/health') {
      const sqliteOk = store.ping();
      const policyOk = policy.getRules().length > 0;
      const body: HealthResponse = {
        status: sqliteOk && policyOk ? 'ok' : 'degraded',
        service: SERVICE_NAME,
        version: SERVICE_VERSION,
        timestamp: new Date().toISOString(),
        uptime_seconds: Math.max(0, Math.floor((Date.now() - startedAtMs) / 1000)),
        checks: {
          sqlite: sqliteOk ? 'ok' : 'fail',
          policy: policyOk ? 'ok' : 'fail',
        },
      };
      sendJson(res, sqliteOk && policyOk ? 200 : 503, body);
      return;
    }

    // 2. Enforce APPROVAL_GATE_SECRET for all non-health endpoints
    if (!checkAuth(req, secret)) {
      sendJson(res, 401, {
        error: 'Unauthorized: missing or invalid approval gate secret',
      });
      return;
    }

    // 3. REST API: GET /api/approvals/audit (must match BEFORE /api/approvals/:id)
    if (method === 'GET' && pathname === '/api/approvals/audit') {
      const limit = parsePositiveInt(url.searchParams.get('limit'));
      const server = url.searchParams.get('server') ?? undefined;
      const eventTypeRaw = url.searchParams.get('event_type');
      let event_type: AuditEventType | undefined;
      if (eventTypeRaw) {
        if (!VALID_AUDIT_EVENTS.has(eventTypeRaw)) {
          throw new HttpBadRequestError(`Invalid event_type "${eventTypeRaw}"`);
        }
        event_type = eventTypeRaw as AuditEventType;
      }

      const result: ListAuditResponse = gate.listAudit({
        ...(limit !== undefined ? { limit } : {}),
        ...(server ? { server } : {}),
        ...(event_type ? { event_type } : {}),
      });
      sendJson(res, 200, result);
      return;
    }

    // 4. REST API: GET /api/approvals
    if (method === 'GET' && pathname === '/api/approvals') {
      const statusRaw = url.searchParams.get('status') ?? 'all';
      if (!VALID_APPROVAL_STATUSES.has(statusRaw)) {
        throw new HttpBadRequestError(`Invalid status filter "${statusRaw}"`);
      }
      const server = url.searchParams.get('server') ?? undefined;
      const limit = parsePositiveInt(url.searchParams.get('limit'));

      const result: ListApprovalsResponse = gate.listApprovals({
        status: statusRaw as ApprovalStatus | 'all',
        ...(server ? { server } : {}),
        ...(limit !== undefined ? { limit } : {}),
      });
      sendJson(res, 200, result);
      return;
    }

    // 5. REST API: POST /api/approvals/:id/approve
    const approveMatch = pathname.match(/^\/api\/approvals\/([^/]+)\/approve$/);
    if (method === 'POST' && approveMatch && approveMatch[1]) {
      const id = decodeURIComponent(approveMatch[1]);
      const rawBody = await readJsonBody(req);
      if (!isPlainObject(rawBody)) {
        throw new HttpBadRequestError('Approve request body must be a JSON object');
      }

      const body: ApproveRequestBody = {};
      if (rawBody.edited_args !== undefined) {
        if (!isPlainObject(rawBody.edited_args)) {
          throw new HttpBadRequestError('"edited_args" must be a JSON object');
        }
        body.edited_args = rawBody.edited_args;
      }
      if (rawBody.note !== undefined) {
        if (typeof rawBody.note !== 'string') {
          throw new HttpBadRequestError('"note" must be a string');
        }
        body.note = rawBody.note;
      }

      const actor = extractActor(req, 'local-user');
      const approval = await gate.approve(id, actor, body);
      const response: ApproveResponse = { approval };
      sendJson(res, 200, response);
      return;
    }

    // 6. REST API: POST /api/approvals/:id/reject
    const rejectMatch = pathname.match(/^\/api\/approvals\/([^/]+)\/reject$/);
    if (method === 'POST' && rejectMatch && rejectMatch[1]) {
      const id = decodeURIComponent(rejectMatch[1]);
      const rawBody = await readJsonBody(req);
      if (!isPlainObject(rawBody)) {
        throw new HttpBadRequestError('Reject request body must be a JSON object');
      }

      const body: RejectRequestBody = {};
      if (rawBody.reason !== undefined) {
        if (typeof rawBody.reason !== 'string') {
          throw new HttpBadRequestError('"reason" must be a string');
        }
        body.reason = rawBody.reason;
      }

      const actor = extractActor(req, 'local-user');
      const approval = gate.reject(id, actor, body);
      const response: RejectResponse = { approval };
      sendJson(res, 200, response);
      return;
    }

    // 7. REST API: GET /api/approvals/:id
    const detailMatch = pathname.match(/^\/api\/approvals\/([^/]+)$/);
    if (method === 'GET' && detailMatch && detailMatch[1]) {
      const id = decodeURIComponent(detailMatch[1]);
      const approval = gate.getApproval(id);
      const response: GetApprovalResponse = { approval };
      sendJson(res, 200, response);
      return;
    }

    // 8. MCP Proxy: POST /mcp/call, POST /mcp/:server/call, POST /mcp/:server
    const mcpServerCallMatch = pathname.match(/^\/mcp\/([^/]+)\/call$/);
    const mcpServerRootMatch = pathname.match(/^\/mcp\/([^/]+)$/);
    const isGenericMcpCall = pathname === '/mcp/call';

    if (method === 'POST' && (isGenericMcpCall || mcpServerCallMatch || mcpServerRootMatch)) {
      const rawBody = await readJsonBody(req);
      if (!isPlainObject(rawBody)) {
        throw new HttpBadRequestError('MCP call body must be a JSON object');
      }

      const pathServer = mcpServerCallMatch?.[1]
        ? decodeURIComponent(mcpServerCallMatch[1])
        : !isGenericMcpCall && mcpServerRootMatch?.[1]
          ? decodeURIComponent(mcpServerRootMatch[1])
          : undefined;

      // Support JSON-RPC 2.0 MCP transport on POST /mcp/:server (used by Hermes config.yaml)
      if (rawBody.jsonrpc === '2.0' && typeof rawBody.method === 'string') {
        const rpcId = rawBody.id ?? null;
        const rpcMethod = rawBody.method;

        if (rpcMethod === 'tools/list') {
          if (!pathServer) {
            sendJson(res, 400, {
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32602, message: 'Server name required in path for tools/list' },
            });
            return;
          }
          const toolsResult = await gate.listUpstreamTools(pathServer);
          sendJson(res, 200, { jsonrpc: '2.0', id: rpcId, result: toolsResult });
          return;
        }

        if (rpcMethod === 'tools/call') {
          const params = isPlainObject(rawBody.params) ? rawBody.params : {};
          const toolName = typeof params.name === 'string' ? params.name : '';
          const args = isPlainObject(params.arguments) ? params.arguments : {};
          const server = pathServer ?? (typeof params.server === 'string' ? params.server : '');

          if (!server || !toolName) {
            sendJson(res, 400, {
              jsonrpc: '2.0',
              id: rpcId,
              error: { code: -32602, message: 'Missing server or params.name in tools/call' },
            });
            return;
          }

          const waitParam = url.searchParams.get('wait') !== 'false';
          const outcome = await gate.handleToolCall({
            server,
            tool_name: toolName,
            args,
            requested_by: extractActor(req, 'hermes-agent'),
            wait: waitParam,
          });

          if (outcome.status === 'executed') {
            sendJson(res, 200, { jsonrpc: '2.0', id: rpcId, result: outcome.result });
          } else {
            sendJson(res, 200, {
              jsonrpc: '2.0',
              id: rpcId,
              error: {
                code: -32001,
                message: outcome.error ?? `Tool call ${outcome.status}`,
                data: outcome,
              },
            });
          }
          return;
        }

        sendJson(res, 400, {
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32601, message: `Unsupported MCP JSON-RPC method "${rpcMethod}"` },
        });
        return;
      }

      // Standard HTTP MCP proxy call
      const server =
        pathServer ??
        (typeof rawBody.server === 'string' && rawBody.server.trim().length > 0
          ? rawBody.server.trim()
          : '');

      if (!server) {
        throw new HttpBadRequestError('Missing required "server" field');
      }

      const toolName =
        typeof rawBody.tool_name === 'string' && rawBody.tool_name.trim().length > 0
          ? rawBody.tool_name.trim()
          : typeof rawBody.tool === 'string' && rawBody.tool.trim().length > 0
            ? rawBody.tool.trim()
            : '';

      if (!toolName) {
        throw new HttpBadRequestError('Missing required "tool_name" field');
      }

      const rawArgs = rawBody.args ?? rawBody.arguments ?? {};
      if (!isPlainObject(rawArgs)) {
        throw new HttpBadRequestError('"args" must be a JSON object');
      }

      const waitQuery = url.searchParams.get('wait');
      const wait =
        waitQuery !== null
          ? waitQuery === 'true' || waitQuery === '1'
          : typeof rawBody.wait === 'boolean'
            ? rawBody.wait
            : false;

      let channel: 'chat' | 'voice' | 'cron' | undefined;
      if (rawBody.channel !== undefined) {
        if (typeof rawBody.channel !== 'string' || !VALID_CHANNELS.has(rawBody.channel)) {
          throw new HttpBadRequestError(`Invalid channel "${String(rawBody.channel)}"`);
        }
        channel = rawBody.channel as 'chat' | 'voice' | 'cron';
      }

      const input: McpToolCallInput = {
        server,
        tool_name: toolName,
        args: rawArgs,
        tool_call_id: typeof rawBody.tool_call_id === 'string' ? rawBody.tool_call_id : undefined,
        summary: typeof rawBody.summary === 'string' ? rawBody.summary : undefined,
        requested_by:
          typeof rawBody.requested_by === 'string' && rawBody.requested_by.trim().length > 0
            ? rawBody.requested_by.trim()
            : extractActor(req, 'hermes-agent'),
        session_id: typeof rawBody.session_id === 'string' ? rawBody.session_id : undefined,
        channel,
        wait,
        wait_timeout_ms:
          typeof rawBody.wait_timeout_ms === 'number' && Number.isFinite(rawBody.wait_timeout_ms)
            ? rawBody.wait_timeout_ms
            : undefined,
      };

      const outcome = await gate.handleToolCall(input);

      switch (outcome.status) {
        case 'executed':
          sendJson(res, 200, outcome);
          return;
        case 'awaiting_approval':
          sendJson(res, 202, outcome);
          return;
        case 'denied':
        case 'rejected':
          sendJson(res, 403, outcome);
          return;
        case 'expired':
          sendJson(res, 408, outcome);
          return;
        case 'failed':
          sendJson(res, 502, outcome);
          return;
      }
    }

    sendJson(res, 404, { error: `Route not found: ${method} ${pathname}` });
  };

  return createServer((req, res) => {
    handleRequest(req, res).catch((err: unknown) => {
      if (err instanceof HttpBadRequestError) {
        sendJson(res, 400, { error: err.message });
        return;
      }
      if (err instanceof GateNotFoundError) {
        sendJson(res, 404, { error: err.message });
        return;
      }
      if (err instanceof GateConflictError) {
        sendJson(res, 409, {
          error: err.message,
          code: err.code,
          approval: err.approval,
        });
        return;
      }
      const message = err instanceof Error ? err.message : 'Internal server error';
      sendJson(res, 500, { error: message });
    });
  });
}

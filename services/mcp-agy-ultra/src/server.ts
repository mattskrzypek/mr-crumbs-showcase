import { timingSafeEqual } from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import {
  AgyBridgeError,
  clampTimeoutSeconds,
  DEFAULT_ALLOWED_ROOT,
  DEFAULT_CWD,
  ULTRA_ASK_DEFAULT_TIMEOUT_SECONDS,
  ULTRA_RUN_TASK_DEFAULT_TIMEOUT_SECONDS,
  validateCwd,
  validatePrompt,
  type AgyRunner,
} from './agy-runner.js';

export const SERVICE_NAME = 'mcp-agy-ultra';
export const SERVICE_VERSION = '0.1.0';

const MAX_BODY_BYTES = 1024 * 1024; // 1 MiB

export interface AgyUltraToolDefinition {
  name: 'ultra_ask' | 'ultra_run_task';
  description: string;
  readOnly: boolean;
  riskLevel: 'low' | 'high';
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required: string[];
    additionalProperties: boolean;
  };
}

export const AGY_ULTRA_TOOLS: readonly AgyUltraToolDefinition[] = [
  {
    name: 'ultra_ask',
    description:
      'Run read-only codebase analysis, diagnostics, or Homeserver/Workstation Q&A via Antigravity CLI (Google AI Ultra, --mode plan).',
    readOnly: true,
    riskLevel: 'low',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: 'Read-only analysis, diagnostic, or codebase question for Antigravity.',
        },
        cwd: {
          type: 'string',
          description:
            'Optional working directory strictly inside /home/user (default: /path/to/mr-crumbs).',
        },
        timeout_seconds: {
          type: 'integer',
          description: 'Optional timeout in seconds (15-180, default 180).',
        },
      },
      required: ['prompt'],
      additionalProperties: false,
    },
  },
  {
    name: 'ultra_run_task',
    description:
      'Run a mutating coding, debugging, or host maintenance task on workstation/homeserver via Antigravity CLI (Google AI Ultra, --mode auto). Requires explicit human approval.',
    readOnly: false,
    riskLevel: 'high',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: 'Coding, debugging, or maintenance instruction for Antigravity.',
        },
        cwd: {
          type: 'string',
          description:
            'Optional working directory strictly inside /home/user (default: /path/to/mr-crumbs).',
        },
        timeout_seconds: {
          type: 'integer',
          description: 'Optional timeout in seconds (15-300, default 300).',
        },
      },
      required: ['prompt'],
      additionalProperties: false,
    },
  },
] as const;

export interface AgyUltraServerOptions {
  runner: AgyRunner;
  secret?: string;
  allowedRoot?: string;
  defaultCwd?: string;
  requireCwdExists?: boolean;
}

const FORBIDDEN_WILDCARD_HOSTS = new Set(['0.0.0.0', '::', '::0', '[::]', '*']);

/**
 * Parse comma-separated bind hosts from `AGY_BRIDGE_BIND_HOSTS` or `AGY_BRIDGE_HOST`.
 * Strictly rejects wildcard/LAN-all bindings (`0.0.0.0`, `::`, `*`).
 */
export function parseBindHosts(
  bindHostsEnv?: string,
  singleHostEnv?: string,
): string[] {
  const raw =
    bindHostsEnv && bindHostsEnv.trim().length > 0
      ? bindHostsEnv
      : singleHostEnv && singleHostEnv.trim().length > 0
        ? singleHostEnv
        : '127.0.0.1';

  const hosts: string[] = [];
  const seen = new Set<string>();

  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const lowered = trimmed.toLowerCase();
    if (FORBIDDEN_WILDCARD_HOSTS.has(lowered)) {
      throw new AgyBridgeError(
        `Refusing to bind ${SERVICE_NAME} to wildcard host "${trimmed}" (loopback or Docker bridge IP only)`,
        500,
        'FORBIDDEN_BIND_HOST',
      );
    }
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      hosts.push(trimmed);
    }
  }

  if (hosts.length === 0) {
    return ['127.0.0.1'];
  }
  return hosts;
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

export function checkRequestAuth(req: IncomingMessage, secret?: string): boolean {
  const expected = secret?.trim();
  if (!expected) return true;

  const authHeader = getHeaderString(req, 'authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (constantTimeEquals(token, expected)) return true;
  }

  const xSecret = getHeaderString(req, 'x-approval-secret');
  if (xSecret && constantTimeEquals(xSecret, expected)) return true;

  const xGateSecret = getHeaderString(req, 'x-approval-gate-secret');
  if (xGateSecret && constantTimeEquals(xGateSecret, expected)) return true;

  return false;
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      throw new AgyBridgeError('Request body too large', 413, 'PAYLOAD_TOO_LARGE');
    }
    chunks.push(buf);
  }

  if (chunks.length === 0) return {};
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};

  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new AgyBridgeError('JSON body must be an object', 400, 'INVALID_JSON');
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    if (err instanceof AgyBridgeError) throw err;
    throw new AgyBridgeError('Invalid JSON body', 400, 'INVALID_JSON');
  }
}

async function executeTool(
  toolName: string,
  args: Record<string, unknown>,
  options: AgyUltraServerOptions,
): Promise<unknown> {
  if (toolName !== 'ultra_ask' && toolName !== 'ultra_run_task') {
    throw new AgyBridgeError(`Unknown tool "${toolName}"`, 400, 'UNKNOWN_TOOL');
  }

  const prompt = validatePrompt(args.prompt);
  const cwd = validateCwd(args.cwd, {
    allowedRoot: options.allowedRoot ?? DEFAULT_ALLOWED_ROOT,
    defaultCwd: options.defaultCwd ?? DEFAULT_CWD,
    requireExists: options.requireCwdExists ?? true,
  });

  if (toolName === 'ultra_ask') {
    const timeoutSeconds = clampTimeoutSeconds(
      args.timeout_seconds,
      ULTRA_ASK_DEFAULT_TIMEOUT_SECONDS,
      ULTRA_ASK_DEFAULT_TIMEOUT_SECONDS,
    );
    return options.runner.run({
      mode: 'plan',
      prompt,
      cwd,
      timeoutSeconds,
    });
  }

  const timeoutSeconds = clampTimeoutSeconds(
    args.timeout_seconds,
    ULTRA_RUN_TASK_DEFAULT_TIMEOUT_SECONDS,
    ULTRA_RUN_TASK_DEFAULT_TIMEOUT_SECONDS,
  );
  return options.runner.run({
    mode: 'auto',
    prompt,
    cwd,
    timeoutSeconds,
  });
}

export function createAgyUltraRequestHandler(
  options: AgyUltraServerOptions,
): (req: IncomingMessage, res: ServerResponse) => void {
  const allowedRoot = options.allowedRoot ?? DEFAULT_ALLOWED_ROOT;
  const defaultCwd = options.defaultCwd ?? DEFAULT_CWD;
  const authEnabled = Boolean(options.secret && options.secret.trim().length > 0);

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = (req.method ?? 'GET').toUpperCase();
    const url = new URL(req.url ?? '/', 'http://localhost');
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    // 1. Open healthcheck endpoint
    if (method === 'GET' && pathname === '/health') {
      sendJson(res, 200, {
        status: 'ok',
        service: SERVICE_NAME,
        version: SERVICE_VERSION,
        agy_bin: options.runner.agyBin,
        allowed_root: allowedRoot,
        default_cwd: defaultCwd,
        auth_enabled: authEnabled,
        checked_at: new Date().toISOString(),
      });
      return;
    }

    // 2. Enforce APPROVAL_GATE_SECRET on all non-health endpoints when configured
    if (!checkRequestAuth(req, options.secret)) {
      sendJson(res, 401, {
        ok: false,
        error_code: 'UNAUTHORIZED',
        error: 'Unauthorized: missing or invalid approval gate secret',
      });
      return;
    }

    // 3. Tool catalog: GET /tools
    if (method === 'GET' && pathname === '/tools') {
      sendJson(res, 200, {
        service: SERVICE_NAME,
        tools: AGY_ULTRA_TOOLS,
      });
      return;
    }

    // 4. Tool execution: POST /call (direct `{tool, arguments}` and JSON-RPC 2.0)
    if (method === 'POST' && pathname === '/call') {
      const body = await readJsonBody(req);

      // JSON-RPC 2.0 format
      if (body.jsonrpc === '2.0') {
        const rpcId = body.id ?? null;
        const rpcMethod = body.method;

        if (rpcMethod === 'tools/list') {
          sendJson(res, 200, {
            jsonrpc: '2.0',
            id: rpcId,
            result: { tools: AGY_ULTRA_TOOLS },
          });
          return;
        }

        if (rpcMethod === 'tools/call') {
          const params =
            typeof body.params === 'object' && body.params !== null && !Array.isArray(body.params)
              ? (body.params as Record<string, unknown>)
              : {};
          const toolName = typeof params.name === 'string' ? params.name : '';
          const toolArgs =
            typeof params.arguments === 'object' &&
            params.arguments !== null &&
            !Array.isArray(params.arguments)
              ? (params.arguments as Record<string, unknown>)
              : {};

          try {
            const result = await executeTool(toolName, toolArgs, options);
            sendJson(res, 200, {
              jsonrpc: '2.0',
              id: rpcId,
              result: {
                content: [{ type: 'text', text: JSON.stringify(result) }],
                structuredContent: result,
              },
            });
          } catch (err) {
            const statusCode = err instanceof AgyBridgeError ? err.statusCode : 500;
            const errorCode = err instanceof AgyBridgeError ? err.code : 'INTERNAL_ERROR';
            const message = err instanceof Error ? err.message : String(err);
            sendJson(res, 200, {
              jsonrpc: '2.0',
              id: rpcId,
              error: {
                code: -32000,
                message,
                data: { statusCode, errorCode },
              },
            });
          }
          return;
        }

        sendJson(res, 200, {
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32601, message: `Method not found: ${String(rpcMethod)}` },
        });
        return;
      }

      // Direct HTTP MCP call format: { tool | name | tool_name, arguments | args }
      const toolName =
        typeof body.tool === 'string' && body.tool.trim().length > 0
          ? body.tool.trim()
          : typeof body.name === 'string' && body.name.trim().length > 0
            ? body.name.trim()
            : typeof body.tool_name === 'string' && body.tool_name.trim().length > 0
              ? body.tool_name.trim()
              : '';

      if (!toolName) {
        throw new AgyBridgeError(
          'Missing "tool", "name", or "tool_name" in /call request body',
          400,
          'INVALID_REQUEST',
        );
      }

      const rawArgs = body.arguments ?? body.args ?? {};
      if (typeof rawArgs !== 'object' || rawArgs === null || Array.isArray(rawArgs)) {
        throw new AgyBridgeError('"arguments" must be a JSON object', 400, 'INVALID_REQUEST');
      }

      const result = await executeTool(toolName, rawArgs as Record<string, unknown>, options);
      sendJson(res, 200, { ok: true, tool: toolName, result });
      return;
    }

    sendJson(res, 404, {
      ok: false,
      error_code: 'NOT_FOUND',
      error: `Route ${method} ${pathname} not found`,
    });
  };

  return (req, res) => {
    handle(req, res).catch((err: unknown) => {
      if (err instanceof AgyBridgeError) {
        sendJson(res, err.statusCode, {
          ok: false,
          error_code: err.code,
          error: err.message,
        });
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      sendJson(res, 500, {
        ok: false,
        error_code: 'INTERNAL_ERROR',
        error: message,
      });
    });
  };
}

export function createAgyUltraServer(options: AgyUltraServerOptions): http.Server {
  return http.createServer(createAgyUltraRequestHandler(options));
}

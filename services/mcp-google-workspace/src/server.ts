import http, { IncomingMessage, ServerResponse } from 'node:http';
import { GoogleWorkspaceClient } from './google-api.js';
import { GoogleOAuthManager, GoogleWorkspaceError } from './oauth.js';
import { executeGoogleWorkspaceTool, GOOGLE_WORKSPACE_TOOLS } from './tools.js';

const MAX_BODY_BYTES = 1024 * 1024; // 1 MiB

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      throw new GoogleWorkspaceError('Request body too large', 413, 'PAYLOAD_TOO_LARGE');
    }
    chunks.push(buf);
  }

  if (chunks.length === 0) return {};
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};

  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new GoogleWorkspaceError('JSON body must be an object', 400, 'INVALID_JSON');
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    if (err instanceof GoogleWorkspaceError) throw err;
    throw new GoogleWorkspaceError('Invalid JSON body', 400, 'INVALID_JSON');
  }
}

export function createGoogleWorkspaceServer(
  oauth: GoogleOAuthManager,
  client: GoogleWorkspaceClient,
): http.Server {
  return http.createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', 'http://localhost');
    const pathname = url.pathname;

    try {
      // GET /health — always returns 200 even in unconfigured mode so container stays healthy
      if (method === 'GET' && pathname === '/health') {
        const oauthStatus = await oauth.getStatus();
        sendJson(res, 200, {
          status: 'ok',
          service: 'mcp-google-workspace',
          oauth_configured: oauthStatus.configured,
          token_path: oauthStatus.token_path,
          ...(oauthStatus.reason ? { oauth_note: oauthStatus.reason } : {}),
          checked_at: new Date().toISOString(),
        });
        return;
      }

      // GET /tools
      if (method === 'GET' && pathname === '/tools') {
        sendJson(res, 200, {
          service: 'mcp-google-workspace',
          tools: GOOGLE_WORKSPACE_TOOLS,
        });
        return;
      }

      // POST /call (supports direct { name | tool, arguments } and JSON-RPC 2.0)
      if (method === 'POST' && pathname === '/call') {
        const body = await readJsonBody(req);

        if (body.jsonrpc === '2.0') {
          const rpcId = body.id ?? null;
          const rpcMethod = body.method;

          if (rpcMethod === 'tools/list') {
            sendJson(res, 200, {
              jsonrpc: '2.0',
              id: rpcId,
              result: { tools: GOOGLE_WORKSPACE_TOOLS },
            });
            return;
          }

          if (rpcMethod === 'tools/call') {
            const params = (body.params ?? {}) as Record<string, unknown>;
            const toolName = String(params.name ?? '');
            const toolArgs = (params.arguments ?? {}) as Record<string, unknown>;
            try {
              const result = await executeGoogleWorkspaceTool(client, toolName, toolArgs);
              sendJson(res, 200, {
                jsonrpc: '2.0',
                id: rpcId,
                result: {
                  content: [{ type: 'text', text: JSON.stringify(result) }],
                  structuredContent: result,
                },
              });
            } catch (err) {
              const statusCode = err instanceof GoogleWorkspaceError ? err.statusCode : 500;
              const errorCode =
                err instanceof GoogleWorkspaceError ? err.code : 'INTERNAL_ERROR';
              const details = err instanceof GoogleWorkspaceError ? err.details : undefined;
              const message = err instanceof Error ? err.message : String(err);
              sendJson(res, 200, {
                jsonrpc: '2.0',
                id: rpcId,
                error: {
                  code: -32000,
                  message,
                  data: { statusCode, errorCode, ...(details ?? {}) },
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

        const toolName =
          typeof body.name === 'string'
            ? body.name
            : typeof body.tool === 'string'
              ? body.tool
              : '';
        if (!toolName) {
          throw new GoogleWorkspaceError(
            'Missing "name" or "tool" in /call request body',
            400,
            'INVALID_REQUEST',
          );
        }
        const toolArgs =
          typeof body.arguments === 'object' && body.arguments !== null
            ? (body.arguments as Record<string, unknown>)
            : {};

        const result = await executeGoogleWorkspaceTool(client, toolName, toolArgs);
        sendJson(res, 200, { ok: true, tool: toolName, result });
        return;
      }

      sendJson(res, 404, {
        ok: false,
        error_code: 'NOT_FOUND',
        message: `Route ${method} ${pathname} not found`,
      });
    } catch (err) {
      if (err instanceof GoogleWorkspaceError) {
        sendJson(res, err.statusCode, {
          ok: false,
          error_code: err.code,
          message: err.message,
          ...(err.details ?? {}),
        });
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      sendJson(res, 500, {
        ok: false,
        error_code: 'INTERNAL_ERROR',
        message,
      });
    }
  });
}

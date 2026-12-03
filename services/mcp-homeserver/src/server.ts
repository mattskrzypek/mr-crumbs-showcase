import http, { IncomingMessage, ServerResponse } from 'node:http';
import { DockerProxyClient, HomeserverError } from './docker-client.js';
import { executeHomeserverTool, HOMESERVER_TOOLS } from './tools.js';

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
      throw new HomeserverError('Request body too large', 413, 'PAYLOAD_TOO_LARGE');
    }
    chunks.push(buf);
  }

  if (chunks.length === 0) return {};
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};

  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new HomeserverError('JSON body must be an object', 400, 'INVALID_JSON');
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    if (err instanceof HomeserverError) throw err;
    throw new HomeserverError('Invalid JSON body', 400, 'INVALID_JSON');
  }
}

export function createHomeserverServer(client: DockerProxyClient): http.Server {
  return http.createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', 'http://localhost');
    const pathname = url.pathname;

    try {
      // GET /health
      if (method === 'GET' && pathname === '/health') {
        const reachable = await client.ping();
        sendJson(res, 200, {
          status: 'ok',
          service: 'mcp-homeserver',
          docker_proxy_host: client.proxyHost,
          docker_proxy_reachable: reachable,
          max_log_lines: client.maxLogLines,
          checked_at: new Date().toISOString(),
        });
        return;
      }

      // GET /tools
      if (method === 'GET' && pathname === '/tools') {
        sendJson(res, 200, {
          service: 'mcp-homeserver',
          tools: HOMESERVER_TOOLS,
        });
        return;
      }

      // POST /call (supports direct { name, arguments } and JSON-RPC 2.0)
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
              result: { tools: HOMESERVER_TOOLS },
            });
            return;
          }

          if (rpcMethod === 'tools/call') {
            const params = (body.params ?? {}) as Record<string, unknown>;
            const toolName = String(params.name ?? '');
            const toolArgs = (params.arguments ?? {}) as Record<string, unknown>;
            try {
              const result = await executeHomeserverTool(client, toolName, toolArgs);
              sendJson(res, 200, {
                jsonrpc: '2.0',
                id: rpcId,
                result: {
                  content: [{ type: 'text', text: JSON.stringify(result) }],
                  structuredContent: result,
                },
              });
            } catch (err) {
              const code = err instanceof HomeserverError ? err.statusCode : 500;
              const message = err instanceof Error ? err.message : String(err);
              sendJson(res, 200, {
                jsonrpc: '2.0',
                id: rpcId,
                error: {
                  code: -32000,
                  message,
                  data: {
                    statusCode: code,
                    errorCode: err instanceof HomeserverError ? err.code : 'INTERNAL_ERROR',
                  },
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

        // Direct HTTP MCP call format: { name | tool, arguments }
        const toolName =
          typeof body.name === 'string'
            ? body.name
            : typeof body.tool === 'string'
              ? body.tool
              : '';
        if (!toolName) {
          throw new HomeserverError(
            'Missing "name" or "tool" in /call request body',
            400,
            'INVALID_REQUEST',
          );
        }
        const toolArgs =
          typeof body.arguments === 'object' && body.arguments !== null
            ? (body.arguments as Record<string, unknown>)
            : {};

        const result = await executeHomeserverTool(client, toolName, toolArgs);
        sendJson(res, 200, { ok: true, tool: toolName, result });
        return;
      }

      // Convenience REST: GET /api/health-snapshot
      if (method === 'GET' && pathname === '/api/health-snapshot') {
        const snapshot = await client.getHealthSnapshot();
        sendJson(res, 200, snapshot);
        return;
      }

      // Convenience REST: GET /api/containers
      if (method === 'GET' && pathname === '/api/containers') {
        const containers = await client.listContainers();
        sendJson(res, 200, {
          containers,
          checked_at: new Date().toISOString(),
        });
        return;
      }

      // Convenience REST: GET /api/containers/:id/logs
      const logsMatch = pathname.match(/^\/api\/containers\/([^/]+)\/logs$/);
      if (method === 'GET' && logsMatch) {
        const containerId = decodeURIComponent(logsMatch[1]);
        const tailParam = url.searchParams.get('tail');
        const sinceParam = url.searchParams.get('since_seconds');
        const timestampsParam = url.searchParams.get('timestamps');

        const result = await client.getContainerLogs({
          container: containerId,
          tail: tailParam !== null ? Number(tailParam) : undefined,
          since_seconds: sinceParam !== null ? Number(sinceParam) : undefined,
          timestamps: timestampsParam !== null ? timestampsParam !== 'false' : undefined,
        });
        sendJson(res, 200, result);
        return;
      }

      // Convenience REST: POST /api/containers/:id/restart
      const restartMatch = pathname.match(/^\/api\/containers\/([^/]+)\/restart$/);
      if (method === 'POST' && restartMatch) {
        const containerId = decodeURIComponent(restartMatch[1]);
        const body = await readJsonBody(req);
        const result = await client.restartContainer({
          container: containerId,
          reason: typeof body.reason === 'string' ? body.reason : '',
          timeout_seconds:
            typeof body.timeout_seconds === 'number' ? body.timeout_seconds : undefined,
          force: body.force === true,
          approval_id: typeof body.approval_id === 'string' ? body.approval_id : undefined,
        });
        sendJson(res, 200, result);
        return;
      }

      sendJson(res, 404, {
        ok: false,
        error_code: 'NOT_FOUND',
        message: `Route ${method} ${pathname} not found`,
      });
    } catch (err) {
      if (err instanceof HomeserverError) {
        sendJson(res, err.statusCode, {
          ok: false,
          error_code: err.code,
          message: err.message,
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

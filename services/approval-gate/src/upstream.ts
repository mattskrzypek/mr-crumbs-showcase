import http from 'node:http';
import { normalizeServerName } from './policy.js';

interface SimpleHttpResponse {
  ok: boolean;
  status: number;
  text: () => Promise<string>;
  json: () => Promise<unknown>;
}

async function sendUpstreamHttp(
  baseUrl: string,
  path: string,
  options: {
    method: 'GET' | 'POST';
    headers: Record<string, string>;
    body?: string;
    signal: AbortSignal;
  },
): Promise<SimpleHttpResponse> {
  if (!baseUrl.startsWith('unix://')) {
    return fetch(`${baseUrl}${path}`, {
      method: options.method,
      headers: options.headers,
      body: options.body,
      signal: options.signal,
    });
  }

  const socketPath = baseUrl.slice('unix://'.length);
  return new Promise<SimpleHttpResponse>((resolve, reject) => {
    const req = http.request(
      {
        socketPath,
        path,
        method: options.method,
        headers: options.body
          ? { ...options.headers, 'content-length': String(Buffer.byteLength(options.body)) }
          : options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const status = res.statusCode ?? 500;
          const bodyText = Buffer.concat(chunks).toString('utf8');
          resolve({
            ok: status >= 200 && status < 300,
            status,
            text: async () => bodyText,
            json: async () => JSON.parse(bodyText),
          });
        });
      },
    );

    const onAbort = () => {
      req.destroy(new Error('Upstream request timed out'));
    };
    if (options.signal.aborted) {
      onAbort();
      return;
    }
    options.signal.addEventListener('abort', onAbort, { once: true });
    req.on('error', (err) => {
      options.signal.removeEventListener('abort', onAbort);
      reject(err);
    });
    req.on('close', () => {
      options.signal.removeEventListener('abort', onAbort);
    });

    if (options.body) {
      req.write(options.body);
    }
    req.end();
  });
}

export interface UpstreamCallRequest {
  server: string;
  tool_name: string;
  args: Record<string, unknown>;
  tool_call_id?: string;
}

export interface UpstreamExecutor {
  execute(req: UpstreamCallRequest): Promise<unknown>;
  listTools?(server: string): Promise<unknown>;
}

export interface HttpUpstreamConfig {
  servers: Record<string, string>;
  callPath?: string;
  timeoutMs?: number;
  serverTimeouts?: Record<string, number>;
  secret?: string;
}

export class HttpUpstreamExecutor implements UpstreamExecutor {
  private readonly servers: Map<string, string>;
  private readonly serverTimeouts: Map<string, number>;
  private readonly callPath: string;
  private readonly timeoutMs: number;
  private readonly secret?: string;

  constructor(config: HttpUpstreamConfig) {
    this.servers = new Map();
    for (const [name, url] of Object.entries(config.servers)) {
      if (url && url.trim().length > 0) {
        this.servers.set(normalizeServerName(name), url.replace(/\/+$/, ''));
      }
    }
    this.serverTimeouts = new Map();
    if (config.serverTimeouts) {
      for (const [name, ms] of Object.entries(config.serverTimeouts)) {
        if (typeof ms === 'number' && Number.isFinite(ms) && ms > 0) {
          this.serverTimeouts.set(normalizeServerName(name), ms);
        }
      }
    }
    this.callPath = config.callPath ?? '/call';
    this.timeoutMs = config.timeoutMs ?? 30_000;
    this.secret = config.secret && config.secret.trim().length > 0 ? config.secret.trim() : undefined;
  }

  private resolveBaseUrl(server: string): string {
    const normalized = normalizeServerName(server);
    const url = this.servers.get(normalized);
    if (!url) {
      throw new Error(`No upstream MCP URL configured for server "${normalized}"`);
    }
    return url;
  }

  private resolveTimeoutMs(server: string): number {
    return this.serverTimeouts.get(normalizeServerName(server)) ?? this.timeoutMs;
  }

  private buildHeaders(extra: Record<string, string>): Record<string, string> {
    if (!this.secret) return extra;
    return {
      ...extra,
      'x-approval-gate-secret': this.secret,
    };
  }

  async execute(req: UpstreamCallRequest): Promise<unknown> {
    const baseUrl = this.resolveBaseUrl(req.server);
    const candidatePaths = Array.from(new Set([this.callPath, '/call', '/mcp/call', '/tools/call']));

    const payload = JSON.stringify({
      tool_name: req.tool_name,
      tool: req.tool_name,
      name: req.tool_name,
      args: req.args,
      arguments: req.args,
      ...(req.tool_call_id ? { tool_call_id: req.tool_call_id } : {}),
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.resolveTimeoutMs(req.server));
    const headers = this.buildHeaders({ 'content-type': 'application/json' });

    try {
      let res: SimpleHttpResponse | undefined;
      for (const path of candidatePaths) {
        res = await sendUpstreamHttp(baseUrl, path, {
          method: 'POST',
          headers,
          body: payload,
          signal: controller.signal,
        });
        if (res.status !== 404) {
          break;
        }
      }
      if (!res) {
        throw new Error(`Failed to contact upstream MCP "${req.server}"`);
      }

      const text = await res.text();
      let parsed: unknown = text;
      if (text.length > 0) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = text;
        }
      }

      if (!res.ok) {
        const errMsg =
          typeof parsed === 'object' && parsed !== null && 'error' in parsed
            ? String((parsed as Record<string, unknown>).error)
            : `Upstream MCP "${req.server}" returned HTTP ${res.status}`;
        throw new Error(errMsg);
      }

      return parsed;
    } finally {
      clearTimeout(timer);
    }
  }

  async listTools(server: string): Promise<unknown> {
    const baseUrl = this.resolveBaseUrl(server);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.resolveTimeoutMs(server));
    const headers = this.buildHeaders({ accept: 'application/json' });

    try {
      let res = await sendUpstreamHttp(baseUrl, '/tools', {
        method: 'GET',
        headers,
        signal: controller.signal,
      });
      if (res.status === 404) {
        res = await sendUpstreamHttp(baseUrl, '/mcp/tools', {
          method: 'GET',
          headers,
          signal: controller.signal,
        });
      }
      if (!res.ok) {
        throw new Error(`Upstream MCP "${server}" tools listing returned HTTP ${res.status}`);
      }
      return (await res.json()) as unknown;
    } finally {
      clearTimeout(timer);
    }
  }
}

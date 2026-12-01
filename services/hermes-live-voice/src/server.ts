import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import { VOICE_WS_PATH, type HealthResponse } from './contracts.js';
import type { VoiceServiceConfig } from './config.js';
import { VoiceSession, type VoiceSessionOptions } from './session.js';
import { DefaultToolHandoffExecutor, type ToolHandoffExecutor } from './tool-handoff.js';

export interface VoiceServerOptions {
  config: VoiceServiceConfig;
  toolExecutor?: ToolHandoffExecutor;
  sessionOptions?: Omit<VoiceSessionOptions, 'headerUserLogin'>;
}

export interface VoiceServerHandle {
  server: Server;
  wss: WebSocketServer;
  port: number;
  url: string;
  wsUrl: string;
  activeSessionCount: () => number;
  close: () => Promise<void>;
}

function getHeaderString(req: IncomingMessage, name: string): string | undefined {
  const val = req.headers[name.toLowerCase()];
  if (typeof val === 'string' && val.trim().length > 0) return val.trim();
  if (Array.isArray(val) && val[0]?.trim()) return val[0].trim();
  return undefined;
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

export async function startVoiceServer(options: VoiceServerOptions): Promise<VoiceServerHandle> {
  const { config } = options;
  const toolExecutor = options.toolExecutor ?? new DefaultToolHandoffExecutor(config);
  const startedAtMs = Date.now();
  const sessions = new Set<VoiceSession>();

  const wss = new WebSocketServer({ noServer: true });

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');

    if (req.method === 'GET' && url.pathname === '/health') {
      const body: HealthResponse = {
        status: 'ok',
        service: 'hermes-live-voice',
        version: config.version,
        timestamp: new Date().toISOString(),
        uptime_seconds: Math.floor((Date.now() - startedAtMs) / 1000),
        checks: {
          websocket: 'ok',
          upstream: config.mockMode ? 'ok' : config.geminiApiKey ? 'ok' : 'fail',
        },
      };
      sendJson(res, 200, body);
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const allowedPaths = new Set(['/', VOICE_WS_PATH, '/ws/voice']);
    if (!allowedPaths.has(url.pathname)) {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      const headerUserLogin =
        getHeaderString(req, 'tailscale-user-login') ??
        getHeaderString(req, 'x-tailscale-user-login');

      const session = new VoiceSession(
        ws,
        config,
        toolExecutor,
        () => {
          sessions.delete(session);
        },
        {
          ...options.sessionOptions,
          headerUserLogin,
        },
      );
      sessions.add(session);
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, config.host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address() as AddressInfo;
  const actualPort = addr.port;
  const hostForUrl = config.host === '0.0.0.0' ? '127.0.0.1' : config.host;

  return {
    server,
    wss,
    port: actualPort,
    url: `http://${hostForUrl}:${actualPort}`,
    wsUrl: `ws://${hostForUrl}:${actualPort}${VOICE_WS_PATH}`,
    activeSessionCount: () => sessions.size,
    close: async () => {
      for (const session of [...sessions]) {
        session.shutdown('server_shutdown');
      }
      await new Promise<void>((resolve) => {
        wss.close(() => {
          server.close(() => resolve());
        });
      });
    },
  };
}

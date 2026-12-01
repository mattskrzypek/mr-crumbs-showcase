import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  DEFAULT_AGY_BIN,
  DEFAULT_ALLOWED_ROOT,
  DEFAULT_CWD,
  ExecFileAgyRunner,
} from './agy-runner.js';
import {
  createAgyUltraRequestHandler,
  parseBindHosts,
  SERVICE_NAME,
} from './server.js';

function parsePort(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 && parsed <= 65535 ? parsed : fallback;
}

const port = parsePort(process.env.AGY_BRIDGE_PORT, 8740);
const bindHosts = parseBindHosts(
  process.env.AGY_BRIDGE_BIND_HOSTS,
  process.env.AGY_BRIDGE_HOST,
);
const secret = process.env.APPROVAL_GATE_SECRET;
const agyBin = process.env.AGY_BIN ?? DEFAULT_AGY_BIN;
const allowedRoot = process.env.AGY_ALLOWED_ROOT ?? DEFAULT_ALLOWED_ROOT;
const defaultCwd = process.env.AGY_DEFAULT_CWD ?? DEFAULT_CWD;
const socketPath = process.env.AGY_BRIDGE_SOCKET_PATH?.trim() || undefined;

const runner = new ExecFileAgyRunner(agyBin);
const handler = createAgyUltraRequestHandler({
  runner,
  secret,
  allowedRoot,
  defaultCwd,
});

const servers: http.Server[] = [];

for (const host of bindHosts) {
  const server = http.createServer(handler);
  server.listen(port, host, () => {
    console.log(
      JSON.stringify({
        level: 'info',
        service: SERVICE_NAME,
        event: 'listening',
        host,
        port,
        agy_bin: agyBin,
        allowed_root: allowedRoot,
        default_cwd: defaultCwd,
        auth_enabled: Boolean(secret && secret.trim().length > 0),
      }),
    );
  });
  servers.push(server);
}

if (socketPath) {
  fs.mkdirSync(path.dirname(socketPath), { recursive: true });
  try {
    fs.unlinkSync(socketPath);
  } catch {
    // ignore if absent
  }
  const unixServer = http.createServer(handler);
  unixServer.listen(socketPath, () => {
    try {
      fs.chmodSync(socketPath, 0o600);
    } catch {
      // ignore chmod failures
    }
    console.log(
      JSON.stringify({
        level: 'info',
        service: SERVICE_NAME,
        event: 'listening_unix',
        socket_path: socketPath,
        auth_enabled: Boolean(secret && secret.trim().length > 0),
      }),
    );
  });
  servers.push(unixServer);
}

function shutdown(signal: string): void {
  console.log(
    JSON.stringify({
      level: 'info',
      service: SERVICE_NAME,
      event: 'shutdown',
      signal,
    }),
  );
  let remaining = servers.length;
  if (remaining === 0) {
    process.exit(0);
  }
  for (const server of servers) {
    server.close(() => {
      remaining -= 1;
      if (remaining <= 0) {
        process.exit(0);
      }
    });
  }
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

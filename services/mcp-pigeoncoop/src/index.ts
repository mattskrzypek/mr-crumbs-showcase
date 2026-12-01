import { DockerProxyClient } from './docker-client.js';
import { createPigeonCoopServer } from './server.js';
import { PIGEONCOOP_DEFAULT_MAX_LOG_LINES } from './types.js';

const port = Number(process.env.MCP_PIGEONCOOP_PORT ?? 8720);
const proxyHost = process.env.DOCKER_PROXY_HOST ?? 'http://docker-socket-proxy:2375';
const maxLogLines = Number(
  process.env.PIGEONCOOP_MAX_LOG_LINES ?? PIGEONCOOP_DEFAULT_MAX_LOG_LINES,
);

const client = new DockerProxyClient({
  proxyHost,
  maxLogLines: Number.isFinite(maxLogLines) ? maxLogLines : PIGEONCOOP_DEFAULT_MAX_LOG_LINES,
});

const server = createPigeonCoopServer(client);

server.listen(port, '0.0.0.0', () => {
  console.log(
    `[mcp-pigeoncoop] listening on 0.0.0.0:${port} (proxy: ${client.proxyHost}, maxLogLines: ${client.maxLogLines})`,
  );
});

const shutdown = (signal: string) => {
  console.log(`[mcp-pigeoncoop] received ${signal}, shutting down...`);
  server.close(() => process.exit(0));
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

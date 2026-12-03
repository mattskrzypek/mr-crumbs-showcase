import { DockerProxyClient } from './docker-client.js';
import { createHomeserverServer } from './server.js';
import { HOMESERVER_DEFAULT_MAX_LOG_LINES } from './types.js';

const port = Number(process.env.MCP_HOMESERVER_PORT ?? 8720);
const proxyHost = process.env.DOCKER_PROXY_HOST ?? 'http://docker-socket-proxy:2375';
const maxLogLines = Number(
  process.env.HOMESERVER_MAX_LOG_LINES ?? HOMESERVER_DEFAULT_MAX_LOG_LINES,
);

const client = new DockerProxyClient({
  proxyHost,
  maxLogLines: Number.isFinite(maxLogLines) ? maxLogLines : HOMESERVER_DEFAULT_MAX_LOG_LINES,
});

const server = createHomeserverServer(client);

server.listen(port, '0.0.0.0', () => {
  console.log(
    `[mcp-homeserver] listening on 0.0.0.0:${port} (proxy: ${client.proxyHost}, maxLogLines: ${client.maxLogLines})`,
  );
});

const shutdown = (signal: string) => {
  console.log(`[mcp-homeserver] received ${signal}, shutting down...`);
  server.close(() => process.exit(0));
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import {
  demuxDockerLogs,
  DockerProxyClient,
  HomeserverError,
  validateContainerRef,
  validateProxyHost,
} from '../src/docker-client.js';
import { createHomeserverServer } from '../src/server.js';
import {
  ContainerLogsResponse,
  ContainerRestartResponse,
  HomeserverHealthSnapshot,
} from '../src/types.js';

function makeDockerFrame(streamType: 1 | 2, text: string): Buffer {
  const payload = Buffer.from(text, 'utf8');
  const header = Buffer.alloc(8);
  header[0] = streamType;
  header.writeUInt32BE(payload.length, 4);
  return Buffer.concat([header, payload]);
}

describe('mcp-homeserver', () => {
  let mockDockerProxy: http.Server;
  let mcpServer: http.Server;
  let mcpBaseUrl: string;
  let lastRestartQuery = '';
  let lastLogsQuery = '';

  const mockContainers = [
    {
      Id: 'a1b2c3d4e5f678901234567890abcdef',
      Names: ['/mr-crumbs-web'],
      Image: 'mr-crumbs/web:latest',
      State: 'running',
      Status: 'Up 3 hours (healthy)',
      Created: Math.floor(Date.now() / 1000) - 10800,
      Ports: [],
    },
    {
      Id: 'b2c3d4e5f6a178901234567890abcdef',
      Names: ['/mr-crumbs-tailscale'],
      Image: 'tailscale/tailscale:stable',
      State: 'running',
      Status: 'Up 3 hours (healthy)',
      Created: Math.floor(Date.now() / 1000) - 10800,
      Ports: [],
    },
    {
      Id: 'c3d4e5f6a1b278901234567890abcdef',
      Names: ['/mr-crumbs-docker-proxy'],
      Image: 'tecnativa/docker-socket-proxy:latest',
      State: 'running',
      Status: 'Up 3 hours',
      Created: Math.floor(Date.now() / 1000) - 10800,
      Ports: [],
    },
    {
      Id: 'd4e5f6a1b2c378901234567890abcdef',
      Names: ['/plex'],
      Image: 'lscr.io/linuxserver/plex:latest',
      State: 'running',
      Status: 'Up 2 days (unhealthy)',
      Created: Math.floor(Date.now() / 1000) - 172800,
      Ports: [{ IP: '0.0.0.0', PrivatePort: 32400, PublicPort: 32400, Type: 'tcp' }],
    },
  ];

  before(async () => {
    mockDockerProxy = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost');

      if (req.method === 'GET' && url.pathname === '/_ping') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('OK');
        return;
      }

      if (req.method === 'GET' && url.pathname === '/containers/json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(mockContainers));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/info') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            Name: 'Homeserver',
            NCPU: 8,
            MemTotal: 32 * 1024 * 1024 * 1024,
            Containers: mockContainers.length,
            ContainersRunning: mockContainers.length,
          }),
        );
        return;
      }

      const logsMatch = url.pathname.match(/^\/containers\/([^/]+)\/logs$/);
      if (req.method === 'GET' && logsMatch) {
        lastLogsQuery = url.search;
        const longLine = 'X'.repeat(2500) + '\n';
        const body = Buffer.concat([
          makeDockerFrame(1, '2026-12-01T00:00:01Z INFO server started\n'),
          makeDockerFrame(2, '2026-12-01T00:00:02Z WARN slow query\n'),
          makeDockerFrame(1, longLine),
        ]);
        res.writeHead(200, { 'Content-Type': 'application/vnd.docker.raw-stream' });
        res.end(body);
        return;
      }

      const restartMatch = url.pathname.match(/^\/containers\/([^/]+)\/restart$/);
      if (req.method === 'POST' && restartMatch) {
        lastRestartQuery = url.search;
        res.writeHead(204);
        res.end();
        return;
      }

      res.writeHead(404);
      res.end('Not found');
    });

    await new Promise<void>((resolve) => mockDockerProxy.listen(0, '127.0.0.1', resolve));
    const proxyAddr = mockDockerProxy.address();
    assert(proxyAddr && typeof proxyAddr === 'object');
    const proxyUrl = `http://127.0.0.1:${proxyAddr.port}`;

    const client = new DockerProxyClient({
      proxyHost: proxyUrl,
      maxLogLines: 200,
    });
    mcpServer = createHomeserverServer(client);
    await new Promise<void>((resolve) => mcpServer.listen(0, '127.0.0.1', resolve));
    const mcpAddr = mcpServer.address();
    assert(mcpAddr && typeof mcpAddr === 'object');
    mcpBaseUrl = `http://127.0.0.1:${mcpAddr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => mcpServer.close(() => resolve()));
    await new Promise<void>((resolve) => mockDockerProxy.close(() => resolve()));
  });

  it('rejects raw unix docker socket URLs', () => {
    assert.throws(
      () => validateProxyHost('unix:///var/run/docker.sock'),
      (err: unknown) => err instanceof HomeserverError && err.code === 'FORBIDDEN_PROTOCOL',
    );
  });

  it('rejects invalid container identifiers (path traversal / injection)', () => {
    assert.throws(() => validateContainerRef('../etc/passwd'), HomeserverError);
    assert.throws(() => validateContainerRef('foo?bar=1'), HomeserverError);
    assert.equal(validateContainerRef('mr-crumbs-web'), 'mr-crumbs-web');
  });

  it('demuxes Docker 8-byte multiplexed log frames cleanly', () => {
    const buf = Buffer.concat([
      makeDockerFrame(1, 'hello stdout\n'),
      makeDockerFrame(2, 'hello stderr\n'),
    ]);
    assert.equal(demuxDockerLogs(buf), 'hello stdout\nhello stderr\n');
    assert.equal(demuxDockerLogs(Buffer.from('plain tty line\n')), 'plain tty line\n');
  });

  it('serves GET /health and GET /tools', async () => {
    const healthRes = await fetch(`${mcpBaseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as Record<string, unknown>;
    assert.equal(health.status, 'ok');
    assert.equal(health.docker_proxy_reachable, true);

    const toolsRes = await fetch(`${mcpBaseUrl}/tools`);
    assert.equal(toolsRes.status, 200);
    const toolsBody = (await toolsRes.json()) as { tools: Array<{ name: string }> };
    const names = toolsBody.tools.map((t) => t.name);
    assert.deepEqual(names, [
      'homeserver_list_containers',
      'homeserver_health_snapshot',
      'homeserver_container_logs',
      'homeserver_restart_container',
      'homeserver_inspect_container',
      'homeserver_start_container',
      'homeserver_stop_container',
      'homeserver_remove_container',
    ]);
  });

  it('returns HomeserverHealthSnapshot via GET /api/health-snapshot and POST /call', async () => {
    const res = await fetch(`${mcpBaseUrl}/api/health-snapshot`);
    assert.equal(res.status, 200);
    const snap = (await res.json()) as HomeserverHealthSnapshot;
    assert.equal(snap.status, 'critical'); // plex is unhealthy
    assert.equal(snap.metrics.hostname, 'Homeserver');
    assert.equal(snap.metrics.containers_total, 4);
    assert.equal(snap.metrics.containers_unhealthy, 1);
    assert.equal(snap.containers.find((c) => c.name === 'plex')?.ports_exposed, true);
    assert.equal(snap.containers.find((c) => c.name === 'mr-crumbs-web')?.ports_exposed, false);

    // JSON-RPC 2.0 call
    const rpcRes = await fetch(`${mcpBaseUrl}/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'homeserver_list_containers', arguments: {} },
      }),
    });
    assert.equal(rpcRes.status, 200);
    const rpcBody = (await rpcRes.json()) as {
      result: { structuredContent: { containers: unknown[] } };
    };
    assert.equal(rpcBody.result.structuredContent.containers.length, 4);
  });

  it('clamps log tail, demuxes stream headers, and truncates long lines', async () => {
    const res = await fetch(`${mcpBaseUrl}/api/containers/mr-crumbs-web/logs?tail=9999`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as ContainerLogsResponse;
    assert.match(lastLogsQuery, /tail=200/);
    assert.equal(body.container, 'mr-crumbs-web');
    assert.equal(body.line_count, 3);
    assert.equal(body.truncated, true);
    assert.equal(body.lines[0], '2026-12-01T00:00:01Z INFO server started');
    assert.equal(body.lines[1], '2026-12-01T00:00:02Z WARN slow query');
    assert.ok(body.lines[2].endsWith('... [truncated]'));
  });

  it('blocks restarting protected infrastructure containers unless force=true', async () => {
    const blockedRes = await fetch(`${mcpBaseUrl}/api/containers/mr-crumbs-tailscale/restart`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'test restart' }),
    });
    assert.equal(blockedRes.status, 403);
    const blocked = (await blockedRes.json()) as { error_code: string };
    assert.equal(blocked.error_code, 'PROTECTED_CONTAINER');

    const proxyBlockedRes = await fetch(
      `${mcpBaseUrl}/api/containers/mr-crumbs-docker-proxy/restart`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'test restart' }),
      },
    );
    assert.equal(proxyBlockedRes.status, 403);

    // Explicit force=true succeeds
    const forcedRes = await fetch(`${mcpBaseUrl}/api/containers/mr-crumbs-tailscale/restart`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'intentional tailscale bounce', force: true }),
    });
    assert.equal(forcedRes.status, 200);
    const forced = (await forcedRes.json()) as ContainerRestartResponse;
    assert.equal(forced.restarted, true);
    assert.equal(lastRestartQuery, '?t=10');
  });

  it('restarts non-protected container via POST /call', async () => {
    const res = await fetch(`${mcpBaseUrl}/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'homeserver_restart_container',
        arguments: {
          container: 'plex',
          reason: 'Plex marked unhealthy',
          timeout_seconds: 15,
          approval_id: 'apr_test_123',
        },
      }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { ok: boolean; result: ContainerRestartResponse };
    assert.equal(body.ok, true);
    assert.equal(body.result.container, 'plex');
    assert.equal(body.result.restarted, true);
    assert.equal(body.result.approval_id, 'apr_test_123');
    assert.equal(lastRestartQuery, '?t=15');
  });
});

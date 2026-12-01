import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApprovalStore } from './db.js';
import { ApprovalGateService } from './gate.js';
import { DEFAULT_TTL_SECONDS, PolicyEngine } from './policy.js';
import { createApprovalServer } from './server.js';
import { HttpUpstreamExecutor } from './upstream.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

function parsePort(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 && parsed <= 65535 ? parsed : fallback;
}

function parseOptionalInt(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isInteger(parsed) ? parsed : undefined;
}

const port = parsePort(process.env.APPROVAL_GATE_PORT, 8700);
const host = process.env.APPROVAL_GATE_HOST ?? '0.0.0.0';
const secret = process.env.APPROVAL_GATE_SECRET;
const defaultTtlSeconds =
  parseOptionalInt(process.env.APPROVAL_DEFAULT_TTL_SECONDS) ?? DEFAULT_TTL_SECONDS;
const dbPath = process.env.APPROVAL_DB_PATH ?? '/data/approvals.sqlite';
const policyPath =
  process.env.APPROVAL_POLICY_PATH ?? resolve(__dirname, '..', 'policy.yaml');

const pigeoncoopUrl = process.env.MCP_PIGEONCOOP_URL ?? 'http://mcp-pigeoncoop:8720';
const googleUrl = process.env.MCP_GOOGLE_URL ?? 'http://mcp-google-workspace:8730';
const agyUltraUrl = process.env.MCP_AGY_ULTRA_URL ?? 'http://host.docker.internal:8740';

const policy = PolicyEngine.fromFile(policyPath, defaultTtlSeconds);
const store = new ApprovalStore(dbPath);
const upstream = new HttpUpstreamExecutor({
  servers: {
    pigeoncoop: pigeoncoopUrl,
    'google-workspace': googleUrl,
    'agy-ultra': agyUltraUrl,
  },
  serverTimeouts: {
    'agy-ultra': 330_000,
  },
  callPath: process.env.MCP_UPSTREAM_CALL_PATH ?? '/call',
  secret,
});

const gate = new ApprovalGateService(store, policy, upstream);
const server = createApprovalServer({
  gate,
  store,
  policy,
  secret,
});

server.listen(port, host, () => {
  console.log(
    JSON.stringify({
      level: 'info',
      service: 'approval-gate',
      event: 'listening',
      host,
      port,
      db_path: dbPath,
      policy_rules: policy.getRules().length,
      default_ttl_seconds: policy.getDefaultTtlSeconds(),
      auth_enabled: Boolean(secret && secret.trim().length > 0),
    }),
  );
});

function shutdown(signal: string): void {
  console.log(JSON.stringify({ level: 'info', service: 'approval-gate', event: 'shutdown', signal }));
  gate.stop();
  server.close(() => {
    store.close();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

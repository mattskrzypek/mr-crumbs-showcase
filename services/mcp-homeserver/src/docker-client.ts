import os from 'node:os';
import {
  ContainerHealthStatus,
  ContainerLogsRequest,
  ContainerLogsResponse,
  ContainerRestartRequest,
  ContainerRestartResponse,
  ContainerState,
  ContainerSummary,
  CoopHealthStatus,
  HOMESERVER_DEFAULT_LOG_LINES,
  HOMESERVER_DEFAULT_MAX_LOG_LINES,
  HOMESERVER_HARD_MAX_LOG_LINES,
  HOMESERVER_MAX_LINE_LENGTH,
  HomeserverHealthSnapshot,
  SystemMetrics,
} from './types.js';

export const PROTECTED_CONTAINERS = new Set<string>([
  'mr-crumbs-tailscale',
  'mr-crumbs-docker-proxy',
  'tailscale',
  'docker-socket-proxy',
]);

const VALID_CONTAINER_REF = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;

const VALID_STATES = new Set<ContainerState>([
  'running',
  'exited',
  'restarting',
  'paused',
  'dead',
  'created',
  'removing',
]);

interface DockerPort {
  IP?: string;
  PrivatePort?: number;
  PublicPort?: number;
  Type?: string;
}

interface DockerContainerRaw {
  Id: string;
  Names?: string[];
  Image?: string;
  State?: string;
  Status?: string;
  Created?: number;
  Ports?: DockerPort[];
}

interface DockerInfoRaw {
  Name?: string;
  NCPU?: number;
  MemTotal?: number;
  Containers?: number;
  ContainersRunning?: number;
  ContainersPaused?: number;
  ContainersStopped?: number;
}

export class HomeserverError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number = 500,
    public readonly code: string = 'HOMESERVER_ERROR',
  ) {
    super(message);
    this.name = 'HomeserverError';
  }
}

export interface DockerProxyClientOptions {
  proxyHost: string;
  maxLogLines?: number;
  maxLineLength?: number;
  requestTimeoutMs?: number;
}

export function validateProxyHost(rawHost: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawHost);
  } catch {
    throw new HomeserverError(
      `Invalid DOCKER_PROXY_HOST URL: ${rawHost}`,
      500,
      'INVALID_PROXY_HOST',
    );
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new HomeserverError(
      `DOCKER_PROXY_HOST must use http:// or https:// (got ${parsed.protocol}). Raw Docker sockets are forbidden.`,
      500,
      'FORBIDDEN_PROTOCOL',
    );
  }
  return parsed.toString().replace(/\/+$/, '');
}

export function validateContainerRef(ref: string): string {
  const trimmed = ref.trim();
  if (!trimmed || !VALID_CONTAINER_REF.test(trimmed)) {
    throw new HomeserverError(
      `Invalid container identifier "${ref}". Must match ${VALID_CONTAINER_REF.source}.`,
      400,
      'INVALID_CONTAINER_REF',
    );
  }
  return trimmed;
}

export function parseHealthStatus(statusText: string): ContainerHealthStatus {
  const lower = statusText.toLowerCase();
  if (lower.includes('(unhealthy)')) return 'unhealthy';
  if (lower.includes('(healthy)')) return 'healthy';
  if (lower.includes('(health: starting)')) return 'starting';
  return 'none';
}

export function normalizeContainerState(rawState?: string): ContainerState {
  const lower = (rawState ?? '').toLowerCase() as ContainerState;
  if (VALID_STATES.has(lower)) {
    return lower;
  }
  return 'exited';
}

export function mapDockerContainer(raw: DockerContainerRaw): ContainerSummary {
  const rawName = raw.Names?.[0] ?? raw.Id.slice(0, 12);
  const name = rawName.replace(/^\/+/, '');
  const statusText = raw.Status ?? '';
  const createdMs = typeof raw.Created === 'number' ? raw.Created * 1000 : Date.now();
  const portsExposed = Array.isArray(raw.Ports)
    ? raw.Ports.some((p) => typeof p.PublicPort === 'number' && p.PublicPort > 0)
    : false;

  return {
    id: raw.Id.slice(0, 12),
    name,
    image: raw.Image ?? 'unknown',
    state: normalizeContainerState(raw.State),
    health: parseHealthStatus(statusText),
    status_text: statusText,
    created_at: new Date(createdMs).toISOString(),
    ports_exposed: portsExposed,
  };
}

/**
 * Strips Docker multiplexed 8-byte stream headers ([streamType, 0, 0, 0, sizeBE32])
 * when present, or falls back cleanly to UTF-8 text for TTY/plain log streams.
 */
export function demuxDockerLogs(buffer: Buffer): string {
  if (buffer.length === 0) return '';

  // Check if buffer looks like a Docker multiplexed stream:
  // byte 0 is 0 (stdin), 1 (stdout), or 2 (stderr); bytes 1..3 are 0x00.
  const looksMultiplexed =
    buffer.length >= 8 &&
    (buffer[0] === 0 || buffer[0] === 1 || buffer[0] === 2) &&
    buffer[1] === 0 &&
    buffer[2] === 0 &&
    buffer[3] === 0;

  if (!looksMultiplexed) {
    return buffer.toString('utf8');
  }

  const chunks: string[] = [];
  let offset = 0;

  while (offset + 8 <= buffer.length) {
    const streamType = buffer[offset];
    const zeroPad =
      buffer[offset + 1] === 0 && buffer[offset + 2] === 0 && buffer[offset + 3] === 0;

    if ((streamType !== 0 && streamType !== 1 && streamType !== 2) || !zeroPad) {
      // Fallback: append remainder as plain UTF-8
      chunks.push(buffer.subarray(offset).toString('utf8'));
      break;
    }

    const frameSize = buffer.readUInt32BE(offset + 4);
    offset += 8;
    const end = Math.min(offset + frameSize, buffer.length);
    chunks.push(buffer.subarray(offset, end).toString('utf8'));
    offset = end;
  }

  return chunks.join('');
}

export class DockerProxyClient {
  public readonly proxyHost: string;
  public readonly maxLogLines: number;
  public readonly maxLineLength: number;
  private readonly requestTimeoutMs: number;

  constructor(options: DockerProxyClientOptions) {
    this.proxyHost = validateProxyHost(options.proxyHost);
    const configuredMax = options.maxLogLines ?? HOMESERVER_DEFAULT_MAX_LOG_LINES;
    this.maxLogLines = Math.max(1, Math.min(configuredMax, HOMESERVER_HARD_MAX_LOG_LINES));
    this.maxLineLength = options.maxLineLength ?? HOMESERVER_MAX_LINE_LENGTH;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 15_000;
  }

  private async request(
    path: string,
    init: RequestInit = {},
  ): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs);
    try {
      const url = `${this.proxyHost}${path}`;
      const res = await fetch(url, {
        ...init,
        signal: controller.signal,
      });
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new HomeserverError(
        `Failed to reach docker-socket-proxy at ${this.proxyHost}${path}: ${msg}`,
        502,
        'DOCKER_PROXY_UNREACHABLE',
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async ping(): Promise<boolean> {
    try {
      const res = await this.request('/_ping');
      return res.ok;
    } catch {
      return false;
    }
  }

  async listContainers(): Promise<ContainerSummary[]> {
    const res = await this.request('/containers/json?all=1');
    if (!res.ok) {
      throw new HomeserverError(
        `Docker proxy returned ${res.status} listing containers`,
        res.status === 404 ? 404 : 502,
        'DOCKER_LIST_FAILED',
      );
    }
    const raw = (await res.json()) as DockerContainerRaw[];
    return raw.map(mapDockerContainer);
  }

  async getInfo(): Promise<DockerInfoRaw> {
    const res = await this.request('/info');
    if (!res.ok) {
      throw new HomeserverError(
        `Docker proxy returned ${res.status} fetching /info`,
        502,
        'DOCKER_INFO_FAILED',
      );
    }
    return (await res.json()) as DockerInfoRaw;
  }

  async getHealthSnapshot(): Promise<HomeserverHealthSnapshot> {
    const [containers, info] = await Promise.all([
      this.listContainers(),
      this.getInfo(),
    ]);

    const now = new Date().toISOString();
    const containersRunning = containers.filter((c) => c.state === 'running').length;
    const containersUnhealthy = containers.filter((c) => c.health === 'unhealthy').length;

    const loadAvg = os.loadavg();
    const totalMem =
      typeof info.MemTotal === 'number' && info.MemTotal > 0
        ? info.MemTotal
        : os.totalmem();
    const freeMem = Math.min(os.freemem(), totalMem);
    const usedMem = Math.max(0, totalMem - freeMem);
    const memPercent =
      totalMem > 0 ? Math.round((usedMem / totalMem) * 1000) / 10 : 0;

    const cpuCount =
      typeof info.NCPU === 'number' && info.NCPU > 0 ? info.NCPU : Math.max(1, os.cpus().length);
    const cpuPercent = Math.min(100, Math.round((loadAvg[0] / cpuCount) * 1000) / 10);

    const metrics: SystemMetrics = {
      hostname: info.Name || os.hostname(),
      timestamp: now,
      uptime_seconds: Math.floor(os.uptime()),
      cpu_percent: Math.max(0, cpuPercent),
      load_avg_1m: Math.round(loadAvg[0] * 100) / 100,
      load_avg_5m: Math.round(loadAvg[1] * 100) / 100,
      load_avg_15m: Math.round(loadAvg[2] * 100) / 100,
      memory_used_bytes: Math.floor(usedMem),
      memory_total_bytes: Math.floor(totalMem),
      memory_percent: Math.max(0, Math.min(100, memPercent)),
      containers_total: containers.length,
      containers_running: containersRunning,
      containers_unhealthy: containersUnhealthy,
    };

    let status: CoopHealthStatus = 'nominal';
    if (
      containersUnhealthy > 0 ||
      containers.some((c) => c.state === 'dead' || c.state === 'restarting')
    ) {
      status = 'critical';
    } else if (
      containers.some((c) => c.state === 'exited' || c.state === 'paused' || c.health === 'starting')
    ) {
      status = 'degraded';
    }

    return {
      status,
      checked_at: now,
      metrics,
      containers,
    };
  }

  async resolveContainer(ref: string): Promise<ContainerSummary | undefined> {
    const validRef = validateContainerRef(ref);
    const containers = await this.listContainers();
    return containers.find(
      (c) => c.name === validRef || c.id === validRef || c.id.startsWith(validRef),
    );
  }

  async getContainerLogs(req: ContainerLogsRequest): Promise<ContainerLogsResponse> {
    const validRef = validateContainerRef(req.container);
    const requestedTail =
      typeof req.tail === 'number' && Number.isFinite(req.tail)
        ? Math.floor(req.tail)
        : HOMESERVER_DEFAULT_LOG_LINES;
    const clampedTail = Math.max(1, Math.min(requestedTail, this.maxLogLines));
    const tailWasClamped = requestedTail > this.maxLogLines;

    const params = new URLSearchParams({
      stdout: '1',
      stderr: '1',
      tail: String(clampedTail),
      timestamps: req.timestamps === false ? '0' : '1',
    });

    if (typeof req.since_seconds === 'number' && req.since_seconds > 0) {
      const sinceEpoch = Math.floor(Date.now() / 1000) - Math.floor(req.since_seconds);
      params.set('since', String(Math.max(0, sinceEpoch)));
    }

    const matched = await this.resolveContainer(validRef);
    const targetId = matched?.id ?? validRef;

    const res = await this.request(
      `/containers/${encodeURIComponent(targetId)}/logs?${params.toString()}`,
    );

    if (res.status === 404) {
      throw new HomeserverError(
        `Container "${validRef}" not found`,
        404,
        'CONTAINER_NOT_FOUND',
      );
    }
    if (!res.ok) {
      throw new HomeserverError(
        `Docker proxy returned ${res.status} fetching logs for "${validRef}"`,
        502,
        'DOCKER_LOGS_FAILED',
      );
    }

    const buf = Buffer.from(await res.arrayBuffer());
    const text = demuxDockerLogs(buf);
    const rawLines = text
      .split(/\r?\n/)
      .filter((line, idx, arr) => !(idx === arr.length - 1 && line === ''));

    let truncated = tailWasClamped;
    let lines = rawLines;
    if (lines.length > clampedTail) {
      lines = lines.slice(-clampedTail);
      truncated = true;
    }

    lines = lines.map((line) => {
      if (line.length > this.maxLineLength) {
        truncated = true;
        return `${line.slice(0, this.maxLineLength)}... [truncated]`;
      }
      return line;
    });

    return {
      container: matched?.name ?? validRef,
      container_id: targetId,
      lines,
      line_count: lines.length,
      truncated,
      max_lines: this.maxLogLines,
      fetched_at: new Date().toISOString(),
    };
  }

  async restartContainer(req: ContainerRestartRequest): Promise<ContainerRestartResponse> {
    const validRef = validateContainerRef(req.container);
    if (!req.reason || !req.reason.trim()) {
      throw new HomeserverError(
        'A non-empty reason is required to restart a container.',
        400,
        'MISSING_REASON',
      );
    }

    const matched = await this.resolveContainer(validRef);
    if (!matched) {
      throw new HomeserverError(
        `Container "${validRef}" not found`,
        404,
        'CONTAINER_NOT_FOUND',
      );
    }

    if (
      (PROTECTED_CONTAINERS.has(matched.name) || PROTECTED_CONTAINERS.has(validRef)) &&
      req.force !== true
    ) {
      throw new HomeserverError(
        `Refusing to restart protected infrastructure container "${matched.name}" without explicit force=true (prevents self-lockout).`,
        403,
        'PROTECTED_CONTAINER',
      );
    }

    const rawTimeout =
      typeof req.timeout_seconds === 'number' && Number.isFinite(req.timeout_seconds)
        ? Math.floor(req.timeout_seconds)
        : 10;
    const timeoutSeconds = Math.max(1, Math.min(rawTimeout, 60));

    const previousState = matched.state;
    const res = await this.request(
      `/containers/${encodeURIComponent(matched.id)}/restart?t=${timeoutSeconds}`,
      { method: 'POST' },
    );

    if (res.status === 404) {
      throw new HomeserverError(
        `Container "${matched.name}" not found during restart`,
        404,
        'CONTAINER_NOT_FOUND',
      );
    }
    if (!res.ok) {
      throw new HomeserverError(
        `Docker proxy returned ${res.status} restarting "${matched.name}"`,
        502,
        'DOCKER_RESTART_FAILED',
      );
    }

    const updated = await this.resolveContainer(matched.id).catch(() => undefined);

    return {
      container: matched.name,
      container_id: matched.id,
      restarted: true,
      previous_state: previousState,
      current_state: updated?.state ?? 'running',
      restarted_at: new Date().toISOString(),
      ...(req.approval_id ? { approval_id: req.approval_id } : {}),
    };
  }

  async inspectContainer(containerRef: string): Promise<Record<string, unknown>> {
    const validRef = validateContainerRef(containerRef);
    const matched = await this.resolveContainer(validRef);
    if (!matched) {
      throw new HomeserverError(`Container "${validRef}" not found`, 404, 'CONTAINER_NOT_FOUND');
    }

    const res = await this.request(`/containers/${encodeURIComponent(matched.id)}/json`, {
      method: 'GET',
    });
    if (!res.ok) {
      throw new HomeserverError(
        `Docker proxy returned ${res.status} inspecting "${matched.name}"`,
        502,
        'DOCKER_INSPECT_FAILED',
      );
    }

    const raw = (await res.json()) as Record<string, any>;
    const envRaw: string[] = Array.isArray(raw?.Config?.Env) ? raw.Config.Env : [];
    // Never expose env secret values — return key names only.
    const envKeys = envRaw.map((entry) => entry.split('=')[0]).filter(Boolean);
    const mounts = Array.isArray(raw?.Mounts)
      ? raw.Mounts.map((m: any) => ({
          type: m.Type,
          source: m.Source,
          destination: m.Destination,
          rw: m.RW,
        }))
      : [];

    return {
      id: matched.id,
      name: matched.name,
      image: raw?.Config?.Image ?? matched.image,
      state: raw?.State?.Status ?? matched.state,
      running: Boolean(raw?.State?.Running),
      restarting: Boolean(raw?.State?.Restarting),
      oom_killed: Boolean(raw?.State?.OOMKilled),
      exit_code: raw?.State?.ExitCode ?? 0,
      restart_count: raw?.RestartCount ?? 0,
      started_at: raw?.State?.StartedAt ?? null,
      finished_at: raw?.State?.FinishedAt ?? null,
      health: raw?.State?.Health
        ? {
            status: raw.State.Health.Status,
            failing_streak: raw.State.Health.FailingStreak,
            last_log: Array.isArray(raw.State.Health.Log)
              ? raw.State.Health.Log.slice(-2)
              : [],
          }
        : null,
      restart_policy: raw?.HostConfig?.RestartPolicy?.Name ?? 'no',
      mounts,
      env_keys: envKeys,
      inspected_at: new Date().toISOString(),
    };
  }

  async startContainer(req: {
    container: string;
    reason: string;
    approval_id?: string;
  }): Promise<Record<string, unknown>> {
    const validRef = validateContainerRef(req.container);
    if (!req.reason || !req.reason.trim()) {
      throw new HomeserverError(
        'A non-empty reason is required to start a container.',
        400,
        'MISSING_REASON',
      );
    }
    const matched = await this.resolveContainer(validRef);
    if (!matched) {
      throw new HomeserverError(`Container "${validRef}" not found`, 404, 'CONTAINER_NOT_FOUND');
    }

    const previousState = matched.state;
    const res = await this.request(`/containers/${encodeURIComponent(matched.id)}/start`, {
      method: 'POST',
    });
    if (!res.ok && res.status !== 304) {
      throw new HomeserverError(
        `Docker proxy returned ${res.status} starting "${matched.name}"`,
        502,
        'DOCKER_START_FAILED',
      );
    }

    const updated = await this.resolveContainer(matched.id).catch(() => undefined);
    return {
      container: matched.name,
      container_id: matched.id,
      started: true,
      already_running: res.status === 304,
      previous_state: previousState,
      current_state: updated?.state ?? 'running',
      started_at: new Date().toISOString(),
      ...(req.approval_id ? { approval_id: req.approval_id } : {}),
    };
  }

  async stopContainer(req: {
    container: string;
    reason: string;
    timeout_seconds?: number;
    force?: boolean;
    approval_id?: string;
  }): Promise<Record<string, unknown>> {
    const validRef = validateContainerRef(req.container);
    if (!req.reason || !req.reason.trim()) {
      throw new HomeserverError(
        'A non-empty reason is required to stop a container.',
        400,
        'MISSING_REASON',
      );
    }
    const matched = await this.resolveContainer(validRef);
    if (!matched) {
      throw new HomeserverError(`Container "${validRef}" not found`, 404, 'CONTAINER_NOT_FOUND');
    }
    if (
      (PROTECTED_CONTAINERS.has(matched.name) || PROTECTED_CONTAINERS.has(validRef)) &&
      req.force !== true
    ) {
      throw new HomeserverError(
        `Refusing to stop protected infrastructure container "${matched.name}" without explicit force=true (prevents self-lockout).`,
        403,
        'PROTECTED_CONTAINER',
      );
    }

    const rawTimeout =
      typeof req.timeout_seconds === 'number' && Number.isFinite(req.timeout_seconds)
        ? Math.floor(req.timeout_seconds)
        : 10;
    const timeoutSeconds = Math.max(1, Math.min(rawTimeout, 60));

    const previousState = matched.state;
    const res = await this.request(
      `/containers/${encodeURIComponent(matched.id)}/stop?t=${timeoutSeconds}`,
      { method: 'POST' },
    );
    if (!res.ok && res.status !== 304) {
      throw new HomeserverError(
        `Docker proxy returned ${res.status} stopping "${matched.name}"`,
        502,
        'DOCKER_STOP_FAILED',
      );
    }

    const updated = await this.resolveContainer(matched.id).catch(() => undefined);
    return {
      container: matched.name,
      container_id: matched.id,
      stopped: true,
      already_stopped: res.status === 304,
      previous_state: previousState,
      current_state: updated?.state ?? 'exited',
      stopped_at: new Date().toISOString(),
      ...(req.approval_id ? { approval_id: req.approval_id } : {}),
    };
  }

  async removeContainer(req: {
    container: string;
    reason: string;
    stop_first?: boolean;
    timeout_seconds?: number;
    approval_id?: string;
  }): Promise<Record<string, unknown>> {
    const validRef = validateContainerRef(req.container);
    if (!req.reason || !req.reason.trim()) {
      throw new HomeserverError(
        'A non-empty reason is required to remove a container.',
        400,
        'MISSING_REASON',
      );
    }

    const matched = await this.resolveContainer(validRef);
    if (!matched) {
      throw new HomeserverError(`Container "${validRef}" not found`, 404, 'CONTAINER_NOT_FOUND');
    }

    if (PROTECTED_CONTAINERS.has(matched.name) || PROTECTED_CONTAINERS.has(validRef)) {
      throw new HomeserverError(
        `Refusing to remove protected infrastructure container "${matched.name}" (prevents self-lockout).`,
        403,
        'PROTECTED_CONTAINER',
      );
    }

    const previousState = matched.state;
    let stoppedFirst = false;

    if (matched.state === 'running' && req.stop_first !== false) {
      const rawTimeout =
        typeof req.timeout_seconds === 'number' && Number.isFinite(req.timeout_seconds)
          ? Math.floor(req.timeout_seconds)
          : 10;
      const timeoutSeconds = Math.max(1, Math.min(rawTimeout, 60));

      const stopRes = await this.request(
        `/containers/${encodeURIComponent(matched.id)}/stop?t=${timeoutSeconds}`,
        { method: 'POST' },
      );
      if (!stopRes.ok && stopRes.status !== 304) {
        throw new HomeserverError(
          `Docker proxy returned ${stopRes.status} stopping "${matched.name}" before removal`,
          502,
          'DOCKER_STOP_FAILED',
        );
      }
      stoppedFirst = true;
    }

    // Security invariant: NEVER delete volumes (v=0 hardcoded).
    const res = await this.request(
      `/containers/${encodeURIComponent(matched.id)}?v=0&force=0`,
      { method: 'DELETE' },
    );
    if (res.status === 404) {
      throw new HomeserverError(
        `Container "${matched.name}" not found during removal`,
        404,
        'CONTAINER_NOT_FOUND',
      );
    }
    if (!res.ok) {
      throw new HomeserverError(
        `Docker proxy returned ${res.status} removing "${matched.name}"`,
        502,
        'DOCKER_REMOVE_FAILED',
      );
    }

    return {
      container: matched.name,
      container_id: matched.id,
      removed: true,
      stopped_first: stoppedFirst,
      volumes_preserved: true,
      previous_state: previousState,
      removed_at: new Date().toISOString(),
      ...(req.approval_id ? { approval_id: req.approval_id } : {}),
    };
  }
}

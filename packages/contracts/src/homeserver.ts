/**
 * Homeserver Host & Container Ops contracts shared between `mcp-homeserver` and `crumbs-web`.
 */

export type ContainerState =
  | 'running'
  | 'exited'
  | 'restarting'
  | 'paused'
  | 'dead'
  | 'created'
  | 'removing';

export type ContainerHealthStatus = 'healthy' | 'unhealthy' | 'starting' | 'none';

export interface ContainerSummary {
  id: string;
  name: string;
  image: string;
  state: ContainerState;
  health: ContainerHealthStatus;
  status_text: string;
  created_at: string;
  started_at?: string;
  uptime_seconds?: number;
  restart_count?: number;
  /** Indicates whether the container publishes any host ports (for security visibility). */
  ports_exposed: boolean;
}

export interface SystemMetrics {
  hostname: string;
  timestamp: string;
  uptime_seconds: number;
  cpu_percent: number;
  load_avg_1m: number;
  load_avg_5m: number;
  load_avg_15m: number;
  memory_used_bytes: number;
  memory_total_bytes: number;
  memory_percent: number;
  containers_total: number;
  containers_running: number;
  containers_unhealthy: number;
}

export type CoopHealthStatus = 'nominal' | 'degraded' | 'critical';

export interface HomeserverHealthSnapshot {
  status: CoopHealthStatus;
  checked_at: string;
  metrics: SystemMetrics;
  containers: ContainerSummary[];
}

export const HOMESERVER_DEFAULT_LOG_LINES = 100 as const;
export const HOMESERVER_MAX_LOG_LINES = 200 as const;

export interface ContainerLogsRequest {
  /** Container name or short ID. */
  container: string;
  /** Number of trailing lines to fetch (bounded to <= HOMESERVER_MAX_LOG_LINES). */
  tail?: number;
  /** Optional lookback window in seconds. */
  since_seconds?: number;
  timestamps?: boolean;
}

export interface ContainerLogsResponse {
  container: string;
  container_id: string;
  lines: string[];
  line_count: number;
  truncated: boolean;
  max_lines: number;
  fetched_at: string;
}

/**
 * Approval-gated container restart request payload.
 * Must always pass through `approval-gate` before `mcp-homeserver` executes it.
 */
export interface ContainerRestartRequest {
  /** Container name or short ID to restart. */
  container: string;
  /** Human-readable reason surfaced in the Approval Drawer and audit log. */
  reason: string;
  /** Graceful stop timeout in seconds before SIGKILL (default 10, max 60). */
  timeout_seconds?: number;
}

export interface ContainerRestartResponse {
  container: string;
  container_id: string;
  restarted: boolean;
  previous_state: ContainerState;
  current_state: ContainerState;
  restarted_at: string;
  approval_id?: string;
}

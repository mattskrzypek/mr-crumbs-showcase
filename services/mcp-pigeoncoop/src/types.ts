/**
 * Contracts aligned with `packages/contracts/src/pigeoncoop.ts`.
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

export interface PigeonCoopHealthSnapshot {
  status: CoopHealthStatus;
  checked_at: string;
  metrics: SystemMetrics;
  containers: ContainerSummary[];
}

export const PIGEONCOOP_DEFAULT_LOG_LINES = 100 as const;
export const PIGEONCOOP_DEFAULT_MAX_LOG_LINES = 200 as const;
export const PIGEONCOOP_HARD_MAX_LOG_LINES = 500 as const;
export const PIGEONCOOP_MAX_LINE_LENGTH = 2000 as const;

export interface ContainerLogsRequest {
  container: string;
  tail?: number;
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

export interface ContainerRestartRequest {
  container: string;
  reason: string;
  timeout_seconds?: number;
  force?: boolean;
  approval_id?: string;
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

export interface McpToolDefinition {
  name: string;
  description: string;
  readOnly: boolean;
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  inputSchema: Record<string, unknown>;
}

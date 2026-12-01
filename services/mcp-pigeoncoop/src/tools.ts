import { DockerProxyClient, PigeonCoopError } from './docker-client.js';
import { McpToolDefinition } from './types.js';

export const PIGEONCOOP_TOOLS: McpToolDefinition[] = [
  {
    name: 'pigeoncoop_list_containers',
    description:
      'List all Docker containers on PigeonCoop with their status, health, image, and port exposure.',
    readOnly: true,
    riskLevel: 'low',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {},
    },
  },
  {
    name: 'pigeoncoop_health_snapshot',
    description:
      'Fetch a full PigeonCoop health snapshot including host system metrics and all container summaries.',
    readOnly: true,
    riskLevel: 'low',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {},
    },
  },
  {
    name: 'pigeoncoop_container_logs',
    description:
      'Fetch bounded trailing stdout/stderr logs for a specific PigeonCoop container.',
    readOnly: true,
    riskLevel: 'low',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['container'],
      properties: {
        container: {
          type: 'string',
          minLength: 1,
          description: 'Container name or short ID.',
        },
        tail: {
          type: 'integer',
          minimum: 1,
          maximum: 500,
          default: 100,
          description: 'Number of trailing lines to fetch (clamped to server max).',
        },
        since_seconds: {
          type: 'integer',
          minimum: 1,
          description: 'Optional lookback window in seconds.',
        },
        timestamps: {
          type: 'boolean',
          default: true,
          description: 'Include timestamps in log lines.',
        },
      },
    },
  },
  {
    name: 'pigeoncoop_restart_container',
    description:
      'Restart a PigeonCoop container (approval-gated). Protected infrastructure containers require explicit force=true.',
    readOnly: false,
    riskLevel: 'high',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['container', 'reason'],
      properties: {
        container: {
          type: 'string',
          minLength: 1,
          description: 'Container name or short ID to restart.',
        },
        reason: {
          type: 'string',
          minLength: 1,
          description: 'Human-readable reason for the restart.',
        },
        timeout_seconds: {
          type: 'integer',
          minimum: 1,
          maximum: 60,
          default: 10,
          description: 'Graceful stop timeout in seconds before SIGKILL.',
        },
        force: {
          type: 'boolean',
          default: false,
          description: 'Explicitly allow restarting protected infrastructure containers.',
        },
        approval_id: {
          type: 'string',
          description: 'Optional approval request ID from approval-gate.',
        },
      },
    },
  },
  {
    name: 'pigeoncoop_inspect_container',
    description:
      'Inspect a PigeonCoop container state, healthcheck history, restart count, mounts, and env key names (read-only, secret values redacted).',
    readOnly: true,
    riskLevel: 'low',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['container'],
      properties: {
        container: {
          type: 'string',
          minLength: 1,
          description: 'Container name or short ID to inspect.',
        },
      },
    },
  },
  {
    name: 'pigeoncoop_start_container',
    description:
      'Start a stopped PigeonCoop container (approval-gated).',
    readOnly: false,
    riskLevel: 'high',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['container', 'reason'],
      properties: {
        container: {
          type: 'string',
          minLength: 1,
          description: 'Container name or short ID to start.',
        },
        reason: {
          type: 'string',
          minLength: 1,
          description: 'Human-readable reason for starting the container.',
        },
        approval_id: {
          type: 'string',
          description: 'Optional approval request ID from approval-gate.',
        },
      },
    },
  },
  {
    name: 'pigeoncoop_stop_container',
    description:
      'Gracefully stop a running PigeonCoop container for maintenance (approval-gated). Protected infrastructure containers require explicit force=true.',
    readOnly: false,
    riskLevel: 'high',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['container', 'reason'],
      properties: {
        container: {
          type: 'string',
          minLength: 1,
          description: 'Container name or short ID to stop.',
        },
        reason: {
          type: 'string',
          minLength: 1,
          description: 'Human-readable reason for stopping the container.',
        },
        timeout_seconds: {
          type: 'integer',
          minimum: 1,
          maximum: 60,
          default: 10,
          description: 'Graceful stop timeout in seconds before SIGKILL.',
        },
        force: {
          type: 'boolean',
          default: false,
          description: 'Explicitly allow stopping protected infrastructure containers.',
        },
        approval_id: {
          type: 'string',
          description: 'Optional approval request ID from approval-gate.',
        },
      },
    },
  },
  {
    name: 'pigeoncoop_remove_container',
    description:
      'Gracefully stop (if running) and remove a Docker container on PigeonCoop while strictly preserving all volumes (v=0). Requires critical human approval.',
    readOnly: false,
    riskLevel: 'critical',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['container', 'reason'],
      properties: {
        container: {
          type: 'string',
          minLength: 1,
          description: 'Container name or short ID to shut down and remove.',
        },
        reason: {
          type: 'string',
          minLength: 1,
          description: 'Human-readable reason for removing the container.',
        },
        stop_first: {
          type: 'boolean',
          default: true,
          description: 'Gracefully stop the container before removing if it is running (default true).',
        },
        timeout_seconds: {
          type: 'integer',
          minimum: 1,
          maximum: 60,
          default: 10,
          description: 'Graceful stop timeout in seconds before SIGKILL.',
        },
        approval_id: {
          type: 'string',
          description: 'Optional approval request ID from approval-gate.',
        },
      },
    },
  },
];

export async function executePigeonCoopTool(
  client: DockerProxyClient,
  toolName: string,
  args: Record<string, unknown> = {},
): Promise<unknown> {
  switch (toolName) {
    case 'pigeoncoop_list_containers': {
      const containers = await client.listContainers();
      return {
        containers,
        checked_at: new Date().toISOString(),
      };
    }
    case 'pigeoncoop_health_snapshot': {
      return client.getHealthSnapshot();
    }
    case 'pigeoncoop_container_logs': {
      if (typeof args.container !== 'string' || !args.container.trim()) {
        throw new PigeonCoopError(
          'Missing required string argument "container"',
          400,
          'INVALID_ARGUMENTS',
        );
      }
      return client.getContainerLogs({
        container: args.container,
        tail: typeof args.tail === 'number' ? args.tail : undefined,
        since_seconds:
          typeof args.since_seconds === 'number' ? args.since_seconds : undefined,
        timestamps: typeof args.timestamps === 'boolean' ? args.timestamps : undefined,
      });
    }
    case 'pigeoncoop_restart_container': {
      if (typeof args.container !== 'string' || !args.container.trim()) {
        throw new PigeonCoopError(
          'Missing required string argument "container"',
          400,
          'INVALID_ARGUMENTS',
        );
      }
      if (typeof args.reason !== 'string' || !args.reason.trim()) {
        throw new PigeonCoopError(
          'Missing required string argument "reason"',
          400,
          'INVALID_ARGUMENTS',
        );
      }
      return client.restartContainer({
        container: args.container,
        reason: args.reason,
        timeout_seconds:
          typeof args.timeout_seconds === 'number' ? args.timeout_seconds : undefined,
        force: args.force === true,
        approval_id: typeof args.approval_id === 'string' ? args.approval_id : undefined,
      });
    }
    case 'pigeoncoop_inspect_container': {
      if (typeof args.container !== 'string' || !args.container.trim()) {
        throw new PigeonCoopError(
          'Missing required string argument "container"',
          400,
          'INVALID_ARGUMENTS',
        );
      }
      return client.inspectContainer(args.container);
    }
    case 'pigeoncoop_start_container': {
      if (typeof args.container !== 'string' || !args.container.trim()) {
        throw new PigeonCoopError(
          'Missing required string argument "container"',
          400,
          'INVALID_ARGUMENTS',
        );
      }
      if (typeof args.reason !== 'string' || !args.reason.trim()) {
        throw new PigeonCoopError(
          'Missing required string argument "reason"',
          400,
          'INVALID_ARGUMENTS',
        );
      }
      return client.startContainer({
        container: args.container,
        reason: args.reason,
        approval_id: typeof args.approval_id === 'string' ? args.approval_id : undefined,
      });
    }
    case 'pigeoncoop_stop_container': {
      if (typeof args.container !== 'string' || !args.container.trim()) {
        throw new PigeonCoopError(
          'Missing required string argument "container"',
          400,
          'INVALID_ARGUMENTS',
        );
      }
      if (typeof args.reason !== 'string' || !args.reason.trim()) {
        throw new PigeonCoopError(
          'Missing required string argument "reason"',
          400,
          'INVALID_ARGUMENTS',
        );
      }
      return client.stopContainer({
        container: args.container,
        reason: args.reason,
        timeout_seconds:
          typeof args.timeout_seconds === 'number' ? args.timeout_seconds : undefined,
        force: args.force === true,
        approval_id: typeof args.approval_id === 'string' ? args.approval_id : undefined,
      });
    }
    case 'pigeoncoop_remove_container': {
      if (typeof args.container !== 'string' || !args.container.trim()) {
        throw new PigeonCoopError(
          'Missing required string argument "container"',
          400,
          'INVALID_ARGUMENTS',
        );
      }
      if (typeof args.reason !== 'string' || !args.reason.trim()) {
        throw new PigeonCoopError(
          'Missing required string argument "reason"',
          400,
          'INVALID_ARGUMENTS',
        );
      }
      return client.removeContainer({
        container: args.container,
        reason: args.reason,
        stop_first: args.stop_first !== false,
        timeout_seconds:
          typeof args.timeout_seconds === 'number' ? args.timeout_seconds : undefined,
        approval_id: typeof args.approval_id === 'string' ? args.approval_id : undefined,
      });
    }
    default:
      throw new PigeonCoopError(`Unknown tool "${toolName}"`, 404, 'UNKNOWN_TOOL');
  }
}

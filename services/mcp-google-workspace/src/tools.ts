import { GoogleWorkspaceClient } from './google-api.js';
import { GoogleWorkspaceError } from './oauth.js';

export interface McpToolDefinition {
  name: string;
  description: string;
  readOnly: boolean;
  riskLevel: 'low' | 'medium' | 'high';
  inputSchema: Record<string, unknown>;
}

export const GOOGLE_WORKSPACE_TOOLS: McpToolDefinition[] = [
  // --- Read tools ---
  {
    name: 'gmail_list_messages',
    description: 'List Gmail messages matching an optional search query.',
    readOnly: true,
    riskLevel: 'low',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: { type: 'string', description: 'Gmail search query (e.g. "is:unread").' },
        max_results: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
        label_ids: { type: 'array', items: { type: 'string' } },
      },
    },
  },
  {
    name: 'gmail_get_message',
    description: 'Fetch a specific Gmail message by ID.',
    readOnly: true,
    riskLevel: 'low',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['message_id'],
      properties: {
        message_id: { type: 'string', minLength: 1 },
        format: {
          type: 'string',
          enum: ['minimal', 'full', 'raw', 'metadata'],
          default: 'full',
        },
      },
    },
  },
  {
    name: 'calendar_list_events',
    description: 'List upcoming or time-bounded Google Calendar events.',
    readOnly: true,
    riskLevel: 'low',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        calendar_id: { type: 'string', default: 'primary' },
        time_min: { type: 'string', format: 'date-time' },
        time_max: { type: 'string', format: 'date-time' },
        max_results: { type: 'integer', minimum: 1, maximum: 100, default: 25 },
        query: { type: 'string' },
      },
    },
  },
  {
    name: 'drive_search_files',
    description: 'Search Google Drive files using Drive query syntax.',
    readOnly: true,
    riskLevel: 'low',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: { type: 'string', description: 'Drive search query (e.g. "name contains \'budget\'").' },
        page_size: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
      },
    },
  },
  {
    name: 'drive_get_file_metadata',
    description: 'Retrieve metadata for a Google Drive file by ID.',
    readOnly: true,
    riskLevel: 'low',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['file_id'],
      properties: {
        file_id: { type: 'string', minLength: 1 },
      },
    },
  },

  // --- Write tools (gated by approval-gate) ---
  {
    name: 'gmail_send_message',
    description: 'Send an email via Gmail (approval-gated).',
    readOnly: false,
    riskLevel: 'high',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['to', 'subject', 'body'],
      properties: {
        to: { type: 'string', minLength: 3 },
        subject: { type: 'string', minLength: 1 },
        body: { type: 'string', minLength: 1 },
        cc: { type: 'string' },
        bcc: { type: 'string' },
        thread_id: { type: 'string' },
      },
    },
  },
  {
    name: 'gmail_create_draft',
    description: 'Create a Gmail draft message (approval-gated).',
    readOnly: false,
    riskLevel: 'medium',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['to', 'subject', 'body'],
      properties: {
        to: { type: 'string', minLength: 3 },
        subject: { type: 'string', minLength: 1 },
        body: { type: 'string', minLength: 1 },
        cc: { type: 'string' },
        bcc: { type: 'string' },
        thread_id: { type: 'string' },
      },
    },
  },
  {
    name: 'calendar_create_event',
    description: 'Create a new Google Calendar event (approval-gated).',
    readOnly: false,
    riskLevel: 'medium',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['summary', 'start', 'end'],
      properties: {
        calendar_id: { type: 'string', default: 'primary' },
        summary: { type: 'string', minLength: 1 },
        start: { type: 'string', format: 'date-time' },
        end: { type: 'string', format: 'date-time' },
        description: { type: 'string' },
        location: { type: 'string' },
        attendees: { type: 'array', items: { type: 'string' } },
      },
    },
  },
  {
    name: 'calendar_update_event',
    description: 'Update an existing Google Calendar event (approval-gated).',
    readOnly: false,
    riskLevel: 'medium',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['event_id'],
      properties: {
        calendar_id: { type: 'string', default: 'primary' },
        event_id: { type: 'string', minLength: 1 },
        summary: { type: 'string' },
        start: { type: 'string', format: 'date-time' },
        end: { type: 'string', format: 'date-time' },
        description: { type: 'string' },
        location: { type: 'string' },
      },
    },
  },
  {
    name: 'calendar_delete_event',
    description: 'Delete a Google Calendar event by ID (approval-gated).',
    readOnly: false,
    riskLevel: 'high',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['event_id'],
      properties: {
        calendar_id: { type: 'string', default: 'primary' },
        event_id: { type: 'string', minLength: 1 },
      },
    },
  },
];

function requireString(args: Record<string, unknown>, field: string): string {
  const val = args[field];
  if (typeof val !== 'string' || !val.trim()) {
    throw new GoogleWorkspaceError(
      `Missing required string argument "${field}"`,
      400,
      'INVALID_ARGUMENTS',
    );
  }
  return val.trim();
}

export async function executeGoogleWorkspaceTool(
  client: GoogleWorkspaceClient,
  toolName: string,
  args: Record<string, unknown> = {},
): Promise<unknown> {
  switch (toolName) {
    case 'gmail_list_messages':
      return client.gmailListMessages({
        query: typeof args.query === 'string' ? args.query : undefined,
        max_results: typeof args.max_results === 'number' ? args.max_results : undefined,
        label_ids: Array.isArray(args.label_ids)
          ? args.label_ids.filter((x): x is string => typeof x === 'string')
          : undefined,
      });

    case 'gmail_get_message':
      return client.gmailGetMessage({
        message_id: requireString(args, 'message_id'),
        format: typeof args.format === 'string' ? args.format : undefined,
      });

    case 'gmail_send_message':
      return client.gmailSendMessage({
        to: requireString(args, 'to'),
        subject: requireString(args, 'subject'),
        body: requireString(args, 'body'),
        cc: typeof args.cc === 'string' ? args.cc : undefined,
        bcc: typeof args.bcc === 'string' ? args.bcc : undefined,
        thread_id: typeof args.thread_id === 'string' ? args.thread_id : undefined,
      });

    case 'gmail_create_draft':
      return client.gmailCreateDraft({
        to: requireString(args, 'to'),
        subject: requireString(args, 'subject'),
        body: requireString(args, 'body'),
        cc: typeof args.cc === 'string' ? args.cc : undefined,
        bcc: typeof args.bcc === 'string' ? args.bcc : undefined,
        thread_id: typeof args.thread_id === 'string' ? args.thread_id : undefined,
      });

    case 'calendar_list_events':
      return client.calendarListEvents({
        calendar_id: typeof args.calendar_id === 'string' ? args.calendar_id : undefined,
        time_min: typeof args.time_min === 'string' ? args.time_min : undefined,
        time_max: typeof args.time_max === 'string' ? args.time_max : undefined,
        max_results: typeof args.max_results === 'number' ? args.max_results : undefined,
        query: typeof args.query === 'string' ? args.query : undefined,
      });

    case 'calendar_create_event':
      return client.calendarCreateEvent({
        calendar_id: typeof args.calendar_id === 'string' ? args.calendar_id : undefined,
        summary: requireString(args, 'summary'),
        start: requireString(args, 'start'),
        end: requireString(args, 'end'),
        description: typeof args.description === 'string' ? args.description : undefined,
        location: typeof args.location === 'string' ? args.location : undefined,
        attendees: Array.isArray(args.attendees)
          ? args.attendees.filter((x): x is string => typeof x === 'string')
          : undefined,
      });

    case 'calendar_update_event':
      return client.calendarUpdateEvent({
        calendar_id: typeof args.calendar_id === 'string' ? args.calendar_id : undefined,
        event_id: requireString(args, 'event_id'),
        summary: typeof args.summary === 'string' ? args.summary : undefined,
        start: typeof args.start === 'string' ? args.start : undefined,
        end: typeof args.end === 'string' ? args.end : undefined,
        description: typeof args.description === 'string' ? args.description : undefined,
        location: typeof args.location === 'string' ? args.location : undefined,
      });

    case 'calendar_delete_event':
      return client.calendarDeleteEvent({
        calendar_id: typeof args.calendar_id === 'string' ? args.calendar_id : undefined,
        event_id: requireString(args, 'event_id'),
      });

    case 'drive_search_files':
      return client.driveSearchFiles({
        query: typeof args.query === 'string' ? args.query : undefined,
        page_size: typeof args.page_size === 'number' ? args.page_size : undefined,
      });

    case 'drive_get_file_metadata':
      return client.driveGetFileMetadata({
        file_id: requireString(args, 'file_id'),
      });

    default:
      throw new GoogleWorkspaceError(`Unknown tool "${toolName}"`, 404, 'UNKNOWN_TOOL');
  }
}

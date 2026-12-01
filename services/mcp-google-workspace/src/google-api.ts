import { GoogleOAuthManager, GoogleWorkspaceError } from './oauth.js';

function encodeBase64Url(input: string): string {
  return Buffer.from(input, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function buildRawRfc2822Email(params: {
  to: string;
  subject: string;
  body: string;
  cc?: string;
  bcc?: string;
  replyTo?: string;
}): string {
  const headers = [
    `To: ${params.to}`,
    `Subject: ${params.subject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
  ];
  if (params.cc) headers.push(`Cc: ${params.cc}`);
  if (params.bcc) headers.push(`Bcc: ${params.bcc}`);
  if (params.replyTo) headers.push(`Reply-To: ${params.replyTo}`);
  return `${headers.join('\r\n')}\r\n\r\n${params.body}`;
}

export class GoogleWorkspaceClient {
  constructor(private readonly oauth: GoogleOAuthManager) {}

  private async apiRequest<T>(url: string, init: RequestInit = {}): Promise<T> {
    const token = await this.oauth.getValidAccessToken();
    const res = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
    });

    if (res.status === 204) {
      return {} as T;
    }

    const text = await res.text();
    if (!res.ok) {
      throw new GoogleWorkspaceError(
        `Google API error (${res.status}): ${text.slice(0, 400)}`,
        res.status >= 400 && res.status < 500 ? res.status : 502,
        'GOOGLE_API_ERROR',
      );
    }

    return (text ? JSON.parse(text) : {}) as T;
  }

  // --- Gmail ---
  async gmailListMessages(args: { query?: string; max_results?: number; label_ids?: string[] }) {
    const params = new URLSearchParams();
    if (args.query) params.set('q', args.query);
    params.set('maxResults', String(Math.max(1, Math.min(args.max_results ?? 20, 100))));
    if (Array.isArray(args.label_ids)) {
      for (const id of args.label_ids) params.append('labelIds', id);
    }
    return this.apiRequest(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages?${params.toString()}`,
    );
  }

  async gmailGetMessage(args: { message_id: string; format?: string }) {
    const format = args.format ?? 'full';
    return this.apiRequest(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(args.message_id)}?format=${encodeURIComponent(format)}`,
    );
  }

  async gmailSendMessage(args: {
    to: string;
    subject: string;
    body: string;
    cc?: string;
    bcc?: string;
    thread_id?: string;
  }) {
    const raw = encodeBase64Url(buildRawRfc2822Email(args));
    return this.apiRequest('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      body: JSON.stringify({
        raw,
        ...(args.thread_id ? { threadId: args.thread_id } : {}),
      }),
    });
  }

  async gmailCreateDraft(args: {
    to: string;
    subject: string;
    body: string;
    cc?: string;
    bcc?: string;
    thread_id?: string;
  }) {
    const raw = encodeBase64Url(buildRawRfc2822Email(args));
    return this.apiRequest('https://gmail.googleapis.com/gmail/v1/users/me/drafts', {
      method: 'POST',
      body: JSON.stringify({
        message: {
          raw,
          ...(args.thread_id ? { threadId: args.thread_id } : {}),
        },
      }),
    });
  }

  // --- Calendar ---
  async calendarListEvents(args: {
    calendar_id?: string;
    time_min?: string;
    time_max?: string;
    max_results?: number;
    query?: string;
  }) {
    const calId = encodeURIComponent(args.calendar_id ?? 'primary');
    const params = new URLSearchParams({
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: String(Math.max(1, Math.min(args.max_results ?? 25, 100))),
    });
    if (args.time_min) params.set('timeMin', args.time_min);
    if (args.time_max) params.set('timeMax', args.time_max);
    if (args.query) params.set('q', args.query);

    return this.apiRequest(
      `https://www.googleapis.com/calendar/v3/calendars/${calId}/events?${params.toString()}`,
    );
  }

  async calendarCreateEvent(args: {
    calendar_id?: string;
    summary: string;
    start: string;
    end: string;
    description?: string;
    location?: string;
    attendees?: string[];
  }) {
    const calId = encodeURIComponent(args.calendar_id ?? 'primary');
    return this.apiRequest(
      `https://www.googleapis.com/calendar/v3/calendars/${calId}/events`,
      {
        method: 'POST',
        body: JSON.stringify({
          summary: args.summary,
          description: args.description,
          location: args.location,
          start: { dateTime: args.start },
          end: { dateTime: args.end },
          ...(args.attendees ? { attendees: args.attendees.map((email) => ({ email })) } : {}),
        }),
      },
    );
  }

  async calendarUpdateEvent(args: {
    calendar_id?: string;
    event_id: string;
    summary?: string;
    start?: string;
    end?: string;
    description?: string;
    location?: string;
  }) {
    const calId = encodeURIComponent(args.calendar_id ?? 'primary');
    const evId = encodeURIComponent(args.event_id);
    const patch: Record<string, unknown> = {};
    if (args.summary !== undefined) patch.summary = args.summary;
    if (args.description !== undefined) patch.description = args.description;
    if (args.location !== undefined) patch.location = args.location;
    if (args.start !== undefined) patch.start = { dateTime: args.start };
    if (args.end !== undefined) patch.end = { dateTime: args.end };

    return this.apiRequest(
      `https://www.googleapis.com/calendar/v3/calendars/${calId}/events/${evId}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      },
    );
  }

  async calendarDeleteEvent(args: { calendar_id?: string; event_id: string }) {
    const calId = encodeURIComponent(args.calendar_id ?? 'primary');
    const evId = encodeURIComponent(args.event_id);
    await this.apiRequest(
      `https://www.googleapis.com/calendar/v3/calendars/${calId}/events/${evId}`,
      { method: 'DELETE' },
    );
    return { deleted: true, calendar_id: args.calendar_id ?? 'primary', event_id: args.event_id };
  }

  // --- Drive ---
  async driveSearchFiles(args: { query?: string; page_size?: number }) {
    const params = new URLSearchParams({
      pageSize: String(Math.max(1, Math.min(args.page_size ?? 20, 100))),
      fields: 'files(id,name,mimeType,modifiedTime,size,webViewLink)',
    });
    if (args.query) params.set('q', args.query);
    return this.apiRequest(
      `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
    );
  }

  async driveGetFileMetadata(args: { file_id: string }) {
    const params = new URLSearchParams({
      fields: 'id,name,mimeType,description,modifiedTime,createdTime,size,owners,webViewLink',
    });
    return this.apiRequest(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(args.file_id)}?${params.toString()}`,
    );
  }
}

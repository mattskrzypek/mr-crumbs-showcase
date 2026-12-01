import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { GoogleWorkspaceClient } from '../src/google-api.js';
import { GoogleOAuthManager } from '../src/oauth.js';
import { createGoogleWorkspaceServer } from '../src/server.js';
import { GOOGLE_WORKSPACE_TOOLS } from '../src/tools.js';

describe('mcp-google-workspace', () => {
  let server: http.Server;
  let baseUrl: string;
  const missingTokenPath = path.join(os.tmpdir(), `mr-crumbs-nonexistent-${Date.now()}.json`);

  before(async () => {
    const oauth = new GoogleOAuthManager({ tokenPath: missingTokenPath });
    const client = new GoogleWorkspaceClient(oauth);
    server = createGoogleWorkspaceServer(oauth, client);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert(addr && typeof addr === 'object');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('stays healthy in unconfigured mode when token file is missing', async () => {
    const res = await fetch(`${baseUrl}/health`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.status, 'ok');
    assert.equal(body.service, 'mcp-google-workspace');
    assert.equal(body.oauth_configured, false);
    assert.equal(body.token_path, missingTokenPath);
  });

  it('exposes all 10 read and write tool schemas via GET /tools', async () => {
    const res = await fetch(`${baseUrl}/tools`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      tools: Array<{ name: string; readOnly: boolean; inputSchema: Record<string, unknown> }>;
    };
    assert.equal(body.tools.length, 10);

    const readTools = body.tools.filter((t) => t.readOnly).map((t) => t.name);
    const writeTools = body.tools.filter((t) => !t.readOnly).map((t) => t.name);

    assert.deepEqual(readTools, [
      'gmail_list_messages',
      'gmail_get_message',
      'calendar_list_events',
      'drive_search_files',
      'drive_get_file_metadata',
    ]);
    assert.deepEqual(writeTools, [
      'gmail_send_message',
      'gmail_create_draft',
      'calendar_create_event',
      'calendar_update_event',
      'calendar_delete_event',
    ]);

    for (const tool of GOOGLE_WORKSPACE_TOOLS) {
      assert.equal(tool.inputSchema.type, 'object');
    }
  });

  it('returns structured OAUTH_NOT_CONFIGURED error on tool call when tokens are missing', async () => {
    const res = await fetch(`${baseUrl}/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'gmail_list_messages',
        arguments: { query: 'is:unread' },
      }),
    });
    assert.equal(res.status, 503);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.ok, false);
    assert.equal(body.error_code, 'OAUTH_NOT_CONFIGURED');
    assert.equal(body.setup_guide, 'services/mcp-google-workspace/OAUTH_SETUP.md');

    // JSON-RPC 2.0 mode
    const rpcRes = await fetch(`${baseUrl}/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 42,
        method: 'tools/call',
        params: { name: 'drive_search_files', arguments: { query: 'trashed = false' } },
      }),
    });
    assert.equal(rpcRes.status, 200);
    const rpcBody = (await rpcRes.json()) as {
      error: { data: { errorCode: string } };
    };
    assert.equal(rpcBody.error.data.errorCode, 'OAUTH_NOT_CONFIGURED');
  });

  it('validates required arguments before attempting OAuth calls', async () => {
    const res = await fetch(`${baseUrl}/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'gmail_send_message',
        arguments: { to: 'test@example.com' },
      }),
    });
    assert.equal(res.status, 400);
    const body = (await res.json()) as { error_code: string };
    assert.equal(body.error_code, 'INVALID_ARGUMENTS');
  });
});

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync, mkdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  buildAgyArgs,
  DEFAULT_CWD,
  validateCwd,
  type AgyRunner,
  type AgyRunRequest,
  type AgyRunResult,
} from '../src/agy-runner.js';
import { createAgyUltraServer, parseBindHosts } from '../src/server.js';

class MockAgyRunner implements AgyRunner {
  public readonly agyBin = '/mock/bin/agy';
  public readonly calls: AgyRunRequest[] = [];

  async run(req: AgyRunRequest): Promise<AgyRunResult> {
    this.calls.push(req);
    return {
      ok: true,
      mode: req.mode,
      cwd: req.cwd,
      exit_code: 0,
      duration_ms: 42,
      output: {
        summary: `mock:${req.mode}:${req.prompt}`,
        args: buildAgyArgs(req),
      },
    };
  }
}

describe('parseBindHosts', () => {
  it('defaults to 127.0.0.1 when unset', () => {
    assert.deepEqual(parseBindHosts(undefined, undefined), ['127.0.0.1']);
    assert.deepEqual(parseBindHosts('', ''), ['127.0.0.1']);
  });

  it('supports comma-separated loopback + Docker bridge IPs and deduplicates', () => {
    assert.deepEqual(parseBindHosts('127.0.0.1, 172.18.0.1, 127.0.0.1'), [
      '127.0.0.1',
      '172.18.0.1',
    ]);
    assert.deepEqual(parseBindHosts(undefined, '172.18.0.1'), ['172.18.0.1']);
  });

  it('strictly rejects wildcard bind hosts (0.0.0.0, ::, *)', () => {
    for (const bad of ['0.0.0.0', '::', '*', '127.0.0.1,0.0.0.0']) {
      assert.throws(() => parseBindHosts(bad), /Refusing to bind/);
    }
  });
});

describe('validateCwd sandbox', () => {
  const sandboxBase = mkdtempSync(join(tmpdir(), 'agy-ultra-sandbox-'));
  const allowedRoot = join(sandboxBase, 'home-matt');
  const projectDir = join(allowedRoot, 'Projects', 'MrCrumbs');
  const outsideDir = join(sandboxBase, 'outside');
  const symlinkEscape = join(allowedRoot, 'escape-link');

  before(() => {
    mkdirSync(projectDir, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });
    symlinkSync(outsideDir, symlinkEscape);
  });

  after(() => {
    rmSync(sandboxBase, { recursive: true, force: true });
  });

  it('defaults to defaultCwd and accepts subdirectories inside allowedRoot', () => {
    assert.equal(
      validateCwd(undefined, { allowedRoot, defaultCwd: projectDir }),
      projectDir,
    );
    assert.equal(
      validateCwd(allowedRoot, { allowedRoot, defaultCwd: projectDir }),
      allowedRoot,
    );
    assert.equal(
      validateCwd(projectDir, { allowedRoot, defaultCwd: projectDir }),
      projectDir,
    );
  });

  it('rejects paths outside allowedRoot, path traversal, prefix tricks, null bytes, and symlink escapes', () => {
    const opts = { allowedRoot, defaultCwd: projectDir };

    assert.throws(() => validateCwd('/etc', opts), /outside allowed root/);
    assert.throws(() => validateCwd(outsideDir, opts), /outside allowed root/);
    assert.throws(() => validateCwd('../../../etc', opts), /outside allowed root/);
    assert.throws(() => validateCwd(`${allowedRoot}-evil`, opts), /outside allowed root/);
    assert.throws(() => validateCwd(`${projectDir}\0evil`, opts), /null byte/i);
    assert.throws(() => validateCwd(symlinkEscape, opts), /symlink resolves outside/i);
  });
});

describe('buildAgyArgs', () => {
  it('builds exact CLI arguments for ultra_ask (plan) and ultra_run_task (auto)', () => {
    assert.deepEqual(
      buildAgyArgs({
        mode: 'plan',
        prompt: 'Check docker-compose.yml; rm -rf /',
        cwd: DEFAULT_CWD,
        timeoutSeconds: 180,
      }),
      [
        '-p',
        'Check docker-compose.yml; rm -rf /',
        '--mode',
        'plan',
        '--output-format',
        'json',
        '--print-timeout',
        '180s',
      ],
    );

    assert.deepEqual(
      buildAgyArgs({
        mode: 'auto',
        prompt: 'Fix lint warning in apps/web',
        cwd: DEFAULT_CWD,
        timeoutSeconds: 300,
      }),
      [
        '-p',
        'Fix lint warning in apps/web',
        '--mode',
        'auto',
        '--output-format',
        'json',
        '--print-timeout',
        '300s',
      ],
    );
  });
});

describe('mcp-agy-ultra HTTP server', () => {
  const SECRET = 'test-approval-gate-secret-12345';
  const runner = new MockAgyRunner();
  const sandboxBase = mkdtempSync(join(tmpdir(), 'agy-ultra-http-'));
  const allowedRoot = join(sandboxBase, 'matt');
  const defaultCwd = join(allowedRoot, 'Projects', 'MrCrumbs');

  let baseUrl = '';
  const server = createAgyUltraServer({
    runner,
    secret: SECRET,
    allowedRoot,
    defaultCwd,
  });

  before(async () => {
    mkdirSync(defaultCwd, { recursive: true });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(sandboxBase, { recursive: true, force: true });
  });

  it('serves GET /health without authentication', async () => {
    const res = await fetch(`${baseUrl}/health`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.status, 'ok');
    assert.equal(body.service, 'mcp-agy-ultra');
    assert.equal(body.auth_enabled, true);
  });

  it('enforces APPROVAL_GATE_SECRET on GET /tools and POST /call', async () => {
    const unauthTools = await fetch(`${baseUrl}/tools`);
    assert.equal(unauthTools.status, 401);

    const wrongSecretTools = await fetch(`${baseUrl}/tools`, {
      headers: { 'x-approval-gate-secret': 'wrong-secret' },
    });
    assert.equal(wrongSecretTools.status, 401);

    const unauthCall = await fetch(`${baseUrl}/call`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tool: 'ultra_ask', arguments: { prompt: 'hi' } }),
    });
    assert.equal(unauthCall.status, 401);

    // Accepts Authorization: Bearer, X-Approval-Secret, and X-Approval-Gate-Secret
    const authHeaderVariants: Array<Record<string, string>> = [
      { authorization: `Bearer ${SECRET}` },
      { 'x-approval-secret': SECRET },
      { 'x-approval-gate-secret': SECRET },
    ];
    for (const headers of authHeaderVariants) {
      const res = await fetch(`${baseUrl}/tools`, { headers });
      assert.equal(res.status, 200);
      const body = (await res.json()) as { tools: Array<{ name: string; readOnly: boolean; riskLevel: string }> };
      assert.equal(body.tools.length, 2);
      assert.deepEqual(
        body.tools.map((t) => ({ name: t.name, readOnly: t.readOnly, riskLevel: t.riskLevel })),
        [
          { name: 'ultra_ask', readOnly: true, riskLevel: 'low' },
          { name: 'ultra_run_task', readOnly: false, riskLevel: 'high' },
        ],
      );
    }
  });

  it('executes ultra_ask via direct POST /call and JSON-RPC 2.0 tools/call', async () => {
    runner.calls.length = 0;

    const directRes = await fetch(`${baseUrl}/call`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-approval-gate-secret': SECRET,
      },
      body: JSON.stringify({
        tool: 'ultra_ask',
        arguments: { prompt: 'Summarize approval-gate policy rules' },
      }),
    });
    assert.equal(directRes.status, 200);
    const directBody = (await directRes.json()) as {
      ok: boolean;
      tool: string;
      result: AgyRunResult;
    };
    assert.equal(directBody.ok, true);
    assert.equal(directBody.tool, 'ultra_ask');
    assert.equal(directBody.result.mode, 'plan');
    assert.equal(directBody.result.cwd, defaultCwd);
    assert.equal(runner.calls.at(-1)?.timeoutSeconds, 180);

    const rpcRes = await fetch(`${baseUrl}/call`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${SECRET}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: {
          name: 'ultra_ask',
          arguments: { prompt: 'Check PigeonCoop compose healthcheck', cwd: allowedRoot },
        },
      }),
    });
    assert.equal(rpcRes.status, 200);
    const rpcBody = (await rpcRes.json()) as {
      jsonrpc: string;
      id: number;
      result: { structuredContent: AgyRunResult };
    };
    assert.equal(rpcBody.jsonrpc, '2.0');
    assert.equal(rpcBody.id, 7);
    assert.equal(rpcBody.result.structuredContent.mode, 'plan');
    assert.equal(rpcBody.result.structuredContent.cwd, allowedRoot);
  });

  it('executes ultra_run_task with --mode auto and 300s default timeout', async () => {
    runner.calls.length = 0;

    const res = await fetch(`${baseUrl}/call`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-approval-gate-secret': SECRET,
      },
      body: JSON.stringify({
        tool: 'ultra_run_task',
        arguments: { prompt: 'Update docker-compose.yml healthcheck interval' },
      }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { ok: boolean; tool: string; result: AgyRunResult };
    assert.equal(body.ok, true);
    assert.equal(body.tool, 'ultra_run_task');
    assert.equal(body.result.mode, 'auto');
    assert.equal(runner.calls.at(-1)?.timeoutSeconds, 300);
  });

  it('rejects cwd escaping sandbox and unknown tools with 400', async () => {
    const badCwdRes = await fetch(`${baseUrl}/call`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-approval-gate-secret': SECRET,
      },
      body: JSON.stringify({
        tool: 'ultra_ask',
        arguments: { prompt: 'Read /etc/passwd', cwd: '/etc' },
      }),
    });
    assert.equal(badCwdRes.status, 400);
    const badCwdBody = (await badCwdRes.json()) as { error_code: string };
    assert.equal(badCwdBody.error_code, 'INVALID_CWD');

    const badToolRes = await fetch(`${baseUrl}/call`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-approval-gate-secret': SECRET,
      },
      body: JSON.stringify({
        tool: 'ultra_shell_exec',
        arguments: { prompt: 'whoami' },
      }),
    });
    assert.equal(badToolRes.status, 400);
    const badToolBody = (await badToolRes.json()) as { error_code: string };
    assert.equal(badToolBody.error_code, 'UNKNOWN_TOOL');
  });
});

import { execFile } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, resolve, sep } from 'node:path';

export const DEFAULT_AGY_BIN = '/home/user/.local/bin/agy';
export const DEFAULT_ALLOWED_ROOT = '/home/user';
export const DEFAULT_CWD = '/path/to/mr-crumbs';

export const ULTRA_ASK_DEFAULT_TIMEOUT_SECONDS = 180;
export const ULTRA_RUN_TASK_DEFAULT_TIMEOUT_SECONDS = 300;
export const MIN_TIMEOUT_SECONDS = 15;
export const MAX_PROMPT_LENGTH = 65_536;
const MAX_OUTPUT_BUFFER_BYTES = 10 * 1024 * 1024; // 10 MiB

export class AgyBridgeError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number = 400,
    public readonly code: string = 'AGY_BRIDGE_ERROR',
  ) {
    super(message);
    this.name = 'AgyBridgeError';
  }
}

export type AgyMode = 'plan' | 'auto';

export interface AgyRunRequest {
  mode: AgyMode;
  prompt: string;
  cwd: string;
  timeoutSeconds: number;
}

export interface AgyRunResult {
  ok: boolean;
  mode: AgyMode;
  cwd: string;
  exit_code: number;
  duration_ms: number;
  output: unknown;
  stderr?: string;
}

export interface AgyRunner {
  readonly agyBin: string;
  run(req: AgyRunRequest): Promise<AgyRunResult>;
}

function isWithinRoot(candidate: string, root: string): boolean {
  if (candidate === root) return true;
  const prefix = root.endsWith(sep) ? root : `${root}${sep}`;
  return candidate.startsWith(prefix);
}

export interface ValidateCwdOptions {
  allowedRoot?: string;
  defaultCwd?: string;
  requireExists?: boolean;
}

/**
 * Strictly validate that `cwd` resolves inside `allowedRoot` (default `/home/user`).
 * Rejects path traversal, null bytes, non-directories, and symlinks escaping the root.
 */
export function validateCwd(rawCwd: unknown, options: ValidateCwdOptions = {}): string {
  const allowedRoot = resolve(options.allowedRoot ?? DEFAULT_ALLOWED_ROOT);
  const defaultCwd = resolve(options.defaultCwd ?? DEFAULT_CWD);
  const requireExists = options.requireExists ?? true;

  let candidate: string;
  if (rawCwd === undefined || rawCwd === null || rawCwd === '') {
    candidate = defaultCwd;
  } else if (typeof rawCwd !== 'string') {
    throw new AgyBridgeError('"cwd" must be a string path', 400, 'INVALID_CWD');
  } else {
    if (rawCwd.includes('\0')) {
      throw new AgyBridgeError('Invalid null byte in "cwd"', 400, 'INVALID_CWD');
    }
    const trimmed = rawCwd.trim();
    if (!trimmed) {
      candidate = defaultCwd;
    } else {
      candidate = isAbsolute(trimmed) ? resolve(trimmed) : resolve(defaultCwd, trimmed);
    }
  }

  if (!isWithinRoot(candidate, allowedRoot)) {
    throw new AgyBridgeError(
      `Working directory "${candidate}" is outside allowed root "${allowedRoot}"`,
      400,
      'INVALID_CWD',
    );
  }

  if (requireExists) {
    if (!existsSync(candidate)) {
      throw new AgyBridgeError(
        `Working directory "${candidate}" does not exist`,
        400,
        'INVALID_CWD',
      );
    }

    const realRoot = existsSync(allowedRoot) ? realpathSync(allowedRoot) : allowedRoot;
    const realCandidate = realpathSync(candidate);
    if (!isWithinRoot(realCandidate, realRoot)) {
      throw new AgyBridgeError(
        `Working directory symlink resolves outside allowed root "${allowedRoot}"`,
        400,
        'INVALID_CWD',
      );
    }

    const stats = statSync(realCandidate);
    if (!stats.isDirectory()) {
      throw new AgyBridgeError(
        `Working directory "${candidate}" is not a directory`,
        400,
        'INVALID_CWD',
      );
    }

    return realCandidate;
  }

  return candidate;
}

export function validatePrompt(rawPrompt: unknown): string {
  if (typeof rawPrompt !== 'string' || rawPrompt.trim().length === 0) {
    throw new AgyBridgeError('Missing required non-empty "prompt" string', 400, 'INVALID_PROMPT');
  }
  if (rawPrompt.includes('\0')) {
    throw new AgyBridgeError('Invalid null byte in "prompt"', 400, 'INVALID_PROMPT');
  }
  if (rawPrompt.length > MAX_PROMPT_LENGTH) {
    throw new AgyBridgeError(
      `"prompt" exceeds maximum length of ${MAX_PROMPT_LENGTH} characters`,
      400,
      'INVALID_PROMPT',
    );
  }
  return rawPrompt.trim();
}

export function clampTimeoutSeconds(
  raw: unknown,
  defaultSeconds: number,
  maxSeconds: number,
): number {
  if (raw === undefined || raw === null) return defaultSeconds;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    throw new AgyBridgeError('"timeout_seconds" must be a finite number', 400, 'INVALID_TIMEOUT');
  }
  const rounded = Math.floor(raw);
  if (rounded < MIN_TIMEOUT_SECONDS) return MIN_TIMEOUT_SECONDS;
  if (rounded > maxSeconds) return maxSeconds;
  return rounded;
}

export function buildAgyArgs(req: AgyRunRequest): string[] {
  return [
    '-p',
    req.prompt,
    '--mode',
    req.mode,
    '--output-format',
    'json',
    '--print-timeout',
    `${req.timeoutSeconds}s`,
  ];
}

function parseAgyOutput(stdout: string): unknown {
  const trimmed = stdout.trim();
  if (!trimmed) return '';
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return trimmed;
  }
}

export class ExecFileAgyRunner implements AgyRunner {
  public readonly agyBin: string;

  constructor(agyBin: string = process.env.AGY_BIN ?? DEFAULT_AGY_BIN) {
    this.agyBin = agyBin;
  }

  async run(req: AgyRunRequest): Promise<AgyRunResult> {
    const args = buildAgyArgs(req);
    const startedMs = Date.now();
    // Give `agy` its full `--print-timeout` plus a 15s grace window before hard-killing.
    const execTimeoutMs = (req.timeoutSeconds + 15) * 1000;

    return new Promise<AgyRunResult>((resolvePromise, rejectPromise) => {
      execFile(
        this.agyBin,
        args,
        {
          cwd: req.cwd,
          shell: false,
          timeout: execTimeoutMs,
          maxBuffer: MAX_OUTPUT_BUFFER_BYTES,
          env: process.env,
        },
        (error, stdout, stderr) => {
          const durationMs = Date.now() - startedMs;
          const stderrTrimmed = stderr.trim();

          if (!error) {
            resolvePromise({
              ok: true,
              mode: req.mode,
              cwd: req.cwd,
              exit_code: 0,
              duration_ms: durationMs,
              output: parseAgyOutput(stdout),
              ...(stderrTrimmed ? { stderr: stderrTrimmed.slice(0, 4096) } : {}),
            });
            return;
          }

          const errWithCode = error as NodeJS.ErrnoException & {
            code?: string | number;
            killed?: boolean;
            signal?: string;
          };

          if (errWithCode.code === 'ENOENT') {
            rejectPromise(
              new AgyBridgeError(
                `Antigravity CLI binary not found at "${this.agyBin}"`,
                503,
                'AGY_NOT_FOUND',
              ),
            );
            return;
          }

          if (errWithCode.killed || errWithCode.signal === 'SIGTERM') {
            rejectPromise(
              new AgyBridgeError(
                `Antigravity CLI timed out after ${req.timeoutSeconds}s`,
                504,
                'AGY_TIMEOUT',
              ),
            );
            return;
          }

          const exitCode = typeof errWithCode.code === 'number' ? errWithCode.code : 1;
          resolvePromise({
            ok: false,
            mode: req.mode,
            cwd: req.cwd,
            exit_code: exitCode,
            duration_ms: durationMs,
            output: parseAgyOutput(stdout),
            stderr: (stderrTrimmed || error.message).slice(0, 4096),
          });
        },
      );
    });
  }
}

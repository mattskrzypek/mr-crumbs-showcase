import { readFileSync } from 'node:fs';
import { parse as parseYaml } from 'yaml';
import type { PolicyAction, PolicyRule, RiskLevel } from './types.js';

const VALID_ACTIONS = new Set<PolicyAction>(['allow', 'require_approval', 'deny']);
const VALID_RISKS = new Set<RiskLevel>(['low', 'medium', 'high', 'critical']);

export const MIN_TTL_SECONDS = 30;
export const MAX_TTL_SECONDS = 3600;
export const DEFAULT_TTL_SECONDS = 600;

export interface PolicyFileSchema {
  version?: number;
  default_action?: PolicyAction;
  default_risk_level?: RiskLevel;
  default_ttl_seconds?: number;
  rules: PolicyRule[];
}

export interface PolicyEvaluation {
  action: PolicyAction;
  risk_level: RiskLevel;
  ttl_seconds: number;
  matched_rule_id: string;
  description: string;
  server: string;
  tool_name: string;
}

/**
 * Normalize server aliases (e.g. `mcp-homeserver` -> `homeserver`,
 * `mcp-google-workspace` / `google` -> `google-workspace`) so policy rules
 * match consistently regardless of caller naming.
 */
export function normalizeServerName(rawServer: string): string {
  const normalized = rawServer.trim().toLowerCase();
  if (normalized === 'mcp-homeserver' || normalized === 'homeserver') {
    return 'homeserver';
  }
  if (
    normalized === 'mcp-google-workspace' ||
    normalized === 'google-workspace' ||
    normalized === 'google'
  ) {
    return 'google-workspace';
  }
  if (
    normalized === 'agy-ultra' ||
    normalized === 'mcp-agy-ultra' ||
    normalized === 'ultra'
  ) {
    return 'agy-ultra';
  }
  return normalized;
}

/**
 * Clamp TTL into the contract-valid range [30, 3600] seconds.
 */
export function clampTtlSeconds(ttlSeconds: number | undefined, fallback: number): number {
  const candidate =
    typeof ttlSeconds === 'number' && Number.isFinite(ttlSeconds) ? Math.floor(ttlSeconds) : fallback;
  if (candidate < MIN_TTL_SECONDS) return MIN_TTL_SECONDS;
  if (candidate > MAX_TTL_SECONDS) return MAX_TTL_SECONDS;
  return candidate;
}

/**
 * Convert a simple glob pattern (supporting `*` and `?`) into a RegExp.
 */
function globToRegex(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  const regexStr = '^' + escaped.replace(/\*/g, '.*').replace(/\?/g, '.') + '$';
  return new RegExp(regexStr);
}

function validateRule(raw: unknown, index: number): PolicyRule {
  if (!raw || typeof raw !== 'object') {
    throw new Error(`Policy rule at index ${index} must be an object`);
  }
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || r.id.trim().length === 0) {
    throw new Error(`Policy rule at index ${index} missing valid "id"`);
  }
  if (typeof r.server !== 'string' || r.server.trim().length === 0) {
    throw new Error(`Policy rule "${r.id}" missing valid "server"`);
  }
  if (typeof r.tool_pattern !== 'string' || r.tool_pattern.trim().length === 0) {
    throw new Error(`Policy rule "${r.id}" missing valid "tool_pattern"`);
  }
  if (typeof r.action !== 'string' || !VALID_ACTIONS.has(r.action as PolicyAction)) {
    throw new Error(`Policy rule "${r.id}" has invalid action "${String(r.action)}"`);
  }
  if (typeof r.risk_level !== 'string' || !VALID_RISKS.has(r.risk_level as RiskLevel)) {
    throw new Error(`Policy rule "${r.id}" has invalid risk_level "${String(r.risk_level)}"`);
  }
  if (
    r.ttl_seconds !== undefined &&
    (typeof r.ttl_seconds !== 'number' ||
      !Number.isInteger(r.ttl_seconds) ||
      r.ttl_seconds < MIN_TTL_SECONDS ||
      r.ttl_seconds > MAX_TTL_SECONDS)
  ) {
    throw new Error(
      `Policy rule "${r.id}" has invalid ttl_seconds "${String(r.ttl_seconds)}" (must be integer ${MIN_TTL_SECONDS}-${MAX_TTL_SECONDS})`,
    );
  }
  if (typeof r.description !== 'string') {
    throw new Error(`Policy rule "${r.id}" missing string "description"`);
  }

  return {
    id: r.id.trim(),
    server: r.server === '*' ? '*' : normalizeServerName(r.server),
    tool_pattern: r.tool_pattern.trim(),
    action: r.action as PolicyAction,
    risk_level: r.risk_level as RiskLevel,
    ...(r.ttl_seconds !== undefined ? { ttl_seconds: r.ttl_seconds as number } : {}),
    description: r.description,
  };
}

interface CompiledRule {
  rule: PolicyRule;
  toolRegex: RegExp;
}

export class PolicyEngine {
  private readonly compiledRules: CompiledRule[];
  private readonly defaultTtlSeconds: number;
  private readonly defaultRiskLevel: RiskLevel;

  constructor(rules: PolicyRule[], options?: { defaultTtlSeconds?: number; defaultRiskLevel?: RiskLevel }) {
    this.defaultTtlSeconds = clampTtlSeconds(options?.defaultTtlSeconds, DEFAULT_TTL_SECONDS);
    this.defaultRiskLevel = options?.defaultRiskLevel ?? 'high';
    this.compiledRules = rules.map((rule) => ({
      rule,
      toolRegex: globToRegex(rule.tool_pattern),
    }));
  }

  static fromYamlString(yamlText: string, envDefaultTtlSeconds?: number): PolicyEngine {
    const parsed = parseYaml(yamlText) as Partial<PolicyFileSchema> | null;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.rules)) {
      throw new Error('Invalid policy YAML: expected top-level object with "rules" array');
    }

    // Security invariant: default_action MUST NOT be `allow` (fail-closed).
    if (parsed.default_action === 'allow') {
      throw new Error('Security violation: policy default_action cannot be "allow" (must fail closed)');
    }

    const validatedRules = parsed.rules.map((r, i) => validateRule(r, i));
    const defaultTtl = clampTtlSeconds(
      envDefaultTtlSeconds ?? parsed.default_ttl_seconds,
      DEFAULT_TTL_SECONDS,
    );
    const defaultRisk =
      parsed.default_risk_level && VALID_RISKS.has(parsed.default_risk_level)
        ? parsed.default_risk_level
        : 'high';

    return new PolicyEngine(validatedRules, {
      defaultTtlSeconds: defaultTtl,
      defaultRiskLevel: defaultRisk,
    });
  }

  static fromFile(filePath: string, envDefaultTtlSeconds?: number): PolicyEngine {
    const content = readFileSync(filePath, 'utf8');
    return PolicyEngine.fromYamlString(content, envDefaultTtlSeconds);
  }

  getRules(): PolicyRule[] {
    return this.compiledRules.map((c) => ({ ...c.rule }));
  }

  getDefaultTtlSeconds(): number {
    return this.defaultTtlSeconds;
  }

  /**
   * Evaluate a tool call against the ordered policy rules.
   * Strictly fail-closed: if no rule matches, returns `require_approval`.
   */
  evaluate(rawServer: string, rawToolName: string): PolicyEvaluation {
    const server = normalizeServerName(rawServer);
    const toolName = rawToolName.trim();

    for (const { rule, toolRegex } of this.compiledRules) {
      const serverMatches = rule.server === '*' || rule.server === server;
      if (!serverMatches) continue;
      if (!toolRegex.test(toolName)) continue;

      return {
        action: rule.action,
        risk_level: rule.risk_level,
        ttl_seconds: clampTtlSeconds(rule.ttl_seconds, this.defaultTtlSeconds),
        matched_rule_id: rule.id,
        description: rule.description,
        server,
        tool_name: toolName,
      };
    }

    // Hardcoded fail-closed safety net even if policy.yaml omits a catch-all rule.
    return {
      action: 'require_approval',
      risk_level: this.defaultRiskLevel,
      ttl_seconds: this.defaultTtlSeconds,
      matched_rule_id: 'system-fail-closed-default',
      description: 'Fail-closed default: unmapped tool requires explicit human approval.',
      server,
      tool_name: toolName,
    };
  }
}

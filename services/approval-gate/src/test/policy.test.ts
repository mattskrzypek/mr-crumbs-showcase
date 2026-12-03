import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PolicyEngine } from '../policy.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
// dist/test -> service root
const POLICY_PATH = resolve(__dirname, '..', '..', 'policy.yaml');

describe('PolicyEngine', () => {
  const engine = PolicyEngine.fromFile(POLICY_PATH, 600);

  it('auto-allows read-only Homeserver tools', () => {
    for (const tool of [
      'homeserver_list_containers',
      'homeserver_health_snapshot',
      'homeserver_container_logs',
    ]) {
      const res = engine.evaluate('homeserver', tool);
      assert.equal(res.action, 'allow', `${tool} should be auto-allowed`);
      assert.equal(res.risk_level, 'low');
    }
  });

  it('normalizes server aliases (mcp-homeserver, mcp-google-workspace, google, mcp-agy-ultra, ultra)', () => {
    assert.equal(engine.evaluate('mcp-homeserver', 'homeserver_list_containers').action, 'allow');
    assert.equal(engine.evaluate('mcp-google-workspace', 'gmail_list_messages').action, 'allow');
    assert.equal(engine.evaluate('google', 'calendar_list_events').action, 'allow');
    assert.equal(engine.evaluate('mcp-agy-ultra', 'ultra_ask').action, 'allow');
    assert.equal(engine.evaluate('ultra', 'ultra_ask').action, 'allow');
    assert.equal(engine.evaluate('agy-ultra', 'ultra_run_task').action, 'require_approval');
  });

  it('auto-allows read-only Google Workspace tools', () => {
    for (const tool of [
      'gmail_list_messages',
      'gmail_get_message',
      'calendar_list_events',
      'drive_search_files',
      'drive_get_file_metadata',
    ]) {
      const res = engine.evaluate('google-workspace', tool);
      assert.equal(res.action, 'allow', `${tool} should be auto-allowed`);
      assert.equal(res.risk_level, 'low');
    }
  });

  it('requires approval for mutating/external tools with explicit risk levels', () => {
    const cases: Array<[string, string, string]> = [
      ['homeserver', 'homeserver_restart_container', 'high'],
      ['google-workspace', 'gmail_send_message', 'high'],
      ['google-workspace', 'gmail_create_draft', 'medium'],
      ['google-workspace', 'calendar_create_event', 'medium'],
      ['google-workspace', 'calendar_update_event', 'medium'],
      ['google-workspace', 'calendar_delete_event', 'high'],
      ['google-workspace', 'drive_share_file', 'critical'],
      ['agy-ultra', 'ultra_run_task', 'high'],
    ];

    for (const [server, tool, expectedRisk] of cases) {
      const res = engine.evaluate(server, tool);
      assert.equal(res.action, 'require_approval', `${server}.${tool} must require approval`);
      assert.equal(res.risk_level, expectedRisk, `${server}.${tool} risk level mismatch`);
    }
  });

  it('fails closed (require_approval) for unknown tools and unknown servers', () => {
    const unknownTool = engine.evaluate('homeserver', 'homeserver_exec_shell');
    assert.equal(unknownTool.action, 'require_approval');
    assert.equal(unknownTool.risk_level, 'high');

    const unknownServer = engine.evaluate('mystery-mcp', 'some_read_tool');
    assert.equal(unknownServer.action, 'require_approval');
    assert.equal(unknownServer.risk_level, 'high');
  });

  it('fails closed even when policy YAML omits a catch-all rule', () => {
    const minimal = PolicyEngine.fromYamlString(`
version: 1
rules:
  - id: only-read
    server: homeserver
    tool_pattern: homeserver_list_containers
    action: allow
    risk_level: low
    description: Read containers
`);
    assert.equal(minimal.evaluate('homeserver', 'homeserver_list_containers').action, 'allow');
    const unmapped = minimal.evaluate('homeserver', 'homeserver_delete_everything');
    assert.equal(unmapped.action, 'require_approval');
    assert.equal(unmapped.matched_rule_id, 'system-fail-closed-default');
  });

  it('rejects policy YAML attempting to set default_action: allow', () => {
    assert.throws(() => {
      PolicyEngine.fromYamlString(`
version: 1
default_action: allow
rules: []
`);
    }, /fail closed/i);
  });
});

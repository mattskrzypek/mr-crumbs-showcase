import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type {
  ApprovalRequest,
  ApprovalStatus,
  AuditEventType,
  AuditLogEntry,
  ListApprovalsQuery,
  ListAuditQuery,
  RiskLevel,
} from './types.js';

interface ApprovalRow {
  id: string;
  tool_call_id: string;
  server: string;
  tool_name: string;
  original_args_json: string;
  edited_args_json: string | null;
  summary: string;
  risk_level: RiskLevel;
  status: ApprovalStatus;
  requested_by: string;
  session_id: string | null;
  channel: 'chat' | 'voice' | 'cron' | null;
  created_at: string;
  expires_at: string;
  decided_at: string | null;
  decided_by: string | null;
  decision_reason: string | null;
  execution_result_json: string | null;
  execution_error: string | null;
}

interface AuditRow {
  id: string;
  timestamp: string;
  event_type: AuditEventType;
  approval_id: string | null;
  server: string;
  tool_name: string;
  actor: string;
  status: ApprovalStatus | 'allowed' | 'denied';
  risk_level: RiskLevel;
  summary: string;
  metadata_json: string | null;
}

function rowToApproval(row: ApprovalRow): ApprovalRequest {
  const result: ApprovalRequest = {
    id: row.id,
    tool_call_id: row.tool_call_id,
    server: row.server,
    tool_name: row.tool_name,
    original_args: JSON.parse(row.original_args_json) as Record<string, unknown>,
    summary: row.summary,
    risk_level: row.risk_level,
    status: row.status,
    requested_by: row.requested_by,
    created_at: row.created_at,
    expires_at: row.expires_at,
  };

  if (row.edited_args_json !== null) {
    result.edited_args = JSON.parse(row.edited_args_json) as Record<string, unknown>;
  }
  if (row.session_id !== null) {
    result.session_id = row.session_id;
  }
  if (row.channel !== null) {
    result.channel = row.channel;
  }
  if (row.decided_at !== null) {
    result.decided_at = row.decided_at;
  }
  if (row.decided_by !== null) {
    result.decided_by = row.decided_by;
  }
  if (row.decision_reason !== null) {
    result.decision_reason = row.decision_reason;
  }
  if (row.execution_result_json !== null) {
    result.execution_result = JSON.parse(row.execution_result_json) as unknown;
  }
  if (row.execution_error !== null) {
    result.execution_error = row.execution_error;
  }

  return result;
}

function rowToAuditEntry(row: AuditRow): AuditLogEntry {
  const entry: AuditLogEntry = {
    id: row.id,
    timestamp: row.timestamp,
    event_type: row.event_type,
    server: row.server,
    tool_name: row.tool_name,
    actor: row.actor,
    status: row.status,
    risk_level: row.risk_level,
    summary: row.summary,
  };

  if (row.approval_id !== null) {
    entry.approval_id = row.approval_id;
  }
  if (row.metadata_json !== null) {
    entry.metadata = JSON.parse(row.metadata_json) as Record<string, unknown>;
  }

  return entry;
}

export interface CreateApprovalInput {
  id?: string;
  tool_call_id: string;
  server: string;
  tool_name: string;
  original_args: Record<string, unknown>;
  summary: string;
  risk_level: RiskLevel;
  requested_by: string;
  session_id?: string;
  channel?: 'chat' | 'voice' | 'cron';
  created_at: string;
  expires_at: string;
}

export interface CreateAuditInput {
  event_type: AuditEventType;
  approval_id?: string;
  server: string;
  tool_name: string;
  actor: string;
  status: ApprovalStatus | 'allowed' | 'denied';
  risk_level: RiskLevel;
  summary: string;
  metadata?: Record<string, unknown>;
  timestamp?: string;
}

export class ApprovalStore {
  private readonly db: DatabaseSync;
  private readonly isMemory: boolean;

  constructor(dbPath: string) {
    this.isMemory = dbPath === ':memory:';
    if (!this.isMemory) {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.initSchema();
  }

  private initSchema(): void {
    if (!this.isMemory) {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }
    this.db.exec('PRAGMA foreign_keys = ON;');

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS approval_requests (
        id TEXT PRIMARY KEY,
        tool_call_id TEXT NOT NULL,
        server TEXT NOT NULL,
        tool_name TEXT NOT NULL,
        original_args_json TEXT NOT NULL,
        edited_args_json TEXT,
        summary TEXT NOT NULL,
        risk_level TEXT NOT NULL,
        status TEXT NOT NULL,
        requested_by TEXT NOT NULL,
        session_id TEXT,
        channel TEXT,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        decided_at TEXT,
        decided_by TEXT,
        decision_reason TEXT,
        execution_result_json TEXT,
        execution_error TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_approvals_status_created
        ON approval_requests(status, created_at DESC);

      CREATE INDEX IF NOT EXISTS idx_approvals_expires
        ON approval_requests(status, expires_at);

      CREATE TABLE IF NOT EXISTS audit_log (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        timestamp TEXT NOT NULL,
        event_type TEXT NOT NULL,
        approval_id TEXT,
        server TEXT NOT NULL,
        tool_name TEXT NOT NULL,
        actor TEXT NOT NULL,
        status TEXT NOT NULL,
        risk_level TEXT NOT NULL,
        summary TEXT NOT NULL,
        metadata_json TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_audit_timestamp
        ON audit_log(timestamp DESC, seq DESC);

      CREATE INDEX IF NOT EXISTS idx_audit_server
        ON audit_log(server);

      CREATE INDEX IF NOT EXISTS idx_audit_event_type
        ON audit_log(event_type);

      CREATE TRIGGER IF NOT EXISTS trg_audit_log_no_update
      BEFORE UPDATE ON audit_log
      BEGIN
        SELECT RAISE(ABORT, 'audit_log is immutable and cannot be updated');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_audit_log_no_delete
      BEFORE DELETE ON audit_log
      BEGIN
        SELECT RAISE(ABORT, 'audit_log is immutable and cannot be deleted');
      END;
    `);
  }

  ping(): boolean {
    try {
      const row = this.db.prepare('SELECT 1 AS ok').get() as { ok?: number } | undefined;
      return row?.ok === 1;
    } catch {
      return false;
    }
  }

  close(): void {
    this.db.close();
  }

  createApproval(input: CreateApprovalInput): ApprovalRequest {
    const id = input.id ?? `apr_${randomUUID()}`;
    const stmt = this.db.prepare(`
      INSERT INTO approval_requests (
        id, tool_call_id, server, tool_name, original_args_json,
        summary, risk_level, status, requested_by, session_id, channel,
        created_at, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)
    `);

    stmt.run(
      id,
      input.tool_call_id,
      input.server,
      input.tool_name,
      JSON.stringify(input.original_args),
      input.summary,
      input.risk_level,
      input.requested_by,
      input.session_id ?? null,
      input.channel ?? null,
      input.created_at,
      input.expires_at,
    );

    const created = this.getApprovalById(id);
    if (!created) {
      throw new Error(`Failed to reload newly created approval ${id}`);
    }
    return created;
  }

  getApprovalById(id: string): ApprovalRequest | null {
    const row = this.db
      .prepare('SELECT * FROM approval_requests WHERE id = ?')
      .get(id) as ApprovalRow | undefined;
    return row ? rowToApproval(row) : null;
  }

  listApprovals(query: ListApprovalsQuery = {}): { approvals: ApprovalRequest[]; total: number } {
    const clauses: string[] = [];
    const params: (string | number)[] = [];

    if (query.status && query.status !== 'all') {
      clauses.push('status = ?');
      params.push(query.status);
    }
    if (query.server) {
      clauses.push('server = ?');
      params.push(query.server);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.min(Math.max(1, query.limit ?? 100), 500);

    const countRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM approval_requests ${where}`)
      .get(...params) as { cnt: number };

    const rows = this.db
      .prepare(`SELECT * FROM approval_requests ${where} ORDER BY created_at DESC LIMIT ?`)
      .all(...params, limit) as unknown as ApprovalRow[];

    return {
      approvals: rows.map(rowToApproval),
      total: countRow.cnt,
    };
  }

  /**
   * Atomically expire all pending approval requests whose `expires_at <= nowIso`.
   * Returns the list of newly expired requests and records an immutable audit entry for each.
   */
  expireStaleRequests(now: Date = new Date()): ApprovalRequest[] {
    const nowIso = now.toISOString();
    const expiredRows = this.db
      .prepare(
        `SELECT * FROM approval_requests WHERE status = 'pending' AND expires_at <= ? ORDER BY expires_at ASC`,
      )
      .all(nowIso) as unknown as ApprovalRow[];

    if (expiredRows.length === 0) {
      return [];
    }

    const updateStmt = this.db.prepare(`
      UPDATE approval_requests
      SET status = 'expired',
          decided_at = ?,
          decided_by = 'system:ttl',
          decision_reason = 'Approval request expired before human decision (fail-closed)'
      WHERE id = ? AND status = 'pending'
    `);

    const newlyExpired: ApprovalRequest[] = [];
    for (const row of expiredRows) {
      const info = updateStmt.run(nowIso, row.id);
      if (info.changes > 0) {
        const updated = this.getApprovalById(row.id);
        if (updated) {
          newlyExpired.push(updated);
          this.appendAudit({
            event_type: 'approval_expired',
            approval_id: updated.id,
            server: updated.server,
            tool_name: updated.tool_name,
            actor: 'system:ttl',
            status: 'expired',
            risk_level: updated.risk_level,
            summary: `Expired after TTL: ${updated.summary}`,
            timestamp: nowIso,
            metadata: { expires_at: updated.expires_at },
          });
        }
      }
    }

    return newlyExpired;
  }

  /**
   * Transition a pending approval request to `approved`.
   * Returns null if the row is no longer pending (prevents double-approval races).
   */
  markApproved(
    id: string,
    decidedBy: string,
    options: { editedArgs?: Record<string, unknown>; note?: string; decidedAt?: string } = {},
  ): ApprovalRequest | null {
    const decidedAt = options.decidedAt ?? new Date().toISOString();
    const stmt = this.db.prepare(`
      UPDATE approval_requests
      SET status = 'approved',
          edited_args_json = ?,
          decided_at = ?,
          decided_by = ?,
          decision_reason = ?
      WHERE id = ? AND status = 'pending'
    `);

    const info = stmt.run(
      options.editedArgs !== undefined ? JSON.stringify(options.editedArgs) : null,
      decidedAt,
      decidedBy,
      options.note ?? null,
      id,
    );

    if (info.changes === 0) {
      return null;
    }
    return this.getApprovalById(id);
  }

  /**
   * Transition a pending approval request to `rejected`.
   */
  markRejected(
    id: string,
    decidedBy: string,
    options: { reason?: string; decidedAt?: string } = {},
  ): ApprovalRequest | null {
    const decidedAt = options.decidedAt ?? new Date().toISOString();
    const stmt = this.db.prepare(`
      UPDATE approval_requests
      SET status = 'rejected',
          decided_at = ?,
          decided_by = ?,
          decision_reason = ?
      WHERE id = ? AND status = 'pending'
    `);

    const info = stmt.run(decidedAt, decidedBy, options.reason ?? null, id);
    if (info.changes === 0) {
      return null;
    }
    return this.getApprovalById(id);
  }

  markExecuted(id: string, executionResult: unknown): ApprovalRequest {
    const stmt = this.db.prepare(`
      UPDATE approval_requests
      SET status = 'executed',
          execution_result_json = ?,
          execution_error = NULL
      WHERE id = ?
    `);
    stmt.run(JSON.stringify(executionResult ?? null), id);
    const updated = this.getApprovalById(id);
    if (!updated) {
      throw new Error(`Approval ${id} disappeared during markExecuted`);
    }
    return updated;
  }

  markFailed(id: string, errorMessage: string): ApprovalRequest {
    const stmt = this.db.prepare(`
      UPDATE approval_requests
      SET status = 'failed',
          execution_error = ?
      WHERE id = ?
    `);
    stmt.run(errorMessage, id);
    const updated = this.getApprovalById(id);
    if (!updated) {
      throw new Error(`Approval ${id} disappeared during markFailed`);
    }
    return updated;
  }

  appendAudit(input: CreateAuditInput): AuditLogEntry {
    const id = `aud_${randomUUID()}`;
    const timestamp = input.timestamp ?? new Date().toISOString();

    const stmt = this.db.prepare(`
      INSERT INTO audit_log (
        id, timestamp, event_type, approval_id, server, tool_name,
        actor, status, risk_level, summary, metadata_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      id,
      timestamp,
      input.event_type,
      input.approval_id ?? null,
      input.server,
      input.tool_name,
      input.actor,
      input.status,
      input.risk_level,
      input.summary,
      input.metadata !== undefined ? JSON.stringify(input.metadata) : null,
    );

    const entry: AuditLogEntry = {
      id,
      timestamp,
      event_type: input.event_type,
      server: input.server,
      tool_name: input.tool_name,
      actor: input.actor,
      status: input.status,
      risk_level: input.risk_level,
      summary: input.summary,
    };
    if (input.approval_id !== undefined) {
      entry.approval_id = input.approval_id;
    }
    if (input.metadata !== undefined) {
      entry.metadata = input.metadata;
    }
    return entry;
  }

  listAudit(query: ListAuditQuery = {}): { entries: AuditLogEntry[]; total: number } {
    const clauses: string[] = [];
    const params: (string | number)[] = [];

    if (query.server) {
      clauses.push('server = ?');
      params.push(query.server);
    }
    if (query.event_type) {
      clauses.push('event_type = ?');
      params.push(query.event_type);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.min(Math.max(1, query.limit ?? 100), 1000);

    const countRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM audit_log ${where}`)
      .get(...params) as { cnt: number };

    const rows = this.db
      .prepare(`SELECT * FROM audit_log ${where} ORDER BY seq DESC LIMIT ?`)
      .all(...params, limit) as unknown as AuditRow[];

    return {
      entries: rows.map(rowToAuditEntry),
      total: countRow.cnt,
    };
  }
}

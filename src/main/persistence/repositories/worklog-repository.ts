/**
 * Worklogs: time blocks the user reviews and books (ADR 0005), with the raw evidence
 * allocated to them and an audit record for every change (plan 6.4, LT3-102).
 *
 * - Every change runs in one transaction together with its audit record.
 * - Only a draft can be edited or have its allocations changed. An approved worklog is
 *   corrected by a superseding draft (LT3-202).
 * - Approval snapshots the project's SAP code version valid on the worklog's day, and is
 *   refused when the project has none for that day (LT3-201).
 * - Allocations of one raw activity, over all worklogs, cannot exceed its duration.
 * - Deleting a worklog is not offered: its audit records keep it (see STATUS, LT3-203).
 */
import { z } from 'zod';
import type { SqliteDb, Row } from '../sqlite-db';
import { RepositoryError, guarded } from '../repository-error';
import { parseOrThrow, recordId, isoInstant, localDate, timeZone } from './validation';
import type { RepositoryOptions } from './raw-activity-repository';

export type WorklogState = 'draft' | 'approved' | 'superseded';
export type AuditAction = 'create' | 'update' | 'split' | 'merge' | 'approve' | 'supersede' | 'delete';

export interface Allocation {
  rawActivityId: string;
  seconds: number;
}

export interface Worklog {
  id: string;
  startedAt: string;
  endedAt: string;
  localDate: string;
  timeZone: string;
  projectId: string;
  projectCodeVersionId: number | null;
  activityType: string | null;
  billable: boolean;
  jiraKeys: string[];
  comment: string | null;
  state: WorklogState;
  supersededBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AuditRecord {
  at: string;
  actor: string;
  action: AuditAction;
  before: unknown;
  after: unknown;
  reason: string | null;
}

const actorSchema = z.string().trim().min(1, 'is required').max(100);
const reasonSchema = z.string().trim().max(500).nullish();
const allocationsSchema = z.array(z.object({ rawActivityId: recordId, seconds: z.number().int().positive() }))
  .refine(list => new Set(list.map(a => a.rawActivityId)).size === list.length, { message: 'lists an activity twice' });

const fields = {
  startedAt: isoInstant,
  endedAt: isoInstant,
  localDate,
  timeZone,
  projectId: recordId,
  projectCodeVersionId: z.number().int().positive().nullish(),
  activityType: z.string().trim().min(1).max(100).nullish(),
  billable: z.boolean(),
  jiraKeys: z.array(z.string().regex(/^[A-Z][A-Z0-9_]*-\d+$/, 'must be a JIRA key such as ABC-12')).max(50),
  comment: z.string().max(2000).nullish()
};

const NewWorklog = z.object({
  id: recordId,
  ...fields,
  billable: fields.billable.default(true),
  jiraKeys: fields.jiraKeys.default([]),
  allocations: allocationsSchema.default([])
}).refine(w => w.endedAt > w.startedAt, { message: 'must be after startedAt', path: ['endedAt'] });
export type NewWorklog = z.input<typeof NewWorklog>;

const WorklogChanges = z.strictObject({
  startedAt: fields.startedAt.optional(),
  endedAt: fields.endedAt.optional(),
  localDate: fields.localDate.optional(),
  timeZone: fields.timeZone.optional(),
  projectId: fields.projectId.optional(),
  projectCodeVersionId: fields.projectCodeVersionId,
  activityType: fields.activityType,
  billable: fields.billable.optional(),
  jiraKeys: fields.jiraKeys.optional(),
  comment: fields.comment
}).refine(changes => Object.keys(changes).length > 0, { message: 'must change something' });
export type WorklogChanges = z.input<typeof WorklogChanges>;

const COLUMNS = 'id, started_at, ended_at, local_date, time_zone, project_id, project_code_version_id, activity_type, billable, ' +
  'jira_keys_json, comment, state, superseded_by, created_at, updated_at';

const optional = (value: unknown) => (value == null ? null : String(value));

function fromRow(row: Row): Worklog {
  return {
    id: String(row.id),
    startedAt: String(row.started_at),
    endedAt: String(row.ended_at),
    localDate: String(row.local_date),
    timeZone: String(row.time_zone),
    projectId: String(row.project_id),
    projectCodeVersionId: row.project_code_version_id == null ? null : Number(row.project_code_version_id),
    activityType: optional(row.activity_type),
    billable: Number(row.billable) === 1,
    jiraKeys: row.jira_keys_json == null ? [] : JSON.parse(String(row.jira_keys_json)),
    comment: optional(row.comment),
    state: row.state as WorklogState,
    supersededBy: optional(row.superseded_by),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

export class WorklogRepository {
  private readonly now: () => Date;

  constructor(private readonly db: SqliteDb, options: RepositoryOptions = {}) {
    this.now = options.now ?? (() => new Date());
  }

  /** Create a draft with its allocations and a 'create' audit record. */
  create(input: NewWorklog, actor: string): Worklog {
    const who = parseOrThrow(actorSchema, actor, 'actor');
    const worklog = parseOrThrow(NewWorklog, input, 'worklog');
    return guarded(() => this.db.transaction(() => this.insert(worklog, who)));
  }

  find(id: string): Worklog | null {
    const row = guarded(() => this.db.get(`SELECT ${COLUMNS} FROM worklog WHERE id = ?`, [id]));
    return row ? fromRow(row) : null;
  }

  get(id: string): Worklog {
    const worklog = this.find(id);
    if (!worklog) throw new RepositoryError('NOT_FOUND', 'Worklog not found');
    return worklog;
  }

  /** Worklogs whose local day is from `from` to `to` (inclusive), in start order. */
  listByLocalDate(from: string, to: string, options: { states?: readonly WorklogState[] } = {}): Worklog[] {
    const range = parseOrThrow(z.object({ from: localDate, to: localDate })
      .refine(r => r.to >= r.from, { message: 'must not be before from', path: ['to'] }), { from, to }, 'date range');
    const states = options.states ?? [];
    const stateFilter = states.length ? `AND state IN (${states.map(() => '?').join(', ')})` : '';
    return guarded(() => this.db.all(
      `SELECT ${COLUMNS} FROM worklog WHERE local_date BETWEEN ? AND ? ${stateFilter} ORDER BY started_at, id`,
      [range.from, range.to, ...states])).map(fromRow);
  }

  /** Change a draft. CONFLICT for an approved or superseded worklog. */
  update(id: string, input: WorklogChanges, actor: string, reason: string | null = null): Worklog {
    const who = parseOrThrow(actorSchema, actor, 'actor');
    const why = parseOrThrow(reasonSchema, reason, 'reason');
    const changes = parseOrThrow(WorklogChanges, input, 'worklog');
    return guarded(() => this.db.transaction(tx => {
      const before = this.draft(id);
      const after: Worklog = { ...before };
      for (const [key, value] of Object.entries(changes)) {
        if (value !== undefined) (after as unknown as Record<string, unknown>)[key] = value;
      }
      if (after.endedAt <= after.startedAt) throw new RepositoryError('VALIDATION', 'Invalid worklog: endedAt must be after startedAt');
      this.checkReferences(after.projectId, after.projectCodeVersionId);
      after.updatedAt = this.now().toISOString();
      tx.run(`UPDATE worklog SET started_at = ?, ended_at = ?, local_date = ?, time_zone = ?, project_id = ?,
                project_code_version_id = ?, activity_type = ?, billable = ?, jira_keys_json = ?, comment = ?, updated_at = ?
              WHERE id = ?`, [after.startedAt, after.endedAt, after.localDate, after.timeZone, after.projectId,
        after.projectCodeVersionId, after.activityType, after.billable ? 1 : 0, JSON.stringify(after.jiraKeys),
        after.comment, after.updatedAt, id]);
      this.audit(id, who, 'update', before, after, why ?? null);
      return this.get(id);
    }));
  }

  /** Replace the allocations of a draft, audited as an update. */
  setAllocations(id: string, input: readonly Allocation[], actor: string, reason: string | null = null): Allocation[] {
    const who = parseOrThrow(actorSchema, actor, 'actor');
    const why = parseOrThrow(reasonSchema, reason, 'reason');
    const allocations = parseOrThrow(allocationsSchema, input, 'allocations');
    return guarded(() => this.db.transaction(tx => {
      this.draft(id);
      const before = this.allocationsOf(id);
      tx.run('DELETE FROM allocation WHERE worklog_id = ?', [id]);
      this.insertAllocations(id, allocations);
      const after = this.allocationsOf(id);
      this.audit(id, who, 'update', { allocations: before }, { allocations: after }, why ?? null);
      return after;
    }));
  }

  /** Approve a draft, snapshotting the code version valid on its day. */
  approve(id: string, actor: string): Worklog {
    const who = parseOrThrow(actorSchema, actor, 'actor');
    return guarded(() => this.db.transaction(tx => {
      const before = this.draft(id);
      const version = before.projectCodeVersionId ?? this.codeVersionOn(before.projectId, before.localDate);
      if (version == null) {
        throw new RepositoryError('VALIDATION', 'Cannot approve: the project has no SAP code for that day');
      }
      tx.run("UPDATE worklog SET state = 'approved', project_code_version_id = ?, updated_at = ? WHERE id = ?",
        [version, this.now().toISOString(), id]);
      const after = this.get(id);
      this.audit(id, who, 'approve', before, after, null);
      return after;
    }));
  }

  /** Correct an approved worklog: it becomes superseded by a new draft. Returns the draft. */
  supersede(id: string, replacement: NewWorklog, actor: string, reason: string | null = null): Worklog {
    const who = parseOrThrow(actorSchema, actor, 'actor');
    const why = parseOrThrow(reasonSchema, reason, 'reason');
    const next = parseOrThrow(NewWorklog, replacement, 'worklog');
    return guarded(() => this.db.transaction(tx => {
      const before = this.get(id);
      if (before.state !== 'approved') throw new RepositoryError('CONFLICT', 'Only an approved worklog can be superseded');
      const created = this.insert(next, who);
      tx.run("UPDATE worklog SET state = 'superseded', superseded_by = ?, updated_at = ? WHERE id = ?",
        [created.id, this.now().toISOString(), id]);
      this.audit(id, who, 'supersede', before, this.get(id), why ?? null);
      return created;
    }));
  }

  allocationsOf(id: string): Allocation[] {
    return guarded(() => this.db.all(
      'SELECT raw_activity_id, seconds FROM allocation WHERE worklog_id = ? ORDER BY raw_activity_id', [id]
    )).map(row => ({ rawActivityId: String(row.raw_activity_id), seconds: Number(row.seconds) }));
  }

  /** Seconds of a raw activity allocated over all worklogs. */
  allocatedSeconds(rawActivityId: string): number {
    return Number(guarded(() => this.db.get(
      'SELECT COALESCE(SUM(seconds), 0) AS n FROM allocation WHERE raw_activity_id = ?', [rawActivityId]))?.n ?? 0);
  }

  /** The audit records of a worklog, oldest first. */
  auditOf(id: string): AuditRecord[] {
    return guarded(() => this.db.all(
      'SELECT at, actor, action, before_json, after_json, reason FROM worklog_audit WHERE worklog_id = ? ORDER BY id', [id]
    )).map(row => ({
      at: String(row.at),
      actor: String(row.actor),
      action: row.action as AuditAction,
      before: row.before_json == null ? null : JSON.parse(String(row.before_json)),
      after: row.after_json == null ? null : JSON.parse(String(row.after_json)),
      reason: optional(row.reason)
    }));
  }

  // Inside a transaction: insert a parsed worklog with its allocations and audit record.
  private insert(worklog: z.output<typeof NewWorklog>, actor: string): Worklog {
    this.checkReferences(worklog.projectId, worklog.projectCodeVersionId ?? null);
    const at = this.now().toISOString();
    this.db.run(`INSERT INTO worklog (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', NULL, ?, ?)`, [
      worklog.id, worklog.startedAt, worklog.endedAt, worklog.localDate, worklog.timeZone, worklog.projectId,
      worklog.projectCodeVersionId ?? null, worklog.activityType ?? null, worklog.billable ? 1 : 0,
      JSON.stringify(worklog.jiraKeys), worklog.comment ?? null, at, at]);
    this.insertAllocations(worklog.id, worklog.allocations);
    const created = this.get(worklog.id);
    this.audit(worklog.id, actor, 'create', null, created, null);
    return created;
  }

  private insertAllocations(worklogId: string, allocations: readonly Allocation[]): void {
    for (const allocation of allocations) {
      const source = this.db.get('SELECT duration_seconds FROM raw_activity WHERE id = ?', [allocation.rawActivityId]);
      if (!source) throw new RepositoryError('NOT_FOUND', 'Activity not found');
      const used = this.allocatedSeconds(allocation.rawActivityId);
      if (used + allocation.seconds > Number(source.duration_seconds)) {
        throw new RepositoryError('VALIDATION', 'Invalid allocation: more seconds than the activity has left');
      }
      this.db.run('INSERT INTO allocation (worklog_id, raw_activity_id, seconds) VALUES (?, ?, ?)',
        [worklogId, allocation.rawActivityId, allocation.seconds]);
    }
  }

  private checkReferences(projectId: string, codeVersionId: number | null): void {
    if (!this.db.get('SELECT 1 AS found FROM project WHERE id = ?', [projectId])) {
      throw new RepositoryError('NOT_FOUND', 'Project not found');
    }
    if (codeVersionId != null) {
      const version = this.db.get('SELECT project_id FROM project_code_version WHERE id = ?', [codeVersionId]);
      if (!version || String(version.project_id) !== projectId) {
        throw new RepositoryError('VALIDATION', 'Invalid worklog: the code version does not belong to the project');
      }
    }
  }

  private codeVersionOn(projectId: string, day: string): number | null {
    const row = this.db.get(`SELECT id FROM project_code_version
      WHERE project_id = ? AND valid_from <= ? AND (valid_to IS NULL OR valid_to > ?)`, [projectId, day, day]);
    return row ? Number(row.id) : null;
  }

  private draft(id: string): Worklog {
    const worklog = this.get(id);
    if (worklog.state !== 'draft') throw new RepositoryError('CONFLICT', `An ${worklog.state} worklog cannot be changed`);
    return worklog;
  }

  private audit(id: string, actor: string, action: AuditAction, before: unknown, after: unknown, reason: string | null): void {
    this.db.run('INSERT INTO worklog_audit (worklog_id, at, actor, action, before_json, after_json, reason) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [id, this.now().toISOString(), actor, action, before == null ? null : JSON.stringify(before),
        after == null ? null : JSON.stringify(after), reason]);
  }
}

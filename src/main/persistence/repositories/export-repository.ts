/**
 * Export profiles and export runs (plan 6.4, LT3-102).
 *
 * - A profile is versioned: saving it adds a version, and old versions stay as they
 *   were, so every run can name the exact definition it used.
 * - A run is a record of one export: the profile version, the period, the rows as
 *   exported, a SHA-256 of those rows and the worklogs it covered. Runs are only added,
 *   never changed; verifyRun shows whether the stored rows still match their hash.
 * - Only approved worklogs are exported. Whether a worklog is exported is derived from
 *   the runs that cover it, not stored on the worklog.
 */
import { createHash } from 'crypto';
import { z } from 'zod';
import type { SqliteDb, Row } from '../sqlite-db';
import { RepositoryError, guarded } from '../repository-error';
import { parseOrThrow, recordId, localDate } from './validation';
import type { RepositoryOptions } from './raw-activity-repository';

type Json = z.infer<ReturnType<typeof z.json>>;

export interface ExportProfile {
  id: string;
  version: number;
  name: string;
  definition: Record<string, Json>;
  createdAt: string;
}

export interface ExportRun {
  id: string;
  profileId: string;
  profileVersion: number;
  periodStart: string;
  periodEnd: string;
  rowCount: number;
  contentSha256: string;
  rows: Record<string, Json>[];
  worklogIds: string[];
  createdAt: string;
}

const NewProfile = z.object({
  id: recordId,
  name: z.string().trim().min(1, 'is required').max(200),
  definition: z.record(z.string(), z.json())
});
export type NewExportProfile = z.input<typeof NewProfile>;

const NewRun = z.object({
  id: recordId,
  profileId: recordId,
  profileVersion: z.number().int().positive(),
  periodStart: localDate,
  periodEnd: localDate,
  rows: z.array(z.record(z.string(), z.json())),
  worklogIds: z.array(recordId).min(1, 'must list at least one worklog')
    .refine(ids => new Set(ids).size === ids.length, { message: 'lists a worklog twice' })
}).refine(run => run.periodEnd >= run.periodStart, { message: 'must not be before periodStart', path: ['periodEnd'] });
export type NewExportRun = z.input<typeof NewRun>;

const PROFILE_COLUMNS = 'id, version, name, definition_json, created_at';
const RUN_COLUMNS = 'id, profile_id, profile_version, period_start, period_end, row_count, content_sha256, rows_json, created_at';

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

function profileFromRow(row: Row): ExportProfile {
  return {
    id: String(row.id),
    version: Number(row.version),
    name: String(row.name),
    definition: JSON.parse(String(row.definition_json)),
    createdAt: String(row.created_at)
  };
}

export class ExportRepository {
  private readonly now: () => Date;

  constructor(private readonly db: SqliteDb, options: RepositoryOptions = {}) {
    this.now = options.now ?? (() => new Date());
  }

  /** Save a profile as its next version (1 for a new profile). */
  saveProfile(input: NewExportProfile): ExportProfile {
    const profile = parseOrThrow(NewProfile, input, 'export profile');
    return guarded(() => this.db.transaction(tx => {
      const version = Number(tx.get('SELECT COALESCE(MAX(version), 0) AS n FROM export_profile WHERE id = ?', [profile.id])?.n) + 1;
      tx.run(`INSERT INTO export_profile (${PROFILE_COLUMNS}) VALUES (?, ?, ?, ?, ?)`,
        [profile.id, version, profile.name, JSON.stringify(profile.definition), this.now().toISOString()]);
      return this.profile(profile.id, version);
    }));
  }

  /** One version of a profile. NOT_FOUND when it does not exist. */
  profile(id: string, version: number): ExportProfile {
    const row = guarded(() => this.db.get(`SELECT ${PROFILE_COLUMNS} FROM export_profile WHERE id = ? AND version = ?`, [id, version]));
    if (!row) throw new RepositoryError('NOT_FOUND', 'Export profile not found');
    return profileFromRow(row);
  }

  /** The newest version of a profile, or null. */
  latestProfile(id: string): ExportProfile | null {
    const row = guarded(() => this.db.get(
      `SELECT ${PROFILE_COLUMNS} FROM export_profile WHERE id = ? ORDER BY version DESC LIMIT 1`, [id]));
    return row ? profileFromRow(row) : null;
  }

  /** All versions of a profile, oldest first. */
  profileVersions(id: string): ExportProfile[] {
    return guarded(() => this.db.all(
      `SELECT ${PROFILE_COLUMNS} FROM export_profile WHERE id = ? ORDER BY version`, [id])).map(profileFromRow);
  }

  /**
   * Record a run with its rows, their hash and its worklogs, all or nothing.
   * NOT_FOUND for a missing profile version or worklog, CONFLICT for a worklog that is
   * not approved or a run id that is taken.
   */
  recordRun(input: NewExportRun): ExportRun {
    const run = parseOrThrow(NewRun, input, 'export run');
    return guarded(() => this.db.transaction(tx => {
      this.profile(run.profileId, run.profileVersion);
      for (const worklogId of run.worklogIds) {
        const worklog = tx.get('SELECT state FROM worklog WHERE id = ?', [worklogId]);
        if (!worklog) throw new RepositoryError('NOT_FOUND', 'Worklog not found');
        if (worklog.state !== 'approved') throw new RepositoryError('CONFLICT', 'Only approved worklogs can be exported');
      }
      const rowsJson = JSON.stringify(run.rows);
      tx.run(`INSERT INTO export_run (${RUN_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [run.id, run.profileId,
        run.profileVersion, run.periodStart, run.periodEnd, run.rows.length, sha256(rowsJson), rowsJson, this.now().toISOString()]);
      tx.runMany('INSERT INTO export_run_worklog (export_run_id, worklog_id) VALUES (?, ?)',
        run.worklogIds.map(worklogId => [run.id, worklogId]));
      return this.getRun(run.id);
    }));
  }

  getRun(id: string): ExportRun {
    const row = guarded(() => this.db.get(`SELECT ${RUN_COLUMNS} FROM export_run WHERE id = ?`, [id]));
    if (!row) throw new RepositoryError('NOT_FOUND', 'Export run not found');
    return this.runFromRow(row);
  }

  /** Runs whose period overlaps from..to (inclusive), newest period first. */
  listRuns(from: string, to: string): ExportRun[] {
    const range = parseOrThrow(z.object({ from: localDate, to: localDate })
      .refine(r => r.to >= r.from, { message: 'must not be before from', path: ['to'] }), { from, to }, 'date range');
    return guarded(() => this.db.all(
      `SELECT ${RUN_COLUMNS} FROM export_run WHERE period_start <= ? AND period_end >= ? ORDER BY period_start DESC, id`,
      [range.to, range.from])).map(row => this.runFromRow(row));
  }

  /** The runs that exported a worklog, oldest first. */
  runsForWorklog(worklogId: string): ExportRun[] {
    return guarded(() => this.db.all(
      `SELECT ${RUN_COLUMNS.split(', ').map(c => `r.${c}`).join(', ')} FROM export_run r
         JOIN export_run_worklog w ON w.export_run_id = r.id
        WHERE w.worklog_id = ? ORDER BY r.created_at, r.id`, [worklogId])).map(row => this.runFromRow(row));
  }

  isExported(worklogId: string): boolean {
    return Boolean(guarded(() => this.db.get('SELECT 1 AS found FROM export_run_worklog WHERE worklog_id = ? LIMIT 1', [worklogId])));
  }

  /** Whether the stored rows still match their hash and count. */
  verifyRun(id: string): boolean {
    const row = guarded(() => this.db.get('SELECT row_count, content_sha256, rows_json FROM export_run WHERE id = ?', [id]));
    if (!row) throw new RepositoryError('NOT_FOUND', 'Export run not found');
    const rowsJson = String(row.rows_json);
    if (sha256(rowsJson) !== String(row.content_sha256)) return false;
    try {
      const rows = JSON.parse(rowsJson);
      return Array.isArray(rows) && rows.length === Number(row.row_count);
    } catch {
      return false;
    }
  }

  private runFromRow(row: Row): ExportRun {
    const id = String(row.id);
    return {
      id,
      profileId: String(row.profile_id),
      profileVersion: Number(row.profile_version),
      periodStart: String(row.period_start),
      periodEnd: String(row.period_end),
      rowCount: Number(row.row_count),
      contentSha256: String(row.content_sha256),
      rows: JSON.parse(String(row.rows_json)),
      worklogIds: guarded(() => this.db.all(
        'SELECT worklog_id FROM export_run_worklog WHERE export_run_id = ? ORDER BY worklog_id', [id])).map(r => String(r.worklog_id)),
      createdAt: String(row.created_at)
    };
  }
}

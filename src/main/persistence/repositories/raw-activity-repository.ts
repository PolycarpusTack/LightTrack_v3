/**
 * Raw activity: the evidence time is built from (plan 6.4, LT3-102).
 *
 * A stored record is never changed. A correction, such as a redacted title, is added as
 * a revision, and reads return the record with its revisions applied in order. The
 * original stays readable through original(). Times cannot be revised: time is
 * corrected in worklogs, which point at this evidence.
 *
 * Repositories change the database in memory; whoever opened it decides when to save.
 */
import { z } from 'zod';
import type { SqliteDb, Row } from '../sqlite-db';
import { RepositoryError, guarded } from '../repository-error';
import { parseOrThrow, isoInstant, localDate, timeZone, recordId } from './validation';

const SOURCES = ['capture', 'manual', 'calendar', 'browser', 'import'] as const;
export type RawActivitySource = typeof SOURCES[number];

const text = z.string().max(4000).nullish();

const NewRawActivity = z.object({
  id: recordId,
  source: z.enum(SOURCES),
  sourceId: z.string().min(1).max(200).nullish(),
  startedAt: isoInstant,
  endedAt: isoInstant,
  durationSeconds: z.number().int().min(0),
  localDate,
  timeZone,
  app: text,
  title: text,
  url: text,
  details: z.record(z.string(), z.json()).nullish()
}).refine(a => a.endedAt >= a.startedAt, { message: 'must not end before it starts', path: ['endedAt'] });

export type NewRawActivity = z.input<typeof NewRawActivity>;

/** What a revision may change: the descriptive fields, never the times. */
const Revision = z.strictObject({
  app: text,
  title: text,
  url: text,
  details: z.record(z.string(), z.json()).nullish()
}).refine(changes => Object.keys(changes).length > 0, { message: 'a revision must change something' });

export type RawActivityChanges = z.input<typeof Revision>;

export interface RawActivity {
  id: string;
  source: RawActivitySource;
  sourceId: string | null;
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
  localDate: string;
  timeZone: string;
  app: string | null;
  title: string | null;
  url: string | null;
  details: Record<string, unknown> | null;
  createdAt: string;
  /** How many revisions are applied to this view */
  revisions: number;
}

export interface RawActivityRevision {
  changes: RawActivityChanges;
  reason: string | null;
  createdAt: string;
}

export interface RepositoryOptions {
  now?: () => Date;
}

const COLUMNS = 'id, source, source_id, started_at, ended_at, duration_seconds, local_date, time_zone, app, title, url, details_json, created_at';

function fromRow(row: Row): RawActivity {
  return {
    id: String(row.id),
    source: row.source as RawActivitySource,
    sourceId: row.source_id == null ? null : String(row.source_id),
    startedAt: String(row.started_at),
    endedAt: String(row.ended_at),
    durationSeconds: Number(row.duration_seconds),
    localDate: String(row.local_date),
    timeZone: String(row.time_zone),
    app: row.app == null ? null : String(row.app),
    title: row.title == null ? null : String(row.title),
    url: row.url == null ? null : String(row.url),
    details: row.details_json == null ? null : JSON.parse(String(row.details_json)),
    createdAt: String(row.created_at),
    revisions: 0
  };
}

function applyRevisions(activity: RawActivity, revisions: readonly RawActivityChanges[]): RawActivity {
  const view = { ...activity, revisions: revisions.length };
  for (const changes of revisions) {
    for (const [key, value] of Object.entries(changes)) {
      if (value !== undefined) (view as Record<string, unknown>)[key] = value ?? null;
    }
  }
  return view;
}

export class RawActivityRepository {
  private readonly now: () => Date;

  constructor(private readonly db: SqliteDb, options: RepositoryOptions = {}) {
    this.now = options.now ?? (() => new Date());
  }

  /** Store one record. VALIDATION for bad input, CONFLICT for a repeated id or source record. */
  add(input: NewRawActivity): RawActivity {
    this.addMany([input]);
    return this.get(input.id);
  }

  /** Store several records in one transaction: all of them, or none. Returns the count. */
  addMany(inputs: readonly NewRawActivity[]): number {
    const records = inputs.map((input, index) => parseOrThrow(NewRawActivity, input, `activity ${index + 1}`));
    const createdAt = this.now().toISOString();
    return guarded(() => this.db.transaction(tx => {
      tx.runMany(`INSERT INTO raw_activity (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, records.map(a => [
        a.id, a.source, a.sourceId ?? null, a.startedAt, a.endedAt, a.durationSeconds, a.localDate, a.timeZone,
        a.app ?? null, a.title ?? null, a.url ?? null, a.details == null ? null : JSON.stringify(a.details), createdAt
      ]));
      return records.length;
    }));
  }

  /** The record with its revisions applied, or null. */
  find(id: string): RawActivity | null {
    const original = this.original(id);
    return original && applyRevisions(original, this.revisionsOf(id).map(r => r.changes));
  }

  /** The record with its revisions applied. NOT_FOUND when it does not exist. */
  get(id: string): RawActivity {
    const found = this.find(id);
    if (!found) throw new RepositoryError('NOT_FOUND', 'Activity not found');
    return found;
  }

  /** The record as it was stored, without revisions, or null. */
  original(id: string): RawActivity | null {
    const row = guarded(() => this.db.get(`SELECT ${COLUMNS} FROM raw_activity WHERE id = ?`, [id]));
    return row ? fromRow(row) : null;
  }

  /** The record imported or captured as (source, sourceId), for repeatable imports. */
  findBySource(source: RawActivitySource, sourceId: string): RawActivity | null {
    const row = guarded(() => this.db.get('SELECT id FROM raw_activity WHERE source = ? AND source_id = ?', [source, sourceId]));
    return row ? this.find(String(row.id)) : null;
  }

  /** Add a revision. VALIDATION for times or an empty change, NOT_FOUND for a missing record. */
  revise(id: string, changes: RawActivityChanges, reason: string | null = null): RawActivity {
    const parsed = parseOrThrow(Revision, changes, 'revision');
    if (!this.original(id)) throw new RepositoryError('NOT_FOUND', 'Activity not found');
    guarded(() => this.db.run(
      'INSERT INTO activity_revision (raw_activity_id, changes_json, reason, created_at) VALUES (?, ?, ?, ?)',
      [id, JSON.stringify(parsed), reason, this.now().toISOString()]
    ));
    return this.get(id);
  }

  /** The revisions of a record, oldest first. */
  revisionsOf(id: string): RawActivityRevision[] {
    return guarded(() => this.db.all(
      'SELECT changes_json, reason, created_at FROM activity_revision WHERE raw_activity_id = ? ORDER BY id', [id]
    )).map(row => ({
      changes: JSON.parse(String(row.changes_json)),
      reason: row.reason == null ? null : String(row.reason),
      createdAt: String(row.created_at)
    }));
  }

  /** Records whose local day is from `from` to `to` (inclusive), in start order, with revisions applied. */
  listByLocalDate(from: string, to: string): RawActivity[] {
    const range = parseOrThrow(z.object({ from: localDate, to: localDate })
      .refine(r => r.to >= r.from, { message: 'must not be before from', path: ['to'] }), { from, to }, 'date range');
    return guarded(() => {
      const rows = this.db.all(
        `SELECT ${COLUMNS} FROM raw_activity WHERE local_date BETWEEN ? AND ? ORDER BY started_at, id`, [range.from, range.to]);
      const revisions = new Map<string, RawActivityChanges[]>();
      for (const row of this.db.all(
        `SELECT r.raw_activity_id, r.changes_json FROM activity_revision r
           JOIN raw_activity a ON a.id = r.raw_activity_id
          WHERE a.local_date BETWEEN ? AND ? ORDER BY r.id`, [range.from, range.to])) {
        const key = String(row.raw_activity_id);
        revisions.set(key, [...(revisions.get(key) ?? []), JSON.parse(String(row.changes_json))]);
      }
      return rows.map(row => applyRevisions(fromRow(row), revisions.get(String(row.id)) ?? []));
    });
  }
}

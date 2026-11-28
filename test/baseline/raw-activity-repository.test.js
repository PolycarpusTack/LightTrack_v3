/**
 * LT3-102 (part 1): repository errors, nested transactions and the raw activity
 * repository. Raw activity is evidence: it is never changed in place; a correction is
 * a revision, and reads show the record with its revisions applied.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDatabase } = require('../../src/main/persistence/database');
const { RepositoryError, toRepositoryError } = require('../../src/main/persistence/repository-error');
const { RawActivityRepository } = require('../../src/main/persistence/repositories/raw-activity-repository');

const NOW = '2026-11-28T09:00:00.000Z';
let dir;
let db;
let repo;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lt3-102-'));
  ({ db } = await openDatabase(path.join(dir, 'lighttrack.db')));
  repo = new RawActivityRepository(db, { now: () => new Date(NOW) });
});
afterEach(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const activity = (overrides = {}) => ({
  id: 'a1',
  source: 'capture',
  startedAt: '2026-11-27T08:00:00.000Z',
  endedAt: '2026-11-27T09:00:00.000Z',
  durationSeconds: 3600,
  localDate: '2026-11-27',
  timeZone: 'Europe/Brussels',
  app: 'Code',
  title: 'notes.md - Code',
  ...overrides
});

function errorOf(fn) {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error('expected an error');
}

const count = () => db.get('SELECT COUNT(*) AS n FROM raw_activity').n;

describe('repository basics', () => {
  test('repository basics: a nested transaction rolls back on its own', () => {
    db.transaction(() => {
      repo.add(activity({ id: 'outer' }));
      expect(errorOf(() => db.transaction(() => {
        repo.add(activity({ id: 'inner' }));
        throw new Error('inner failed');
      })).message).toBe('inner failed');
    });
    expect(repo.get('outer')).toBeTruthy();
    expect(repo.find('inner')).toBeNull();
  });

  test('repository basics: a failed outer transaction rolls back the inner work too', () => {
    errorOf(() => db.transaction(() => {
      db.transaction(() => repo.add(activity({ id: 'inner' })));
      throw new Error('outer failed');
    }));
    expect(count()).toBe(0);
  });

  test('repository basics: SQLite failures map to domain errors', () => {
    expect(toRepositoryError(new Error('UNIQUE constraint failed: raw_activity.id')).code).toBe('CONFLICT');
    expect(toRepositoryError(new Error('FOREIGN KEY constraint failed')).code).toBe('CONFLICT');
    expect(toRepositoryError(new Error('CHECK constraint failed: duration_seconds >= 0')).code).toBe('VALIDATION');
    expect(toRepositoryError(new Error('NOT NULL constraint failed: raw_activity.title')).code).toBe('VALIDATION');
    expect(toRepositoryError(new Error('disk I/O error')).code).toBe('PERSISTENCE');
    const kept = new RepositoryError('NOT_FOUND', 'gone');
    expect(toRepositoryError(kept)).toBe(kept);
  });
});

describe('raw activity repository', () => {
  test('raw activity repository: stores and reads back a record', () => {
    repo.add(activity({ url: 'https://example.com/a', details: { tickets: ['ABC-1'] } }));
    expect(repo.get('a1')).toEqual({
      ...activity(),
      sourceId: null,
      url: 'https://example.com/a',
      details: { tickets: ['ABC-1'] },
      createdAt: NOW,
      revisions: 0
    });
  });

  test('raw activity repository: refuses invalid records and stores nothing', () => {
    for (const bad of [
      activity({ endedAt: '2026-11-27T07:00:00.000Z' }),
      activity({ localDate: '27/11/2026' }),
      activity({ source: 'telepathy' }),
      activity({ durationSeconds: -1 }),
      activity({ startedAt: 'yesterday' }),
      activity({ id: '' })
    ]) {
      expect(errorOf(() => repo.add(bad)).code).toBe('VALIDATION');
    }
    expect(count()).toBe(0);
  });

  test('raw activity repository: a repeated id or source record is a conflict', () => {
    repo.add(activity({ source: 'import', sourceId: 'v3-1' }));
    expect(errorOf(() => repo.add(activity())).code).toBe('CONFLICT');
    expect(errorOf(() => repo.add(activity({ id: 'a2', source: 'import', sourceId: 'v3-1' }))).code).toBe('CONFLICT');
    expect(repo.findBySource('import', 'v3-1').id).toBe('a1');
    expect(repo.findBySource('import', 'v3-2')).toBeNull();
  });

  test('raw activity repository: a batch is stored whole or not at all', () => {
    expect(errorOf(() => repo.addMany([activity({ id: 'b1' }), activity({ id: 'b2', durationSeconds: -5 })])).code).toBe('VALIDATION');
    expect(count()).toBe(0);
    expect(repo.addMany([activity({ id: 'b1' }), activity({ id: 'b2' })])).toBe(2);
    expect(count()).toBe(2);
  });

  test('raw activity repository: a revision changes the view, never the original', () => {
    repo.add(activity());
    repo.revise('a1', { title: '[redacted]' }, 'private title');
    repo.revise('a1', { app: 'Editor' });

    expect(repo.get('a1')).toMatchObject({ title: '[redacted]', app: 'Editor', revisions: 2 });
    expect(repo.original('a1')).toMatchObject({ title: 'notes.md - Code', app: 'Code' });
    expect(repo.revisionsOf('a1')).toEqual([
      { changes: { title: '[redacted]' }, reason: 'private title', createdAt: NOW },
      { changes: { app: 'Editor' }, reason: null, createdAt: NOW }
    ]);
  });

  test('raw activity repository: a revision of a missing record or of the times is refused', () => {
    expect(errorOf(() => repo.revise('missing', { title: 'x' })).code).toBe('NOT_FOUND');
    expect(errorOf(() => repo.get('missing')).code).toBe('NOT_FOUND');
    repo.add(activity());
    expect(errorOf(() => repo.revise('a1', { durationSeconds: 10 })).code).toBe('VALIDATION');
    expect(errorOf(() => repo.revise('a1', {})).code).toBe('VALIDATION');
    expect(repo.revisionsOf('a1')).toEqual([]);
  });

  test('raw activity repository: lists a range of local days in start order', () => {
    repo.add(activity({ id: 'late', localDate: '2026-11-27', startedAt: '2026-11-27T15:00:00.000Z', endedAt: '2026-11-27T16:00:00.000Z' }));
    repo.add(activity({ id: 'early', localDate: '2026-11-27' }));
    repo.add(activity({ id: 'before', localDate: '2026-11-26', startedAt: '2026-11-26T08:00:00.000Z', endedAt: '2026-11-26T09:00:00.000Z' }));
    repo.add(activity({ id: 'after', localDate: '2026-11-29', startedAt: '2026-11-29T08:00:00.000Z', endedAt: '2026-11-29T09:00:00.000Z' }));
    repo.revise('early', { title: 'renamed' });

    const listed = repo.listByLocalDate('2026-11-27', '2026-11-28');
    expect(listed.map(a => a.id)).toEqual(['early', 'late']);
    expect(listed[0].title).toBe('renamed');
    expect(errorOf(() => repo.listByLocalDate('2026-11-28', '2026-11-27')).code).toBe('VALIDATION');
  });
});

describe('raw activity performance', () => {
  // A year of heavy use: 50,000 records over 365 days, about 137 a day.
  test('raw activity performance: a week out of 50,000 records uses the date index and is fast', () => {
    const day = 24 * 3600 * 1000;
    const start = Date.parse('2026-01-01T08:00:00.000Z');
    const records = [];
    for (let i = 0; i < 50000; i++) {
      const at = start + Math.floor(i / 137) * day + (i % 137) * 60000;
      records.push(activity({
        id: `p${i}`,
        startedAt: new Date(at).toISOString(),
        endedAt: new Date(at + 60000).toISOString(),
        durationSeconds: 60,
        localDate: new Date(at).toISOString().slice(0, 10)
      }));
    }
    repo.addMany(records);

    const plan = db.all("EXPLAIN QUERY PLAN SELECT * FROM raw_activity WHERE local_date BETWEEN '2026-06-01' AND '2026-06-07'")
      .map(row => row.detail).join(' ');
    expect(plan).toContain('idx_raw_activity_local_date');

    const began = process.hrtime.bigint();
    const week = repo.listByLocalDate('2026-06-01', '2026-06-07');
    const ms = Number(process.hrtime.bigint() - began) / 1e6;
    expect(week).toHaveLength(7 * 137);
    expect(ms).toBeLessThan(1000);
  });
});

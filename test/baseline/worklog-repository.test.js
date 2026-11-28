/**
 * LT3-102 (part 4): worklogs (time blocks, ADR 0005), their allocations of raw evidence
 * and their audit records. Every change runs in one transaction with its audit record:
 * all of it is stored, or none.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDatabase } = require('../../src/main/persistence/database');
const { ProjectRepository } = require('../../src/main/persistence/repositories/project-repository');
const { RawActivityRepository } = require('../../src/main/persistence/repositories/raw-activity-repository');
const { WorklogRepository } = require('../../src/main/persistence/repositories/worklog-repository');

const NOW = '2026-11-28T09:00:00.000Z';
let dir;
let db;
let worklogs;
let projects;
let raw;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lt3-102-w-'));
  ({ db } = await openDatabase(path.join(dir, 'lighttrack.db')));
  const options = { now: () => new Date(NOW) };
  projects = new ProjectRepository(db, options);
  raw = new RawActivityRepository(db, options);
  worklogs = new WorklogRepository(db, options);
  projects.create({ id: 'p1', name: 'Client A' });
  projects.create({ id: 'p2', name: 'Client B' });
  raw.add({
    id: 'r1', source: 'capture', startedAt: '2026-11-27T08:00:00Z', endedAt: '2026-11-27T09:00:00Z',
    durationSeconds: 3600, localDate: '2026-11-27', timeZone: 'Europe/Brussels'
  });
});
afterEach(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

function errorOf(fn) {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error('expected an error');
}

const block = (overrides = {}) => ({
  id: 'w1',
  startedAt: '2026-11-27T08:00:00Z',
  endedAt: '2026-11-27T09:00:00Z',
  localDate: '2026-11-27',
  timeZone: 'Europe/Brussels',
  projectId: 'p1',
  ...overrides
});
const count = table => db.get(`SELECT COUNT(*) AS n FROM ${table}`).n;
const actions = id => worklogs.auditOf(id).map(a => a.action);

describe('worklog repository', () => {
  test('worklog repository: creates a draft with its allocations and an audit record', () => {
    const created = worklogs.create(block({ jiraKeys: ['ABC-1'], comment: 'Design', allocations: [{ rawActivityId: 'r1', seconds: 3600 }] }), 'user');
    expect(created).toEqual({
      id: 'w1', startedAt: '2026-11-27T08:00:00.000Z', endedAt: '2026-11-27T09:00:00.000Z', localDate: '2026-11-27',
      timeZone: 'Europe/Brussels', projectId: 'p1', projectCodeVersionId: null, activityType: null, billable: true,
      jiraKeys: ['ABC-1'], comment: 'Design', state: 'draft', supersededBy: null, createdAt: NOW, updatedAt: NOW
    });
    expect(worklogs.allocationsOf('w1')).toEqual([{ rawActivityId: 'r1', seconds: 3600 }]);
    expect(worklogs.auditOf('w1')).toEqual([
      { at: NOW, actor: 'user', action: 'create', before: null, after: expect.objectContaining({ id: 'w1' }), reason: null }
    ]);
  });

  test('worklog repository: refuses invalid input and stores nothing', () => {
    expect(errorOf(() => worklogs.create(block({ endedAt: '2026-11-27T08:00:00Z' }), 'user')).code).toBe('VALIDATION');
    expect(errorOf(() => worklogs.create(block({ timeZone: 'Mars/Olympus' }), 'user')).code).toBe('VALIDATION');
    expect(errorOf(() => worklogs.create(block(), '')).code).toBe('VALIDATION');
    expect(errorOf(() => worklogs.create(block({ allocations: [{ rawActivityId: 'r1', seconds: 0 }] }), 'user')).code).toBe('VALIDATION');
    expect(errorOf(() => worklogs.create(block({ projectId: 'nope' }), 'user')).code).toBe('NOT_FOUND');
    expect(errorOf(() => worklogs.create(block({ allocations: [{ rawActivityId: 'nope', seconds: 60 }] }), 'user')).code).toBe('NOT_FOUND');
    const other = projects.addCodeVersion('p2', { projectElementId: 'PRD-2', validFrom: '2026-01-01' });
    expect(errorOf(() => worklogs.create(block({ projectCodeVersionId: other.id }), 'user')).code).toBe('VALIDATION');
    for (const table of ['worklog', 'allocation', 'worklog_audit']) expect(count(table)).toBe(0);
  });

  test('worklog repository: evidence cannot be allocated beyond its duration', () => {
    worklogs.create(block({ allocations: [{ rawActivityId: 'r1', seconds: 2400 }] }), 'user');
    const over = errorOf(() => worklogs.create(block({ id: 'w2', allocations: [{ rawActivityId: 'r1', seconds: 1800 }] }), 'user'));
    expect(over.code).toBe('VALIDATION');
    expect(worklogs.find('w2')).toBeNull();
    expect(worklogs.auditOf('w2')).toEqual([]);

    worklogs.create(block({ id: 'w2', allocations: [{ rawActivityId: 'r1', seconds: 1200 }] }), 'user');
    expect(worklogs.allocatedSeconds('r1')).toBe(3600);
  });

  test('worklog repository: a draft is edited with an audit record, and its allocations replaced', () => {
    worklogs.create(block({ allocations: [{ rawActivityId: 'r1', seconds: 3600 }] }), 'user');
    const edited = worklogs.update('w1', { projectId: 'p2', comment: 'Moved', billable: false }, 'user', 'wrong client');
    expect(edited).toMatchObject({ projectId: 'p2', comment: 'Moved', billable: false, state: 'draft' });
    const audit = worklogs.auditOf('w1')[1];
    expect(audit).toMatchObject({ action: 'update', reason: 'wrong client' });
    expect(audit.before.projectId).toBe('p1');
    expect(audit.after.projectId).toBe('p2');

    worklogs.setAllocations('w1', [{ rawActivityId: 'r1', seconds: 1800 }], 'user');
    expect(worklogs.allocationsOf('w1')).toEqual([{ rawActivityId: 'r1', seconds: 1800 }]);
    expect(actions('w1')).toEqual(['create', 'update', 'update']);
    expect(errorOf(() => worklogs.update('w1', {}, 'user')).code).toBe('VALIDATION');
    expect(errorOf(() => worklogs.update('missing', { comment: 'x' }, 'user')).code).toBe('NOT_FOUND');
  });

  test('worklog repository: approval snapshots the code version of that day', () => {
    worklogs.create(block(), 'user');
    expect(errorOf(() => worklogs.approve('w1', 'user')).code).toBe('VALIDATION');
    expect(worklogs.get('w1').state).toBe('draft');

    projects.addCodeVersion('p1', { projectElementId: 'PRD-1', validFrom: '2026-01-01' });
    const v2 = projects.addCodeVersion('p1', { projectElementId: 'PRD-2', validFrom: '2026-11-01' });
    projects.addCodeVersion('p1', { projectElementId: 'PRD-3', validFrom: '2026-12-01' });
    const approved = worklogs.approve('w1', 'user');
    expect(approved).toMatchObject({ state: 'approved', projectCodeVersionId: v2.id });
    expect(actions('w1')).toEqual(['create', 'approve']);

    expect(errorOf(() => worklogs.approve('w1', 'user')).code).toBe('CONFLICT');
    expect(errorOf(() => worklogs.update('w1', { comment: 'late edit' }, 'user')).code).toBe('CONFLICT');
    expect(errorOf(() => worklogs.setAllocations('w1', [], 'user')).code).toBe('CONFLICT');
  });

  test('worklog repository: an approved worklog is corrected by a superseding draft', () => {
    projects.addCodeVersion('p1', { projectElementId: 'PRD-1', validFrom: '2026-01-01' });
    worklogs.create(block({ allocations: [{ rawActivityId: 'r1', seconds: 3600 }] }), 'user');
    worklogs.approve('w1', 'user');

    const replacement = worklogs.supersede('w1', block({ id: 'w2', endedAt: '2026-11-27T08:30:00Z' }), 'user', 'too long');
    expect(replacement).toMatchObject({ id: 'w2', state: 'draft' });
    expect(worklogs.get('w1')).toMatchObject({ state: 'superseded', supersededBy: 'w2' });
    expect(actions('w1')).toEqual(['create', 'approve', 'supersede']);
    expect(actions('w2')).toEqual(['create']);
    // The superseded block keeps its evidence; the replacement starts without any
    expect(worklogs.allocationsOf('w1')).toHaveLength(1);

    expect(errorOf(() => worklogs.supersede('w2', block({ id: 'w3' }), 'user')).code).toBe('CONFLICT');
  });

  test('worklog repository: a failed supersede changes nothing', () => {
    projects.addCodeVersion('p1', { projectElementId: 'PRD-1', validFrom: '2026-01-01' });
    worklogs.create(block(), 'user');
    worklogs.approve('w1', 'user');
    expect(errorOf(() => worklogs.supersede('w1', block({ id: 'w2', projectId: 'nope' }), 'user')).code).toBe('NOT_FOUND');
    expect(errorOf(() => worklogs.supersede('w1', block({ id: 'w1' }), 'user')).code).toBe('CONFLICT');
    expect(worklogs.get('w1').state).toBe('approved');
    expect(actions('w1')).toEqual(['create', 'approve']);
    expect(count('worklog')).toBe(1);
  });

  test('worklog repository: lists days by state, and a week of 20,000 worklogs is fast', () => {
    const day = 24 * 3600 * 1000;
    const start = Date.parse('2026-01-01T08:00:00Z');
    db.transaction(() => {
      for (let i = 0; i < 20000; i++) {
        const at = start + Math.floor(i / 55) * day + (i % 55) * 600000;
        worklogs.create(block({
          id: `w${i}`, startedAt: new Date(at).toISOString(), endedAt: new Date(at + 600000).toISOString(),
          localDate: new Date(at).toISOString().slice(0, 10)
        }), 'import');
      }
    });
    const plan = db.all("EXPLAIN QUERY PLAN SELECT * FROM worklog WHERE local_date BETWEEN '2026-06-01' AND '2026-06-07'")
      .map(row => row.detail).join(' ');
    expect(plan).toContain('idx_worklog_local_date');

    const began = process.hrtime.bigint();
    const week = worklogs.listByLocalDate('2026-06-01', '2026-06-07');
    expect(Number(process.hrtime.bigint() - began) / 1e6).toBeLessThan(1000);
    expect(week).toHaveLength(7 * 55);
    expect(week[0].startedAt <= week[1].startedAt).toBe(true);
    expect(worklogs.listByLocalDate('2026-06-01', '2026-06-07', { states: ['approved'] })).toEqual([]);
  });
});

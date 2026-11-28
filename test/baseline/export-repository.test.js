/**
 * LT3-102 (part 5): export profiles and export runs. Profiles are versioned and never
 * changed; a run is an immutable record of what was exported, with a hash of its rows,
 * and "exported" is derived from runs (plan, owner decisions 2026-10-05).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { openDatabase } = require('../../src/main/persistence/database');
const { ProjectRepository } = require('../../src/main/persistence/repositories/project-repository');
const { WorklogRepository } = require('../../src/main/persistence/repositories/worklog-repository');
const { ExportRepository } = require('../../src/main/persistence/repositories/export-repository');

const NOW = '2026-11-28T09:00:00.000Z';
let dir;
let db;
let exportsRepo;
let worklogs;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lt3-102-e-'));
  ({ db } = await openDatabase(path.join(dir, 'lighttrack.db')));
  const options = { now: () => new Date(NOW) };
  const projects = new ProjectRepository(db, options);
  worklogs = new WorklogRepository(db, options);
  exportsRepo = new ExportRepository(db, options);
  projects.create({ id: 'p1', name: 'Client A' });
  projects.addCodeVersion('p1', { projectElementId: 'PRD-1', serviceProductId: 'P0940003', validFrom: '2026-01-01' });
  for (const id of ['w1', 'w2', 'w3']) {
    worklogs.create({
      id, startedAt: '2026-11-27T08:00:00Z', endedAt: '2026-11-27T09:00:00Z', localDate: '2026-11-27',
      timeZone: 'Europe/Brussels', projectId: 'p1'
    }, 'user');
  }
  worklogs.approve('w1', 'user');
  worklogs.approve('w2', 'user');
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

const SAP = { format: 'csv', columns: ['Employee ID', 'Date', 'Project', 'Hours'], grouping: 'day-project' };
const rows = [
  { 'Employee ID': 'E1', Date: '2026-11-27', Project: 'Client A', Hours: 2 }
];
const run = (overrides = {}) => ({
  id: 'run1', profileId: 'sap', profileVersion: 1, periodStart: '2026-11-23', periodEnd: '2026-11-29',
  rows, worklogIds: ['w1', 'w2'], ...overrides
});
const count = table => db.get(`SELECT COUNT(*) AS n FROM ${table}`).n;

describe('export profiles', () => {
  test('export profiles: saving a profile adds a version and keeps the old ones', () => {
    expect(exportsRepo.saveProfile({ id: 'sap', name: 'SAP ByDesign', definition: SAP })).toEqual({
      id: 'sap', version: 1, name: 'SAP ByDesign', definition: SAP, createdAt: NOW
    });
    const changed = { ...SAP, columns: [...SAP.columns, 'Billable'] };
    expect(exportsRepo.saveProfile({ id: 'sap', name: 'SAP ByDesign', definition: changed }).version).toBe(2);

    expect(exportsRepo.latestProfile('sap').definition).toEqual(changed);
    expect(exportsRepo.profile('sap', 1).definition).toEqual(SAP);
    expect(exportsRepo.profileVersions('sap').map(p => p.version)).toEqual([1, 2]);
    expect(errorOf(() => exportsRepo.profile('sap', 3)).code).toBe('NOT_FOUND');
    expect(exportsRepo.latestProfile('other')).toBeNull();
  });

  test('export profiles: a profile needs a name and an object definition', () => {
    expect(errorOf(() => exportsRepo.saveProfile({ id: 'sap', name: '', definition: SAP })).code).toBe('VALIDATION');
    expect(errorOf(() => exportsRepo.saveProfile({ id: 'sap', name: 'SAP', definition: 'csv' })).code).toBe('VALIDATION');
    expect(count('export_profile')).toBe(0);
  });
});

describe('export runs', () => {
  beforeEach(() => exportsRepo.saveProfile({ id: 'sap', name: 'SAP ByDesign', definition: SAP }));

  test('export runs: a run records the rows, their hash and its worklogs', () => {
    const recorded = exportsRepo.recordRun(run());
    const hash = crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex');
    expect(recorded).toEqual({
      id: 'run1', profileId: 'sap', profileVersion: 1, periodStart: '2026-11-23', periodEnd: '2026-11-29',
      rowCount: 1, contentSha256: hash, rows, worklogIds: ['w1', 'w2'], createdAt: NOW
    });
    expect(exportsRepo.verifyRun('run1')).toBe(true);
    expect(exportsRepo.runsForWorklog('w1').map(r => r.id)).toEqual(['run1']);
    expect(exportsRepo.isExported('w1')).toBe(true);
    expect(exportsRepo.isExported('w3')).toBe(false);
  });

  test('export runs: a changed row no longer matches its hash', () => {
    exportsRepo.recordRun(run());
    db.run("UPDATE export_run SET rows_json = replace(rows_json, '\"Hours\":2', '\"Hours\":3')");
    expect(exportsRepo.verifyRun('run1')).toBe(false);
  });

  test('export runs: only approved worklogs of a known profile version are exported, all or nothing', () => {
    expect(errorOf(() => exportsRepo.recordRun(run({ worklogIds: ['w1', 'w3'] }))).code).toBe('CONFLICT');
    expect(errorOf(() => exportsRepo.recordRun(run({ worklogIds: ['w1', 'nope'] }))).code).toBe('NOT_FOUND');
    expect(errorOf(() => exportsRepo.recordRun(run({ profileVersion: 2 }))).code).toBe('NOT_FOUND');
    expect(errorOf(() => exportsRepo.recordRun(run({ periodEnd: '2026-11-01' }))).code).toBe('VALIDATION');
    expect(errorOf(() => exportsRepo.recordRun(run({ rows: 'a,b' }))).code).toBe('VALIDATION');
    expect(count('export_run')).toBe(0);
    expect(count('export_run_worklog')).toBe(0);

    exportsRepo.recordRun(run());
    expect(errorOf(() => exportsRepo.recordRun(run())).code).toBe('CONFLICT');
  });

  test('export runs: lists runs that overlap a period, newest period first', () => {
    exportsRepo.recordRun(run({ id: 'nov', worklogIds: ['w1'] }));
    exportsRepo.recordRun(run({ id: 'oct', periodStart: '2026-10-01', periodEnd: '2026-10-31', worklogIds: ['w2'] }));
    expect(exportsRepo.listRuns('2026-11-01', '2026-11-30').map(r => r.id)).toEqual(['nov']);
    expect(exportsRepo.listRuns('2026-10-15', '2026-11-24').map(r => r.id)).toEqual(['nov', 'oct']);
    expect(errorOf(() => exportsRepo.getRun('missing')).code).toBe('NOT_FOUND');
  });
});

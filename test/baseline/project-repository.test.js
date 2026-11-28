/**
 * LT3-102 (part 2): projects and their SAP code versions. A code version is valid from a
 * local day until the next version starts, so a worklog keeps the reference it was
 * booked with (plan 6.4, LT3-201).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDatabase } = require('../../src/main/persistence/database');
const { ProjectRepository } = require('../../src/main/persistence/repositories/project-repository');

const NOW = '2026-11-28T09:00:00.000Z';
let dir;
let db;
let repo;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lt3-102-p-'));
  ({ db } = await openDatabase(path.join(dir, 'lighttrack.db')));
  repo = new ProjectRepository(db, { now: () => new Date(NOW) });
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

const worklogOn = projectId => db.run(
  `INSERT INTO worklog (id, started_at, ended_at, local_date, time_zone, project_id, created_at, updated_at)
   VALUES ('w1', '2026-11-27T08:00:00.000Z', '2026-11-27T09:00:00.000Z', '2026-11-27', 'Europe/Brussels', ?, ?, ?)`,
  [projectId, NOW, NOW]);

describe('project repository', () => {
  test('project repository: creates, reads and lists projects', () => {
    repo.create({ id: 'p1', name: 'Client A' });
    repo.create({ id: 'p0', name: 'General', isSystem: true });
    expect(repo.get('p1')).toEqual({ id: 'p1', name: 'Client A', status: 'active', isSystem: false, createdAt: NOW, updatedAt: NOW });
    expect(repo.findByName('client a').id).toBe('p1');
    expect(repo.list().map(p => p.name)).toEqual(['Client A', 'General']);
  });

  test('project repository: names are required and unique, ignoring case', () => {
    expect(errorOf(() => repo.create({ id: 'p1', name: '  ' })).code).toBe('VALIDATION');
    repo.create({ id: 'p1', name: 'Client A' });
    expect(errorOf(() => repo.create({ id: 'p2', name: 'CLIENT A' })).code).toBe('CONFLICT');
    expect(errorOf(() => repo.create({ id: 'p1', name: 'Other' })).code).toBe('CONFLICT');
    expect(errorOf(() => repo.get('missing')).code).toBe('NOT_FOUND');
  });

  test('project repository: renames, archives and restores', () => {
    repo.create({ id: 'p1', name: 'Client A' });
    repo.create({ id: 'p2', name: 'Client B' });
    expect(repo.rename('p1', 'Client Alpha').name).toBe('Client Alpha');
    expect(errorOf(() => repo.rename('p1', 'client b')).code).toBe('CONFLICT');
    repo.archive('p2');
    expect(repo.list().map(p => p.id)).toEqual(['p1']);
    expect(repo.list({ includeArchived: true }).map(p => p.id)).toEqual(['p1', 'p2']);
    expect(repo.restore('p2').status).toBe('active');
  });

  test('project repository: a system project cannot be renamed or deleted', () => {
    repo.create({ id: 'p0', name: 'General', isSystem: true });
    expect(errorOf(() => repo.rename('p0', 'Misc')).code).toBe('CONFLICT');
    expect(errorOf(() => repo.delete('p0')).code).toBe('CONFLICT');
    expect(repo.get('p0').name).toBe('General');
  });

  test('project repository: a project with worklogs is archived, not deleted', () => {
    repo.create({ id: 'p1', name: 'Client A' });
    worklogOn('p1');
    expect(errorOf(() => repo.delete('p1')).code).toBe('CONFLICT');
    expect(repo.get('p1')).toBeTruthy();

    repo.create({ id: 'p2', name: 'Unused' });
    repo.addCodeVersion('p2', { projectElementId: 'PRD-2', validFrom: '2026-01-01' });
    repo.delete('p2');
    expect(repo.find('p2')).toBeNull();
    expect(db.get('SELECT COUNT(*) AS n FROM project_code_version').n).toBe(0);
  });
});

describe('project code versions', () => {
  beforeEach(() => repo.create({ id: 'p1', name: 'Client A' }));

  test('project code versions: a new version closes the open one on its first day', () => {
    repo.addCodeVersion('p1', { projectElementId: 'PRD-1', serviceProductId: 'P0940003', validFrom: '2026-01-01' });
    repo.addCodeVersion('p1', { projectElementId: 'PRD-2', serviceProductId: 'P0940003', validFrom: '2026-07-01' });

    expect(repo.codeVersions('p1').map(v => [v.projectElementId, v.validFrom, v.validTo])).toEqual([
      ['PRD-1', '2026-01-01', '2026-07-01'],
      ['PRD-2', '2026-07-01', null]
    ]);
    expect(repo.codeVersionAt('p1', '2026-06-30').projectElementId).toBe('PRD-1');
    expect(repo.codeVersionAt('p1', '2026-07-01').projectElementId).toBe('PRD-2');
    expect(repo.codeVersionAt('p1', '2025-12-31')).toBeNull();
  });

  test('project code versions: a version must start after the open one', () => {
    repo.addCodeVersion('p1', { projectElementId: 'PRD-1', validFrom: '2026-07-01' });
    expect(errorOf(() => repo.addCodeVersion('p1', { projectElementId: 'PRD-0', validFrom: '2026-07-01' })).code).toBe('VALIDATION');
    expect(errorOf(() => repo.addCodeVersion('p1', { projectElementId: 'PRD-0', validFrom: '2026-01-01' })).code).toBe('VALIDATION');
    expect(repo.codeVersions('p1')).toHaveLength(1);
    expect(repo.codeVersions('p1')[0].validTo).toBeNull();
  });

  test('project code versions: input is checked, and the project must exist', () => {
    expect(errorOf(() => repo.addCodeVersion('p1', { projectElementId: 'PRD-1', validFrom: '1 July' })).code).toBe('VALIDATION');
    expect(errorOf(() => repo.addCodeVersion('p1', { validFrom: '2026-07-01' })).code).toBe('VALIDATION');
    expect(errorOf(() => repo.addCodeVersion('missing', { projectElementId: 'PRD-1', validFrom: '2026-07-01' })).code).toBe('NOT_FOUND');
  });
});

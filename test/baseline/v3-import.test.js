/**
 * LT3-104: import a v3 export into the database and reconcile it with the manifest.
 * Owner decisions (2026-11-28): a project's SAP codes count from the earliest activity
 * day; activities become evidence only, not worklogs; a rule naming a missing project
 * creates that project, and the report lists it.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDatabase } = require('../../src/main/persistence/database');
const { buildV3Export } = require('../../src/main/migration/v3-export');
const { importV3Export, migrateV3Store } = require('../../src/main/migration/v3-import');
const { RawActivityRepository } = require('../../src/main/persistence/repositories/raw-activity-repository');
const { ProjectRepository } = require('../../src/main/persistence/repositories/project-repository');
const { MappingRuleRepository } = require('../../src/main/persistence/repositories/mapping-rule-repository');

const NOW = new Date('2026-11-28T09:00:00.000Z');
const ZONE = 'Europe/Brussels';
let dir;
let db;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lt3-104-'));
  ({ db } = await openDatabase(path.join(dir, 'lighttrack.db')));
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

const store = () => ({
  version: '3.0.0',
  activities: [
    {
      id: 'a1', app: 'Code', title: 'design.md', project: 'Client A', startTime: '2026-03-02T08:00:00.000Z',
      endTime: '2026-03-02T09:00:00.000Z', duration: 3300, date: '2026-03-02', billable: true,
      tags: ['development'], sapCode: 'PRD-1', tickets: ['ABC-1']
    },
    { id: 1700000000000, app: 'Outlook', title: 'Inbox', project: 'General', startTime: 1772611200000, duration: 600 }
  ],
  projects: [
    { id: 'general', name: 'General', sapCode: '', costCenter: '', wbsElement: '', isSystem: true },
    { id: 'p-a', name: 'Client A', sapCode: 'PRD-1', costCenter: 'CC-9', wbsElement: '', isSystem: false }
  ],
  projectMappings: { '*Figma*': 'Client A', Teams: { project: 'General', activity: 'Meeting' } },
  urlProjectMappings: { 'figma.com': 'Client A' },
  jiraProjectMappings: { abc: 'Client B' },
  meetingMappings: { '/Standup/i': 'General' },
  settings: { idleThreshold: 300 }
});

const exportOf = data => buildV3Export({ get: (key, fallback) => (key in data ? data[key] : fallback) },
  { now: () => NOW, appVersion: '3.0.0' });
const run = bundle => importV3Export(bundle, db, { now: () => NOW, timeZone: ZONE });

describe('v3 import', () => {
  test('v3 import: keeps ids, times, durations, projects and SAP fields', () => {
    const report = run(exportOf(store()));
    expect(report.verified).toBe(true);
    expect(report.invalid).toEqual([]);

    const raw = new RawActivityRepository(db);
    const first = raw.findBySource('import', 'a1');
    expect(first).toMatchObject({
      id: 'a1', startedAt: '2026-03-02T08:00:00.000Z', endedAt: '2026-03-02T09:00:00.000Z', durationSeconds: 3300,
      localDate: '2026-03-02', timeZone: ZONE, app: 'Code', title: 'design.md'
    });
    expect(first.details).toEqual({ project: 'Client A', billable: true, tags: ['development'], sapCode: 'PRD-1', tickets: ['ABC-1'] });
    // A numeric id and a start in milliseconds; no end, so the end is start plus duration
    expect(raw.findBySource('import', '1700000000000')).toMatchObject({
      startedAt: '2026-03-04T08:00:00.000Z', endedAt: '2026-03-04T08:10:00.000Z', localDate: '2026-03-04'
    });

    const projects = new ProjectRepository(db);
    expect(projects.get('general')).toMatchObject({ name: 'General', isSystem: true });
    expect(projects.codeVersions('general')).toEqual([]);
    expect(projects.codeVersions('p-a')).toEqual([expect.objectContaining({
      projectElementId: 'PRD-1', costCenter: 'CC-9', wbsElement: null, validFrom: '2026-03-02', validTo: null
    })]);
  });

  test('v3 import: imports rules in order, and creates a project a rule names', () => {
    const report = run(exportOf(store()));
    const rules = new MappingRuleRepository(db);
    expect(rules.list('app').map(r => [r.pattern, r.activityType])).toEqual([['*Figma*', null], ['Teams', 'Meeting']]);
    expect(rules.list('jira').map(r => r.pattern)).toEqual(['ABC']);
    expect(rules.list('meeting')).toHaveLength(1);
    expect(rules.list('url')).toHaveLength(1);

    const created = new ProjectRepository(db).findByName('Client B');
    expect(created).toMatchObject({ status: 'active', isSystem: false });
    expect(rules.list('jira')[0].projectId).toBe(created.id);
    expect(report.createdProjects).toEqual(['Client B']);
  });

  test('v3 import: a second run adds nothing', () => {
    const bundle = exportOf(store());
    run(bundle);
    const again = run(bundle);
    expect(again.verified).toBe(true);
    expect(again.sections.activities).toEqual({ expected: 2, imported: 0, alreadyPresent: 2, invalid: 0 });
    expect(again.createdProjects).toEqual([]);
    for (const [table, n] of [['raw_activity', 2], ['project', 3], ['project_code_version', 1], ['mapping_rule', 5]]) {
      expect(db.get(`SELECT COUNT(*) AS n FROM ${table}`).n).toBe(n);
    }
  });

  test('v3 import: invalid records are reported, by id and never by content; the rest is imported', () => {
    const data = store();
    data.activities.push({ id: 'bad-time', app: 'X', title: 'Private title', startTime: 'yesterday', duration: 60 });
    data.activities.push({ id: 'bad-duration', app: 'X', title: 'Private title', startTime: '2026-03-02T10:00:00Z', duration: -5 });
    data.projectMappings['/(a+)+$/'] = 'Client A';
    data.urlProjectMappings['no-project.example'] = { activity: 'Meeting' };
    const report = run(exportOf(data));

    expect(report.verified).toBe(true);
    expect(report.sections.activities).toEqual({ expected: 4, imported: 2, alreadyPresent: 0, invalid: 2 });
    expect(report.invalid.map(i => [i.section, i.id])).toEqual([
      ['activities', 'bad-time'], ['activities', 'bad-duration'], ['projectMappings', '/(a+)+$/'], ['urlProjectMappings', 'no-project.example']
    ]);
    expect(JSON.stringify(report)).not.toContain('Private title');
    expect(new MappingRuleRepository(db).list('app')).toHaveLength(2);
  });

  test('v3 import: a bundle that does not match its manifest is refused and nothing is written', () => {
    const bundle = exportOf(store());
    bundle.sections.activities[0].duration = 9999;
    const error = errorOf(() => run(bundle));
    expect(error.code).toBe('VALIDATION');
    expect(error.message).toContain('activities');
    expect(db.get('SELECT COUNT(*) AS n FROM raw_activity').n).toBe(0);
    expect(db.get('SELECT COUNT(*) AS n FROM project').n).toBe(0);

    expect(errorOf(() => run({ ...exportOf(store()), format: 'something-else' })).code).toBe('VALIDATION');
  });

  test('v3 import: 20,000 activities with one invalid import quickly, and again adds nothing', () => {
    const start = Date.parse('2025-01-01T08:00:00Z');
    const data = { activities: Array.from({ length: 20000 }, (_, i) => ({
      id: `a${i}`, app: 'Code', title: 't', project: 'P', startTime: new Date(start + i * 600000).toISOString(), duration: 600
    })) };
    data.activities[12345].startTime = 'never';
    const bundle = exportOf(data);

    const began = Date.now();
    const report = run(bundle);
    expect(Date.now() - began).toBeLessThan(15000);
    expect(report.sections.activities).toEqual({ expected: 20000, imported: 19999, alreadyPresent: 0, invalid: 1 });
    expect(report.invalid).toEqual([{ section: 'activities', id: 'a12345', reason: expect.stringContaining('startedAt') }]);
    expect(run(bundle).sections.activities).toMatchObject({ imported: 0, alreadyPresent: 19999, invalid: 1 });
  });

  test('v3 import: migrating the store saves the database and never writes to the store', async () => {
    const data = store();
    const before = JSON.stringify(data);
    const writes = [];
    const reader = {
      get: (key, fallback) => (key in data ? data[key] : fallback),
      set: key => writes.push(key),
      delete: key => writes.push(key)
    };
    const file = path.join(dir, 'lighttrack.db');
    const report = migrateV3Store(reader, db, { now: () => NOW, timeZone: ZONE, appVersion: '3.0.0' });
    expect(report.verified).toBe(true);
    expect(writes).toEqual([]);
    expect(JSON.stringify(data)).toBe(before);

    // Saved: a fresh open of the file sees the import
    const { db: reopened } = await openDatabase(file);
    expect(reopened.get('SELECT COUNT(*) AS n FROM raw_activity').n).toBe(2);
    reopened.close();
  });

  test('v3 import: without activities, SAP codes count from the import day', () => {
    const data = store();
    data.activities = [];
    run(exportOf(data));
    expect(new ProjectRepository(db).codeVersions('p-a')[0].validFrom).toBe('2026-11-28');
  });
});

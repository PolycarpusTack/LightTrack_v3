/**
 * LT3-105: back up and restore the SQLite database. A backup is a consistent snapshot
 * with a manifest; a restore checks the backup before it replaces anything, and a
 * failed restore leaves the current database as it was.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { openDatabase } = require('../../src/main/persistence/database');
const { SqliteDb } = require('../../src/main/persistence/sqlite-db');
const { MIGRATIONS } = require('../../src/main/persistence/schema');
const { backupDatabase, restoreDatabase, manifestPathOf } = require('../../src/main/persistence/backup');
const { ProjectRepository } = require('../../src/main/persistence/repositories/project-repository');

const KEY = 'harness-storage-key-for-tests';
const NOW = new Date('2026-11-28T09:00:00.000Z');
let dir;
let active;
let backup;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lt3-105-'));
  active = path.join(dir, 'lighttrack.db');
  backup = path.join(dir, 'backups', 'lighttrack-2026-11-28.db');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function errorOf(fn) {
  return fn().then(() => { throw new Error('expected an error'); }, error => error);
}

async function withProjects(names) {
  const { db } = await openDatabase(active, { key: KEY });
  const projects = new ProjectRepository(db, { now: () => NOW });
  names.forEach((name, i) => projects.create({ id: `p${i}`, name }));
  db.save();
  return db;
}

async function projectNames() {
  const { db } = await openDatabase(active, { key: KEY });
  const names = new ProjectRepository(db).list({ includeArchived: true }).map(p => p.name);
  db.close();
  return names;
}

const bytesOf = file => fs.readFileSync(file);

describe('database backup', () => {
  test('database backup: writes an encrypted snapshot with a manifest', async () => {
    const db = await withProjects(['Client A', 'Client B']);
    const manifest = backupDatabase(db, backup, { now: () => NOW, appVersion: '3.0.0' });
    db.close();

    expect(manifest).toEqual({
      format: 'lighttrack-database-backup', formatVersion: 1, createdAt: NOW.toISOString(), appVersion: '3.0.0',
      schemaVersion: MIGRATIONS.length, encrypted: true, bytes: bytesOf(backup).length,
      sha256: crypto.createHash('sha256').update(bytesOf(backup)).digest('hex'),
      tables: expect.objectContaining({ project: 2, raw_activity: 0, worklog: 0 })
    });
    expect(JSON.parse(fs.readFileSync(manifestPathOf(backup), 'utf8'))).toEqual(manifest);
    expect(bytesOf(backup).toString('latin1')).not.toContain('Client A');
    // The backup is a database of its own
    const copy = await SqliteDb.open(backup, { key: KEY });
    expect(copy.get('SELECT COUNT(*) AS n FROM project').n).toBe(2);
    copy.close();
  });

  test('database backup: refused in the middle of a transaction', async () => {
    const db = await withProjects([]);
    let error;
    db.transaction(() => {
      try {
        backupDatabase(db, backup, { now: () => NOW, appVersion: '3.0.0' });
      } catch (e) {
        error = e;
      }
    });
    db.close();
    expect(error.code).toBe('IN_TRANSACTION');
    expect(fs.existsSync(backup)).toBe(false);
  });
});

describe('database restore', () => {
  test('database restore: brings back the backup and keeps the replaced database', async () => {
    const db = await withProjects(['Client A']);
    backupDatabase(db, backup, { now: () => NOW, appVersion: '3.0.0' });
    new ProjectRepository(db, { now: () => NOW }).create({ id: 'later', name: 'Added later' });
    db.save();
    db.close();

    const result = await restoreDatabase(active, backup, { key: KEY });
    expect(result).toMatchObject({ schemaVersion: MIGRATIONS.length, replacedPath: `${active}.pre-restore.bak` });
    expect(await projectNames()).toEqual(['Client A']);
    const { db: replaced } = await openDatabase(result.replacedPath, { key: KEY });
    expect(replaced.get('SELECT COUNT(*) AS n FROM project').n).toBe(2);
    replaced.close();
    expect(fs.readdirSync(dir).filter(f => f.includes('.tmp') || f.includes('restore-check'))).toEqual([]);
  });

  test('database restore: a changed backup is refused and nothing changes', async () => {
    const db = await withProjects(['Client A']);
    backupDatabase(db, backup, { now: () => NOW, appVersion: '3.0.0' });
    db.close();
    const before = bytesOf(active);
    const changed = bytesOf(backup);
    changed[changed.length - 1] ^= 0xff;
    fs.writeFileSync(backup, changed);

    expect((await errorOf(() => restoreDatabase(active, backup, { key: KEY }))).code).toBe('BACKUP_CHANGED');
    expect(bytesOf(active).equals(before)).toBe(true);
    expect(fs.existsSync(`${active}.pre-restore.bak`)).toBe(false);
  });

  test('database restore: a wrong key, a missing manifest or a newer schema is refused', async () => {
    const db = await withProjects(['Client A']);
    const manifest = backupDatabase(db, backup, { now: () => NOW, appVersion: '3.0.0' });
    db.close();
    const before = bytesOf(active);

    expect((await errorOf(() => restoreDatabase(active, backup, { key: 'another-key-entirely' }))).code).toBe('DECRYPT_FAILED');

    fs.writeFileSync(manifestPathOf(backup), JSON.stringify({ ...manifest, schemaVersion: MIGRATIONS.length + 1 }));
    expect((await errorOf(() => restoreDatabase(active, backup, { key: KEY }))).code).toBe('NEWER_SCHEMA');

    fs.rmSync(manifestPathOf(backup));
    expect((await errorOf(() => restoreDatabase(active, backup, { key: KEY }))).code).toBe('NO_MANIFEST');
    expect(bytesOf(active).equals(before)).toBe(true);
  });

  test('database restore: a backup that fails its integrity check is refused', async () => {
    // A plain database whose worklog points at a project that does not exist
    const broken = path.join(dir, 'broken.db');
    const { db } = await openDatabase(broken);
    db.run('PRAGMA foreign_keys = OFF');
    db.run(`INSERT INTO worklog (id, started_at, ended_at, local_date, time_zone, project_id, created_at, updated_at)
            VALUES ('w1', '2026-11-27T08:00:00.000Z', '2026-11-27T09:00:00.000Z', '2026-11-27', 'Europe/Brussels', 'gone', ?, ?)`,
    [NOW.toISOString(), NOW.toISOString()]);
    // A backup of a damaged database is still taken; restore is where it is checked
    backupDatabase(db, backup, { now: () => NOW, appVersion: '3.0.0' });
    db.close();

    await withProjects(['Client A']).then(d => d.close());
    const before = bytesOf(active);
    expect((await errorOf(() => restoreDatabase(active, backup, {}))).code).toBe('INTEGRITY');
    expect(bytesOf(active).equals(before)).toBe(true);
  });

  test('database restore: an older backup is migrated on the copy, not on the backup', async () => {
    const old = [MIGRATIONS[0]];
    const extra = { version: 2, name: 'test column', sql: 'ALTER TABLE project ADD COLUMN colour TEXT;' };
    const { db } = await openDatabase(active, { key: KEY, migrations: old });
    new ProjectRepository(db, { now: () => NOW }).create({ id: 'p0', name: 'Client A' });
    db.save();
    backupDatabase(db, backup, { now: () => NOW, appVersion: '3.0.0' });
    db.close();
    const backupBytes = bytesOf(backup);

    const result = await restoreDatabase(active, backup, { key: KEY, migrations: [...old, extra] });
    expect(result.schemaVersion).toBe(2);
    expect(bytesOf(backup).equals(backupBytes)).toBe(true);
    const restored = await SqliteDb.open(active, { key: KEY });
    expect(restored.all('PRAGMA table_info(project)').map(c => c.name)).toContain('colour');
    restored.close();
  });
});

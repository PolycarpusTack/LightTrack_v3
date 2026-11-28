/**
 * Back up and restore the SQLite database (LT3-105).
 *
 * Backup
 * - A snapshot of the whole database as one file, encrypted like the database, written
 *   atomically. It is refused in the middle of a transaction, so it is always a
 *   committed state. A damaged database can still be backed up; restore checks it.
 * - Next to it, `<backup>.manifest.json`: format, schema version, row count per table,
 *   size and SHA-256 of the backup file.
 *
 * Restore
 * 1. The manifest must exist and the backup must match its size and SHA-256.
 * 2. A backup from a newer schema is refused.
 * 3. A copy is opened (with the key), checked for integrity and broken references,
 *    migrated when it is older, and its row counts compared with the manifest.
 * 4. Only then is the current file kept as `<db>.pre-restore.bak` and the checked copy
 *    renamed over it, in one step. Any failure before that leaves the current database
 *    as it was; the backup itself is never changed.
 *
 * The caller closes the open database before restoring and opens it again after.
 */
import fs from 'fs';
import path from 'path';
import { createHash } from 'crypto';
import { SqliteDb, DatabaseError, writeFileAtomic } from './sqlite-db';
import { schemaVersion, checkIntegrity, migrate } from './database';
import { MIGRATIONS, type Migration } from './schema';

const FORMAT = 'lighttrack-database-backup';

export interface BackupManifest {
  format: typeof FORMAT;
  formatVersion: number;
  createdAt: string;
  appVersion: string;
  schemaVersion: number;
  encrypted: boolean;
  bytes: number;
  sha256: string;
  tables: Record<string, number>;
}

export interface BackupOptions {
  now?: () => Date;
  appVersion: string;
}

export interface RestoreOptions {
  key?: string;
  migrations?: readonly Migration[];
}

export interface RestoreResult {
  schemaVersion: number;
  tables: Record<string, number>;
  /** Where the replaced database was kept, or null when there was none. */
  replacedPath: string | null;
}

export const manifestPathOf = (backupPath: string) => `${backupPath}.manifest.json`;

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

function tableCounts(db: SqliteDb): Record<string, number> {
  const tables = db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
  const counts: Record<string, number> = {};
  for (const { name } of tables) {
    // Names come from sqlite_master, not from input
    counts[String(name)] = Number(db.get(`SELECT COUNT(*) AS n FROM "${String(name).replace(/"/g, '""')}"`)?.n ?? 0);
  }
  return counts;
}

/** Write a snapshot of db to backupPath, with its manifest. Returns the manifest. */
export function backupDatabase(db: SqliteDb, backupPath: string, options: BackupOptions): BackupManifest {
  if (db.inTransaction) {
    throw new DatabaseError('IN_TRANSACTION', 'A backup cannot be taken in the middle of a transaction.');
  }
  const bytes = db.snapshot();
  const manifest: BackupManifest = {
    format: FORMAT,
    formatVersion: 1,
    createdAt: (options.now ?? (() => new Date()))().toISOString(),
    appVersion: options.appVersion,
    schemaVersion: schemaVersion(db),
    encrypted: db.encrypted,
    bytes: bytes.length,
    sha256: sha256(bytes),
    tables: tableCounts(db)
  };
  fs.mkdirSync(path.dirname(backupPath), { recursive: true });
  writeFileAtomic(backupPath, bytes);
  writeFileAtomic(manifestPathOf(backupPath), Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'));
  return manifest;
}

function readManifest(backupPath: string): BackupManifest {
  let manifest: unknown;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPathOf(backupPath), 'utf8'));
  } catch {
    throw new DatabaseError('NO_MANIFEST', 'The backup has no readable manifest next to it.');
  }
  const m = manifest as Partial<BackupManifest> | null;
  if (!m || m.format !== FORMAT || m.formatVersion !== 1 || typeof m.sha256 !== 'string' || typeof m.schemaVersion !== 'number' ||
      typeof m.bytes !== 'number' || !m.tables || typeof m.tables !== 'object') {
    throw new DatabaseError('NO_MANIFEST', 'The manifest next to the backup is not a LightTrack backup manifest.');
  }
  return m as BackupManifest;
}

/** Replace the database at activePath with the checked backup. */
export async function restoreDatabase(activePath: string, backupPath: string, options: RestoreOptions = {}): Promise<RestoreResult> {
  const migrations = options.migrations ?? MIGRATIONS;
  const manifest = readManifest(backupPath);
  const bytes = fs.readFileSync(backupPath);
  if (bytes.length !== manifest.bytes || sha256(bytes) !== manifest.sha256) {
    throw new DatabaseError('BACKUP_CHANGED', 'The backup does not match its manifest; it was changed or damaged.');
  }
  if (manifest.schemaVersion > migrations.length) {
    throw new DatabaseError('NEWER_SCHEMA',
      `The backup was made by a newer version of LightTrack (schema ${manifest.schemaVersion}; this version knows ${migrations.length}).`);
  }

  const checkPath = `${activePath}.restore-check-${process.pid}`;
  try {
    fs.writeFileSync(checkPath, bytes);
    const copy = await SqliteDb.open(checkPath, { key: options.key });
    let version: number;
    let tables: Record<string, number>;
    try {
      checkIntegrity(copy);
      if (schemaVersion(copy) !== manifest.schemaVersion) {
        throw new DatabaseError('BACKUP_CHANGED', 'The backup does not match its manifest; it was changed or damaged.');
      }
      const before = tableCounts(copy);
      for (const [table, count] of Object.entries(manifest.tables)) {
        if (before[table] !== count) {
          throw new DatabaseError('BACKUP_CHANGED', `The backup does not match its manifest: table ${table}.`);
        }
      }
      version = migrate(copy, migrations).to;
      tables = tableCounts(copy);
      copy.save();
    } finally {
      copy.close();
    }

    let replacedPath: string | null = null;
    if (fs.existsSync(activePath)) {
      replacedPath = `${activePath}.pre-restore.bak`;
      fs.copyFileSync(activePath, replacedPath);
    }
    fs.renameSync(checkPath, activePath);
    return { schemaVersion: version, tables, replacedPath };
  } finally {
    fs.rmSync(checkPath, { force: true });
  }
}

/**
 * Import a v3 export (LT3-103) into the database and reconcile it (LT3-104).
 *
 * - The bundle is checked first: its format, and every section against the count and
 *   SHA-256 in its manifest. A bundle that does not match is refused before anything
 *   is written.
 * - Activities become raw evidence (source "import"), keeping their v3 id, times and
 *   duration. Project, tags, billable, SAP fields and other v3 fields are kept in
 *   details. They do not become worklogs: those come from review (owner, 2026-11-28).
 * - Projects keep their ids. A project's SAP code, cost centre and WBS element become
 *   one code version, valid from the earliest activity day, or the import day when
 *   there are none (owner, 2026-11-28).
 * - Rules are imported in their v3 order. A rule naming a project that does not exist
 *   creates it, and the report lists it (owner, 2026-11-28).
 * - Repeatable: a record already imported is counted, not added again.
 * - An invalid record is reported by section and id with the reason, never its content,
 *   and the valid records are still imported.
 * - Everything runs in one transaction in memory; the caller saves the database only
 *   when the report is verified. The v3 store is never touched.
 */
import { createHash } from 'crypto';
import type { SqliteDb } from '../persistence/sqlite-db';
import { RepositoryError } from '../persistence/repository-error';
import { RawActivityRepository } from '../persistence/repositories/raw-activity-repository';
import { ProjectRepository } from '../persistence/repositories/project-repository';
import { MappingRuleRepository, type MappingRuleKind } from '../persistence/repositories/mapping-rule-repository';
import { bookingOf } from '../../shared/rule-pattern';
import { EXPORT_FORMAT, buildV3Export, type StoreReader } from './v3-export';
import { checkIntegrity } from '../persistence/database';

export interface SectionCount {
  expected: number;
  imported: number;
  alreadyPresent: number;
  invalid: number;
}

export interface InvalidRecord {
  section: string;
  id: string;
  reason: string;
}

export interface ImportReport {
  /** The bundle matched its manifest and every record is accounted for. */
  verified: boolean;
  sections: Record<string, SectionCount>;
  invalid: InvalidRecord[];
  /** Projects created because a rule named them. */
  createdProjects: string[];
}

export interface ImportOptions {
  now?: () => Date;
  /** The zone activities were recorded in; v3 does not store one. */
  timeZone?: string;
}

const RULE_SECTIONS: [string, MappingRuleKind][] = [
  ['projectMappings', 'app'],
  ['urlProjectMappings', 'url'],
  ['jiraProjectMappings', 'jira'],
  ['meetingMappings', 'meeting']
];

/** v3 activity fields stored in their own columns; the rest goes to details. */
const ACTIVITY_COLUMNS = new Set(['id', 'app', 'title', 'url', 'startTime', 'endTime', 'duration', 'date']);

type Json = Record<string, unknown>;

const sha256 = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const short = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);
const isObject = (value: unknown): value is Json => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const textOrNull = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);

function countOf(value: unknown): number {
  if (Array.isArray(value)) return value.length;
  if (isObject(value)) return Object.keys(value).length;
  return value == null ? 0 : 1;
}

/** VALIDATION unless the bundle is a v3 export whose sections match the manifest. */
function checkBundle(bundle: unknown): Record<string, unknown> {
  if (!isObject(bundle) || bundle.format !== EXPORT_FORMAT || bundle.formatVersion !== 1) {
    throw new RepositoryError('VALIDATION', 'Not a LightTrack v3 export');
  }
  const sections = bundle.sections;
  const manifest = isObject(bundle.manifest) ? bundle.manifest : null;
  const entries = manifest && isObject(manifest.sections) ? manifest.sections : null;
  if (!isObject(sections) || !entries) throw new RepositoryError('VALIDATION', 'The export has no manifest');

  const names = new Set([...Object.keys(sections), ...Object.keys(entries)]);
  for (const name of names) {
    const entry = entries[name];
    const value = sections[name];
    if (!isObject(entry) || entry.count !== countOf(value) || entry.sha256 !== sha256(value)) {
      throw new RepositoryError('VALIDATION', `The export does not match its manifest: section ${name}`);
    }
  }
  if (manifest?.sha256 !== sha256(sections)) {
    throw new RepositoryError('VALIDATION', 'The export does not match its manifest');
  }
  return sections;
}

function instant(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value).toISOString();
  if (typeof value === 'string' && value) {
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? value : new Date(ms).toISOString();
  }
  return null;
}

const dayFormats = new Map<string, Intl.DateTimeFormat>();

function dayIn(iso: string, zone: string): string {
  // en-CA formats as YYYY-MM-DD. Making a format is slow, so one is kept per zone.
  let format = dayFormats.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
    dayFormats.set(zone, format);
  }
  return format.format(new Date(iso));
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const BATCH = 1000;

/** The v3 ids already imported, in one query. */
function importedIds(db: SqliteDb): Set<string> {
  return new Set(db.all("SELECT source_id FROM raw_activity WHERE source = 'import' AND source_id IS NOT NULL")
    .map(row => String(row.source_id)));
}

/** The raw activity for a v3 activity; invalid values are passed on for the repository to name. */
function toRawActivity(activity: Json, zone: string) {
  const startedAt = instant(activity.startTime);
  const start = startedAt ? Date.parse(startedAt) : NaN;
  const duration = typeof activity.duration === 'number' ? activity.duration : null;
  let endedAt = instant(activity.endTime);
  if (!endedAt && !Number.isNaN(start)) endedAt = new Date(start + Math.max(0, duration ?? 0) * 1000).toISOString();
  const end = endedAt ? Date.parse(endedAt) : NaN;
  const durationSeconds = duration != null ? Math.round(duration)
    : (Number.isNaN(start) || Number.isNaN(end) ? 0 : Math.round((end - start) / 1000));

  const details: Json = {};
  for (const [key, value] of Object.entries(activity)) {
    if (!ACTIVITY_COLUMNS.has(key) && value !== undefined) details[key] = value;
  }
  const localDate = typeof activity.date === 'string' && DAY.test(activity.date) ? activity.date
    : (Number.isNaN(start) ? '' : dayIn(startedAt as string, zone));

  return {
    id: String(activity.id),
    source: 'import' as const,
    sourceId: String(activity.id),
    startedAt: startedAt ?? '',
    endedAt: endedAt ?? '',
    durationSeconds,
    localDate,
    timeZone: zone,
    app: typeof activity.app === 'string' ? activity.app : null,
    title: typeof activity.title === 'string' ? activity.title : null,
    url: typeof activity.url === 'string' ? activity.url : null,
    details: Object.keys(details).length ? JSON.parse(JSON.stringify(details)) : null
  };
}

/** The reason of a repository error; anything else is a fault and stops the import. */
function reasonOf(error: unknown): string {
  if (error instanceof RepositoryError) return error.message;
  throw error;
}

export function importV3Export(bundle: unknown, db: SqliteDb, options: ImportOptions = {}): ImportReport {
  const sections = checkBundle(bundle);
  const now = options.now ?? (() => new Date());
  const zone = options.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const repoOptions = { now };
  const raw = new RawActivityRepository(db, repoOptions);
  const projects = new ProjectRepository(db, repoOptions);
  const rules = new MappingRuleRepository(db, repoOptions);

  const report: ImportReport = { verified: false, sections: {}, invalid: [], createdProjects: [] };
  const count = (name: string, expected: number) => {
    report.sections[name] = { expected, imported: 0, alreadyPresent: 0, invalid: 0 };
    return report.sections[name];
  };
  const reject = (tally: SectionCount, section: string, id: string, reason: string) => {
    tally.invalid += 1;
    report.invalid.push({ section, id, reason });
  };

  return db.transaction(() => {
    // Activities
    const activities = Array.isArray(sections.activities) ? sections.activities : [];
    const activityTally = count('activities', activities.length);
    const present = importedIds(db);
    const kept: string[] = [];
    const pending: ReturnType<typeof toRawActivity>[] = [];
    activities.forEach((activity, index) => {
      if (!isObject(activity) || activity.id == null || activity.id === '') {
        reject(activityTally, 'activities', `#${index + 1}`, 'Invalid activity: id is required');
        return;
      }
      const id = String(activity.id);
      if (present.has(id)) {
        activityTally.alreadyPresent += 1;
        kept.push(id);
      } else {
        pending.push(toRawActivity(activity, zone));
      }
    });
    // In batches; a batch with an invalid record is added record by record to find it
    for (let start = 0; start < pending.length; start += BATCH) {
      const batch = pending.slice(start, start + BATCH);
      let added = false;
      try {
        raw.addMany(batch);
        added = true;
      } catch (error) {
        reasonOf(error);
      }
      for (const record of batch) {
        if (!added) {
          try {
            raw.addMany([record]);
          } catch (error) {
            reject(activityTally, 'activities', record.id, reasonOf(error).replace('activity 1:', 'activity:'));
            continue;
          }
        }
        activityTally.imported += 1;
        kept.push(record.id);
      }
    }

    // Projects, with their SAP codes from the earliest activity day
    const firstDay = db.get("SELECT MIN(local_date) AS day FROM raw_activity WHERE source = 'import'")?.day;
    const validFrom = typeof firstDay === 'string' ? firstDay : dayIn(now().toISOString(), zone);
    const v3Projects = Array.isArray(sections.projects) ? sections.projects : [];
    const projectTally = count('projects', v3Projects.length);
    v3Projects.forEach((project, index) => {
      const id = isObject(project) && project.id != null ? String(project.id) : `#${index + 1}`;
      if (!isObject(project)) {
        reject(projectTally, 'projects', id, 'Invalid project');
        return;
      }
      try {
        db.transaction(() => {
          const existing = projects.find(id) ?? (typeof project.name === 'string' ? projects.findByName(project.name) : null);
          if (existing) {
            projectTally.alreadyPresent += 1;
          } else {
            projects.create({
              id,
              name: String(project.name ?? ''),
              isSystem: project.isSystem === true,
              status: project.archived === true || project.status === 'archived' ? 'archived' : 'active'
            });
            projectTally.imported += 1;
          }
          const target = existing?.id ?? id;
          const codes = {
            projectElementId: textOrNull(project.sapCode),
            costCenter: textOrNull(project.costCenter),
            wbsElement: textOrNull(project.wbsElement)
          };
          if ((codes.projectElementId || codes.costCenter || codes.wbsElement) && projects.codeVersions(target).length === 0) {
            projects.addCodeVersion(target, { ...codes, validFrom });
          }
        });
      } catch (error) {
        reject(projectTally, 'projects', id, reasonOf(error));
      }
    });

    // Rules, in their v3 order
    for (const [section, kind] of RULE_SECTIONS) {
      const map = isObject(sections[section]) ? sections[section] as Json : {};
      const tally = count(section, Object.keys(map).length);
      for (const [pattern, value] of Object.entries(map)) {
        const booking = bookingOf(value);
        if (!booking.project) {
          reject(tally, section, pattern, 'Invalid rule: no project');
          continue;
        }
        const ruleId = `v3-${kind}-${short(pattern)}`;
        if (rules.find(ruleId)) {
          tally.alreadyPresent += 1;
          continue;
        }
        try {
          db.transaction(() => {
            let project = projects.findByName(booking.project as string);
            if (!project) {
              project = projects.create({ id: `v3-project-${short(booking.project!.trim().toLowerCase())}`, name: booking.project! });
              report.createdProjects.push(project.name);
            }
            rules.create({ id: ruleId, kind, pattern, projectId: project.id, activityType: booking.activity ?? null });
          });
          tally.imported += 1;
        } catch (error) {
          // A project created for this rule is rolled back with it
          const created = report.createdProjects.indexOf(booking.project);
          if (created >= 0 && !projects.findByName(booking.project)) report.createdProjects.splice(created, 1);
          reject(tally, section, pattern, reasonOf(error));
        }
      }
    }

    // Reconcile: every record is accounted for, and every kept activity reads back
    const balanced = Object.values(report.sections).every(s => s.imported + s.alreadyPresent + s.invalid === s.expected);
    const stored = importedIds(db);
    const readBack = kept.every(id => stored.has(id));
    report.verified = balanced && readBack;
    return report;
  });
}

class NotVerified extends Error {}

/**
 * Move the v3 store into the database: export, import, and save only when the import
 * is verified and the database passes its integrity check. An unverified import is
 * rolled back. The store is only read, so it stays as it was either way.
 */
export function migrateV3Store(store: StoreReader, db: SqliteDb, options: ImportOptions & { appVersion: string }): ImportReport {
  const bundle = buildV3Export(store, { now: options.now, appVersion: options.appVersion });
  let report: ImportReport | null = null;
  try {
    db.transaction(() => {
      report = importV3Export(bundle, db, options);
      if (!report.verified) throw new NotVerified();
    });
  } catch (error) {
    if (error instanceof NotVerified && report) return report;
    throw error;
  }
  checkIntegrity(db);
  db.save();
  return report as unknown as ImportReport;
}

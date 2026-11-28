/**
 * Projects and their SAP code versions (plan 6.4, LT3-102).
 *
 * - Names are unique, ignoring case. A system project (General, Internal IT) keeps its
 *   name and cannot be deleted.
 * - A project that rules or worklogs refer to cannot be deleted; archive it instead.
 * - A code version is valid from a local day (YYYY-MM-DD) up to, not including, the day
 *   the next version starts. Adding a version closes the open one in the same
 *   transaction, so a worklog keeps the reference it was booked with.
 */
import { z } from 'zod';
import type { SqliteDb, Row } from '../sqlite-db';
import { RepositoryError, guarded } from '../repository-error';
import { parseOrThrow, recordId, localDate } from './validation';
import type { RepositoryOptions } from './raw-activity-repository';

export type ProjectStatus = 'active' | 'archived';

export interface Project {
  id: string;
  name: string;
  status: ProjectStatus;
  isSystem: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CodeVersion {
  id: number;
  projectId: string;
  projectElementId: string | null;
  serviceProductId: string | null;
  costCenter: string | null;
  wbsElement: string | null;
  validFrom: string;
  validTo: string | null;
}

const name = z.string().trim().min(1, 'is required').max(200);

const NewProject = z.object({
  id: recordId,
  name,
  status: z.enum(['active', 'archived']).default('active'),
  isSystem: z.boolean().default(false)
});
export type NewProject = z.input<typeof NewProject>;

const code = z.string().trim().min(1).max(100).nullish();
const NewCodeVersion = z.object({
  projectElementId: code,
  serviceProductId: code,
  costCenter: code,
  wbsElement: code,
  validFrom: localDate
}).refine(v => Boolean(v.projectElementId || v.serviceProductId || v.costCenter || v.wbsElement),
  { message: 'needs at least one booking code', path: ['projectElementId'] });
export type NewCodeVersion = z.input<typeof NewCodeVersion>;

const PROJECT_COLUMNS = 'id, name, status, is_system, created_at, updated_at';
const VERSION_COLUMNS = 'id, project_id, project_element_id, service_product_id, cost_center, wbs_element, valid_from, valid_to';

const optional = (value: unknown) => (value == null ? null : String(value));

function projectFromRow(row: Row): Project {
  return {
    id: String(row.id),
    name: String(row.name),
    status: row.status as ProjectStatus,
    isSystem: Number(row.is_system) === 1,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

function versionFromRow(row: Row): CodeVersion {
  return {
    id: Number(row.id),
    projectId: String(row.project_id),
    projectElementId: optional(row.project_element_id),
    serviceProductId: optional(row.service_product_id),
    costCenter: optional(row.cost_center),
    wbsElement: optional(row.wbs_element),
    validFrom: String(row.valid_from),
    validTo: optional(row.valid_to)
  };
}

export class ProjectRepository {
  private readonly now: () => Date;

  constructor(private readonly db: SqliteDb, options: RepositoryOptions = {}) {
    this.now = options.now ?? (() => new Date());
  }

  /** CONFLICT when the id or the name (ignoring case) is taken. */
  create(input: NewProject): Project {
    const project = parseOrThrow(NewProject, input, 'project');
    const at = this.now().toISOString();
    guarded(() => this.db.run(`INSERT INTO project (${PROJECT_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?)`,
      [project.id, project.name, project.status, project.isSystem ? 1 : 0, at, at]));
    return this.get(project.id);
  }

  find(id: string): Project | null {
    const row = guarded(() => this.db.get(`SELECT ${PROJECT_COLUMNS} FROM project WHERE id = ?`, [id]));
    return row ? projectFromRow(row) : null;
  }

  get(id: string): Project {
    const project = this.find(id);
    if (!project) throw new RepositoryError('NOT_FOUND', 'Project not found');
    return project;
  }

  /** The project with this name, ignoring case, or null. */
  findByName(projectName: string): Project | null {
    const row = guarded(() => this.db.get(`SELECT ${PROJECT_COLUMNS} FROM project WHERE name = ?`, [projectName.trim()]));
    return row ? projectFromRow(row) : null;
  }

  /** Projects by name; archived ones only when asked for. */
  list(options: { includeArchived?: boolean } = {}): Project[] {
    const where = options.includeArchived ? '' : "WHERE status = 'active'";
    return guarded(() => this.db.all(`SELECT ${PROJECT_COLUMNS} FROM project ${where} ORDER BY name, id`)).map(projectFromRow);
  }

  /** CONFLICT for a system project or a name that is taken. */
  rename(id: string, newName: string): Project {
    const parsed = parseOrThrow(name, newName, 'name');
    if (this.get(id).isSystem) throw new RepositoryError('CONFLICT', 'A system project cannot be renamed');
    return this.update(id, 'name = ?', [parsed]);
  }

  archive(id: string): Project {
    this.get(id);
    return this.update(id, "status = 'archived'", []);
  }

  restore(id: string): Project {
    this.get(id);
    return this.update(id, "status = 'active'", []);
  }

  /** Delete a project and its code versions. CONFLICT for a system project or one still referred to. */
  delete(id: string): void {
    if (this.get(id).isSystem) throw new RepositoryError('CONFLICT', 'A system project cannot be deleted');
    guarded(() => this.db.run('DELETE FROM project WHERE id = ?', [id]));
  }

  /**
   * Add a code version from validFrom on, closing the open version that day.
   * VALIDATION when validFrom is not after the open version's first day.
   */
  addCodeVersion(projectId: string, input: NewCodeVersion): CodeVersion {
    const version = parseOrThrow(NewCodeVersion, input, 'code version');
    this.get(projectId);
    return guarded(() => this.db.transaction(tx => {
      const open = tx.get(`SELECT ${VERSION_COLUMNS} FROM project_code_version WHERE project_id = ? AND valid_to IS NULL`, [projectId]);
      if (open && String(open.valid_from) >= version.validFrom) {
        throw new RepositoryError('VALIDATION', 'Invalid code version: validFrom must be after the start of the current version');
      }
      if (open) tx.run('UPDATE project_code_version SET valid_to = ? WHERE id = ?', [version.validFrom, open.id]);
      tx.run(`INSERT INTO project_code_version (project_id, project_element_id, service_product_id, cost_center, wbs_element, valid_from)
              VALUES (?, ?, ?, ?, ?, ?)`, [projectId, version.projectElementId ?? null, version.serviceProductId ?? null,
        version.costCenter ?? null, version.wbsElement ?? null, version.validFrom]);
      const id = Number(tx.get('SELECT last_insert_rowid() AS id')?.id);
      return versionFromRow(tx.get(`SELECT ${VERSION_COLUMNS} FROM project_code_version WHERE id = ?`, [id]) as Row);
    }));
  }

  /** All code versions of a project, oldest first. */
  codeVersions(projectId: string): CodeVersion[] {
    return guarded(() => this.db.all(
      `SELECT ${VERSION_COLUMNS} FROM project_code_version WHERE project_id = ? ORDER BY valid_from`, [projectId]
    )).map(versionFromRow);
  }

  /** The code version valid on a local day, or null. */
  codeVersionAt(projectId: string, day: string): CodeVersion | null {
    const parsed = parseOrThrow(localDate, day, 'day');
    const row = guarded(() => this.db.get(
      `SELECT ${VERSION_COLUMNS} FROM project_code_version
        WHERE project_id = ? AND valid_from <= ? AND (valid_to IS NULL OR valid_to > ?)`, [projectId, parsed, parsed]));
    return row ? versionFromRow(row) : null;
  }

  private update(id: string, assignment: string, params: (string | number)[]): Project {
    guarded(() => this.db.run(`UPDATE project SET ${assignment}, updated_at = ? WHERE id = ?`,
      [...params, this.now().toISOString(), id]));
    return this.get(id);
  }
}

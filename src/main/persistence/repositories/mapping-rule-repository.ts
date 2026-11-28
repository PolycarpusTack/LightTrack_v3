/**
 * Mapping rules: ordered, explainable attribution (plan 6.4, LT3-102).
 *
 * - Rules are ordered within their kind (position 1, 2, 3 ... without gaps); moving
 *   or deleting a rule renumbers the rest in one transaction.
 * - A pattern is checked with the matcher tracking and the rule tester use
 *   (src/shared/rule-pattern.ts), so a rule that could never match is refused when it
 *   is saved. A JIRA rule is a project key, stored in upper case.
 * - A rule keeps its project: a project with rules cannot be deleted (archive it).
 */
import { z } from 'zod';
import type { SqliteDb, Row } from '../sqlite-db';
import { RepositoryError, guarded } from '../repository-error';
import { parseOrThrow, recordId } from './validation';
import type { RepositoryOptions } from './raw-activity-repository';
import { compileRulePattern, rulePatternProblem } from '../../../shared/rule-pattern';

const KINDS = ['title', 'url', 'jira', 'meeting', 'app'] as const;
export type MappingRuleKind = typeof KINDS[number];

export interface MappingRule {
  id: string;
  kind: MappingRuleKind;
  pattern: string;
  position: number;
  projectId: string;
  activityType: string | null;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

const JIRA_KEY = /^[A-Z][A-Z0-9_]{0,19}$/;
const activityType = z.string().trim().min(1).max(100).nullish();

const NewRule = z.object({
  id: recordId,
  kind: z.enum(KINDS),
  pattern: z.string().trim().min(1, 'is required').max(500),
  projectId: recordId,
  activityType,
  enabled: z.boolean().default(true)
});
export type NewMappingRule = z.input<typeof NewRule>;

const RuleChanges = z.strictObject({
  pattern: z.string().trim().min(1, 'is required').max(500).optional(),
  projectId: recordId.optional(),
  activityType,
  enabled: z.boolean().optional()
}).refine(changes => Object.keys(changes).length > 0, { message: 'must change something' });
export type MappingRuleChanges = z.input<typeof RuleChanges>;

const COLUMNS = 'id, kind, pattern, position, project_id, activity_type, enabled, created_at, updated_at';

function fromRow(row: Row): MappingRule {
  return {
    id: String(row.id),
    kind: row.kind as MappingRuleKind,
    pattern: String(row.pattern),
    position: Number(row.position),
    projectId: String(row.project_id),
    activityType: row.activity_type == null ? null : String(row.activity_type),
    enabled: Number(row.enabled) === 1,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

/** The pattern as stored, or VALIDATION when tracking could not use it. */
function checkedPattern(kind: MappingRuleKind, pattern: string): string {
  if (kind === 'jira') {
    const key = pattern.toUpperCase();
    if (!JIRA_KEY.test(key)) throw new RepositoryError('VALIDATION', 'Invalid rule: pattern must be a JIRA project key, such as ABC');
    return key;
  }
  if (!compileRulePattern(pattern)) {
    throw new RepositoryError('VALIDATION', `Invalid rule: pattern is not used (${rulePatternProblem(pattern)})`);
  }
  return pattern;
}

export class MappingRuleRepository {
  private readonly now: () => Date;

  constructor(private readonly db: SqliteDb, options: RepositoryOptions = {}) {
    this.now = options.now ?? (() => new Date());
  }

  /** Add a rule at the end of its kind. NOT_FOUND for a missing project, CONFLICT for a repeated pattern or id. */
  create(input: NewMappingRule): MappingRule {
    const rule = parseOrThrow(NewRule, input, 'rule');
    const pattern = checkedPattern(rule.kind, rule.pattern);
    this.requireProject(rule.projectId);
    const at = this.now().toISOString();
    guarded(() => this.db.transaction(tx => {
      const last = Number(tx.get('SELECT COALESCE(MAX(position), 0) AS n FROM mapping_rule WHERE kind = ?', [rule.kind])?.n);
      tx.run(`INSERT INTO mapping_rule (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [rule.id, rule.kind, pattern, last + 1, rule.projectId, rule.activityType ?? null, rule.enabled ? 1 : 0, at, at]);
    }));
    return this.get(rule.id);
  }

  find(id: string): MappingRule | null {
    const row = guarded(() => this.db.get(`SELECT ${COLUMNS} FROM mapping_rule WHERE id = ?`, [id]));
    return row ? fromRow(row) : null;
  }

  get(id: string): MappingRule {
    const rule = this.find(id);
    if (!rule) throw new RepositoryError('NOT_FOUND', 'Rule not found');
    return rule;
  }

  /** Rules in the order they are tried: by kind, then position. */
  list(kind?: MappingRuleKind): MappingRule[] {
    return guarded(() => (kind
      ? this.db.all(`SELECT ${COLUMNS} FROM mapping_rule WHERE kind = ? ORDER BY position`, [kind])
      : this.db.all(`SELECT ${COLUMNS} FROM mapping_rule ORDER BY kind, position`))).map(fromRow);
  }

  update(id: string, input: MappingRuleChanges): MappingRule {
    const changes = parseOrThrow(RuleChanges, input, 'rule');
    const rule = this.get(id);
    if (changes.projectId !== undefined) this.requireProject(changes.projectId);
    const next = {
      pattern: changes.pattern === undefined ? rule.pattern : checkedPattern(rule.kind, changes.pattern),
      projectId: changes.projectId ?? rule.projectId,
      activityType: changes.activityType === undefined ? rule.activityType : changes.activityType,
      enabled: changes.enabled ?? rule.enabled
    };
    guarded(() => this.db.run(
      'UPDATE mapping_rule SET pattern = ?, project_id = ?, activity_type = ?, enabled = ?, updated_at = ? WHERE id = ?',
      [next.pattern, next.projectId, next.activityType ?? null, next.enabled ? 1 : 0, this.now().toISOString(), id]));
    return this.get(id);
  }

  /** Move a rule to a position (1 = tried first) within its kind. */
  move(id: string, position: number): MappingRule {
    const rule = this.get(id);
    const ids = this.list(rule.kind).map(r => r.id).filter(other => other !== id);
    if (!Number.isInteger(position) || position < 1 || position > ids.length + 1) {
      throw new RepositoryError('VALIDATION', `Invalid position: must be 1 to ${ids.length + 1}`);
    }
    ids.splice(position - 1, 0, id);
    this.renumber(ids);
    return this.get(id);
  }

  /** Delete a rule; the rest of its kind close up. */
  delete(id: string): void {
    const rule = this.get(id);
    guarded(() => this.db.transaction(tx => {
      tx.run('DELETE FROM mapping_rule WHERE id = ?', [id]);
      this.renumber(this.list(rule.kind).map(r => r.id));
    }));
  }

  private renumber(ids: readonly string[]): void {
    const at = this.now().toISOString();
    guarded(() => this.db.transaction(tx => {
      // Positions are not unique, so the new order can be written in one pass
      tx.runMany('UPDATE mapping_rule SET position = ?, updated_at = ? WHERE id = ?', ids.map((ruleId, index) => [index + 1, at, ruleId]));
    }));
  }

  private requireProject(projectId: string): void {
    if (!guarded(() => this.db.get('SELECT 1 AS found FROM project WHERE id = ?', [projectId]))) {
      throw new RepositoryError('NOT_FOUND', 'Project not found');
    }
  }
}

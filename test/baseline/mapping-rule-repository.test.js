/**
 * LT3-102 (part 3): mapping rules. Rules are ordered within their kind, their patterns
 * are checked with the matcher tracking uses, and a project with rules is kept.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDatabase } = require('../../src/main/persistence/database');
const { ProjectRepository } = require('../../src/main/persistence/repositories/project-repository');
const { MappingRuleRepository } = require('../../src/main/persistence/repositories/mapping-rule-repository');

const NOW = '2026-11-28T09:00:00.000Z';
let dir;
let db;
let rules;
let projects;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lt3-102-m-'));
  ({ db } = await openDatabase(path.join(dir, 'lighttrack.db')));
  const options = { now: () => new Date(NOW) };
  projects = new ProjectRepository(db, options);
  rules = new MappingRuleRepository(db, options);
  projects.create({ id: 'p1', name: 'Client A' });
  projects.create({ id: 'p2', name: 'Client B' });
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

const order = kind => rules.list(kind).map(r => `${r.id}@${r.position}`);

describe('mapping rule repository', () => {
  test('mapping rule repository: new rules go to the end of their kind', () => {
    rules.create({ id: 'r1', kind: 'app', pattern: '*Outlook*', projectId: 'p1' });
    rules.create({ id: 'r2', kind: 'app', pattern: '/JIRA-\\d+/i', projectId: 'p2', activityType: 'Development' });
    rules.create({ id: 'r3', kind: 'jira', pattern: 'abc', projectId: 'p1' });

    expect(order('app')).toEqual(['r1@1', 'r2@2']);
    expect(rules.get('r3')).toEqual({
      id: 'r3', kind: 'jira', pattern: 'ABC', position: 1, projectId: 'p1', activityType: null,
      enabled: true, createdAt: NOW, updatedAt: NOW
    });
    expect(rules.list().map(r => r.id)).toEqual(['r1', 'r2', 'r3']);
  });

  test('mapping rule repository: refuses patterns tracking could not use', () => {
    for (const bad of [
      { kind: 'app', pattern: '   ' },
      { kind: 'app', pattern: '/(a+)+$/' },
      { kind: 'url', pattern: '/[unclosed/' },
      { kind: 'jira', pattern: 'ABC-12' },
      { kind: 'robot', pattern: 'x' }
    ]) {
      expect(errorOf(() => rules.create({ id: 'bad', projectId: 'p1', ...bad })).code).toBe('VALIDATION');
    }
    expect(rules.list()).toEqual([]);
  });

  test('mapping rule repository: a repeated pattern is a conflict, a missing project is not found', () => {
    rules.create({ id: 'r1', kind: 'app', pattern: 'Figma', projectId: 'p1' });
    expect(errorOf(() => rules.create({ id: 'r2', kind: 'app', pattern: 'Figma', projectId: 'p2' })).code).toBe('CONFLICT');
    expect(errorOf(() => rules.create({ id: 'r1', kind: 'url', pattern: 'figma.com', projectId: 'p2' })).code).toBe('CONFLICT');
    expect(errorOf(() => rules.create({ id: 'r3', kind: 'url', pattern: 'figma.com', projectId: 'nope' })).code).toBe('NOT_FOUND');
    rules.create({ id: 'r4', kind: 'url', pattern: 'Figma', projectId: 'p2' }); // the same text in another kind
  });

  test('mapping rule repository: moving a rule renumbers its kind', () => {
    for (const id of ['a', 'b', 'c', 'd']) rules.create({ id, kind: 'app', pattern: id.toUpperCase(), projectId: 'p1' });
    rules.create({ id: 'u', kind: 'url', pattern: 'u.example', projectId: 'p1' });

    rules.move('d', 1);
    expect(order('app')).toEqual(['d@1', 'a@2', 'b@3', 'c@4']);
    rules.move('d', 3);
    expect(order('app')).toEqual(['a@1', 'b@2', 'd@3', 'c@4']);
    expect(errorOf(() => rules.move('a', 5)).code).toBe('VALIDATION');
    expect(errorOf(() => rules.move('a', 0)).code).toBe('VALIDATION');
    expect(errorOf(() => rules.move('missing', 1)).code).toBe('NOT_FOUND');
    expect(order('url')).toEqual(['u@1']);
  });

  test('mapping rule repository: updates and deletes keep the order whole', () => {
    for (const id of ['a', 'b', 'c']) rules.create({ id, kind: 'meeting', pattern: `Standup ${id}`, projectId: 'p1' });

    expect(rules.update('b', { projectId: 'p2', enabled: false, activityType: 'Meeting' }))
      .toMatchObject({ projectId: 'p2', enabled: false, activityType: 'Meeting', position: 2 });
    expect(errorOf(() => rules.update('b', { pattern: '/(a+)+$/' })).code).toBe('VALIDATION');
    expect(errorOf(() => rules.update('b', { projectId: 'nope' })).code).toBe('NOT_FOUND');
    expect(errorOf(() => rules.update('b', {})).code).toBe('VALIDATION');

    rules.delete('a');
    expect(order('meeting')).toEqual(['b@1', 'c@2']);
    expect(errorOf(() => rules.delete('a')).code).toBe('NOT_FOUND');
  });

  test('mapping rule repository: a project with rules cannot be deleted', () => {
    rules.create({ id: 'r1', kind: 'app', pattern: 'Figma', projectId: 'p1' });
    expect(errorOf(() => projects.delete('p1')).code).toBe('CONFLICT');
    rules.delete('r1');
    projects.delete('p1');
    expect(projects.find('p1')).toBeNull();
  });
});

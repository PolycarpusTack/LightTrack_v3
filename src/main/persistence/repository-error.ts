/**
 * Domain errors for the repositories (LT3-102). Callers can tell apart:
 *
 * - VALIDATION: the input is wrong, or breaks a rule of the schema;
 * - CONFLICT: the change clashes with what is stored (a repeated key, or a record
 *   that is still referenced);
 * - NOT_FOUND: the record asked for does not exist;
 * - PERSISTENCE: the database itself failed.
 *
 * Messages name fields and tables, never stored values, so they are safe to log.
 */
export type RepositoryErrorCode = 'VALIDATION' | 'CONFLICT' | 'NOT_FOUND' | 'PERSISTENCE';

export class RepositoryError extends Error {
  constructor(readonly code: RepositoryErrorCode, message: string) {
    super(message);
    this.name = 'RepositoryError';
  }
}

/** Map an error thrown while using the database to a RepositoryError. */
export function toRepositoryError(error: unknown): RepositoryError {
  if (error instanceof RepositoryError) return error;
  const message = error instanceof Error ? error.message : String(error);
  if (/UNIQUE constraint failed|PRIMARY KEY constraint failed|FOREIGN KEY constraint failed/i.test(message)) {
    return new RepositoryError('CONFLICT', message);
  }
  if (/CHECK constraint failed|NOT NULL constraint failed/i.test(message)) {
    return new RepositoryError('VALIDATION', message);
  }
  return new RepositoryError('PERSISTENCE', message);
}

/** Run fn and turn anything it throws into a RepositoryError. */
export function guarded<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    throw toRepositoryError(error);
  }
}

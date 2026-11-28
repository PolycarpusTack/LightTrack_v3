/**
 * Shared input checks for the repositories (LT3-102). Failures become VALIDATION
 * errors that name the field, never the value.
 */
import { z } from 'zod';
import { RepositoryError } from '../repository-error';

/** A record id: v3 ids are strings and are kept on import. */
export const recordId = z.string().min(1).max(200);

/** An instant, stored as UTC ISO 8601 so that text order is time order. */
export const isoInstant = z.iso.datetime({ offset: true }).transform(value => new Date(value).toISOString());

/** A calendar day, YYYY-MM-DD, that exists. */
export const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD')
  // Zod runs this even when the pattern failed, so it must not throw on any text
  .refine(value => {
    const day = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value;
  }, 'must be a real day');

/** Zones already found valid: making a format to check one is slow. */
const knownZones = new Set<string>();

/** An IANA time zone that this runtime knows, such as Europe/Brussels. */
export const timeZone = z.string().min(1).max(64).refine(value => {
  if (knownZones.has(value)) return true;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    knownZones.add(value);
    return true;
  } catch {
    return false;
  }
}, 'must be an IANA time zone');

/** Parse input or throw VALIDATION naming the first bad field. */
export function parseOrThrow<S extends z.ZodType>(schema: S, input: unknown, what: string): z.output<S> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const field = issue.path.length ? issue.path.join('.') : what;
  throw new RepositoryError('VALIDATION', `Invalid ${what}: ${field} ${issue.message}`);
}

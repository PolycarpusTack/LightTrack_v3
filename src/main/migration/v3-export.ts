/**
 * A complete v3 export for migration (LT3-103).
 *
 * - Copies an allowlist of store sections: activities, projects, activity types, tags,
 *   rules of every kind, focus and break data, and settings. Anything not listed is left
 *   out, so a section added later is not exported by accident.
 * - Never exported: browser pairing tokens (stored as hashes), the protected calendar
 *   feed URL and the meetings fetched from it, and updater state. As a second guard, any
 *   value protected with Windows data protection ("dpapi:") is dropped wherever it is.
 *   The manifest names what was left out, never the value.
 * - The manifest has a count and a SHA-256 for every section, and one for all sections,
 *   so an import can reconcile what it read (LT3-104).
 * - Reads only the local store: no network, so it works while integrations are offline.
 */
import { createHash } from 'crypto';

export const EXPORT_FORMAT = 'lighttrack-v3-export';
const FORMAT_VERSION = 1;
const PROTECTED_PREFIX = 'dpapi:';

/** Sections exported, with the empty value used when the store has none. */
const SECTIONS: Record<string, () => unknown> = {
  activities: () => [],
  projects: () => [],
  activityTypes: () => [],
  customTags: () => [],
  projectMappings: () => ({}),
  urlProjectMappings: () => ({}),
  jiraProjectMappings: () => ({}),
  meetingMappings: () => ({}),
  salesforceCaseMappings: () => ({}),
  patternStrings: () => [],
  focusSessions: () => [],
  pomodoroSettings: () => ({}),
  breakReminders: () => ({}),
  settings: () => ({})
};

/** Store keys known to hold credentials or data from a protected feed. */
const NEVER_EXPORTED = ['browserExtension', 'calendarMeetings', 'calendarLastSync', 'updaterPreferences', 'skippedVersions'];
const PROTECTED_SETTINGS = ['calendarIcsUrlProtected', 'calendarIcsUrl'];

export interface StoreReader {
  get(key: string, fallback?: unknown): unknown;
}

export interface ManifestEntry {
  count: number;
  sha256: string;
}

export interface V3Export {
  format: typeof EXPORT_FORMAT;
  formatVersion: number;
  createdAt: string;
  appVersion: string;
  storeVersion: string | null;
  sections: Record<string, unknown>;
  manifest: {
    sections: Record<string, ManifestEntry>;
    sha256: string;
    excluded: string[];
  };
}

export interface ExportOptions {
  now?: () => Date;
  appVersion: string;
}

const sha256 = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function countOf(value: unknown): number {
  if (Array.isArray(value)) return value.length;
  if (value && typeof value === 'object') return Object.keys(value).length;
  return value == null ? 0 : 1;
}

/** A deep copy without protected values; the paths of dropped values go to `excluded`. */
function scrub(value: unknown, path: string, excluded: string[]): unknown {
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    value.forEach((item, index) => {
      if (typeof item === 'string' && item.startsWith(PROTECTED_PREFIX)) excluded.push(`${path}[${index}]`);
      else out.push(scrub(item, `${path}[${index}]`, excluded));
    });
    return out;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (typeof item === 'string' && item.startsWith(PROTECTED_PREFIX)) excluded.push(`${path}.${key}`);
      else out[key] = scrub(item, `${path}.${key}`, excluded);
    }
    return out;
  }
  return value;
}

export function buildV3Export(store: StoreReader, options: ExportOptions): V3Export {
  const now = options.now ?? (() => new Date());
  const excluded: string[] = [];
  for (const key of NEVER_EXPORTED) {
    if (store.get(key) !== undefined) excluded.push(key);
  }

  const sections: Record<string, unknown> = {};
  for (const [name, empty] of Object.entries(SECTIONS)) {
    let value = store.get(name);
    if (value === undefined || value === null) value = empty();
    if (name === 'settings' && value && typeof value === 'object') {
      const settings = { ...(value as Record<string, unknown>) };
      for (const key of PROTECTED_SETTINGS) {
        if (key in settings) {
          delete settings[key];
          excluded.push(`settings.${key}`);
        }
      }
      value = settings;
    }
    sections[name] = scrub(value, name, excluded);
  }

  const manifestSections: Record<string, ManifestEntry> = {};
  for (const [name, value] of Object.entries(sections)) {
    manifestSections[name] = { count: countOf(value), sha256: sha256(value) };
  }

  const storeVersion = store.get('version');
  return {
    format: EXPORT_FORMAT,
    formatVersion: FORMAT_VERSION,
    createdAt: now().toISOString(),
    appVersion: options.appVersion,
    storeVersion: typeof storeVersion === 'string' ? storeVersion : null,
    sections,
    manifest: { sections: manifestSections, sha256: sha256(sections), excluded }
  };
}

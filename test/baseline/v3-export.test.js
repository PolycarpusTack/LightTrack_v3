/**
 * LT3-103: a complete v3 export for migration. The export copies the sections the
 * migration needs, never credentials or keys, and carries a manifest with a count and
 * a SHA-256 for every section. It reads only the local store, so it works offline.
 */
const crypto = require('crypto');
const { buildV3Export, EXPORT_FORMAT } = require('../../src/main/migration/v3-export');

const NOW = new Date('2026-11-28T09:00:00.000Z');
const PAIRED_HASH = 'a'.repeat(64);
const FEED = 'dpapi:ZmVlZC11cmwtc2FtcGxl';

function fakeStore(data) {
  return { get: (key, fallback) => (key in data ? data[key] : fallback) };
}

const data = () => ({
  version: '3.0.0',
  activities: [
    { id: 1, app: 'Code', title: 'design.md', project: 'Client A', startTime: '2026-11-27T08:00:00Z', duration: 3600 },
    { id: 2, app: 'Outlook', title: 'Inbox', project: 'General', startTime: '2026-11-27T09:00:00Z', duration: 600 }
  ],
  projects: [{ id: 'general', name: 'General', sapCode: '', costCenter: '', wbsElement: '', isSystem: true }],
  activityTypes: [{ id: 'development', name: 'Development', isSystem: true }],
  customTags: ['development', 'meeting'],
  projectMappings: { Figma: 'Client A' },
  urlProjectMappings: { 'figma.com': 'Client A' },
  jiraProjectMappings: { ABC: 'Client A' },
  meetingMappings: { Standup: 'General' },
  salesforceCaseMappings: { '00012345': 'Client A' },
  patternStrings: ['*Figma*'],
  focusSessions: [{ start: '2026-11-27T08:00:00Z', end: '2026-11-27T09:00:00Z' }],
  pomodoroSettings: { work: 25 },
  breakReminders: { enabled: false },
  settings: { idleThreshold: 300, employeeId: 'E1', calendarIcsUrlProtected: FEED, calendarIcsUrl: 'https://cal.example/feed/private' },
  browserExtension: { pairedTokens: [{ hash: PAIRED_HASH, origin: 'chrome-extension://abc' }] },
  calendarMeetings: [{ subject: 'Private meeting' }],
  calendarLastSync: '2026-11-27T07:00:00Z',
  updaterPreferences: { channel: 'stable' },
  skippedVersions: ['3.0.1']
});

const sha256 = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');

describe('v3 export', () => {
  test('v3 export: includes what the migration needs, with the store version', () => {
    const bundle = buildV3Export(fakeStore(data()), { now: () => NOW, appVersion: '3.0.0' });
    expect(bundle.format).toBe(EXPORT_FORMAT);
    expect(bundle).toMatchObject({ formatVersion: 1, createdAt: NOW.toISOString(), appVersion: '3.0.0', storeVersion: '3.0.0' });
    expect(Object.keys(bundle.sections).sort()).toEqual([
      'activities', 'activityTypes', 'breakReminders', 'customTags', 'focusSessions', 'jiraProjectMappings',
      'meetingMappings', 'patternStrings', 'pomodoroSettings', 'projectMappings', 'projects',
      'salesforceCaseMappings', 'settings', 'urlProjectMappings'
    ]);
    expect(bundle.sections.activities).toEqual(data().activities);
    expect(bundle.sections.settings).toEqual({ idleThreshold: 300, employeeId: 'E1' });
  });

  test('v3 export: never includes tokens, keys or protected values', () => {
    const store = data();
    store.settings.someFutureSetting = 'dpapi:c2VjcmV0LXZhbHVl';
    store.projectMappings.nested = { value: 'dpapi:bmVzdGVk' };
    const bundle = buildV3Export(fakeStore(store), { now: () => NOW, appVersion: '3.0.0' });
    const text = JSON.stringify(bundle);
    for (const leak of [PAIRED_HASH, 'dpapi:', 'cal.example', 'Private meeting', 'pairedTokens']) {
      expect(text).not.toContain(leak);
    }
    // Only the place a value was dropped is recorded, never the value
    expect(bundle.manifest.excluded).toEqual(expect.arrayContaining([
      'browserExtension', 'calendarMeetings', 'settings.calendarIcsUrlProtected', 'settings.calendarIcsUrl',
      'settings.someFutureSetting', 'projectMappings.nested.value'
    ]));
  });

  test('v3 export: the manifest has a count and a hash for every section', () => {
    const bundle = buildV3Export(fakeStore(data()), { now: () => NOW, appVersion: '3.0.0' });
    for (const [name, section] of Object.entries(bundle.sections)) {
      const entry = bundle.manifest.sections[name];
      const expected = Array.isArray(section) ? section.length : Object.keys(section).length;
      expect(entry).toEqual({ count: expected, sha256: sha256(section) });
    }
    expect(bundle.manifest.sections.activities.count).toBe(2);
    expect(bundle.manifest.sha256).toBe(sha256(bundle.sections));
  });

  test('v3 export: an empty or partial store still exports, with zero counts', () => {
    const bundle = buildV3Export(fakeStore({ activities: [] }), { now: () => NOW, appVersion: '3.0.0' });
    expect(bundle.manifest.sections.activities).toEqual({ count: 0, sha256: sha256([]) });
    expect(bundle.sections.projects).toEqual([]);
    expect(bundle.sections.settings).toEqual({});
    expect(bundle.storeVersion).toBeNull();
  });

  test('v3 export: the store data is not changed', () => {
    const store = data();
    const before = JSON.stringify(store);
    buildV3Export(fakeStore(store), { now: () => NOW, appVersion: '3.0.0' });
    expect(JSON.stringify(store)).toBe(before);
  });
});

# LightTrack manual

LightTrack 3.0.0 for Windows 11 (x64). Part 1 is for people who use the app; Part 2 is for people who work on it. Everything here was checked against the code on 2026-11-28. When the code changes, change this file in the same pull request; `test/baseline/manual-references.test.js` fails if it names a file, npm script, shortcut or variable that does not exist.

Other references:

- `docs/API_DOCUMENTATION.md`: every window method and IPC channel, generated from the contract.
- `CONTRIBUTING.md`: the local checks, adding an IPC channel, changing the database schema.
- `docs/handover/STATUS.md`: what is done, in review and next.
- `docs/adr/`: the architecture decisions.

---

# Part 1: Using LightTrack

## What it does

LightTrack records which window you are working in and books the time to a project. Your rules decide the project. It recognises JIRA keys, Salesforce cases and Outlook or Teams meetings, and writes a CSV timesheet for SAP ByDesign. Your data stays on this computer.

It does not take screenshots, read keystrokes or score productivity.

## Installing

Run `LightTrack Setup 3.0.0.exe`. The installer asks for a folder and adds desktop and Start menu shortcuts. The build is not code-signed yet, so Windows SmartScreen may warn before it runs.

LightTrack opens its window when it starts. Only one copy runs at a time; starting it again brings the running copy's window to the front, also when it is hidden in the tray.

Uninstalling keeps your data. To remove it too, delete `%APPDATA%\LightTrack` after uninstalling.

## The window

The rail on the left switches between six views: **Timer**, **Timeline**, **Analytics**, **Projects**, **SAP export** and, at the bottom, **Settings**. The top bar has **Export data**, the floating timer and **Help**.

### Timer

- **Start** and **Stop** turn tracking on and off. `Ctrl+Shift+T` does the same from any view.
- The timer shows the time on the current activity, and "Paused" while you are away.
- **Sampling** shows how often the active window is checked. It starts at 5 seconds and slows to at most 60 seconds while nothing changes; any change of app, title or project brings it back to 5. There is no setting for it.
- **Add manual** (`Ctrl+Shift+N`) adds an entry by hand. **Mark break** (`Ctrl+Shift+B`, while tracking) records a break, which is not billable.
- The cards show today's time, the billable share, context switches and projects. **Upcoming meetings** lists today's remaining calendar meetings, up to four.
- The feed lists today's activities. Click a row or **Edit** to change it; each row also has **Tags** and **Delete**.

The floating timer (`Ctrl+Shift+F`, or the timer icon in the top bar) is a small panel inside the window that shows the session time and project. Drag it where you like.

### Timeline

One day at a time. The arrows or `←` and `→` move a day, **Today** or `Home` returns to today.

- **Tracked**, **Gaps**, **Billable** and **Projects** summarise the day. Gaps are untracked time between your work day start and end (Settings > Schedule).
- The day overview is a bar across the work day: billable, non-billable and break segments, hour markers and, for today, the current time. Click a segment to edit it.
- Each row has **Edit**, **Tags** and **Delete**. **Select** several rows on the same project and day, then **Merge**: the earliest entry is kept, running from the earliest start to the latest end, with the durations added up and the tags and tickets combined.
- Filter to billable only, or group by project. **+ Add entry** adds a manual entry.

The edit dialog changes the project, description, date, start and end time and billable status, and shows which rule matched.

### Analytics

Choose **This week**, **This month**, **This year**, **All time** or **Custom**; `←` and `→` step through these. Filter by **All**, **Billable**, **Non-billable** or **Meetings**. The view shows total time, the average per tracked day, the top project, focus time, billable hours, goals, daily activity, the project breakdown and productivity by hour. **Compare** adds the previous period; **Export CSV** saves the range.

Weeks start on the day set in Settings > Schedule.

### Projects

This is where rules live; see [Rules](#rules). **All projects** lists every project with its time; **+ New project** adds one.

### SAP export

1. Enter your **Employee ID** (up to 50 characters) and choose **Save** to keep it.
2. Choose **This week**, **Last week**, **This month** or **Last month**. Weeks run Monday to Sunday here, whatever the Settings say.
3. Check the preview. You can edit each row's description (up to 500 characters).
4. Choose **Export to CSV** and pick where to save. The suggested name is `lighttrack-sap-export-YYYY-MM-DD.csv` in Documents.

The file has one row per day and project, with these columns: Employee ID, Date, Project, Activity Type, Hours (decimal, two places), SAP Code, Cost Center, WBS Element, Work Description, Billable. The description defaults to "project - activity type", followed by the JIRA keys. Window titles are never exported.

The history below the preview lists the last 20 exports.

## How tracking works

While tracking is on, LightTrack reads the title of the window in front and the name of its program. It does not read web addresses from the desktop; only the browser extension supplies those.

Samples become activities:

- A change of program, or of Salesforce case, always starts a new activity.
- In its first 2 minutes, an activity takes every sample on the same project, whatever the title.
- After that, samples on the same project join according to **Consolidation mode**:
  - **Smart**, the default: when both titles carry tickets, they join if they share one. Otherwise they join if they share two tags, or if the titles are equal once a trailing counter such as `(2)` or a trailing time is removed.
  - **Strict**: the same title.
  - **Relaxed**: any title.
- With **Consolidate similar activities** off, only the same title joins (after the first 2 minutes).
- When a new activity starts, LightTrack continues today's earlier activity with the same program, project and case if there is one. In practice you get one entry per program and project per day.
- Activities shorter than **Shortest tracked activity saved** (default 60 seconds) are not kept.
- An activity whose title or program name contains break, lunch, personal, YouTube, Netflix or Spotify is marked not billable.

When the computer sleeps or locks, the current activity is saved and counting stops; it starts again when you come back, without asking. A gap of more than 5 minutes between two samples, for example after the app froze, counts as one sampling interval only. Activities are split at midnight.

### When you are away

After **Idle after** seconds without keyboard or mouse input (default 180), tracking pauses and the timer shows "Paused". The current activity is saved with the time up to the pause.

When you come back, LightTrack asks about the absence if it lasted at least 5 whole minutes, counted from your last input. The dialog "You were away" offers:

- **Count as work**: the rest of the absence is added to the activity that was paused.
- **Leave out** (or `Escape`): the absence is recorded on the activity but not counted.

Shorter absences are not asked about and are left out. The pause only starts once the idle threshold is reached, so the minutes between your last input and the pause are counted whatever you answer; **Count as work** adds the time after them, so nothing is counted twice.

### Focus

A focus session is time on one project. Each sample taken in a chat or social program on another project (a program name containing Slack, Discord, Teams, WhatsApp, Telegram, Facebook or Twitter) counts as a distraction; anything else on another project ends the session. A website in the browser does not count, as only the program name is checked. Sessions of 5 minutes or more are kept for 30 days. The score starts at 100, loses 10 per distraction and gains 10 for a session over an hour.

## Rules

Rules put activities on a project. They are tried in this order, and the first one that matches wins:

1. **Salesforce case**: a case you assigned to a project.
2. **Meeting rules**: the subject of an Outlook or Teams meeting.
3. **JIRA rules**: the project key, for example `PROJ` for PROJ-123.
4. **URL rules**: the page address, which only the browser extension supplies.
5. **App rules**: the program name and window title.

When no rule matches, LightTrack guesses: "Meetings" for meeting-like titles and meeting apps, or the project folder shown in an editor's title (Visual Studio Code, IntelliJ and similar). When it cannot guess, it uses the **Default project** (Settings > Schedule > Defaults), which is "General" unless you change it.

Each rule sets the project and, optionally, the activity type, SAP code, cost center and WBS element.

### Patterns

- Plain text matches anywhere, ignoring case: `Visual Studio`.
- `*` stands for any characters: `*Outlook*`.
- `/.../flags` is a regular expression: `/JIRA-\d+/i`. Without the `i` flag it matches the text as written or in lower case; with `i`, in any case. One that could be very slow is refused.

**Test** checks a pattern against sample text the same way tracking does. In a rule form, `Enter` adds or updates and `Escape` cancels.

### Salesforce cases

On Salesforce pages, LightTrack finds the case number in the window title (for example "00012345 | Case | …"), and tags the activity `salesforce`. A case with no project shows "Case X · no client".

When you edit such an activity, **Always book Salesforce case X to this project** is ticked. Saving books the case's existing entries and later ones to that project, and says how many entries moved. **Forget** in the case list removes the assignment; entries already booked keep their project.

### The browser extension and rules

Pages reported by the extension add their JIRA keys and GitHub issue numbers to the current activity. They change the project in three cases:

- a JIRA issue page whose project has a JIRA rule;
- a GitHub issue or pull request page whose `owner/repo` contains a URL rule's text (plain text only, not a pattern);
- any page that gives a project (from a rule, a guess or the default project) while the activity is on "General" or has none.

## Settings

| Group | Setting | Default |
|---|---|---|
| Tracking | Launch at system startup | Off |
| Tracking | Start tracking automatically | Off |
| Tracking | When I close the window: "Minimize to system tray" or "Close the application" | Minimize to system tray |
| Tracking | Minimize to tray instead of taskbar | On |
| Tracking | Consolidate similar activities, and Consolidation mode | On, Smart |
| Tracking | Idle after (seconds, 30 to 1800) | 180 |
| Tracking | Shortest tracked activity saved (seconds, 10 to 600) | 60 |
| Schedule | Start time and End time (end after start) | 09:00 and 18:00 |
| Schedule | Week starts on: Sunday, Monday or Saturday | Monday |
| Schedule | Deep work target (hours), Breaks target (count) | 4 and 4 |
| Schedule | Default project (Defaults) | General |
| Notifications | Enable break reminders, Remind every (minutes) | Off, 60 |
| Customization | Appearance: Light or Dark | Light |

An install that predates the 180-second default keeps the idle threshold it has stored.

The break reminder works while tracking: after the set number of minutes it shows "Time for a break!" in the window, and as a Windows notification if allowed.

**Customization** also manages tags, projects (with SAP code, cost center and WBS element) and activity types. The projects "General" and "Internal IT" cannot be deleted or renamed, though their SAP fields can be changed; the built-in activity types cannot be deleted.

### Calendar

1. In Outlook, publish your calendar and copy the ICS link (**How to get your calendar URL** explains it).
2. Paste it in **Calendar ICS URL**. Only `https:` and `webcal:` links are accepted; links to this computer or a private network address are refused.
3. Choose **Sync now**. LightTrack then syncs at start-up and every 30 minutes.

Meetings from 7 days ago to 14 days ahead are kept, with repeating meetings expanded. They are shown on the Timer view only; they do not become time entries. **Remove** deletes the link and its meetings.

The link is stored encrypted and is never written to the log.

### Data

- **Export CSV**: all activities. Columns: Date, Start Time, End Time, Duration (min), App, Title, Project, Billable. Cells that a spreadsheet would run as a formula are written as text.
- **Clear old data (30+ days)**: permanently deletes activities that started more than 30 days ago, after showing how many. Nothing else is deleted.
- **Create backup**: saves a JSON file, by default `lighttrack-backup-YYYY-MM-DD.json` in Documents. It holds your activities, projects, activity types, tags you added, all rules, Salesforce cases, focus sessions, Pomodoro and break settings, and settings, plus a manifest with a count and a SHA-256 checksum for each part. It never holds extension pairings, the calendar link or the meetings fetched from it, or update preferences; the manifest lists what was left out by name. It needs no network. The status line shows how many activities, projects and tags were saved. Restoring is not available yet.
- **Disconnect all extensions**: unpairs every browser extension.

## Browser extension

The extension for Chrome and Edge tells LightTrack which page you are on, so URL rules and JIRA keys in pages work. It is not in a web store and is not installed with the app:

1. Open `chrome://extensions` or `edge://extensions` and turn on developer mode.
2. Choose **Load unpacked** and select the `browser-extension` folder of the LightTrack source.
3. Open the extension's popup and choose **Pair**. LightTrack shows a 6-digit code; type it in the popup and confirm. The code works once, for 2 minutes. **Deny** in LightTrack's dialog cancels.

The popup shows "Connected to LightTrack", "LightTrack found - not paired" or "Not connected". It talks to LightTrack at `127.0.0.1`, port 41417, and nothing else.

What it sends: the address and title of the active tab when you switch tabs, a page finishes loading or the browser gets focus, and every 30 seconds while a tab is active. On JIRA, GitHub, GitLab and Azure DevOps pages it also reads the issue key or number; only JIRA keys and GitHub issue and pull request numbers are passed on. LightTrack uses these to set tickets and projects and does not store the addresses or titles.

## The tray

Left-click the tray icon to show or hide the window. The right-click menu has **Show LightTrack**, **Start Tracking** or **Stop Tracking**, today's total, **Settings** and **Quit**.

With the defaults, closing or minimising the window hides it to the tray and LightTrack keeps running. **Minimize to tray instead of taskbar** decides where a minimised window goes, also when closing is set to "Close the application"; with closing set to "Minimize to system tray" and that box off, closing minimises to the taskbar.

## Keyboard shortcuts

These work inside the window, not while you type in a field. LightTrack has no system-wide shortcuts.

| Shortcut | Action |
|---|---|
| `Ctrl+Shift+T` | Start or stop tracking |
| `Ctrl+Shift+F` | Show or hide the floating timer |
| `Ctrl+Shift+B` | Mark a break (Timer view, while tracking) |
| `Ctrl+Shift+N` | Add a manual entry (Timer view) |
| `←` / `→`, `Home` | Previous day, next day, today (Timeline view) |
| `←` / `→` | Previous or next date range (Analytics view) |
| `Enter` / `Escape` | Add or cancel in a rule form (Projects view) |
| `Escape` | Close a dialog |

## Your data and privacy

- Everything is stored in `%APPDATA%\LightTrack` on this computer: `config.json` holds activities, settings and rules, and `.keyref` holds its key. In an installed build `config.json` is encrypted with a key that Windows protects for your account (DPAPI). If Windows cannot unlock the key, LightTrack says "LightTrack cannot open its data" and stops rather than starting empty.
- The log is `%APPDATA%\LightTrack\logs\main.log`. It never contains window titles, page addresses, the calendar link or pairing codes.
- The only outbound connection is the calendar link you set up. Automatic updates are switched off in this version, there is no telemetry, and the extension connection stays on this computer. Links in Help open in your browser when you click them.

## Troubleshooting

| Problem | What to try |
|---|---|
| Tracking does not start | Restart LightTrack; check that security software is not blocking it. |
| The wrong project | Add a rule and use **Test** against the window title. A Salesforce case assignment comes before every other rule. |
| No "You were away" question | The absence was shorter than 5 minutes; it was left out. |
| Calendar not syncing | Check that the link starts with `https:` or `webcal:` and choose **Sync now**. |
| Extension shows "Not connected" | Make sure LightTrack is running, check that port 41417 is not blocked, and pair again. |
| "LightTrack cannot open its data" | Windows could not unlock the key in `.keyref`, for example after a profile restore on another computer. Do not delete `config.json`; keep a copy and report it. |

## Known problems

None known. Report anything that looks wrong, with the time it happened; the log helps.

---

# Part 2: Working on LightTrack

## Set-up

Windows, Node.js 22 and npm 10 or newer (`.nvmrc`, `engines` in `package.json`). Then:

```powershell
npm ci
npm run dev        # build, then run with NODE_ENV=development
```

`npm start` does the same without development mode. A development run keeps its data unencrypted, logs at debug level, mirrors the window's console to the log and registers `Ctrl+Y` for DevTools.

The checks CI runs, in order (`.github/workflows/ci.yml`):

```powershell
npm run lint
npm run test:ci
npm run security:audit
npm run build
npm run electron:build:win
npm run test:app
```

Also run `npm run typecheck`; the build runs the same type checks.

## Layout

| Path | What it holds |
|---|---|
| `src/main` | The main process: start-up (`src/main/index.js`), tracking (`src/main/core`), IPC (`src/main/ipc`), exports, calendar and extension integrations, persistence |
| `src/preload/index.ts` | `window.lightTrackAPI`, the only bridge between window and main |
| `src/renderer` | The window: `index.html`, classic scripts in `src/renderer/js`, the TypeScript bundle in `src/renderer/ts`, styles and fonts |
| `src/shared` | Code used on both sides: constants, CSV cells, rule patterns, IPC errors |
| `browser-extension` | The Chrome and Edge extension (Manifest V3) |
| `scripts` | Build, audit and helper scripts |
| `test/baseline` | Jest tests (`npm run test:ci`) |
| `test/app` | Playwright tests against the packaged app (`npm run test:app`) |
| `docs` | This manual, the IPC reference, ADRs, the handover status and design files |

## Building and packaging

`npm run build` runs `scripts/build.js`:

1. Deletes `out/`.
2. Compiles `src/main` and `src/shared` with `tsconfig.main.json` (JavaScript and TypeScript side by side) into `out/`.
3. Type-checks the preload (`tsconfig.preload.json`) and the renderer TypeScript (`tsconfig.renderer.json`).
4. Bundles the preload with esbuild into `out/preload.js`; a sandboxed preload cannot load other files.
5. Copies `src/renderer` to `out/renderer`, leaving out the TypeScript.
6. Bundles `src/renderer/ts/index.ts` into `out/renderer/js/bundle.js`.

Type errors fail the build. `npm run build:prod` turns off esbuild source maps and minifies the renderer bundle. The app's entry point is `out/main/index.js`; it never runs from `src/`.

`npm run electron:build:win` makes a production build and packages it with electron-builder: an NSIS installer in `dist/` and the unpacked app in `dist/win-unpacked`. The package contains `out/`, `assets/` and the production dependencies (with unused `sql.js` and `koffi` builds left out), so the browser extension is not in it. The installer is not signed.

`npm run release` runs `test:ci` and `lint:ci` first (the `prerelease` script), then the same packaging. `.github/workflows/cd.yml` builds on a published GitHub release and attaches the installer to it.

## Start-up

`src/main/index.js`, in order:

1. `applyHarnessMode` (from `src/main/harness-mode.js`) runs before anything reads the user data path.
2. `app.requestSingleInstanceLock()`; a second copy exits at once, and the running copy shows its window (`revealWindow`).
3. `LightTrackApp.init()`: the logger, then `StorageManager` (which stops the app with an error box if the store key cannot be unlocked), `UpgradeManager.checkAndMigrate()`, `CalendarSyncService`, the auto-updater (disabled), `WindowManager`, `ActivityTracker` with the sleep and lock hooks, the extension pairing and server, `TrayManager`, the IPC registry with every handler, and auto-start tracking.
4. Main refuses to start if a contract channel has no handler.

`before-quit` saves the current activity once, through `runOnce` in `src/main/core/app-lifecycle.js`, and always exits, also when the cleanup fails.

## Process boundaries

- The window runs with `contextIsolation`, `sandbox` and `webSecurity` on and `nodeIntegration` off (`src/main/core/window-manager.js`).
- The content security policy in `src/renderer/index.html` allows only the app's own files; the window cannot make network requests.
- `isAllowedNavigation` allows only the app's own `index.html`; new windows are always refused, and `shell:open-external` opens only http and https links.
- The preload exposes named methods only, each bound to one channel. There is no generic `invoke`.

## IPC

Every channel is declared in `src/main/ipc/contract.ts` with a Zod schema for its arguments and its result, and a one-line description. `IpcRegistry` (`src/main/ipc/registry.ts`) checks both directions:

- a request that does not match fails with `[INVALID_REQUEST]`;
- a reply that does not match fails with `[INVALID_RESPONSE]`;
- an unexpected error becomes `[INTERNAL]`.

Errors travel as `[CODE] message` (`src/shared/ipc/errors.ts`). The preload decodes them and shows a fixed message, except where a method passes main's own message through.

Handlers are grouped by subject in `src/main/ipc/handlers`; a few small ones are registered in `src/main/index.js`. The full list is in `docs/API_DOCUMENTATION.md`. To add a channel, follow `CONTRIBUTING.md`.

Never loosen a schema to `z.any()` or `z.unknown()` to make a reply pass.

## Data

**Today all data is in electron-store.** `LightweightStorage` (`src/main/core/lightweight-storage.js`), extended by `StorageManager`, keeps one `config.json` in the user data folder, with an in-memory copy of the activities.

- **Encryption:** packaged builds, or `NODE_ENV=production`, encrypt the file. The key is 32 random bytes, protected with Electron `safeStorage` (DPAPI) in `.keyref` (`src/main/core/storage-key.js`). Start-up fails closed if the key cannot be unlocked.
- **Calendar link:** stored separately with DPAPI (`src/main/core/protected-value.js`).
- **Extension tokens:** stored as SHA-256 hashes only.

**The SQLite layer is built but not yet used.** It lives in `src/main/persistence`:

- sql.js, with the schema and migrations in `src/main/persistence/schema.ts`;
- files saved atomically and encrypted with AES-256-GCM (`src/main/persistence/file-crypto.ts`);
- a backup copy before each migration.

Only tests open it so far. The repositories are in `src/main/persistence/repositories`; see ADR 0004 and ADR 0005 in `docs/adr`.

Moving v3 data in (`src/main/migration`):

- `v3-export.ts` builds the export that **Create backup** saves: a fixed list of store sections and a manifest with a count and SHA-256 per section. Pairings, the calendar link and anything protected with `dpapi:` are left out.
- `v3-import.ts` checks an export against its manifest, then imports activities as raw evidence (source `import`, v3 id kept, other v3 fields in `details`), projects with one SAP code version from the earliest activity day, and rules in their v3 order. A rule naming a missing project creates it. Running it again adds nothing. Invalid records are reported by id and reason.
- `migrateV3Store` saves the database only when the import is verified and passes the integrity check, and only reads the store. The app does not call it yet.

Backup and restore of the database (`src/main/persistence/backup.ts`; the app does not call these yet):

- `backupDatabase(db, file)` writes a snapshot, encrypted like the database, and `<file>.manifest.json` with the schema version, the row count per table and the file's SHA-256. It is refused inside a transaction.
- `restoreDatabase(active, file, { key })` refuses a backup that has no manifest, no longer matches it, comes from a newer schema, cannot be decrypted with the key, or fails the integrity or reference check. It migrates an older backup on a copy, keeps the current file as `<active>.pre-restore.bak`, and only then puts the copy in place. Until that last step the current database is unchanged, and the backup is never changed.

Recovering by hand, with LightTrack closed:

1. If a restore went wrong, `<active>.pre-restore.bak` is the database as it was before the restore. Copy it over `lighttrack.db`.
2. If a migration went wrong, `lighttrack.db.pre-v<N>.bak` is the database before migration N. Copy it over `lighttrack.db` and use the version of LightTrack that wrote it.
3. Leftover `*.tmp-*` or `*.restore-check-*` files next to the database are unfinished writes and can be deleted.
4. The files are encrypted with this Windows account's key; they cannot be opened on another account or computer.

Repository rules:

- Input is checked with Zod before any SQL runs (`src/main/persistence/repositories/validation.ts`).
- Every failure is a `RepositoryError` (`src/main/persistence/repository-error.ts`) with the code `VALIDATION`, `CONFLICT`, `NOT_FOUND` or `PERSISTENCE`. Messages name fields, never stored values.
- Work that changes several records runs in `db.transaction`. Inside another transaction it becomes a savepoint, so an inner failure undoes only its own work.
- Repositories change the database in memory; whoever opened it calls `save()`.
- Raw activity is never changed in place. A correction is a revision, and reads apply the revisions in order; `original()` returns the record as stored.

`UpgradeManager` (`src/main/core/upgrade-manager.js`) compares the running version with the one stored in `.version`. A fresh install gets the default settings; a stored value is never overwritten. Do not rewrite users' stored activities in bulk.

## The window code

`src/renderer/index.html` loads, in order:

1. `js/theme.js`;
2. the TypeScript bundle, which publishes `window.LightTrack.Utils`, `RulePattern` and `Csv` (`src/renderer/ts/index.ts`);
3. the classic scripts in `src/renderer/js/modules`;
4. `js/app.js`.

New code goes in TypeScript. A migrated module replaces the old one instead of living beside it.

The theme and the SAP export history live in the window's `localStorage`, not in `config.json`.

## Logging

`src/main/logger.js` wraps electron-log: `info` to the file, `debug` to the console in development. The file is `logs/main.log` in the user data folder.

Never log window titles, page addresses, tokens, pairing codes or the calendar link:

- `maskUrl` keeps only the scheme and host of a link;
- navigation is logged by scheme only;
- the extension server logs only error codes.

## Tests

- `npm run test:ci` runs Jest with `jest.baseline.config.js` on `test/baseline`, in the `node` environment, with ts-jest for TypeScript. `npm run test:watch` and `npm run test:coverage` use the same config.
  - Tests that depend on the time zone set it in a docblock, for example `test/baseline/tz-new-york-environment.js`.
- `npm run test:app` runs Playwright (`playwright.config.js`, one worker, 120-second timeout) on `test/app/packaged-app.spec.js`.
  - It starts `dist/win-unpacked/LightTrack.exe`, or the path in `LIGHTTRACK_EXE`, with `LIGHTTRACK_HARNESS=1` and a temporary `LIGHTTRACK_USER_DATA` folder.
  - Harness mode keeps the extension server, calendar sync and auto-start tracking off.
  - A failed test leaves `window.png`, `window.html` and `window.txt` under `test-results/app`; CI uploads that folder.
  - Package first: `npm run electron:build:win`.
- Doc checks:
  - `test/baseline/ipc-reference.test.js` keeps `docs/API_DOCUMENTATION.md` in step with the contract. Regenerate it with `UPDATE_IPC_REFERENCE=1 npx jest --config jest.baseline.config.js -t "ipc reference"`.
  - `test/baseline/manual-references.test.js` checks the references in this manual and in `README.md`: files, links, npm scripts, shortcuts and variables.

Never move a failing test aside; fix it or the code. Test data must be made up: no customer names, real issue keys, credentials or real window titles.

## Environment variables

| Variable | Effect |
|---|---|
| `NODE_ENV=development` | Set by `npm run dev`: unencrypted store, debug console logging, `Ctrl+Y` DevTools |
| `NODE_ENV=production` | Encrypts the store when unpackaged; `scripts/build.js` makes a production build |
| `LIGHTTRACK_HARNESS=1` | Harness mode, for `test:app` |
| `LIGHTTRACK_USER_DATA` | With harness mode: an absolute path used as the user data folder (the app exits if it is missing or relative) |
| `LIGHTTRACK_EXE` | The executable `test:app` starts |
| `UPDATE_IPC_REFERENCE=1` | Rewrites `docs/API_DOCUMENTATION.md` from the test |

Nothing loads a `.env` file; of the variables in `.env.example`, only `NODE_ENV` is read, and only from the environment.

## Scripts

| Script | Purpose |
|---|---|
| `scripts/build.js` | The build described above |
| `scripts/with-env.js` | Sets `NAME=value` variables and runs a command, in any shell |
| `scripts/audit.js` | `npm run security:audit`: fails on a moderate or worse advisory unless `docs/security/dependency-exceptions.json` lists it and the exception has not expired |
| `scripts/bench-sqljs.js` | The sql.js benchmark; run `npm run build` first |
| `scripts/update-manifest.js` | Writes an update manifest; unused while updates are off |

## Updates

`src/main/update-policy.js` sets `UPDATES_ENABLED = false`, so the app never checks for updates and the updater channels answer "disabled". They stay off until releases are signed and served from a feed the project controls (LT3-603).

## Rules for changes

- One pull request per item, with a test that fails first. Lint, typecheck, `test:ci`, `security:audit`, the build and `test:app` must stay green.
- Update `docs/handover/STATUS.md` in the pull request, and this manual when behaviour changes.
- No screenshots, OCR, keylogging or productivity scoring.

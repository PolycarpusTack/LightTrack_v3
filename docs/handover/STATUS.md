# LightTrack v3: status and pickup

**Last updated:** 2026-11-28
**`main`:** `10ca724`, CI green. Open: the README PR, which carries this status.
**Next step:** LT3-102 (#13), once the README PR is merged. The problems found while writing the manual are fixed (#98 to #102). Branch from `main`.

## Where we are

The owner reported on 2026-11-26 that tracking runs but no records appear. A functional audit found the cause and a set of other defects. `docs/handover/stabilisation-backlog.md` fixes them in order: three epics, 30 stories, one PR each (Epic C added on 2026-11-27 from an outside code review), approved by the owner and checked by an independent validation pass. The backlog sits in front of Increment B; LT3-102 (#13) follows it.

**Done: the stabilisation backlog, Epics A, B (B-5 dropped) and C, with their retrospectives. Now: the Epic C follow-ups, then LT3-102 (#13).**

The first-release workflow (approval, booking lines, CSV hand-off, RDP) is still not built; see plan section 16 and `docs/design/first-release/REVIEW.md`.

**Installer:** `dist/LightTrack Setup 3.0.0.exe`, built on 2026-11-28 from `main` at `e519f85` (all of Epics A to C). The harness on its `win-unpacked` passed 25 of 26; the failure was the timeout after `page.reload()` noted under "Next", not reproduced in ten more runs. Unsigned, so SmartScreen warns on first run ("More info" > "Run anyway"). Data lives in `%APPDATA%\LightTrack` and survives reinstalls. Rebuild with `npm run electron:build:win` on `main`, and do not switch branches while it builds.

## Merged on 2026-11-27

- **#64 A-4** editing keeps duration and title. The edit dialog sends only the fields that changed and never the title; main replaces the duration with end minus start only when a time moves, and refuses edits to the activity being tracked. A time change on a tracked activity asks for confirmation first. The dialog shows the local date.
- **#63** status after A-1 to A-3.
- **#65 A-5** an activity is filed on the local day it started. Manual entries had no `date`, so the day filter used the save time and filed an entry for yesterday under today. Main now sets `date` from the local start on save and when the start moves, and both today-total paths use the local day. One helper, `src/main/core/local-day.ts`, replaces the copies of the day formatting in main, including four that used the UTC day. Existing entries are not backfilled: an old manual entry for another day stays under the day it was typed in until its start is edited.

- **#66 A-6** the tray and the window agree on tracking. The tray started and stopped the tracker directly while the window's handlers kept a copy in `appState.tracking`, so Stop in the window after a tray stop started tracking again. The copy is gone; the tracking handlers read the tracker on every call. Saving any setting no longer stops and restarts the tracker: the tracker and idle detector read the settings on every check, so no setting needs a restart.

- **#67 A-7** sleep and lock time is not counted. Confirmed first: a 60-minute gap between samples added 60 minutes to the activity. The tracker now pauses and saves on `suspend` and `lock-screen` and counts again from `resume` and `unlock-screen`. A gap over 5 minutes without a power event (`MAX_SAMPLE_GAP_MS`) credits one sampling interval and is logged. After an overnight gap the morning starts a new activity instead of extending yesterday's.

- **#68 A-8** storage does not drop activities silently. Every save removed all stored activities shorter than the minimum duration (so a manual entry under a minute vanished) and cut the list at 10,000. Both are gone: the minimum applies only when the tracker decides whether to save, and the limit is a logged warning. "Clear old data" deleted by save time, and every tracked activity without one whatever its age; it now uses the dialog's rule (start time, else save time, kept when unreadable), so it removes exactly what the dialog counted. Duplicate removal and consecutive merging on save are unchanged.

- **#69 A-9** the harness seeds a tracked activity with numeric times into a fresh profile and checks that the Timer lists it with its duration and that the log has no "invalid response". It fails against a build without the A-2 fix. Epic A is complete.
- **#70 B-1** saving settings reports what happened. The window expected the save to answer `true`; main answers `{ success, errors }`, so every save showed "Failed to save settings" although it saved. The window now shows "Settings saved", or main's reasons when it refuses a value (for example "Work day end time must be after start time").
- **#71 B-2** every setting on the screen persists. The IPC contract dropped `consolidateActivities`, `consolidationMode` and `weekStartDay` without an error, and the screen neither sent nor read them, so they reset on restart. They are now in the Settings schema (mode and week day checked), saved and loaded. Settings has fields for the idle threshold (30 to 1800 s) and the shortest tracked activity saved (10 to 600 s); main refuses values outside those ranges, and a refused value is replaced by the stored one so it does not block the next save.
- **#72 B-3** the Timer and Timeline keep their own lists and refresh after a change. Both views wrote one shared list, and a save or delete reloaded only the Timer's day without redrawing the Timeline, so the Timeline kept showing the old row and the next edit there said "Activity not found". The Timeline now keeps its own list; after a save, edit, delete or clear the Timer reloads, and so does the Timeline or Analytics when it is on screen. The window also listens for `activities-updated` from main.
- **#73 B-4** returning from idle asks what to do with the time. Main paused and sent `tracking-paused` and `idle-return`, but the preload passed neither on, so no prompt appeared; and the decision looked for the paused activity by its idle start time, which a record that was saved before or had resumed did not carry, so "count as work" added nothing. Main now remembers the paused activity by id and applies the answer to it, also to the open copy when tracking has resumed on that record, then reports `activities-updated`. After 5 minutes or more away (was: more than 1) the window asks "Count as work" or "Leave out"; Escape leaves it out. Shorter absences are left out without asking. While paused the timer shows "Paused".
- **#74 B-6** no control depends on `prompt()`. Confirmed first: in the packaged app `prompt()` throws "prompt() is not supported", so Mark break (button and Ctrl+Shift+B), project Edit in Settings and rule Test did nothing. The six calls are replaced by one shared dialog with labelled fields, Save and Cancel (`openFormDialog` in `modals.js`); Cancel and Escape save nothing. System projects show their name greyed out, as they cannot be renamed. The rule Test buttons also had no handler: it was attached to the Projects nav button, which carries the same `data-view`, instead of the view. `confirm()` still asks before removals; it works in Electron.
- **#75 B-7** the tag editor opens on the row that was clicked. It looked the activity up in the Timer's list, so a Timeline row for another day said "Activity not found", and it attached to the first row with that id in the page, which for today is the hidden Timer row. Ticking a tag on the Timer also reached the row's click handler and opened the Edit dialog. The editor now gets the clicked row and uses the list of the view on screen, and the Timer row ignores clicks inside the editor. Saving tags also left main's five-second read cache in place, so a reload straight after showed the old tags; the cache is now cleared.
- **#76** backlog: Epic C (C-1 to C-10), B-11-T0 and TD-3, from an outside code review checked against the code. The owner chose to pull C-1 to C-4 (time lost or put on the wrong project) in front of B-8 to B-12.
- **#77 C-1** editing or deleting the tracked activity says why, and tracking leaves manual entries alone. The preload replaced main's "Stop tracking before editing this activity" with a fixed message, so A-4's refusal never reached the screen; it now passes a `CONFLICT` reason through, and keeps the fixed message for other failures. Deleting the tracked activity is refused, as the next save would add it back in full. The tracker no longer resumes a manual entry with the same app, project and day.
- **#78 C-2** every tracked second is stored. The duplicate-save check remembered app, project, day and duration rounded to 10 s, for any activity and without expiry, so a return of a few seconds to a saved activity, or a second Salesforce case with the same app and project, was not saved. It now skips a save only when the same activity was last saved with the same project, duration and title. Each tick also dropped its fraction of a second (about 0.6 % of tracked time at 30 ms per tick); the next tick now starts where the credited seconds end.
- **#79 C-3** saving does not merge stored activities (owner's choice (a)). Every save merged neighbouring stored activities with the same app, title and project whose save times were within five minutes. The store is newest first, so the result ran from the later start to the earlier end, and the older id was lost (two Mark breaks in a row, for example). The merge is removed; the tracker already keeps one activity per app, project and day, and the "Consolidate similar activities" setting still controls that. Duplicates on save are now found by id; save time plus title also matched two different entries with the same title (TD-3, resolved). Already stored activities are unchanged.
- **#80 C-4** my rules win over guesses, and match the way the tester says. The title parser guessed first: any title with "review", "sync" or "call" became "Meetings", and an IDE window took its folder name, and every JIRA, URL and app rule then stopped because a project was set. Guesses are now kept aside and used only when no rule matched. App and meeting rules compiled the raw text as a regular expression, so `/re/i` never fired and `*Outlook*` or `C++` were skipped without notice; one matcher in `src/shared/rule-pattern.ts` now serves tracking, the Test button and the matched-rule note. URL, app and meeting rules also set cost center and WBS element.
- **#81 B-8** project, tag and activity-type controls act once. The Settings project form used the same field ids as the New project dialog, and Settings comes first in the page, so after a visit to Settings "+ New project" read the empty Settings field and said "Project name is required". The Settings fields now have their own ids. The tag and activity-type managers added a click handler to their container on every load, so after three visits one click added three times and asked three times on removal; they are wired once, as the project manager already was.
- **#82 B-9** SAP export uses the employee ID as typed, and the export history fills. The export read the ID only from settings, so a typed but unsaved ID gave "Please enter your Employee ID". It now reads the field at export time (Save still stores it). The history functions in `app.js` were never called; an export now records date, period and row count (no row contents) and the list loads when the view opens.
- **#83 B-10** backup is complete and the calendar URL can be removed. The backup counted `projects.length` and `tags.length`, but both come as `{ system, custom, all }`, so the summary said "undefined projects"; it now counts the `all` lists and shows tags too. Salesforce case mappings were missing from the file; they are in `mappings.salesforceCase`. Settings > Calendar has a Remove button while a URL is saved; it asks once, clears the URL and its meetings, and hides itself.
- **#84 B-11** tray, toasts and help match the app. T0: the tray total added "now minus start" for the open activity, and a resumed activity keeps its first start of the day, so it could be hours too high; it now adds only the seconds not yet stored. T1: tray > Settings sent `open-settings`, which nothing listened to; the window now opens Settings, and the tray menu shows "Today: Xh Ym". T2: a new toast removed the previous one and every toast lasted 3 s; toasts now stack (up to four, a repeat restarts its timer) and keep the duration asked for. T3: the help described a floating window, Ctrl+Y, Firefox, macOS and Linux, a delete button in the edit dialog and the employee ID in Settings, none of which an installed build has; it is rewritten against the code, and the unused `help.md` is deleted. T3 waits for the owner to read the help in an installed build.
- **#85 B-12** smoke test of the main flows in the packaged app: in a seeded profile it saves a setting ("Settings saved"), moves a tracked activity to another project (the duration stays 9,000 s), and adds a manual entry for yesterday, which the Timeline lists under yesterday and not today. The flows were already fixed (B-1, A-4, A-5), so the test passed on its first run; it guards against a repeat. Epic B is complete.
- **#86 C-5** a day asked for is that day in every timezone. `activities:get` turned "2026-11-27" into `new Date(...)`, which is UTC midnight, and then took its local day, so west of UTC the Timeline asked for the 26th. A `YYYY-MM-DD` argument is now passed through unchanged; a full timestamp still means its local day. The unused `activities:get-stats` and `get-focus-stats` channels are removed (contract, handler and preload). The test runs in America/New_York through a small Jest environment, `test/baseline/tz-new-york-environment.js`, because a test file cannot change its own timezone.
- **#87 C-6** an exported CSV cannot run a formula. Settings > Export CSV and the analytics export wrote titles as they were, so a window title such as `=HYPERLINK(...)` ran as a formula in Excel; the analytics export did not even escape quotes in the app and project. Both now use the SAP export's text cell, moved to `src/shared/csv.ts`: every text field is quoted and escaped, and a leading `=`, `+`, `-`, `@`, tab or return gets a single quote. Dates are `YYYY-MM-DD` and times `HH:MM`, whatever the system format. The Settings export is built in `src/main/exports/activities-csv.ts`. The SAP column layout is unchanged.

## Merged on 2026-11-28

- **#88 C-7** the calendar URL is never logged, and private IPv6 addresses are refused. Every sync wrote the full feed URL, token included, to the console ("Syncing calendar from: …"), and a failed sync logged the raw error, which can hold the URL. Both now log the host only (`maskUrl`). The address check only looked at IPv4, and Node keeps IPv6 hosts in brackets, so `[::1]`, `[fe80::1]`, unique-local and `::ffff:`-mapped private addresses were accepted; they are now refused, and public addresses still pass. The 30-second fetch timeout is now cleared after each sync (it kept a timer running; this was also the third goal of C-8).
- **#89 C-8** recurring meetings appear, and subjects keep their characters. A recurring meeting was listed only on the day it was first held, so a weekly meeting set up two months ago never showed. The series is now expanded within the sync range, skipping cancelled days (EXDATE) and using moved ones (RECURRENCE-ID), capped at 500 per series. `rrule`'s output for a zoned series shifts with the machine's own timezone (CI runs in UTC), so the series is expanded from a copy without the zone, giving wall-clock times, and each occurrence is converted in the event's own zone; a test runs this on a New York machine; `node-ical` maps Windows zone names such as "Romance Standard Time" to IANA. Each occurrence has its own id (`uid|start`). Subjects, locations and descriptions are stored as plain text without control characters: the HTML entities stored before showed as `O&#x27;Brien` and kept meeting rules from matching. Stored meetings are replaced at the next sync; meeting entries already added to the timeline keep their old title.
- **#90 C-9** settings are checked against what is stored. The work-day check ran only when both times were sent, so sending just a start of 20:00 against a stored end of 18:00 was saved. The pair is now checked as it will be stored whenever either time is sent; times must be `HH:MM`; the break reminder interval must be 5 to 480 minutes; a `null` value leaves the stored setting alone instead of being written over it. Ranges are still checked only for the values sent, so an old stored value cannot block an unrelated save.
- **#91 C-10-T1** start-up, quit and navigation are guarded. The single-instance lock is taken before `init()`, so a second copy quits before it opens the data files or the extension port. The tracker reads the main window through a getter, so it follows a window that is closed and created again. `before-quit` runs its cleanup once, however often quit is asked for (`runOnce` in `src/main/core/app-lifecycle.js`). `will-navigate` allows only the app's own `index.html`; it threw on a malformed URL and allowed any `file:` or `data:` page, and it logged the URL, which now gives the scheme only.
- **#92 C-10-T2** the executable description is read once per path, and unused files are gone. Every poll (5 s) read the active program's version resource from disk to name it; the description is now cached per path (at most 256, misses included). Removed, after checking that no code, build or CI step used them: `vendor/` (Chart.js and moment copies), `config/*.json` (never read by the app), and the legacy test suite with its runner (`test/unit`, `test/integration`, `test/e2e`, `test/setup.js`, `test/mocks`, `jest.config.js` and `npm run test:legacy`). All 15 of its suites failed (83 of 95 tests). `test:watch` and `test:coverage` now use the baseline config. CONTRIBUTING and the parts of `docs/LIGHTTRACK_MANUAL.md` that described those files are corrected. Epic C is complete.
- **#93 Idle default** (follow-up from Epic C; owner chose 180 s on 2026-11-28). The store defaults and the fresh-install defaults wrote 300 s, while the Settings screen and the idle detector fall back to 180 s. Both now use `DEFAULT_IDLE_THRESHOLD_SECONDS` (180 s). Only new installs change: a stored value, such as the 300 s every existing install has, is kept.
- **#94 jsdom removed.** `jest-environment-jsdom` was used only by the legacy suite removed in #92. It is gone from `package.json`, and the lockfile was rewritten with npm 10, which drops 600 lines.
- **#95 IPC reference.** `docs/API_DOCUMENTATION.md` described 40 calls (`activities.*`, `health.*`, `rpg.*` and others), and none of them exist. It is replaced by a reference generated from the contract and the preload: the 73 window methods with their channel and description, and the 7 events. `test/baseline/ipc-reference.test.js` fails when the file falls behind; CONTRIBUTING says how to regenerate it.
- **#96 Harness failure capture.** A failed packaged-app test now leaves `window.png`, `window.html` and `window.txt` (URL and window errors) in its folder under `test-results/app`. Tests close their app in `finally`, before `afterEach` runs, so `launch()` keeps the window's state just before each close. Checked with a forced failure; a passing test writes nothing. This is for the timeout after `page.reload()` in "load failure shows an error state with Retry".
- **#97 Manual rewritten against the code.** `docs/LIGHTTRACK_MANUAL.md` (2,380 lines, January 2025) described folders, scripts, shortcuts and an API that do not exist. It is replaced by a shorter manual: a user part (views, tracking and idle, rules, settings, calendar, data, extension, privacy, troubleshooting, known problems) and a developer part (set-up, layout, build, start-up, process boundaries, IPC, data, logging, tests, variables, updates). Every claim was checked against the code, then checked again by a separate read-only pass, which found 13 mistakes that were corrected. `test/baseline/manual-references.test.js` fails when the manual names a file, npm script, shortcut or `LIGHTTRACK_` variable that does not exist; the old manual fails it. Help put "Default project" under Tracking; it is under Schedule > Defaults, and Help now says so.
- **#98 Count as work counts the idle threshold once.** The tracker keeps counting until the idle threshold is reached, so the minutes between the last input and the pause were already on the activity, and "Count as work" added the whole absence from the last input on top: 200 s too much in the test, 180 s with the default threshold. The tracker now passes how far it had counted the activity when it paused (`setPausedActivity(id, countedUntil)`), and the decision adds only the time after that. "Leave out" is unchanged. The B-4 test "count as work after it resumed" assumed those minutes were never counted (its clock did not move before the pause); it now runs the tracker through them.
- **#99 Rule Test and tracking agree on capitals.** Tracking lower-cased the title and meeting subject before app and meeting rules saw them, and Test used the sample as typed, so `/JIRA-\d+/` passed Test and never matched, and `/outlook/` failed Test but matched. Rules now get the text as written, and a regular expression without `i` matches the text as written or in lower case (`src/shared/rule-pattern.ts`). Every match tracking made before still happens, so no stored rule stops working; rules with capitals start to match as Test said. Plain and `*` patterns were already case-insensitive.
- **#100 A second start shows the window, and the second copy exits.** The `second-instance` handler restored and focused the window but never showed it, so a window hidden in the tray stayed hidden. Worse, found by the new harness test: the second copy never exited. It called `app.quit()` before the app was ready; `before-quit` then called `globalShortcut.unregisterAll()`, which throws before ready, so the handler stopped before `app.exit(0)` and the process stayed (reproduced by hand on the previous package: both copies still running after 10 s). The second copy now exits at once (it has opened nothing), `before-quit` exits in `finally` and skips the shortcut call before ready, and the running copy uses `revealWindow` (`src/main/core/app-lifecycle.js`): show if hidden, restore if minimised, focus.
- **#101 The unused idle warning is removed.** Main sent `idle-warning` 30 s before the pause, and nothing in the preload or the window listened, so it was never shown. A warning while nobody is at the screen adds little and goes against the calm UI, so the warning, `IDLE_WARNING_SECONDS` and the channel name are removed rather than given a toast. The window still hears about idle when tracking pauses and when you return.
- **#102 The matched-rule note finds app rules that matched the title.** The edit dialog checked app rules against the program name only; tracking matches them on the title and the program name, so a rule such as "Quarterly plan" showed no note. It now checks the same text. A harness test seeds such a rule and activity; it failed on the previous package with an empty note.

## In review

- **README rewritten against the code.** It listed shortcuts the app does not have (`Ctrl+N`, `Ctrl+S`, `Ctrl+E`, `Ctrl+F`, `Ctrl+A`, `Ctrl+Shift+L`, `Ctrl+Shift+I`), a 5-minute idle default, scroll on the tray icon, restore from backup and Chart.js. It is now a short front page (what it is, first steps, privacy, the developer commands) that links to the manual instead of repeating it. `test/baseline/manual-references.test.js` now checks the README too, and relative links in both; it also matches whole shortcuts (`Ctrl+S` passed before because Help has `Ctrl+Shift+T`) and whole variable names.

The owner confirmed on 2026-11-27 that the records since October appear after installing the 2026-11-26 build.

## Epic C retrospective (2026-11-28)

- **Delivered:** C-1 to C-10 (#77 to #80, #86 to #91, and the C-10-T2 PR). Every story has a test that failed first, except the C-10-T2 clean-up, which adds a test for the cache.
- **Worked:**
  - trying a library's behaviour in a throwaway script before relying on it: this showed that `rrule` returns zoned times as wall-clock values and that `node-ical` keys EXDATE by the UTC day;
  - a small Jest environment for a test that needs another timezone (`tz-new-york-environment.js`);
  - driving IPC handlers through `IpcRegistry` instead of calling helpers, so the test covers the path the window uses;
  - showing a fix red by setting aside one source file with `git stash push <file>`.
- **Went wrong:**
  - C-8's first push failed CI. `rrule`'s output for a zoned series depends on the machine's timezone, and the test had run only on a machine in Brussels;
  - the C-7 test kept the full unit run alive for ten minutes. It started the 30-minute auto-sync and hit an uncleared fetch timer, a real leak, which was fixed;
  - the first C-6 tests passed before the fix, because they tested the new helper and not the export;
  - the secrets hook blocked a fake feed URL in a test because it was named `SECRET`; it was renamed;
  - one harness timeout during C-8 ("load failure shows an error state with Retry"), not reproduced in four more runs.
- **Changes from now on:**
  - a test of date or time code that goes through a library also runs on a machine in another timezone;
  - a test that starts a timer or interval stops it;
  - a test checks the handler or screen the user goes through, not only a new helper.
- **Follow-ups found:**
  - the idle threshold defaults to 180 s in the window and to 300 s in `lightweight-storage.js`;
  - `jest-environment-jsdom` is no longer used (a lockfile change, with npm 10);
  - `docs/API_DOCUMENTATION.md` still lists `getStats`, which was removed in C-5;
  - `docs/LIGHTTRACK_MANUAL.md` (January 2025) is out of date beyond the parts corrected in C-10-T2.

## Epic B retrospective (2026-11-27)

- **Delivered:** B-1 to B-4 and B-6 to B-12 (#70 to #75, #81 to #84, and the B-12 PR); B-5 was dropped. C-1 to C-4 (#77 to #80) were pulled in front of B-8 at the owner's choice. Every renderer story has a harness test; all but B-12 failed first on a package built without the fix.
- **Worked:**
  - building the red package with the renderer changes set aside (`git stash`);
  - giving a new harness test its own profile;
  - checking every claim in the help against the code with a separate read-only pass before rewriting it;
  - stacking toasts showed a real duplicate error toast that the old one-at-a-time toast had hidden.
- **Went wrong:**
  - the B-9 test first assumed the shared profile was empty, and failed together with a test that needs that profile;
  - B-10 timed out once clicking Settings, and this was not reproduced in five more runs;
  - the B-8 red run stopped at its first step, so its tag and type steps were not shown red on their own;
  - stacking toasts broke three older assertions that took "the toast" to mean one;
  - during B-11, Git Bash stopped starting (the work moved to PowerShell), and electron-builder once failed with `EPERM` renaming its output (a new output folder worked).
- **Changes for Epic C:**
  - new harness tests use their own profile;
  - toast checks filter by text;
  - when a red run stops early, the PR says which steps were shown red.
- **Backlog:** no change to Epic C. TD-2 (renderer without unit tests) stays. B-11-T3 waits for the owner.

## Epic A retrospective (2026-11-27)

- **Delivered:** A-1 to A-9 (#59, #61, #62, #64 to #69), one PR each, all with a test that failed first. Tracked activities show again (confirmed by the owner on real data), and the harness now fails if they stop showing.
- **Worked:** confirming each defect before fixing it (A-7 measured 60 minutes credited for a 60-minute gap); seeding tracked activities through a plain `config.json` in a fresh profile, with no test-only IPC; checking a new harness test against a build with the fix taken out (A-9).
- **Went wrong:** the first A-7 cap would have let yesterday's activity grow into the morning; a dedicated test caught it before the PR. Scripted edits to CRLF files missed silently until they were made line-ending-safe. A throwaway build without the A-2 fix failed to build, and the harness still started it, so the owner saw a JavaScript error dialog.
- **Changes for Epic B:** check that a throwaway build succeeded before starting it, and say beforehand when one will run. Renderer stories get a harness test that fails first, as B-1 does, since the renderer has no unit tests (TD-2).
- **Backlog:** no change to Epic B. AS-1 and AS-2 held. TD-1 (mixed time formats) still goes to LT3-102.

## Merged on 2026-11-26

- **#59 A-1** dependency audit passes again: 17 advisories to 0. `electron` 44.11.6, `zod` 4.6.7; `glob` and `minimatch` (build and test tools only) are pinned through `overrides` in `package.json`; no audit exceptions remain (`docs/security/dependency-exceptions.md`).
- **#61 A-2** tracked activities appear again. The tracker stores start and end times as numbers and the IPC contract accepts only text, so every `activities:get` reply with a tracked activity was rejected (4,271 times in the owner's log since 2026-10-27). Handlers that return an activity now convert it in `src/main/ipc/wire-activity.ts`. The stored data and the contract are unchanged; the mixed stored format is TD-1 in the backlog and is settled by LT3-102.
- **#62 A-3** a failed load shows "Could not load activities" with Retry in the Timer, Timeline and Analytics. Settings loads its statistics last, so a failure there no longer leaves the other sections unwired.
- **#57** the Timer's project switcher is removed (closes #41). The owner chose removal over building it; story B-5 is dropped.
- **#60** the stabilisation backlog and status. #58 was closed as superseded.

## Still broken until its story lands

- Manual entries made before A-5 for another day stay under the day they were typed in.

## Owner decisions

Recorded in the plan's decisions table, plus those of 2026-11-26:

- First release hands off by CSV; Timmy submission after. Worklogs are time blocks with derived daily booking lines; rounding per user, default 15 min.
- Full TypeScript including renderer. SQLite file encrypted with the protected key. Retention chosen at first run (default 1 year). Releases unsigned; in-app updates off.
- Jira outbound with review. RDP clients: `mstsc.exe`, Windows App.
- First-release UI follows the design handoff. Minimum window width 1024 px, two-column screens stack below about 1100 px.
- Worklog states stored: draft, approved, superseded. "Exported" derived from export runs; "rejected" added with Timmy.
- Salesforce: client remembered per case, one case = one client. API lookup (LT3-502) deferred until a Salesforce admin can create a connected app.
- CSV layout: taken from a sample of the approver's SAP ByDesign import file (pending, see below).
- **2026-11-26:** times are converted where activities leave main; the store is left alone until LT3-102. Sleep and lock time is discarded without a prompt. The project switcher is removed, not built.
- **2026-11-27:** Epic C is added from the outside review. C-1 to C-4 go before B-8 to B-12. C-3 takes option (a): storage stops merging activities on save.

## Waiting on the owner

1. **A real Salesforce window title** (a case record page, and the Service Console if used), to confirm the patterns in `src/main/core/salesforce-case.ts`.
2. **A sample CSV** the approver imports into SAP ByDesign. Needed for LT3-302 only.
3. Send `docs/integrations/timmy-integration-request.md` to Timmy's maintainer (Pieter Jan De Keyzer per Timmy's commit history; confirm the contact). Needed after the first release.
4. Pair the browser extension once by hand in Chrome or Edge, and say whether it shows "Not connected" again later. The audit suspects the pairing is lost when the extension's service worker restarts.
5. **B-4 in an installed build:** stay away from the keyboard for over 5 minutes while tracking. The timer should show "Paused", and on return a dialog should offer "Count as work" and "Leave out". Say whether the activity's time matches your answer. The harness cannot check this because it keeps tracking off.
6. **B-11-T3:** open Help (the ? in the top bar) in an installed build and say whether it describes any shortcut or feature that is not there.
7. Report anything odd from daily use, especially tray, idle detection and tracking, which the harness does not cover. Electron moved from 44.5 to 44.11 in A-1.

## Next (in order)

1. **Epic C follow-ups** (owner, 2026-11-28), one PR each: the idle default (#93); remove `jest-environment-jsdom` (#94); `docs/API_DOCUMENTATION.md` generated from the contract (#95); the harness saves a screenshot and the page HTML when a test fails (#96) ("load failure shows an error state with Retry" timed out after `page.reload()` twice in about ten full runs, never alone); rewrite `docs/LIGHTTRACK_MANUAL.md` against the code (#97).
2. **Found while writing the manual** (owner, 2026-11-28: fix before LT3-102, one PR each; each open one is in the manual's Known problems):
   - (#98) **Count as work counts the idle threshold twice.** The tracker credits the time from the last input up to the pause; `handleIdleTimeDecision` then adds the whole absence from the last input (`src/main/core/idle-detector.js`), so the threshold (180 s by default) is added again. This affects the owner's B-4 check.
   - (#99) **Rule Test and tracking disagree on capitals.** App and meeting rules match lower-cased text (`title-parser.js`), the Test button the text as typed, so `/JIRA-\d+/` passes Test and never matches.
   - (#102) The edit dialog's matched-rule note tests app rules against the program name only; tracking uses the title and the program name, so a title rule shows no note (found with the capitals fix; small, renderer).
   - (#100) **A second start does not show a hidden window.** The `second-instance` handler restores and focuses but never calls `show()`.
   - (#101) **The idle warning is never shown.** Main sends `idle-warning` 30 s before the pause; the preload does not pass it on.
   - (in review) `README.md` repeats false claims (Ctrl+N, Ctrl+Shift+L, a 5-minute idle default, scroll on the tray icon, restore from backup). The other files in `docs/` besides the manual, the IPC reference and the handover were not checked.
3. **LT3-102 (#13)** typed repositories on the LT3-101 schema, then LT3-103 to LT3-105 (#14 to #16), Increment C (#17 to #21), the CSV hand-off (#22, #23), RDP (#26, #27), #31, #33.

## Working notes

- Gates: `npm run lint`, `npm run typecheck`, `npm run test:ci` (baseline Jest, TS via ts-jest; 289 tests), `npm run build` (into `out/`), `npm run security:audit`, `npm run electron:build:win` (production build and installer), `npm run test:app` (harness, 28 tests, against `dist/win-unpacked`; set `LIGHTTRACK_EXE` to test another build).
- The harness tests a packaged build, not the source: repackage after every source change. Without touching `dist/`: `npm run build:prod && npx electron-builder --win --dir --publish never --config.directories.output=<scratch dir>`, then `LIGHTTRACK_EXE=<scratch dir>/win-unpacked/LightTrack.exe npm run test:app`.
- On a busy machine the full harness run can fail in "stores a manual entry" (timeout) and "keeps row actions visible" (it needs that entry). Both pass alone and in CI. Trust CI, and read the error before blaming load.
- Lockfile: CI installs with npm 10 (Node 22). A lockfile written by npm 11 can fail `npm ci` there. After changing dependencies run `npx npm@10 install --package-lock-only`.
- Do not switch branches while a build or packaging run is in progress; it reads the working tree.
- `docs/LIGHTTRACK_MANUAL.md` is checked against the code; change it with the behaviour it describes.
- A failed harness test leaves `window.png`, `window.html` and `window.txt` in its `test-results/app` folder; look there first.
- Harness tests share one profile across the file unless they make their own; give a new test its own (`fs.mkdtempSync`) and remove it in `finally`. Toasts stack, so find a toast by its text. If electron-builder fails with `EPERM` renaming `win-unpacked.tmp`, package into a new output folder.
- IPC: add a channel to `src/main/ipc/contract.ts`, register it with `registry.handle`, map it in `src/preload/index.ts` (see CONTRIBUTING). A handler that returns an activity passes it through `toWireActivity`. Schema changes: append a migration to `src/main/persistence/schema.ts`.
- The repository stores LF; `core.autocrlf` gives CRLF in some working copies. Git Bash tools hide the `\r`, so check with Node before a scripted edit that matches on newlines.
- TypeScript 6: set `rootDir` explicitly; `module: node16` for main. Use CommonJS packages in main (koffi 2.x, not the ESM-only 3.x types).
- CI runs only on PRs into `main`. A branch cut before a fix on `main` needs `main` merged in before its CI can pass.
- The owner's data file `%APPDATA%\LightTrack\config.json` is encrypted; read `logs/main.log` there for evidence instead.
- Workflow: one branch and PR per story, CI green before merging, merge commit after the owner approves. Never `git add` the untracked design zip in `docs/`.

## Pickup prompt

> Continue LightTrack v3 in `C:\Projects\Other\LightTrack_v3`. Read `docs/handover/STATUS.md` first, then `docs/handover/stabilisation-backlog.md` ("Rules for every item" and the next open story). Check "Waiting on the owner" for anything I have answered. Then start the first open story under "Next": branch from `main`, write the failing test first, implement, keep lint, typecheck, `test:ci`, build, the audit and the packaged-app harness green, open a PR and report CI. One story and one PR at a time. Use `docs/design/first-release` for any UI work. Keep the plain, concise writing style used in the docs. Ask me before merging, and update this file when a story is merged.

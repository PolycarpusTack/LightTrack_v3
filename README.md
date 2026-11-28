# LightTrack

LightTrack is a local-first Windows timesheet assistant. It records which window you work in, books the time to a project by your rules, and writes a CSV timesheet for SAP ByDesign. You review and correct the time; it does not take screenshots, read keystrokes or score productivity.

**Version:** 3.0.0 · **Platform:** Windows 11 x64 ([supported platforms](docs/SUPPORTED_PLATFORMS.md)) · **Licence:** MIT ([LICENSE](LICENSE))

This is the canonical LightTrack repository ([ADR 0002](docs/adr/0002-adopt-lighttrack-v3-as-canonical.md)). Current status and next steps: [docs/handover/STATUS.md](docs/handover/STATUS.md).

## Using it

1. Run `LightTrack Setup 3.0.0.exe`. It is not code-signed yet, so Windows SmartScreen may warn first.
2. Choose **Start** in the Timer view, or press `Ctrl+Shift+T`.
3. Add rules in the Projects view so activities land on the right project. Your rules come before LightTrack's guesses.
4. Check the Timeline, then export from the SAP export view.

Everything else, from idle handling and the browser extension to settings, data and troubleshooting, is in the [manual](docs/LIGHTTRACK_MANUAL.md). The app's own Help (the **?** in the top bar) covers the same ground in short.

## Privacy

- Data stays on this computer, in `%APPDATA%\LightTrack`, encrypted for your Windows account in an installed build.
- The only outbound connection is the calendar link you set up. In-app updates are off in this version, and there is no telemetry.
- The browser extension talks to LightTrack on `127.0.0.1` only.

Uninstalling keeps your data; delete `%APPDATA%\LightTrack` to remove it.

## Working on it

Node.js 22 and npm 10 or newer, on Windows:

```powershell
npm ci
npm run dev                 # build and run in development mode
npm run lint
npm run test:ci             # unit tests
npm run electron:build:win  # installer and unpacked app in dist/
npm run test:app            # tests against the packaged app
```

- [CONTRIBUTING.md](CONTRIBUTING.md): the checks, adding an IPC channel, changing the database schema, privacy rules.
- [Manual, Part 2](docs/LIGHTTRACK_MANUAL.md#part-2-working-on-lighttrack): layout, build, start-up, IPC, data, logging and tests.
- [IPC reference](docs/API_DOCUMENTATION.md): generated from the contract.
- [Architecture decisions](docs/adr/) and the [development plan](docs/LIGHTTRACK_V3_DEVELOPMENT_PLAN.md).

LightTrack is developed by 2LS - Yannick Verrydt. Built with Electron, electron-store, sql.js, koffi, node-ical and Zod.

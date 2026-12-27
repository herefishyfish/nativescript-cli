# ns tui

## Description

Launches the interactive NativeScript terminal workspace. The workspace uses a left sidebar rail with a white `N` monogram on a `#000000` Noir canvas, a main view pane, and a docked output drawer at the bottom. You can inspect project metadata, stream live builds and device logs, manage devices, audit plugins and hooks, review resolved configuration and fonts, and run doctor checks in one terminal window.

Running bare `ns` in an interactive terminal also launches the TUI unless `--no-tui` is set or the `CI` environment variable is active.

## Usage

```text
ns tui [options]
ns start [options]
ns [options]
```

## Options

| Option | Description |
|---|---|
| `-p, --path <dir>` | Opens the specified NativeScript project directory instead of searching upward from the current directory. |
| `-c, --config <name>` | Uses a custom `nativescript.config` filename. |
| `--profile-dir <dir>` | Overrides the CLI settings, `tui-prefs.json`, and extensions directory. |
| `--no-tui` | Disables interactive TUI mode. Prints a notice for `ns tui` or `ns start`, and prints CLI help for bare `ns`. |
| `--no-local-cli` | Uses the native Blood binary even if `node_modules/nativescript` exists in the project. |

## Workspace views

1. **Overview.** Shows project metadata, framework, active bundler, installed platforms, and quick action buttons (`Prepare`, `Build Android`, `Run`, `Doctor`, `Clean`, `Refresh`).
2. **Run & Build.** Shows active command status, progress bar, follow-tail toggle, cancel control, and sanitized live output logs (ring-buffered up to `4,096` events).
3. **Devices.** Lists connected physical devices, running emulators, and available virtual devices (loaded on demand when you visit the view or refresh), with live **Device Logs** streaming.
4. **Plugins.** Shows included, excluded, and unincluded native plugins alongside discovered hooks, SHA-256 verification status, and `Lock` or `Verify` actions.
5. **Config & Fonts.** Displays resolved `nativescript.config` settings, custom platform blocks, and scanned `.ttf` and `.otf` fonts with CSS declarations.
6. **Doctor.** Displays host environment diagnostics cached on first visit. Press `r` or select **Re-run Doctor** to run fresh checks.

## Keyboard shortcuts

| Key | Action |
|---|---|
| `1` to `6` | Jump directly to a workspace view. |
| `Tab` or `Shift+Tab` | Move to the next or previous view. |
| `Ctrl+K` or `Ctrl+P` | Open or close the fuzzy command palette indexing all `110` commands. |
| `l` or `L` | Toggle the docked output drawer open or closed. |
| `t` | Cycle and persist the active theme (`Noir`, `Blue`, `Light`) in `<profileDir>/tui-prefs.json`. |
| `j`, `k`, `Down`, or `Up` | Move selection in lists, or scroll logs on **Run & Build**. |
| `PgDn` or `PgUp` | Move `5` rows in lists, or scroll `10` lines on **Run & Build**. |
| `Enter` | Execute the highlighted command inside the command palette. |
| `r` | Refresh project, devices, plugins, hooks, fonts, and doctor snapshots. |
| `f` | Toggle follow-tail scrolling for output logs. |
| `c` | Clear buffered output logs. |
| `x` | Cancel the running command or live `device|log` stream. |
| `Esc` | Close the command palette or dismiss the status notice. |
| `q` | Exit the TUI. |
| `Ctrl+C` | Cancel the active command if one is running, or exit the TUI if idle. |

## Notes

- Commands and live `device|log` streams run asynchronously so you can keep navigating views, toggling the output drawer (`l`), or cancelling the active process (`x` or `Ctrl+C`).
- Theme selection and docked drawer visibility persist atomically in `<profileDir>/tui-prefs.json`.
- See `docs/tui.md` for architecture details and headless `tui.TestApp` testing.

## Related commands

- `ns info` displays project, core, runtime, and bundler versions.
- `ns doctor` checks host prerequisites for Android and iOS builds.
- `ns hooks verify` checks project hooks against `.ns-hooks.lock.json`.
- `ns device log` streams live device logs in your terminal.

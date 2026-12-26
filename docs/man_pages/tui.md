# ns tui

## Description

Launches the interactive NativeScript terminal workspace. The TUI displays project metadata, installed platforms, command output logs, connected devices and emulators, plugins, lifecycle hooks, resolved configuration, scanned fonts, and doctor diagnostics inside one terminal window.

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
| `--profile-dir <dir>` | Overrides the CLI settings and extensions directory. |
| `--no-tui` | Disables interactive TUI mode. Prints a notice for `ns tui` or `ns start`, and prints CLI help for bare `ns`. |
| `--no-local-cli` | Uses the native Blood binary even if `node_modules/nativescript` exists in the project. |

## Workspace tabs

1. **Overview.** Shows project metadata, framework, active bundler, installed platforms, and quick action buttons (`Prepare`, `Build Android`, `Run`, `Doctor`, `Clean`, `Refresh`).
2. **Runner.** Shows active command status, progress bar, follow-tail toggle, and sanitized output logs (ring-buffered up to `4,096` events per run).
3. **Devices.** Lists connected physical devices, running emulators, and available virtual devices (loaded on demand when you visit the tab or refresh).
4. **Plugins.** Shows included, excluded, and unincluded native plugins alongside discovered hooks, SHA-256 verification status, and `Lock` or `Verify` actions.
5. **Config.** Displays resolved `nativescript.config` settings, custom platform blocks, and scanned `.ttf` and `.otf` fonts with CSS declarations.
6. **Doctor.** Displays host environment diagnostics cached on first visit. Press `r` or select **Re-run Doctor** to run fresh checks.

## Keyboard shortcuts

| Key | Action |
|---|---|
| `1` to `6` | Jump directly to a workspace tab. |
| `Tab` or `Shift+Tab` | Move to the next or previous tab. |
| `Ctrl+P` | Open or close the fuzzy command palette indexing all `110` commands. |
| `j`, `k`, `Down`, or `Up` | Move selection in lists, or scroll logs on the **Runner** tab. |
| `PgDn` or `PgUp` | Move `5` rows in lists, or scroll `10` lines on the **Runner** tab. |
| `Enter` | Execute the highlighted command inside the command palette. |
| `r` | Refresh project, devices, plugins, hooks, fonts, and doctor snapshots. |
| `f` | Toggle follow-tail scrolling on the **Runner** tab. |
| `c` | Clear Runner logs. |
| `Esc` | Close the command palette or dismiss the status notice. |
| `q` or `Ctrl+C` | Exit the TUI. |

## Notes

- Streaming device logs (`ns device log`) cannot be cancelled on the synchronous TUI pump. Selecting **Device Logs** or running `device log` from the palette prints the exact terminal command (`ns device log --device <id>`) instead of hanging.
- See `docs/tui.md` for architecture details and headless `tui.TestApp` testing.

## Related commands

- `ns info` displays project, core, runtime, and bundler versions.
- `ns doctor` checks host prerequisites for Android and iOS builds.
- `ns hooks verify` checks project hooks against `.ns-hooks.lock.json`.
- `ns device log` streams live device logs in your terminal.

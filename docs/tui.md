# Interactive terminal workspace

The Blood CLI includes an interactive Elm-architecture terminal UI in `packages/ns_tui`. You can inspect NativeScript projects, run live-streaming commands, view device logs, audit plugins and hooks, inspect resolved configuration and fonts, and run doctor checks in one window.

## Launching the TUI

Start the workspace from an interactive terminal with any of these commands:

```bash
ns tui
ns start
ns
```

Global flags apply before the TUI starts:

```bash
ns tui --path D:\path\to\ns-app
ns tui --config nativescript.staging.config.ts
ns tui --profile-dir D:\path\to\profile
ns tui --no-local-cli
```

### Non-TTY and `--no-tui` behavior

`packages/ns_cli/src/main.blood` sets `is_tty` to `true` only when `stdin` and `stdout` are interactive TTYs and the `CI` environment variable is unset or false.

- When you pass `--no-tui` or run in a non-interactive shell, bare `ns` prints CLI help instead of starting the TUI.
- When you run `ns tui` or `ns start` with `--no-tui` or without a TTY, the CLI exits with status `0` and prints `TUI mode requires an interactive terminal (run without --no-tui).`

## Layout and themes

The workspace uses the Noir Option 1 layout: a fixed left sidebar rail paired with a main view pane and a collapsible docked output drawer at the bottom.

- **Sidebar rail.** Displays the white `N` monogram at the top, the 6 workspace views with live status badges, and platform readiness lines.
- **Docked output drawer.** Keeps command progress and streaming output visible while you switch views. Press `l` to collapse or expand the drawer at any time.
- **Themes.** The default **Noir** theme paints a pure `#000000` canvas with a monochrome white accent. Press `t` to cycle between **Noir**, **Blue** (dark navy `#050911` canvas with `#65ADF1` accent), and **Light** (`#FFFFFF` canvas with dark zinc accent).

The TUI saves your active theme (`theme`) and drawer visibility (`drawer_open`) atomically to `<profileDir>/tui-prefs.json` through `SettingsStore.get_tui_prefs` and `SettingsStore.set_tui_prefs`. Both preferences restore on the next launch.

## Workspace views

The sidebar rail exposes 6 views (`TuiTab` in `packages/ns_tui/src/state.blood`):

| Key | View | Contents and actions |
|---|---|---|
| `1` | **Overview** | Project name, app ID, directory, framework, bundler, `@nativescript/core` version, config source, dependency counts, installed platforms, and quick action buttons (**Prepare**, **Build Android**, **Run**, **Doctor**, **Clean**, **Refresh**). |
| `2` | **Run & Build** | Active command status, progress bar, **Follow: ON** and **Follow: OFF** toggle, **Clear Logs** button, cancel control, line counter, and full-height scrollable log viewport. |
| `3` | **Devices** | Connected USB devices, running emulators, and available virtual devices with **Refresh**, **Run Android**, and **Device Logs** actions. Loaded lazily when you open the view or press `r`. |
| `4` | **Plugins** | Included, excluded, and unincluded native plugins on the left (**Scan** action) and discovered lifecycle hooks, SHA-256 verification badge, and **Lock** and **Verify** buttons on the right. |
| `5` | **Config & Fonts** | Resolved `nativescript.config` fields and custom platform blocks on the left, paired with scanned `.ttf` and `.otf` font families and CSS `font-weight` values on the right. |
| `6` | **Doctor** | Host OS summary, pass, warn, and fail counts, remediation hints, and **Re-run Doctor** action. Loads cached diagnostics on first visit. Press `r` or click **Re-run Doctor** to bypass cache. |

## Live streaming and cancellation

Commands launched from quick actions, the **Devices** view, or the command palette execute asynchronously without blocking the terminal frame loop. Standard output, standard error, stage transitions, and `device|log` device streams flow live into the docked output drawer and the **Run & Build** view.

- Press `x` to cancel the active command or `device|log` stream.
- Press `Ctrl+C` while a command is running to cancel that command without closing the TUI.
- Press `Ctrl+C` when no command is running, or press `q`, to quit the TUI.

## Keyboard shortcuts

All keybindings are handled in `handle_event` (`packages/ns_tui/src/update.blood`):

| Key | Context | Action |
|---|---|---|
| `1` to `6` | Palette closed | Switch directly to views 1 through 6. |
| `Tab` | Palette closed | Move to the next view. |
| `Shift+Tab` | Palette closed | Move to the previous view. |
| `Ctrl+K` or `Ctrl+P` | Global | Open or close the fuzzy command palette indexing all `110` commands. |
| `l` or `L` | Palette closed | Toggle the docked output drawer open or closed. |
| `t` | Palette closed | Cycle and persist the active theme (`Noir`, `Blue`, `Light`). |
| `p` | **Overview** view | Run `ns prepare android`. |
| `b` | **Overview** view | Run `ns build android`. |
| `d` | **Overview** view | Open **Doctor** and run fresh diagnostics. |
| `j` or `Down` | Palette closed | Move list selection down, or scroll down 1 line on **Run & Build**. |
| `k` or `Up` | Palette closed | Move list selection up, or scroll up 1 line on **Run & Build**. |
| `PgDn` | Palette closed | Move list selection down 5 rows, or scroll down 10 lines on **Run & Build**. |
| `PgUp` | Palette closed | Move list selection up 5 rows, or scroll up 10 lines on **Run & Build**. |
| `f` | Palette closed | Toggle follow-tail scrolling for output logs. |
| `c` | Palette closed | Clear buffered output logs. |
| `r` | Palette closed | Queue `RefreshAll` to reload project, devices, plugins, hooks, fonts, and doctor snapshots. |
| `x` | Command running | Cancel the running command or live `device|log` stream. |
| `Esc` | Palette open | Close the command palette. |
| `Esc` | Palette closed | Dismiss the active toast notice. |
| `Up` or `Down` | Palette open | Move selection inside filtered palette results. |
| `Enter` | Palette open | Run the selected command. |
| `Backspace` | Palette open | Delete the last UTF-8 character from the filter query. |
| `q` | Palette closed | Quit the TUI. |
| `Ctrl+C` | Global | Cancel the active command if one is running, or quit the TUI if idle. |

## Architecture

### Pure Elm loop over `ns_core` ports

`packages/ns_tui` has no dependency on `ns_fs`, `ns_infra`, or `ns_platforms`. Every state transition in `ns.tui.update.update` is pure and queues side-effect intents in `TuiState.pending_actions` (`PendingAction`). `packages/ns_tui/src/app.blood` executes those intents through `ns.core.ports.*` services (`ProjectScanner`, `DeviceBridge`, `HookRunner`, `DoctorService`, `SettingsStore`, and `CommandExecutor`).

### Bounded ring log buffer and ANSI sanitization

Command progress streams through `BufferedProgressSink` into a `ProgressBuffer` ring with capacity `PROGRESS_BUFFER_CAP = 4096` (`packages/ns_tui/src/app.blood`). When a build emits more than `4,096` events before the next drain, `ProgressBuffer` keeps the newest `4,096` events in chronological order and `drain_progress_buffer` appends a warning showing how many earliest head events were omitted.

`TuiState.push_log` strips untrusted ANSI escape sequences with `strip_ansi_str` (`ansi.strip_into` followed by `terminal.sanitize`) before storing lines in `TuiState.logs` (capped at `LOG_MAX_LINES = 4096`).

### Deferred slow snapshots

On startup, `run_tui` loads persisted preferences from `tui-prefs.json` and fast local project metadata (`load_project_and_related`) so frame 1 renders without waiting on `adb`, `simctl`, or `doctor` probes. `load_devices_snapshot` and `load_doctor_snapshot` run only when you visit **Devices** or **Doctor** or trigger a refresh (`r`).

### Headless testing with `tui.TestApp`

`packages/ns_tui/src/tui_tests.blood` verifies all 6 views, sidebar rail and docked drawer toggles, theme cycling, command palette filtering, `ProgressBuffer` ring wraparound, and ANSI stripping headlessly using `tui.TestApp.new<ns.tui.state.TuiMsg>` at `120x40` and `80x24` terminal sizes. Run those tests with:

```powershell
.\scripts\blood.ps1 test -k ns.tui
```

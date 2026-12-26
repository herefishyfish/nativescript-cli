# Interactive terminal workspace

The Blood CLI includes an interactive Elm-architecture terminal UI (`packages/ns_tui`) for inspecting NativeScript projects, running commands, viewing logs, auditing plugins and hooks, checking devices, and running doctor diagnostics.

## Launching the TUI

Start the interactive workspace in any of three ways from an interactive terminal:

```bash
ns tui
ns start
ns
```

Global flags apply before the TUI starts:

```bash
ns tui --path D:\path\to\ns-app
ns tui --config nativescript.staging.config.ts
ns tui --no-local-cli
```

### Non-TTY and `--no-tui` behavior

`packages/ns_cli/src/main.blood` sets `is_tty` to `true` only when `stdin` and `stdout` are both interactive TTYs and the `CI` environment variable is unset or false.

- When you pass `--no-tui` or run in a non-interactive shell, bare `ns` prints CLI help instead of starting the TUI.
- When you run `ns tui` or `ns start` with `--no-tui` or without a TTY, the CLI exits with status `0` and prints `TUI mode requires an interactive terminal (run without --no-tui).`

## Workspace tabs

The TUI contains 6 workspace tabs (`TuiTab` in `packages/ns_tui/src/state.blood`):

| Tab | Label | Contents and actions |
|---|---|---|
| `1` | **Overview** | Project name, app ID, directory, framework, bundler, `@nativescript/core` version, config source, dependency counts, installed platforms, and quick action buttons (**Prepare**, **Build Android**, **Run**, **Doctor**, **Clean**, **Refresh**). |
| `2` | **Runner** | Active command indicator, progress bar, **Follow: ON** and **Follow: OFF** toggle, **Clear Logs** button, line counter, and scrollable log viewport. |
| `3` | **Devices** | Connected USB devices, running emulators, and available virtual devices with **Refresh**, **Run Android**, and **Device Logs** actions. Loaded lazily when you open the tab or press `r`. |
| `4` | **Plugins** | Included, excluded, and unincluded native plugins on the left (**Scan** action) and discovered lifecycle hooks, SHA-256 verification badge, and **Lock** and **Verify** buttons on the right. |
| `5` | **Config** | Resolved `nativescript.config` fields and custom platform blocks on the left, paired with scanned `.ttf` and `.otf` font families and CSS `font-weight` values on the right. |
| `6` | **Doctor** | Host OS summary, pass, warn, and fail counts, remediation hints, and **Re-run Doctor** action. Loads cached diagnostics on first visit. Press `r` or click **Re-run Doctor** to bypass cache. |

## Keyboard shortcuts

All keybindings are mapped in `handle_event` (`packages/ns_tui/src/update.blood`):

| Key | Context | Action |
|---|---|---|
| `1` to `6` | Palette closed | Switch directly to tabs 1 through 6. |
| `Tab` | Palette closed | Move to the next tab. |
| `Shift+Tab` | Palette closed | Move to the previous tab. |
| `Ctrl+P` | Global | Open or close the fuzzy command palette indexing all `110` commands. |
| `j` or `Down` | Palette closed | Move list selection down, or scroll down 1 line on **Runner**. |
| `k` or `Up` | Palette closed | Move list selection up, or scroll up 1 line on **Runner**. |
| `PgDn` | Palette closed | Move list selection down 5 rows, or scroll down 10 lines on **Runner**. |
| `PgUp` | Palette closed | Move list selection up 5 rows, or scroll up 10 lines on **Runner**. |
| `f` | Palette closed | Toggle follow-tail scrolling in **Runner**. |
| `c` | Palette closed | Clear **Runner** logs. |
| `r` | Palette closed | Queue `RefreshAll` to reload project, devices, plugins, hooks, fonts, and doctor snapshots. |
| `Esc` | Palette open | Close the command palette. |
| `Esc` | Palette closed | Dismiss the active toast notice. |
| `Up` or `Down` | Palette open | Move selection inside filtered palette results. |
| `Enter` | Palette open | Run the selected command in **Runner**. |
| `Backspace` | Palette open | Delete the last UTF-8 character from the filter query. |
| `q` | Palette closed | Quit the TUI. |
| `Ctrl+C` | Global | Quit the TUI immediately. |

## Architecture and current limits

### Pure Elm loop over `ns_core` ports

`packages/ns_tui` has no dependency on `ns_fs`, `ns_infra`, or `ns_platforms`. Every state transition in `ns.tui.update.update` is pure and records side-effect intents in `TuiState.pending_actions` (`PendingAction`). `packages/ns_tui/src/app.blood` executes those intents through `ns.core.ports.*` services (`ProjectScanner`, `DeviceBridge`, `HookRunner`, `DoctorService`, and `CommandExecutor`).

### Bounded ring log buffer and ANSI sanitization

Command progress streams through `BufferedProgressSink` into a `ProgressBuffer` ring with capacity `PROGRESS_BUFFER_CAP = 4096` (`packages/ns_tui/src/app.blood`). When a large build emits more than `4,096` events in one run, `ProgressBuffer` keeps the newest `4,096` events in chronological order and `drain_progress_buffer` appends a warning showing how many earliest head events were omitted.

`TuiState.push_log` strips untrusted ANSI escape sequences with `strip_ansi_str` (`ansi.strip_into` followed by `terminal.sanitize`) before storing lines in `TuiState.logs` (capped at `LOG_MAX_LINES = 4096`).

### Deferred slow snapshots

On startup, `run_tui` loads only fast local project metadata (`load_project_and_related`) so frame 1 renders without waiting on `adb`, `simctl`, or `doctor` probes. `load_devices_snapshot` and `load_doctor_snapshot` run only when you open the **Devices** or **Doctor** tabs or trigger a refresh (`r`).

### Guard for unbounded `device|log` streams

In Blood `0.0.23`, `std.tasks.PoolTasks` and `fork` require `shareable service` contracts, while `ns.core.ports.{CommandExecutor, ProjectScanner, DeviceBridge, HookRunner, DoctorService}` are non-shareable ports. Commands therefore execute on the synchronous TUI action pump between `tui.run` frames rather than on background worker threads.

Because an unbounded stream cannot be cancelled on that synchronous pump, both `update()` and `execute_pending_actions()` intercept `device|log`. Instead of hanging the TUI, they switch to **Runner**, log a warning, and show the exact terminal command to run:

```bash
ns device log --device <id>
```

### Headless testing with `tui.TestApp`

`packages/ns_tui/src/tui_tests.blood` tests all 6 tabs, keybindings, command palette filtering, `ProgressBuffer` ring wraparound, ANSI stripping, and the `device|log` guard headlessly using `tui.TestApp.new<ns.tui.state.TuiMsg>` at both `120x40` and `80x24` terminal sizes. Run those tests with:

```powershell
.\scripts\blood.ps1 test -k ns.tui
```

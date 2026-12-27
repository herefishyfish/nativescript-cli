# Interactive terminal workspace

`packages/ns_tui` provides an interactive Model-View-Update (MVU) terminal UI built on the Blood `tui`, `terminal`, and `ansi` crates. You can inspect NativeScript projects, stream build and device logs without blocking input, audit plugins and hooks, view resolved configuration and fonts, and run doctor checks in one terminal window.

## Launch the TUI

Start the workspace from an interactive terminal with any of these commands:

```bash
ns tui
ns start
ns
```

Global flags apply before the TUI starts and propagate through `TuiLaunchOptions` in `packages/ns_tui/src/app.blood` into `TuiState` and every command or refresh spawned by the workspace:

```bash
ns tui --path /path/to/ns-app
ns tui --config nativescript.staging.config.ts
ns tui --profile-dir /path/to/profile
ns tui --no-hooks
ns tui --no-local-cli
```

### Non-TTY and `--no-tui` behavior

`packages/ns_cli/src/main.blood` enables interactive TTY mode only when both stdin (fd `0`) and stdout (fd `1`) are TTYs and the `CI` environment variable is unset, `0`, or `false`.

- If you pass `--no-tui` or run in a non-interactive shell, bare `ns` prints CLI help instead of launching the TUI.
- If you run `ns tui` or `ns start` with `--no-tui` or without a TTY, the CLI exits with status `0` and prints `TUI mode requires an interactive terminal (run without --no-tui).`

## Noir Option 1 layout and persisted themes

The workspace renders the Noir Option 1 layout in `packages/ns_tui/src/views.blood`. A fixed left **Sidebar Rail** pairs with a main workspace pane, a collapsible docked **Output Drawer** at the bottom, and a one-line status bar.

- **Sidebar rail.** Displays the white `N` monogram, all `6` views with live status badges, platform readiness status, and Doctor health status.
- **Docked output drawer.** Keeps command status, elapsed time, and streaming output visible while you switch views (hidden on **Run & Build**, which uses a full-height log viewport). Press `l` or `L` to collapse or expand the drawer. Its height scales dynamically with terminal rows (`compute_drawer_viewport_h` allocates 30% of content rows, minimum height `6`, minus `3` chrome rows) and updates automatically on terminal resize events.
- **Themes.** The default **Noir** theme paints a `#000000` canvas with a monochrome white accent. Press `t` to cycle between **Noir**, **Blue** (`#050911` canvas with `#65ADF1` accent), and **Light** (`#FFFFFF` canvas with `#09090B` accent).

`SettingsStore.get_tui_prefs` and `SettingsStore.set_tui_prefs` persist `theme` (`"noir"`, `"blue"`, or `"light"`) and `drawer_open` (`bool`) atomically to `<profileDir>/tui-prefs.json`. Both preferences restore on the next launch.

## Workspace views

The sidebar rail exposes `6` views defined by `TuiTab` in `packages/ns_tui/src/state.blood`:

| Key | View | Contents and actions |
|---|---|---|
| `1` | **Overview** | Project name, app ID, directory, framework, bundler, `@nativescript/core` version, config source basename, dependency counts, installed platforms, and quick action pills (**Prepare**, **Build Android**, **Run**, **Doctor**, **Clean**, **Refresh**). |
| `2` | **Run & Build** | Active command status, progress indicator, **Follow** toggle, **Clear Logs** button, cancel control, and full-height scrollable log viewport. |
| `3` | **Devices** | Connected USB devices, running emulators, and available virtual devices with **Refresh**, **Run Android**, and **Device Logs** actions. Loads asynchronously when you visit the view or press `r`. |
| `4` | **Plugins** | Included, excluded, and unincluded native plugins (**Scan** action) paired with discovered lifecycle hooks, SHA-256 verification status, and **Lock** and **Verify** buttons. |
| `5` | **Config & Fonts** | Resolved `nativescript.config` fields and custom platform blocks paired with scanned `.ttf` and `.otf` font families and CSS `font-weight` values. |
| `6` | **Doctor** | Host OS summary, pass, warn, and fail counts, remediation hints, and **Re-run Doctor** action. Loads cached diagnostics asynchronously on first visit. Press `r` or click **Re-run Doctor** to bypass cache. |

## Non-blocking execution, async refreshes, and cancellation

`packages/ns_tui/src/app.blood` runs a single `terminal.Host` event loop with a 50ms tick interval (`16ms` while subprocess output is actively streaming).

### Live command streaming and `TuiLaunchOptions` flag forwarding

`packages/ns_cli/src/main.blood` passes `TuiLaunchOptions` (`project_dir`, `profile_dir`, `config_name`, `no_hooks`, and `initial_tab`) into `run_tui_with_options`.

Commands launched from quick actions, **Devices**, or the command palette spawn a non-blocking `LiveCommandJob` (`std.sys.IoChild`) in its own process group (`own_group = true`) with stdin closed by re-invoking the current `ns` binary (`std.sys.Process.self_path()`).

`build_cli_subcommand_args_for_state` and `build_cli_args_with_globals` in `packages/ns_tui/src/runner.blood` prepend `--no-local-cli`, `--no-tui`, `--no-color`, `--no-hooks` (when set), `--profile-dir <dir>` (when set), `--config <name>` (when set), and `--path <projectDir>` before the subcommand words and command arguments. Placing global flags first prevents a `--` passthrough separator inside command arguments from swallowing global CLI flags. When `self_path()` is unavailable, `build_fallback_command_request` preserves the same `project_path`, `profile_dir`, `config_name`, and `no_hooks` options on the in-process `CommandRequest`.

Each loop tick polls stdout and stderr non-blockingly (`STREAM_POLL_TIMEOUT_NS = 2_000_000`, 2ms per stream). `flush_stream_bytes_to_state` strips ANSI escapes with `strip_ansi_str`, splits on `\n`, and force-flushes runaway partial lines at `MAX_STREAM_LINE_BYTES = 4096` on valid UTF-8 character boundaries (`safe_utf8_chunk_end`).

### Async background refreshes (`--no-hooks`)

Startup loads persisted preferences and fast local project metadata (`load_project_and_related`, passing `state.config_name` to `ProjectScanner.inspect_project`) so frame 1 renders immediately without waiting on external probes.

Slow environment probes run asynchronously as non-blocking `AsyncRefreshJob` `IoChild` subprocesses constructed by `build_refresh_cli_args` (`ns --no-local-cli --no-tui --no-color --json --no-hooks [--profile-dir <dir>] [--config <name>] [--path <dir>] ...`). Background refreshes always pass `--no-hooks` so visiting **Devices** or **Doctor** never silently executes project hooks:

- **Visiting Devices or refreshing devices (`RefreshDevices`).** Runs `device list --available-devices` in the background and decodes the JSON envelope into `TuiState.devices`.
- **Visiting Doctor (`LoadDoctorCached`) or clicking Re-run Doctor (`RefreshDoctor`).** Runs `doctor all` (or `doctor all --force` to bypass the 5-minute cache) and decodes the JSON envelope into `TuiState.doctor`.
- **Pressing `r` (`RefreshAll`).** Reloads local project metadata and runs both device and cached doctor refreshes concurrently without freezing input.

Async refresh output is capped at `MAX_REFRESH_OUTPUT_BYTES = 2_097_152` (2 MiB). If a refresh subprocess hits that cap, `poll_async_refresh_job` terminates its process tree immediately so the pipe never deadlocks, and `finish_async_refresh_job` logs a warning. If `std.sys.Process.self_path()` is unavailable (for example, during in-process unit tests), `app.blood` falls back to in-process `DeviceBridge`, `DoctorService`, and `CommandExecutor` calls backed by `BufferedProgressSink`.

### Process-tree termination on cancel or exit

Press `x` (or `Ctrl+C` while a command is running) to cancel the active command or `device|log` stream without exiting the TUI. Press `q` (or `Ctrl+C` when idle) to exit.

On cancellation or exit, `terminate_io_child` and `kill_io_child_tree` in `packages/ns_tui/src/runner.blood` terminate the full descendant process tree for the active command and any in-flight refresh jobs before calling `std.sys.IoChild.abort`:

- **On Windows.** Runs `taskkill /T /F /PID <pid>` to terminate the child and any Gradle, Webpack, Vite, or Node grandchildren.
- **On macOS and Linux.** Signals the child's own process group with `kill -s TERM -- -<pid>`, waits up to `50ms` (`wait_within(50_000_000)`), and escalates to `kill -s KILL -- -<pid>` if the process group is still running.

## Keyboard shortcuts

`handle_event` in `packages/ns_tui/src/update.blood` handles all keyboard and paste events:

| Key | Context | Action |
|---|---|---|
| `1` to `6` | Palette closed | Switch directly to views 1 through 6. |
| `Tab` | Palette closed | Move to the next view. |
| `Shift+Tab` | Palette closed | Move to the previous view. |
| `Ctrl+K` or `Ctrl+P` | Global | Open or close the fuzzy command palette indexing all `110` commands. |
| `l` or `L` | Palette closed | Toggle and persist the docked output drawer visibility. |
| `t` | Palette closed | Cycle and persist the active theme (**Noir**, **Blue**, **Light**). |
| `p` | **Overview** view | Run `ns prepare android`. |
| `b` | **Overview** view | Run `ns build android`. |
| `d` | **Overview** view | Switch to **Doctor** and run fresh uncached diagnostics. |
| `j` or `Down` | Palette closed | Move list selection down 1 row, or scroll logs down 1 line on **Run & Build**. |
| `k` or `Up` | Palette closed | Move list selection up 1 row, or scroll logs up 1 line on **Run & Build**. |
| `PgDn` | Palette closed | Move list selection down 5 rows, or scroll logs down 10 lines on **Run & Build**. |
| `PgUp` | Palette closed | Move list selection up 5 rows, or scroll logs up 10 lines on **Run & Build**. |
| `[` or `Ctrl+Up` | Drawer open or **Run & Build** | Scroll output logs up 1 line from any view. |
| `]` or `Ctrl+Down` | Drawer open or **Run & Build** | Scroll output logs down 1 line from any view. |
| `{` or `Ctrl+PgUp` | Drawer open or **Run & Build** | Scroll output logs up one viewport height from any view. |
| `}` or `Ctrl+PgDn` | Drawer open or **Run & Build** | Scroll output logs down one viewport height from any view. |
| `f` | Palette closed | Toggle follow-tail scrolling for output logs. |
| `c` | Palette closed | Clear buffered output logs. |
| `r` | Palette closed | Queue `RefreshAll` to reload project metadata and launch async device and doctor refreshes. |
| `x` or `X` | Command running | Cancel the running command or live `device|log` stream. |
| `Esc` | Palette open | Close the command palette. |
| `Esc` | Palette closed | Dismiss the active toast notice. |
| `Up` or `Down` | Palette open | Move selection through filtered command results. |
| `Left` or `Right` | Palette open | Move the Unicode edit cursor one character left or right. |
| `Home` or `End` | Palette open | Move the edit cursor to the start or end of the query. |
| `Backspace` | Palette open | Delete the Unicode character before the cursor. |
| `Delete` | Palette open | Delete the Unicode character at the cursor. |
| `Enter` | Palette open | Run the selected command. |
| `q` | Palette closed | Terminate any running child processes and quit the TUI. |
| `Ctrl+C` | Global | Cancel the active command if running, or quit the TUI if idle. |

Bracketed paste events while the command palette is open strip ANSI escapes and newlines, then insert text at the current Unicode character cursor via `insert_str_at_char_col`.

## Architecture and verification

### Pure MVU loop and bounded buffers

`packages/ns_tui` depends only on `ns_core` and has zero dependency on `ns_fs`, `ns_infra`, or `ns_platforms`. Every transition in `ns.tui.update.update` is pure and queues side-effect intents in `TuiState.pending_actions` (`PendingAction`).

- `TuiState.logs` retains up to `LOG_MAX_LINES = 4096` sanitized entries and trims in batches of `LOG_TRIM_BATCH = 256` while preserving manual scroll offsets.
- The in-process fallback `BufferedProgressSink` stores up to `PROGRESS_BUFFER_CAP = 4096` `ProgressEvent` values in a `ProgressBuffer` ring and logs a warning showing how many earliest head events were omitted if overflow occurs.

### Headless, runner, and visual tests

`packages/ns_tui/src/tui_tests.blood`, `packages/ns_tui/src/tui_visual_tests.blood`, and `packages/ns_tui/src/tui_runner_tests.blood` exercise all `6` views, theme cycling, drawer resizing and scrolling, Unicode palette cursor editing, `TuiLaunchOptions` and `build_cli_args_with_globals` flag forwarding, `--no-hooks` async refresh arguments and JSON decoding, refresh size-cap termination, process-tree cleanup, `ProgressBuffer` wraparound, ANSI sanitization, and color hygiene using `tui.TestApp.new<ns.tui.state.TuiMsg>`. Run the TUI test suite with:

```powershell
.\scripts\blood.ps1 test -k ns.tui
```

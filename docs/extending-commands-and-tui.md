# Extending commands and the TUI

This guide explains how to add a built-in Blood CLI command, build an out-of-process CLI extension, and extend the interactive terminal UI in `packages/ns_tui`.

## Add a built-in CLI command in Blood

Adding a first-party command updates pure registry metadata in `ns_core`, a command handler in `ns_cli`, and tests across both packages.

### Step 1. Register `CommandSpec` in `ns_core`

Add a `CommandSpec` entry in `packages/ns_core/src/command_registry.blood` inside the helper function for its `CommandCategory` (`Project`, `Platform`, `BuildRun`, `DebugTest`, `PluginHooks`, `Resources`, `Device`, `AppStore`, `Environment`, or `HelpDev`):

```blood
cmds.push(spec(
	"doctor|cache-clear",
	"doctor cache-clear",
	[],
	.Environment,
	"Clears cached environment diagnostics.",
	"ns doctor cache-clear",
	false,
))
```

Use a pipe-delimited canonical `id` (`"group|subcommand"` or `"group|*default"` when the parent word alone invokes the subcommand) and a space-separated `display` string.

### Step 2. Implement the handler with `std.json.Writer` and typed `CliError`

Add the handler function in the matching category module under `packages/ns_cli/src/`:

| Category | Dispatcher module |
|---|---|
| `Project` | `packages/ns_cli/src/cmd_project.blood` |
| `Platform` | `packages/ns_cli/src/cmd_platform.blood` |
| `BuildRun`, `DebugTest` | `packages/ns_cli/src/cmd_build_run.blood` |
| `PluginHooks` | `packages/ns_cli/src/cmd_plugins_hooks.blood` |
| `Device` | `packages/ns_cli/src/cmd_devices.blood` |
| `Resources`, `AppStore`, `Environment`, `HelpDev` | `packages/ns_cli/src/cmd_env_misc.blood` |

Construct structured `--json` payloads with `std.json.Writer` (or `std.json.encode` on `@derive(std.Json)` structs), and attach actionable hints or suggestions to `CliError` failures:

```blood
priv fn handle_doctor_cache_clear(
	use_color: bool,
) -> ns.core.ports.CommandOutcome needs {
	std.sys.Fs,
	ns.core.ports.SettingsStore,
} fails { ns.core.error.CliError } {
	let profile = ns.core.ports.SettingsStore.profile_dir()?
	let cache_path = ns.fs.join_path(profile, "doctor-cache.json")
	if !ns.fs.path_exists(cache_path) {
		fail ns.core.error.CliError.new(
			.Io,
			"NS_CACHE_NOT_FOUND",
			"No doctor cache file exists at $cache_path",
		).with_suggestion("ns doctor")
	}
	ns.fs.remove_file_if_exists(cache_path)?
	let w = std.json.Writer.new()
	w.begin_object()
	w.field_str("removed", cache_path)
	w.end_object()
	ns.core.ports.CommandOutcome {
		exit_code: 0u8,
		summary: ns.cli.output.green("Cleared doctor cache.", use_color),
		data_json: .Some(w.finish()),
	}
}
```

### Step 3. Wire the command in the category dispatcher

`packages/ns_cli/src/dispatch.blood` routes automatically by `CommandSpec.category`. Match your new canonical `command_id` inside the category module's `dispatch` function:

```blood
"doctor|cache-clear" => handle_doctor_cache_clear(use_color)?
```

If you add a Markdown man page at `docs/man_pages/<group>/<slug>.md` (where `<slug>` is `display.replace(" ", "-")`), regenerate `packages/ns_fs/src/embedded_assets.blood` with `node scripts/embed-assets.mjs` so `ns help <command>` displays it offline.

### Step 4. Test via `CommandExecutor`

1. Add routing and argument tests in `packages/ns_core/src/command_tests.blood` and run `.\scripts\blood.ps1 test --engine vm -k ns.core`.
2. Add an end-to-end test in `packages/ns_cli/src/cli_tests.blood` that wires `MemFs`, `FakeProcessState` (`ns.infra.process.ProcessRunnerFake`), and `ns.cli.dispatch.CommandExecutor.Live`, then calls `ns.core.ports.CommandExecutor.execute(CommandRequest { ... })`.

## Build an out-of-process CLI extension

CLI extensions add custom `ns` subcommands without modifying or recompiling `nativescript-cli`. `ExtensionHostLive` in `packages/ns_infra/src/extensions.blood` manages discovery, installation, sandboxing, and execution.

### Managing extensions

Install, list, and uninstall extensions with:

```bash
ns extension install <extensionName>
ns extension list --json
ns extension uninstall <extensionName>
```

`ns extension install` initializes `<profileDir>/extensions/package.json` if absent and installs `<extensionName>` through the resolved package manager (`npm`, `yarn`, `yarn2`, `pnpm`, or `bun`). You can also place a standalone directory directly under `<profileDir>/extensions/<name>/`.

### Extension discovery and manifest schema

`scan_loaded_extensions` scans `<profileDir>/extensions/node_modules/*` first and direct subdirectories of `<profileDir>/extensions/*` second, deduplicating by extension `name`. Each directory must contain `package.json` or `extension.json`.

**Blood native or compiled binary extension (`ExtensionKind.BloodNative`):**

```json
{
	"name": "ns-ext-audit",
	"version": "0.1.0",
	"bloodBinary": "bin/ns-ext-audit",
	"commands": ["audit", "audit licenses"]
}
```

In a `package.json`, place `bloodBinary` and `commands` inside the `"nativescript"` object. On Windows, `ExtensionHostLive` resolves `<bloodBinary>.exe` automatically if the manifest omits `.exe`.

**Node command-map extension (`ExtensionKind.NodeMap`):**

```json
{
	"name": "ns-ext-report",
	"version": "0.1.0",
	"nativescript": {
		"commands": {
			"report": "dist/report.js",
			"report size": "dist/size.js"
		}
	}
}
```

**Node legacy extension (`ExtensionKind.NodeLegacy`):**

Set `"nativescript": { "commands": ["report"] }` and export a function (default export, module export, or `execute`) from `main` (default `index.js`).

### Command routing and environment

When `route_args` returns `.Unknown`, `packages/ns_cli/src/main.blood` converts spaces in the attempted command into `|` (`"audit licenses"` becomes `"audit|licenses"`), strips the matched leading command words with `strip_leading_command_words`, and calls `ExtensionHost.dispatch_extension`.

- Built-in commands always take precedence over extensions.
- If two installed extensions claim the same normalized command, dispatch fails with `NS_EXTENSION_CONFLICT`.
- Every extension receives `NS_EXTENSION_COMMAND`, `NS_CLI_VERSION`, and `NS_PROJECT_DIR` (when invoked inside a project).
- Native binary extensions receive `[command_id, ...remaining_args]` as argv. Node extensions run under `node` with an inline shim calling `fn(args, commandId)`.
- The extension's exit code (`0` to `255`) propagates directly as the `ns` process exit code.

### Sandboxing and containment

`ExtensionHostLive` validates every `bloodBinary`, command script path, and `default_entry` with `ns.fs.resolve_contained_descendant(install_dir, rel_path)`. Paths containing `..` traversal or pointing outside the extension directory fail closed. `uninstall_extension` validates unscoped names with `ns.fs.validate_single_segment` (rejecting leading `-`) and validates both scope and package segments for `@scope/pkg` names.

## Extend `ns_tui`

`packages/ns_tui` implements a Model-View-Update (MVU) architecture over the Blood `tui`, `terminal`, and `ansi` crates. It depends only on `ns_core` and never imports `ns_fs`, `ns_infra`, or `ns_platforms`.

### MVU module layout

| File | Role |
|---|---|
| `packages/ns_tui/src/state.blood` | `TuiTab`, `TuiState`, `TuiMsg`, `PendingAction`, `LogEntry`, Unicode cursor helpers, and `compute_drawer_viewport_h`. |
| `packages/ns_tui/src/update.blood` | Pure `update(mut state, msg) -> tui.Action` and `handle_event(mut state, ev, raw) -> tui.Action`. Never performs I/O. |
| `packages/ns_tui/src/views.blood` | Root Noir Option 1 layout (`render_root`), sidebar rail, docked output drawer, status bar, and command palette overlay. |
| `packages/ns_tui/src/views_tabs.blood` | Individual renderers for all 6 workspace views. |
| `packages/ns_tui/src/theme.blood` | `TuiThemeMode` (`Noir`, `Blue`, `Light`), `NoirPalette`, and `NoirPalette.to_tui_theme`. |
| `packages/ns_tui/src/runner.blood` | Non-blocking `LiveCommandJob` and `AsyncRefreshJob` `IoChild` runners, `ProgressBuffer`, and `build_cli_args_with_globals`. |
| `packages/ns_tui/src/app.blood` | `run_tui` event loop (50ms tick), preference persistence, and `PendingAction` execution. |

### Add a new tab

1. Add a variant to `TuiTab` in `packages/ns_tui/src/state.blood`. Update `TuiTab.label`, `TuiTab.index`, `TuiTab.from_index`, `TuiTab.next`, `TuiTab.prev`, `selected_by_tab` array length, and `TuiState.tab_list_len`.
2. Add a number shortcut in `handle_event` (`packages/ns_tui/src/update.blood`) and any tab-specific `TuiMsg` or `PendingAction` variants needed for lazy loading.
3. Add a `render_<tab>_tab` function in `packages/ns_tui/src/views_tabs.blood`, wire it into the `match state.active_tab` block in `render_root`, and add a sidebar badge in `nav_badge` (`packages/ns_tui/src/views.blood`).
4. If the tab queues a new `PendingAction`, handle it in the `pending_actions` loop inside `run_tui` (`packages/ns_tui/src/app.blood`).

### Add a command palette action

`build_palette_entries` in `packages/ns_tui/src/state.blood` automatically indexes every command in `ns.core.command.default_registry()`. Adding a built-in command to `command_registry.blood` makes it immediately searchable in the `Ctrl+K` or `Ctrl+P` palette with zero TUI code changes.

To add a TUI-only quick action button on a tab, render a clickable pill with `render_action_pill` (`packages/ns_tui/src/views.blood`) that emits `.RunCommand { command_id, args }` or a dedicated `TuiMsg`.

### Spawn non-blocking `IoChild` commands safely

`packages/ns_tui/src/runner.blood` spawns subprocesses by re-invoking the current `ns` binary (`std.sys.Process.self_path()`) in its own process group (`opts.own_group = true`) with stdin closed.

- **Global flags before `--`.** Always build subprocess argv with `build_cli_args_with_globals` (or `build_cli_subcommand_args`). It prepends `--no-local-cli`, `--no-tui`, `--no-color`, any extra globals (such as `--json` and `--profile-dir`), and `--path <projectDir>` before the subcommand words and user `args`, so a `--` separator inside `args` never swallows global flags.
- **Bounded stream flushing.** `poll_live_job` reads stdout and stderr with a 2ms budget (`STREAM_POLL_TIMEOUT_NS = 2_000_000`) per tick. `flush_stream_bytes_to_state` splits on `\n` and force-flushes partial lines at `MAX_STREAM_LINE_BYTES = 4096` without breaking multi-byte UTF-8 sequences (`safe_utf8_chunk_end`). Async refresh jobs cap output at `MAX_REFRESH_OUTPUT_BYTES = 2_097_152` (2 MiB).
- **Clean termination.** `terminate_io_child` sends `SIGTERM`, waits up to 25ms (`wait_within(25_000_000)`), and calls `std.sys.IoChild.abort` so cancelling a job or quitting the TUI leaves zero orphan processes.

### Persist user preferences

`TuiPreferences` in `packages/ns_core/src/ports.blood` stores `theme` (`"noir"`, `"blue"`, or `"light"`) and `drawer_open` (`bool`) in `<profileDir>/tui-prefs.json`. To persist a new preference:

1. Add the field with a default value to `TuiPreferences` in `packages/ns_core/src/ports.blood`.
2. Apply it in the `.ApplyPrefs(prefs)` arm of `update` (`packages/ns_tui/src/update.blood`) and set `state.prefs_dirty = true` in the message arm that mutates it.
3. Serialize it in `persist_tui_prefs_from_state` (`packages/ns_tui/src/app.blood`).

### Write headless and visual TUI tests

`packages/ns_tui/src/tui_tests.blood` and `packages/ns_tui/src/tui_visual_tests.blood` test state transitions, key events, ANSI output, and layout headlessly with `tui.TestApp.new<ns.tui.state.TuiMsg>(cols, rows)`:

```blood
test "custom tab renders cleanly" {
	let state = sample_state()
	let app = tui.TestApp.new<ns.tui.state.TuiMsg>(120u16, 36u16)
	app.rt.set_theme(ns.tui.theme.palette(.Noir).to_tui_theme(.Noir))
	let _ = app.draw { v => ns.tui.views.render_root(state, mut v) }
	assert app.contains("Overview")
	let ansi_out = app.ansi_str()
	assert !ansi_out.contains("232;96;91")
}
```

Run the TUI test suite with:

```powershell
.\scripts\blood.ps1 test -k ns.tui
```

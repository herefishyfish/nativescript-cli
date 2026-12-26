# Architecture

`nativescript-cli` is a 6-package Blood `0.0.23` workspace built around strict package boundaries, compile-time capability checks, and explicit filesystem and process isolation. Compile-time algebraic effects (`service`, `layer`, `provide`) replace the legacy TypeScript `$injector` container, mutable global `$options` bag, and monolithic platform services.

## Package dependency graph and capabilities

Every package declares its exact host capabilities and dependencies in its `package.blood` manifest.

```text
                    ┌────────────────────────────────────────┐
                    │           packages/ns_cli              │
                    │  entry: "ns.cli.main"  (ffi: Ffi {})   │
                    │  caps: [Fs,Env,Stdio,Process,Tty,      │
                    │         Net,Clock,Random,Scheduler]    │
                    └──────┬──────────┬──────────┬───────────┘
                           │          │          │
              ┌────────────┘          │          └────────────┐
              ▼                       ▼                       ▼
┌──────────────────────────┐ ┌──────────────────┐ ┌───────────────────────────┐
│   packages/ns_platforms  │ │ packages/ns_tui  │ │    packages/ns_infra      │
│ caps: [Fs,Env,Process,   │ │ caps: [Env,Fs,   │ │ caps: [Fs,Env,Process,    │
│        Net,Clock,Stdio,  │ │  Process,Tty,    │ │        Clock,Stdio]       │
│        Random]           │ │  Clock,Stdio]    │ │ deps: [ns_core, ns_fs]    │
│ deps: [ns_core, ns_fs,   │ │ ffi: Ffi {}      │ └─────────────┬─────────────┘
│        xml, semver]      │ │ deps: [ns_core,  │               │
└─────────────┬────────────┘ │  tui,terminal,   │               │
              │              │  ansi]           │               │
              │              └────────┬─────────┘               │
              ▼                       │                         ▼
┌─────────────────────────────────────┴─────────────────────────┐
│                       packages/ns_fs                          │
│  caps: [Fs,Env,Process,Clock]   deps: [ns_core]               │
│  Atomic writes, path containment, BOM reads, asset locator    │
└───────────────────────────────┬───────────────────────────────┘
                                │  (ns_tui depends on ns_core directly,
                                ▼   never on ns_fs, ns_infra, or ns_platforms)
                  ┌──────────────────────────┐
                  │    packages/ns_core      │
                  │ caps: []   (100% pure)   │
                  │ test_caps: []            │
                  │ deps: []                 │
                  └──────────────────────────┘
```

Regenerate the workspace file list from the repository root with:

```powershell
Get-ChildItem -Path packages -Recurse -Filter *.blood | Sort-Object FullName
```

### Key architectural invariants

1. **Pure domain core.** `packages/ns_core` declares `caps: []`, `test_caps: []`, and `deps: []`. Every `ns_core` test runs under both `blood test --engine vm` and native `blood test`.
2. **Shared atomic and containment layer.** `packages/ns_fs` owns host-flavor path joins, `resolve_contained_descendant`, `validate_single_segment`, `write_text_atomic`, `write_bytes_atomic` (via `std.sys.Fs.write_atomic`), UTF-8 BOM stripping reads, and CLI asset resolution (`ASSET_*`, `find_assets_root`, `resolve_asset_path`).
3. **Sibling package isolation.** `ns_infra`, `ns_platforms`, and `ns_tui` never depend on one another, and `ns_tui` does not depend on `ns_fs`. Cross-package calls pass only through the 14 `pub service` contracts and closed enums in `packages/ns_core/src/ports.blood`.
4. **No business logic in the TUI.** `packages/ns_tui` implements a deterministic Elm loop (`state`, `update`, `views`, `views_tabs`, `app`) over `tui`, `terminal`, and `ansi`. Commands run through `ns.core.ports.*`, stream output into `BufferedProgressSink` backed by the `4,096`-event `ProgressBuffer` ring (`PROGRESS_BUFFER_CAP = 4096`), and block unbounded `device|log` streams from hanging the interactive session.
5. **Thin composition root.** `packages/ns_cli/src/main.blood` wires every live `layer` inside one `provide { ... }` block with parameterized `ProgressSink.Cli(output_mode, verbose)`, routes commands by `CommandSpec.category` in `packages/ns_cli/src/dispatch.blood`, and wraps `PlatformDriver.Live` with `PlatformDriver.WithHooks`.

## Package responsibilities

| Package | Source modules | Responsibilities |
|---|---|---|
| `ns_core` | `lib`, `util`, `error`, `model`, `config`, `config_parser`, `runtime_pkg`, `gradle_facts`, `plugins`, `hashes`, `command_registry`, `command_router`, `progress`, `ports` | Pure helpers (`strip_utf8_bom`, `encode_sorted_str_map`, `validate_app_id`, `posix_shell_quote`, `escape_single_quoted_js`, `escape_xml_text`, `is_strict_json_number`, `short_hash`), typed `CliError`, open-closed `PlatformKind` and `BundlerKind`, closed port enums (`ExtensionKind`, `HookSource`, `FontFormat`, `NativeLanguage`, `ResourceKind`, `TestFramework`, `TypingsFormat`), sanitized `HookBuildPayload`, static config parser and patcher (`parse_static_config`, `set_static_config_value`), runtime `package.json` projection, `nativescript-gradle.json` schema v1, topological plugin graph, `.nshashes` diffing, 110-command registry and router, Jaro-Winkler suggestions, shell completions, `ProgressSink`, and all 14 `service` contracts. |
| `ns_fs` | `lib` | Host-flavor path joins (`join_path`, `join_path3`, `parent_dir`, `file_basename`), path containment (`resolve_contained_descendant`, `validate_single_segment`), atomic writes (`write_text_atomic`, `write_bytes_atomic`), BOM-stripping reads, recursive copy and remove helpers, clock helpers, and asset lookup (`ASSET_*`, `find_assets_root`, `resolve_asset_path`). |
| `ns_infra` | `lib`, `process`, `settings`, `config_loader`, `package_manager`, `hooks`, `extensions`, `fonts`, `scanner` | `ProcessRunnerLive` (`spawn_io` streaming, `run_raw_inherit` for `inherit_stdio`, Windows `PATHEXT`-first `which`, `build_merged_env_pairs`) and `ProcessRunnerFake`, JSON-preserving `SettingsStoreLive`, hybrid `ConfigLoaderLive`, `PackageManagerLive`, `HookRunnerLive` (`NODE_HOOK_SHIM`, `.ns-hooks.lock.json` runtime verification, hash-based plugin hook updates), `ExtensionHostLive` (containment-checked Blood native and Node extensions), binary SFNT `.ttf` and `.otf` `FontScanner`, and `ProjectScannerLive` (containment-checked `clean_targets`). |
| `ns_platforms` | `lib`, `assets`, `bundler`, `platform_lifecycle`, `android`, `android_gradle`, `apple`, `custom_platform`, `driver`, `devices`, `device_parsers`, `livesync`, `doctor`, `scaffold`, `appstore` | `Bundler.Live` (CSPRNG `NS_HMR_TOKEN`, explicit bundler precedence), `PlatformDriver.Live` and `PlatformDriver.WithHooks` (`HookBuildPayload`, `ORG_GRADLE_PROJECT_*` Gradle signing, Apple `.app` directory copy and `-exportArchive`, containment-checked platform removal), `DeviceBridge.Live` (validated `app_id`, POSIX-quoted `adb shell`, `devicectl`, `simctl`, LiveSync socket operations `7`, `8`, and `9`, simulator container containment), `DoctorService.Live`, `ScaffoldService.Live`, and `AppStoreService.Live` (`@env:*` credentials). |
| `ns_tui` | `lib`, `state`, `update`, `views`, `views_tabs`, `app` | 6-tab Elm workspace, `Ctrl+P` fuzzy command palette, `BufferedProgressSink` over `ProgressBuffer` (`PROGRESS_BUFFER_CAP = 4096`), deferred slow snapshots, and deterministic `tui.TestApp` tests in `tui_tests.blood`. |
| `ns_cli` | `main`, `output`, `dispatch`, `cmd_project`, `cmd_platform`, `cmd_build_run`, `cmd_plugins_hooks`, `cmd_devices`, `cmd_env_misc` | Global flag pre-parsing, strict `--complete` validation, post-help and post-version local-CLI delegation guard, single `provide { ... }` composition root, human and `--json` output envelopes, category-based dispatch, and full `compile`, `prepare`, `build`, `deploy`, `run`, and `debug` pipeline wiring. |

## External toolchain and delegation boundaries

- **Native in Blood.** Project, plugin, font, and hook inspection, static config parsing and patching, `.nshashes` diffing, Gradle schema v1 emission, platform prepare orchestration, doctor checks, project creation, TUI, and CLI routing and completions run natively in Blood.
- **Direct external toolchains.** `gradle`, `gradlew`, `xcodebuild`, `pod`, `adb`, `emulator`, `xcrun simctl`, `xcrun devicectl`, `xcrun altool`, package managers (`npm`, `yarn`, `pnpm`, `bun`), and bundlers (`webpack`, `rspack`, `vite`) run as direct subprocesses.
- **Node and `npx` delegation.** `ns preview` (`@nativescript/preview-cli`), `ns live` (`@nativescript/edge-cli`), `ns generate` (`@angular/cli`), `ns test <platform>` (`vitest`, `karma`, `mocha`, `jasmine`, `qunit`), dynamic `nativescript.config` callbacks, and Node-based hooks and extensions run through Node.js or `npx`.

## Verification tiers

1. **Pure VM unit tests (`ns_core`).** Run `.\scripts\blood.ps1 test --engine vm -k ns.core`.
2. **Workspace check, lint, and native tests.** Run `.\scripts\test.ps1` to execute `blood check`, `blood lint` (zero warnings), and native `blood test` across all 6 packages with `MemFs`, `Env.Fixed`, `Stdio.Capture`, and `ProcessRunnerFake`.
3. **Deterministic TUI tests (`ns_tui`).** `packages/ns_tui/src/tui_tests.blood` exercises `tui.TestApp<TuiMsg>` at `120x40` and `80x24`.
4. **Release build and compiled binary smoke suite.** Run `.\scripts\build.ps1 -Release` followed by `.\scripts\smoke-fixtures.ps1`.

## Extensibility guide

The Blood workspace gives you four clean extension points without modifying unrelated packages.

### 1. Wrap a service with a forwarding layer decorator

Blood `layer` definitions support `..` forwarding, which lets you intercept selected service methods and pass all other methods straight to the inner layer. `PlatformDriver.WithHooks` in `packages/ns_platforms/src/driver.blood` uses this pattern to run lifecycle hooks around `prepare` and `build`:

```blood
pub layer PlatformDriver.WithTiming: ns.core.ports.PlatformDriver
	needs {
		ns.core.ports.PlatformDriver,
		ns.core.progress.ProgressSink,
		std.sys.Clock,
	}
{
	fn build(req: ns.core.ports.BuildRequest) -> ns.core.ports.BuildResult fails { ns.core.error.CliError } {
		let start_ms = ns.fs.now_ms()
		let res = ns.core.ports.PlatformDriver.build(req)?
		let elapsed = ns.fs.now_ms() - start_ms
		ns.core.progress.ProgressSink.emit(.LogLine {
			source: "timing",
			level: .Info,
			text: "Build finished in ${elapsed}ms",
		})
		res
	}

	..
}
```

Register the decorator inside the `provide { ... }` block in `packages/ns_cli/src/main.blood` immediately after the layer it wraps.

### 2. Support a custom platform or custom bundler

`PlatformKind` and `BundlerKind` in `packages/ns_core/src/model.blood` both include a `.Custom(str)` variant, so unknown platform or bundler names flow through the CLI without editing the core enum.

For a custom platform such as `windows` (`PlatformKind.Custom("windows")`), add a matching block in `nativescript.config.ts`:

```ts
export default {
	id: 'org.nativescript.demo',
	appPath: 'src',
	windows: {
		runtimePackageName: '@nativescript/windows',
	},
};
```

`packages/ns_platforms/src/custom_platform.blood` resolves `runtimePackageName` (defaulting to `@nativescript/<name>`), syncs `App_Resources/<name>`, projects `platforms/<name>/app/package.json`, and runs `node_modules/<runtimePackage>/scripts/build.js` during `ns build <name>`.

For a custom bundler, set `bundler: 'my-bundler'` in `nativescript.config.ts`. `packages/ns_platforms/src/bundler.blood` parses it as `BundlerKind.Custom("my-bundler")`, resolves `node_modules/.bin/my-bundler` (or falls back to `npx`), passes `NATIVESCRIPT_BUNDLER` and `NATIVESCRIPT_BUNDLER_ENV`, and runs it with `--platform <name>` and optional `--config` and `--release` flags.

### 3. Author a standalone Blood native CLI extension

You can add new `ns` subcommands as a compiled Blood binary without modifying this repository. Place your binary and an `extension.json` manifest in `<profileDir>/extensions/<extension-name>/`:

```json
{
	"name": "ns-ext-audit",
	"version": "0.1.0",
	"bloodBinary": "bin/ns-ext-audit",
	"commands": ["audit", "audit licenses"]
}
```

Write the extension entrypoint to read the command name from `argv[0]` (after the binary path) or `NS_EXTENSION_COMMAND`, and inspect `NS_PROJECT_DIR` and `NS_CLI_VERSION`:

```blood
namespace ext.audit

pub fn main() -> u8 needs { std.sys.Env, std.sys.Stdio } {
	let args = std.os.args()
	let cmd = std.sys.Env.var("NS_EXTENSION_COMMAND") ?? ""
	let project_dir = std.sys.Env.var("NS_PROJECT_DIR") ?? "."
	let _ = try std.sys.Stdio.write_stdout("Running $cmd in $project_dir (${args.len()} args)\n")
	0u8
}
```

On Windows, `ExtensionHostLive` automatically resolves `bin/ns-ext-audit.exe` when `bloodBinary` omits `.exe`. Both `bloodBinary` and `commands` paths are checked with `resolve_contained_descendant` so entrypoints must stay inside the extension directory. See [docs/hooks-and-extensions.md](docs/hooks-and-extensions.md) for the full extension contract.

### 4. Register a new built-in command

To add a first-party command to `ns`, update three places:

1. Register a `CommandSpec` in `packages/ns_core/src/command_registry.blood`:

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

2. Handle the canonical command ID inside the matching category dispatcher (`packages/ns_cli/src/cmd_env_misc.blood` for `.Environment`, routed automatically by `CommandSpec.category` in `packages/ns_cli/src/dispatch.blood`):

```blood
"doctor|cache-clear" => handle_doctor_cache_clear()?
```

3. Add a Markdown help page at `docs/man_pages/doctor-cache-clear.md` (matching `display.replace(" ", "-")`) so `ns help doctor cache-clear` displays it, and add unit tests in `packages/ns_core/src/command_tests.blood` and `packages/ns_cli/src/cli_tests.blood`.

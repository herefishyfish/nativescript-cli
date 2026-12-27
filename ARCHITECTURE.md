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
                    │  deps: [ns_core, ns_fs, ns_infra,      │
                    │         ns_platforms, ns_tui,          │
                    │         tui, terminal, ansi]           │
                    └──────┬──────────┬──────────┬───────────┘
                           │          │          │
              ┌────────────┘          │          └────────────┐
              ▼                       ▼                       ▼
┌──────────────────────────┐ ┌──────────────────┐ ┌───────────────────────────┐
│   packages/ns_platforms  │ │ packages/ns_tui  │ │    packages/ns_infra      │
│ caps: [Fs,Env,Process,   │ │ caps: [Env,Fs,   │ │ caps: [Fs,Env,Process,    │
│        Net,Clock,Stdio,  │ │  Process,Tty,    │ │        Clock,Stdio]       │
│        Random]           │ │  Clock,Stdio]    │ │ deps: [ns_core, ns_fs]    │
│ ffi: Ffi {}              │ │ ffi: Ffi {}      │ └─────────────┬─────────────┘
│ deps: [ns_core, ns_fs,   │ │ deps: [ns_core,  │               │
│        xml, semver,      │ │  tui, terminal,  │               │
│        image, tar, watch]│ │  ansi]           │               │
└─────────────┬────────────┘ └────────┬─────────┘               │
              │                       │                         │
              ▼                       │                         ▼
┌─────────────────────────────────────┴─────────────────────────┐
│                       packages/ns_fs                          │
│  caps: [Fs,Env,Process,Clock]   deps: [ns_core]               │
│  Atomic writes, path containment, BOM reads, embedded assets  │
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

Regenerate the workspace file list and line counts from the repository root with:

```powershell
Get-ChildItem -Path packages -Recurse -Filter *.blood | Sort-Object FullName | ForEach-Object { "{0,5}  {1}" -f (Get-Content $_.FullName).Count, $_.FullName }
```

### Key architectural invariants

1. **Pure domain core.** `packages/ns_core` declares `caps: []`, `test_caps: []`, and `deps: []`. Every `ns_core` test runs under both `blood test --engine vm` and native `blood test`.
2. **Shared atomic, containment, and embedded asset layer.** `packages/ns_fs` owns host-flavor path joins, `resolve_contained_descendant`, `validate_single_segment`, `write_text_atomic`, `write_bytes_atomic` (via `std.sys.Fs.write_atomic`), UTF-8 BOM stripping reads, per-asset compressed `embedded_assets.blood`, embedded-first shim reads, and asset resolution from `NS_CLI_ASSETS_DIR`, binary ancestors (never `PWD`), or atomic staged cache materialization.
3. **Sibling package isolation.** `ns_infra`, `ns_platforms`, and `ns_tui` never depend on one another, and `ns_tui` does not depend on `ns_fs`. Cross-package calls pass only through the `15` `pub service` contracts in `ns.core.ports` (`packages/ns_core/src/ports.blood` and `packages/ns_core/src/ports_hooks.blood`) plus `ProgressSink` in `packages/ns_core/src/progress.blood`.
4. **Bounded module size.** Every `.blood` file in the workspace stays under `1,000` lines (`packages/ns_infra/src/hooks.blood` is the largest at `944` lines). Legacy monolithic modules (`apple_xcode.blood` and `png.blood`) were removed and decomposed into focused files (`apple_project`, `apple_plist`, `apple_podfile`, `apple_signing`, `devices_hooks`, `ports_hooks`, `images`, `archive`, `config_*`, `pbxproj_*`, and `scaffold_*`).
5. **No business logic in the TUI.** `packages/ns_tui` implements a deterministic Elm loop (`theme`, `state`, `update`, `views`, `views_tabs`, `runner`, `app`) over `tui`, `terminal`, and `ansi`. Interactive commands and slow `--no-hooks` device or doctor refreshes run as non-blocking `IoChild` subprocesses with `TuiLaunchOptions` flag forwarding and process-tree cleanup (`taskkill /T /F` on Windows, process-group `-pid` `SIGTERM` and `SIGKILL` on Unix), while in-process fallbacks stream through `BufferedProgressSink` (`PROGRESS_BUFFER_CAP = 4096`).
6. **Thin composition root.** `packages/ns_cli/src/main.blood` wires every active CLI `layer` inside one `provide { ... }` block with `ProgressSink.Cli(output_mode, verbose, colors.stderr)`, `HookRunnerLive.WithConfig(no_hooks, config_override)`, `DeviceBridge.LiveIn(path_override)`, `CommandExecutor.Styled(colors.stdout)`, and all `5` `WithHooks` forwarding decorators. `LiveSyncEngine.Live` (`packages/ns_platforms/src/livesync_engine.blood`) and `packages/ns_platforms/src/devtools_proxy.blood` are tested library and relay modules in `ns_platforms` rather than layers wired into `main.blood`'s root `provide` block.

## 6-package module inventory

The workspace contains `81` source modules and `39` test modules (`*_tests.blood`) across `6` packages.

| Package | Source modules (excluding `*_tests.blood`) | Responsibilities |
|---|---|---|
| `ns_core` (`24` source, `10` test) | `lib`, `util`, `error`, `model`, `config`, `config_js_val`, `config_lexer`, `config_parser`, `config_eval`, `config_patch`, `runtime_pkg`, `gradle_facts`, `plugins`, `hashes`, `pbxproj`, `pbxproj_lexer`, `pbxproj_ops`, `sourcemap`, `command_registry`, `command_router`, `progress`, `ports`, `ports_hooks`, `test_stubs` | Pure string, shell, XML, JSON, and hash helpers (`strip_utf8_bom`, `encode_sorted_str_map`, `validate_app_id`, `posix_shell_quote`, `escape_single_quoted_js`, `escape_xml_text`, `is_strict_json_number`, `short_hash`), typed `CliError`, open-closed `PlatformKind` and `BundlerKind`, canonical `resolve_host_runner` host map matching, `HookDirective` validation and merging (`ports_hooks.blood`), sanitized `HookBuildPayload`, decomposed static TypeScript and JavaScript config lexer, parser, evaluator, and patcher, decomposed Xcode `project.pbxproj` lexer and mutator, Source Map v3 VLQ decoder, runtime `package.json` projection, `nativescript-gradle.json` schema v1, topological plugin graph, `.nshashes` diffing, `110`-command registry and router with `6` dynamic custom-platform routes, Jaro-Winkler suggestions, shell completions, `ProgressSink`, all `15` `ns.core.ports` service contracts, and test-only `LiveSyncEngine.Stub`. |
| `ns_fs` (`2` source, `1` test) | `lib`, `embedded_assets` | Host-flavor path joins (`join_path`, `join_path3`, `parent_dir`, `file_basename`), path containment (`resolve_contained_descendant`, `validate_single_segment`), atomic writes (`write_text_atomic`, `write_bytes_atomic`), BOM-stripping reads, recursive copy and remove helpers, case-insensitive env lookups (`env_var_ci`, `non_empty_env_any`), clock helpers, per-asset level-9 deflate `embedded_assets.blood` (`125` files, `413,639` uncompressed bytes, hash `8620705da539`), embedded-first shim reads, and atomic staged cache materialization (`materialize_embedded_assets`). |
| `ns_infra` (`9` source, `9` test) | `lib`, `process`, `settings`, `config_loader`, `package_manager`, `hooks`, `extensions`, `fonts`, `scanner` | `ProcessRunnerLive` (`spawn_io` streaming, `run_raw_inherit`, Windows `PATHEXT`-first `which`, `build_merged_env_pairs`) and `ProcessRunnerFake`, JSON-preserving `SettingsStoreLive` (including `tui-prefs.json`), hybrid `ConfigLoaderLive`, `PackageManagerLive`, `HookRunnerLive` and `HookRunnerLive.WithConfig` (embedded `resources/scripts/hook_shim.js`, `.ns-hooks.lock.json` runtime verification, host `runners` map resolution, `pwsh` for `.ps1` on Unix, `NS_HOOK_UNSUPPORTED_OS` for `.bat`/`.cmd`/`.exe` on Unix, `NS_HOOK_DEPTH` and `NS_HOOK_MAX_DEPTH` recursion guards, exclusive `NS_HOOK_RESULT_FILE` plus column-0 stdout fallback, `HookDirective.notes` emission, hash-based plugin hook updates, covered by `hooks_tests.blood` and `hooks_hardening_tests.blood`), `ExtensionHostLive` (containment-checked `BloodNative`, `NodeMap`, and `NodeLegacy` extensions), binary SFNT `.ttf` and `.otf` `FontScanner`, and `ProjectScannerLive` (containment-checked `clean_targets`). |
| `ns_platforms` (`29` source, `13` test) | `lib`, `assets`, `archive`, `images`, `bundler`, `platform_lifecycle`, `android`, `android_gradle`, `android_bundletool`, `apple`, `apple_project`, `apple_plist`, `apple_podfile`, `apple_signing`, `custom_platform`, `driver`, `devices`, `devices_hooks`, `device_parsers`, `devtools_proxy`, `livesync`, `livesync_engine`, `run_session`, `doctor`, `scaffold`, `scaffold_resources`, `scaffold_templates`, `appstore`, `migrate` | Containment-checked `.tgz` extraction (`archive`), PNG icon and splash generation (`images`), `Bundler.Live` and `Bundler.WithHooks` (CSPRNG `NS_HMR_TOKEN`, explicit bundler precedence, `--config` threading), `PlatformDriver.Live` and `PlatformDriver.WithHooks` (Android Gradle, SHA-256 verified `bundletool`, decomposed Apple plist, Podfile, signing, and Xcode project support, cross-platform `custom_platform` host runner maps with `.exe` handling), `DeviceBridge.LiveIn` (`devices`), `DeviceBridge.Live` and `DeviceBridge.WithHooks` (`devices_hooks`), unified `run_session` watch and HMR loop (wired through `Bundler.Live.start_watch_session`), library and relay modules for LiveSync wire frames (`livesync`), `LiveSyncEngine.Live` (`livesync_engine`), and RFC 6455 `devtools_proxy`, plus `DoctorService.Live`, `ScaffoldService.Live` and `ScaffoldService.WithHooks` (`scaffold_resources`, `scaffold_templates`), `AppStoreService.Live` (`@env:*` credentials), and project `migrate`. |
| `ns_tui` (`8` source, `3` test) | `lib`, `theme`, `state`, `update`, `views`, `views_tabs`, `runner`, `app` | Noir Option 1 6-view Elm workspace (`Noir`, `Blue`, and `Light` themes), `Ctrl+K` and `Ctrl+P` fuzzy command palette, dynamic docked output drawer, `TuiLaunchOptions` flag forwarding (`--path`, `--profile-dir`, `--config`, `--no-hooks`), non-blocking `LiveCommandJob` and `--no-hooks` `AsyncRefreshJob` runner with process-tree termination (`taskkill /T /F` on Windows, `-pid` `SIGTERM` and `SIGKILL` on Unix), `BufferedProgressSink` (`PROGRESS_BUFFER_CAP = 4096`), and deterministic tests (`tui_tests.blood`, `tui_visual_tests.blood`, `tui_runner_tests.blood`). |
| `ns_cli` (`9` source, `3` test) | `main`, `output`, `dispatch`, `cmd_project`, `cmd_platform`, `cmd_build_run`, `cmd_plugins_hooks`, `cmd_devices`, `cmd_env_misc` | Global flag pre-parsing (preserving delegated command flags), strict `--complete` validation, TTY-aware color policy, post-help and post-version local-CLI delegation guard, single `provide { ... }` composition root, human and `--json` output envelopes, `CommandExecutor.Styled`, `CommandExecutor.Live`, `CommandExecutor.WithHooks` (error-path `after-*` hooks with `errorCode` and unregistered-command skip), category-based dispatch, and full `compile`, `prepare`, `build`, `deploy`, `run`, `debug`, and watch pipeline wiring. |

## Forwarding hook layers (3-tier hook pipeline)

`packages/ns_cli/src/main.blood` composes five Blood `..` forwarding decorators right after the live layers they wrap. Each decorator intercepts only the methods that fire hooks and forwards every other method unchanged:

1. **`Bundler.WithHooks` (`packages/ns_platforms/src/bundler.blood`)** wraps `Bundler.Live` to fire `before-prepareJSApp` and `after-prepareJSApp` around `compile`, merging validated `extraEnv` and `extraArgs` directives into `BundleRequest`.
2. **`PlatformDriver.WithHooks` (`packages/ns_platforms/src/driver.blood`)** wraps `PlatformDriver.Live` to fire `before-platformAdd`, `after-platformAdd`, `before-cleanApp`, `after-cleanApp`, `before-shouldPrepare` (honoring `skip: true`), `before-prepare`, `after-prepare`, `before-build<Suffix>`, and `after-build<Suffix>` (using sanitized `HookBuildPayload`).
3. **`DeviceBridge.WithHooks(path_override)` (`packages/ns_platforms/src/devices_hooks.blood`)** wraps `DeviceBridge.LiveIn(path_override)` to fire `before-deploy` and `after-deploy` around `install_app` and `before-debug` and `after-debug` around `start_debug` whenever a project root resolves.
4. **`ScaffoldService.WithHooks` (`packages/ns_platforms/src/scaffold.blood`)** wraps `ScaffoldService.Live` to fire `after-createProject` in the newly created project directory.
5. **`CommandExecutor.WithHooks` (`packages/ns_cli/src/dispatch.blood`)** wraps `CommandExecutor.Styled(colors.stdout)` to run Tier 2 generic command middleware (`before-command`, `before-<slug>`, `after-<slug>`, `after-command`), skipping unregistered typo commands, `hooks|*` commands, and out-of-project invocations, and firing `after-*` cleanup hooks with `errorCode` even when the wrapped command returns `Err(CliError)`.

In addition, `bundle_and_prepare` in `packages/ns_cli/src/cmd_build_run.blood` evaluates `before-shouldPrepare` and fires `before-prepareNativeApp` and `after-prepareNativeApp` (unless `--skip-native` is passed), and `run_watch_loop` in `packages/ns_platforms/src/run_session.blood` fires `before-watch`, `before-watchPatterns` (merging `extraWatchPatterns`), `before-checkForChanges` (honoring `skip: true`), `before-liveSync`, and `after-liveSync`. See [docs/hooks-and-extensions.md](docs/hooks-and-extensions.md) for the complete hook contract and `HookDirective` security rules.

## Unified watch, HMR, and LiveSync library modules

Watch-mode LiveSync and hot module replacement are wired into the CLI through `run_session.blood`, while `livesync.blood`, `livesync_engine.blood`, and `devtools_proxy.blood` provide tested library and relay building blocks inside `packages/ns_platforms`:

- **Wired CLI watch and HMR loop (`run_session.blood`).** Called by `Bundler.Live.start_watch_session` in `packages/ns_cli/src/main.blood` during `ns run --watch` and `--hmr`. Before watching, `setup_hmr_session` resolves the platform directory, writes Android's cleartext debug manifest for Vite HMR when needed, and sets up `adb reverse` (`setup_vite_hmr_origin`). The loop snapshots source and output trees with `snapshot_tree_with_patterns` (applying `extraWatchPatterns` and `!`-excludes), suppresses self-written mtime churn (`record_own_write`), recompiles through `Bundler.compile` (propagating `config_override`) so only compiled output artifacts sync to the device, recovers from transient compile or sync errors instead of aborting, and exits cleanly on `SIGINT` or `SIGTERM` via `std.sys.Signals`.
- **Library module for LiveSync transport (`livesync.blood` and `livesync_engine.blood`).** Implements `LiveSyncEngine.Live` (not wired into `main.blood`'s root `provide` block), `.nshashes.livesync` incremental hash manifests, Android TCP LiveSync binary frames (`7`, `8`, and `9`) over `adb forward`, Apple simulator container sync with strict containment, and `DebugProxy` linear handle lifecycle management.
- **Library module for DevTools relay (`devtools_proxy.blood`).** Implements a localhost-only (`127.0.0.1`) RFC 6455 WebSocket handshake and frame relay with strict `Sec-WebSocket-Key`, header-size (`16 KiB`), payload-size (`64 MiB`), and localhost `Origin` validation, paired with `packages/ns_core/src/sourcemap.blood` for Source Map v3 VLQ coordinate remapping. `devtools_proxy.blood` is a tested library and relay module rather than a layer wired into `main.blood`.

## Embedded asset archive

`scripts/embed-assets.mjs` compiles all `125` files from `7` asset roots into `packages/ns_fs/src/embedded_assets.blood` as individually compressed (level-9 deflate), base64-encoded match arms keyed by normalized path, plus a 12-character SHA-256 manifest digest (`EMBEDDED_ASSETS_HASH = "8620705da539"`, `413,639` uncompressed bytes).

- Internal executable shims (`resources/scripts/hook_shim.js` and `resources/scripts/config_eval_shim.js`) load through `read_embedded_asset_bytes` and `resolve_embedded_asset_text`, which prefer the compiled-in archive and allow only an explicit `NS_CLI_ASSETS_DIR` override.
- External tool directories such as `vendor/gradle-plugin` resolve through `resolve_asset_path`, which checks `NS_CLI_ASSETS_DIR`, walks upward from `self_path()` (never trusting `PWD` or the current working directory), and falls back to atomic staged materialization (`materialize_embedded_assets`) under `<cacheRoot>/<EMBEDDED_ASSETS_HASH>/` (failing closed with `NS_CACHE_DIR_MISSING` if no user cache root is set).

See [docs/installation-and-releases.md](docs/installation-and-releases.md) for the exact asset roots and regeneration command.

## External toolchain and delegation boundaries

- **Native in Blood.** Project, plugin, font, and hook inspection, static config parsing and patching, `.nshashes` diffing, Gradle schema v1 emission, PNG icon and splash generation, `.tgz` template extraction, Apple `.pbxproj`, `.plist`, and `Podfile` editing, unified watch and HMR (`run_session.blood`), doctor checks, project creation, TUI, and CLI routing and completions run natively in Blood. `livesync_engine.blood` and `devtools_proxy.blood` also live natively in `ns_platforms` as tested library and relay modules.
- **Direct external toolchains.** `gradle`, `gradlew`, SHA-256 verified `bundletool`, `xcodebuild`, `pod`, `adb`, `emulator`, `xcrun simctl`, `xcrun devicectl`, `xcrun altool`, package managers (`npm`, `yarn`, `pnpm`, `bun`), and bundlers (`webpack`, `rspack`, `vite`) run as direct subprocesses.
- **Node and `npx` delegation.** `ns preview` (`@nativescript/preview-cli`), `ns live` (`@nativescript/edge-cli`), `ns generate` (`@angular/cli`), `ns test <platform>` (`vitest`, `karma`, `mocha`, `jasmine`, `qunit`), dynamic `nativescript.config` callbacks, and Node-based hooks and extensions run through Node.js or `npx`.

## Verification tiers

At the current tree, the workspace includes `224` Blood test blocks across `39` test modules (`56` in `ns_core`, `8` in `ns_fs`, `41` in `ns_infra`, `79` in `ns_platforms`, `23` in `ns_tui`, and `17` in `ns_cli`). Regenerate the count from the repository root with:

```powershell
(Select-String -Path (Get-ChildItem packages -Recurse -Filter *.blood).FullName -Pattern '^\s*test\s+"').Count
```

Run all four verification tiers:

1. **Pure VM unit tests (`ns_core`).** Run `.\scripts\blood.ps1 test --engine vm -k ns.core` (`56` tests).
2. **Workspace check, lint, and native tests.** Run `.\scripts\test.ps1` to execute `blood check`, `blood lint` (zero warnings), and all `224` native `blood test` blocks across all `6` packages with `MemFs`, `Env.Fixed`, `Stdio.Capture`, and `ProcessRunnerFake`.
3. **Deterministic TUI tests (`ns_tui`).** `packages/ns_tui/src/tui_tests.blood`, `packages/ns_tui/src/tui_visual_tests.blood`, and `packages/ns_tui/src/tui_runner_tests.blood` exercise `tui.TestApp<TuiMsg>` at `120x40` and `80x24`, subprocess flag forwarding, `--no-hooks` refreshes, and process-tree termination.
4. **Release build and compiled binary smoke suite.** Run `.\scripts\build.ps1 -Release` followed by `.\scripts\smoke-fixtures.ps1`.

## Extensibility guide

The Blood workspace exposes four clean extension points without modifying unrelated packages. For complete walkthroughs, see [docs/README.md](docs/README.md).

### 1. Wrap a service with a forwarding layer decorator

Blood `layer` definitions support `..` forwarding, which intercepts selected service methods and passes all other methods straight to the inner layer. All five `WithHooks` decorators use this pattern:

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

`PlatformKind` and `BundlerKind` in `packages/ns_core/src/model.blood` both include a `.Custom(str)` variant, so unknown platform or bundler names flow through the CLI without editing the core enum. See [docs/extending-platforms.md](docs/extending-platforms.md) for out-of-process custom platform runners (`runners` host maps, `buildBinary`, `runnerBinary`, and `scripts/*.js`) and native Blood adapters.

For a custom bundler, set `bundler: 'my-bundler'` in `nativescript.config.ts`. `packages/ns_platforms/src/bundler.blood` parses it as `BundlerKind.Custom("my-bundler")`, resolves `node_modules/.bin/my-bundler` (or falls back to `npx`), passes `NATIVESCRIPT_BUNDLER` and `NATIVESCRIPT_BUNDLER_ENV`, and runs it with `--platform <name>` and optional `--config` and `--release` flags.

### 3. Author a standalone Blood native CLI extension

Add new `ns` subcommands as a compiled Blood binary without modifying this repository by placing your binary and an `extension.json` manifest in `<profileDir>/extensions/<extension-name>/`. On Windows, `ExtensionHostLive` resolves `.exe` automatically, and `resolve_contained_descendant` enforces path containment on every entrypoint. See [docs/hooks-and-extensions.md](docs/hooks-and-extensions.md) and [docs/extending-commands-and-tui.md](docs/extending-commands-and-tui.md) for the full extension contract and walkthrough.

### 4. Register a new built-in command or TUI tab

To add a first-party command, register a `CommandSpec` in `packages/ns_core/src/command_registry.blood`, handle the canonical command ID in the matching category dispatcher under `packages/ns_cli/src/`, add a Markdown man page under `docs/man_pages/` and run `node scripts/embed-assets.mjs`, and test through `CommandExecutor`. See [docs/extending-commands-and-tui.md](docs/extending-commands-and-tui.md) for complete examples covering both CLI commands and `ns_tui` views.

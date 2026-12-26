# Architecture

`nativescript-cli` is a 6-package Blood (`v0.0.23`) workspace designed from first principles around **SOLID**, **least-privilege capabilities**, and **defense-in-depth filesystem/process boundaries**, replacing the legacy TypeScript `$injector` container, mutable global `$options` bag, and monolithic platform services with compile-time verified algebraic effects (`service`, `layer`, `provide`).

---

## 1. Package Dependency DAG & Capability Matrix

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
                                ▼   never on ns_fs / ns_infra / ns_platforms)
                  ┌──────────────────────────┐
                  │    packages/ns_core      │
                  │ caps: []   (100% PURE!)  │
                  │ test_caps: []            │
                  │ deps: []                 │
                  └──────────────────────────┘
```

### Key Architectural Invariants

1. **Pure Domain Core (`packages/ns_core`, `caps: []`):** Contains zero host capabilities and zero external dependencies. Every `ns_core` test runs under both `blood test --engine vm` and native `blood test`.
2. **Shared Atomic & Containment Layer (`packages/ns_fs`):** Single source of truth for host-flavor path joins, `resolve_contained_descendant`, `validate_single_segment`, `write_text_atomic`/`write_bytes_atomic` (`std.sys.Fs.write_atomic`), UTF-8 BOM-stripping reads, and runtime asset lookup (`ASSET_*`, `find_assets_root`, `resolve_asset_path`).
3. **Strict Sibling Isolation (Dependency Inversion):** `ns_infra`, `ns_platforms`, and `ns_tui` **never** depend on each other (`ns_tui` also never depends on `ns_fs`) — all cross-cutting interactions pass exclusively through the 14 segregated `pub service` ports and closed enums defined in `packages/ns_core/src/ports.blood`.
4. **Zero Business Logic in TUI (`packages/ns_tui`):** Implements a pure Elm loop (`state` / `update` / `views`) over `tui` + `terminal` + `ansi`, invoking CLI use-cases strictly via `ns.core.ports.*`, using a lossless ring buffer (`RingLogBuffer`) and guarding long-running streaming commands (`device|log`) from hanging the interactive UI.
5. **Thin Composition Root (`packages/ns_cli`):** Wires every live `layer` inside a single `provide { ... }` block in `packages/ns_cli/src/main.blood` (with parameterized `ProgressSink.Cli(output_mode, verbose)`), routes commands by `CommandSpec.category` in `dispatch.blood`, and wraps `PlatformDriver.Live` with `PlatformDriver.WithHooks`.

---

## 2. Package Responsibilities

| Package | Modules | Responsibilities |
|---|---|---|
| **`ns_core`** | `util`, `error`, `model`, `config`, `config_parser`, `runtime_pkg`, `gradle_facts`, `plugins`, `hashes`, `command_registry`, `command_router`, `progress`, `ports` | Pure helpers (`strip_utf8_bom`, `encode_sorted_str_map`, `validate_app_id`, `posix_shell_quote`, `escape_single_quoted_js`, `escape_xml_text`, `is_strict_json_number`, `short_hash`), typed `CliError`, open-closed `PlatformKind`/`BundlerKind`, closed port enums (`ExtensionKind`, `HookSource`, `FontFormat`, `NativeLanguage`, `ResourceKind`, `TestFramework`, `TypingsFormat`), sanitized `HookBuildPayload`, unified static TS/JS/JSON lexer/transcoder/patcher (`parse_static_config`, `set_static_config_value`), runtime `package.json` projection, `nativescript-gradle.json` schema v1, topological plugin graph, `.nshashes` diff + SHA-256/MD5 hex, 110-command registry/router/arg-parser/Jaro-Winkler suggestions/completions, `ProgressSink`, and all 14 segregated `service` contracts. |
| **`ns_fs`** | `lib` | Host-flavor path joins (`join_path`, `join_path3`, `parent_dir`, `file_basename`), path containment (`resolve_contained_descendant`, `validate_single_segment`), atomic writes (`write_text_atomic`, `write_bytes_atomic`), BOM-stripping reads, recursive copy/remove/hash helpers, clock helpers, and preserved CLI asset resolution (`ASSET_*`, `find_assets_root`, `resolve_asset_path`). |
| **`ns_infra`** | `lib`, `process`, `settings`, `config_loader`, `package_manager`, `hooks`, `extensions`, `fonts`, `scanner` | `ProcessRunnerLive` (`spawn_io` streaming, `run_raw_inherit` for `inherit_stdio`, Windows `PATHEXT`-first `which`) & `ProcessRunnerFake`, typed JSON-preserving `SettingsStoreLive`, hybrid `ConfigLoaderLive` (native static first, lexer-aware Node dynamic fallback), `PackageManagerLive`, `HookRunnerLive` (`NS_HOOK_ARGS`-only shim, `.ns-hooks.lock.json` pre-execution verification, stale hook updates), `ExtensionHostLive` (containment-checked Blood native + Node extensions), pure binary SFNT `.ttf`/`.otf` `FontScanner`, and `ProjectScannerLive` (containment-checked `clean_targets`). |
| **`ns_platforms`** | `assets`, `bundler`, `platform_lifecycle`, `android`, `android_gradle`, `apple`, `custom_platform`, `driver`, `devices`, `device_parsers`, `livesync`, `doctor`, `scaffold`, `appstore` | Polymorphic `Bundler.Live` (CSPRNG `NS_HMR_TOKEN`, explicit-bundler precedence), `PlatformDriver.Live` + `PlatformDriver.WithHooks` (sanitized `HookBuildPayload`, env-var Gradle signing, Apple `.app` dir copy & `-exportArchive`, containment-checked platform removal), `DeviceBridge.Live` (validated `app_id`, POSIX-quoted `adb shell`, `devicectl` + `simctl` + LiveSync socket ops `7/8/9`, simulator container containment), native `DoctorService.Live`, `ScaffoldService.Live`, and `AppStoreService.Live` (`@env:*` credentials). |
| **`ns_tui`** | `state`, `update`, `views`, `views_tabs`, `app` | Elm-architecture 6-tab workspace + `Ctrl+P` fuzzy command palette + lossless ring-buffered `ChannelProgressSink` + deterministic `tui.TestApp` suite. |
| **`ns_cli`** | `main`, `output`, `dispatch`, `cmd_project`, `cmd_platform`, `cmd_build_run`, `cmd_plugins_hooks`, `cmd_devices`, `cmd_env_misc` | Global flag pre-parsing (preserving `-p`/`-c` for delegated passthrough commands), strict `--complete` validation, post-help/version local-CLI delegation guard, single `provide { ... }` composition root, Human & JSON output envelopes (with redacted `proxy` JSON), category-based dispatch, and full `compile` -> `prepare` -> `build` -> `deploy` -> `run`/`debug` pipeline wiring. |

---

## 3. External Toolchain & Delegator Boundaries

- **Native in Blood:** Project/plugin/font/hook inspection, static config parsing/patching, `.nshashes` diffing, Gradle schema v1 facts, Android/Apple/custom prepare orchestration, doctor diagnostics, scaffolding, TUI, and CLI routing/completions.
- **Direct Native Toolchains:** `gradle`/`gradlew`, `xcodebuild`, `pod`, `adb`, `emulator`, `xcrun simctl`/`devicectl`/`altool`, configured package manager (`npm`/`yarn`/`pnpm`/`bun`), and configured bundler (`webpack`/`rspack`/`vite`).
- **Node / `npx` Delegators:** `ns preview` (`@nativescript/preview-cli`), `ns live` (`@nativescript/edge-cli`), `ns generate` (`@angular/cli`), `ns test <platform>` (`vitest`/`karma`/`mocha`/`jasmine`/`qunit`), dynamic JS/TS `nativescript.config` callbacks, and Node-based hooks/extensions.

---

## 4. Verification Tiers

1. **Pure VM Unit Tests (`ns_core`):** `.\scripts\blood.ps1 test --engine vm -k ns.core`
2. **Workspace Integration Tests (`ns_core`, `ns_fs`, `ns_infra`, `ns_platforms`, `ns_tui`, `ns_cli`):** `.\scripts\test.ps1` (`blood check`, `blood lint` with 0 findings, native `blood test` using `MemFs`, `Env.Fixed`, `Stdio.Capture`, `ProcessRunnerFake`)
3. **Deterministic TUI Tests (`ns_tui`):** `tui.TestApp<TuiMsg>` at `120x40` and `80x24`
4. **Release Build & Compiled Binary Smoke/Security Suite:** `.\scripts\build.ps1 -Release` + `.\scripts\smoke-fixtures.ps1`

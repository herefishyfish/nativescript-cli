# Architecture

`nativescript-cli` is a 5-package Blood (`v0.0.23`) workspace designed from first principles around **SOLID** and **least-privilege capabilities**, replacing the legacy TypeScript `$injector` container, mutable global `$options` bag, and monolithic platform services with compile-time verified algebraic effects (`service`, `layer`, `provide`).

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
│        Net,Clock,Stdio]  │ │  Process,Tty,    │ │        Clock,Stdio]       │
│ deps: [ns_core,          │ │  Clock,Stdio]    │ │ deps: [ns_core]           │
│        xml, semver]      │ │ ffi: Ffi {}      │ └─────────────┬─────────────┘
└─────────────┬────────────┘ │ deps: [ns_core,  │               │
              │              │  tui,terminal,   │               │
              │              │  ansi]           │               │
              │              └────────┬─────────┘               │
              └───────────────────────┼─────────────────────────┘
                                      ▼
                        ┌──────────────────────────┐
                        │    packages/ns_core      │
                        │ caps: []   (100% PURE!)  │
                        │ test_caps: []            │
                        │ deps: []                 │
                        └──────────────────────────┘
```

### Key Architectural Invariants

1. **Pure Domain Core (`packages/ns_core`, `caps: []`):** Contains zero host capabilities and zero external dependencies. Every `ns_core` test runs under both `blood test --engine vm` and native `blood test`.
2. **Strict Sibling Isolation (Dependency Inversion):** `ns_infra`, `ns_platforms`, and `ns_tui` **never** depend on each other — all cross-cutting interactions pass exclusively through the 14 segregated `pub service` ports defined in `packages/ns_core/src/ports.blood`.
3. **Zero Business Logic in TUI (`packages/ns_tui`):** Implements a pure Elm loop (`state` / `update` / `views`) over `tui` + `terminal` + `ansi`, invoking CLI use-cases strictly via `ns.core.ports.{ProjectScanner, DeviceBridge, HookRunner, DoctorService, CommandExecutor}` and tested headlessly via `tui.TestApp<TuiMsg>`.
4. **Thin Composition Root (`packages/ns_cli`):** Wires every live `layer` inside a single `provide { ... }` block in `packages/ns_cli/src/main.blood`, including the `PlatformDriver.WithHooks` forwarding decorator (`..`) and `terminal` FFI host services (`HostSys`, `TermWakeCtlSys`, `Libc`, `ExitCleanup`) around `ns.tui.app.run_tui`.

---

## 2. Package Responsibilities

| Package | Modules | Responsibilities |
|---|---|---|
| **`ns_core`** | `error`, `model`, `config`, `runtime_pkg`, `gradle_facts`, `plugins`, `hashes`, `command`, `progress`, `ports` | Typed `CliError`, open-closed `PlatformKind`/`BundlerKind`, native static TS/JS/JSON config parser (`parse_static_config`), runtime `package.json` projection, `nativescript-gradle.json` schema v1, topological plugin graph (`@nativescript/core` closure first), `.nshashes` diff + SHA-256/MD5 hex, 110-command registry/router/Jaro-Winkler suggestions/completions, `ProgressSink`, and all 14 segregated `service` contracts. |
| **`ns_infra`** | `process`, `settings`, `config_loader`, `package_manager`, `hooks`, `extensions`, `fonts`, `scanner` | `ProcessRunnerLive` (`spawn_io` streaming + Windows `PATHEXT` `which`) & `ProcessRunnerFake`, cross-platform profile `SettingsStoreLive`, hybrid `ConfigLoaderLive` (native static first, Node dynamic fallback only for callbacks/imports), `PackageManagerLive` (`npm\|yarn\|yarn2\|pnpm\|bun`), `HookRunnerLive` (`list\|install\|lock\|verify`), `ExtensionHostLive` (Blood native + legacy Node), pure binary SFNT `.ttf`/`.otf` `FontScanner`, and `ProjectScannerLive`. |
| **`ns_platforms`** | `assets`, `bundler`, `android`, `apple`, `custom_platform`, `driver`, `devices`, `doctor`, `scaffold`, `appstore` | Preserved asset resolution, polymorphic `Bundler.Live` (`webpack\|rspack\|vite\|custom`), `PlatformDriver.Live` + `PlatformDriver.WithHooks` across Android (Gradle + schema v1 facts + `vendor/gradle-plugin` AAR builds + `bundletool`), Apple (iOS/visionOS/tvOS `xcodebuild`/`pod`/SPM), and open `.Custom(name)` platforms (`@nativescript/windows`, etc.), `DeviceBridge.Live` (`adb`/AVD/Android LiveSync binary socket ops `7/8/9` + `simctl`/`devicectl`), native `DoctorService.Live` replacing `@nativescript/doctor`, `ScaffoldService.Live`, and `AppStoreService.Live`. |
| **`ns_tui`** | `state`, `update`, `views`, `views_tabs`, `app` | Elm-architecture 6-tab workspace + `Ctrl+P` fuzzy command palette + `ChannelProgressSink` bridging `ProgressEvent`s into a virtualized `tui.VList` log viewport + deterministic `tui.TestApp` suite. |
| **`ns_cli`** | `main`, `output`, `dispatch`, `cmd_project`, `cmd_platform`, `cmd_build_run`, `cmd_plugins_hooks`, `cmd_devices`, `cmd_env_misc` | Global flag pre-parsing, local-CLI delegation guard, `provide { ... }` composition root, Human & JSON output envelopes, and 6 thin category dispatch modules covering all 110 registered commands. |

---

## 3. Extensibility Points (Open / Closed)

- **Custom Platforms (e.g., Windows, Desktop):** `PlatformKind.Custom(name)` routes through `ns.platforms.custom_platform` without modifying core command pipelines. Projects declaring custom blocks in `nativescript.config.ts` (such as `windows: {}`) are preserved automatically in `NativeScriptConfig.custom_blocks_raw_json`.
- **Custom Bundlers:** `BundlerKind.Custom(name)` delegates cleanly via `Bundler.Live` without hardcoded `if (isVite)` checks in commands.
- **Decorator Layers (`..` Forwarding):** Cross-cutting behavior (hooks, tracing, caching) wraps existing services via `layer S.Wrap: S needs { S, ... } { ... .. }` — see `PlatformDriver.WithHooks` in `packages/ns_platforms/src/driver.blood`.
- **Lifecycle Hooks:** Project `hooks/<event>/*` scripts and inline `nativescript.config` `hooks[]` entries execute via `HookRunner`, with SHA-256 tamper verification (`ns hooks lock` / `ns hooks verify`).
- **CLI Extensions:** Installed into `<profileDir>/extensions/`; supports both compiled native Blood binaries (`nativescript.bloodBinary`) and legacy Node.js extensions (`nativescript.commands`).

---

## 4. Verification Tiers

1. **Pure VM Unit Tests (`ns_core`):** `.\scripts\blood.ps1 test --engine vm -k ns.core`
2. **Workspace Integration Tests (`ns_infra`, `ns_platforms`, `ns_cli`):** `.\scripts\test.ps1` (`blood check`, `blood lint` with 0 findings, native `blood test` using `MemFs`, `Env.Fixed`, `Stdio.Capture`, `ProcessRunnerFake`)
3. **Deterministic TUI Tests (`ns_tui`):** `tui.TestApp<TuiMsg>` at `120x40` and `80x24`
4. **Compiled Binary Read-Only Fixture Smoke Tests:** `.\scripts\build.ps1` + `.\scripts\smoke-fixtures.ps1`

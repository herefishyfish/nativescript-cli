# NativeScript CLI

NativeScript CLI (`ns`) creates, configures, builds, deploys, and debugs native Android, iOS, visionOS, tvOS, and custom platform applications from a single TypeScript or JavaScript codebase.

This branch rewrites `ns` in [Blood](https://github.com/anomalyco/blood) (`0.0.26`) as a single self-contained native executable across a 6-package workspace (`ns_core`, `ns_fs`, `ns_infra`, `ns_platforms`, `ns_tui`, and `ns_cli`). The rewrite removes Node.js cold-start overhead for local commands, enforces compile-time host capabilities, hardens filesystem and subprocess boundaries, ships a 3-tier hook architecture, and adds an interactive Noir terminal workspace (`ns tui`).

The legacy Node.js and TypeScript v9.2.2 CLI remains preserved on the `legacy-ts-v9.2.2` git branch.

## Why the Blood rewrite matters

Comparing the release Blood binary (`target/ns.exe`) against the compiled `legacy-ts-v9.2.2` CLI on Windows x64 (Ryzen 7 7800X3D, Node.js `v26.15.1`) shows two concrete gains:

- **Single native executable.** The full-featured Blood `0.0.26` release binary (`target/ns.exe`, including the Noir TUI, SIMD `image`, `tar`, `watch`, 3-tier hooks, and `125` embedded runtime assets totaling `413,639` uncompressed bytes) is `1` file at `5.57 MiB` (`5,837,824` bytes). The production-pruned legacy CLI (`dist/` plus `node_modules/` after `npm prune --omit=dev`) occupies `144.53 MiB` across `11,551` files (`26.0x` larger).
- **Faster local commands.** Across apples-to-apples local workloads, the Blood binary runs `19.05x` to `21.65x` faster at p50 on static commands and arrow-callback `defineConfig` (`36` to `42 ms` vs `688` to `868 ms`), and `7.97x` faster on arbitrary dynamic `defineConfig` blocks (`114 ms` vs `910 ms`).

Long native builds still spend most of their time inside external tools. On a `15` to `45 s` Gradle or Webpack build, removing `0.7` to `0.8 s` of CLI startup cuts total build time by `2%` to `5%`. The largest time savings appear in short commands, config reads, plugin scans, editor integrations, and CI scripts. See [docs/benchmarks.md](docs/benchmarks.md) for the full dataset and methodology.

## Installation

Install the native `ns` executable with the hardened platform installers or through the optional npm wrapper. All three installers enforce HTTPS TLS 1.2+ (`--proto-redir '=https'`), tag-pinned `latest` resolution, fail-closed SHA-256 verification against `SHA256SUMS.txt`, Zip-Slip validation on Windows archives, and strict repository and version validation. See [docs/installation-and-releases.md](docs/installation-and-releases.md) for offline overrides and all flags.

### Windows (`scripts/install.ps1`)

Download the latest Windows release archive, verify `SHA256SUMS.txt`, and install `ns.exe`, `tns.cmd`, and `nativescript.cmd` into `%LOCALAPPDATA%\NativeScript\bin`:

```powershell
# Install latest GitHub release
.\scripts\install.ps1 -AddToPath

# Install a locally compiled target\ns.exe and add it to your User PATH
.\scripts\install.ps1 -Local -AddToPath
```

### macOS and Linux (`scripts/install.sh`)

Detect your OS and CPU architecture, verify `SHA256SUMS.txt`, and install `ns`, `tns`, and `nativescript` symlinks into `~/.local/bin` (or `$NS_INSTALL_DIR`):

```bash
# Install latest GitHub release
sh scripts/install.sh

# Install a locally compiled binary
sh scripts/install.sh --local ./target/ns
```

### Optional npm wrapper (`packaging/npm`)

If you prefer installing through npm, `packaging/npm` provides `@nativescript/cli-blood`. It registers `ns`, `tns`, `nativescript`, and `nsc` shims with zero runtime dependencies and caches the verified native binary in a repository-scoped, tag-resolved cache directory. Set `NS_CLI_BIN` to point the launcher at a local binary. See [packaging/npm/README.md](packaging/npm/README.md) for options.

## Quick start

Use the PowerShell workspace scripts in `scripts/` to run checks, build `target/ns.exe`, and verify real NativeScript projects. The workspace includes `226` native Blood tests across `39` test modules (`56` pure VM tests in `ns_core`, `8` in `ns_fs`, `43` in `ns_infra`, `79` in `ns_platforms`, `23` in `ns_tui`, and `17` in `ns_cli`).

```powershell
# Run workspace check, lint (0 warnings), and all 226 native Blood tests
.\scripts\test.ps1

# Run all 56 pure VM tests in ns_core (zero host capabilities)
.\scripts\blood.ps1 test --engine vm -k ns.core

# Build development or optimized release binary at target/ns.exe
.\scripts\build.ps1
.\scripts\build.ps1 -Release

# Run read-only smoke and security checks against compiled target/ns.exe
.\scripts\smoke-fixtures.ps1
```

Run the compiled binary directly from `target/ns.exe`:

```powershell
.\target\ns.exe --version
.\target\ns.exe --help
.\target\ns.exe --help --all
.\target\ns.exe --no-color info --path D:\path\to\ns-app
.\target\ns.exe tui
.\target\ns.exe info --json --no-local-cli --path D:\path\to\ns-app
.\target\ns.exe doctor --json
```

`ns --help` prints a curated summary of daily commands. Pass `--help --all` to list all `110` registered commands, and pass `--no-color` (or set `NO_COLOR=1`) to disable ANSI styling.

### Shell completions

Generate completion scripts for `bash`, `zsh`, `fish`, or `powershell`:

```bash
ns --complete bash
ns --complete zsh
ns --complete fish
ns --complete powershell
ns autocomplete enable
```

### Machine-readable output

Pass `--json` to any command to receive a structured JSON envelope on `stdout` and JSON Lines progress events on `stderr`:

```json
{"ok":true,"command":"version","data":{"version":"9.2.2-blood","compatVersion":"9.2.2","engine":"blood"}}
```

## Highlights and boundaries

The Blood CLI keeps compatibility with existing NativeScript v9.2.2 projects while drawing clear boundaries between native Blood code and external tools.

- **Command catalog.** All `109` legacy NativeScript commands plus `ns tui` (`110` registered commands total) live in `packages/ns_core/src/command_registry.blood`, alongside `6` dynamic custom platform command routes. Hierarchical default subcommands (`platform`, `run`, `config`, `device`), plural `devices` aliases, and Jaro-Winkler typo suggestions work out of the box.
- **Noir CLI and interactive TUI.** `ns tui` (and bare `ns` in an interactive TTY) opens a 6-view Model-View-Update terminal workspace with the Noir Option 1 sidebar rail, a dynamically sized docked output drawer, persisted themes (**Noir**, **Blue**, and **Light**), `TuiLaunchOptions` flag forwarding (`--path`, `--profile-dir`, `--config`, `--no-hooks`), non-blocking subprocess streaming, `--no-hooks` async device and doctor refreshes, and process-tree cancellation (`taskkill /T /F` on Windows, process-group `-pid` `SIGTERM` and `SIGKILL` on Unix). See [docs/tui.md](docs/tui.md).
- **3-tier hooks and CLI extensions.** Five Blood `..` forwarding layers plus the watch and prepare pipelines run Tier 1 lifecycle hooks, Tier 2 generic command middleware (`CommandExecutor.WithHooks`), and Tier 3 structured JSON directive returns (`HookDirective` via exclusive `NS_HOOK_RESULT_FILE` temp files or column-0 `__NS_HOOK_RESULT__:` stdout lines). Inline `nativescript.config` hooks accept `platform: runner` host maps (`macos-arm64`, `macos`, `linux`, `windows`, `default`), and `resources/scripts/hook_shim.js` runs modern `defineHook` and classic parameter-name DI JavaScript hooks in isolated child processes with `.ns-hooks.lock.json` verification. See [docs/hooks-and-extensions.md](docs/hooks-and-extensions.md).
- **Hybrid configuration loader.** A native Blood parser (`packages/ns_core/src/config_parser.blood`) reads and patches static `nativescript.config.ts`, `nativescript.config.js`, `nsconfig.json`, and `package.json` without starting Node.js, falling back to Node.js only for dynamic `defineConfig((env) => ...)` callbacks or runtime expressions.
- **Native Blood engines.** Project and plugin scanning, TTF and OTF font scanning, `.nshashes` diffing, Gradle schema v1 metadata emission (`nativescript-gradle.json`), native PNG icon and splash generation (`packages/ns_platforms/src/images.blood`), containment-checked `.tgz` template extraction (`packages/ns_platforms/src/archive.blood`), pure-Blood Apple `.pbxproj`, `Info.plist`, and `Podfile` editing (including iOS widget targets), the wired LiveSync watch and HMR loop (`packages/ns_platforms/src/run_session.blood`), and per-asset compressed runtime assets (`packages/ns_fs/src/embedded_assets.blood`) all run natively in Blood. `packages/ns_platforms/src/devtools_proxy.blood` (localhost RFC 6455 DevTools WebSocket proxy with VLQ sourcemap remapping) and `LiveSyncEngine.Live` (`packages/ns_platforms/src/livesync_engine.blood`) are tested library and relay modules in `ns_platforms` rather than layers wired into `packages/ns_cli/src/main.blood`.
- **Custom platform runners.** Unknown platform names parse into `PlatformKind.Custom`. `ns platform add`, `prepare`, `build`, `deploy`, `run`, `debug`, `open`, and `device` support out-of-process native binaries (`nativescript.runners`, `runnerBinary`, `buildBinary`, and `<custom_platform>.runner` or `runners` host maps) or fallback Node scripts (`scripts/*.js`) inside the configured runtime package, with automatic `.exe` handling on Windows and `.exe` skipping on macOS and Linux. See [docs/extending-platforms.md](docs/extending-platforms.md).
- **Direct external toolchains and Node delegation.** The CLI invokes `gradle`, `gradlew`, verified `bundletool`, `xcodebuild`, `pod`, `adb`, `emulator`, `xcrun simctl`, `xcrun devicectl`, `xcrun altool`, package managers (`npm`, `yarn`, `pnpm`, `bun`), and bundlers (`webpack`, `rspack`, `vite`) directly. `ns preview`, `ns live`, `ns generate`, `ns test <platform>`, dynamic config callbacks, and Node hooks and extensions run through Node.js or `npx`.
- **Project-local CLI delegation.** If a project installs `node_modules/nativescript`, `ns` delegates project commands to that local CLI after handling `--complete`, `--version`, and `--help`. Pass `--no-local-cli` or set `NS_CLI_NO_LOCAL=1` or `NS_CLI_PREFER_BLOOD=1` to keep running the Blood binary.

## CI and release workflows

Two GitHub Actions workflows pin third-party Actions by full commit SHA and verify Blood `0.0.26` compiler archives by SHA-256 over HTTPS TLS 1.2+:

- [`.github/workflows/blood_ci.yml`](.github/workflows/blood_ci.yml) runs on `ubuntu-latest`, `macos-latest`, and `windows-latest` with Blood `0.0.26`. Each runner executes `blood check`, `blood lint`, `blood test --engine vm -k ns.core`, `blood test`, and `blood build ns.cli.main --release`.
- [`.github/workflows/blood_release.yml`](.github/workflows/blood_release.yml) runs on `v*` tags, builds release archives for `windows-x86_64`, `macos-arm64`, `linux-x86_64`, and `linux-arm64`, generates `SHA256SUMS.txt`, and publishes all assets to GitHub Releases.

## Security hardening

The Blood rewrite enforces explicit filesystem, process, network, and secret boundaries across all packages:

- **Atomic writes.** `packages/ns_fs` writes config files, user settings, `tui-prefs.json`, `nativescript-gradle.json`, `.nshashes`, runtime `package.json`, `Podfile`, lockfiles, and doctor caches through `std.sys.Fs.write_atomic`.
- **Path containment.** `resolve_contained_descendant` and `validate_single_segment` in `packages/ns_fs/src/lib.blood` guard `.tgz` template extraction, `ns extension uninstall`, extension and custom-platform runner dispatch, `ns clean`, `ns platform remove`, `ns create`, `ns plugin create`, and Apple simulator file operations against absolute paths and `..` traversal.
- **Secret handling.** `BuildRequest.to_hook_payload` strips `key_store_password` and `key_store_alias_password` before hooks run. Android signing passes passwords through `ORG_GRADLE_PROJECT_*` environment variables, `altool` uses `@env:*` references, and `ns proxy get --json` and `ns proxy set --json` report `password_set` without printing plaintext passwords.
- **Hook, directive, and command safety.** `HookRunnerLive` verifies matching hooks against `.ns-hooks.lock.json` before executing any script, enforces `NS_HOOK_DEPTH` and `NS_HOOK_MAX_DEPTH` recursion limits, exchanges `HookDirective` JSON through exclusive `NS_HOOK_RESULT_FILE` temp files (or column-0 stdout lines) capped at 64 KiB, blocks dangerous loader, shell, toolchain, proxy, and CLI env overrides (`LD_*`, `DYLD_*`, `NPM_CONFIG_*`, `NS_CLI_*`, `NS_HOOK_*`, `PATH`, `NODE_OPTIONS`, and related keys), validates batch hook paths, draws `NS_HMR_TOKEN` from `std.sys.Random`, verifies `bundletool` JAR SHA-256 digests, and validates `app_id` and POSIX-quotes `adb shell` arguments.

## Documentation

Start at [docs/README.md](docs/README.md) for the full documentation map and extension-point decision table.

- [docs/installation-and-releases.md](docs/installation-and-releases.md) covers prebuilt installers, security guarantees, offline overrides, source builds, embedded assets, and CI workflows.
- [docs/cli-reference.md](docs/cli-reference.md) lists all `110` built-in commands, flags, exit codes, JSON envelopes, environment variables, and configuration fields.
- [docs/tui.md](docs/tui.md) covers launching the Noir TUI, the sidebar rail and docked output drawer, theme persistence, live streaming and cancellation, keyboard shortcuts, and headless testing.
- [docs/hooks-and-extensions.md](docs/hooks-and-extensions.md) documents all 3 hook tiers, `HookDirective` JSON returns, `.ns-hooks.lock.json`, `$injector` shim compatibility, and CLI extensions.
- [docs/extending-platforms.md](docs/extending-platforms.md) walks through out-of-process custom platform runners and native Blood platform adapters.
- [docs/extending-commands-and-tui.md](docs/extending-commands-and-tui.md) explains adding built-in commands, CLI extensions, and TUI views.
- [docs/benchmarks.md](docs/benchmarks.md) presents the verified Blood versus legacy Node.js benchmark numbers, disk footprint, and profiling analysis.
- [ARCHITECTURE.md](ARCHITECTURE.md) explains the 6-package dependency graph, capability matrix, `15` service ports, module inventory, forwarding hook layers, and verification tiers.
- [CONTRIBUTING.md](CONTRIBUTING.md) describes prerequisites, workspace commands, capability rules, and contribution workflow.
- [LICENSE](LICENSE) contains the Apache-2.0 license.

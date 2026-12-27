# NativeScript CLI

NativeScript CLI (`ns`) creates, configures, builds, deploys, and debugs native Android, iOS, visionOS, tvOS, and custom-platform applications from a single TypeScript or JavaScript codebase.

This branch rewrites `ns` in [Blood](https://github.com/anomalyco/blood) (`0.0.23`) as a single native executable. The rewrite removes Node.js cold-start overhead for local commands, isolates host permissions with compile-time capabilities, hardens filesystem and subprocess boundaries, and adds an interactive terminal workspace (`ns tui`).

The legacy Node.js and TypeScript v9.2.2 CLI remains preserved on the `legacy-ts-v9.2.2` git branch.

## Why the Blood rewrite matters

Comparing the release Blood binary (`target/ns.exe`) against the compiled `legacy-ts-v9.2.2` CLI on Windows x64 (Ryzen 7 7800X3D, Node.js `v26.15.1`) shows two concrete gains:

- **Single native executable.** The Blood CLI ships as `1` file (`3.29 MiB`). The production-pruned legacy CLI (`dist/` plus `node_modules/` after `npm prune --omit=dev`) occupies `144.53 MiB` across `11,551` files.
- **Faster local commands.** Across apples-to-apples local workloads, the Blood binary runs `8.71x` to `27.38x` faster at p50. Static commands finish in `29` to `48 ms`, compared to `673` to `946 ms` in the legacy CLI.

Long native builds still spend most of their time inside external tools. On a `15` to `45 s` Gradle or Webpack build, removing `0.7` to `0.8 s` of CLI startup cuts total build time by `2%` to `5%`. The largest time savings appear in short commands, config reads, plugin scans, editor integrations, and CI scripts. See [docs/benchmarks.md](docs/benchmarks.md) for the full dataset and methodology.

## Installation

You can install the native `ns` executable with the platform installer scripts or through the optional npm wrapper.

### Windows (`scripts/install.ps1`)

Download the latest Windows release archive, verify `SHA256SUMS.txt` when present, and install `ns.exe`, `tns.cmd`, and `nativescript.cmd` into `%LOCALAPPDATA%\NativeScript\bin`:

```powershell
# Install latest GitHub release
.\scripts\install.ps1

# Install a locally compiled target\ns.exe and add it to your User PATH
.\scripts\install.ps1 -Local -AddToPath
```

### macOS and Linux (`scripts/install.sh`)

Detect your OS and CPU architecture, verify `SHA256SUMS.txt` when present, and install `ns`, `tns`, and `nativescript` symlinks into `~/.local/bin` (or `$NS_INSTALL_DIR`):

```bash
# Install latest GitHub release
sh scripts/install.sh

# Install a locally compiled binary
sh scripts/install.sh --local ./target/ns
```

### Optional npm wrapper (`packaging/npm`)

If you prefer installing through npm, `packaging/npm` provides `@nativescript/cli-blood`. It registers `ns`, `tns`, `nativescript`, and `nsc` shims with zero runtime dependencies and caches the native binary for your `process.platform` and `process.arch`. Set `NS_CLI_BIN` to point the launcher at a local binary. See [packaging/npm/README.md](packaging/npm/README.md) for options.

## Quick start

Use the PowerShell workspace scripts in `scripts/` to run checks, build `target/ns.exe`, and verify real NativeScript projects.

```powershell
# Run workspace check, lint (0 warnings), and native tests
.\scripts\test.ps1

# Run any Blood command with Windows toolchain auto-detection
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

## Compatibility and boundaries

The Blood CLI keeps compatibility with existing NativeScript v9.2.2 projects while drawing clear boundaries between native Blood code and external tools.

- **Command catalog.** All `109` legacy NativeScript commands plus `ns tui` (`110` registered commands total) are registered in `packages/ns_core/src/command_registry.blood`. Hierarchical default subcommands (`platform`, `run`, `config`, `device`), plural `devices` aliases, and Jaro-Winkler typo suggestions work as expected.
- **Configuration files.** The hybrid config loader reads `nativescript.config.ts`, `nativescript.config.js`, `nsconfig.json`, and `package.json`. A native Blood parser handles static TypeScript and JavaScript configs without starting Node.js, and falls back to Node.js only for dynamic `defineConfig((env) => ...)` callbacks or runtime expressions.
- **Native Blood engines.** Project and plugin scanning, TTF and OTF font scanning, static config reading and patching, `.nshashes` diffing, Gradle schema v1 metadata emission (`nativescript-gradle.json`), pure-Blood PNG icon and splash generation with SIMD resizing, safe `.tgz` template extraction, pure-Blood Apple `.pbxproj` and `Info.plist` editing (including iOS widget targets), LiveSync watch and HMR with VLQ sourcemaps and a DevTools WebSocket proxy, hooks locking and verification, CLI routing, completions, and the Noir TUI all run natively in Blood.
- **Custom platform runners.** Unknown platform names parse into `PlatformKind.Custom`. `ns build <custom>` and `ns run <custom>` sync `App_Resources/<custom>`, project `platforms/<custom>/app/package.json`, and invoke the runtime package runner scripts cleanly.
- **Direct external toolchains.** The CLI invokes `gradle`, `gradlew`, `bundletool`, `xcodebuild`, `pod`, `adb`, `emulator`, `xcrun simctl`, `xcrun devicectl`, `xcrun altool`, configured package managers (`npm`, `yarn`, `pnpm`, `bun`), and configured bundlers (`webpack`, `rspack`, `vite`) directly.
- **Legacy JS hook and Node delegation.** `NODE_HOOK_SHIM` executes modern `defineHook({ name, run })` objects, classic NativeScript DI-by-parameter-name functions (`$logger`, `$projectData`, `$options`, `$errors`, `$fs`, `$injector`, `hookArgs`), and 1-argument `(hookArgs)` functions in isolated child processes. `ns preview`, `ns live`, `ns generate`, `ns test <platform>`, dynamic config callbacks, and legacy Node extensions run through Node.js or `npx`.
- **Project-local CLI delegation.** If a project installs `node_modules/nativescript`, `ns` delegates project commands to that local CLI after handling `--complete`, `--version`, and `--help`. Pass `--no-local-cli` or set `NS_CLI_NO_LOCAL=1` or `NS_CLI_PREFER_BLOOD=1` to keep running the Blood binary.
- **Preserved CLI assets.** The repository retains `gradle-api/`, `vendor/gradle-plugin/`, `resources/assets/image-definitions.json`, `resources/test/`, `config/test-dependencies.json`, `setup/`, and `docs/man_pages/`.

## CI and release workflows

Two GitHub Actions workflows verify and publish native Blood binaries:

- [`.github/workflows/blood_ci.yml`](.github/workflows/blood_ci.yml) runs on `ubuntu-latest`, `macos-latest`, and `windows-latest` with Blood `0.0.23`. Each runner executes `blood check`, `blood lint`, `blood test --engine vm -k ns.core`, `blood test`, and `blood build ns.cli.main --release`.
- [`.github/workflows/blood_release.yml`](.github/workflows/blood_release.yml) runs on `v*` tags, builds release archives for `windows-x86_64`, `macos-arm64`, `macos-x86_64`, `linux-x86_64`, and `linux-arm64`, generates `SHA256SUMS.txt`, and publishes all assets to GitHub Releases.

## Security hardening

The Blood rewrite enforces explicit filesystem, process, and secret boundaries across all packages:

- **Atomic writes.** `packages/ns_fs` writes config files, user settings, `tui-prefs.json`, `nativescript-gradle.json`, `.nshashes`, runtime `package.json`, `Podfile`, lockfiles, and doctor caches through `std.sys.Fs.write_atomic`.
- **Path containment.** `resolve_contained_descendant` and `validate_single_segment` in `packages/ns_fs/src/lib.blood` guard `.tgz` template extraction, `ns extension uninstall`, extension entrypoint dispatch, `ns clean`, `ns platform remove`, `ns create`, `ns plugin create`, and Apple simulator file operations against absolute paths and `..` traversal.
- **Secret handling.** `BuildRequest.to_hook_payload` strips `key_store_password` and `key_store_alias_password` before hooks run. Android signing passes passwords through `ORG_GRADLE_PROJECT_*` environment variables, `altool` uses `@env:*` references, and `ns proxy get --json` and `ns proxy set --json` report `password_set` without printing plaintext passwords.
- **Hook integrity and command safety.** `HookRunnerLive` verifies matching hooks against `.ns-hooks.lock.json` before executing any script, passes `NS_HOOK_ARGS` strictly through environment variables, draws `NS_HMR_TOKEN` from `std.sys.Random`, and validates `app_id` and POSIX-quotes `adb shell` arguments for Android device operations.

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md) explains the 6-package dependency graph, capability matrix, invariants, verification tiers, and extensibility patterns.
- [docs/hooks-and-extensions.md](docs/hooks-and-extensions.md) documents lifecycle hooks, `.ns-hooks.lock.json`, environment variables, CLI extensions, and legacy Node compatibility.
- [docs/tui.md](docs/tui.md) covers launching the Noir TUI, the sidebar rail and docked output drawer, theme persistence, live streaming and cancellation, keyboard shortcuts, and headless testing.
- [docs/benchmarks.md](docs/benchmarks.md) presents the verified Blood vs legacy Node benchmark numbers, disk footprint, and profiling analysis.
- [CONTRIBUTING.md](CONTRIBUTING.md) describes prerequisites, workspace commands, capability rules, and contribution workflow.
- [LICENSE](LICENSE) contains the Apache-2.0 license.

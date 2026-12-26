# NativeScript CLI

NativeScript CLI (`ns`) creates, configures, builds, deploys, and debugs native Android, iOS, visionOS, tvOS, and custom-platform applications from a single TypeScript or JavaScript codebase.

This branch rewrites `ns` in [Blood](https://github.com/anomalyco/blood) (`0.0.23`) as a single native executable. The rewrite removes Node.js cold-start overhead for local commands, isolates host permissions with compile-time capabilities, hardens filesystem and subprocess boundaries, and adds an interactive terminal workspace (`ns tui`).

The legacy Node.js and TypeScript v9.2.2 CLI remains preserved on the `legacy-ts-v9.2.2` git branch.

## Why the Blood rewrite matters

Comparing the release Blood binary (`target/ns.exe`) against the compiled `legacy-ts-v9.2.2` CLI on Windows x64 (Ryzen 7 7800X3D, Node.js `v26.15.1`) shows two concrete gains:

- **Single native executable.** The Blood CLI ships as `1` file (`3.29 MiB`). The production-pruned legacy CLI (`dist/` plus `node_modules/` after `npm prune --omit=dev`) occupies `144.53 MiB` across `11,551` files.
- **Faster local commands.** Across apples-to-apples local workloads, the Blood binary runs `8.71x` to `27.38x` faster at p50. Static commands finish in `29` to `48 ms`, compared to `673` to `946 ms` in the legacy CLI.

Long native builds still spend most of their time inside external tools. On a `15` to `45 s` Gradle or Webpack build, removing `0.7` to `0.8 s` of CLI startup cuts total build time by `2%` to `5%`. The largest time savings appear in short commands, config reads, plugin scans, editor integrations, and CI scripts. See [docs/benchmarks.md](docs/benchmarks.md) for the full dataset and methodology.

## Quick start

Use the PowerShell workspace scripts in `scripts/` to invoke the Blood toolchain, run checks, build `target/ns.exe`, and verify real NativeScript projects.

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
.\target\ns.exe tui
.\target\ns.exe info --json --no-local-cli --path D:\path\to\ns-app
.\target\ns.exe doctor --json
```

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
- **Preserved CLI assets.** The repository retains `gradle-api/`, `vendor/gradle-plugin/`, `resources/assets/image-definitions.json`, `resources/test/`, `config/test-dependencies.json`, `setup/`, and `docs/man_pages/`.
- **Project-local CLI delegation.** If a project installs `node_modules/nativescript`, `ns` delegates project commands to that local CLI after handling `--complete`, `--version`, and `--help`. Pass `--no-local-cli` or set `NS_CLI_NO_LOCAL=1` or `NS_CLI_PREFER_BLOOD=1` to keep running the Blood binary.
- **Native Blood execution.** Project inspection, plugin scanning, TTF and OTF font scanning, static config reading and patching, `.nshashes` diffing, Gradle schema v1 metadata emission (`nativescript-gradle.json`), platform prepare orchestration, doctor diagnostics, project creation, hooks locking and verification, CLI routing, completions, and the TUI all run natively in Blood.
- **Direct external toolchains.** The CLI invokes `gradle`, `gradlew`, `xcodebuild`, `pod`, `adb`, `emulator`, `xcrun simctl`, `xcrun devicectl`, `xcrun altool`, configured package managers (`npm`, `yarn`, `pnpm`, `bun`), and configured bundlers (`webpack`, `rspack`, `vite`) directly.
- **Node and `npx` delegation.** `ns preview` (`@nativescript/preview-cli`), `ns live` (`@nativescript/edge-cli`), `ns generate` (`@angular/cli`), `ns test <platform>` (`vitest`, `karma`, `mocha`, `jasmine`, `qunit`), dynamic config callbacks, and legacy Node hooks or extensions run through Node.js or `npx`.

## Security hardening

The Blood rewrite enforces explicit filesystem, process, and secret boundaries across all packages:

- **Atomic writes.** `packages/ns_fs` writes config files, user settings, `nativescript-gradle.json`, `.nshashes`, runtime `package.json`, `Podfile`, lockfiles, and doctor caches through `std.sys.Fs.write_atomic`.
- **Path containment.** `resolve_contained_descendant` and `validate_single_segment` in `packages/ns_fs/src/lib.blood` guard `ns extension uninstall`, extension entrypoint dispatch, `ns clean`, `ns platform remove`, `ns create`, `ns plugin create`, and Apple simulator file operations against absolute paths and `..` traversal.
- **Secret handling.** `BuildRequest.to_hook_payload` strips `key_store_password` and `key_store_alias_password` before hooks run. Android signing passes passwords through `ORG_GRADLE_PROJECT_*` environment variables, `altool` uses `@env:*` references, and `ns proxy get --json` and `ns proxy set --json` report `password_set` without printing plaintext passwords.
- **Hook integrity and command safety.** `HookRunnerLive` verifies matching hooks against `.ns-hooks.lock.json` before executing any script, `generate_hmr_token` draws `NS_HMR_TOKEN` from `std.sys.Random`, and Android device operations validate `app_id` and POSIX-quote `adb shell` arguments.

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md) explains the 6-package dependency graph, capability matrix, invariants, verification tiers, and extensibility patterns.
- [docs/hooks-and-extensions.md](docs/hooks-and-extensions.md) documents lifecycle hooks, `.ns-hooks.lock.json`, environment variables, CLI extensions, and legacy Node compatibility.
- [docs/tui.md](docs/tui.md) covers launching the interactive TUI, all 6 workspace tabs, keyboard shortcuts, and current concurrency limits.
- [docs/benchmarks.md](docs/benchmarks.md) presents the verified Blood vs legacy Node benchmark numbers, disk footprint, and profiling analysis.
- [CONTRIBUTING.md](CONTRIBUTING.md) describes prerequisites, workspace commands, capability rules, and contribution workflow.
- [LICENSE](LICENSE) contains the Apache-2.0 license.

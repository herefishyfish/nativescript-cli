# NativeScript CLI (Blood Lang)

A first-principles, native rewrite of the [NativeScript](https://nativescript.org) CLI (`ns`) written in [Blood](https://github.com/anomalyco/blood) (`v0.0.23`), delivering sub-100ms startup, strict least-privilege capability isolation, hardened filesystem/process boundaries, an interactive Elm-architecture TUI, and full backward compatibility with existing NativeScript v9.2.2 projects.

> The legacy TypeScript/Node.js v9.2.2 CLI is permanently preserved on git branch `legacy-ts-v9.2.2`.

---

## Key Features

- **Single Native Binary (`ns` / `ns.exe`):** Zero Node.js cold-start overhead for project inspection, static `nativescript.config.(ts|js|json)` parsing & patching, `.nshashes` diffing, `nativescript-gradle.json` schema v1 emission, TTF/OTF font scanning, plugin audits, hook SHA-256 lock/verification, and environment diagnostics.
- **Full NativeScript Project Compatibility:**
  - All **109** legacy NativeScript CLI commands (plus plural `devices|*` aliases and additive `ns tui`), hierarchical default subcommands (`ns platform`, `ns run`, `ns config`, `ns device`), and Jaro-Winkler fuzzy suggestions.
  - Hybrid config loader: fast native Blood static TS/JS/JSON lexer/transcoder with automatic Node.js fallback only for dynamic `defineConfig((env) => ...)` callbacks or runtime JS expressions.
  - Preserves `gradle-api/` (`org.nativescript:gradle-api` schema v1), `vendor/gradle-plugin/` (AGP 9 AAR template), `resources/assets/image-definitions.json`, `resources/test/`, `config/test-dependencies.json`, `setup/`, and `docs/man_pages/`.
  - Local-CLI delegation guard (`node_modules/nativescript`, evaluated after `--help`/`--version`/`--complete`) with `--no-local-cli` / `NS_CLI_PREFER_BLOOD=1` opt-out.
- **Security & Correctness Hardening:**
  - Shared `packages/ns_fs` package enforcing atomic writes (`std.sys.Fs.write_atomic`) across all config, settings, Gradle facts, `.nshashes`, runtime `package.json`, Podfile, and cache writes.
  - Strict path containment (`resolve_contained_descendant`, `validate_single_segment`) across `extension uninstall`, extension binary/script dispatch, `ns clean`, `platform remove`, `create`/`plugin create`, and Apple simulator file operations.
  - Secret hygiene: signing passwords stripped from `NS_HOOK_ARGS` (`HookBuildPayload`), Gradle signing passed via `ORG_GRADLE_PROJECT_*` env vars, `altool` credentials via `@env:*`, and `proxy get`/`set --json` redacts plaintext passwords (`password_set: bool`).
  - Hook lockfile enforcement (`.ns-hooks.lock.json` verified prior to execution), CSPRNG `NS_HMR_TOKEN`, POSIX shell quoting for `adb shell`, and strict `app_id` validation.
- **Interactive Elm-Architecture TUI (`ns tui`, `ns start`, or bare interactive `ns`):**
  - **6 Workspace Tabs** (`1`–`6` or `Tab`/`Shift+Tab`): Overview, Runner (lossless ring-buffered live log stream with `device|log` interactive guard & ANSI sanitization), Devices, Plugins & Hooks, Config & Fonts, and Doctor.
  - **Global `Ctrl+P` Fuzzy Command Palette** indexing all 110 commands (`Esc` to close, `j`/`k`/`Up`/`Down` to navigate, `r` to refresh, `q`/`Ctrl+C` to quit).
- **External Toolchain & Delegator Boundaries:**
  - Native in Blood: project/plugin/font/hook scanning, static config parse/get/set, `.nshashes` diffing, Gradle schema v1 facts, Android/Apple/custom prepare orchestration, doctor diagnostics, scaffolding, TUI, and CLI routing/completions.
  - External toolchains invoked directly: `gradle`/`gradlew`, `xcodebuild`, `pod`, `adb`, `emulator`, `xcrun simctl`/`devicectl`/`altool`, configured package manager (`npm`/`yarn`/`pnpm`/`bun`), and configured bundler (`webpack`/`rspack`/`vite`).
  - Delegated via `npx` / Node: `ns preview` (`@nativescript/preview-cli`), `ns live` (`@nativescript/edge-cli`), `ns generate` (`@angular/cli`), `ns test <platform>` (`vitest`/`karma`/`mocha`/`jasmine`/`qunit`), dynamic `nativescript.config` callbacks, and legacy Node plugins/hooks/extensions.
- **Machine-Readable Automation:** Pass `--json` to any command for structured `{"ok": true|false, "command": "...", "data": ...}` envelopes and JSONL progress streams on `stderr`.

---

## Quick Start

```powershell
# Run full workspace check, lint (0 warnings), and native tests
.\scripts\test.ps1

# Build native executable (target/ns.exe)
.\scripts\build.ps1

# Build optimized release binary
.\scripts\build.ps1 -Release

# Run compiled binary
.\target\ns.exe --version
.\target\ns.exe --help
.\target\ns.exe tui               # Launch interactive TUI
.\target\ns.exe info --json --no-local-cli --path D:\path\to\ns-app
.\target\ns.exe doctor --json
```

### Shell Autocompletion

```bash
ns --complete bash       # or zsh | fish | powershell
ns autocomplete enable
```

### Real-Project Read-Only Smoke & Security Suite

```powershell
.\scripts\smoke-fixtures.ps1
```

Verifies `target/ns.exe` read-only against real React, Vue 3, Angular, and Windows NativeScript projects plus isolated temp-directory security and regression assertions without mutating any fixture directory.

---

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md) — 6-package SOLID workspace DAG (`ns_core`, `ns_fs`, `ns_infra`, `ns_platforms`, `ns_tui`, `ns_cli`), algebraic effect ports, capability boundaries, security invariants, and extensibility guide.
- [LICENSE](LICENSE) — Apache-2.0.

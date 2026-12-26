# NativeScript CLI (Blood Lang)

A first-principles, native rewrite of the [NativeScript](https://nativescript.org) CLI (`ns`) written in [Blood](https://github.com/anomalyco/blood) (`v0.0.23`), delivering sub-100ms startup, strict least-privilege capability isolation, an interactive Elm-architecture TUI, and full backward compatibility with existing NativeScript v9.2.2 projects.

> The legacy TypeScript/Node.js v9.2.2 CLI is permanently preserved on git branch `legacy-ts-v9.2.2`.

---

## Key Features

- **Single Native Binary (`ns` / `ns.exe`):** Zero Node.js cold-start overhead for project inspection, static `nativescript.config.(ts|js|json)` parsing, `.nshashes` diffing, `nativescript-gradle.json` schema v1 emission, TTF/OTF font scanning, plugin audits, hook lock/verification, and environment diagnostics.
- **Full NativeScript Project Compatibility:**
  - All **109** legacy NativeScript CLI commands (plus plural `devices|*` aliases and additive `ns tui`), hierarchical default subcommands (`ns platform`, `ns run`, `ns config`, `ns device`), and Jaro-Winkler fuzzy suggestions.
  - Hybrid config loader: fast native Blood static TS/JS/JSON parser with automatic Node.js fallback only for dynamic `defineConfig((env) => ...)` callbacks or runtime JS imports.
  - Preserves `gradle-api/` (`org.nativescript:gradle-api` schema v1), `vendor/gradle-plugin/` (AGP 9 AAR template), `resources/assets/image-definitions.json`, `resources/test/`, `config/test-dependencies.json`, `setup/`, and `docs/man_pages/`.
  - Local-CLI delegation guard (`node_modules/nativescript`) with `--no-local-cli` / `NS_CLI_PREFER_BLOOD=1` opt-out.
- **Interactive Elm-Architecture TUI (`ns tui`, `ns start`, or bare interactive `ns`):**
  - **6 Workspace Tabs** (`1`–`6` or `Tab`/`Shift+Tab`):
    1. **Overview** — project metadata, framework, config source, installed platforms, quick actions
    2. **Runner** — async command execution + virtualized `VList` live log stream with tail-follow & ANSI sanitization
    3. **Devices** — connected Android/iOS/visionOS/tvOS devices & available emulators/simulators
    4. **Plugins & Hooks** — plugin scan audit & hook SHA-256 lock/verify status
    5. **Config & Fonts** — resolved `nativescript.config` tree & scanned `.ttf`/`.otf` CSS declarations
    6. **Doctor** — native environment diagnostics with Pass/Warn/Fail badges & remediation hints
  - **Global `Ctrl+P` Fuzzy Command Palette** indexing all 110 commands (`Esc` to close, `j`/`k`/`Up`/`Down` to navigate, `r` to refresh, `q`/`Ctrl+C` to quit).
- **Machine-Readable Automation:** Pass `--json` to any command for structured `{"ok": true, "command": "...", "data": ...}` envelopes and JSONL progress streams on `stderr`.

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

### Real-Project Read-Only Smoke Suite

```powershell
.\scripts\smoke-fixtures.ps1
```

Verifies `target/ns.exe` read-only against real React, Vue 3, Angular, and Windows NativeScript projects without mutating any fixture directory.

---

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md) — 5-package SOLID workspace DAG, algebraic effect ports, capability boundaries, and extensibility guide.
- [LICENSE](LICENSE) — Apache-2.0.

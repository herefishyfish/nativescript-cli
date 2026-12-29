# Contributing to NativeScript CLI

Thank you for contributing to `nativescript-cli`. This repository contains a 6-package Blood `0.0.26` workspace that compiles to the native `ns` executable.

The legacy TypeScript and Node.js v9.2.2 implementation is preserved on the `legacy-ts-v9.2.2` branch. Do not send Blood workspace changes to `legacy-ts-v9.2.2`.

## Prerequisites

Install these tools before building or testing the workspace:

- **Blood `0.0.26`.** Install `blood` on `PATH` or at `%LOCALAPPDATA%\Programs\Blood\bin\blood.exe` on Windows.
- **Native C and LLVM linker toolchain.** On Windows, `scripts/blood.ps1` automatically locates `clang.exe`, creates a local `blood-shim/lld-link.exe` shim from Android NDK `ld.lld.exe` when needed, and detects MSVC and Windows SDK `LIB` directories via `vswhere.exe`. On macOS and Linux, install `clang` and a system linker.
- **Node.js (optional for unit tests, required for some smoke tests).** Needed only for dynamic `nativescript.config.ts` evaluation, Node hooks or extensions, and delegated commands (`preview`, `live`, `generate`, `test`).
- **Platform SDKs (optional).** Android SDK, Java, and ADB for Android device tests, or Xcode and CocoaPods on macOS for Apple platform tests.

## Workspace commands

Run all verification and build tasks from the repository root.

```powershell
# Run any blood subcommand with Windows toolchain auto-detection
.\scripts\blood.ps1 check

# Run pure ns_core tests on the Blood VM
.\scripts\blood.ps1 test --engine vm -k ns.core

# Run full workspace verification: blood check, blood lint, and native blood test
.\scripts\test.ps1

# Build development binary (target/ns.exe)
.\scripts\build.ps1

# Build optimized release binary (target/ns.exe)
.\scripts\build.ps1 -Release

# Run read-only smoke and security checks against compiled target/ns.exe
.\scripts\smoke-fixtures.ps1
```

## Architecture and capability rules

Every pull request must keep the 6-package workspace boundaries intact:

1. **Keep `ns_core` pure.** `packages/ns_core/package.blood` must stay at `caps: []`, `test_caps: []`, and `deps: []`. Put pure parsing, validation, domain models, command routing, and `service` definitions here.
2. **Use `ns_fs` for atomic writes and containment.** Never write config files, caches, manifests, or lockfiles with non-atomic writes. Use `write_text_atomic` or `write_bytes_atomic`, and validate every user-controlled or config-controlled deletion or execution path with `resolve_contained_descendant` or `validate_single_segment`.
3. **Preserve sibling isolation.** Do not add dependencies between `ns_infra`, `ns_platforms`, and `ns_tui`, and do not depend on `ns_fs` from `ns_tui`. Route cross-package calls through the `15` services in `ns.core.ports` (`packages/ns_core/src/ports.blood` and `packages/ns_core/src/ports_hooks.blood`).
4. **Keep business logic out of `ns_tui`.** `packages/ns_tui` must call CLI behavior through `ns.core.ports.*` and keep `update` and `render_root` pure and deterministic.
5. **Keep lint output at zero findings.** `.\scripts\test.ps1` fails if `blood lint` reports any warning.

## Testing requirements

Add tests in the lowest package that can cover your change:

- **Pure logic.** Add tests in `packages/ns_core/src/*_tests.blood` and verify them under both `blood test --engine vm` and native `blood test`.
- **Filesystem, process, and platform code.** Add tests in `ns_fs`, `ns_infra`, `ns_platforms`, or `ns_cli` using virtual `MemFs`, `Env.Fixed`, `Stdio.Capture`, and `ProcessRunnerFake`.
- **TUI views, runner logic, and state transitions.** Add deterministic tests with `tui.TestApp<TuiMsg>` in `packages/ns_tui/src/tui_tests.blood` and `packages/ns_tui/src/tui_visual_tests.blood` covering `120x40` and `80x24` layouts, and add subprocess runner and process-tree tests in `packages/ns_tui/src/tui_runner_tests.blood`.
- **End-to-end CLI and security guards.** When changing command routing, help pages, flags, or security checks, run `.\scripts\build.ps1 -Release` and `.\scripts\smoke-fixtures.ps1`.

## Updating CLI help pages and embedded assets

`scripts/embed-assets.mjs` compiles `docs/man_pages/`, `resources/scripts/` (`hook_shim.js` and `config_eval_shim.js`), and the other `5` runtime asset roots into `packages/ns_fs/src/embedded_assets.blood` so the standalone `ns` binary needs no sidecar folder.

`ns help <command>` reads Markdown files through `find_man_page_text` in `packages/ns_cli/src/cmd_env_misc.blood`, checking `NS_CLI_ASSETS_DIR` and binary ancestors on disk first and falling back to `packages/ns_fs/src/embedded_assets.blood`. Internal scripts under `resources/scripts/` load from `packages/ns_fs/src/embedded_assets.blood` first so working-directory files cannot hijack them. You do not need an HTML generation build step.

1. Match the man page filename to the command's `display` string in `packages/ns_core/src/command_registry.blood` with spaces replaced by hyphens (for example, `build android` maps to `build-android.md`, and `tui` maps to `docs/man_pages/tui.md`).
2. Keep each man page readable as plain Markdown in a terminal.
3. Whenever you add or edit files under `docs/man_pages/`, `resources/scripts/`, `vendor/gradle-plugin`, `resources/assets/image-definitions.json`, `resources/test`, `config/test-dependencies.json`, or `setup/mac-startup-shell-script.sh`, regenerate `packages/ns_fs/src/embedded_assets.blood` and commit the updated file:

```powershell
node scripts/embed-assets.mjs
```

4. Rebuild and verify rendering against the compiled binary:

```powershell
.\scripts\build.ps1 -Release
.\target\ns.exe help <command>
```

## Branching and commit style

1. Create a topic branch from the current integration branch before making edits.
2. Write Conventional Commit messages:
   - `feat(scope): short summary`
   - `fix(scope): short summary`
   - `refactor(scope): short summary`
   - `docs: short summary`
   - `test(scope): short summary`
3. Run `.\scripts\test.ps1` before committing. If you modified CLI behavior, also rebuild `target/ns.exe` and run `.\scripts\smoke-fixtures.ps1`.
4. Open a pull request describing why the change is needed, what changed, and how you verified it.

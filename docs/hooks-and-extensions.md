# Hooks and extensions

This document explains how lifecycle hooks and CLI extensions work in the Blood `0.0.23` NativeScript CLI, what changed compared to the legacy Node.js v9.2.2 CLI, and which legacy integrations still require the Node.js CLI.

## Lifecycle hooks before and after

The legacy CLI loaded every hook script into its own Node.js process, parsed TypeScript source files with an in-process AST walker, and injected private `$injector` services into each hook function. The Blood CLI runs hooks in isolated subprocesses with a fixed JSON payload and optional SHA-256 lockfile verification.

| Aspect | Legacy Node.js CLI (`v9.2.2`) | Blood CLI (`9.2.2-blood`) |
|---|---|---|
| Execution model | In-process `require()` inside the CLI Node.js runtime | Isolated child process per hook via `ProcessRunner.run_streaming` |
| Service injection | Arbitrary private `$injector` singletons and `ctx.wrap()` | Fixed JSON payload in `NS_HOOK_ARGS` plus minimal `logger` and `injector` shim |
| TypeScript hooks | Parsed and transpiled in-process | No TypeScript AST parsing. Supports `.js`, `.cjs`, `.mjs`, `.sh`, `.ps1`, `.bat`, `.cmd`, and direct executables |
| Signing secrets | Full build options object passed in-process | `HookBuildPayload` strips `key_store_password` and `key_store_alias_password` |
| Integrity checks | None | Optional `.ns-hooks.lock.json` enforced before any hook executes |
| `process.env` mutation | Shared with the CLI process and later hooks | Isolated to the hook child process |

## Hook discovery and execution

`discover_all_hooks` in `packages/ns_infra/src/hooks.blood` collects hooks from two locations, deduplicates by normalized path, and sorts by `hook_type`, `name`, and `full_path`:

1. Project hook directories under `<projectDir>/hooks/<hookType>/*` (`HookSource.ProjectDir`), skipping dot-prefixed entries.
2. Inline hook entries declared in the `hooks` array of `nativescript.config` (`HookSource.ConfigInline`).

`PlatformDriver.WithHooks` in `packages/ns_platforms/src/driver.blood` is a forwarding `layer` decorator around `PlatformDriver.Live`. It automatically triggers hooks around `prepare` and `build`:

- `before-prepare` and `after-prepare` receive the JSON-encoded `PrepareRequest`.
- `before-build<Suffix>` and `after-build<Suffix>` receive the JSON-encoded `HookBuildPayload`, where `<Suffix>` is `Android`, `IOS`, `VisionOS`, `TvOS`, or the custom platform name.

Pass `--no-hooks` to skip all hook execution for a command.

### Supported hook runtimes

`build_hook_spec` selects the subprocess runner from the hook file extension:

- `.js`, `.cjs`, and `.mjs` run through `node -e <NODE_HOOK_SHIM> -- <hookPath>`.
- `.sh` runs through `sh <hookPath>`.
- `.ps1` runs through `powershell -NoProfile -ExecutionPolicy Bypass -File <hookPath>`.
- `.bat` and `.cmd` run through `cmd /c <hookPath>`.
- Any other file runs directly as an executable with `cwd` set to the project directory.

`NODE_HOOK_SHIM` loads the hook module, accepts either a default export or CommonJS function export, awaits returned promises, and calls `fn(hookArgs)` for 1-argument functions or `fn(logger, hookArgs, injector)` for multi-argument functions. The shim exposes `$logger` (mapped to `console`) and returns `hookArgs` for other `injector.resolve(...)` calls.

## Hook environment variables and secret stripping

`build_merged_env_pairs` in `packages/ns_infra/src/process.blood` copies the full parent process environment (deduplicating keys case-insensitively on Windows) and overlays the hook variables set by `build_hook_spec`:

| Variable | Value |
|---|---|
| `TNS-COMMANDLINE` | `"ns"` |
| `TNS-HOOK_FULL_PATH` | Full resolved path to the hook script |
| `TNS-VERSION` | `"9.2.2"` (`ns.core.model.COMPAT_CLI_VERSION`) |
| `NS_HOOK_ARGS` | JSON payload (`PrepareRequest` or `HookBuildPayload`) |
| `NS_PROJECT_DIR` | Project root directory |

`BuildRequest.to_hook_payload` in `packages/ns_core/src/ports.blood` builds `HookBuildPayload` before `before-build*` and `after-build*` hooks run. `HookBuildPayload` keeps `env_vars` (preserving `--env.*` flags passed on the command line) and omits `key_store_password` and `key_store_alias_password`. Signing secrets never appear in `NS_HOOK_ARGS` or in child process command-line arguments.

### Child-process `process.env` isolation

Because each hook runs in a separate OS child process, mutating `process.env` inside a JavaScript hook affects only that hook process. Changes to `process.env` do not propagate back into the parent `ns` process, later hooks, the bundler, Gradle, or `xcodebuild`. If a build needs custom values from a hook, write them to a project file or pass them explicitly via `--env.*` flags or `nativescript.config`.

## Hook integrity locking and plugin updates

You can pin the exact SHA-256 digest of every discovered hook in `.ns-hooks.lock.json` at the project root:

```bash
ns hooks list
ns hooks lock
ns hooks verify
```

### Runtime lockfile enforcement

When `.ns-hooks.lock.json` exists, `HookRunnerLive.run_hook` checks every matching hook for the current lifecycle stage before running any script:

- If a hook script file is missing, `sha256_hook_file` fails with `NS_HOOK_MISSING`.
- If a matching hook is not listed in `.ns-hooks.lock.json`, `run_hook` fails with `NS_HOOK_UNLOCKED` and stops before executing any script.
- If a hook's SHA-256 digest differs from `.ns-hooks.lock.json`, `run_hook` fails with `NS_HOOK_TAMPERED` and stops before executing any script.

When no `.ns-hooks.lock.json` file exists, hooks execute without lockfile enforcement. Running `ns hooks verify` without a lockfile reports all discovered hooks as `unlocked` and exits with code `1`.

### Plugin hook installation and upgrades

`ns hooks install` (also called during `ns plugin add` and `ns plugin update`) scans `node_modules` for NativeScript plugins that contain a `hooks/<hookType>/` directory. `install_hooks_from_pkg_dir` copies each hook to `<projectDir>/hooks/<hookType>/<sanitizedPkgName>-<fileName>` using `write_bytes_atomic`.

If a destination hook file already exists, the CLI compares the SHA-256 digest of the source file against the existing destination file. Identical files are skipped, and changed files are replaced atomically so plugin upgrades refresh outdated hook scripts.

## Legacy hook compatibility

Simple JavaScript hooks that inspect `hookArgs`, read files under `NS_PROJECT_DIR`, or log through `$logger` work directly under `NODE_HOOK_SHIM`.

Hooks that depend on legacy CLI internals do not run inside the Blood CLI:

- Hooks that resolve private `$injector` singletons (`$projectData`, `$platformsDataService`, `$errors`, `$androidProjectService`, or similar services).
- Hooks that call `ctx.wrap()` to monkey-patch internal CLI methods.
- Hooks that rely on mutating `process.env` in-process for downstream build stages.
- Hooks authored as uncompiled `.ts` files expecting the CLI to transpile them on the fly.

Projects that require those legacy hook behaviors can install `nativescript` locally in `node_modules` (which triggers the local-CLI delegation guard automatically) or use the `legacy-ts-v9.2.2` branch.

## CLI extensions before and after

The legacy CLI loaded installed extensions at startup and injected them into its DI container, adding startup cost on every invocation even when no extension command ran. The Blood CLI discovers extensions lazily only when a command does not match any of the `110` built-in commands in `default_registry()`.

| Aspect | Legacy Node.js CLI (`v9.2.2`) | Blood CLI (`9.2.2-blood`) |
|---|---|---|
| Discovery timing | Eager on CLI startup | Lazy on unknown command dispatch (zero cost for built-in commands) |
| Extension runtimes | Node.js packages registered with `$injector` | Standalone Blood native binaries (`bloodBinary`) plus Node.js packages (`NodeMap` and `NodeLegacy`) |
| Path validation | Raw manifest paths joined to extension folder | Strict containment via `resolve_contained_descendant` and `validate_single_segment` |
| Command arguments | Shared CLI argument parser | Leading command words stripped via `strip_leading_command_words` |

## Extension layout and manifest formats

Manage extensions with `ns extension list`, `ns extension install <name>`, and `ns extension uninstall <name>`. Extensions live under `<profileDir>/extensions/` (override `<profileDir>` with `--profile-dir <dir>`):

1. `<profileDir>/extensions/node_modules/*` holds npm-installed extensions added through `ns extension install`.
2. `<profileDir>/extensions/<name>/` holds standalone native or local extensions.

`parse_extension_dir` in `packages/ns_infra/src/extensions.blood` reads `package.json` first and falls back to `extension.json`. It classifies each extension into one of three `ExtensionKind` variants:

- `ExtensionKind.BloodNative` (`blood_native`). Manifest defines `bloodBinary` inside the `nativescript` block (or at top level in `extension.json`). `ExtensionHostLive` executes the binary directly and appends `.exe` on Windows when needed.
- `ExtensionKind.NodeMap` (`node_map`). Manifest defines `nativescript.commands` as a JSON object mapping each command name to a relative script path, without `bloodBinary`.
- `ExtensionKind.NodeLegacy` (`node_legacy`). Manifest defines `nativescript.commands` as a JSON array of command names and runs `main` (defaulting to `index.js`) via `NODE_EXT_SHIM`.

Example standalone `extension.json` for a Blood native extension:

```json
{
	"name": "ns-ext-release",
	"version": "1.0.0",
	"bloodBinary": "bin/ns-ext-release",
	"commands": ["release check", "release tag"]
}
```

Example `package.json` for a `NodeMap` extension:

```json
{
	"name": "nativescript-my-ext",
	"version": "1.0.0",
	"nativescript": {
		"commands": {
			"myext status": "dist/status.js",
			"myext sync": "dist/sync.js"
		}
	}
}
```

### Dispatch arguments and environment

When `ns` does not find a built-in command in `default_registry()`, `packages/ns_cli/src/main.blood` calls `strip_leading_command_words(pre.remaining, attempted)` before calling `ExtensionHostLive.dispatch_extension`. This removes the matched command words from `args` so the extension receives only its own flags and positional arguments.

`dispatch_extension` fails with `NS_EXTENSION_CONFLICT` if more than one installed extension registers the same command. Otherwise it sets these environment variables and streams output:

| Variable | Value |
|---|---|
| `NS_EXTENSION_COMMAND` | Canonical pipe-delimited command ID (for example `release|check`) |
| `NS_CLI_VERSION` | Current Blood CLI version (`9.2.2-blood`) |
| `NS_PROJECT_DIR` | Resolved project root directory, when inside a project |

Blood native extensions receive `[command_id, ...args]` as process arguments. Node extensions run through `NODE_EXT_SHIM`, which calls `fn(args, commandId)` on the module export (`mod`, `mod.default`, or `mod.execute`).

## Extension path containment

`packages/ns_infra/src/extensions.blood` enforces strict path containment using `packages/ns_fs/src/lib.blood`:

- **Entrypoint dispatch.** `resolve_contained_descendant(target.info.install_dir, rel_path)` validates `bloodBinary`, `commands[cmd]`, and `main`. Absolute paths, Windows drive prefixes, UNC paths, control characters, and `..` segments that escape `install_dir` fail with `NS_PATH_ESCAPE`.
- **Uninstalling extensions.** `uninstall_extension` validates single-segment names with `validate_single_segment(trimmed, true)` (rejecting `.`, `..`, path separators, leading `-`, and `node_modules`) and resolves standalone directories with `resolve_contained_descendant(ext_root, seg)` before calling `remove_tree_if_exists`. Scoped names (`@scope/pkg`) validate both segments and delegate removal to the configured package manager.

## Legacy extension compatibility

Node extensions that map commands to standalone scripts (`NodeMap`) or export a function accepting `(args, commandId)` (`NodeLegacy`) run under `NODE_EXT_SHIM`.

Legacy Node extensions built around `nativescript/contracts` or `$injector` service registration expect in-process access to legacy CLI internals and do not run natively under the Blood CLI. Use the `legacy-ts-v9.2.2` branch or a project-local legacy CLI installation when you depend on those extensions.

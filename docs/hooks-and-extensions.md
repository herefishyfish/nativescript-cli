# Hooks and extensions

This guide documents all three hook tiers in the Blood `0.0.23` NativeScript CLI, structured JSON directives (`HookDirective`), `.ns-hooks.lock.json` integrity verification, JavaScript `$injector` shim compatibility, and out-of-process CLI extensions.

## Legacy Node.js hooks versus Blood CLI hooks

The legacy Node.js CLI loaded every hook script into its own runtime with `require()`, transpiled TypeScript files in-process, and injected private `$injector` singletons. The Blood CLI executes every hook in an isolated OS child process with a fixed JSON payload, optional SHA-256 lockfile verification, and a validated JSON directive protocol for returning data back to `ns`.

| Aspect | Legacy Node.js CLI (`v9.2.2`) | Blood CLI (`9.2.2-blood`) |
|---|---|---|
| Execution model | In-process `require()` inside the CLI Node.js runtime | Isolated child process per hook via `ProcessRunner.run_status` |
| Service injection | Arbitrary private `$injector` singletons and `ctx.wrap()` | Fixed JSON payload in `NS_HOOK_ARGS` plus embedded `resources/scripts/hook_shim.js` compatibility shim |
| Languages supported | JavaScript and in-process TypeScript | `.js`, `.cjs`, `.mjs`, `.sh`, `.ps1`, `.bat`, `.cmd`, and direct executables (Python, Go, Rust, Blood) |
| Signing secrets | Full build options object passed in-process | `HookBuildPayload` omits `key_store_password` and `key_store_alias_password` |
| Integrity checks | None | Optional `.ns-hooks.lock.json` enforced before any hook executes |
| Returning data to `ns` | Mutating in-process objects and `process.env` | Validated Tier 3 `HookDirective` JSON (`extraWatchPatterns`, `extraEnv`, `extraArgs`, `skip`, `notes`) |

## Hook discovery, ordering, and runtimes

`discover_all_hooks` in `packages/ns_infra/src/hooks.blood` collects hooks from two locations, deduplicates by normalized path, and sorts lexicographically by `hook_type`, `name`, and `full_path`:

1. Project hook directories under `<projectDir>/hooks/<hookType>/*` (`HookSource.ProjectDir`), skipping dot-prefixed entries.
2. Inline hook entries declared in the `hooks` array of `nativescript.config` (`HookSource.ConfigInline`).

Pass `--no-hooks` to any command to skip all hook execution across all three tiers.

### Supported hook runtimes

`build_hook_spec` selects the subprocess runner from the hook file extension and sets `cwd` to the project directory:

- `.js`, `.cjs`, and `.mjs` run through `node -e <hook_shim.js> -- <hookPath>`, loading `resources/scripts/hook_shim.js` from the compiled-in embedded archive first so working-directory files cannot hijack the shim.
- `.sh` runs through `sh <hookPath>`.
- `.ps1` runs through `powershell -NoProfile -ExecutionPolicy Bypass -File <hookPath>`.
- `.bat` and `.cmd` run through `cmd /d /c <hookPath>` after `validate_batch_hook_path` rejects control characters and `cmd.exe` metacharacters (`&`, `|`, `<`, `>`, `^`, `%`, `!`, `"`, `'`, `` ` ``, `;`, `(`, `)`) with `NS_HOOK_UNSAFE_PATH`.
- Any other file executes directly (`program: hook.full_path`), which supports compiled binaries and scripts with a `#!` shebang on Unix.

### Hook environment variables

`build_merged_env_pairs` in `packages/ns_infra/src/process.blood` copies the parent process environment (deduplicating keys case-insensitively on Windows) and overlays the variables set by `build_hook_spec`:

| Variable | Value |
|---|---|
| `TNS-COMMANDLINE` | `"ns"` |
| `TNS-HOOK_FULL_PATH` | Full resolved path to the hook script |
| `TNS-VERSION` | `"9.2.2"` (`ns.core.model.COMPAT_CLI_VERSION`) |
| `NS_HOOK_ARGS` | JSON payload for the active hook stage |
| `NS_PROJECT_DIR` | Project root directory |

Because each hook runs in a separate child process, mutating `process.env` inside a hook affects only that child process. To pass environment variables or arguments to the bundler, return a Tier 3 `HookDirective` from `before-prepareJSApp`.

## Tier 1 lifecycle hooks

Five Blood `..` forwarding layers in `packages/ns_cli/src/main.blood`, plus `packages/ns_platforms/src/run_session.blood` and `packages/ns_cli/src/cmd_build_run.blood`, fire lifecycle hooks around core project, prepare, build, watch, deploy, debug, and scaffold operations.

| Hook name | Source module and layer | `NS_HOOK_ARGS` JSON payload | Supported `HookDirective` fields |
|---|---|---|---|
| `before-platformAdd`, `after-platformAdd` | `PlatformDriver.WithHooks.add_platform` (`packages/ns_platforms/src/driver.blood`) | `projectDir`, `platform`, optional `version`, optional `frameworkPath` | None |
| `before-cleanApp`, `after-cleanApp` | `PlatformDriver.WithHooks.clean_platform` (`packages/ns_platforms/src/driver.blood`) | `projectDir`, `platform`, optional `frameworkPath` | None |
| `before-shouldPrepare` | `PlatformDriver.WithHooks.prepare` (`packages/ns_platforms/src/driver.blood`) | JSON-encoded `PrepareRequest` | `skip` (when `true`, skips `before-prepare`, native prepare, and `after-prepare`) |
| `before-prepare`, `after-prepare` | `PlatformDriver.WithHooks.prepare` (`packages/ns_platforms/src/driver.blood`) | JSON-encoded `PrepareRequest` | None |
| `before-prepareNativeApp`, `after-prepareNativeApp` | `bundle_and_prepare` (`packages/ns_cli/src/cmd_build_run.blood`) | JSON-encoded `PrepareRequest` (skipped when `--skip-native` is set) | None |
| `before-prepareJSApp`, `after-prepareJSApp` | `Bundler.WithHooks.compile` (`packages/ns_platforms/src/bundler.blood`) | JSON-encoded `BundleRequest` (`after-prepareJSApp` receives the merged request) | `before-prepareJSApp` merges `extraEnv` into `env_vars` and appends `extraArgs` |
| `before-buildAndroid`, `after-buildAndroid` | `PlatformDriver.WithHooks.build` (`packages/ns_platforms/src/driver.blood`) | Sanitized `HookBuildPayload` | None |
| `before-buildIOS`, `after-buildIOS` | `PlatformDriver.WithHooks.build` (`packages/ns_platforms/src/driver.blood`) | Sanitized `HookBuildPayload` | None |
| `before-buildVisionOS`, `after-buildVisionOS` | `PlatformDriver.WithHooks.build` (`packages/ns_platforms/src/driver.blood`) | Sanitized `HookBuildPayload` | None |
| `before-buildTvOS`, `after-buildTvOS` | `PlatformDriver.WithHooks.build` (`packages/ns_platforms/src/driver.blood`) | Sanitized `HookBuildPayload` | None |
| `before-build<Custom>`, `after-build<Custom>` | `PlatformDriver.WithHooks.build` (`packages/ns_platforms/src/driver.blood`) | Sanitized `HookBuildPayload` (`<Custom>` matches the custom platform name) | None |
| `before-watch` | `run_watch_loop` (`packages/ns_platforms/src/run_session.blood`) | `projectDir`, `platform`, `deviceId`, `appId`, `hmr`, `files` (`0`) | None |
| `before-watchPatterns` | `run_watch_loop` (`packages/ns_platforms/src/run_session.blood`) | `projectDir`, `platform`, `deviceId`, `appId`, `hmr`, `files` (`0`) | `extraWatchPatterns` (positive paths or globs, and `!`-prefixed exclusions) |
| `before-checkForChanges` | `execute_watch_sync_cycle` (`packages/ns_platforms/src/run_session.blood`) | `projectDir`, `platform`, `deviceId`, `appId`, `hmr`, `files` (detected changes) | `skip` (when `true`, skips compile and LiveSync for this cycle) |
| `before-liveSync`, `after-liveSync` | `execute_watch_sync_cycle` (`packages/ns_platforms/src/run_session.blood`) | `projectDir`, `platform`, `deviceId`, `appId`, `hmr`, `files` (files pushed) | None |
| `before-deploy`, `after-deploy` | `DeviceBridge.WithHooks.install_app` (`packages/ns_platforms/src/devices.blood`) | `projectDir`, `deviceId`, `platform`, `artifactPath` (when a project root resolves) | None |
| `before-debug`, `after-debug` | `DeviceBridge.WithHooks.start_debug` (`packages/ns_platforms/src/devices.blood`) | `projectDir`, `deviceId`, `platform`, `appId`, `port`, `debugBrk`, `inspector` (when a project root resolves) | None |
| `after-createProject` | `ScaffoldService.WithHooks.create_project` (`packages/ns_platforms/src/scaffold.blood`) | `projectDir`, `projectName`, `template`, optional `appId` | None |

### Sanitized build payload (`HookBuildPayload`)

Before `before-build*` and `after-build*` hooks run, `BuildRequest.to_hook_payload` in `packages/ns_core/src/ports.blood` converts `BuildRequest` into `HookBuildPayload`. `HookBuildPayload` preserves `env_vars` (including `--env.*` flags) and intentionally omits `key_store_password` and `key_store_alias_password` so signing secrets never appear in `NS_HOOK_ARGS` or subprocess arguments.

## Tier 2 generic command middleware (`CommandExecutor.WithHooks`)

`CommandExecutor.WithHooks` in `packages/ns_cli/src/dispatch.blood` wraps `CommandExecutor.Styled` in `packages/ns_cli/src/main.blood`. It lets you hook any built-in or extension CLI command without adding a dedicated lifecycle hook.

### Middleware execution order

When you run a command inside a NativeScript project, `CommandExecutor.WithHooks` runs hooks in this order:

1. `before-command`
2. `before-<slug>` (when `<slug>` is non-empty)
3. The command itself (`CommandExecutor.execute`)
4. `after-<slug>` (when `<slug>` is non-empty)
5. `after-command`

### Command slug normalization

`command_hook_slug` converts the canonical `command_id` to lowercase, strips `*` default-subcommand markers, replaces `|`, `-`, and spaces with single `-` separators, drops any character outside `a-z`, `0-9`, and `_`, and trims leading and trailing hyphens:

| Canonical `command_id` | Normalized `<slug>` | Hooks fired |
|---|---|---|
| `plugin\|add` | `plugin-add` | `before-command`, `before-plugin-add`, `after-plugin-add`, `after-command` |
| `plugin\|*list` | `plugin-list` | `before-command`, `before-plugin-list`, `after-plugin-list`, `after-command` |
| `build\|android` | `build-android` | `before-command`, `before-build-android`, `after-build-android`, `after-command` |
| `doctor` | `doctor` | `before-command`, `before-doctor`, `after-doctor`, `after-command` |

### Middleware JSON payload

Both `before-*` and `after-*` middleware hooks receive a JSON object in `NS_HOOK_ARGS`:

```json
{
	"commandId": "plugin|add",
	"args": ["@nativescript/camera"],
	"exitCode": 0
}
```

`before-*` hooks receive `exitCode: 0`. `after-*` hooks receive the command's actual `outcome.exit_code`.

### Middleware safety guards

Three guards prevent unwanted middleware execution:

- **Recursion guard.** `is_hooks_command` bypasses middleware for `hooks` and every `hooks|*` subcommand (`hooks list`, `hooks install`, `hooks lock`, `hooks verify`) so hook management commands can never trigger infinite recursion.
- **Outside-project skip.** If `optional_project_dir` finds no NativeScript project root, middleware passes straight to the command without running any hooks.
- **`--no-hooks` flag.** Passing `--no-hooks` skips middleware immediately.

## Tier 3 structured JSON directive return hooks (`HookDirective`)

Hooks can pass structured decisions and build inputs back to `ns` without running in-process. `HookRunner.run_hook_with_result` parses `HookDirective` payloads from hook stdout and merges them deterministically.

### Wire protocol and automatic JavaScript emission

Two ways exist to emit a `HookDirective`:

- **Any language (stdout sentinel line).** Write a line starting with `__NS_HOOK_RESULT__:` (`HOOK_RESULT_PREFIX` in `packages/ns_infra/src/hooks.blood`) followed by a single-line JSON object. `emit_hook_stream_output` hides `__NS_HOOK_RESULT__:` lines from user logs and forwards all other stdout and stderr lines to `ProgressSink`.
- **JavaScript hooks (`resources/scripts/hook_shim.js`).** Return a plain object (synchronously or from an `async` function) containing one or more recognized directive keys. `emitDirectiveIfPresent` extracts those keys and writes `__NS_HOOK_RESULT__:<json>\n` to stdout automatically.

### `HookDirective` JSON schema

`parse_hook_directive_json` in `packages/ns_infra/src/hooks.blood` accepts camelCase and snake_case aliases for multi-word fields:

| Field | Alias | JSON type | Effect |
|---|---|---|---|
| `extraWatchPatterns` | `extra_watch_patterns` | `string[]` | Passed to `snapshot_tree_with_patterns` in `before-watchPatterns`. Positive paths or globs add watched directories (including sibling directories or paths inside default-ignored directories). Prefix a pattern with `!` (such as `!src/generated/**` or `!**/*.tmp`) to exclude matching relative paths. |
| `extraEnv` | `extra_env` | `Record<string, string>` | Merged into `BundleRequest.env_vars` in `before-prepareJSApp`, forwarding values to `NATIVESCRIPT_BUNDLER_ENV` and bundler `--env` flags. |
| `extraArgs` | `extra_args` | `string[]` | Appended to `BundleRequest.extra_args` in `before-prepareJSApp`. |
| `skip` | None | `boolean` | Skips `prepare` in `before-shouldPrepare` or skips a LiveSync cycle in `before-checkForChanges`. |
| `notes` | None | `string[]` | Optional diagnostic notes attached to the returned `HookDirective`. |

Non-object payloads, wrong field types, and unknown top-level keys fail with `NS_HOOK_INVALID_DIRECTIVE`.

### Directive security guards

`packages/ns_core/src/ports.blood` and `packages/ns_infra/src/hooks.blood` enforce four strict guards on every directive payload:

- **64 KiB payload cap.** Each `__NS_HOOK_RESULT__:` JSON payload must not exceed `65,536` bytes (`MAX_HOOK_DIRECTIVE_BYTES`), or parsing fails with `NS_HOOK_DIRECTIVE_TOO_LARGE`.
- **Environment key regex.** `HookDirective.validate_env_key` requires every `extraEnv` key to match `^[A-Za-z_][A-Za-z0-9_]*$`. Invalid names fail with `NS_HOOK_UNSAFE_ENV`.
- **Loader and shell environment denylist.** `HookDirective.validate_env_key` blocks case-insensitive overrides for prefixes `LD_*`, `DYLD_*`, and `BASH_FUNC_*`, plus exact variables `PATH`, `PATHEXT`, `COMSPEC`, `SHELL`, `IFS`, `ENV`, `BASH_ENV`, `CDPATH`, `HOME`, `USERPROFILE`, `NODE_OPTIONS`, `NODE_PATH`, `NODE_EXTRA_CA_CERTS`, `NODE_TLS_REJECT_UNAUTHORIZED`, `PYTHONPATH`, `PYTHONSTARTUP`, `PYTHONHOME`, `PERL5OPT`, `PERL5LIB`, `RUBYOPT`, `RUBYLIB`, `JAVA_TOOL_OPTIONS`, `_JAVA_OPTIONS`, `JDK_JAVA_OPTIONS`, `CLASSPATH`, `GRADLE_OPTS`, `MAVEN_OPTS`, `GIT_SSH`, `GIT_SSH_COMMAND`, `GIT_EXEC_PATH`, `GIT_PROXY_COMMAND`, `ELECTRON_RUN_AS_NODE`, and `NPM_CONFIG_SCRIPT_SHELL` (`NS_HOOK_UNSAFE_ENV`).
- **NUL-byte rejection.** `HookDirective.validate_no_nul` rejects embedded `\0` bytes in every string list item and `extraEnv` value with `NS_HOOK_INVALID_DIRECTIVE`.

### Lexicographic merge rules

Matching hooks execute in sorted order (`hook_type`, `name`, `full_path`). When one hook prints multiple sentinel lines or multiple hooks run for one stage, `HookDirective.merge` combines them in execution order:

- `skip` combines with logical OR (`target.skip || next.skip`).
- `extraWatchPatterns`, `extraArgs`, and `notes` append in execution order.
- `extraEnv` inserts keys in execution order, so later hooks overwrite earlier keys of the same name.

Prefix hook filenames with numbers such as `10-base.js` and `20-override.js` when execution order matters.

## Working hook examples

### JavaScript hook returning bundler env and args (`before-prepareJSApp`)

Save this script at `hooks/before-prepareJSApp/10-inject-build-flags.js`. Returning a plain object triggers automatic `__NS_HOOK_RESULT__:` emission in `resources/scripts/hook_shim.js`.

```js
module.exports = async function beforePrepareJsApp({ hookArgs, logger }) {
	logger.info(`Preparing JS bundle for ${hookArgs.platform}`);
	return {
		extraEnv: {
			BUILD_CHANNEL: hookArgs.release ? 'prod' : 'dev',
			FEATURE_NEW_NAV: 'true',
		},
		extraArgs: ['--stats-error-details'],
		notes: ['Injected build channel flags'],
	};
};
```

### Python hook extending watch patterns (`before-watchPatterns`)

Save this executable script at `hooks/before-watchPatterns/10-watch-shared.py` (with `chmod +x` on macOS and Linux). It adds a shared sibling package to the watch snapshot and excludes generated temporary files.

```python
#!/usr/bin/env python3
import json
import os

hook_args = json.loads(os.environ.get("NS_HOOK_ARGS", "{}"))
directive = {
	"extraWatchPatterns": [
		"../shared-ui/src/**",
		"!src/generated/**",
		"!**/*.tmp",
	],
	"notes": [f"Watching shared-ui for {hook_args.get('platform', 'unknown')}"],
}
print("__NS_HOOK_RESULT__:" + json.dumps(directive))
```

### PowerShell hook skipping native prepare (`before-shouldPrepare`)

Save this script at `hooks/before-shouldPrepare/10-skip-when-cached.ps1`.

```powershell
$argsObj = $env:NS_HOOK_ARGS | ConvertFrom-Json
$stamp = Join-Path $env:NS_PROJECT_DIR ".prepare-skip-marker"
if (Test-Path $stamp) {
	$payload = @{ skip = $true; notes = @("Skipped prepare for $($argsObj.platform)") } | ConvertTo-Json -Compress
	Write-Output "__NS_HOOK_RESULT__:$payload"
}
```

### Bash hook skipping a watch sync cycle (`before-checkForChanges`)

Save this script at `hooks/before-checkForChanges/10-skip-if-paused.sh`.

```sh
#!/bin/sh
set -eu
if [ -f "${NS_PROJECT_DIR}/.livesync-pause" ]; then
	printf '__NS_HOOK_RESULT__:{"skip":true,"notes":["LiveSync paused by marker file"]}\n'
fi
```

## JavaScript `$injector` compatibility shim

`resources/scripts/hook_shim.js` runs every `.js`, `.cjs`, and `.mjs` hook in Node.js with compatibility for modern and classic NativeScript hook styles:

- **Module formats.** Loads CommonJS (`require()`) and ESM (`import()`) modules, unwrapping `.default` exports automatically.
- **Modern `defineHook`.** Intercepts `require('nativescript')` and `require('@nativescript/core/hooks')` when missing and exposes global `defineHook`, invoking `mod.run({ hookArgs, projectDir, logger, wrap })`.
- **Classic DI-by-parameter-name functions.** Strips comments, parses parameter names and object-pattern destructuring, and injects matching shims for `$logger`, `$projectData`, `$options`, `$errors`, `$fs`, `$injector`, `hookArgs`, and `projectDir` (with or without leading `$`).
- **Async support.** Awaits returned promises before checking the return value for a Tier 3 `HookDirective`.

Hooks that rely on private internal CLI services outside that shim set (such as `$platformsDataService` or `$androidProjectService`), real `ctx.wrap()` method monkey-patching (`wrap` in the shim is an identity passthrough), in-process `process.env` mutation across build stages, or uncompiled `.ts` hook scripts require a project-local legacy CLI installation (`node_modules/nativescript`, which triggers the local-CLI delegation guard automatically) or the `legacy-ts-v9.2.2` branch.

## Hook integrity locking and plugin updates

Pin the exact SHA-256 digest of every discovered hook in `.ns-hooks.lock.json` at the project root:

```bash
ns hooks list
ns hooks lock
ns hooks verify
```

### Runtime lockfile enforcement

When `.ns-hooks.lock.json` exists, `HookRunnerLive` verifies every matching hook for the current stage before executing any script:

- Missing hook file fails with `NS_HOOK_MISSING`.
- Hook not listed in `.ns-hooks.lock.json` fails with `NS_HOOK_UNLOCKED` before execution.
- Hook SHA-256 digest mismatch fails with `NS_HOOK_TAMPERED` before execution.

When no `.ns-hooks.lock.json` file exists, hooks execute without lockfile enforcement. Running `ns hooks verify` without a lockfile reports all discovered hooks as `unlocked` and exits with code `1`.

### Plugin hook installation and upgrades

`ns hooks install` (also called during `ns plugin add` and `ns plugin update`) scans `node_modules` for NativeScript plugins that contain a `hooks/<hookType>/` directory. `install_hooks_from_pkg_dir` copies each file to `<projectDir>/hooks/<hookType>/<sanitizedPkgName>-<fileName>` using `write_bytes_atomic`.

If the destination hook already exists, the CLI compares the source and destination SHA-256 digests. Identical files are skipped, and changed files are replaced atomically so plugin upgrades refresh outdated hooks.

## CLI extensions

The legacy CLI loaded installed extensions at startup and registered them in its DI container on every invocation. The Blood CLI discovers extensions lazily only when a command does not match any of the `110` built-in commands in `default_registry()`.

| Aspect | Legacy Node.js CLI (`v9.2.2`) | Blood CLI (`9.2.2-blood`) |
|---|---|---|
| Discovery timing | Eager on CLI startup | Lazy on unknown command dispatch (zero cost for built-in commands) |
| Extension runtimes | Node.js packages registered with `$injector` | Standalone Blood native binaries (`bloodBinary`) plus Node.js packages (`NodeMap` and `NodeLegacy`) |
| Path validation | Raw manifest paths joined to extension folder | Strict containment via `resolve_contained_descendant` and `validate_single_segment` |
| Command arguments | Shared CLI argument parser | Leading command words stripped via `strip_leading_command_words` |

### Extension layout and manifest formats

Manage extensions with `ns extension list`, `ns extension install <name>`, and `ns extension uninstall <name>`. Extensions live under `<profileDir>/extensions/` (override `<profileDir>` with `--profile-dir <dir>`):

1. `<profileDir>/extensions/node_modules/*` holds npm-installed extensions added through `ns extension install`.
2. `<profileDir>/extensions/<name>/` holds standalone native or local extensions.

`parse_extension_dir` in `packages/ns_infra/src/extensions.blood` reads `package.json` first and falls back to `extension.json`. It classifies each extension into one of three `ExtensionKind` variants:

- `ExtensionKind.BloodNative` (`blood_native`). Manifest defines `bloodBinary` inside `nativescript` (or at top level in `extension.json`). `ExtensionHostLive` executes the binary directly and appends `.exe` on Windows when needed.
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

### Dispatch arguments, environment, and path containment

When `ns` does not find a built-in command in `default_registry()`, `packages/ns_cli/src/main.blood` calls `strip_leading_command_words(pre.remaining, attempted)` before calling `ExtensionHostLive.dispatch_extension`. This removes the matched command words so the extension receives only its own flags and positional arguments.

`dispatch_extension` fails with `NS_EXTENSION_CONFLICT` if more than one installed extension registers the same command. Otherwise it sets these environment variables and streams output:

| Variable | Value |
|---|---|
| `NS_EXTENSION_COMMAND` | Canonical pipe-delimited command ID (for example `release\|check`) |
| `NS_CLI_VERSION` | Current Blood CLI version (`9.2.2-blood`) |
| `NS_PROJECT_DIR` | Resolved project root directory, when inside a project |

Blood native extensions receive `[command_id, ...args]` as process arguments. Node extensions run through `NODE_EXT_SHIM`, which calls `fn(args, commandId)` on `mod`, `mod.default`, or `mod.execute`.

`packages/ns_infra/src/extensions.blood` validates every `bloodBinary`, `commands[cmd]`, and `main` path with `resolve_contained_descendant(target.info.install_dir, rel_path)` (rejecting absolute paths, drive prefixes, UNC paths, control characters, and `..` escapes with `NS_PATH_ESCAPE`). `uninstall_extension` validates single-segment names with `validate_single_segment(trimmed, true)` before removing standalone directories, and validates both segments of scoped names (`@scope/pkg`) before delegating removal to the package manager.

Legacy Node extensions built around `nativescript/contracts` or `$injector` service registration require the `legacy-ts-v9.2.2` branch or a project-local legacy CLI installation. See [Extending commands and the TUI](extending-commands-and-tui.md) for a step-by-step extension walkthrough.

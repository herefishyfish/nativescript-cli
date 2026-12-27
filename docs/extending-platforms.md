# Extending platforms

You can add new target platforms to `ns` in two ways:

- **Path A (out-of-process custom platform runner).** Configure a runtime package in `nativescript.config` and ship a runner executable in any language (Node, TypeScript, Rust, Go, Python, PowerShell, C#, or Blood) without editing `nativescript-cli`.
- **Path B (native in-process Blood adapter).** Add a first-party `PlatformKind` variant and Blood module inside `packages/ns_platforms` when the platform needs built-in toolchain parsing, binary wire protocols, or zero-Node execution.

## Build an out-of-process custom platform runner (Path A)

`PlatformKind.parse` in `packages/ns_core/src/model.blood` parses any unknown platform name as `PlatformKind.Custom(lowercase_name)`. `packages/ns_platforms/src/custom_platform.blood` drives the full lifecycle (`platform add`, `prepare`, `build`, `deploy`, `run`, `debug`, `open`, `device`) for custom platforms.

### Step 1. Declare the platform in `nativescript.config.ts`

Add a top-level block matching your platform name to `nativescript.config.ts` (or `.js` or `.json`):

```ts
import { NativeScriptConfig } from '@nativescript/core';

export default {
	id: 'org.nativescript.demo',
	appPath: 'src',
	appResourcesPath: 'App_Resources',
	windows: {
		runtimePackageName: '@acme/ns-windows',
	},
} as NativeScriptConfig;
```

If you omit `runtimePackageName`, `resolve_custom_runtime_package` defaults to `@nativescript/<platformName>`.

### Step 2. Package runner binaries or scripts

Place your runtime package at `node_modules/<runtimePackageName>` (installed by `ns platform add <platform>`). `discover_custom_runners` reads `package.json` inside that package and checks two manifest keys plus four fallback Node scripts:

```json
{
	"name": "@acme/ns-windows",
	"version": "1.0.0",
	"nativescript": {
		"buildBinary": "bin/ns-windows-build.exe",
		"runnerBinary": "bin/ns-windows-runner.exe"
	}
}
```

Every relative path in `buildBinary`, `runnerBinary`, and `scripts/*.js` is checked by `ns.fs.resolve_contained_descendant`. Absolute paths and `..` path traversal outside `node_modules/<runtimePackageName>` fail closed before execution.

### Runner discovery and precedence

`run_custom_runner_hook` always prefers a configured native binary over a fallback Node script when both exist on disk.

| Operation | Primary native binary | Fallback Node script | Behavior when absent |
|---|---|---|---|
| `build` | `<buildBinary> --project-dir <dir> --platform-dir <dir> [--release]` | `node scripts/build.js --project-dir <dir> --platform-dir <dir> [--release]` | Emits a warning and returns `platforms/<name>`. |
| `install` | `<runnerBinary> install --device <id> --artifact <path> --project-dir <dir>` | `node scripts/run.js --install --device <id> --artifact <path> --project-dir <dir>` | Logs an info line and succeeds. |
| `run` | `<runnerBinary> run --device <id> --app-id <id> --project-dir <dir> [--justlaunch]` | `node scripts/run.js --device <id> --app-id <id> --project-dir <dir> [--justlaunch]` | Fails with `NS_CUSTOM_RUNNER_MISSING`. |
| `open` | `<runnerBinary> open --project-dir <dir> --platform <name>` | `node scripts/open.js --project-dir <dir> --platform <name>` | Fails with `NS_CUSTOM_OPEN_MISSING`. |
| `debug` | `<runnerBinary> debug --device <id> --app-id <id> --port <port> --project-dir <dir> [--debug-brk]` | `node scripts/debug.js --device <id> --app-id <id> --port <port> --project-dir <dir> [--debug-brk]` | Fails with `NS_CUSTOM_DEBUG_MISSING`. |

When `debug` succeeds, `debug_custom_app` returns `devtools://devtools/bundled/inspector.html?ws=127.0.0.1:<port>` if `--inspector` is enabled, or `ws://127.0.0.1:<port>` otherwise.

Every runner hook runs with `cwd` set to the resolved project directory and streams stdout and stderr live through `ProcessRunner.run_streaming` with `stream_tag` set to the platform name. Any non-zero exit code fails with `NS_CUSTOM_BUILD_FAILED`, `NS_CUSTOM_INSTALL_FAILED`, `NS_CUSTOM_RUN_FAILED`, `NS_CUSTOM_OPEN_FAILED`, or `NS_CUSTOM_DEBUG_FAILED`.

### Platform prepare and lifecycle behavior

1. `ns platform add <name>` installs `<runtimePackageName>` as a dev dependency, creates `<buildPath>/<name>`, and copies `node_modules/<runtimePackageName>/framework/` into `<buildPath>/<name>` if that directory exists.
2. `ns prepare <name>` bundles JavaScript into `<buildPath>/<name>/app`, copies `App_Resources/<name>` into `<buildPath>/<name>/App_Resources` (unless `--skip-native` is passed), and projects `<buildPath>/<name>/app/package.json`.
3. `ns platform remove <name>` validates containment of `<buildPath>/<name>` and removes the platform directory.

### Device discovery and JSON schema

`discover_custom_devices` loads the project config via `ConfigLoader` to validate the runtime package, then returns a local host `DeviceInfo` entry for the custom platform. Running `ns device windows --json` outputs:

```json
{
	"ok": true,
	"command": "device|*list",
	"data": [
		{
			"id": "windows-local",
			"name": "windows local host",
			"platform": {
				"Custom": "windows"
			},
			"os_version": "windows",
			"is_emulator": false,
			"state": "Connected"
		}
	]
}
```

### Project directory resolution (`--path <dir>`)

`packages/ns_cli/src/main.blood` wires `DeviceBridge.LiveIn(path_override)` with the value of `--path`. When a custom platform command invokes `DeviceBridge`, `resolve_custom_project_dir` in `packages/ns_platforms/src/devices.blood` selects the project directory in this order:

1. Explicit `--path <dir>` passed to `DeviceBridge.LiveIn`.
2. `NS_PROJECT_DIR` environment variable.
3. Walking up to 8 parent directories from the artifact path looking for `node_modules` or `package.json`.
4. `PWD` environment variable.
5. Current working directory (`.`).

### Windows desktop runner example

This minimal runtime package provides both a build script and a runner script that you can replace with a compiled Rust, Go, C#, or Blood executable at `bin/ns-windows-runner.exe`.

Directory layout inside `node_modules/@acme/ns-windows/`:

```text
node_modules/@acme/ns-windows/
	package.json
	framework/
		host.json
	scripts/
		build.js
		run.js
		debug.js
		open.js
```

`package.json`:

```json
{
	"name": "@acme/ns-windows",
	"version": "0.1.0",
	"nativescript": {}
}
```

`scripts/build.js`:

```js
'use strict';

const fs = require('fs');
const path = require('path');

function flagValue(name) {
	const idx = process.argv.indexOf(name);
	return idx >= 0 && idx + 1 < process.argv.length ? process.argv[idx + 1] : '';
}

const platformDir = flagValue('--platform-dir');
const release = process.argv.includes('--release');
const manifestPath = path.join(platformDir, 'build-manifest.json');

fs.writeFileSync(
	manifestPath,
	JSON.stringify({ mode: release ? 'release' : 'debug', builtAt: new Date().toISOString() }, null, 2)
);
console.log(`Built Windows bundle at ${platformDir}`);
```

`scripts/run.js`:

```js
'use strict';

function flagValue(name) {
	const idx = process.argv.indexOf(name);
	return idx >= 0 && idx + 1 < process.argv.length ? process.argv[idx + 1] : '';
}

const isInstall = process.argv.includes('--install');
const deviceId = flagValue('--device');

if (isInstall) {
	const artifact = flagValue('--artifact');
	console.log(`Staged ${artifact} on ${deviceId}`);
	process.exit(0);
}

const appId = flagValue('--app-id');
console.log(`Launched ${appId} on ${deviceId}`);
```

Run the custom platform end to end from your project directory:

```bash
ns device windows --json
ns build windows --release
ns run windows --no-watch
```

To replace `scripts/run.js` with a native binary in Go, Rust, C#, or Blood, compile the executable to `bin/ns-windows-runner.exe`, set `"nativescript": { "runnerBinary": "bin/ns-windows-runner.exe" }` in `package.json`, and handle the `install`, `run`, `open`, and `debug` subcommands in `argv[1]`.

## Implement a native in-process Blood platform adapter (Path B)

Use Path B when a platform requires built-in project generation, native manifest patching, binary device protocols, or zero-Node execution.

### Respect the 6-package dependency DAG

The workspace enforces strict package boundaries in each `package.blood` manifest:

- `ns_core` declares `caps: []` and `deps: []`. Keep pure enums, parsers, and port contracts here.
- `ns_fs` depends only on `ns_core`. Use `ns.fs.resolve_contained_descendant`, `ns.fs.validate_single_segment`, and `ns.fs.write_text_atomic` for filesystem work.
- `ns_platforms` depends on `ns_core` and `ns_fs` (plus external Blood crates `xml`, `semver`, `image`, `tar`, and `watch`). `ns_platforms` never imports `ns_infra` or `ns_tui`. Call infrastructure services only through `ns.core.ports.*` (`ConfigLoader`, `PackageManager`, `ProjectScanner`, `ProcessRunner`, `HookRunner`, `SettingsStore`).

### Step 1. Add the `PlatformKind` variant in `ns_core`

Edit `packages/ns_core/src/model.blood` to add your platform variant (for example, `Linux`) to `PlatformKind` and update `PlatformKind.parse`, `PlatformKind.canonical_name`, `PlatformKind.default_runtime_package`, and `PlatformKind.app_resources_subdir`.

If the platform needs typed config fields, add a config struct to `packages/ns_core/src/config.blood` and update `config_from_json`, `config_get_path`, `effective_app_id`, and `runtime_package_override`.

If the platform needs dedicated built-in CLI command specs (such as `build|linux` and `run|linux`), add them to `packages/ns_core/src/command_registry.blood` and update `is_builtin_platform_word` in `packages/ns_core/src/command_router.blood`.

### Step 2. Create the platform module in `packages/ns_platforms/src/`

Create `packages/ns_platforms/src/<platform>.blood` and reuse `ns.platforms.driver.shared_add_platform`, `ns.platforms.driver.shared_remove_platform`, and `ns.platforms.driver.resolve_platform_dir` for containment-checked lifecycle operations:

```blood
namespace ns.platforms.linux

pub fn add_platform(
	project_dir: str,
	version: Option<str>,
	framework_path: Option<str>,
) needs {
	std.sys.Fs,
	ns.core.ports.ConfigLoader,
	ns.core.ports.PackageManager,
} fails { ns.core.error.CliError } {
	let cfg = ns.core.ports.ConfigLoader.load_project_config(
		project_dir,
		ns.core.config.ConfigEnv {
			command: .Some("platform add"),
			platform: .Some("linux"),
			project_dir: project_dir.clone(),
		},
		.None,
	)?
	let runtime_pkg = cfg.runtime_package(.Linux)
	let _ = ns.platforms.driver.shared_add_platform(
		project_dir,
		"linux",
		runtime_pkg,
		version,
		framework_path,
		cfg,
	)?
}
```

### Step 3. Wire `PlatformDriver.Live` and `DeviceBridge.LiveIn`

1. Update every `match` on `PlatformKind` in `packages/ns_platforms/src/driver.blood` (`add_platform`, `remove_platform`, `update_platform`, `clean_platform`, `prepare`, `build`, `open_ide`, `generate_typings`, `embed`, and `build_hook_suffix`). `PlatformDriver.WithHooks` automatically runs `before-prepare`, `after-prepare`, `before-build<Suffix>`, and `after-build<Suffix>` around your new platform without extra wiring.
2. Update `DeviceBridge.LiveIn` in `packages/ns_platforms/src/devices.blood` (`list_devices`, `install_app`, `run_app`, `stop_app`, `uninstall_app`, `list_applications`, `list_files`, `get_file`, `put_file`, `stream_logs`, `start_debug`).
3. Update `platform_app_output_dir` in `packages/ns_platforms/src/bundler.blood` and `sync_platform_changes` in `packages/ns_platforms/src/run_session.blood` if your platform uses a custom bundle output layout or LiveSync transport.
4. Add environment checks in `packages/ns_platforms/src/doctor.blood` if `ns doctor <platform>` should validate host toolchains.

### Step 4. Write deterministic tests with `MemFs` and a fake `ProcessRunner`

Never invoke real SDK tools or touch the host filesystem in unit tests. Provide `std.sys.MemFs`, `std.sys.Env.Fixed` (or `std.sys.Env.Empty`), `ns.core.progress.ProgressSink.Null`, and a local `ProcessRunner` test layer (following `MockAdbRunner` in `packages/ns_platforms/src/devices_tests.blood` or `DummyAppStoreProc` in `packages/ns_platforms/src/apple_custom_tests.blood`):

```blood
priv layer FakeProc: ns.core.ports.ProcessRunner {
	fn run(_spec: ns.core.ports.ProcessSpec) -> ns.core.ports.ProcessOutput fails { ns.core.error.CliError } {
		ns.core.ports.ProcessOutput { exit_code: 0, stdout: "", stderr: "" }
	}
	fn run_status(_spec: ns.core.ports.ProcessSpec) -> ns.core.ports.ProcessOutput fails { ns.core.error.CliError } {
		ns.core.ports.ProcessOutput { exit_code: 0, stdout: "", stderr: "" }
	}
	fn run_streaming(_spec: ns.core.ports.ProcessSpec) -> i32 fails { ns.core.error.CliError } { 0 }
	fn which(program: str) -> Option<str> { .Some(program.clone()) }
}

test "platform_prepare_in_memfs" {
	provide {
		std.sys.Fs = std.sys.MemFs,
		std.sys.Env.Empty,
		std.sys.Clock.Fixed,
		ns.core.progress.ProgressSink.Null,
		FakeProc,
	} {
		std.sys.Fs.make_dir_all("/proj/App_Resources/linux")?
		// Call prepare or build and assert files written into MemFs.
	}
}
```

Verify the full workspace after your changes:

```powershell
.\scripts\blood.ps1 test --engine vm -k ns.core
.\scripts\test.ps1
```

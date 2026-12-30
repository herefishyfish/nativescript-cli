# CLI reference

This reference covers every command, flag, output contract, exit code, environment variable, and configuration field in the Blood NativeScript CLI (`ns`, version `9.2.2-blood`, compatibility `9.2.2`).

## Commands

`packages/ns_core/src/command_registry.blood` defines `111` built-in commands across `10` categories. `packages/ns_core/src/command_router.blood` also matches `6` dynamic custom platform command IDs when the second word is not a built-in platform. Run `ns help --all` to print the current command list from a compiled binary.

### Project

| Command ID | Display | Aliases | Requires project | Usage |
|---|---|---|---|---|
| `create` | `create` | None | No | `ns create [projectName] [--template <name>] [--appid <id>]` |
| `clean` | `clean` | None | No | `ns clean [--dry-run] [--json]` |
| `config\|*list` | `config list` | `config` | Yes | `ns config [list] [--platform <p>] [--json]` |
| `config\|get` | `config get` | None | Yes | `ns config get <key> [--platform <p>]` |
| `config\|set` | `config set` | None | Yes | `ns config set <key> <value>` |
| `install` | `install` | None | Yes | `ns install [moduleName]` |
| `migrate` | `migrate` | None | Yes | `ns migrate` |
| `update` | `update` | None | Yes | `ns update [version]` |
| `info` | `info` | None | Yes | `ns info [--json]` |
| `fonts` | `fonts` | None | Yes | `ns fonts [--json]` |
| `generate` | `generate` | None | Yes | `ns generate [schematic...]` |
| `start` | `start` | None | No | `ns start` |
| `tui` | `tui` | None | No | `ns tui` |
| `embed` | `embed` | None | Yes | `ns embed <platform> [hostProjectPath] [hostProjectModuleName]` |
| `native\|add` | `native add` | None | Yes | `ns native add <java\|kotlin\|swift\|objective-c> <ClassName>` |
| `native\|add\|java` | `native add java` | None | Yes | `ns native add java <ClassName>` |
| `native\|add\|kotlin` | `native add kotlin` | None | Yes | `ns native add kotlin <ClassName>` |
| `native\|add\|swift` | `native add swift` | None | Yes | `ns native add swift <ClassName>` |
| `native\|add\|objective-c` | `native add objective-c` | None | Yes | `ns native add objective-c <ClassName>` |
| `widget\|ios` | `widget ios` | None | Yes | `ns widget ios [name]` |

### Platform

| Command ID | Display | Aliases | Requires project | Usage |
|---|---|---|---|---|
| `platform\|*list` | `platform list` | `platform` | Yes | `ns platform [list] [--json]` |
| `platform\|add` | `platform add` | None | Yes | `ns platform add <platform[@version]>` |
| `platform\|remove` | `platform remove` | None | Yes | `ns platform remove <platform...>` |
| `platform\|update` | `platform update` | None | Yes | `ns platform update <platform[@version]...>` |
| `platform\|clean` | `platform clean` | None | Yes | `ns platform clean <platform...>` |

### Build and run

| Command ID | Display | Aliases | Requires project | Usage |
|---|---|---|---|---|
| `prepare` | `prepare` | None | Yes | `ns prepare <platform> [--release] [--skip-native]` |
| `build\|android` | `build android` | None | Yes | `ns build android [--release] [--aab] [--copy-to <path>]` |
| `build\|ios` | `build ios` | None | Yes | `ns build ios [--for-device] [--release] [--copy-to <path>]` |
| `build\|vision` | `build vision` | None | Yes | `ns build vision [--for-device] [--release]` |
| `build\|visionos` | `build visionos` | None | Yes | `ns build visionos [--for-device] [--release]` |
| `build\|tvos` | `build tvos` | None | Yes | `ns build tvos [--for-device] [--release]` |
| `deploy` | `deploy` | None | Yes | `ns deploy <platform> [--device <id>]` |
| `run\|*all` | `run all` | `run` | Yes | `ns run [all] [--device <id>] [--no-hmr] [--no-watch]` |
| `run\|android` | `run android` | None | Yes | `ns run android [--device <id>] [--release] [--aab]` |
| `run\|ios` | `run ios` | None | Yes | `ns run ios [--device <id>] [--release]` |
| `run\|vision` | `run vision` | None | Yes | `ns run vision [--device <id>]` |
| `run\|visionos` | `run visionos` | None | Yes | `ns run visionos [--device <id>]` |
| `run\|tvos` | `run tvos` | None | Yes | `ns run tvos [--device <id>]` |
| `open\|android` | `open android` | None | Yes | `ns open android` |
| `open\|ios` | `open ios` | None | Yes | `ns open ios` |
| `open\|vision` | `open vision` | None | Yes | `ns open vision` |
| `open\|visionos` | `open visionos` | None | Yes | `ns open visionos` |
| `preview` | `preview` | None | Yes | `ns preview [args...]` |
| `live` | `live` | None | No | `ns live [args...]` |

### Debug and test

| Command ID | Display | Aliases | Requires project | Usage |
|---|---|---|---|---|
| `debug\|android` | `debug android` | None | Yes | `ns debug android [--debug-brk] [--start] [--device <id>]` |
| `debug\|ios` | `debug ios` | None | Yes | `ns debug ios [--debug-brk] [--inspector] [--device <id>]` |
| `debug\|vision` | `debug vision` | None | Yes | `ns debug vision [--debug-brk] [--device <id>]` |
| `debug\|visionos` | `debug visionos` | None | Yes | `ns debug visionos [--debug-brk] [--device <id>]` |
| `test\|init` | `test init` | None | Yes | `ns test init [--framework <vitest\|jasmine\|mocha\|qunit>]` |
| `test\|android` | `test android` | None | Yes | `ns test android [--watch] [--device <id>]` |
| `test\|ios` | `test ios` | None | Yes | `ns test ios [--watch] [--device <id>]` |
| `test\|vision` | `test vision` | None | Yes | `ns test vision [--device <id>]` |
| `test\|visionos` | `test visionos` | None | Yes | `ns test visionos [--device <id>]` |
| `test\|tvos` | `test tvos` | None | Yes | `ns test tvos [--device <id>]` |
| `typings` | `typings` | None | Yes | `ns typings <platform> [--format <modules\|global\|moduleGlobalCompat>] [--jar ...] [--aar ...]` |

### Plugins, hooks, and extensions

| Command ID | Display | Aliases | Requires project | Usage |
|---|---|---|---|---|
| `plugin\|*list` | `plugin list` | `plugin` | Yes | `ns plugin [list] [--json]` |
| `plugin\|scan` | `plugin scan` | None | Yes | `ns plugin scan [--json]` |
| `plugin\|add` | `plugin add` | None | Yes | `ns plugin add <plugin...> [--var.<k>=<v>]` |
| `plugin\|install` | `plugin install` | None | Yes | `ns plugin install <plugin...>` |
| `plugin\|remove` | `plugin remove` | None | Yes | `ns plugin remove <plugin...>` |
| `plugin\|update` | `plugin update` | None | Yes | `ns plugin update [plugin...]` |
| `plugin\|build` | `plugin build` | None | No | `ns plugin build [pluginDir] [--gradle-path <p>]` |
| `plugin\|create` | `plugin create` | None | No | `ns plugin create [pluginName]` |
| `hooks\|*list` | `hooks list` | `hooks` | Yes | `ns hooks [list] [--json]` |
| `hooks\|add` | `hooks add` | None | Yes | `ns hooks add [plugin...]` |
| `hooks\|install` | `hooks install` | None | Yes | `ns hooks install` |
| `hooks\|lock` | `hooks lock` | None | Yes | `ns hooks lock` |
| `hooks\|verify` | `hooks verify` | None | Yes | `ns hooks verify [--json]` |
| `extension\|*list` | `extension list` | `extension` | No | `ns extension [list] [--json]` |
| `extension\|install` | `extension install` | None | No | `ns extension install <extensionName>` |
| `extension\|uninstall` | `extension uninstall` | None | No | `ns extension uninstall <extensionName>` |

### Resources

| Command ID | Display | Aliases | Requires project | Usage |
|---|---|---|---|---|
| `resources\|generate\|icons` | `resources generate icons` | None | Yes | `ns resources generate icons <imagePath> [--background <color>]` |
| `resources\|generate\|splashes` | `resources generate splashes` | None | Yes | `ns resources generate splashes <imagePath> [--background <color>]` |
| `resources\|update` | `resources update` | None | Yes | `ns resources update [platform]` |

### App Store

| Command ID | Display | Aliases | Requires project | Usage |
|---|---|---|---|---|
| `apple-login` | `apple-login` | None | No | `ns apple-login [appleId] [password]` |
| `appstore\|*list` | `appstore list` | `appstore` | No | `ns appstore [list] [appleId] [password]` |
| `appstore\|upload` | `appstore upload` | None | Yes | `ns appstore upload [appleId] [password] [--ipa <path>]` |
| `publish\|ios` | `publish ios` | None | Yes | `ns publish ios [appleId] [password] [--ipa <path>]` |

### Devices

| Command ID | Display | Aliases | Requires project | Usage |
|---|---|---|---|---|
| `device\|*list` | `device list` | `device` | No | `ns device [list] [platform] [--available-devices] [--json]` |
| `devices\|*list` | `devices list` | `devices` | No | `ns devices [list] [platform] [--available-devices] [--json]` |
| `device\|android` | `device android` | None | No | `ns device android [--available-devices] [--json]` |
| `devices\|android` | `devices android` | None | No | `ns devices android [--available-devices] [--json]` |
| `device\|ios` | `device ios` | None | No | `ns device ios [--available-devices] [--json]` |
| `devices\|ios` | `devices ios` | None | No | `ns devices ios [--available-devices] [--json]` |
| `device\|log` | `device log` | `devices log` | No | `ns device log [--device <id>]` |
| `device\|run` | `device run` | `devices run` | No | `ns device run <appId> [projectName] [--device <id>]` |
| `device\|stop` | `device stop` | `devices stop` | No | `ns device stop <appId> [platform] [projectName] [--device <id>]` |
| `device\|list-applications` | `device list-applications` | `devices list-applications` | No | `ns device list-applications [--device <id>] [--json]` |
| `device\|uninstall` | `device uninstall` | `devices uninstall` | No | `ns device uninstall <appId> [--device <id>]` |
| `device\|list-files` | `device list-files` | `devices list-files` | No | `ns device list-files <path> [appId] [--device <id>]` |
| `device\|get-file` | `device get-file` | `devices get-file` | No | `ns device get-file <path> [appId] [--file <dest>] [--device <id>]` |
| `device\|put-file` | `device put-file` | `devices put-file` | No | `ns device put-file <localPath> <devicePath> [appId] [--device <id>]` |

### Environment

| Command ID | Display | Aliases | Requires project | Usage |
|---|---|---|---|---|
| `doctor\|*all` | `doctor all` | `doctor` | No | `ns doctor [all] [--json]` |
| `doctor\|android` | `doctor android` | None | No | `ns doctor android [--json]` |
| `doctor\|ios` | `doctor ios` | None | No | `ns doctor ios [--json]` |
| `setup\|*` | `setup` | None | No | `ns setup` |
| `package-manager\|*get` | `package-manager get` | `package-manager` | No | `ns package-manager [get] [--json]` |
| `package-manager\|set` | `package-manager set` | None | No | `ns package-manager set <npm\|yarn\|yarn2\|pnpm\|bun>` |
| `proxy\|*get` | `proxy get` | `proxy` | No | `ns proxy [get] [--json]` |
| `proxy\|set` | `proxy set` | None | No | `ns proxy set [url] [username] [password] [--insecure]` |
| `proxy\|clear` | `proxy clear` | None | No | `ns proxy clear` |
| `autocomplete\|*default` | `autocomplete` | None | No | `ns autocomplete [enable\|disable\|status]` |
| `autocomplete\|enable` | `autocomplete enable` | None | No | `ns autocomplete enable [bash\|zsh\|fish\|powershell]` |
| `autocomplete\|disable` | `autocomplete disable` | None | No | `ns autocomplete disable` |
| `autocomplete\|status` | `autocomplete status` | None | No | `ns autocomplete status [--json]` |
| `usage-reporting` | `usage-reporting` | None | No | `ns usage-reporting [enable\|disable\|status] [--json]` |
| `error-reporting` | `error-reporting` | None | No | `ns error-reporting [enable\|disable\|status] [--json]` |

### Help and developer tools

| Command ID | Display | Aliases | Hidden | Usage |
|---|---|---|---|---|
| `help` | `help` | None | No | `ns help [command...]` |
| `/?` | `/?` | `?` | Yes | `ns /? [command...]` |
| `dev-generate-help` | `dev-generate-help` | None | Yes | `ns dev-generate-help` |
| `dev-generate-messages` | `dev-generate-messages` | None | Yes | `ns dev-generate-messages [--default]` |

### Dynamic custom platform commands

`route_args` matches `build`, `run`, `debug`, `open`, `doctor`, and `test` followed by any non-flag token that is not `android`, `ios`, `vision`, `visionos`, or `tvos`.

| Command ID | Category | Requires project | Usage |
|---|---|---|---|
| `build\|custom` | `BuildRun` | Yes | `ns build <platform> [--release] [--copy-to <path>]` |
| `run\|custom` | `BuildRun` | Yes | `ns run <platform> [--device <id>] [--release]` |
| `debug\|custom` | `DebugTest` | Yes | `ns debug <platform> [--debug-brk] [--start] [--device <id>]` |
| `open\|custom` | `BuildRun` | Yes | `ns open <platform>` |
| `doctor\|custom` | `Environment` | No | `ns doctor <platform> [--json]` |
| `test\|custom` | `DebugTest` | Yes | `ns test <platform> [--watch] [--device <id>]` |

## Global flags

`extract_global_options` in `packages/ns_cli/src/main.blood` parses global flags before command routing.

| Flag | Short form | Argument | Behavior |
|---|---|---|---|
| `--path` | `-p` | `<dir>` | Sets the project directory root. |
| `--config` | `-c` | `<name>` | Overrides the `nativescript.config` filename and propagates across `ProjectScanner.inspect_project`, `HookRunnerLive.WithConfig`, `BundleRequest`, `PrepareRequest`, `BuildRequest` (`HookBuildPayload`), `WatchSessionRequest`, `CustomAppTarget`, and `TuiLaunchOptions`. |
| `--profile-dir` | None | `<dir>` | Overrides the CLI profile directory for settings, extensions, and cache files. |
| `--json` | None | None | Switches output mode to structured JSON envelopes on stdout and JSONL progress on stderr. |
| `--no-color` | None | None | Disables ANSI monochrome styling on stdout and stderr. |
| `--no-hooks` | None | None | Skips all lifecycle hooks. |
| `--no-local-cli` | None | None | Runs the native Blood binary instead of delegating to `node_modules/nativescript/bin/tns`. |
| `--no-tui` | None | None | Disables automatic interactive TUI launch for bare `ns`, `ns tui`, and `ns start`. |
| `--verbose` | None | None | Enables verbose progress events and sets the log level to `trace`. |
| `--log` | None | `<level>` | Sets log verbosity to `trace`, `debug`, `info`, `warn`, `warning`, `error`, `fatal`, `off`, or `none`. Setting `trace` enables `--verbose`. |
| `--analytics-client` | None | `<name>` | Records the analytics client identifier on `GlobalOptions`. |
| `--complete` | None | `<shell>` | Prints a completion script for `bash`, `zsh`, `fish`, `powershell`, `pwsh`, or `ps`. Fails with exit code `2` on unknown shells. |
| `--version` | `-v` | None | Prints `9.2.2-blood` (or a JSON envelope with `--json`) when no command word precedes it. |
| `--help` | `-h`, `?`, `/?` | None | Prints curated help, full help with `--all`, or command-specific help. |

## Flag parsing and precedence

`parse_command_args` in `packages/ns_core/src/command_router.blood` and `resolve_watch_flags` in `packages/ns_cli/src/cmd_build_run.blood` enforce the following rules:

- **Watch flag precedence.** `--watch` and `--no-watch` follow last-flag-wins order before `--`. `--watch --no-watch` disables watching, and `--no-watch --watch` enables watching. Passing `--release` or `--justlaunch` always disables both watching and HMR. Passing `--json` disables the interactive watch loop during `ns run`. When neither `--watch` nor `--no-watch` is present, `--hmr` enables watch mode unless `--release` or `--justlaunch` is set.
- **Flags before delegated commands.** Place `-p`, `--path`, `-c`, `--config`, or `--no-hooks` before `preview`, `live`, or `generate` when targeting the NativeScript CLI. Any `-p`, `--path`, `-c`, `--config`, or `--no-hooks` token after `preview`, `live`, or `generate` passes through unmodified to `@nativescript/preview-cli`, `@nativescript/edge-cli@latest`, or `@angular/cli`.
- **Passthrough separator.** Every token after `--` is kept verbatim and is never parsed as a global or command flag.
- **Short flag aliases.** Command argument parsing expands `-r` to `--release`, `-f` to `--force`, `-d` to `--debug`, `-p` to `--path`, `-c` to `--config`, `-v` to `--version`, `-h` to `--help`, and `-k` to `--insecure`.
- **Case normalization and negation.** Camel-case flags such as `--forDevice` normalize to kebab-case (`--for-device`). Negated flags such as `--no-hmr` set the boolean flag (`hmr`) to `false`, except `--no-local-cli` and `--no-tui`.
- **Dotted key-value maps.** `--env.<key>=<value>` populates bundler and config environment variables. `--var.<key>=<value>` populates plugin variables persisted to `package.json` on `ns plugin add`.
- **Values starting with `-`.** Known value flags such as `--v8-flags`, `--gradle-args`, and `--key-store-password` consume the next token even when that token begins with `-`.

## Output contracts

`packages/ns_cli/src/output.blood` defines all human and JSON formatting contracts.

### Noir human output and TTY color policy

`detect_color_policy` probes file descriptor `1` (stdout) and file descriptor `2` (stderr) independently. Redirecting stdout to a file removes ANSI codes from stdout while keeping colored progress output on an interactive stderr terminal.

Color is disabled for a stream if any of these conditions hold:

- The output mode is not `Human` (for example, `--json`).
- `--no-color` is set.
- `NO_COLOR` is set to a non-empty value. An empty `NO_COLOR=""` does not disable color.

When color is not disabled, a stream uses ANSI codes if that stream is a TTY or if `FORCE_COLOR` is `1` or `true` (case-insensitive).

Human mode writes command summaries to stdout and writes stage progress and error diagnostics to stderr. Styled output uses bold white (`\x1b[1;97m`), white (`\x1b[97m`), zinc (`\x1b[90m`), inverted white pills (`\x1b[1;30;107m`), green (`\x1b[32m`), amber (`\x1b[33m`), and red (`\x1b[31m`).

### JSON envelopes

Passing `--json` writes one pretty-printed JSON object to stdout and writes each `ProgressEvent` as a single-line JSON record to stderr.

Success and command-outcome envelope:

```json
{
	"ok": true,
	"command": "info",
	"data": {}
}
```

When a command returns a structured report with a non-zero exit code (such as `ns doctor --json` with failing checks or `ns hooks verify --json` with mismatches), `ok` is `false` and `data` contains the command report.

Error envelope (written to stdout when a command fails with `CliError`):

```json
{
	"ok": false,
	"error": {
		"kind": "UnknownCommand",
		"code": "NS_UNKNOWN_COMMAND",
		"message": "Unknown command: bld",
		"hint": "Did you mean `ns build android`? Run `ns --help` for all commands.",
		"suggestion": "ns build android",
		"exit_code": 2
	}
}
```

## Exit codes

| Code | Meaning |
|---|---|
| `0` | Command succeeded. |
| `1` | Runtime failure such as an I/O error, config error, build failure, missing tool, missing device, hook verification failure, failing doctor check, or internal error. |
| `2` | Usage error (`NS_USAGE`), unknown command (`NS_UNKNOWN_COMMAND`), or unsupported `--complete` shell. |
| `0` to `255` | Direct child exit code propagated from an installed CLI extension or project-local CLI delegation. |

## Environment variables

The tables below list every environment variable read by the Blood CLI binary, installers, and npm launcher.

### CLI runtime and delegation

| Variable | Effect |
|---|---|
| `NS_CLI_NO_LOCAL` | Disables delegation to project-local `node_modules/nativescript/bin/tns` when set to a value other than `0` or `false`. |
| `NS_CLI_PREFER_BLOOD` | Same effect as `NS_CLI_NO_LOCAL`. Forces execution with the native Blood binary. |
| `NS_CLI_LOCAL_DELEGATED` | Set to `1` by the Blood CLI when spawning a project-local Node CLI to prevent recursive delegation. |
| `NATIVESCRIPT_CONFIG_NAME` | Overrides the `nativescript.config` filename when `--config` is not passed. Setting `false` disables the override. |
| `NATIVESCRIPT_PROFILE_DIR` | Overrides the per-user profile directory when `--profile-dir` is not passed. |
| `NS_CLI_ASSETS_DIR` | Overrides the directory searched for runtime assets before falling back to compiled-in embedded assets. |
| `NS_PROJECT_DIR` | Fallback project directory used by `DeviceBridge.LiveIn` when `--path` is not provided, and exported to hooks and CLI extensions. |
| `NS_HOOK_DEPTH` | Current nested hook execution depth exported by `HookRunnerLive` (`current_depth + 1`). Nested calls with depth `>= 1` skip hooks by default unless `NS_HOOK_MAX_DEPTH` allows deeper nesting. |
| `NS_HOOK_MAX_DEPTH` | Optional maximum hook nesting depth (`2` to `4`, hard-capped at `4`) before failing with `NS_HOOK_RECURSION`. |
| `NS_HOOK_RESULT_FILE` | Exclusive per-hook temporary file path exported by `HookRunnerLive` for Tier 3 `HookDirective` JSON returns. |
| `NS_APP_ID` | Resolved application `id` from `nativescript.config.*` exported to hook subprocesses when non-empty. |
| `NS_APP_PATH` | Resolved `appPath` from `nativescript.config.*` exported to hook subprocesses when non-empty. |
| `CI` | Disables automatic TUI launch when set to a value other than `0` or `false`. |
| `NO_COLOR` | Disables ANSI styling on stdout and stderr when non-empty. |
| `FORCE_COLOR` | Enables ANSI styling on non-TTY streams when set to `1` or `true` (unless disabled by `--no-color`, `NO_COLOR`, or `--json`). |

### Android, bundletool, bundlers, and diagnostics

| Variable | Effect |
|---|---|
| `NS_BUNDLETOOL_PATH` | Explicit file path to `bundletool-all-1.18.2.jar` or `bundletool.jar` for `.aab` installation. |
| `NS_BUNDLETOOL_SHA256` | Overrides the pinned SHA-256 hex digest (`378b5434cd1378bef6b2bc527b8c7f0ff2584b273830335bce54d6d0813c8584`) verified before running `bundletool`. |
| `NS_LIVESYNC_PORT` | Overrides the default Android LiveSync TCP port (`18181`) in `LiveSyncEngine`. |
| `JAVA_HOME` | JDK location checked by `ns doctor` and Android Gradle builds. |
| `ANDROID_HOME` | Android SDK location checked by `ns doctor` and Android builds. |
| `ANDROID_SDK_ROOT` | Fallback Android SDK location when `ANDROID_HOME` is unset. |
| `ANDROID_AVD_HOME` | Overrides the directory scanned for `.ini` Android Virtual Device definitions. |
| `ANDROID_SDK_HOME` | Fallback parent directory (`<ANDROID_SDK_HOME>/.android/avd`) scanned for AVDs. |
| `NODE_OPTIONS` | Preserved when running Webpack, Rspack, Vite, or custom bundlers. `--max_old_space_size=4096` is appended if absent. |
| `XDG_CACHE_HOME` | Per-user cache root on Unix for materialized embedded assets and the npm launcher binary cache. |
| `LOCALAPPDATA` | Per-user cache root on Windows for materialized embedded assets and the npm launcher binary cache. |
| `APPDATA` | Default Windows profile directory parent (`%APPDATA%\.nativescript-cli`). |
| `HOME` | Default Unix profile parent (`$HOME/.local/share/.nativescript-cli`) and fallback cache parent (`$HOME/.cache`). |
| `USERPROFILE` | Fallback Windows profile and cache parent when `APPDATA` or `LOCALAPPDATA` is unset. |

### Installers and npm launcher

| Variable | Consumer | Effect |
|---|---|---|
| `NS_CLI_VERSION` | `scripts/install.sh`, `packaging/npm/bin/ns.js` | Release tag to download (default `latest`). |
| `NS_RELEASE_REPO` | `scripts/install.sh`, `scripts/install.ps1`, `packaging/npm/bin/ns.js` | GitHub `owner/repo` release source (default `NativeScript/nativescript-cli`). |
| `NS_INSTALL_DIR` | `scripts/install.sh`, `scripts/install.ps1` | Target installation directory (`$HOME/.local/bin` on Unix, `%LOCALAPPDATA%\NativeScript\bin` on Windows). |
| `NS_CLI_BIN` | `packaging/npm/bin/ns.js` | Explicit path to a pre-installed `ns` binary, bypassing network downloads and the cache. |
| `NS_CLI_CACHE_DIR` | `packaging/npm/bin/ns.js` | Custom cache root for downloaded release binaries. |

## Project configuration (`nativescript.config`)

`packages/ns_infra/src/config_loader.blood` discovers project configuration in this order:

1. Explicit `--config <name>` or `NATIVESCRIPT_CONFIG_NAME` (checks `<name>`, `<name>.ts`, and `<name>.js`).
2. `nativescript.config.ts`.
3. `nativescript.config.js`.
4. Legacy fallback merge of root `package.json` (`nativescript` and `main`), `nsconfig.json`, and `<appPath>/package.json`.

### Pure-Blood static parser and Node dynamic fallback

`parse_static_config_with_env` in `packages/ns_core/src/config_parser.blood` evaluates static TypeScript, JavaScript, and JSON configs natively in Blood with zero Node.js startup cost. It supports:

- `export default { ... }`, `module.exports = { ... }`, and plain JSON objects.
- `defineConfig((env) => ...)` and `mergeConfig(base, override)`.
- Destructured `env` parameters, `const` bindings, object spreads, ternaries, `??`, `||`, `&&`, `process.env`, template literals, and TypeScript `as` or `satisfies` assertions.

When `parse_static_config_with_env` encounters runtime code it cannot evaluate statically (such as `require()`, `fs` calls, or async callbacks), it returns `.NeedsDynamicEval(reason)`. `ConfigLoaderLive` then spawns `node` with the compiled-in `resources/scripts/config_eval_shim.js` script, passes `NATIVESCRIPT_CONFIG_ENV` as JSON, and parses the `__NS_CFG_JSON__:` marker output.

`ns config set <key> <value>` patches static configs in place with `set_static_config_value`. It fails with `NS_CONFIG_DYNAMIC` if the file requires dynamic evaluation.

### Top-level configuration fields

| Field | Type | Default | Description |
|---|---|---|---|
| `id` | `string` | `""` | Application bundle identifier (overridden per platform by `<platform>.id`). |
| `main` | `string` | None | Application entry module override. |
| `appPath` | `string` | `"app"` | Source directory containing application code and `fonts/`. |
| `appResourcesPath` | `string` | `"App_Resources"` | Native resources root containing `Android`, `iOS`, `visionOS`, `tvOS`, or custom platform folders. |
| `buildPath` | `string` | `"platforms"` | Relative output root for prepared native platform directories. Must stay contained inside the project directory. |
| `projectName` | `string` | `package.json` `name` | Native project name override. |
| `shared` | `boolean` | `false` | Marks a code-sharing web and mobile project. |
| `bundler` | `string` | `"webpack"` | Explicit bundler name (`"webpack"`, `"rspack"`, `"vite"`, or a custom binary name). |
| `bundlerConfigPath` | `string` | None | Path to the bundler config file. |
| `webpackConfigPath` | `string` | None | Legacy fallback config path used when `bundlerConfigPath` is unset. |
| `webpackPackageName` | `string` | None | Custom Webpack package name passed as `NATIVESCRIPT_WEBPACK_PACKAGE`. |
| `packageManager` | `string` | None | Legacy top-level package manager setting (prefer `cli.packageManager`). |
| `overridePods` | `boolean` | None | Enables CocoaPods override behavior during Apple Podfile generation. |
| `profiling` | `string` | None | Runtime profiling mode. |
| `cssParser` | `string` | None | CSS parser selection. |
| `logScriptLoading` | `boolean` | None | Enables script loading diagnostics in the runtime. |
| `discardUncaughtJsExceptions` | `boolean` | None | Discards uncaught JavaScript exceptions in native runtimes. |
| `nativeDependencies` | `string[]` | None | Explicit allowlist of native plugin packages to include. |
| `ignoredNativeDependencies` | `string[]` | `[]` | Native plugin packages excluded from native builds. |
| `hooks` | `{ type, script \| runner \| runners }[]` | `[]` | Inline lifecycle hooks in addition to `<projectDir>/hooks/<hookType>/`. `script`, `runner`, and `runners` accept either a path string or a `{ macos-arm64, macos, linux, windows, default }` host map. |
| `cli` | `object` | `{}` | CLI settings including `packageManager`, `pathsToClean`, and `additionalPathsToClean`. |
| `embed` | `object` | `{}` | Native host embedding settings including `hostProjectPath` and `hostProjectModuleName`. |
| `runtimeOptions` | `object` | None | Arbitrary JSON object preserved in `runtimeOptionsRawJson`. |

### Platform configuration blocks

- **`android`.** Supports `id`, `runtimePackageName`, `pluginBuildLocation`, `suppressCallJSMethodExceptions`, `v8Flags`, `markingMode`, `codeCache`, `forceLog`, `maxLogcatObjectSize`, `gcThrottleTime`, `memoryCheckInterval`, `freeMemoryRatio`, `handleTimeZoneChanges`, `enableLineBreakpoints`, and `enableMultithreadedJavascript`. Any extra keys under `android` are preserved in `extra_raw_json` and remain readable via `ns config get android.<path>`.
- **`ios`, `visionos`, and `tvos`.** Share `ApplePlatformConfig` with `id`, `runtimePackageName`, `discardUncaughtJsExceptions`, `SPMPackages` (`name`, `libs`, `targets`, `embed`, `repositoryURL`, `version`, `path`), and `NativeSource` (`name`, `path`).
- **Custom platform blocks.** Any unknown top-level key (such as `windows` or `linux`) is captured in `custom_blocks_raw_json` and inspected by `ns.platforms.custom_platform` for `runtimePackageName`, `runner`, and `runners` (string or host map).

### Bundler detection order

`detect_project_bundler` in `packages/ns_platforms/src/bundler.blood` selects a bundler in this order:

1. Explicit `bundler` field in `nativescript.config` (`webpack`, `rspack`, `vite`, or `.Custom(name)`).
2. Presence of `webpack.config.js`, `webpack.config.cjs`, or `webpack.config.mjs`.
3. Presence of `vite.config.ts`, `vite.config.mts`, `vite.config.js`, or `@nativescript/vite` in `package.json`.
4. Presence of `rspack.config.js`, `rspack.config.cjs`, `rspack.config.ts`, or `@nativescript/rspack` in `package.json`.
5. Default fallback to `webpack`.

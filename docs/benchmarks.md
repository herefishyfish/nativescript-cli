# Benchmarks

This reference summarizes the verified benchmark comparing the release Blood `0.0.26` CLI (`target/ns.exe`) against the compiled legacy TypeScript and Node.js CLI (`legacy-ts-v9.2.2` at commit `7af9d0a43`).

## Test environment and protocol

| Property | Value |
|---|---|
| CPU | AMD Ryzen 7 7800X3D (8 physical cores, 16 logical threads) |
| Operating system | Windows 10.0.26300 (`win32 x64`) |
| Blood build | `blood 0.0.26` (`#2be6ca2d`), fresh `.\scripts\build.ps1 -Release` (`target/ns.exe`, `5,837,824` bytes, `5.57 MiB`) |
| Legacy build | Isolated worktree at `legacy-ts-v9.2.2` (`7af9d0a43`), `npm ci --no-audit --no-fund && npm run build`, invoked directly via `node.exe <worktree>\bin\tns` on Node.js `v26.15.1` (skipping `ns.cmd` wrapper overhead) |
| Common environment and flags | `NS_CLI_NO_LOCAL=1`, `NO_COLOR=1`, `--no-local-cli`, `--disable-analytics` on both sides |
| Measurement protocol | Node.js driver using `process.hrtime.bigint()` around `child_process.spawnSync`. Runs 1 discarded warmup pair plus 7 measured interleaved pairs per scenario alternating `(Blood, Legacy)` and `(Legacy, Blood)` |
| Total runs and errors | `126` measured interleaved runs (`9` scenarios times `7` runs per side) plus warmups, plus a 7-run post-fix verification of dynamic block evaluation. Every reported run exited `0` with verified stdout payloads, and all fixture git working trees stayed unchanged |

Background CPU load stayed steady at `20%` before the suite and `22%` after it. Strict alternating `(Blood, Legacy)` and `(Legacy, Blood)` interleaving exposed both binaries to the same load conditions, and no scenario showed range overlap between sides.

## Runtime results

On the 6 static and local apples-to-apples workloads, the Blood `0.0.26` CLI is `19.05x` to `21.65x` faster at p50. On arbitrary dynamic `defineConfig` blocks that require `NodeDynamicEval`, Blood is `7.97x` faster at p50 (`114.19 ms` vs `910.04 ms`). Two additional rows (`--version` without `--json` and `info`) are marked as not apples-to-apples because the legacy CLI performs live npm registry HTTP requests by default with no offline flag.

| # | Scenario | Apples-to-apples | Blood 0.0.26 p50 (ms) | Blood range (ms) | Legacy v9.2.2 p50 (ms) | Legacy range (ms) | p50 speedup | Errors |
|---|---|---|---:|---|---:|---|---:|---:|
| 1 | `--version --json` (no-network boot floor) | Yes | `36.12` | `34.53` to `37.20` | `688.04` | `672.56` to `721.57` | `19.05x` | `0` |
| 1b | `--version` (default UX, Legacy checks npm) | No (Legacy HTTP) | `36.65` | `35.98` to `39.38` | `1,261.07` | `1,226.83` to `1,300.76` | `34.40x` | `0` |
| 2 | `build android --help` (routing and terminal help) | Yes | `36.17` | `34.77` to `37.15` | `708.33` | `691.15` to `732.76` | `19.58x` | `0` |
| 3 | `config get android.v8Flags` (`guitar-tuner`, static TS) | Yes | `37.63` | `35.72` to `44.11` | `802.83` | `774.50` to `828.15` | `21.34x` | `0` |
| 4 | `config list` (`bluesky-nativescript`, static TS) | Yes | `38.64` | `37.01` to `40.97` | `836.56` | `803.29` to `870.06` | `21.65x` | `0` |
| 5 | `info` (`bluesky-nativescript`) | No (Legacy npm) | `40.76` | `38.97` to `94.72` | `2,706.17` | `2,593.02` to `2,851.17` | `66.40x` | `0` |
| 6 | `plugin list` (`bluesky-nativescript`) | Yes (local) | `41.54` | `40.07` to `48.45` | `867.55` | `788.09` to `974.25` | `20.89x` | `0` |
| 7a | `config list --platform ios` (arrow `defineConfig`, `NativeStaticTs`) | Yes | `38.00` | `36.49` to `44.82` | `798.59` | `785.93` to `839.56` | `21.02x` | `0` |
| 7b | `config list --platform ios` (block `defineConfig`, `NodeDynamicEval`) | Yes | `114.19` | `106.48` to `177.27` | `910.04` | `799.24` to `946.03` | `7.97x` | `0` |

Notes on specific scenarios:

- On Scenario 2, `build android --help` is used because `tns help build android` in the legacy CLI opens a browser and writes `0` bytes to stdout. Measured separately, Blood `ns.exe help build android` ran in `35.49 ms` p50 (`35.10` to `36.19 ms`), matching `build android --help` (`36.17 ms`).
- On Scenario 6 (`plugin list`), Blood scanned `287` directories in `bluesky-nativescript/node_modules` (`225` top-level plus `62` scoped packages) to detect NativeScript plugins and native platform metadata, while the legacy CLI printed dependency tables from `package.json`. Blood was `20.89x` faster (`41.54 ms` compared to `867.55 ms`).
- On Scenario 7a (`bench-dyn-proj`, `defineConfig((env) => ({ ... }))`), the native Blood TypeScript evaluator (`NativeStaticTs`) now resolves arrow-callback configs without spawning Node.js, cutting Blood p50 from `108.63 ms` in the earlier `68798fbcf` run down to `38.00 ms` (`2.86x` faster in Blood, `21.02x` faster than legacy).
- On Scenario 7b (`bench-dyn-node-proj`, arbitrary JS block calling `Array.map().join()`), `ConfigLoaderLive.Cached` plus the conservative inline-hook pre-filter in `packages/ns_infra/src/hooks.blood` cut Blood p50 from `393.55 ms` (five `node.exe` spawns across hook stages) down to `114.19 ms` (`1` spawn, matching `--no-hooks` at `105.84 ms` p50).

### Micro baselines for process spawn accounting

A 7-run series on the same machine established the Windows OS process-creation floor:

| Reference command | p50 (ms) | Range (ms) | Purpose |
|---|---:|---|---|
| `C:\Windows\System32\hostname.exe` | `18.16` | `17.84` to `18.67` | Raw Windows `CreateProcess` plus tiny OS PE floor |
| `ns.exe help build android` | `35.49` | `35.10` to `36.19` | Confirms `help` subcommand matches `--help` |
| `ns.exe --version --json` | `36.12` | `34.53` to `37.20` | Blood `5.57 MiB` PE load and runtime init (`~18.0 ms` above `hostname.exe`) |
| `node -e ""` | `41.35` | `39.27` to `97.65` | Bare Node.js `v26.15.1` V8 isolate startup floor |

### Comparison with the earlier Blood 0.0.23 run (`68798fbcf`)

The earlier benchmark at commit `68798fbcf` measured an early `3.29 MiB` (`3,454,976` bytes) release binary before the Noir TUI, SIMD image generator, tar and watch engines, `125` embedded assets, and 3-tier hooks were added. Static startup moved from `29.90 ms` to `36.12 ms` p50 (`+6.2 ms`) because Windows maps `+2.28 MiB` more PE image at process creation. Upgrading the full-featured codebase itself from Blood `0.0.23` to Blood `0.0.26` reduced release binary size from `5.77 MiB` (`6,051,328` bytes) down to `5.52` to `5.57 MiB`.

## Disk footprint

| Artifact | Bytes | MiB | Files | Ratio vs Blood |
|---|---:|---:|---:|---:|
| Blood CLI (`target/ns.exe`, full-featured `0.0.26`) | `5,837,824` | `5.57` | `1` | `1.0x` |
| Legacy TS prod-only (`dist/` plus `node_modules/` after `npm prune --omit=dev`) | `151,550,327` | `144.53` | `11,551` | `26.0x` size, `11,551x` files |
| Legacy `dist/` alone | `31,507,521` | `30.05` | `1,505` | `5.4x` size |
| Legacy prod `node_modules/` alone | `120,042,806` | `114.48` | `10,046` | `20.6x` size |
| Legacy TS full build tree (with devDependencies) | `221,432,904` | `211.17` | `16,932` | `37.9x` size, `16,932x` files |

Even after `npm prune --omit=dev`, the legacy CLI requires `114.48 MiB` of runtime `node_modules/` (`typescript`, `ts-morph`, `pacote`, `marked-terminal`, and transitive dependencies) because `typescript` is a runtime dependency for evaluating `nativescript.config.ts`.

## Measured limiters

### Legacy TypeScript CLI limiters (`node --cpu-prof`)

- **Local commands are single-core CPU bound in synchronous CJS loading and eager DI initialization.** In `config get` (`976.94 ms` wall, `964.82 ms` active CPU), `node:module/cjs loader` accounts for `923.72 ms` (`94.6%` inclusive) and the `yok` DI container accounts for `817.23 ms` (`83.7%` inclusive). Eager container wiring loads `package-manager.js` (`33.1%`, pulling `pacote`), `config-loader` and `project-data.js` (`31.9%`, pulling `ts-morph` and `typescript`), and `marked-terminal` (`2.8%`) even when no markdown help is printed.
- **`info` is network I/O bound.** In the legacy `info` profile (`2,866.16 ms` wall), `1,924.80 ms` (`67.2%`) is idle network wait for live npm registry version checks in `versions-service.ts`, on top of `941.36 ms` (`32.8%`) of CJS and `yok` boot overhead.

### Blood CLI limiters

- **Static local commands hit the Windows process-creation floor.** Over `94%` to `100%` of the `36` to `39 ms` wall time on `--version --json`, `build android --help`, `config get`, `config list`, and arrow-callback `defineConfig` is Windows `CreateProcess`, `5.57 MiB` PE image mapping, and runtime startup (`~18 ms` above `hostname.exe`).
- **`plugin list` is bounded by NTFS directory enumeration.** Scanning `287` directories in `bluesky-nativescript/node_modules` adds `5.4 ms` above the boot floor (`~19` microseconds per directory on warm NTFS cache).
- **Dynamic `defineConfig` fallback is bounded by spawning `node.exe` once.** `eval_dynamic_with_node` in `packages/ns_infra/src/config_loader.blood` adds `~78 ms` above the boot floor (`~41 ms` Node.js V8 startup plus `~37 ms` child-process spawn, pipe I/O, TypeScript stripping, and JSON roundtrip). `ConfigLoaderLive.Cached` caches content-validated results per process, and `packages/ns_infra/src/hooks.blood` skips dynamic config evaluation during hook discovery when a self-contained config declares no hooks. At `114.19 ms` p50, it stays `7.97x` faster than the legacy CLI (`910.04 ms`).

## End-to-end developer impact

- **Short interactive and automated commands.** Commands such as `config get`, `config list`, `plugin list`, `info`, `--help`, and `--version` drop from `0.7` to `0.9 s` (or `2.7 s` for `info`) down to `36` to `42 ms`, staying below the `50 ms` perceptible latency threshold and accelerating CI or editor polling loops by `19x` to `22x` (`8x` even on dynamic Node fallback).
- **Long native builds.** Full `ns build android` and `ns build ios` runs spend `15` to `45 s` in Gradle, Webpack, Rspack, Vite, or Xcode. Saving `0.7` to `0.8 s` of CLI startup reduces total build wall time by `2%` to `5%`. For long builds, the main benefits of the Blood rewrite are the `5.57 MiB` single-file footprint, deterministic config and hook verification, and lower overhead across repeated dev commands.

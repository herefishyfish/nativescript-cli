# Benchmarks

This reference summarizes the verified benchmark comparing the release Blood `0.0.23` CLI (`target/ns.exe` at commit `68798fbcf`) against the compiled legacy TypeScript and Node.js CLI (`legacy-ts-v9.2.2` at commit `7af9d0a43`).

## Test environment and protocol

| Property | Value |
|---|---|
| CPU | AMD Ryzen 7 7800X3D (8 physical cores, 16 logical threads) |
| Operating system | Windows 10.0.26300 (`win32 x64`) |
| Blood build | `blood 0.0.23` (`#5451f8f8`), fresh `.\scripts\build.ps1 -Release` (`target/ns.exe`) at `68798fbcf` |
| Legacy build | Isolated worktree at `legacy-ts-v9.2.2` (`7af9d0a43`), `npm ci --no-audit --no-fund && npm run build`, invoked directly via `node.exe <worktree>\bin\tns` on Node.js `v26.15.1` (skipping `ns.cmd` wrapper overhead) |
| Common environment and flags | `NS_CLI_NO_LOCAL=1`, `NO_COLOR=1`, `--no-local-cli`, `--disable-analytics` on both sides |
| Measurement protocol | Node.js driver using `process.hrtime.bigint()` around `child_process.spawnSync`. Runs 1 discarded warmup pair plus 7 measured interleaved pairs per scenario alternating `(Blood, Legacy)` and `(Legacy, Blood)` |
| Total runs and errors | `112` measured runs (`8` scenarios times `7` runs per side) plus `16` warmups. Every run exited `0` with verified stdout payloads, and all fixture git working trees stayed unchanged |

Background CPU load moved from `39%` before the suite to `63%` after it. Strict alternating `(Blood, Legacy)` and `(Legacy, Blood)` interleaving exposed both binaries to the same load conditions, and no scenario showed any range overlap between sides.

## Runtime results

On the 6 strictly apples-to-apples local workloads, the Blood CLI is `8.71x` to `27.38x` faster at p50. Two additional rows (`--version` without `--json` and `info`) are marked as not apples-to-apples because the legacy CLI performs live npm registry HTTP requests by default with no offline flag.

| # | Scenario | Apples-to-apples | Blood p50 (ms) | Blood range (ms) | Legacy p50 (ms) | Legacy range (ms) | p50 speedup | Errors |
|---|---|---|---:|---:|---:|---:|---:|---:|
| 1 | `--version --json` (no-network boot floor) | Yes | `29.90` | `26.96` to `68.90` | `672.75` | `662.07` to `700.81` | `22.50x` | `0` |
| 1b | `--version` (default UX, Legacy checks npm) | No (Legacy HTTP) | `29.98` | `28.07` to `75.22` | `1,296.63` | `1,241.18` to `1,332.02` | `43.25x` | `0` |
| 2 | `build android --help` (routing and terminal help) | Yes | `29.08` | `27.48` to `30.58` | `712.34` | `704.48` to `729.09` | `24.50x` | `0` |
| 3 | `config get android.v8Flags` (`guitar-tuner`, static TS) | Yes | `29.86` | `27.81` to `77.39` | `817.57` | `795.63` to `856.65` | `27.38x` | `0` |
| 4 | `config list` (`bluesky-nativescript`, static TS) | Yes | `33.83` | `32.17` to `78.09` | `876.60` | `854.35` to `889.71` | `25.91x` | `0` |
| 5 | `info` (`fosi-audio`) | No (Legacy npm) | `38.02` | `34.70` to `80.20` | `2,865.09` | `2,737.41` to `3,001.19` | `75.36x` | `0` |
| 6 | `plugin list` (`fosi-audio`) | Yes (local) | `47.74` | `42.91` to `64.34` | `890.76` | `841.58` to `922.82` | `18.66x` | `0` |
| 7 | `config list --platform ios` (`bench-dyn-proj`, dynamic `defineConfig`) | Yes | `108.63` | `99.88` to `141.91` | `946.08` | `934.38` to `1,023.98` | `8.71x` | `0` |

On Scenario 2, `build android --help` was chosen because `tns help build android` in the legacy CLI opens a browser and writes `0` bytes to stdout. Measured separately, Blood `ns.exe help build android` ran in `29.48 ms` p50, matching Blood `build android --help` (`29.08 ms`).

On Scenario 6 (`plugin list`), Blood scanned `457` directories in `fosi-audio/node_modules` (`315` top-level plus `142` scoped packages) to detect `12` NativeScript plugins and their native metadata, while the legacy CLI printed dependency tables from `package.json`. Blood was still `18.66x` faster (`47.74 ms` compared to `890.76 ms`).

### Micro baselines for process spawn accounting

A separate 7-run series established the Windows OS process-creation floor on the same machine:

| Reference command | p50 (ms) | Range (ms) | Purpose |
|---|---:|---:|---|
| `C:\Windows\System32\hostname.exe` | `18.95` | `18.45` to `20.44` | Raw Windows `CreateProcess` plus tiny OS PE floor |
| `ns.exe --version --json` | `30.73` | `28.79` to `32.52` | Blood `3.45 MB` PE load and runtime init (`~11.8 ms` above `hostname.exe`) |
| `ns.exe help build android` | `29.48` | `28.12` to `78.20` | Confirms `help` subcommand matches `--help` |
| `node -e ""` | `41.81` | `40.43` to `90.04` | Bare Node.js `v26.15.1` V8 isolate startup floor |
| `node -e "<fs/path JSON shim>"` | `47.48` | `42.31` to `50.81` | Bare Node.js plus `fs` and `path` require floor |

## Disk footprint

| Artifact | Bytes | MiB | Files | Ratio vs Blood |
|---|---:|---:|---:|---:|
| Blood CLI (`target/ns.exe`) | `3,454,976` | `3.29` | `1` | `1.0x` |
| Legacy TS prod-only (`dist/` plus `node_modules/` after `npm prune --omit=dev`) | `151,550,327` | `144.53` | `11,551` | `43.9x` size, `11,551x` files |
| Legacy `dist/` alone | `31,507,521` | `30.05` | `1,505` | `9.1x` size |
| Legacy prod `node_modules/` alone | `120,042,806` | `114.48` | `10,046` | `34.7x` size |
| Legacy TS full build tree (with devDependencies) | `221,432,904` | `211.17` | `16,932` | `64.1x` size, `16,932x` files |

Even after `npm prune --omit=dev`, the legacy CLI requires `114.48 MiB` of runtime `node_modules/` (`typescript`, `ts-morph`, `pacote`, `marked-terminal`, and transitive dependencies) because `typescript` is a runtime dependency for evaluating `nativescript.config.ts`.

## Measured limiters

### Legacy TypeScript CLI limiters (`node --cpu-prof`)

- **Local commands are single-core CPU bound in synchronous CJS loading and eager DI initialization.** In `config get` (`976.94 ms` wall, `964.82 ms` active CPU), `node:module/cjs loader` accounts for `923.72 ms` (`94.6%` inclusive) and the `yok` DI container accounts for `817.23 ms` (`83.7%` inclusive). Eager container wiring loads `package-manager.js` (`33.1%`, pulling `pacote`), `config-loader` and `project-data.js` (`31.9%`, pulling `ts-morph` and `typescript`), and `marked-terminal` (`2.8%`) even when no markdown help is printed.
- **`info` is network I/O bound.** In the legacy `info` profile (`2,866.16 ms` wall), `1,924.80 ms` (`67.2%`) is idle network wait for live npm registry version checks in `versions-service.ts`, on top of `941.36 ms` (`32.8%`) of CJS and `yok` boot overhead.

### Blood CLI limiters

- **Static local commands hit the Windows process-creation floor.** Over `88%` to `100%` of the `29` to `34 ms` wall time on `--version --json`, `build android --help`, `config get`, and `config list` is Windows `CreateProcess`, PE image mapping, and runtime startup (`~30 ms` total, compared to `18.95 ms` for `hostname.exe`).
- **`plugin list` is bounded by NTFS directory enumeration.** Scanning `457` directories in `fosi-audio/node_modules` adds `17.84 ms` above the boot floor (`~39` microseconds per directory on warm NTFS cache).
- **Dynamic `defineConfig` fallback is bounded by spawning `node.exe`.** `eval_dynamic_with_node` in `packages/ns_infra/src/config_loader.blood` adds `78.73 ms` above the boot floor (`~44 ms` Node.js V8 startup plus `~35 ms` child-process spawn, pipe I/O, TypeScript stripping, and JSON roundtrip). At `108.63 ms` p50, it remains `8.71x` faster than the legacy CLI (`946.08 ms`) because the inline shim avoids loading the legacy `10,000+`-file dependency graph.

## End-to-end developer impact

- **Short interactive and automated commands.** Commands such as `config get`, `config list`, `plugin list`, `info`, `--help`, and `--version` drop from `0.7` to `0.9 s` (or `2.9 s` for `info`) down to `29` to `48 ms`, moving below the `50 ms` perceptible latency threshold and accelerating CI or editor polling loops by `8.7x` to `27x`.
- **Long native builds.** Full `ns build android` and `ns build ios` runs spend `15` to `45 s` in Gradle, Webpack, Rspack, Vite, or Xcode. Saving `0.7` to `0.8 s` of CLI startup reduces total build wall time by `2%` to `5%`. For long builds, the main benefits of the Blood rewrite are the `3.29 MiB` single-file footprint, deterministic config and hook verification, and lower overhead across repeated dev commands.

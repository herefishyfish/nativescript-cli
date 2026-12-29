# Installation and releases

This guide covers installing prebuilt NativeScript Blood CLI binaries, configuring offline environments, building and testing from source, regenerating embedded assets, and understanding the pinned CI and release workflows.

## Install prebuilt binaries

Three installation paths ship the compiled `ns` binary along with `tns` and `nativescript` aliases.

### macOS and Linux (`scripts/install.sh`)

Run the POSIX installer script from a repository checkout or downloaded release script:

```sh
sh scripts/install.sh
```

By default, `scripts/install.sh` resolves `latest` to a concrete release tag, downloads `ns-<os>-<arch>.tar.gz` and `SHA256SUMS.txt` from that exact tag on `NativeScript/nativescript-cli`, verifies the archive SHA-256 digest, installs `ns` atomically into `$HOME/.local/bin`, and creates `tns` and `nativescript` symlinks.

Prebuilt releases publish 4 targets (`windows-x86_64`, `macos-arm64`, `linux-x86_64`, and `linux-arm64`). If you run `scripts/install.sh` on `macos-x86_64` (Intel macOS), the script exits cleanly with an error listing the 4 supported targets.

Supported flags and environment variables:

| Option | Environment fallback | Default | Description |
|---|---|---|---|
| `--version <tag>` | `NS_CLI_VERSION` | `latest` | Release tag to download (`latest` or semver such as `v9.2.2`). |
| `--repo <owner/repo>` | `NS_RELEASE_REPO` | `NativeScript/nativescript-cli` | GitHub repository hosting release assets. |
| `--dir <path>` | `NS_INSTALL_DIR` | `$HOME/.local/bin` | Target installation directory. |
| `--local <binary>` | None | None | Local `ns` binary or `.tar.gz` archive to install without downloading. |
| `--checksums <file>` | None | Adjacent `SHA256SUMS.txt` for `--local` | Explicit `SHA256SUMS.txt` file for SHA-256 verification. |

### Windows (`scripts/install.ps1`)

Run the PowerShell installer on Windows (`windows-x86_64` is published on GitHub Releases; `install.ps1` also detects `arm64` for local or custom archives):

```powershell
.\scripts\install.ps1 -AddToPath
```

By default, `scripts/install.ps1` resolves `latest` to a concrete release tag, downloads `ns-windows-<arch>.zip` and `SHA256SUMS.txt` from that tag, verifies the SHA-256 digest, validates every zip entry against Zip-Slip before extraction, stages and moves `ns.exe` into `%LOCALAPPDATA%\NativeScript\bin`, and writes `tns.cmd` and `nativescript.cmd` shims. Pass `-AddToPath` to prepend the install directory to your User `PATH`.

Supported parameters and environment variables:

| Parameter | Environment fallback | Default | Description |
|---|---|---|---|
| `-Version <tag>` | None | `latest` | Release tag to download. |
| `-Repo <owner/repo>` | `NS_RELEASE_REPO` | `NativeScript/nativescript-cli` | GitHub repository hosting release assets. |
| `-InstallDir <path>` | `NS_INSTALL_DIR` | `%LOCALAPPDATA%\NativeScript\bin` | Target installation directory. |
| `-Local` | None | Off | Installs from `-LocalPath` or `target\ns.exe` without downloading. |
| `-LocalPath <path>` | None | `target\ns.exe` | Explicit local binary or `.zip` archive path when `-Local` is set. |
| `-ChecksumFile <path>` | None | Adjacent `SHA256SUMS.txt` for `-Local` | Explicit `SHA256SUMS.txt` file to verify against. |
| `-AddToPath` | None | Off | Adds `-InstallDir` to the Windows User `PATH`. |

### npm global wrapper (`@nativescript/cli-blood`)

Install the thin Node.js (`>= 18.0.0`) wrapper package defined in `packaging/npm/package.json`:

```bash
npm install -g @nativescript/cli-blood
```

The package registers four bin shims (`ns`, `tns`, `nativescript`, and `nsc`) pointing to `packaging/npm/bin/ns.js`. On first run, `ns.js` resolves the target release tag, downloads the matching platform archive and `SHA256SUMS.txt`, verifies the SHA-256 digest, extracts the binary atomically into a versioned per-user cache, and spawns it with inherited stdio. Like `scripts/install.sh`, `ns.js` rejects `macos-x86_64` (Intel macOS) cleanly because only `windows-x86_64`, `macos-arm64`, `linux-x86_64`, and `linux-arm64` archives are published.

#### Repo-scoped, tag-resolved cache layout

When `NS_CLI_VERSION` is `latest` (the default), `ns.js` resolves `latest` to a concrete semantic version tag before checking the cache. It inspects the HTTPS redirect from `https://github.com/<repo>/releases/latest` first and falls back to `https://api.github.com/repos/<repo>/releases/latest`.

The cache path isolates repositories, tags, and targets:

```text
<cacheRoot>/<repoSlug>-<sha256[:8]>/<resolvedTag>/<os>-<arch>/<ns|ns.exe>
```

`<cacheRoot>` resolves in this order:

1. `NS_CLI_CACHE_DIR` if set.
2. `%LOCALAPPDATA%\NativeScript\cache` on Windows (falling back to `%USERPROFILE%\AppData\Local\NativeScript\cache`).
3. `$XDG_CACHE_HOME/nativescript-cli` on macOS and Linux (falling back to `$HOME/.cache/nativescript-cli`).

## Installer security guarantees

All three installers (`scripts/install.sh`, `scripts/install.ps1`, and `packaging/npm/bin/ns.js`) enforce the same download and verification controls:

- **Tag-pinned `latest` resolution.** Before fetching any file for `latest`, all three installers resolve `https://github.com/<repo>/releases/latest` to a concrete semver tag (with a GitHub API fallback in `ns.js`) and fetch both the archive and `SHA256SUMS.txt` from `https://github.com/<repo>/releases/download/<tag>/`. Pinning the tag first eliminates the split-version race where a new release published between the two requests would cause mismatched checksums.
- **Fail-closed SHA-256 verification.** Remote downloads always fetch `SHA256SUMS.txt`, locate the matching archive filename, validate that the digest is 64 hex characters, and abort on missing files, missing entries, or digest mismatches. Local installs verify automatically if an adjacent `SHA256SUMS.txt` exists or if `--checksums` (`-ChecksumFile`) is supplied.
- **HTTPS-only and TLS 1.2+ enforcement.** `install.sh` passes `--proto '=https' --proto-redir '=https' --tlsv1.2 --max-redirs 5` to `curl`, or checks for GNU `wget` (`--https-only --secure-protocol=TLSv1_2 --max-redirect=5`) and rejects BusyBox `wget` cleanly. `install.ps1` forces `Tls12` and `Tls13` on Windows PowerShell 5.1, disables automatic redirects, and manually verifies that every redirect hop (up to 5) remains `https://`. `ns.js` enforces `minVersion: 'TLSv1.2'`, `https:` on every URL and redirect target, and at most 5 redirects.
- **Zip-Slip archive validation on Windows.** `Expand-ZipArchiveSafe` in `scripts/install.ps1` inspects every entry in a `.zip` archive with `System.IO.Compression.ZipFile.OpenRead` before calling `Expand-Archive`, rejecting rooted paths, Windows drive prefixes, `..` traversal segments, and any entry whose resolved path escapes the extraction directory.
- **Strict repository and version validation.** Every installer rejects repository names outside `^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$` (including `.` or `..` segments) and rejects version tags outside `^(latest|v?[0-9]+\.[0-9]+\.[0-9]+([-.][A-Za-z0-9.]+)?)$`.

## Offline and air-gapped overrides

Use these overrides when installing or running `ns` without internet access:

1. **Install a pre-verified local release archive or binary.**
	- On macOS and Linux, run `sh scripts/install.sh --local ./ns-linux-x86_64.tar.gz --checksums ./SHA256SUMS.txt`.
	- On Windows, run `.\scripts\install.ps1 -Local -LocalPath .\ns-windows-x86_64.zip -ChecksumFile .\SHA256SUMS.txt`.
2. **Pin the npm launcher to a pre-installed binary.** Set `NS_CLI_BIN` to the full path of `ns` or `ns.exe` to bypass all network calls and cache lookups. To share a pre-populated cache directory, set `NS_CLI_CACHE_DIR`.
3. **Override runtime assets.** The compiled `ns` binary embeds all runtime assets directly, so it runs offline with no sidecar directory. To test modified assets without rebuilding, point `NS_CLI_ASSETS_DIR` at a local checkout.
4. **Provide Android `bundletool` offline.** Place `bundletool-all-1.18.2.jar` at `<profileDir>/bundletool/bundletool-all-1.18.2.jar` or set `NS_BUNDLETOOL_PATH`. `packages/ns_platforms/src/android_bundletool.blood` always verifies the JAR SHA-256 digest against the pinned digest (`378b5434cd1378bef6b2bc527b8c7f0ff2584b273830335bce54d6d0813c8584`) or `NS_BUNDLETOOL_SHA256`.

## Build and test from source

The workspace targets Blood compiler `0.0.26`, and `workspace.blood` lists all 6 packages (`ns_core`, `ns_fs`, `ns_infra`, `ns_platforms`, `ns_tui`, and `ns_cli`). Node.js `>= 18` (CI uses Node 22) is required for dynamic config and hook tests and for regenerating embedded assets.

### Windows

Use `scripts/blood.ps1` as your Blood CLI wrapper. It locates `blood.exe` on `PATH` or `%LOCALAPPDATA%\Programs\Blood\bin`, discovers `clang.exe` from `PATH` or the newest Android NDK LLVM toolchain, creates an `lld-link.exe` shim under `blood-shim/` from NDK `ld.lld.exe` if needed, and discovers MSVC and Windows 10 SDK `LIB` paths via `vswhere.exe`.

Run the verification tiers and release build from PowerShell:

```powershell
# 1. Pure VM tests for ns_core (zero host capabilities)
.\scripts\blood.ps1 test --engine vm -k ns.core

# 2. Workspace check, lint (zero warnings), and native tests across all 6 packages
.\scripts\test.ps1

# 3. Release binary build (outputs target/ns.exe by default)
.\scripts\build.ps1 -Release

# 4. Compiled binary smoke suite against read-only NativeScript fixtures
.\scripts\smoke-fixtures.ps1
```

To build a debug binary or choose a custom output path, run `.\scripts\build.ps1 -Output target\ns-dev.exe`. To point `smoke-fixtures.ps1` at a custom fixtures directory, pass `-FixturesRoot <path>`.

### macOS and Linux

Install Blood `0.0.26` onto `PATH`, then run the same verification sequence directly with `blood`:

```sh
blood pkg fetch
blood check
blood lint
blood test --engine vm -k ns.core
blood test
mkdir -p target
blood build ns.cli.main --release -o target/ns
./target/ns --version
```

## Embedded asset pipeline

The compiled `ns` binary runs as a standalone executable with no external asset folder because `scripts/embed-assets.mjs` compiles all runtime assets into `packages/ns_fs/src/embedded_assets.blood`.

### Embedded asset roots

`scripts/embed-assets.mjs` collects every file under 7 roots:

- `vendor/gradle-plugin`
- `resources/assets/image-definitions.json`
- `resources/scripts` (`config_eval_shim.js` and `hook_shim.js`)
- `resources/test`
- `config/test-dependencies.json`
- `setup/mac-startup-shell-script.sh`
- `docs/man_pages`

### Per-asset compression and regeneration

`scripts/embed-assets.mjs` sorts all discovered paths lexicographically, compresses each file individually with `zlib.deflateSync(buf, { level: 9 })`, base64-encodes each payload into a `match` arm in `lookup_embedded_entry`, and computes a 12-character SHA-256 manifest digest (`EMBEDDED_ASSETS_HASH`).

At the current tree, `packages/ns_fs/src/embedded_assets.blood` embeds `125` files totaling `413,639` uncompressed bytes (`EMBEDDED_ASSETS_HASH = "8620705da539"`). Regenerate it whenever you edit any file under the 7 asset roots:

```sh
node scripts/embed-assets.mjs
```

### Runtime asset resolution and atomic staged cache materialization

`packages/ns_fs/src/lib.blood` exposes two resolution paths:

- **Embedded-first (`read_embedded_asset_bytes` and `resolve_embedded_asset_text`).** Used for internal executable scripts (`resources/scripts/config_eval_shim.js` and `resources/scripts/hook_shim.js`). Reads from the compiled-in archive first and falls back only to an explicit `NS_CLI_ASSETS_DIR` override so untrusted files in the current working directory can never hijack internal shims.
- **Disk-first with atomic staged materialization (`read_asset_bytes` and `resolve_asset_path`).** Checks `NS_CLI_ASSETS_DIR`, walks upward from `self_path()` (never trusting `PWD` or the current working directory), and falls back to the embedded archive. When an external tool needs a real directory on disk (such as `vendor/gradle-plugin`), `materialize_embedded_assets` allocates an exclusive mode-`0700` staging directory (`<target_dir>.tmp-<pid>-<seq>`), inflates and writes all `125` files via `resolve_contained_descendant` and `write_bytes_atomic`, writes `.complete`, and atomically renames the staging directory to `<cacheRoot>/<EMBEDDED_ASSETS_HASH>/` (cleaning up on error or concurrent-writer races). `resolve_embedded_assets_cache_root` checks `LOCALAPPDATA`, `XDG_CACHE_HOME`, `HOME`, and `USERPROFILE` and fails closed with `NS_CACHE_DIR_MISSING` if none are set (never falling back to `/tmp`).

## Pinned CI and release workflows

Both Blood GitHub Actions workflows pin third-party Actions by full commit SHA, pin Blood to `0.0.26`, and verify the Blood compiler archive SHA-256 over HTTPS TLS 1.2+ (`curl -fsSL --proto '=https' --proto-redir '=https' --tlsv1.2 --max-redirs 5`) before extraction.

### Continuous integration (`.github/workflows/blood_ci.yml`)

Runs on pushes to `main`, `blood*`, and `feat/blood*`, on pull requests, and via `workflow_dispatch` with `permissions: contents: read`.

| Matrix target | Runner | Pinned Blood archive |
|---|---|---|
| `linux-x86_64` | `ubuntu-latest` | `blood-0.0.26-linux-x86_64.tar.gz` |
| `macos-arm64` | `macos-15` | `blood-0.0.26-macos-arm64.tar.gz` |
| `windows-x86_64` | `windows-latest` | `blood-0.0.26-windows-x86_64.zip` |

Each target installs Node 22 and Blood `0.0.26`, runs `blood pkg fetch`, `blood check`, `blood lint`, `blood test --engine vm -k ns.core`, `blood test`, and `blood build ns.cli.main --release`, then smoke-checks `--version` and `--help`.

### Release automation (`.github/workflows/blood_release.yml`)

Runs on tag pushes matching `v*` or manual `workflow_dispatch` with an optional `tag` input. The 4-target release matrix publishes `windows-x86_64`, `macos-arm64`, `linux-x86_64`, and `linux-arm64` (`macos-x86_64` is not published and is rejected cleanly by the Unix and npm installers).

| Matrix target | Runner | Published archive |
|---|---|---|
| `windows-x86_64` | `windows-latest` | `ns-windows-x86_64.zip` |
| `macos-arm64` | `macos-15` | `ns-macos-arm64.tar.gz` |
| `linux-x86_64` | `ubuntu-latest` | `ns-linux-x86_64.tar.gz` |
| `linux-arm64` | `ubuntu-24.04-arm` | `ns-linux-arm64.tar.gz` |

Each `build` job runs `blood pkg fetch`, `blood check`, `blood test --engine vm -k ns.core`, `blood test`, compiles `ns` (or `ns.exe`) with `--release`, packages the archive, and uploads it as a build artifact. The downstream `release` job (the only job granted `contents: write`) downloads all 4 archives, generates `SHA256SUMS.txt` with `LC_ALL=C sha256sum ns-* | sort -k2 > SHA256SUMS.txt`, and publishes all archives plus `SHA256SUMS.txt` to the GitHub Release via `softprops/action-gh-release`.

# NativeScript CLI npm launcher

`@nativescript/cli-blood` is an optional npm wrapper that downloads and runs the native Blood `ns` binary for your platform. It installs the `ns`, `tns`, `nativescript`, and `nsc` commands with zero runtime npm dependencies.

## Install

Install the wrapper globally with npm:

```bash
npm install -g @nativescript/cli-blood
```

## How binary resolution works

On each run, `bin/ns.js` resolves the native executable in two steps:

1. If `NS_CLI_BIN` is set, the launcher runs that file directly.
2. Otherwise, the launcher resolves the release tag, checks its local cache directory for the archive matching `process.platform` and `process.arch`, and if no binary is cached, downloads the release archive and `SHA256SUMS.txt` from GitHub Releases over TLS 1.2+ HTTPS, verifies the SHA-256 checksum fail-closed, extracts the executable, and runs it.

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `NS_CLI_BIN` | unset | Path to a local `ns` or `ns.exe` binary. Skips cache lookup and network downloads. |
| `NS_CLI_VERSION` | `latest` | GitHub release tag to download (for example `v9.2.2-blood`). |
| `NS_RELEASE_REPO` | `NativeScript/nativescript-cli` | GitHub repository (`owner/repo`) hosting release archives. |
| `NS_CLI_CACHE_DIR` | OS cache directory | Directory used to cache downloaded native binaries. |

## Supported platforms

- Windows `x86_64` (`ns-windows-x86_64.zip`)
- macOS `arm64` (`ns-macos-arm64.tar.gz`)
- Linux `x86_64` (`ns-linux-x86_64.tar.gz`)
- Linux `arm64` (`ns-linux-arm64.tar.gz`)

# Documentation

This hub maps every guide and reference for the Blood `0.0.26` NativeScript CLI (`ns`). Each document follows one documentation mode so you can jump straight to a task, a lookup reference, or an architecture explanation.

## Documentation map

### Getting started and installation

- [Installation and releases](installation-and-releases.md) explains how to install prebuilt binaries with `scripts/install.sh`, `scripts/install.ps1`, or `@nativescript/cli-blood`, verify SHA-256 checksums, configure offline environments, build from source, regenerate embedded assets, and inspect the pinned CI and release workflows.

### Reference

- [CLI reference](cli-reference.md) lists all `110` built-in commands, `6` dynamic custom platform routes, global and command flags, exit codes, JSON output envelopes, environment variables, and `nativescript.config` fields.
- [Command man pages](man_pages/) contains `96` terminal Markdown help files read directly by `ns help <command>` and compiled into the standalone binary.

### Interactive TUI

- [Interactive terminal workspace](tui.md) covers launching `ns tui`, using the Noir Option 1 sidebar rail and docked output drawer, cycling persisted themes, streaming and cancelling live commands, keyboard shortcuts, and running headless `tui.TestApp` tests.

### Extending NativeScript CLI

- [Hooks and extensions](hooks-and-extensions.md) documents all three hook tiers (lifecycle hooks, generic command middleware, and structured JSON directives), `.ns-hooks.lock.json` integrity verification, JavaScript `$injector` shim compatibility, and out-of-process CLI extensions.
- [Extending platforms](extending-platforms.md) shows how to ship an out-of-process custom platform runner in any language or implement a first-party Blood `PlatformKind` adapter inside `packages/ns_platforms`.
- [Extending commands and the TUI](extending-commands-and-tui.md) walks through adding a built-in Blood CLI command, packaging a standalone CLI extension, and adding a new view to `packages/ns_tui`.

### Architecture and benchmarks

- [Architecture](../ARCHITECTURE.md) describes the 6-package Blood dependency graph, compile-time capability matrix, `15` core service ports, module inventory, forwarding hook layers, unified watch and DevTools proxy design, and verification tiers.
- [Benchmarks](benchmarks.md) reports verified Blood versus legacy Node.js latency, disk footprint, and process startup measurements.
- [Contributing](../CONTRIBUTING.md) covers toolchain prerequisites, workspace verification commands, package boundary rules, testing tiers, and commit conventions.

## Which extension point should I use?

Pick the narrowest extension point that solves your problem. Most projects do not need to modify or recompile `ns`.

| Extension point | Use it when you want to | Language and runtime | Rebuilds `ns`? | Guide |
|---|---|---|---|---|
| **Project hooks (Tier 1, 2, or 3)** | Run scripts around lifecycle stages or any CLI command, skip a prepare or sync cycle, add watch patterns, or pass validated bundler env vars and args back to `ns`. | JavaScript, Python, Bash, PowerShell, Batch, or any native executable. | No | [Hooks and extensions](hooks-and-extensions.md) |
| **Custom platform runner** | Add a new target platform such as Windows, Linux, or an embedded runtime by shipping `buildBinary`, `runnerBinary`, or `scripts/*.js` inside an npm package. | Any language compiled to a binary, or Node.js fallback scripts. | No | [Extending platforms](extending-platforms.md) |
| **CLI extension** | Add new `ns <subcommand>` commands installed under `<profileDir>/extensions/` and discovered lazily on unknown commands. | Compiled Blood binary (`bloodBinary`) or Node.js package (`NodeMap` or `NodeLegacy`). | No | [Hooks and extensions](hooks-and-extensions.md) and [Extending commands and the TUI](extending-commands-and-tui.md) |
| **Native Blood adapter, built-in command, or TUI tab** | Ship first-party platform toolchains, binary wire protocols, core CLI commands, or interactive workspace views with compile-time capability checks. | Blood `0.0.26` inside `packages/`. | Yes | [Architecture](../ARCHITECTURE.md), [Extending platforms](extending-platforms.md), and [Extending commands and the TUI](extending-commands-and-tui.md) |

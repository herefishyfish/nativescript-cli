import * as fs from "fs";
import * as path from "path";
import { ChildProcess } from "child_process";
import { IChildProcess, ISpawnResult } from "../../declarations";
import { ISpawnCommandInfo } from "../../../detached-processes/cleanup-process-definitions";

// Matches processes started from $exe and no others: an app with the same name started from
// another folder (another checkout, another app) is left alone.
export const PROCESSES_OF_EXE_QUERY =
	"Get-Process -Name ([WildcardPattern]::Escape([IO.Path]::GetFileNameWithoutExtension($exe))) -ErrorAction SilentlyContinue | " +
	"Where-Object { $_.Path -eq $exe }";

export const STOP_PROCESSES_OF_EXE = `${PROCESSES_OF_EXE_QUERY} | ForEach-Object { try { $_.Kill(); [void]$_.WaitForExit(10000); $_.Id } catch {} }`;

// Start time (Unix ms) of this CLI process, as the app reads it from the process. Resolved once.
let cliStartTime: Promise<number> | null = null;

const WINDOWS_ABSOLUTE_PATH = /^(?:[a-zA-Z]:[\\/]|\\\\)/;

/**
 * Resolves Windows drive-letter and UNC paths with win32 semantics even when invoked on POSIX
 * hosts (e.g. cross-platform unit tests), while resolving host-native paths with `path.resolve`.
 */
export function resolveWindowsPath(filePath: string): string {
	return WINDOWS_ABSOLUTE_PATH.test(filePath)
		? path.win32.resolve(filePath)
		: path.resolve(filePath);
}

export function isPackagedWindowsAppsPath(filePath: string): boolean {
	return /[\\/]WindowsApps[\\/]/i.test(resolveWindowsPath(filePath));
}

export function sameWindowsPath(a: string, b: string): boolean {
	return (
		resolveWindowsPath(a)
			.replace(/[\\/]+$/, "")
			.toLowerCase() ===
		resolveWindowsPath(b)
			.replace(/[\\/]+$/, "")
			.toLowerCase()
	);
}

export function exeLocalStateDir(exeName: string): string | null {
	const localAppData = process.env.LOCALAPPDATA;
	if (
		!localAppData ||
		!exeName ||
		/[\\/:*?"<>|]/.test(exeName) ||
		exeName === "." ||
		exeName.includes("..")
	) {
		return null;
	}
	return path.join(localAppData, exeName);
}

export function packagedLocalStateDir(pfn: string): string | null {
	const localAppData = process.env.LOCALAPPDATA;
	// An unresolved PFN falls back to the config's app id; never let it leave Packages\.
	if (!localAppData || !/^[\w.-]+$/.test(pfn) || pfn.includes("..")) {
		return null;
	}
	return path.join(localAppData, "Packages", pfn, "LocalState");
}

export function hasUnpackagedBuildOutput(
	projectDir: string | undefined,
	projectName: string,
	exeName: string,
): boolean {
	if (!projectDir) {
		return false;
	}
	const binDir = path.join(
		projectDir,
		"platforms",
		"windows",
		projectName,
		"bin",
	);
	return (
		fs.existsSync(path.join(binDir, `${exeName}.exe`)) &&
		!fs.existsSync(path.join(binDir, "AppxManifest.xml"))
	);
}

export interface IAppxPackageInfo {
	pfn: string;
	installLocation: string;
	isDevelopmentMode: boolean;
}

export async function queryAppxPackage(
	childProcess: IChildProcess,
	appId: string,
): Promise<IAppxPackageInfo | null> {
	try {
		const result = await runWindowsPowerShell(
			childProcess,
			"$id = $env:NS_APP_ID; $like = '*' + [WildcardPattern]::Escape($id) + '*'; " +
				"$p = Get-AppxPackage | Where-Object { $_.Name -eq $id -or $_.PackageFullName -like $like } | Select-Object -First 1; " +
				"if ($p) { $p.PackageFamilyName; $p.InstallLocation; $p.IsDevelopmentMode }",
			{ NS_APP_ID: appId },
			false,
		);
		const [pfn, installLocation, isDevelopmentMode] = (result.stdout || "")
			.split(/\r?\n/)
			.map((line: string) => line.trim());
		if (!pfn) {
			return null;
		}
		return {
			pfn,
			installLocation: installLocation || "",
			isDevelopmentMode: /^true$/i.test(isDevelopmentMode || ""),
		};
	} catch {
		return null;
	}
}

export async function listInstalledAppxPackageNames(
	childProcess: IChildProcess,
): Promise<string[]> {
	try {
		const result = await childProcess.spawnFromEvent(
			"powershell.exe",
			[
				"-NoProfile",
				"-Command",
				// Package Name is the app id (config `id` / `windows.id`).
				"Get-AppxPackage | Select-Object -ExpandProperty Name",
			],
			"close",
			{},
			{ throwError: false },
		);
		return (result.stdout || "")
			.split(/\r?\n/)
			.map((s: string) => s.trim())
			.filter(Boolean);
	} catch {
		return [];
	}
}

export async function removeAppxPackage(
	childProcess: IChildProcess,
	appIdentifier: string,
): Promise<void> {
	// -Name takes wildcards: escape the id so only this package is removed.
	await runWindowsPowerShell(
		childProcess,
		"Get-AppxPackage -Name ([WildcardPattern]::Escape($env:NS_APP_ID)) | Remove-AppxPackage",
		{ NS_APP_ID: appIdentifier },
		false,
	);
}

export async function installAppxPackage(
	childProcess: IChildProcess,
	packageFilePath: string,
): Promise<void> {
	const arch = process.arch === "arm64" ? "arm64" : "x64";
	const dependencyDir = path.join(
		path.dirname(packageFilePath),
		"Dependencies",
		arch,
	);
	const addAppxCommand = fs.existsSync(dependencyDir)
		? "$deps = Get-ChildItem -LiteralPath $env:NS_APPX_DEPS -Filter *.msix -ErrorAction SilentlyContinue; " +
			"if ($deps) { Add-AppxPackage -Path $env:NS_APPX_PATH -DependencyPath $deps.FullName -ForceApplicationShutdown } " +
			"else { Add-AppxPackage -Path $env:NS_APPX_PATH -ForceApplicationShutdown }"
		: "Add-AppxPackage -Path $env:NS_APPX_PATH -ForceApplicationShutdown";
	await runWindowsPowerShell(
		childProcess,
		addAppxCommand,
		{ NS_APPX_PATH: packageFilePath, NS_APPX_DEPS: dependencyDir },
		true,
	);
}

/** Registers the loose debug layout (bin\AppxManifest.xml) in place, preserving LocalState. */
export async function registerLooseAppxLayout(
	childProcess: IChildProcess,
	manifestPath: string,
	appIdentifier: string | undefined,
	logger: ILogger,
): Promise<void> {
	const register =
		"Add-AppxPackage -ForceApplicationShutdown -Register -Path $env:NS_APPX_PATH";
	const values = { NS_APPX_PATH: manifestPath, NS_APP_ID: appIdentifier ?? "" };
	if (!appIdentifier) {
		await runWindowsPowerShell(childProcess, register, values, true);
		return;
	}
	const script =
		"$ErrorActionPreference = 'Stop'; " +
		"$dir = [IO.Path]::GetFullPath((Split-Path -Parent $env:NS_APPX_PATH)).TrimEnd('\\'); " +
		"$name = [WildcardPattern]::Escape($env:NS_APP_ID); " +
		"Get-AppxPackage -Name $name | " +
		"Where-Object { -not $_.IsDevelopmentMode -or [IO.Path]::GetFullPath($_.InstallLocation).TrimEnd('\\') -ne $dir } | " +
		"ForEach-Object { 'Removing ' + $_.PackageFullName + ' registered from ' + $_.InstallLocation; Remove-AppxPackage -Package $_.PackageFullName }; " +
		`try { ${register} } catch { ` +
		"$own = @(Get-AppxPackage -Name $name); if ($own.Count -eq 0) { throw }; " +
		"'The manifest changed: registering ' + $env:NS_APP_ID + ' again, keeping its data'; " +
		"$own | ForEach-Object { Remove-AppxPackage -Package $_.PackageFullName -PreserveApplicationData }; " +
		`${register} }`;
	try {
		const result = await runWindowsPowerShell(
			childProcess,
			script,
			values,
			true,
		);
		for (const line of (result.stdout || "").split(/\r?\n/)) {
			if (line.trim()) {
				logger.info(`[Windows] ${line.trim()}`);
			}
		}
	} catch (err) {
		logger.warn(
			`[Windows] Could not register ${appIdentifier} in place, reinstalling it: ${err}`,
		);
		await removeAppxPackage(childProcess, appIdentifier);
		await runWindowsPowerShell(childProcess, register, values, true);
	}
}

// Values go in as $env:NS_* variables, never script text, so they can't change the command.
export function runWindowsPowerShell(
	childProcess: IChildProcess,
	script: string,
	values: Record<string, string>,
	throwError: boolean,
): Promise<ISpawnResult> {
	return childProcess.spawnFromEvent(
		"powershell.exe",
		["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script],
		"close",
		{ env: { ...process.env, ...values } },
		{ throwError },
	);
}

/**
 * Stops all processes running from `exePath` (matched by exact executable path) and returns
 * their PIDs.
 */
export async function stopProcessesOfExe(
	childProcess: IChildProcess,
	exePath: string,
): Promise<string[]> {
	const result = await runWindowsPowerShell(
		childProcess,
		`$exe = $env:NS_EXE_PATH; ${STOP_PROCESSES_OF_EXE}`,
		{ NS_EXE_PATH: resolveWindowsPath(exePath) },
		false,
	);
	return (result.stdout || "").trim().split(/\s+/).filter(Boolean);
}

/**
 * Whether any live process is currently executing from `exePath` (matched by exact path so
 * another checkout or installed build with the same executable name does not match).
 */
export async function isProcessRunningFromExe(
	childProcess: IChildProcess,
	exePath: string,
): Promise<boolean> {
	if (process.platform !== "win32") {
		return false;
	}
	const result = await runWindowsPowerShell(
		childProcess,
		`$exe = $env:NS_EXE_PATH; $p = ${PROCESSES_OF_EXE_QUERY} | Select-Object -First 1; if ($p) { $p.Id }`,
		{ NS_EXE_PATH: resolveWindowsPath(exePath) },
		false,
	);
	return !!(result.stdout || "").trim();
}

/**
 * Self-contained cleanup command run by the CLI's detached cleanup process after the CLI exits.
 * The executable path is base64-encoded so special characters cannot alter PowerShell parsing.
 */
export function buildStopExeCleanupCommand(exePath: string): ISpawnCommandInfo {
	const exeBase64 = Buffer.from(resolveWindowsPath(exePath), "utf8").toString(
		"base64",
	);
	const script =
		`$exe = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${exeBase64}')); ` +
		STOP_PROCESSES_OF_EXE;
	return {
		command: "powershell.exe",
		args: [
			"-NoProfile",
			"-NonInteractive",
			"-ExecutionPolicy",
			"Bypass",
			"-EncodedCommand",
			Buffer.from(script, "utf16le").toString("base64"),
		],
		timeout: 20000,
	};
}

/** Exact CLI process start time (Unix ms) matching DevSessionWatchdog.cs; falls back to estimate. */
export function getCliStartTime(childProcess: IChildProcess): Promise<number> {
	if (!cliStartTime) {
		cliStartTime = (async () => {
			const estimate = Math.round(Date.now() - process.uptime() * 1000);
			try {
				const result = await runWindowsPowerShell(
					childProcess,
					"[DateTimeOffset]::new((Get-Process -Id $env:NS_CLI_PID).StartTime).ToUnixTimeMilliseconds()",
					{ NS_CLI_PID: String(process.pid) },
					false,
				);
				const exact = parseInt((result.stdout || "").trim(), 10);
				return Number.isFinite(exact) && exact > 0 ? exact : estimate;
			} catch {
				return estimate;
			}
		})();
	}
	return cliStartTime;
}

/**
 * Terminates a spawned ChildProcess and waits for exit, close, or async spawn error (up to
 * `timeoutMs`) so callers never stall 5s on failed spawns or race with an exiting process.
 */
export async function terminateChildProcess(
	proc: ChildProcess,
	timeoutMs = 5000,
): Promise<void> {
	if (!proc.pid || proc.exitCode !== null || proc.signalCode !== null) {
		return;
	}
	await new Promise<void>((resolve) => {
		let done = false;
		const finish = () => {
			if (!done) {
				done = true;
				clearTimeout(timer);
				resolve();
			}
		};
		const timer = setTimeout(finish, timeoutMs);
		timer.unref?.();
		proc.once("exit", finish);
		proc.once("close", finish);
		proc.once("error", finish);
		try {
			proc.kill();
		} catch {
			finish();
		}
	});
}

/**
 * Waits briefly for Windows to release image/file locks on a writable executable after
 * termination so an immediate rebuild does not fail with MSB3027.
 * Read-only packaged WindowsApps paths and EACCES/EPERM errors return immediately instead of
 * stalling for the full timeout.
 */
export async function waitForFileUnlock(
	filePath: string,
	timeoutMs = 2000,
): Promise<void> {
	if (
		!filePath ||
		isPackagedWindowsAppsPath(filePath) ||
		!fs.existsSync(filePath)
	) {
		return;
	}
	const deadline = Date.now() + timeoutMs;
	while (true) {
		try {
			const fd = fs.openSync(filePath, "r+");
			fs.closeSync(fd);
			return;
		} catch (err: any) {
			if (err?.code !== "EBUSY" || Date.now() >= deadline) {
				return;
			}
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
	}
}

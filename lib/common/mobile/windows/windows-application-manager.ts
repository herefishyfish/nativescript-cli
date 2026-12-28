import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { ChildProcess } from "child_process";
import { ApplicationManagerBase } from "../application-manager-base";
import { IHooksService, IChildProcess, IDictionary } from "../../declarations";
import { IBuildData } from "../../../definitions/build";
import { ICleanupService } from "../../../definitions/cleanup-service";
import { IOptions } from "../../../declarations";
import { ISpawnCommandInfo } from "../../../detached-processes/cleanup-process-definitions";
import { getWindowsExecutableName } from "./windows-executable";
import { WindowsLogRelay, attachPipedOutput } from "./windows-log-relay";
import {
	buildStopExeCleanupCommand,
	exeLocalStateDir,
	getCliStartTime,
	hasUnpackagedBuildOutput,
	installAppxPackage,
	isProcessRunningFromExe,
	listInstalledAppxPackageNames,
	packagedLocalStateDir,
	queryAppxPackage,
	registerLooseAppxLayout,
	removeAppxPackage,
	resolveWindowsPath,
	sameWindowsPath,
	stopProcessesOfExe,
	terminateChildProcess,
	waitForFileUnlock,
} from "./windows-process";

// LocalState sentinel files shared with the app host (RuntimeHost.cs).
export const WINDOWS_INSPECTOR_MARKER = "ns-inspector";
export const WINDOWS_DEBUGBREAK_MARKER = "ns-debugbreak";
export const WINDOWS_DEBUGGER_STARTED_MARKER = "ns-debugger-started";
// Present while the app's debug host is watching for WINDOWS_LIVESYNC_MARKER.
export const WINDOWS_LIVESYNC_READY_MARKER = "ns-livesync-ready";
export const WINDOWS_LIVESYNC_MARKER = "ns-livesync";
// {"pid", "startTime"} of the CLI that launched the app: a debug host exits when that process does
// (DevSessionWatchdog.cs), so a killed CLI doesn't leave the app running.
export const WINDOWS_DEV_SESSION_MARKER = "ns-dev-session";

type RegisteredWindowsApp =
	| { kind: "exe"; exePath: string; localStateDir: string | null }
	| {
			kind: "msix";
			pfn: string;
			installLocation: string;
			localStateDir: string | null;
	  };

function isExeBuildOutput(
	validBuildOutputData?: Mobile.IValidBuildOutputHint,
): boolean {
	return !!(
		validBuildOutputData?.packageNames?.length &&
		validBuildOutputData.packageNames.every((name) =>
			name.toLowerCase().endsWith(".exe"),
		)
	);
}

export class WindowsApplicationManager extends ApplicationManagerBase {
	public readonly logRelay: WindowsLogRelay;

	// Keyed strictly by appId so two apps with the same projectName never collide.
	private _apps: Map<string, RegisteredWindowsApp> = new Map();
	private _activeAppId: string | null = null;
	private _runningProcess: ChildProcess | null = null;
	private _runningAppId: string | null = null;
	private _runningExePath: string | null = null;
	private _runningProcessCleanupRegistered = false;
	private _launchGeneration = 0;
	private _detachPipedOutputs: (() => void)[] = [];
	// The stop scheduled for when the CLI exits, per app.
	private _stopOnExit: Map<string, ISpawnCommandInfo> = new Map();

	constructor(
		$logger: ILogger,
		$hooksService: IHooksService,
		$deviceLogProvider: Mobile.IDeviceLogProvider,
		private $childProcess: IChildProcess,
		private _restartLogStream?: () => Promise<void>,
		private $cleanupService?: ICleanupService,
		private $options?: IOptions,
	) {
		super($logger, $hooksService, $deviceLogProvider);
		this.logRelay = new WindowsLogRelay($deviceLogProvider);
	}

	public async getInstalledApplications(): Promise<string[]> {
		return listInstalledAppxPackageNames(this.$childProcess);
	}

	// Unpackaged EXEs are not in the Appx database; check in-memory registrations and unpackaged
	// project outputs (e.g. `ns debug windows --start` in a fresh CLI process) before falling back
	// to Get-AppxPackage. Packaged/release checks never accept an in-memory EXE registration.
	public async isApplicationInstalled(
		appIdentifier: string,
		options?: Mobile.IApplicationInstalledOptions,
	): Promise<boolean> {
		const wantsPackaged = !!(
			options?.release ||
			options?.packaged ||
			this.$options?.release ||
			this.$options?.packaged
		);
		if (!wantsPackaged && appIdentifier) {
			const registered = this._apps.get(appIdentifier);
			if (registered?.kind === "exe") {
				return fs.existsSync(registered.exePath);
			}
			if (!registered && options?.projectName) {
				const exeName = getWindowsExecutableName(options.projectName);
				const stateDir = exeLocalStateDir(exeName);
				const hasDebugMarker = !!(
					stateDir &&
					fs.existsSync(path.join(stateDir, WINDOWS_DEBUGGER_STARTED_MARKER))
				);
				if (
					hasDebugMarker ||
					hasUnpackagedBuildOutput(
						options.projectDir,
						options.projectName,
						exeName,
					)
				) {
					return true;
				}
			}
		}
		return super.isApplicationInstalled(appIdentifier);
	}

	// Unpackaged EXEs are not in the Appx database; skip the base class's
	// isApplicationInstalled / uninstallApplication PowerShell round-trips.
	public async reinstallApplication(
		appIdentifier: string,
		packageFilePath: string,
		buildData?: IBuildData,
	): Promise<void> {
		if (packageFilePath?.toLowerCase().endsWith(".exe")) {
			await this.installApplication(packageFilePath, appIdentifier, buildData);
			return;
		}
		await super.reinstallApplication(appIdentifier, packageFilePath, buildData);
	}

	public async installApplication(
		packageFilePath: string,
		appIdentifier?: string,
		_buildData?: IBuildData,
	): Promise<void> {
		if (packageFilePath?.toLowerCase().endsWith(".exe")) {
			this.$logger.info(`[Windows] Registering EXE: ${packageFilePath}`);
			const exeBase = path.basename(
				packageFilePath,
				path.extname(packageFilePath),
			);
			const key = appIdentifier || exeBase;
			this._apps.set(key, {
				kind: "exe",
				exePath: packageFilePath,
				localStateDir: exeLocalStateDir(exeBase),
			});
			this._activeAppId = key;
			return;
		}

		this.$logger.info(
			`[Windows] Installing MSIX/APPX from: ${packageFilePath}`,
		);
		if (packageFilePath.toLowerCase().endsWith("appxmanifest.xml")) {
			await registerLooseAppxLayout(
				this.$childProcess,
				packageFilePath,
				appIdentifier,
				this.$logger,
			);
		} else {
			// A package install doesn't replace a development registration of the same version
			// (0x80073CFB), so the existing package is removed first.
			if (appIdentifier) {
				try {
					this.$logger.info(
						`[Windows] Attempting to remove existing package: ${appIdentifier}`,
					);
					await this.uninstallApplication(appIdentifier);
				} catch (err) {
					this.$logger.warn(`[Windows] Pre-install uninstall failed: ${err}`);
				}
			}
			await installAppxPackage(this.$childProcess, packageFilePath);
		}
		if (appIdentifier) {
			this._apps.delete(appIdentifier);
			await this._resolvePackageFamilyName(appIdentifier);
			this._activeAppId = appIdentifier;
		}
	}

	public async uninstallApplication(appIdentifier: string): Promise<void> {
		this._apps.delete(appIdentifier);
		if (this._activeAppId === appIdentifier) {
			this._activeAppId = null;
		}
		await removeAppxPackage(this.$childProcess, appIdentifier);
	}

	// Explicit override matching IStartApplicationData so waitForDebugger is preserved.
	public async restartApplication(
		appData: Mobile.IStartApplicationData,
	): Promise<void> {
		await this.stopApplication(appData);
		await this.startApplication(appData);
	}

	/**
	 * Returns console.log in the active app's local-state dir (%LOCALAPPDATA%\<exeName> for
	 * unpackaged EXEs or Packages\<PFN>\LocalState for MSIX), falling back to os.tmpdir().
	 */
	public getLogFilePath(): string {
		const localStateDir = this._getActiveLocalStateDir();
		if (localStateDir) {
			return path.join(localStateDir, "console.log");
		}
		const systemConsoleLog = path.join(os.tmpdir(), "console.log");
		const systemLegacyLog = path.join(os.tmpdir(), "ns_trace.log");
		if (fs.existsSync(systemConsoleLog)) return systemConsoleLog;
		if (fs.existsSync(systemLegacyLog)) return systemLegacyLog;
		return systemConsoleLog;
	}

	/** Returns nativescript-crash.log in the active app's local-state dir, or null if unknown. */
	public getCrashLogPath(): string | null {
		const localStateDir = this._getActiveLocalStateDir();
		return localStateDir
			? path.join(localStateDir, "nativescript-crash.log")
			: null;
	}

	public async startApplication(
		appData: Mobile.IStartApplicationData,
	): Promise<void> {
		const appKey =
			appData.appId ||
			(appData.projectName
				? getWindowsExecutableName(appData.projectName)
				: "");
		const registered = appKey ? this._apps.get(appKey) : undefined;
		const exeCandidate = registered?.kind === "exe" ? registered.exePath : null;
		const isExe = !!(exeCandidate && fs.existsSync(exeCandidate));
		const ownsSession = this._ownsSession(appData);

		let localStateDir: string | null = null;
		let resolvedPfn: string | null = null;
		if (isExe) {
			const exeBase = path.basename(
				exeCandidate as string,
				path.extname(exeCandidate as string),
			);
			localStateDir = exeLocalStateDir(exeBase);
			if (appKey) {
				this._apps.set(appKey, {
					kind: "exe",
					exePath: exeCandidate as string,
					localStateDir,
				});
			}
		} else {
			resolvedPfn = await this._resolvePackageFamilyName(appData.appId);
			localStateDir = packagedLocalStateDir(resolvedPfn);
		}
		this._activeAppId = appKey || null;
		this.logRelay.reset();

		// Truncate trace and crash logs once before restarting the tailers so startup logs
		// are never raced or replayed from a previous session.
		for (const filePath of [this.getLogFilePath(), this.getCrashLogPath()]) {
			if (filePath) {
				try {
					fs.writeFileSync(filePath, "", "utf8");
				} catch {
					/* ignore: log dir may not exist yet */
				}
			}
		}

		// Write or clear inspector / break-on-start markers; clearing on normal runs prevents
		// an unconsumed marker from a previous crash from pausing the next launch.
		if (appData.debugMode || appData.waitForDebugger) {
			this._deleteMarker(localStateDir, WINDOWS_DEBUGGER_STARTED_MARKER);
			this._writeMarker(localStateDir, WINDOWS_INSPECTOR_MARKER);
		} else {
			this._deleteMarker(localStateDir, WINDOWS_INSPECTOR_MARKER);
		}
		if (appData.waitForDebugger) {
			this._writeMarker(localStateDir, WINDOWS_DEBUGBREAK_MARKER);
		} else {
			this._deleteMarker(localStateDir, WINDOWS_DEBUGBREAK_MARKER);
		}
		if (ownsSession) {
			await this._startDevSession(
				appData,
				localStateDir,
				isExe ? (exeCandidate as string) : null,
			);
		} else {
			this._deleteMarker(localStateDir, WINDOWS_DEV_SESSION_MARKER);
		}

		if (this._restartLogStream) {
			await this._restartLogStream();
		}

		if (isExe) {
			await this._launchExe(appKey, exeCandidate as string, ownsSession);
		} else {
			const pfn = resolvedPfn ?? appData.appId;
			this.$logger.info(`[Windows] Launching UWP: ${pfn}!App`);
			const proc = this.$childProcess.spawn(
				"explorer.exe",
				[`shell:AppsFolder\\${pfn}!App`],
				{ detached: true, stdio: "ignore" },
			);
			proc.unref();
		}
	}

	private async _launchExe(
		appKey: string,
		exePath: string,
		ownsSession: boolean,
	): Promise<void> {
		const gen = ++this._launchGeneration;
		this._detachRunningPipes();

		this.$logger.info(`[Windows] Launching EXE: ${exePath}`);
		const proc = this.$childProcess.spawn(exePath, [], {
			cwd: path.dirname(exePath),
			detached: !ownsSession,
			stdio: ownsSession ? ["ignore", "pipe", "pipe"] : "ignore",
		});

		let exited = false;
		let killRegistered = false;
		const pid = proc.pid ? String(proc.pid) : null;

		const clearRunning = () => {
			exited = true;
			if (this._runningProcess === proc) {
				this._runningProcess = null;
				this._runningAppId = null;
				this._runningExePath = null;
				this._runningProcessCleanupRegistered = false;
			}
			if (this._launchGeneration === gen) {
				this._detachRunningPipes();
			}
			if (killRegistered && pid) {
				killRegistered = false;
				this.$cleanupService
					?.removeKillProcess(pid)
					.catch((): void => undefined);
			}
		};

		// Attach exit/error listeners synchronously BEFORE awaiting addKillProcess so a
		// fast exit or async spawn error is never missed.
		proc.once("exit", clearRunning);
		proc.once("error", (err) => {
			this.$logger.warn(`[Windows] Failed to run EXE ${exePath}: ${err}`);
			clearRunning();
		});

		if (ownsSession) {
			const isActive = () => this._launchGeneration === gen;
			this._detachPipedOutputs = [
				attachPipedOutput(
					proc.stdout,
					(line) => this.logRelay.emit("pipe", line),
					isActive,
				),
				attachPipedOutput(
					proc.stderr,
					(line) => this.logRelay.emit("pipe", line),
					isActive,
				),
			];
		} else {
			proc.unref();
		}

		this._runningProcess = proc;
		this._runningAppId = appKey || null;
		this._runningExePath = exePath;
		this._runningProcessCleanupRegistered = false;

		if (pid && ownsSession && this.$cleanupService && !exited) {
			await this.$cleanupService.addKillProcess(pid);
			if (exited) {
				await this.$cleanupService
					.removeKillProcess(pid)
					.catch((): void => undefined);
			} else {
				killRegistered = true;
				if (this._runningProcess === proc) {
					this._runningProcessCleanupRegistered = true;
				}
			}
		}
	}

	/**
	 * Whether the app is currently running from `exePath`. Uses the tracked child process in
	 * memory when it belongs to `appId` and `exePath` (0ms, no PowerShell) and falls back to
	 * an async path-scoped OS check.
	 */
	public async isRunningFromExe(
		appId: string,
		exePath: string,
	): Promise<boolean> {
		if (
			this._runningProcess &&
			this._runningProcess.exitCode === null &&
			this._runningProcess.signalCode === null &&
			this._runningAppId === appId &&
			this._runningExePath &&
			sameWindowsPath(this._runningExePath, exePath)
		) {
			return true;
		}
		return isProcessRunningFromExe(this.$childProcess, exePath);
	}

	public async stopApplication(
		appData: Mobile.IApplicationData,
	): Promise<void> {
		const registered = appData?.appId
			? this._apps.get(appData.appId)
			: undefined;
		if (registered?.localStateDir) {
			this._deleteMarker(registered.localStateDir, WINDOWS_DEV_SESSION_MARKER);
		}

		const proc = this._runningProcess;
		const pid = proc?.pid ? String(proc.pid) : null;
		const hadCleanup = this._runningProcessCleanupRegistered;
		this._runningProcess = null;
		this._runningAppId = null;
		this._runningExePath = null;
		this._runningProcessCleanupRegistered = false;
		this._detachRunningPipes();
		if (proc) {
			await terminateChildProcess(proc);
			if (hadCleanup && pid) {
				await this.$cleanupService?.removeKillProcess(pid);
			}
		}

		const targetExePath =
			registered?.kind === "exe"
				? resolveWindowsPath(registered.exePath)
				: await this._getPackagedExePath(appData);
		if (targetExePath) {
			await stopProcessesOfExe(this.$childProcess, targetExePath);
			await waitForFileUnlock(targetExePath);
		}
	}

	public async tryStartApplication(
		appData: Mobile.IApplicationData,
	): Promise<void> {
		try {
			await this.startApplication(appData as Mobile.IStartApplicationData);
		} catch {
			/* ignore */
		}
	}

	public async getDebuggableApps(): Promise<
		Mobile.IDeviceApplicationInformation[]
	> {
		return [];
	}

	public async getDebuggableAppViews(
		_appIdentifiers: string[],
	): Promise<IDictionary<Mobile.IDebugWebViewInfo[]>> {
		return {} as IDictionary<Mobile.IDebugWebViewInfo[]>;
	}

	/**
	 * Whether the app is registered from `directory` matching the requested build output
	 * (unpackaged EXE in-memory registration vs loose MSIX development registration in bin\).
	 * Never lets an in-memory EXE entry satisfy a packaged MSIX or release check.
	 */
	public async isRegisteredFrom(
		appIdentifier: string,
		directory: string,
		validBuildOutputData?: Mobile.IValidBuildOutputHint,
	): Promise<boolean> {
		const expectsExe = isExeBuildOutput(validBuildOutputData);
		const expectsPackaged =
			(!!validBuildOutputData?.packageNames?.length && !expectsExe) ||
			!!this.$options?.packaged ||
			!!this.$options?.release;
		const registered = appIdentifier
			? this._apps.get(appIdentifier)
			: undefined;

		if (expectsExe) {
			return !!(
				registered?.kind === "exe" &&
				sameWindowsPath(path.dirname(registered.exePath), directory) &&
				fs.existsSync(registered.exePath)
			);
		}
		if (!expectsPackaged && registered?.kind === "exe") {
			return (
				sameWindowsPath(path.dirname(registered.exePath), directory) &&
				fs.existsSync(registered.exePath)
			);
		}

		const pkg = await this._queryPackage(appIdentifier);
		return (
			!!pkg?.installLocation &&
			pkg.isDevelopmentMode &&
			sameWindowsPath(pkg.installLocation, directory)
		);
	}

	/** Returns a path in the app's local-state dir, or null without %LOCALAPPDATA%. */
	public async getLocalStateFilePath(
		appId: string,
		fileName: string,
		appHint?: { projectDir?: string; projectName?: string },
	): Promise<string | null> {
		const localStateDir = await this._resolveLocalStateDir(
			appId,
			fileName,
			appHint,
		);
		return localStateDir ? path.join(localStateDir, fileName) : null;
	}

	/** Signals the running app host to apply files synced into bin\app via Webpack HMR. */
	public async signalLiveSync(appId: string): Promise<boolean> {
		const localStateDir = await this._resolveLocalStateDir(appId);
		if (!localStateDir) {
			return false;
		}
		if (
			!fs.existsSync(path.join(localStateDir, WINDOWS_LIVESYNC_READY_MARKER))
		) {
			return false;
		}
		try {
			fs.writeFileSync(
				path.join(localStateDir, WINDOWS_LIVESYNC_MARKER),
				String(Date.now()),
				"utf8",
			);
			return true;
		} catch (e) {
			this.$logger.trace(
				`[Windows] Could not write ${WINDOWS_LIVESYNC_MARKER} marker: ${e}`,
			);
			return false;
		}
	}

	private async _resolvePackageFamilyName(appId: string): Promise<string> {
		const existing = this._apps.get(appId);
		if (existing?.kind === "msix" && existing.pfn) {
			return existing.pfn;
		}
		await this._queryPackage(appId);
		const updated = this._apps.get(appId);
		return updated?.kind === "msix" ? updated.pfn : appId;
	}

	private async _queryPackage(
		appId: string,
	): Promise<{ installLocation: string; isDevelopmentMode: boolean } | null> {
		const pkg = await queryAppxPackage(this.$childProcess, appId);
		if (!pkg) {
			return null;
		}
		this._apps.set(appId, {
			kind: "msix",
			pfn: pkg.pfn,
			installLocation: pkg.installLocation,
			localStateDir: packagedLocalStateDir(pkg.pfn),
		});
		return {
			installLocation: pkg.installLocation,
			isDevelopmentMode: pkg.isDevelopmentMode,
		};
	}

	private async _getPackagedExePath(
		appData: Mobile.IApplicationData,
	): Promise<string | null> {
		let entry = appData?.appId ? this._apps.get(appData.appId) : undefined;
		if (entry?.kind !== "msix" || !entry.installLocation) {
			await this._queryPackage(appData.appId);
			entry = this._apps.get(appData.appId);
		}
		return entry?.kind === "msix" && entry.installLocation
			? resolveWindowsPath(
					path.join(
						entry.installLocation,
						`${getWindowsExecutableName(appData.projectName)}.exe`,
					),
				)
			: null;
	}

	private _ownsSession(appData: Mobile.IApplicationData): boolean {
		return !this.$options?.justlaunch && !appData.justLaunch;
	}

	private async _startDevSession(
		appData: Mobile.IApplicationData,
		localStateDir: string | null,
		exePathOverride?: string | null,
	): Promise<void> {
		const markerPath = localStateDir
			? path.join(localStateDir, WINDOWS_DEV_SESSION_MARKER)
			: null;
		if (markerPath) {
			try {
				const session = {
					pid: process.pid,
					startTime: await getCliStartTime(this.$childProcess),
				};
				fs.mkdirSync(path.dirname(markerPath), { recursive: true });
				fs.writeFileSync(markerPath, JSON.stringify(session), "utf8");
				this.$logger.trace(
					`[Windows] Wrote ${WINDOWS_DEV_SESSION_MARKER} marker: ${JSON.stringify(session)}`,
				);
			} catch (e) {
				this.$logger.trace(
					`[Windows] Could not write ${WINDOWS_DEV_SESSION_MARKER} marker: ${e}`,
				);
			}
		}

		const exePath = exePathOverride
			? resolveWindowsPath(exePathOverride)
			: await this._getPackagedExePath(appData);
		if (!this.$cleanupService || !exePath) {
			return;
		}
		const stop = buildStopExeCleanupCommand(exePath);
		const scheduled = this._stopOnExit.get(appData.appId);
		if (scheduled && scheduled.args.join(" ") === stop.args.join(" ")) {
			return;
		}
		try {
			if (scheduled) {
				await this.$cleanupService.removeCleanupCommand(scheduled);
			}
			await this.$cleanupService.addCleanupCommand(stop);
			if (markerPath) {
				await this.$cleanupService.addCleanupDeleteAction(markerPath);
			}
			this._stopOnExit.set(appData.appId, stop);
		} catch (e) {
			this.$logger.trace(
				`[Windows] Could not schedule stopping the app on exit: ${e}`,
			);
		}
	}

	private _detachRunningPipes(): void {
		for (const detach of this._detachPipedOutputs) {
			detach();
		}
		this._detachPipedOutputs = [];
	}

	private async _resolveLocalStateDir(
		appId: string,
		fileName?: string,
		appHint?: { projectDir?: string; projectName?: string },
	): Promise<string | null> {
		const registered = appId ? this._apps.get(appId) : undefined;
		if (registered) {
			if (registered.kind === "exe" && !this.$options?.packaged) {
				return registered.localStateDir;
			}
			if (registered.kind === "msix") {
				return registered.localStateDir;
			}
		}
		if (!this.$options?.packaged && appHint?.projectName) {
			const exeName = getWindowsExecutableName(appHint.projectName);
			const candidateDir = exeLocalStateDir(exeName);
			if (
				candidateDir &&
				((fileName && fs.existsSync(path.join(candidateDir, fileName))) ||
					hasUnpackagedBuildOutput(
						appHint.projectDir,
						appHint.projectName,
						exeName,
					))
			) {
				return candidateDir;
			}
		}
		const pfn = await this._resolvePackageFamilyName(appId);
		return packagedLocalStateDir(pfn);
	}

	private _getActiveLocalStateDir(): string | null {
		if (this._activeAppId) {
			const active = this._apps.get(this._activeAppId);
			if (active) {
				return active.localStateDir;
			}
		}
		for (const app of this._apps.values()) {
			if (app.localStateDir) {
				return app.localStateDir;
			}
		}
		return null;
	}

	private _deleteMarker(localStateDir: string | null, name: string): void {
		if (!localStateDir) return;
		try {
			fs.rmSync(path.join(localStateDir, name), { force: true });
		} catch (e) {
			this.$logger.trace(`[Windows] Could not delete ${name} marker: ${e}`);
		}
	}

	private _writeMarker(localStateDir: string | null, name: string): void {
		if (!localStateDir) return;
		const markerPath = path.join(localStateDir, name);
		try {
			fs.mkdirSync(path.dirname(markerPath), { recursive: true });
			fs.writeFileSync(markerPath, "", "utf8");
			this.$logger.info(`[Windows] Wrote ${name} marker: ${markerPath}`);
		} catch (e) {
			this.$logger.warn(`[Windows] Could not write ${name} marker: ${e}`);
		}
	}
}

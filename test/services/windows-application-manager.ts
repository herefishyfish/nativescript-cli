import { assert } from "chai";
import { EventEmitter } from "events";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { PassThrough } from "stream";
import {
	WINDOWS_DEBUGBREAK_MARKER,
	WINDOWS_DEBUGGER_STARTED_MARKER,
	WINDOWS_DEV_SESSION_MARKER,
	WINDOWS_INSPECTOR_MARKER,
	WINDOWS_LIVESYNC_MARKER,
	WINDOWS_LIVESYNC_READY_MARKER,
	WindowsApplicationManager,
} from "../../lib/common/mobile/windows/windows-application-manager";
import { createLineDecoder } from "../../lib/common/mobile/windows/windows-log-relay";
import { WindowsDevice } from "../../lib/common/mobile/windows/windows-device";
import {
	isPackagedWindowsAppsPath,
	resolveWindowsPath,
	sameWindowsPath,
	waitForFileUnlock,
} from "../../lib/common/mobile/windows/windows-process";
import { DeviceInstallAppService } from "../../lib/services/device/device-install-app-service";
import * as stubs from "../stubs";

// What Get-AppxPackage reports for the app: family name, install location, IsDevelopmentMode.
const installDir = path.join(
	"C:",
	"projects",
	"MyApp",
	"platforms",
	"windows",
	"MyApp",
	"bin",
);

interface IFakeChildProcess extends EventEmitter {
	pid: number;
	exitCode: number | null;
	signalCode: NodeJS.Signals | null;
	stdout: PassThrough | null;
	stderr: PassThrough | null;
	killed: boolean;
	unrefCalled: boolean;
	killCalled: boolean;
	unref: () => void;
	kill: () => boolean;
}

function createFakeChildProcess(
	pid: number,
	options?: { piped?: boolean; autoExitOnKill?: boolean },
): IFakeChildProcess {
	const proc = new EventEmitter() as IFakeChildProcess;
	proc.pid = pid;
	proc.exitCode = null;
	proc.signalCode = null;
	proc.stdout = options?.piped === false ? null : new PassThrough();
	proc.stderr = options?.piped === false ? null : new PassThrough();
	proc.killed = false;
	proc.unrefCalled = false;
	proc.killCalled = false;
	proc.unref = () => {
		proc.unrefCalled = true;
	};
	proc.kill = () => {
		proc.killCalled = true;
		proc.killed = true;
		if (options?.autoExitOnKill !== false) {
			setImmediate(() => {
				proc.exitCode = 0;
				proc.emit("exit", 0, null);
				proc.emit("close", 0, null);
			});
		}
		return true;
	};
	return proc;
}

function createManager(
	packageInfo: string,
	extras?: {
		restartLogStream?: () => Promise<void>;
		cleanupService?: any;
		options?: any;
		spawnFactory?: (
			cmd: string,
			args: string[],
			opts: any,
		) => IFakeChildProcess;
	},
) {
	const calls: { script: string; env: NodeJS.ProcessEnv }[] = [];
	const spawnCalls: {
		command: string;
		args: string[];
		options: any;
		proc: IFakeChildProcess;
	}[] = [];
	const loggedLines: { line: string; platform: string; deviceId: string }[] =
		[];
	const childProcess = <any>{
		spawnFromEvent: async (
			_command: string,
			args: string[],
			_event: string,
			options: { env?: NodeJS.ProcessEnv },
		) => {
			const script = args[args.length - 1];
			calls.push({ script, env: options?.env ?? {} });
			return {
				stdout: script.includes("Get-AppxPackage") ? packageInfo : "",
				stderr: "",
				exitCode: 0,
			};
		},
		spawn: (command: string, args: string[] = [], options: any = {}) => {
			const proc = extras?.spawnFactory
				? extras.spawnFactory(command, args, options)
				: createFakeChildProcess(4242, {
						piped: Array.isArray(options?.stdio) && options.stdio[1] === "pipe",
					});
			spawnCalls.push({ command, args, options, proc });
			return proc;
		},
	};
	const manager = new WindowsApplicationManager(
		<any>new stubs.LoggerStub(),
		<any>new stubs.HooksServiceStub(),
		<any>{
			logData: (line: string, platform: string, deviceId: string): void => {
				loggedLines.push({ line, platform, deviceId });
			},
			setApplicationPidForDevice: (): void => undefined,
		},
		childProcess,
		extras?.restartLogStream,
		extras?.cleanupService,
		extras?.options,
	);
	return { manager, calls, spawnCalls, loggedLines };
}

describe("WindowsApplicationManager", () => {
	describe("isRegisteredFrom", () => {
		it("is true for a development registration of that folder", async () => {
			const { manager } = createManager(
				`MyApp_abc\r\n${installDir}\r\nTrue\r\n`,
			);
			assert.isTrue(
				await manager.isRegisteredFrom("org.test.myapp", installDir + path.sep),
			);
		});

		it("is false for a package installed from an .msix (a release run)", async () => {
			const { manager } = createManager(
				`MyApp_abc\r\nC:\\Program Files\\WindowsApps\\MyApp_1.0.0.0_x64__abc\r\nFalse\r\n`,
			);
			assert.isFalse(
				await manager.isRegisteredFrom("org.test.myapp", installDir),
			);
		});

		it("is false for a registration of another folder", async () => {
			const other = path.join("C:", "other", "MyApp", "bin");
			const { manager } = createManager(`MyApp_abc\r\n${other}\r\nTrue\r\n`);
			assert.isFalse(
				await manager.isRegisteredFrom("org.test.myapp", installDir),
			);
		});

		it("is false when the app isn't installed", async () => {
			const { manager } = createManager("");
			assert.isFalse(
				await manager.isRegisteredFrom("org.test.myapp", installDir),
			);
		});
	});

	describe("stopApplication", () => {
		it("stops only processes started from the registered exe", async () => {
			const { manager, calls } = createManager(
				`MyApp_abc\r\n${installDir}\r\nTrue\r\n`,
			);
			await manager.stopApplication({
				appId: "org.test.myapp",
				projectName: "MyApp",
				projectDir: "",
			});

			const stop = calls.find((c) => c.script.includes("Kill()"));
			assert.isOk(stop, "no stop command was run");
			assert.include(stop.script, "$_.Path -eq $exe");
			assert.notInclude(stop.script, "Stop-Process");
			assert.equal(
				stop.env.NS_EXE_PATH,
				path.win32.join(installDir, "MyApp.exe"),
			);
		});

		it("normalizes Windows drive-letter and UNC paths portably across platforms", () => {
			assert.equal(
				resolveWindowsPath("C:/projects/MyApp/platforms/windows/MyApp/bin/MyApp.exe"),
				"C:\\projects\\MyApp\\platforms\\windows\\MyApp\\bin\\MyApp.exe",
			);
			assert.equal(
				resolveWindowsPath("\\\\server\\share\\MyApp\\..\\MyApp\\MyApp.exe"),
				"\\\\server\\share\\MyApp\\MyApp.exe",
			);
			assert.isTrue(
				sameWindowsPath(
					"C:/projects/MyApp/bin/",
					"c:\\projects\\MyApp\\bin",
				),
			);
		});

		it("stops nothing when the app isn't installed", async () => {
			const { manager, calls } = createManager("");
			await manager.stopApplication({
				appId: "org.test.myapp",
				projectName: "MyApp",
				projectDir: "",
			});

			assert.isUndefined(calls.find((c) => c.script.includes("Kill()")));
		});
	});

	describe("unpackaged EXE dev mode", () => {
		let tempRoot: string;
		let localAppDataDir: string;
		let binDir: string;
		let exePath: string;
		let prevLocalAppData: string | undefined;

		beforeEach(() => {
			tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ns-win-unpackaged-"));
			localAppDataDir = path.join(tempRoot, "LocalAppData");
			binDir = path.join(tempRoot, "platforms", "windows", "MyApp", "bin");
			exePath = path.join(binDir, "MyApp.exe");
			fs.mkdirSync(localAppDataDir, { recursive: true });
			fs.mkdirSync(binDir, { recursive: true });
			fs.writeFileSync(exePath, "fake-exe");
			prevLocalAppData = process.env.LOCALAPPDATA;
			process.env.LOCALAPPDATA = localAppDataDir;
		});

		afterEach(() => {
			if (prevLocalAppData === undefined) {
				delete process.env.LOCALAPPDATA;
			} else {
				process.env.LOCALAPPDATA = prevLocalAppData;
			}
			fs.rmSync(tempRoot, { recursive: true, force: true });
		});

		it("registers EXE via installApplication/reinstallApplication without any PowerShell calls", async () => {
			const { manager, calls } = createManager("");
			await manager.reinstallApplication("org.test.myapp", exePath, <any>{
				clean: true,
			});

			assert.isEmpty(calls, "EXE install should not invoke PowerShell");
			assert.isTrue(await manager.isApplicationInstalled("org.test.myapp"));
			assert.isTrue(
				await manager.isRegisteredFrom("org.test.myapp", binDir, {
					packageNames: ["MyApp.exe"],
				}),
			);
			assert.isFalse(
				await manager.isRegisteredFrom(
					"org.test.myapp",
					path.join(tempRoot, "other"),
					{ packageNames: ["MyApp.exe"] },
				),
			);
			assert.isEmpty(calls, "EXE queries should not invoke Get-AppxPackage");

			// Deleting the EXE on disk invalidates the registration check
			fs.unlinkSync(exePath);
			assert.isFalse(
				await manager.isRegisteredFrom("org.test.myapp", binDir, {
					packageNames: ["MyApp.exe"],
				}),
			);
		});

		it("isolates multiple apps that share the same projectName", async () => {
			const binDirB = path.join(tempRoot, "other", "MyApp", "bin");
			const exePathB = path.join(binDirB, "MyApp.exe");
			fs.mkdirSync(binDirB, { recursive: true });
			fs.writeFileSync(exePathB, "fake-exe-b");

			const { manager, spawnCalls } = createManager("");
			await manager.installApplication(exePath, "org.test.appA");
			await manager.installApplication(exePathB, "org.test.appB");

			await manager.startApplication({
				appId: "org.test.appA",
				projectName: "MyApp",
				projectDir: tempRoot,
				justLaunch: true,
			});
			await manager.startApplication({
				appId: "org.test.appB",
				projectName: "MyApp",
				projectDir: tempRoot,
				justLaunch: true,
			});

			assert.equal(spawnCalls[0].command, exePath);
			assert.equal(spawnCalls[1].command, exePathB);
			// An unregistered third app with the same projectName must not reuse appA/appB
			assert.isFalse(
				await manager.isRegisteredFrom("org.test.appC", binDir, {
					packageNames: ["MyApp.exe"],
				}),
			);
			// appB is the live tracked process; querying appA must NOT match appB's running process
			assert.isTrue(await manager.isRunningFromExe("org.test.appB", exePathB));
			assert.isFalse(await manager.isRunningFromExe("org.test.appA", exePath));
			assert.isFalse(await manager.isRunningFromExe("org.test.appA", exePathB));
		});

		it("resolves log, crash log, and local-state paths to %LOCALAPPDATA%\\<exeName>", async () => {
			const { manager, calls } = createManager("");
			await manager.installApplication(exePath, "org.test.myapp");

			const expectedDir = path.join(localAppDataDir, "MyApp");
			assert.equal(
				manager.getLogFilePath(),
				path.join(expectedDir, "console.log"),
			);
			assert.equal(
				manager.getCrashLogPath(),
				path.join(expectedDir, "nativescript-crash.log"),
			);
			assert.equal(
				await manager.getLocalStateFilePath(
					"org.test.myapp",
					WINDOWS_DEBUGGER_STARTED_MARKER,
				),
				path.join(expectedDir, WINDOWS_DEBUGGER_STARTED_MARKER),
			);
			assert.isEmpty(
				calls,
				"EXE local-state resolution must not call Get-AppxPackage",
			);
		});

		it("signals LiveSync via %LOCALAPPDATA%\\<exeName>\\ns-livesync without PowerShell", async () => {
			const { manager, calls } = createManager("");
			await manager.installApplication(exePath, "org.test.myapp");
			const stateDir = path.join(localAppDataDir, "MyApp");

			assert.isFalse(await manager.signalLiveSync("org.test.myapp"));

			fs.mkdirSync(stateDir, { recursive: true });
			fs.writeFileSync(path.join(stateDir, WINDOWS_LIVESYNC_READY_MARKER), "");
			assert.isTrue(await manager.signalLiveSync("org.test.myapp"));
			assert.isTrue(
				fs.existsSync(path.join(stateDir, WINDOWS_LIVESYNC_MARKER)),
				"ns-livesync marker should be written",
			);
			assert.isEmpty(
				calls,
				"signalLiveSync for EXE must not call Get-AppxPackage",
			);
		});

		it("writes debug/watchdog markers, handles split UTF-8 pipe chunks, and dedupes against console.log", async () => {
			const killedPids: string[] = [];
			const cleanupCommands: any[] = [];
			const cleanupDeletes: string[] = [];
			const events: string[] = [];
			const cleanupService = <any>{
				addKillProcess: async (pid: string): Promise<void> => {
					killedPids.push(pid);
				},
				removeKillProcess: async (): Promise<void> => undefined,
				addCleanupCommand: async (cmd: any): Promise<void> => {
					cleanupCommands.push(cmd);
				},
				removeCleanupCommand: async (): Promise<void> => undefined,
				addCleanupDeleteAction: async (filePath: string): Promise<void> => {
					cleanupDeletes.push(filePath);
				},
			};

			const { manager, calls, spawnCalls, loggedLines } = createManager("", {
				restartLogStream: async () => {
					events.push("restartLogStream");
				},
				cleanupService,
				spawnFactory: (_cmd, _args, opts) => {
					events.push("spawn");
					return createFakeChildProcess(5150, {
						piped: Array.isArray(opts?.stdio) && opts.stdio[1] === "pipe",
					});
				},
			});

			const stateDir = path.join(localAppDataDir, "MyApp");
			fs.mkdirSync(stateDir, { recursive: true });
			fs.writeFileSync(
				path.join(stateDir, WINDOWS_DEBUGGER_STARTED_MARKER),
				"9229",
			);
			fs.writeFileSync(path.join(stateDir, "console.log"), "old log\n");
			fs.writeFileSync(
				path.join(stateDir, "nativescript-crash.log"),
				"old crash\n",
			);

			await manager.installApplication(exePath, "org.test.myapp");
			await manager.startApplication({
				appId: "org.test.myapp",
				projectName: "MyApp",
				projectDir: tempRoot,
				debugMode: true,
				waitForDebugger: true,
			});

			assert.deepEqual(events, ["restartLogStream", "spawn"]);
			assert.equal(
				fs.readFileSync(path.join(stateDir, "console.log"), "utf8"),
				"",
			);
			assert.equal(
				fs.readFileSync(path.join(stateDir, "nativescript-crash.log"), "utf8"),
				"",
			);
			assert.isFalse(
				fs.existsSync(path.join(stateDir, WINDOWS_DEBUGGER_STARTED_MARKER)),
			);
			assert.isTrue(
				fs.existsSync(path.join(stateDir, WINDOWS_INSPECTOR_MARKER)),
			);
			assert.isTrue(
				fs.existsSync(path.join(stateDir, WINDOWS_DEBUGBREAK_MARKER)),
			);
			const sessionPath = path.join(stateDir, WINDOWS_DEV_SESSION_MARKER);
			assert.isTrue(fs.existsSync(sessionPath));
			const session = JSON.parse(fs.readFileSync(sessionPath, "utf8"));
			assert.equal(session.pid, process.pid);
			assert.isAbove(session.startTime, 0);
			assert.include(cleanupDeletes, sessionPath);
			assert.isNotEmpty(cleanupCommands);
			assert.deepEqual(killedPids, ["5150"]);
			assert.isUndefined(
				calls.find((c) => c.script.includes("Get-AppxPackage")),
				"startApplication for EXE must not query Get-AppxPackage",
			);

			assert.equal(spawnCalls.length, 1);
			assert.equal(spawnCalls[0].command, exePath);
			assert.equal(spawnCalls[0].options.cwd, binDir);
			assert.equal(spawnCalls[0].options.detached, false);
			assert.deepEqual(spawnCalls[0].options.stdio, ["ignore", "pipe", "pipe"]);

			// Split a 4-byte UTF-8 emoji (🚀 = F0 9F 9A 80) across pipe chunks
			const proc = spawnCalls[0].proc;
			const stderrEnded = new Promise<void>((resolve) =>
				proc.stderr.once("end", () => resolve()),
			);
			proc.stdout.write(
				Buffer.concat([
					Buffer.from("[NativeScript] init_console: noisy\nhello ", "utf8"),
					Buffer.from([0xf0, 0x9f]),
				]),
			);
			proc.stdout.write(
				Buffer.concat([
					Buffer.from([0x9a, 0x80]),
					Buffer.from(" world\r\n", "utf8"),
				]),
			);
			proc.stderr.write("fatal stderr error");
			proc.stderr.end();
			await stderrEnded;

			assert.deepEqual(
				loggedLines.map((l) => l.line),
				["hello 🚀 world", "fatal stderr error"],
			);

			// Cross-source dedupe: console.log tailer seeing the same line skips it,
			// while console.log-only lines (and repeated same-source lines) still emit.
			manager.logRelay.emit("file", "hello 🚀 world");
			manager.logRelay.emit("file", "console-only line");
			manager.logRelay.emit("file", "console-only line");
			assert.deepEqual(
				loggedLines.map((l) => l.line),
				[
					"hello 🚀 world",
					"fatal stderr error",
					"console-only line",
					"console-only line",
				],
			);
		});

		it("buffers partial lines and split UTF-8 bytes across file-tail polls without emitting fragments", () => {
			const emitted: string[] = [];
			const decoder = createLineDecoder((line) => emitted.push(line));

			// Poll 1: partial line ending mid-UTF-8 emoji
			decoder.push(
				Buffer.concat([
					Buffer.from("partial ", "utf8"),
					Buffer.from([0xf0, 0x9f]),
				]),
			);
			assert.deepEqual(emitted, []);

			// Poll 2: rest of UTF-8 emoji + newline + start of next line
			decoder.push(
				Buffer.concat([
					Buffer.from([0x9a, 0x80]),
					Buffer.from(" line\nsecond", "utf8"),
				]),
			);
			assert.deepEqual(emitted, ["partial 🚀 line"]);

			// Poll 3: completion of second line
			decoder.push(Buffer.from(" line\r\n", "utf8"));
			assert.deepEqual(emitted, ["partial 🚀 line", "second line"]);
		});

		it("WindowsDevice.openDeviceLogStream buffers partial writes across polls and dedupes piped output", async () => {
			const emitted: string[] = [];
			const device = new WindowsDevice(
				<any>new stubs.LoggerStub(),
				<any>new stubs.HooksServiceStub(),
				<any>{
					logData: (line: string): void => {
						emitted.push(line);
					},
					setApplicationPidForDevice: (): void => undefined,
				},
				<any>{
					spawnFromEvent: async () => ({ stdout: "", stderr: "", exitCode: 0 }),
					spawn: () => createFakeChildProcess(1234),
				},
				<any>{},
				<any>{},
			);
			const manager = device.applicationManager as WindowsApplicationManager;
			await manager.installApplication(exePath, "org.test.myapp");
			const logPath = manager.getLogFilePath();
			fs.mkdirSync(path.dirname(logPath), { recursive: true });
			fs.writeFileSync(logPath, "");

			await device.openDeviceLogStream();
			try {
				// Simulate piped stdout already emitting one line, then file receiving both a duplicate and a partial write
				manager.logRelay.emit("pipe", "already piped");
				fs.appendFileSync(logPath, "already piped\npart ");
				await new Promise((resolve) => setTimeout(resolve, 90));
				assert.deepEqual(emitted, ["already piped"]);

				fs.appendFileSync(logPath, "two\n");
				await new Promise((resolve) => setTimeout(resolve, 90));
				assert.deepEqual(emitted, ["already piped", "part two"]);
			} finally {
				// Clean up intervals via reopening against non-existent path or clearing internal timers
				const anyDevice = device as any;
				if (anyDevice._logTailInterval)
					clearInterval(anyDevice._logTailInterval);
				if (anyDevice._crashLogTailInterval)
					clearInterval(anyDevice._crashLogTailInterval);
			}
		});

		it("ignores late output from a stale pipe after relaunch", async () => {
			const { manager, spawnCalls, loggedLines } = createManager("");
			await manager.installApplication(exePath, "org.test.myapp");
			await manager.startApplication({
				appId: "org.test.myapp",
				projectName: "MyApp",
				projectDir: tempRoot,
			});
			const firstProc = spawnCalls[0].proc;

			await manager.startApplication({
				appId: "org.test.myapp",
				projectName: "MyApp",
				projectDir: tempRoot,
			});
			const secondProc = spawnCalls[1].proc;

			firstProc.stdout.write("stale line from first launch\n");
			secondProc.stdout.write("fresh line from second launch\n");

			assert.deepEqual(
				loggedLines.map((l) => l.line),
				["fresh line from second launch"],
			);
		});

		it("launches detached with stdio ignore and clears markers on --justlaunch", async () => {
			const stateDir = path.join(localAppDataDir, "MyApp");
			fs.mkdirSync(stateDir, { recursive: true });
			fs.writeFileSync(path.join(stateDir, WINDOWS_INSPECTOR_MARKER), "");
			fs.writeFileSync(path.join(stateDir, WINDOWS_DEBUGBREAK_MARKER), "");
			fs.writeFileSync(path.join(stateDir, WINDOWS_DEV_SESSION_MARKER), "{}");

			const { manager, spawnCalls } = createManager("");
			await manager.installApplication(exePath, "org.test.myapp");
			await manager.startApplication({
				appId: "org.test.myapp",
				projectName: "MyApp",
				projectDir: tempRoot,
				justLaunch: true,
			});

			assert.equal(spawnCalls.length, 1);
			assert.isTrue(spawnCalls[0].options.detached);
			assert.equal(spawnCalls[0].options.stdio, "ignore");
			assert.isTrue(spawnCalls[0].proc.unrefCalled);
			assert.isFalse(
				fs.existsSync(path.join(stateDir, WINDOWS_INSPECTOR_MARKER)),
			);
			assert.isFalse(
				fs.existsSync(path.join(stateDir, WINDOWS_DEBUGBREAK_MARKER)),
			);
			assert.isFalse(
				fs.existsSync(path.join(stateDir, WINDOWS_DEV_SESSION_MARKER)),
			);
		});

		it("removes PID immediately if process exits while addKillProcess is still awaiting", async () => {
			const removedPids: string[] = [];
			const cleanupService = <any>{
				addKillProcess: async (): Promise<void> => {
					await new Promise((resolve) => setTimeout(resolve, 30));
				},
				removeKillProcess: async (pid: string): Promise<void> => {
					removedPids.push(pid);
				},
				addCleanupCommand: async (): Promise<void> => undefined,
				removeCleanupCommand: async (): Promise<void> => undefined,
				addCleanupDeleteAction: async (): Promise<void> => undefined,
			};

			const { manager } = createManager("", {
				cleanupService,
				spawnFactory: () => {
					const proc = createFakeChildProcess(8888, { autoExitOnKill: false });
					setTimeout(() => {
						proc.exitCode = 1;
						proc.emit("exit", 1, null);
					}, 5);
					return proc;
				},
			});

			await manager.installApplication(exePath, "org.test.myapp");
			await manager.startApplication({
				appId: "org.test.myapp",
				projectName: "MyApp",
				projectDir: tempRoot,
			});

			assert.deepEqual(removedPids, ["8888"]);
		});

		it("stopApplication resolves immediately on async spawn error without 5s stall", async () => {
			const removedPids: string[] = [];
			const cleanupService = <any>{
				addKillProcess: async (): Promise<void> => undefined,
				removeKillProcess: async (pid: string): Promise<void> => {
					removedPids.push(pid);
				},
				addCleanupCommand: async (): Promise<void> => undefined,
				removeCleanupCommand: async (): Promise<void> => undefined,
				addCleanupDeleteAction: async (): Promise<void> => undefined,
			};
			const { manager } = createManager("", {
				cleanupService,
				spawnFactory: () => {
					const proc = createFakeChildProcess(9999, { autoExitOnKill: false });
					proc.kill = () => {
						proc.killCalled = true;
						setTimeout(() => proc.emit("error", new Error("ENOENT")), 10);
						return true;
					};
					return proc;
				},
			});

			await manager.installApplication(exePath, "org.test.myapp");
			await manager.startApplication({
				appId: "org.test.myapp",
				projectName: "MyApp",
				projectDir: tempRoot,
			});

			const startMs = Date.now();
			await manager.stopApplication({
				appId: "org.test.myapp",
				projectName: "MyApp",
				projectDir: tempRoot,
			});
			assert.isBelow(
				Date.now() - startMs,
				1000,
				"stopApplication must resolve immediately on spawn error",
			);
			assert.include(removedPids, "9999");
		});

		it("stopApplication waits for spawned EXE exit and cleans up orphaned EXEs from the output path", async () => {
			const removedPids: string[] = [];
			const cleanupService = <any>{
				addKillProcess: async (): Promise<void> => undefined,
				removeKillProcess: async (pid: string): Promise<void> => {
					removedPids.push(pid);
				},
				addCleanupCommand: async (): Promise<void> => undefined,
				removeCleanupCommand: async (): Promise<void> => undefined,
				addCleanupDeleteAction: async (): Promise<void> => undefined,
			};
			let exitedBeforeStopResolved = false;
			const { manager, calls, spawnCalls } = createManager("", {
				cleanupService,
				spawnFactory: () => {
					const proc = createFakeChildProcess(7777, { autoExitOnKill: false });
					proc.kill = () => {
						proc.killCalled = true;
						proc.killed = true;
						setTimeout(() => {
							exitedBeforeStopResolved = true;
							proc.exitCode = 0;
							proc.emit("exit", 0, null);
						}, 25);
						return true;
					};
					return proc;
				},
			});

			await manager.installApplication(exePath, "org.test.myapp");
			await manager.startApplication({
				appId: "org.test.myapp",
				projectName: "MyApp",
				projectDir: tempRoot,
			});

			const stateDir = path.join(localAppDataDir, "MyApp");
			assert.isTrue(
				fs.existsSync(path.join(stateDir, WINDOWS_DEV_SESSION_MARKER)),
			);

			await manager.stopApplication({
				appId: "org.test.myapp",
				projectName: "MyApp",
				projectDir: tempRoot,
			});

			assert.isTrue(spawnCalls[0].proc.killCalled);
			assert.isTrue(
				exitedBeforeStopResolved,
				"stopApplication must wait for the process to exit",
			);
			assert.include(removedPids, "7777");
			assert.isFalse(
				fs.existsSync(path.join(stateDir, WINDOWS_DEV_SESSION_MARKER)),
			);

			const stopCall = calls.find((c) => c.script.includes("Kill()"));
			assert.isOk(
				stopCall,
				"should also run path-scoped cleanup for orphaned EXEs",
			);
			assert.equal(stopCall.env.NS_EXE_PATH, path.resolve(exePath));
			assert.isUndefined(
				calls.find((c) => c.script.includes("Get-AppxPackage")),
				"stopApplication for EXE must not call Get-AppxPackage",
			);
		});

		it("stopApplication cleans up orphaned EXEs from a prior run without querying Get-AppxPackage", async () => {
			const { manager, calls } = createManager("");
			await manager.installApplication(exePath, "org.test.myapp");
			await manager.stopApplication({
				appId: "org.test.myapp",
				projectName: "MyApp",
				projectDir: tempRoot,
			});

			const stopCall = calls.find((c) => c.script.includes("Kill()"));
			assert.isOk(stopCall, "orphaned EXE stop command should run");
			assert.equal(stopCall.env.NS_EXE_PATH, path.resolve(exePath));
			assert.isUndefined(
				calls.find((c) => c.script.includes("Get-AppxPackage")),
				"orphaned EXE stop must not query Get-AppxPackage",
			);
		});

		it("skips waitForFileUnlock for read-only packaged WindowsApps paths", async () => {
			const windowsAppsExe =
				"C:\\Program Files\\WindowsApps\\MyApp_1.0.0.0_x64__abc\\MyApp.exe";
			assert.isTrue(isPackagedWindowsAppsPath(windowsAppsExe));
			const startMs = Date.now();
			await waitForFileUnlock(windowsAppsExe, 2000);
			assert.isBelow(Date.now() - startMs, 100);
		});

		it("DeviceInstallAppService skips Get-AppxPackage for unpackaged EXE and still reinstalls when switching to --packaged or --release", async () => {
			const { manager, calls } = createManager("");
			const buildTime = "2026-01-01T00:00:00Z";
			const device = <any>{
				deviceInfo: { identifier: "win-local", platform: "Windows" },
				isEmulator: false,
				applicationManager: manager,
			};
			const service = new DeviceInstallAppService(
				<any>{},
				<any>{},
				<any>{
					getDeviceBuildInfo: async () => ({ buildTime }),
					getLocalBuildInfo: () => ({ buildTime }),
				},
				<any>{},
				<any>new stubs.LoggerStub(),
				<any>{ isAndroidPlatform: () => false },
				<any>{
					getProjectData: () => ({
						projectDir: tempRoot,
						projectIdentifiers: { windows: "org.test.myapp" },
					}),
				},
				<any>{
					getPlatformData: () => ({
						getBuildOutputPath: () => binDir,
						getValidBuildOutputData: (opts: any) =>
							opts?.release
								? { packageNames: ["MyApp.msix"] }
								: opts?.packaged
									? { packageNames: ["AppxManifest.xml"] }
									: { packageNames: ["MyApp.exe"] },
					}),
				},
			);

			// Initial unpackaged run -> shouldInstall true with 0 PowerShell calls
			assert.isTrue(
				await service.shouldInstall(device, <any>{
					projectDir: tempRoot,
					release: false,
				}),
			);
			assert.isEmpty(calls);

			// After in-memory registration, matching buildTime -> shouldInstall false with 0 PowerShell calls
			await manager.installApplication(exePath, "org.test.myapp");
			assert.isFalse(
				await service.shouldInstall(device, <any>{
					projectDir: tempRoot,
					release: false,
				}),
			);
			assert.isEmpty(calls);

			// Switching to --packaged in the same process must NOT be satisfied by the EXE registration
			assert.isTrue(
				await service.shouldInstall(device, <any>{
					projectDir: tempRoot,
					release: false,
					packaged: true,
				}),
			);
			assert.isOk(calls.find((c) => c.script.includes("Get-AppxPackage")));

			// Switching to --release in the same process must NOT be satisfied by the EXE registration
			calls.length = 0;
			assert.isTrue(
				await service.shouldInstall(device, <any>{
					projectDir: tempRoot,
					release: true,
				}),
			);
			assert.isOk(calls.find((c) => c.script.includes("Get-AppxPackage")));
		});
	});
});

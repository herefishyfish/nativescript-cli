import { assert } from "chai";
import * as path from "path";
import * as sinon from "sinon";
import { Yok } from "../../../lib/common/yok";
import { IInjector } from "../../../lib/common/definitions/yok";
import { DevServerOriginService } from "../../../lib/contracts/internal/dev-server-origin-service";
import { HmrConstants } from "../../../lib/common/constants";
import { HmrStatusService } from "../../../lib/services/hmr-status-service";
import { WindowsDeviceLiveSyncService } from "../../../lib/services/livesync/windows-device-livesync-service";
import { WindowsLiveSyncService } from "../../../lib/services/livesync/windows-livesync-service";
import { PlatformLiveSyncServiceBase } from "../../../lib/services/livesync/platform-livesync-service-base";
import { LoggerStub } from "../../stubs";

const appIdentifier = "org.nativescript.devserver";
const appRoot = "C:\\project\\platforms\\windows\\App\\bin\\app";
const preparedApp = "C:\\project\\platforms\\windows\\App";
const devServerFile = '{"origin":"http://127.0.0.1:5173","token":"t"}';

describe("WindowsLiveSyncService dev-server.json delivery", () => {
	let sandbox: sinon.SinonSandbox;
	let service: WindowsLiveSyncService;
	let devServerFiles: Record<string, string>;
	let written: Record<string, string>;
	let putFiles: { localPath: string; devicePath: string; appId: string }[];

	const projectData = <any>{
		projectDir: "C:\\project",
		projectIdentifiers: { windows: appIdentifier },
	};

	const device = <Mobile.IDevice>(<any>{
		isEmulator: false,
		deviceInfo: { identifier: "local", platform: "Windows" },
		fileSystem: {
			putFile: async (localPath: string, devicePath: string, appId: string) => {
				putFiles.push({ localPath, devicePath, appId });
			},
		},
	});

	beforeEach(() => {
		sandbox = sinon.createSandbox();
		devServerFiles = {};
		written = {};
		putFiles = [];

		const injector: IInjector = new Yok();
		injector.register("injector", injector);
		injector.register("fs", {
			writeFile: (filePath: string, content: string) => {
				written[filePath] = content;
			},
		});
		injector.register("platformsDataService", {
			getPlatformData: () => ({ appDestinationDirectoryPath: preparedApp }),
		});
		injector.register("projectFilesManager", {});
		injector.register("tempService", {
			path: async (options: { prefix: string; suffix: string }) =>
				`/tmp/${options.prefix}${options.suffix}`,
		});
		injector.register("devicePathProvider", {
			getDeviceProjectRootPath: async () => appRoot,
			getDeviceSyncZipPath: (): string => undefined,
		});
		injector.register("logger", LoggerStub);
		injector.register("options", {});
		injector.register({
			provide: DevServerOriginService,
			useValue: {
				getDevServerFile: (id: string) => devServerFiles[id] ?? null,
			},
		});
		service = injector.resolve(WindowsLiveSyncService);

		sandbox
			.stub(PlatformLiveSyncServiceBase.prototype, "fullSync")
			.callsFake(async function (
				this: PlatformLiveSyncServiceBase,
				syncInfo: IFullSyncInfo,
			) {
				return <ILiveSyncResultInfo>{
					deviceAppData: await this.getAppData(syncInfo),
					isFullSync: true,
					modifiedFilesData: [],
					useHotModuleReload: true,
				};
			});
	});

	afterEach(() => {
		sandbox.restore();
	});

	const expectedDelivery = () => {
		assert.deepEqual(written, { "/tmp/dev-server.json": devServerFile });
		// The runtime loads the prepared app beside bin\ first, and bin\app otherwise.
		assert.deepEqual(putFiles, [
			{
				localPath: "/tmp/dev-server.json",
				devicePath: path.join(preparedApp, "app", "dev-server.json"),
				appId: appIdentifier,
			},
			{
				localPath: "/tmp/dev-server.json",
				devicePath: path.join(appRoot, "dev-server.json"),
				appId: appIdentifier,
			},
		]);
	};

	it("writes the file into the synced app after a full sync", async () => {
		devServerFiles.local = devServerFile;

		await service.fullSync({
			projectData,
			device,
			watch: true,
			useHotModuleReload: true,
			liveSyncDeviceData: <any>{},
		});

		expectedDelivery();
	});

	it("writes the file after an install", async () => {
		devServerFiles.local = devServerFile;

		await service.syncAfterInstall(device, <any>{
			projectData,
			liveSyncDeviceData: {},
			useHotModuleReload: true,
		});

		expectedDelivery();
	});

	it("rewrites the file when the origin changes", async () => {
		devServerFiles.local = devServerFile;

		await service.syncDevServerFile(device, projectData, <any>{});

		expectedDelivery();
	});

	it("writes nothing when the device has no dev server origin", async () => {
		await service.fullSync({
			projectData,
			device,
			watch: true,
			useHotModuleReload: false,
			liveSyncDeviceData: <any>{},
		});

		assert.deepEqual(written, {});
		assert.deepEqual(putFiles, []);
	});
});

describe("WindowsDeviceLiveSyncService and HmrStatusService", () => {
	it("checks running state scoped to the project's bin exe path before signaling LiveSync", async () => {
		const checkedPaths: string[] = [];
		let signaledAppId: string | null = null;
		let running = false;
		const binDir = path.join(
			"C:",
			"project",
			"platforms",
			"windows",
			"MyApp",
			"bin",
		);
		const device = <any>{
			deviceInfo: { identifier: "win-local", platform: "Windows" },
			applicationManager: {
				isRunningFromExe: async (_appId: string, exePath: string) => {
					checkedPaths.push(exePath);
					return running;
				},
				signalLiveSync: async (appId: string) => {
					signaledAppId = appId;
					return true;
				},
			},
		};
		const liveSyncService = new WindowsDeviceLiveSyncService(
			<any>{
				getPlatformData: () => ({
					getBuildOutputPath: () => binDir,
				}),
			},
			device,
			<any>new LoggerStub(),
		);
		const proj = <any>{
			projectName: "MyApp",
			projectIdentifiers: { windows: "org.test.myapp" },
			bundler: "webpack",
		};

		// Not running at binDir\MyApp.exe -> returns false (must launch instead of HMR)
		assert.isFalse(
			await liveSyncService.tryRefreshApplication(proj, <any>{
				useHotModuleReload: true,
			}),
		);
		assert.deepEqual(checkedPaths, [path.join(binDir, "MyApp.exe")]);
		assert.isNull(signaledAppId);

		// Running at binDir\MyApp.exe -> signals LiveSync
		running = true;
		assert.isTrue(
			await liveSyncService.tryRefreshApplication(proj, <any>{
				useHotModuleReload: true,
			}),
		);
		assert.equal(signaledAppId, "org.test.myapp");
	});

	it("marks pending Windows HMR update as failed on real crash lines and ignores benign logs", async () => {
		const rules: any[] = [];
		const hmrStatusService = new HmrStatusService(
			<any>{
				addParseRule: (rule: any) => rules.push(rule),
			},
			<any>{ iOS: "iOS", Android: "Android", Windows: "Windows" },
			<any>new LoggerStub(),
		);
		hmrStatusService.attachToHmrStatusEvent();

		const winRule = rules.find((r) => r.name === "windowsAppCrashHmr");
		assert.isOk(winRule, "Windows crash rule should be registered");
		assert.equal(winRule.platform, "windows");

		// Benign log mentioning unhandled exception must NOT false-positive
		assert.isNull(
			"NativeScript: installed global handler for unhandled exception".match(
				winRule.regex,
			),
		);
		// Timestamp-prefixed [crash] and [NativeScript] PANIC MUST match
		assert.isOk(
			"[2026-12-28 15:00:00] [crash] Unhandled managed exception".match(
				winRule.regex,
			),
		);
		assert.isOk("[NativeScript] PANIC at runtime.rs:42".match(winRule.regex));

		hmrStatusService.watchHmrStatus("win-local", "abc123");
		const match = "[crash] Unhandled managed exception".match(winRule.regex);
		assert.isOk(match);
		winRule.handler(match, "win-local");

		const status = await hmrStatusService.getHmrStatus("win-local", "abc123");
		assert.equal(status, HmrConstants.HMR_ERROR_STATUS);
	});
});

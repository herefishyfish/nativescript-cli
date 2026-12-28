import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { EventEmitter } from "events";
import { assert } from "chai";
import {
	BUILD_OUTPUT_EVENT_NAME,
	NativePlatformStatus,
} from "../../lib/constants";
import { WindowsBuildData } from "../../lib/data/build-data";
import { PrepareNativePlatformService } from "../../lib/services/platform/prepare-native-platform-service";
import {
	WindowsProjectService,
	ensurePhoneManifestNamespace,
	phoneIdentityGuid,
} from "../../lib/services/windows-project-service";
import { injector } from "../../lib/common/yok";
import * as stubs from "../stubs";

// Native sources on Windows: C# files under App_Resources/Windows and a plugin's
// platforms/windows are staged into the platform project, where the template's SDK-style csproj
// compiles them into the app (the counterpart of App_Resources/Android/src, App_Resources/iOS/src
// and plugins' platforms/android|ios sources).

const projectName = "TestApp";

// The subset of IFileSystem the Windows project service uses, backed by the real file system.
const realFs = <any>{
	exists: (p: string) => fs.existsSync(p),
	ensureDirectoryExists: (p: string) => fs.mkdirSync(p, { recursive: true }),
	copyFile: (from: string, to: string) => {
		fs.mkdirSync(path.dirname(to), { recursive: true });
		fs.copyFileSync(from, to);
	},
	writeFile: (p: string, content: string) => {
		fs.mkdirSync(path.dirname(p), { recursive: true });
		fs.writeFileSync(p, content);
	},
	writeJson: (p: string, value: any) =>
		fs.writeFileSync(p, JSON.stringify(value)),
	deleteDirectory: (p: string) =>
		fs.rmSync(p, { recursive: true, force: true }),
};

function write(file: string, content = "") {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, content);
}

describe("WindowsProjectService native sources", () => {
	let root: string;
	let projectDir: string;
	let projectData: any;
	let service: WindowsProjectService;
	let appProjectDir: string;

	beforeEach(() => {
		root = fs.mkdtempSync(path.join(os.tmpdir(), "ns-windows-project-"));
		projectDir = path.join(root, "app");
		fs.mkdirSync(projectDir);
		projectData = {
			projectDir,
			projectName,
			projectId: "org.nativescript.testapp",
			projectIdentifiers: { windows: "org.nativescript.testapp" },
			platformsDir: path.join(projectDir, "platforms"),
			nsConfig: {},
		};
		const projectDataService = <any>{
			getRuntimePackage: () => ({
				name: "@nativescript/windows",
				version: "0.1.0",
			}),
		};
		service = new WindowsProjectService(
			realFs,
			projectDataService,
			<any>{},
			new stubs.LoggerStub(),
			<any>{},
			<any>{},
		);
		appProjectDir = path.join(projectData.platformsDir, "windows", projectName);
	});

	afterEach(() => {
		fs.rmSync(root, { recursive: true, force: true });
	});

	function plugin(name: string, files: Record<string, string>) {
		const fullPath = path.join(projectDir, "node_modules", ...name.split("/"));
		for (const [rel, content] of Object.entries(files)) {
			write(path.join(fullPath, "platforms", "windows", rel), content);
		}
		return <any>{ name, fullPath, nativescript: {} };
	}

	describe("preparePluginNativeCode", () => {
		it("stages C# sources into the app project, where the csproj compiles them", async () => {
			const p = plugin("test-plugin", {
				"src/Greeter.cs": "namespace TestPlugin { public class Greeter {} }",
				"src/index.js": "module.exports = {};",
				"lib/Native.dll": "dll",
			});
			await service.preparePluginNativeCode(p, projectData);

			const stage = path.join(appProjectDir, "plugins", "test-plugin");
			assert.isTrue(fs.existsSync(path.join(stage, "src", "Greeter.cs")));
			assert.isTrue(fs.existsSync(path.join(stage, "lib", "Native.dll")));
			assert.isFalse(fs.existsSync(path.join(stage, "src", "index.js")));
		});

		it("does not ship C# sources with the app", async () => {
			const p = plugin("test-plugin", {
				"src/Greeter.cs": "namespace TestPlugin { public class Greeter {} }",
				"lib/Native.dll": "dll",
			});
			await service.preparePluginNativeCode(p, projectData);

			const stage = path.join(appProjectDir, "plugins", "test-plugin");
			const props = fs.readFileSync(path.join(stage, "plugin.props"), "utf8");
			const targets = fs.readFileSync(
				path.join(stage, "plugin.targets"),
				"utf8",
			);
			assert.include(props, "lib\\Native.dll");
			assert.notInclude(props, "Greeter.cs");
			assert.include(targets, "lib\\Native.dll");
			assert.notInclude(targets, "Greeter.cs");
		});

		it("stages scoped plugins under plugins/@scope/name", async () => {
			const p = plugin("@acme/native", {
				"src/Acme.cs": "namespace Acme { public class A {} }",
			});
			await service.preparePluginNativeCode(p, projectData);
			assert.isTrue(
				fs.existsSync(
					path.join(
						appProjectDir,
						"plugins",
						"@acme",
						"native",
						"src",
						"Acme.cs",
					),
				),
			);
		});

		it("drops sources a newer plugin version no longer has", async () => {
			const p = plugin("test-plugin", {
				"src/Old.cs": "class Old {}",
				"src/Kept.cs": "class Kept {}",
			});
			await service.preparePluginNativeCode(p, projectData);
			fs.rmSync(path.join(p.fullPath, "platforms", "windows", "src", "Old.cs"));
			await service.preparePluginNativeCode(p, projectData);

			const stage = path.join(appProjectDir, "plugins", "test-plugin", "src");
			assert.isFalse(fs.existsSync(path.join(stage, "Old.cs")));
			assert.isTrue(fs.existsSync(path.join(stage, "Kept.cs")));
		});
	});

	describe("prepareAppResources", () => {
		it("mirrors App_Resources/Windows, C# sources included", () => {
			write(
				path.join(projectDir, "App_Resources", "Windows", "src", "Fixtures.cs"),
				"class Fixtures {}",
			);
			write(
				path.join(projectDir, "App_Resources", "Windows", "app.csproj"),
				"<Project />",
			);
			service.prepareAppResources(projectData);

			const dest = path.join(appProjectDir, "App_Resources", "Windows");
			assert.isTrue(fs.existsSync(path.join(dest, "src", "Fixtures.cs")));
			assert.isTrue(fs.existsSync(path.join(dest, "app.csproj")));
		});

		it("removes C# sources deleted from App_Resources/Windows", () => {
			const src = path.join(projectDir, "App_Resources", "Windows", "src");
			write(path.join(src, "Gone.cs"), "class Gone {}");
			write(path.join(src, "Stays.cs"), "class Stays {}");
			service.prepareAppResources(projectData);
			fs.rmSync(path.join(src, "Gone.cs"));
			service.prepareAppResources(projectData);

			const dest = path.join(appProjectDir, "App_Resources", "Windows", "src");
			assert.isFalse(fs.existsSync(path.join(dest, "Gone.cs")));
			assert.isTrue(fs.existsSync(path.join(dest, "Stays.cs")));
		});

		it("removes the copy when App_Resources/Windows is deleted", () => {
			const src = path.join(projectDir, "App_Resources", "Windows");
			write(path.join(src, "src", "Gone.cs"), "class Gone {}");
			service.prepareAppResources(projectData);
			fs.rmSync(src, { recursive: true });
			service.prepareAppResources(projectData);

			assert.isFalse(
				fs.existsSync(path.join(appProjectDir, "App_Resources", "Windows")),
			);
		});
	});

	describe("prepareProject", () => {
		it("removes the staged sources of uninstalled plugins", async () => {
			const kept = plugin("kept-plugin", { "src/Kept.cs": "class Kept {}" });
			const scoped = plugin("@acme/kept", { "src/Acme.cs": "class Acme {}" });
			write(
				path.join(
					appProjectDir,
					"plugins",
					"removed-plugin",
					"src",
					"Removed.cs",
				),
				"class Removed {}",
			);
			write(
				path.join(
					appProjectDir,
					"plugins",
					"@acme",
					"removed",
					"src",
					"Gone.cs",
				),
				"class Gone {}",
			);

			injector.register("pluginsService", {
				getAllProductionPlugins: () => [kept, scoped],
			});
			await service.prepareProject(projectData, {});

			const plugins = path.join(appProjectDir, "plugins");
			assert.isTrue(
				fs.existsSync(path.join(plugins, "kept-plugin", "src", "Kept.cs")),
			);
			assert.isTrue(
				fs.existsSync(path.join(plugins, "@acme", "kept", "src", "Acme.cs")),
			);
			assert.isFalse(fs.existsSync(path.join(plugins, "removed-plugin")));
			assert.isFalse(fs.existsSync(path.join(plugins, "@acme", "removed")));
			const aggregate = fs.readFileSync(
				path.join(plugins, "Plugins.props"),
				"utf8",
			);
			assert.include(aggregate, "kept-plugin\\plugin.props");
		});

		it("imports plugins that only other plugins depend on, once each", async () => {
			const direct = plugin("@acme/canvas", { "plugin.props": "<Project />" });
			const nested = plugin("@acme/fonts", { "plugin.props": "<Project />" });

			injector.register("pluginsService", {
				getAllProductionPlugins: () => [direct, nested, { ...nested }],
			});
			await service.prepareProject(projectData, {});

			const plugins = path.join(appProjectDir, "plugins");
			const aggregate = fs.readFileSync(
				path.join(plugins, "Plugins.props"),
				"utf8",
			);
			assert.include(aggregate, "@acme\\canvas\\plugin.props");
			assert.equal(aggregate.split("@acme\\fonts\\plugin.props").length - 1, 2);
			const installed = JSON.parse(
				fs.readFileSync(path.join(plugins, "installed.json"), "utf8"),
			);
			assert.hasAllKeys(installed, ["@acme/canvas", "@acme/fonts"]);
		});
	});

	describe("handleNativeDependenciesChange", () => {
		it("imports a plugin added after the last full prepare", async () => {
			const first = plugin("@acme/first", { "plugin.props": "<Project />" });
			injector.register("pluginsService", {
				getAllProductionPlugins: () => [first],
			});
			await service.prepareProject(projectData, {});

			const added = plugin("@acme/added", { "plugin.targets": "<Project />" });
			injector.register("pluginsService", {
				getAllProductionPlugins: () => [first, added],
			});
			await service.preparePluginNativeCode(added, projectData);
			await service.handleNativeDependenciesChange(projectData, <any>{});

			const plugins = path.join(appProjectDir, "plugins");
			const targets = fs.readFileSync(
				path.join(plugins, "Plugins.targets"),
				"utf8",
			);
			assert.include(targets, "@acme\\added\\plugin.targets");
			assert.include(targets, "@acme\\first\\plugin.targets");
			const installed = JSON.parse(
				fs.readFileSync(path.join(plugins, "installed.json"), "utf8"),
			);
			assert.hasAllKeys(installed, ["@acme/first", "@acme/added"]);
		});

		it("drops a removed plugin's staged files and import", async () => {
			const kept = plugin("@acme/kept", { "plugin.props": "<Project />" });
			const gone = plugin("@acme/gone", { "plugin.props": "<Project />" });
			injector.register("pluginsService", {
				getAllProductionPlugins: () => [kept, gone],
			});
			await service.prepareProject(projectData, {});

			injector.register("pluginsService", {
				getAllProductionPlugins: () => [kept],
			});
			await service.handleNativeDependenciesChange(projectData, <any>{});

			const plugins = path.join(appProjectDir, "plugins");
			assert.isFalse(fs.existsSync(path.join(plugins, "@acme", "gone")));
			const props = fs.readFileSync(
				path.join(plugins, "Plugins.props"),
				"utf8",
			);
			assert.notInclude(props, "@acme\\gone");
			assert.include(props, "@acme\\kept\\plugin.props");
		});
	});
});

describe("Windows phone identity", () => {
	const mp = 'xmlns:mp="http://schemas.microsoft.com/appx/2014/phone/manifest"';

	it("declares the mp prefix and marks it ignorable", () => {
		const out = ensurePhoneManifestNamespace(
			'<Package xmlns="x" IgnorableNamespaces="uap rescap"><mp:PhoneIdentity /></Package>',
		);
		assert.include(out, mp);
		assert.include(out, 'IgnorableNamespaces="uap rescap mp"');
	});

	it("leaves a manifest that already declares mp alone", () => {
		const manifest = `<Package xmlns="x" ${mp} IgnorableNamespaces="mp uap"></Package>`;
		assert.equal(ensurePhoneManifestNamespace(manifest), manifest);
	});

	it("adds no IgnorableNamespaces attribute the manifest doesn't have", () => {
		const out = ensurePhoneManifestNamespace('<Package xmlns="x"></Package>');
		assert.equal(out, `<Package xmlns="x" ${mp}></Package>`);
	});

	it("accepts GUIDs and treats empty values as unset", () => {
		const guid = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";
		assert.equal(
			phoneIdentityGuid(guid, "--phone-product-id", "PhoneProductId"),
			guid,
		);
		assert.isNull(
			phoneIdentityGuid(undefined, "--phone-product-id", "PhoneProductId"),
		);
		assert.isNull(
			phoneIdentityGuid("", "--phone-product-id", "PhoneProductId"),
		);
	});

	it("rejects values that aren't GUIDs", () => {
		assert.throws(
			() =>
				phoneIdentityGuid(
					'x" Evil="1',
					"--phone-publisher-id",
					"PhonePublisherId",
				),
			/--phone-publisher-id .* must be a GUID/,
		);
	});
});

describe("WindowsProjectService unpackaged dev and packaging modes", () => {
	let root: string;
	let projectDir: string;
	let projectData: any;
	let appProjectDir: string;
	let spawnCalls: { command: string; args: string[]; cwd?: string }[];

	function createService(options: any = {}) {
		spawnCalls = [];
		const projectDataService = <any>{
			getRuntimePackage: () => ({
				name: "@nativescript/windows",
				version: "0.1.0",
			}),
		};
		const childProcess = <any>Object.assign(new EventEmitter(), {
			spawnFromEvent: async (
				command: string,
				args: string[],
				_event: string,
				spawnOpts?: any,
			) => {
				spawnCalls.push({ command, args, cwd: spawnOpts?.cwd });
				return { stdout: "", stderr: "", exitCode: 0 };
			},
		});
		return new WindowsProjectService(
			realFs,
			projectDataService,
			options,
			new stubs.LoggerStub(),
			childProcess,
			<any>{},
		);
	}

	beforeEach(() => {
		root = fs.mkdtempSync(path.join(os.tmpdir(), "ns-windows-build-"));
		projectDir = path.join(root, "app");
		fs.mkdirSync(projectDir);
		projectData = {
			projectDir,
			projectName,
			projectId: "org.nativescript.testapp",
			projectIdentifiers: { windows: "org.nativescript.testapp" },
			platformsDir: path.join(projectDir, "platforms"),
			nsConfig: {},
		};
		appProjectDir = path.join(projectData.platformsDir, "windows", projectName);
		write(
			path.join(appProjectDir, "Package.appxmanifest"),
			'<Package><Applications><Application Executable="$targetnametoken$.exe" /></Applications></Package>',
		);
		fs.mkdirSync(path.join(appProjectDir, "bin"), { recursive: true });
	});

	afterEach(() => {
		fs.rmSync(root, { recursive: true, force: true });
	});

	it("defaults debug build output data to the unpackaged EXE", () => {
		const service = createService();
		const platformData = service.getPlatformData(projectData);
		assert.deepEqual(platformData.getValidBuildOutputData({} as any), {
			packageNames: ["TestApp.exe"],
		});

		const nsNamed = { ...projectData, projectName: "nativescript" };
		assert.deepEqual(
			service.getPlatformData(nsNamed).getValidBuildOutputData({} as any),
			{ packageNames: ["nativescriptApp.exe"] },
		);
	});

	it("returns AppxManifest.xml when --packaged or windows.packaged config is set, and allows --no-packaged override", () => {
		const service = createService();
		const platformData = service.getPlatformData(projectData);
		assert.deepEqual(
			platformData.getValidBuildOutputData({ packaged: true } as any),
			{ packageNames: ["AppxManifest.xml"] },
		);

		const configuredData = {
			...projectData,
			nsConfig: { windows: { packaged: true } },
		};
		const configuredPlatformData = service.getPlatformData(configuredData);
		assert.deepEqual(
			configuredPlatformData.getValidBuildOutputData({} as any),
			{ packageNames: ["AppxManifest.xml"] },
		);
		assert.deepEqual(
			configuredPlatformData.getValidBuildOutputData({
				packaged: false,
			} as any),
			{ packageNames: ["TestApp.exe"] },
		);
	});

	it("keeps release MSIX and installer output paths and patterns intact", () => {
		const service = createService();
		const platformData = service.getPlatformData(projectData);
		assert.equal(
			platformData.getBuildOutputPath({ release: true } as any),
			path.join(appProjectDir, "AppPackages"),
		);
		assert.include(
			platformData.getValidBuildOutputData({ release: true } as any)
				.packageNames,
			"TestApp.msix",
		);
		assert.equal(
			platformData.getBuildOutputPath({ release: true, msi: true } as any),
			path.join(appProjectDir, "Installers"),
		);
		assert.deepEqual(
			platformData.getValidBuildOutputData({ release: true, msi: true } as any)
				.packageNames,
			["TestApp.msi"],
		);
	});

	it("builds debug unpackaged by default with WinRT targets and removes stale AppxManifest.xml", async () => {
		const service = createService();
		const staleManifest = path.join(appProjectDir, "bin", "AppxManifest.xml");
		write(staleManifest, "<Package />");

		await service.buildProject(
			path.join(projectData.platformsDir, "windows"),
			projectData,
			{ release: false },
		);

		const dotnetCall = spawnCalls.find((c) => c.command === "dotnet");
		assert.isOk(dotnetCall, "dotnet build was not invoked");
		const expectedTargets = path.join(
			appProjectDir,
			"obj",
			"NativeScript.Unpackaged.targets",
		);
		assert.includeMembers(dotnetCall.args, [
			"build",
			"-c",
			"Debug",
			"-p:Platform=x64",
			"--output",
			path.join(appProjectDir, "bin"),
			"-p:WindowsPackageType=None",
			"-p:WindowsAppSDKSelfContained=true",
			`-p:CustomAfterMicrosoftCommonTargets=${expectedTargets}`,
		]);
		assert.notInclude(dotnetCall.args, "-p:SelfContained=true");
		assert.isTrue(fs.existsSync(expectedTargets));
		assert.include(
			fs.readFileSync(expectedTargets, "utf8"),
			"NSUnpackagedWinRTRegistration",
		);
		assert.isFalse(
			fs.existsSync(staleManifest),
			"stale AppxManifest.xml should be removed on unpackaged build",
		);
	});

	it("builds loose MSIX dev layout when --packaged is enabled", async () => {
		const service = createService();
		await service.buildProject(
			path.join(projectData.platformsDir, "windows"),
			projectData,
			{ release: false, packaged: true },
		);

		const dotnetCall = spawnCalls.find((c) => c.command === "dotnet");
		assert.isOk(dotnetCall, "dotnet build was not invoked");
		assert.notInclude(dotnetCall.args, "-p:WindowsPackageType=None");
		assert.include(dotnetCall.args, "--output");

		const manifestDest = path.join(appProjectDir, "bin", "AppxManifest.xml");
		assert.isTrue(fs.existsSync(manifestDest));
		assert.include(
			fs.readFileSync(manifestDest, "utf8"),
			'Executable="TestApp.exe"',
		);
	});

	it("keeps release MSIX dotnet arguments unchanged", async () => {
		const service = createService();
		await service.buildProject(
			path.join(projectData.platformsDir, "windows"),
			projectData,
			{ release: true },
		);

		const dotnetCall = spawnCalls.find((c) => c.command === "dotnet");
		assert.isOk(dotnetCall);
		assert.includeMembers(dotnetCall.args, [
			"-c",
			"Release",
			"-p:GenerateAppxPackageOnBuild=true",
			"-p:UapAppxPackageBuildMode=SideloadOnly",
		]);
		assert.notInclude(dotnetCall.args, "-p:WindowsPackageType=None");
	});

	it("marks nativeChanged in checkForChanges when switching from --packaged back to unpackaged", async () => {
		const service = createService();
		const changesInfo: any = { nativeChanged: false };

		// Clean unpackaged state: no rebuild triggered
		await service.checkForChanges(
			changesInfo,
			<any>{ release: false },
			projectData,
		);
		assert.isFalse(changesInfo.nativeChanged);

		// Stale AppxManifest.xml from an earlier --packaged build triggers rebuild for unpackaged
		write(path.join(appProjectDir, "bin", "AppxManifest.xml"), "<Package />");
		await service.checkForChanges(
			changesInfo,
			<any>{ release: false },
			projectData,
		);
		assert.isTrue(changesInfo.nativeChanged);

		// Staying in --packaged does not trigger a spurious rebuild
		const packagedChanges: any = { nativeChanged: false };
		await service.checkForChanges(
			packagedChanges,
			<any>{ release: false, packaged: true },
			projectData,
		);
		assert.isFalse(packagedChanges.nativeChanged);
	});

	it("prepareAppResources preserves mtime of unchanged files and handles case-only renames", () => {
		const service = createService();
		const srcDir = path.join(projectDir, "App_Resources", "Windows");
		write(path.join(srcDir, "src", "Native.cs"), "class Native {}");
		write(path.join(srcDir, "Assets", "Logo.png"), "png-bytes");
		write(
			path.join(srcDir, "Package.appxmanifest"),
			'<Package xmlns="x" xmlns:uap="u"><Identity Name="__APP_IDENTIFIER__" Publisher="CN=Test" Version="1.0.0.0" /><Properties><DisplayName>__PROJECT_NAME__</DisplayName><PublisherDisplayName>Test</PublisherDisplayName></Properties><Applications><Application Id="App" Executable="$targetnametoken$.exe" EntryPoint="__PROJECT_NAME__.App"><uap:VisualElements DisplayName="__PROJECT_NAME__" /></Application></Applications></Package>',
		);

		service.prepareAppResources(projectData);
		const copiedCs = path.join(
			appProjectDir,
			"App_Resources",
			"Windows",
			"src",
			"Native.cs",
		);
		const copiedAsset = path.join(appProjectDir, "Assets", "Logo.png");
		const copiedManifest = path.join(appProjectDir, "Package.appxmanifest");

		const past = new Date("2020-01-01T00:00:00Z");
		fs.utimesSync(copiedCs, past, past);
		fs.utimesSync(copiedAsset, past, past);
		fs.utimesSync(copiedManifest, past, past);

		// Second prepare + interpolate with identical inputs must not rewrite files or bump mtime
		service.prepareAppResources(projectData);
		service.interpolateConfigurationFile(projectData);

		assert.equal(fs.statSync(copiedCs).mtimeMs, past.getTime());
		assert.equal(fs.statSync(copiedAsset).mtimeMs, past.getTime());
		assert.equal(fs.statSync(copiedManifest).mtimeMs, past.getTime());

		// Case-only rename on NTFS updates destination casing cleanly
		fs.renameSync(
			path.join(srcDir, "src", "Native.cs"),
			path.join(srcDir, "src", "native.cs"),
		);
		service.prepareAppResources(projectData);
		const destNames = fs.readdirSync(
			path.join(appProjectDir, "App_Resources", "Windows", "src"),
		);
		assert.include(destNames, "native.cs");
	});

	it("never passes the platform project's own Package.appxmanifest as AppResourcesManifestPath", async () => {
		const service = createService();
		await service.buildProject(
			path.join(projectData.platformsDir, "windows"),
			projectData,
			{ release: false },
		);

		const dotnetCall = spawnCalls.find((c) => c.command === "dotnet");
		assert.isOk(dotnetCall);
		assert.isUndefined(
			dotnetCall.args.find((a) => a.startsWith("-p:AppResourcesManifestPath=")),
			"platform Package.appxmanifest must not self-merge",
		);

		// When App_Resources/Windows/Package.appxmanifest exists, it IS passed
		const appResManifest = path.join(
			projectDir,
			"App_Resources",
			"Windows",
			"Package.appxmanifest",
		);
		write(appResManifest, "<Package />");
		await service.buildProject(
			path.join(projectData.platformsDir, "windows"),
			projectData,
			{ release: false },
		);
		const secondDotnetCall = spawnCalls
			.filter((c) => c.command === "dotnet")
			.pop();
		assert.include(
			secondDotnetCall.args,
			`-p:AppResourcesManifestPath=${appResManifest}`,
		);
	});

	it("invokes dotnet-tool with the app project directory as --app-root and without --force", async () => {
		const service = createService();
		const toolPath = path.join(
			projectData.platformsDir,
			"windows",
			"tools",
			"dotnet-tool.exe",
		);
		write(toolPath, "fake-tool");
		const prevEnv = process.env.DOTNET_TOOL_PATH;
		process.env.DOTNET_TOOL_PATH = toolPath;
		injector.register("pluginsService", {
			getAllProductionPlugins: (): any[] => [],
		});
		try {
			await service.prepareProject(projectData, {});
		} finally {
			if (prevEnv === undefined) {
				delete process.env.DOTNET_TOOL_PATH;
			} else {
				process.env.DOTNET_TOOL_PATH = prevEnv;
			}
		}

		const toolCall = spawnCalls.find((c) => c.command === toolPath);
		assert.isOk(toolCall, "dotnet-tool should be invoked");
		assert.deepEqual(toolCall.args, [
			"--app-root",
			appProjectDir,
			"--dir",
			"app",
		]);
	});

	it("streams dotnet build output live via BUILD_OUTPUT_EVENT_NAME and falls back to logger when unlistened", async () => {
		const emitter = new EventEmitter();
		const infoLogs: string[] = [];
		const logger = new stubs.LoggerStub();
		logger.info = (msg: string) => infoLogs.push(msg);

		const childProcess = Object.assign(emitter, {
			spawnFromEvent: async (
				command: string,
				_args: string[],
				_event: string,
				_opts: any,
				spawnOpts?: any,
			) => {
				await Promise.resolve();
				if (command === "dotnet" && spawnOpts?.emitOptions?.eventName) {
					emitter.emit(spawnOpts.emitOptions.eventName, {
						data: "Compiling C#...\n",
						pipe: "stdout",
					});
				}
				return { stdout: "Compiling C#...\n", stderr: "", exitCode: 0 };
			},
		});
		const service = new WindowsProjectService(
			realFs,
			<any>{
				getRuntimePackage: () => ({
					name: "@nativescript/windows",
					version: "0.1.0",
				}),
			},
			<any>{},
			logger,
			<any>childProcess,
			<any>{},
		);

		// With a listener attached: streamed live, NOT double-logged via logger.info
		const streamed: string[] = [];
		const listener = (evt: any) => streamed.push(String(evt.data));
		service.on(BUILD_OUTPUT_EVENT_NAME, listener);
		await service.buildProject(
			path.join(projectData.platformsDir, "windows"),
			projectData,
			{ release: false },
		);
		assert.deepEqual(streamed, ["Compiling C#...\n"]);
		assert.notInclude(infoLogs, "Compiling C#...\n");

		// Without any listener attached: falls back to logging result.stdout
		service.removeListener(BUILD_OUTPUT_EVENT_NAME, listener);
		await service.buildProject(
			path.join(projectData.platformsDir, "windows"),
			projectData,
			{ release: false },
		);
		assert.include(infoLogs, "Compiling C#...\n");
	});

	it("stops running EXE before release builds and inside cleanProject, honoring keepInstallers", async () => {
		const service = createService();
		write(path.join(appProjectDir, `${projectName}.csproj`), "<Project />");
		write(path.join(appProjectDir, "Installers", "TestApp.msi"), "msi");

		await service.buildProject(
			path.join(projectData.platformsDir, "windows"),
			projectData,
			{ release: true },
		);
		if (process.platform === "win32") {
			const stopCall = spawnCalls.find(
				(c) =>
					c.command === "powershell.exe" &&
					c.args.some((a) => a.includes("Kill()")),
			);
			assert.isOk(stopCall, "release build should stop running dev EXE first");
		}

		// Flip-clean preserves Installers/ and stops running EXE before deleting bin/
		spawnCalls.length = 0;
		await service.cleanProject(path.join(projectData.platformsDir, "windows"), {
			keepInstallers: true,
		});
		if (process.platform === "win32") {
			assert.isOk(
				spawnCalls.find(
					(c) =>
						c.command === "powershell.exe" &&
						c.args.some((a) => a.includes("Kill()")),
				),
				"cleanProject should stop running dev EXE before deleting bin/",
			);
		}
		assert.isFalse(fs.existsSync(path.join(appProjectDir, "bin")));
		assert.isTrue(
			fs.existsSync(path.join(appProjectDir, "Installers")),
			"keepInstallers should preserve Installers/",
		);

		// Explicit cleanProject removes Installers/ too
		await service.cleanProject(path.join(projectData.platformsDir, "windows"));
		assert.isFalse(fs.existsSync(path.join(appProjectDir, "Installers")));
	});

	it("deduplicates multi-arch inputs, warns on non-bundle multi-arch, passes AppxPackageSigningTimestampServerUrl, and syncs Identity Publisher", async () => {
		write(
			path.join(appProjectDir, "Package.appxmanifest"),
			'<Package><Identity Name="org.test.app" Publisher="CN=ui" Version="1.0.0.0" /></Package>',
		);
		const buildData = new WindowsBuildData(projectDir, "windows", {
			release: true,
			msixBundle: true,
			arch: "x64,arm64,x64",
			certificate: "certs/app.pfx",
			certificatePassword: "pw",
			certificateTimestampUrl: "http://timestamp.sectigo.com?a=1;b=2",
		});
		assert.deepEqual(buildData.architectures, ["x64", "arm64"]);
		assert.deepEqual(
			new WindowsBuildData(projectDir, "windows", {
				architectures: ["x64,arm64", "arm64"],
			}).architectures,
			["x64", "arm64"],
		);
		assert.equal(
			buildData.certificateTimestampUrl,
			"http://timestamp.sectigo.com?a=1;b=2",
		);

		const recorded: { command: string; args: string[] }[] = [];
		const warnings: string[] = [];
		const logger = new stubs.LoggerStub();
		logger.warn = (msg: string) => warnings.push(msg);

		const service = new WindowsProjectService(
			realFs,
			<any>{
				getRuntimePackage: () => ({
					name: "@nativescript/windows",
					version: "0.1.0",
				}),
			},
			<any>{},
			logger,
			<any>Object.assign(new EventEmitter(), {
				spawnFromEvent: async (command: string, args: string[]) => {
					recorded.push({ command, args });
					if (
						command === "powershell.exe" &&
						args.includes("-EncodedCommand")
					) {
						return { stdout: "CN=Acme Corp\r\n", stderr: "", exitCode: 0 };
					}
					return { stdout: "", stderr: "", exitCode: 0 };
				},
			}),
			<any>{},
		);

		await service.buildProject(
			path.join(projectData.platformsDir, "windows"),
			projectData,
			buildData,
		);

		const dotnetCall = recorded.find((c) => c.command === "dotnet");
		assert.isOk(dotnetCall);
		assert.includeMembers(dotnetCall.args, [
			"-p:AppxBundle=Always",
			"-p:AppxBundlePlatforms=x64|arm64",
			"-p:AppxPackageSigningTimestampServerUrl=http://timestamp.sectigo.com?a=1%3Bb=2",
			"-p:AppxPackageSigningTimestampDigestAlgorithm=SHA256",
		]);
		const updatedManifest = fs.readFileSync(
			path.join(appProjectDir, "Package.appxmanifest"),
			"utf8",
		);
		assert.include(updatedManifest, 'Publisher="CN=Acme Corp"');
		assert.isEmpty(warnings);

		// Non-bundle build with multiple architectures logs a clear warning
		await service.buildProject(
			path.join(projectData.platformsDir, "windows"),
			projectData,
			{ release: false, architectures: ["x64", "arm64"] },
		);
		assert.isNotEmpty(warnings);
		assert.include(warnings[0], "Multiple architectures");
	});

	it("cleans Windows build artifacts on debug/release flip (preserving Installers) and skips undefined===false no-op", async () => {
		const cleanCalls: { rootDir: string; opts: any }[] = [];
		let prevRelease: boolean | undefined = undefined;
		const prepareService = new PrepareNativePlatformService(
			<any>new stubs.HooksServiceStub(),
			<any>{ prepareNodeModules: async (): Promise<void> => undefined },
			<any>{
				checkForChanges: async () => ({
					hasChanges: true,
					nativeChanged: false,
					configChanged: false,
					changesRequirePrepare: false,
				}),
				getPrepareInfo: () => ({
					nativePlatformStatus: NativePlatformStatus.alreadyPrepared,
					release: prevRelease,
				}),
				setNativePlatformStatus: async (): Promise<void> => undefined,
			},
			<any>{ generateMetadataFilters: (): void => undefined },
			<any>{},
		);

		const platformData: any = {
			platformNameLowerCase: "windows",
			projectRoot: path.join(projectData.platformsDir, "windows"),
			platformProjectService: {
				cleanProject: async (rootDir: string, opts?: any) => {
					cleanCalls.push({ rootDir, opts });
				},
				prepareAppResources: (): void => undefined,
				interpolateConfigurationFile: (): void => undefined,
			},
		};

		// undefined vs false must NOT trigger a clean on normal debug runs
		await prepareService.prepareNativePlatform(platformData, projectData, <any>{
			release: false,
		});
		assert.isEmpty(cleanCalls);

		// false -> true flip cleans with keepInstallers: true
		prevRelease = false;
		await prepareService.prepareNativePlatform(platformData, projectData, <any>{
			release: true,
		});
		assert.deepEqual(cleanCalls, [
			{ rootDir: platformData.projectRoot, opts: { keepInstallers: true } },
		]);
	});
});

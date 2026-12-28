import * as path from "path";
import * as shell from "shelljs";
import * as constants from "../constants";
import { Configurations } from "../common/constants";
import * as projectServiceBaseLib from "./platform-project-service-base";
import * as fs from "fs";
import * as _ from "lodash";
import {
	IPlatformData,
	IValidBuildOutputData,
	IPlatformEnvironmentRequirements,
} from "../definitions/platform";
import {
	IProjectData,
	IProjectDataService,
	IValidatePlatformOutput,
} from "../definitions/project";
import { IOptions, IDependencyData } from "../declarations";
import { IPluginData } from "../definitions/plugins";
import {
	IFileSystem,
	IChildProcess,
	IRelease,
	ISettingsService,
	ISpawnResult,
} from "../common/declarations";
import { injector } from "../common/yok";
import { INotConfiguredEnvOptions } from "../common/definitions/commands";
import { IProjectChangesInfo } from "../definitions/project-changes";
import { attachAwaitDetach } from "../common/helpers";
import { getWindowsExecutableName } from "../common/mobile/windows/windows-executable";
import {
	resolveWindowsPath,
	stopProcessesOfExe,
	waitForFileUnlock,
} from "../common/mobile/windows/windows-process";
import {
	syncDirectoryIncremental,
	writeFileIfChanged,
} from "./windows/windows-fs-sync";
import {
	interpolateManifestText,
	isGuid,
	prepareAppResourcesManifestContent,
	syncManifestPublisher,
} from "./windows/windows-manifest";
export {
	ensurePhoneManifestNamespace,
	phoneIdentityGuid,
} from "./windows/windows-manifest";
import {
	ISigningOptions,
	encodePowerShell,
	readCertificateSubject,
	resolveCertificatePath,
	signCommandFile,
	signEnv,
	signScript,
} from "./windows/windows-signing";
import {
	IInstalledFile,
	NSIS_SHA256,
	NSIS_URL,
	NSIS_VERSION,
	UNPACKAGED_TARGETS,
	WIX_VERSION,
	installerMetadata,
	makensisPath,
	msiFileName,
	nsisInstallScript,
	nsisToolDir,
	renderNsis,
	renderWxs,
	setupFileName,
	unpackagedBuildArgs,
	wixToolDir,
} from "./windows-installer";

export class WindowsProjectService
	extends projectServiceBaseLib.PlatformProjectServiceBase
{
	private static WINDOWS_PLATFORM_NAME = "windows";

	constructor(
		$fs: IFileSystem,
		$projectDataService: IProjectDataService,
		private $options: IOptions,
		private $logger: ILogger,
		private $childProcess: IChildProcess,
		private $platformEnvironmentRequirements: IPlatformEnvironmentRequirements,
	) {
		super($fs, $projectDataService);
	}

	private _platformData: IPlatformData | null = null;

	private isPackagedDev(options?: any, projectData?: IProjectData): boolean {
		return !!(
			options?.packaged ??
			this.$options?.packaged ??
			projectData?.nsConfig?.windows?.packaged
		);
	}

	public getPlatformData(projectData: IProjectData): IPlatformData {
		if (!projectData && !this._platformData) {
			throw new Error(
				"First call of getPlatformData without providing projectData.",
			);
		}

		if (projectData && projectData.platformsDir) {
			const projectRoot = this.$options.hostProjectPath
				? this.$options.hostProjectPath
				: path.join(
						projectData.platformsDir,
						WindowsProjectService.WINDOWS_PLATFORM_NAME,
					);

			const runtimePackage = this.$projectDataService.getRuntimePackage(
				projectData.projectDir,
				constants.PlatformTypes.windows,
			);

			this._platformData = {
				frameworkPackageName: runtimePackage.name,
				normalizedPlatformName: "Windows",
				platformNameLowerCase: "windows",
				appDestinationDirectoryPath: path.join(
					projectRoot,
					projectData.projectName,
				),
				platformProjectService: <any>this,
				projectRoot: projectRoot,
				getBuildOutputPath: (options?: any): string => {
					// Release builds are packaged into AppPackages/ (.msix/.msixupload) or
					// Installers/ (--msi, --nsis), while debug builds run from the plain `dotnet build`
					// output in bin/.
					if (options?.release && (options?.msi || options?.nsis)) {
						return path.join(
							projectRoot,
							projectData.projectName,
							"Installers",
						);
					}
					if (options?.release) {
						return path.join(
							projectRoot,
							projectData.projectName,
							"AppPackages",
						);
					}
					return path.join(projectRoot, projectData.projectName, "bin");
				},
				getValidBuildOutputData: (options?: any): IValidBuildOutputData => {
					if (options?.release && (options?.msi || options?.nsis)) {
						return {
							packageNames: [
								`${getWindowsExecutableName(projectData.projectName)}.msi`,
							],
							regexes: [
								...(options.msi ? [/\.msi$/i] : []),
								...(options.nsis ? [/-setup\.exe$/i] : []),
							],
						};
					}
					if (options?.release) {
						// Packaged artifacts live in versioned subfolders of AppPackages/
						// (e.g. App_1.0.0.0_x64_Test/App_1.0.0.0_x64.msix), so match by
						// extension rather than an exact file name. A representative
						// package name is kept so callers that read packageNames[0]
						// (e.g. for error messages) have a valid value.
						return {
							packageNames: [
								`${projectData.projectName}.msixupload`,
								`${projectData.projectName}.msix`,
							],
							regexes: [
								/\.(msixupload|appxupload|msixbundle|appxbundle|msix|appx)$/i,
							],
						};
					}
					if (this.isPackagedDev(options, projectData)) {
						// AppxManifest.xml triggers Add-AppxPackage -Register (packaged dev flow).
						return {
							packageNames: ["AppxManifest.xml"],
						};
					}
					// Default debug builds run unpackaged directly from the built EXE.
					return {
						packageNames: [
							`${getWindowsExecutableName(projectData.projectName)}.exe`,
						],
					};
				},
				configurationFileName: "Package.appxmanifest",
				frameworkDirectoriesExtensions: [],
				frameworkDirectoriesNames: ["metadata", "NativeScript", "internal"],
				targetedOS: ["win32"],
				relativeToFrameworkConfigurationFilePath: "app.config",
				fastLivesyncFileExtensions: [".jpg", ".jpeg", ".png", ".gif", ".bmp"],
			};
		}

		return this._platformData as IPlatformData;
	}

	public async validateOptions(
		_projectId?: string,
		_provision?: true | string,
		_teamId?: true | string,
	): Promise<boolean> {
		return true;
	}

	public getAppResourcesDestinationDirectoryPath(
		projectData: IProjectData,
	): string {
		return path.join(
			this.getPlatformData(projectData).projectRoot,
			projectData.projectName,
			"Assets",
		);
	}

	public async validate(
		projectData: IProjectData,
		options: IOptions,
		notConfiguredEnvOptions?: INotConfiguredEnvOptions,
	): Promise<IValidatePlatformOutput> {
		const checkEnvironmentRequirementsOutput =
			await this.$platformEnvironmentRequirements.checkEnvironmentRequirements({
				platform: this.getPlatformData(projectData).normalizedPlatformName,
				projectDir: projectData.projectDir,
				options,
				notConfiguredEnvOptions,
			});

		return { checkEnvironmentRequirementsOutput };
	}

	public async createProject(
		frameworkDir: string,
		_frameworkVersion: string,
		projectData: IProjectData,
	): Promise<void> {
		const projectRoot = this.getPlatformData(projectData).projectRoot;
		this.$fs.ensureDirectoryExists(projectRoot);
		const name = projectData.projectName;
		const entries = fs.readdirSync(frameworkDir, { withFileTypes: true });
		for (const entry of entries) {
			const srcPath = path.join(frameworkDir, entry.name);
			if (entry.name === "__PROJECT_NAME__") {
				const destPath = path.join(projectRoot, name);
				shell.cp("-R", srcPath, destPath);
			} else {
				const destPath = path.join(projectRoot, entry.name);
				shell.cp("-R", srcPath, destPath);
			}
		}
	}

	public async interpolateData(projectData: IProjectData): Promise<void> {
		const projectRoot = this.getPlatformData(projectData).projectRoot;
		const placeholder = "__PROJECT_NAME__";
		const name = projectData.projectName;
		const appId =
			projectData.projectIdentifiers?.["windows"] ?? projectData.projectId;

		const projectDir = path.join(projectRoot, name);

		const clearReadOnlyRecursive = (dir: string): void => {
			try {
				const entries = fs.readdirSync(dir, { withFileTypes: true });
				for (const entry of entries) {
					const fullPath = path.join(dir, entry.name);
					fs.chmodSync(fullPath, 0o666);
					if (entry.isDirectory()) {
						clearReadOnlyRecursive(fullPath);
					}
				}
				fs.chmodSync(dir, 0o666);
			} catch (e) {
				// ignore
			}
		};

		if (process.platform === "win32" && this.$fs.exists(projectDir)) {
			clearReadOnlyRecursive(projectDir);
		}

		const renameWithRetry = async (from: string, to: string): Promise<void> => {
			let retries = 30;
			while (retries > 0) {
				try {
					fs.renameSync(from, to);
					return;
				} catch (err: any) {
					if ((err.code === "EPERM" || err.code === "EBUSY") && retries > 1) {
						retries--;
						console.warn(
							`Rename failed, retrying... (${retries} retries left): ${err.message}`,
						);
						await new Promise((resolve) => setTimeout(resolve, 300));
					} else {
						throw err;
					}
				}
			}
		};

		if (!this.$fs.exists(projectDir)) {
			return;
		}

		const csprojPlaceholder = path.join(projectDir, `${placeholder}.csproj`);
		const csprojDest = path.join(projectDir, `${name}.csproj`);
		if (this.$fs.exists(csprojPlaceholder)) {
			await renameWithRetry(csprojPlaceholder, csprojDest);
		}

		this._replaceInFiles(projectDir, placeholder, name);
		if (appId) {
			this._replaceInFiles(projectDir, "__APP_IDENTIFIER__", appId);
		}
	}

	private _replaceInFiles(dir: string, from: string, to: string): void {
		const textExtensions = new Set([
			".cs",
			".csproj",
			".xaml",
			".xml",
			".json",
			".appxmanifest",
		]);
		const entries = fs.readdirSync(dir, { withFileTypes: true });
		for (const entry of entries) {
			const fullPath = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				this._replaceInFiles(fullPath, from, to);
			} else if (textExtensions.has(path.extname(entry.name).toLowerCase())) {
				const content = fs.readFileSync(fullPath, "utf8");
				if (content.includes(from)) {
					fs.writeFileSync(fullPath, content.split(from).join(to), "utf8");
				}
			}
		}
	}

	private interpolateManifest(
		content: string,
		projectData: IProjectData,
	): string {
		const appId =
			projectData.projectIdentifiers?.["windows"] ?? projectData.projectId;
		return interpolateManifestText(content, projectData.projectName, appId);
	}

	public interpolateConfigurationFile(projectData: IProjectData): void {
		const platformData = this.getPlatformData(projectData);
		const manifestPath = path.join(
			platformData.projectRoot,
			projectData.projectName,
			"Package.appxmanifest",
		);
		if (!this.$fs.exists(manifestPath)) {
			return;
		}
		const raw = fs.readFileSync(manifestPath, "utf8");
		writeFileIfChanged(
			manifestPath,
			this.interpolateManifest(raw, projectData),
			this.$fs,
		);
	}

	public afterCreateProject(
		_projectRoot: string,
		_projectData: IProjectData,
	): void {
		// no-op for Windows
	}

	public async buildProject(
		projectRoot: string,
		projectData: IProjectData,
		buildConfig: any,
	): Promise<void> {
		const isRelease = !!buildConfig?.release;
		const isPackagedDev =
			!isRelease && this.isPackagedDev(buildConfig, projectData);
		const config = isRelease ? Configurations.Release : Configurations.Debug;
		const architectures: string[] = buildConfig?.architectures?.length
			? buildConfig.architectures
			: ["x64"];
		const arch = architectures[0];
		const appProjectDir = path.join(projectRoot, projectData.projectName);
		const csproj = path.join(
			appProjectDir,
			`${projectData.projectName}.csproj`,
		);
		const outputPath = path.join(appProjectDir, "bin");
		const appPackagesDir = path.join(appProjectDir, "AppPackages");

		this.$logger.info(
			`Building Windows project: ${csproj} [${config}|${arch}]${
				isRelease
					? " (release package)"
					: isPackagedDev
						? " (packaged)"
						: " (unpackaged)"
			}`,
		);

		// Always stop any running dev EXE before building (including --release and installers)
		// so locked files never fail the build.
		await this.stopAppRunningFrom(
			path.join(
				outputPath,
				`${getWindowsExecutableName(projectData.projectName)}.exe`,
			),
		);

		// If the app project provides an App_Resources/Windows/Package.appxmanifest,
		// pass its path to MSBuild so Directory.Build.targets in the template can
		// merge app-level manifest fragments at build time. Never pass the platform
		// project's own Package.appxmanifest here (that would self-merge on every build).
		const appManifestCandidates: string[] = [];
		const cfgAppResources = projectData?.nsConfig?.appResourcesPath ?? null;
		if (cfgAppResources) {
			const resolved = path.isAbsolute(cfgAppResources)
				? cfgAppResources
				: path.join(projectData.projectDir, cfgAppResources);
			appManifestCandidates.push(
				path.join(resolved, "Windows", "Package.appxmanifest"),
			);
			appManifestCandidates.push(
				path.join(resolved, "windows", "Package.appxmanifest"),
			);
		}
		// Fallback to default locations inside the app project
		appManifestCandidates.push(
			path.join(
				projectData.projectDir,
				"App_Resources",
				"Windows",
				"Package.appxmanifest",
			),
		);
		appManifestCandidates.push(
			path.join(
				projectData.projectDir,
				"App_Resources",
				"windows",
				"Package.appxmanifest",
			),
		);
		appManifestCandidates.push(
			path.join(
				projectData.projectDir,
				"app",
				"App_Resources",
				"Windows",
				"Package.appxmanifest",
			),
		);
		appManifestCandidates.push(
			path.join(
				projectData.projectDir,
				"app",
				"App_Resources",
				"windows",
				"Package.appxmanifest",
			),
		);

		let appResourcesManifestArg: string | null = null;
		for (const candidate of appManifestCandidates) {
			if (this.$fs.exists(candidate)) {
				// No embedded quotes: dotnet is spawned without a shell, so Node quotes
				// the argument itself and literal quotes would end up in the path.
				appResourcesManifestArg = `-p:AppResourcesManifestPath=${candidate}`;
				break;
			}
		}

		const isBundleRelease =
			isRelease && (!!buildConfig?.msixBundle || !!buildConfig?.storeUpload);
		if (architectures.length > 1 && !isBundleRelease) {
			this.$logger.warn(
				`Multiple architectures (${architectures.join(", ")}) were specified, but only MSIX bundle builds (--release --msix-bundle or --store-upload) package multiple architectures. Building for ${arch}.`,
			);
		}

		if (isRelease && (buildConfig?.msi || buildConfig?.nsis)) {
			await this.buildInstallers(
				csproj,
				projectRoot,
				projectData,
				buildConfig,
				arch,
				appResourcesManifestArg,
			);
			return;
		}

		const dotnetArgs = ["build", csproj, "-c", config, `-p:Platform=${arch}`];
		// The password goes in the environment, not -p, to keep it out of process lists and logs.
		const dotnetEnv: NodeJS.ProcessEnv = { ...process.env };

		if (isRelease) {
			// Produce an MSIX package (sideload-signed by default) or a Microsoft
			// Store upload bundle when --store-upload is passed, instead of a plain
			// run-from-bin build.
			const storeUpload = !!buildConfig?.storeUpload;
			const bundle = !!buildConfig?.msixBundle || storeUpload;
			const certificate: string = buildConfig?.certificate;
			const certificatePassword: string = buildConfig?.certificatePassword;
			const certificateThumbprint: string = buildConfig?.certificateThumbprint;
			const certificateTimestampUrl: string =
				buildConfig?.certificateTimestampUrl;

			dotnetArgs.push(
				"-p:GenerateAppxPackageOnBuild=true",
				`-p:AppxPackageDir=${appPackagesDir}${path.sep}`,
				`-p:UapAppxPackageBuildMode=${
					storeUpload ? "StoreUpload" : "SideloadOnly"
				}`,
				`-p:AppxBundle=${bundle ? "Always" : "Never"}`,
			);

			if (bundle) {
				dotnetArgs.push(`-p:AppxBundlePlatforms=${architectures.join("|")}`);
			}

			if (storeUpload) {
				// The Store re-signs the package on submission, so don't sign locally.
				dotnetArgs.push("-p:AppxPackageSigningEnabled=false");
			} else if (certificateThumbprint) {
				dotnetArgs.push(
					"-p:AppxPackageSigningEnabled=true",
					`-p:PackageCertificateThumbprint=${certificateThumbprint}`,
				);
			} else if (certificate) {
				const certPath = resolveCertificatePath(
					certificate,
					projectData.projectDir,
				);
				dotnetArgs.push(
					"-p:AppxPackageSigningEnabled=true",
					`-p:PackageCertificateKeyFile=${certPath}`,
				);
				if (certificatePassword) {
					dotnetEnv.PackageCertificatePassword = certificatePassword;
				}
			} else {
				// No signing material provided. Emit an unsigned package.
				dotnetArgs.push("-p:AppxPackageSigningEnabled=false");
			}

			if (!storeUpload && (certificateThumbprint || certificate)) {
				if (certificateTimestampUrl) {
					const escapedUrl = certificateTimestampUrl.replace(/;/g, "%3B");
					dotnetArgs.push(
						`-p:AppxPackageSigningTimestampServerUrl=${escapedUrl}`,
						"-p:AppxPackageSigningTimestampDigestAlgorithm=SHA256",
					);
				}
				await this.syncPublisherFromCertificate(
					appProjectDir,
					{
						certificate,
						certificatePassword,
						certificateThumbprint,
					},
					projectData.projectDir,
				);
			}
		} else if (isPackagedDev) {
			dotnetArgs.push("--output", outputPath);
		} else {
			// Default dev mode: build unpackaged without requiring MSIX registration or
			// Add-AppxPackage. WindowsAppSDKSelfContained avoids requiring the Windows App
			// Runtime framework package on dev machines, while leaving .NET framework-dependent
			// for faster dev builds. UNPACKAGED_TARGETS merges plugin WinRT SxS activations into
			// the EXE manifest.
			const targetsPath = path.join(
				appProjectDir,
				"obj",
				"NativeScript.Unpackaged.targets",
			);
			writeFileIfChanged(targetsPath, UNPACKAGED_TARGETS, this.$fs);
			dotnetArgs.push(
				...unpackagedBuildArgs(outputPath, targetsPath, {
					selfContained: false,
				}),
			);
		}

		if (appResourcesManifestArg) {
			dotnetArgs.push(appResourcesManifestArg);
		}

		await this.runTool(
			"dotnet build",
			"dotnet",
			dotnetArgs,
			appProjectDir,
			dotnetEnv,
			true,
		);

		// Add-AppxPackage -Register requires the manifest to be named AppxManifest.xml
		// with $targetnametoken$ expanded to the actual EXE name. This is only used by
		// the packaged dev (--packaged) register flow; unpackaged dev runs the EXE directly
		// and release builds produce a packaged .msix.
		const manifestSrc = path.join(appProjectDir, "Package.appxmanifest");
		const manifestDest = path.join(outputPath, "AppxManifest.xml");
		if (isPackagedDev && this.$fs.exists(manifestSrc)) {
			const raw = fs.readFileSync(manifestSrc, "utf8");
			const expanded = raw
				.split("$targetnametoken$")
				.join(getWindowsExecutableName(projectData.projectName));
			writeFileIfChanged(manifestDest, expanded, this.$fs);
		} else if (!isRelease && !isPackagedDev && this.$fs.exists(manifestDest)) {
			// Clear any loose AppxManifest.xml left over from an earlier --packaged build so
			// mode-switch detection stays accurate.
			fs.rmSync(manifestDest, { force: true });
		}
	}

	// An unpackaged, self-contained build (its own copy of .NET and the Windows App SDK) wrapped
	// in an installer, for distribution outside the Store without sideloading certificates: an
	// .msi (WiX), a -setup.exe (NSIS) or both from the same build.
	private async buildInstallers(
		csproj: string,
		projectRoot: string,
		projectData: IProjectData,
		buildConfig: any,
		arch: string,
		appResourcesManifestArg: string | null,
	): Promise<void> {
		const appProjectDir = path.join(projectRoot, projectData.projectName);
		const workDir = path.join(appProjectDir, "obj", "installer");
		const stagingDir = path.join(workDir, arch);
		const outDir = path.join(appProjectDir, "Installers");
		const targetsPath = path.join(workDir, "NativeScript.Unpackaged.targets");
		const exeName = getWindowsExecutableName(projectData.projectName);

		// Anything left from an earlier build would be installed too.
		await this.stopAppRunningFrom(path.join(stagingDir, `${exeName}.exe`));
		this.$fs.deleteDirectory(stagingDir);
		writeFileIfChanged(targetsPath, UNPACKAGED_TARGETS, this.$fs);

		const dotnetArgs = [
			"build",
			csproj,
			"-c",
			Configurations.Release,
			`-p:Platform=${arch}`,
			...unpackagedBuildArgs(stagingDir, targetsPath),
		];
		if (appResourcesManifestArg) {
			dotnetArgs.push(appResourcesManifestArg);
		}
		await this.runTool(
			"dotnet build",
			"dotnet",
			dotnetArgs,
			appProjectDir,
			process.env,
			true,
		);

		const windowsCfg: any = projectData?.nsConfig?.windows ?? {};
		const configuredUpgradeCode = windowsCfg.upgradeCode
			? String(windowsCfg.upgradeCode)
			: null;
		if (configuredUpgradeCode && !isGuid(configuredUpgradeCode)) {
			throw new Error(
				`windows.upgradeCode in nativescript.config must be a GUID, but was "${configuredUpgradeCode}".`,
			);
		}
		const meta = installerMetadata(
			fs.readFileSync(path.join(appProjectDir, "Package.appxmanifest"), "utf8"),
			{
				appId:
					projectData.projectIdentifiers?.["windows"] ?? projectData.projectId,
				projectName: projectData.projectName,
				exeName,
				upgradeCode: configuredUpgradeCode,
			},
		);

		const signing: ISigningOptions = {
			certificate: buildConfig?.certificate,
			certificatePassword: buildConfig?.certificatePassword,
			certificateThumbprint: buildConfig?.certificateThumbprint,
			certificateTimestampUrl: buildConfig?.certificateTimestampUrl,
		};
		const sign = !!(signing.certificate || signing.certificateThumbprint);
		if (sign) {
			await this.signFiles(
				[path.join(stagingDir, `${exeName}.exe`)],
				signing,
				projectData,
			);
		}
		this.$fs.ensureDirectoryExists(outDir);

		if (buildConfig?.msi) {
			const wix = await this.ensureWix();
			const wxsPath = path.join(workDir, `${exeName}.wxs`);
			this.$fs.writeFile(wxsPath, renderWxs(meta, stagingDir));
			const msiPath = path.join(outDir, msiFileName(meta, arch));
			await this.runTool(
				"wix build",
				wix,
				["build", wxsPath, "-arch", arch, "-pdbtype", "none", "-o", msiPath],
				workDir,
			);
			if (sign) {
				await this.signFiles([msiPath], signing, projectData);
			}
			this.$logger.info(`Built ${msiPath}`);
		}

		if (buildConfig?.nsis) {
			const makensis = await this.ensureNsis();
			const setupPath = path.join(outDir, setupFileName(meta, arch));
			let signUninstaller: string | undefined;
			if (sign) {
				const signCmd = path.join(workDir, "sign-uninstaller.cmd");
				this.$fs.writeFile(signCmd, signCommandFile());
				signUninstaller = `"${signCmd}" "%1"`;
			}
			const nsiPath = path.join(workDir, `${exeName}.nsi`);
			this.$fs.writeFile(
				nsiPath,
				renderNsis(meta, {
					sourceDir: stagingDir,
					files: this.installedFiles(stagingDir),
					outFile: setupPath,
					signUninstaller,
				}),
			);
			await this.runTool(
				"makensis",
				makensis,
				["-V2", "-INPUTCHARSET", "UTF8", nsiPath],
				workDir,
				sign ? signEnv([], signing, projectData.projectDir) : process.env,
			);
			if (sign) {
				await this.signFiles([setupPath], signing, projectData);
			}
			this.$logger.info(`Built ${setupPath}`);
		}
	}

	private installedFiles(root: string): IInstalledFile[] {
		const files: IInstalledFile[] = [];
		const walk = (dir: string) => {
			for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
				const full = path.join(dir, entry.name);
				if (entry.isDirectory()) {
					walk(full);
				} else {
					files.push({
						path: path.relative(root, full).split(path.sep).join("\\"),
						size: fs.statSync(full).size,
					});
				}
			}
		};
		walk(root);
		return files;
	}

	private async ensureNsis(): Promise<string> {
		const settingsService =
			injector.resolve<ISettingsService>("settingsService");
		const profileDir = settingsService.getProfileDir();
		const makensis = makensisPath(profileDir);
		if (!this.$fs.exists(makensis)) {
			const toolDir = nsisToolDir(profileDir);
			this.$logger.info(`Installing NSIS ${NSIS_VERSION} into ${toolDir}`);
			await this.runTool(
				"NSIS download",
				"powershell.exe",
				[
					"-NoProfile",
					"-NonInteractive",
					"-OutputFormat",
					"Text",
					"-EncodedCommand",
					encodePowerShell(nsisInstallScript()),
				],
				process.cwd(),
				{
					...process.env,
					NS_NSIS_DIR: toolDir,
					NS_NSIS_URL: NSIS_URL,
					NS_NSIS_SHA256: NSIS_SHA256,
				},
			);
		}
		return makensis;
	}

	private async ensureWix(): Promise<string> {
		const settingsService =
			injector.resolve<ISettingsService>("settingsService");
		const toolDir = wixToolDir(settingsService.getProfileDir());
		const wix = path.join(toolDir, "wix.exe");
		if (!this.$fs.exists(wix)) {
			this.$logger.info(
				`Installing WiX Toolset ${WIX_VERSION} into ${toolDir}`,
			);
			await this.runTool(
				"dotnet tool install wix",
				"dotnet",
				[
					"tool",
					"install",
					"wix",
					"--version",
					WIX_VERSION,
					"--tool-path",
					toolDir,
				],
				process.cwd(),
			);
		}
		return wix;
	}

	private async signFiles(
		files: string[],
		signing: ISigningOptions,
		projectData: IProjectData,
	): Promise<void> {
		await this.runTool(
			"signing",
			"powershell.exe",
			[
				"-NoProfile",
				"-NonInteractive",
				"-OutputFormat",
				"Text",
				"-EncodedCommand",
				encodePowerShell(signScript()),
			],
			projectData.projectDir,
			signEnv(files, signing, projectData.projectDir),
		);
	}

	private async syncPublisherFromCertificate(
		appProjectDir: string,
		signing: ISigningOptions,
		projectDir: string,
	): Promise<void> {
		const manifestPath = path.join(appProjectDir, "Package.appxmanifest");
		if (!this.$fs.exists(manifestPath)) {
			return;
		}
		const subject = await readCertificateSubject(
			this.$childProcess,
			signing,
			projectDir,
		);
		if (!subject) {
			return;
		}
		const raw = fs.readFileSync(manifestPath, "utf8");
		const synced = syncManifestPublisher(raw, subject);
		if (synced.changed) {
			this.$fs.writeFile(manifestPath, synced.xml);
			this.$logger.info(
				`Updated Package.appxmanifest Identity Publisher from "${synced.previousPublisher ?? ""}" to "${subject}" to match signing certificate.`,
			);
		}
	}

	private async runTool(
		what: string,
		command: string,
		args: string[],
		cwd: string,
		env: NodeJS.ProcessEnv = process.env,
		streamBuildOutput = false,
	): Promise<void> {
		let streamed = false;
		const spawnPromise = this.$childProcess.spawnFromEvent(
			command,
			args,
			"close",
			{ cwd, env },
			{
				throwError: false,
				...(streamBuildOutput
					? { emitOptions: { eventName: constants.BUILD_OUTPUT_EVENT_NAME } }
					: {}),
			},
		);
		if (streamBuildOutput) {
			await attachAwaitDetach(
				constants.BUILD_OUTPUT_EVENT_NAME,
				this.$childProcess,
				(data: any) => {
					if (this.emit(constants.BUILD_OUTPUT_EVENT_NAME, data)) {
						streamed = true;
					}
				},
				spawnPromise,
			);
		}
		const result = await spawnPromise;
		if (!streamed && result.stdout) {
			this.$logger.info(result.stdout);
		}
		if (result.exitCode !== 0) {
			throw new Error(
				`${what} failed (exit ${result.exitCode}):\n${result.stdout || result.stderr}`,
			);
		}
	}

	// A debug build writes into bin\, the folder the app runs from, and the running app
	// locks its exe and DLLs there (MSB3027). Only processes started from that exe are stopped.
	private async stopAppRunningFrom(exePath: string): Promise<void> {
		if (process.platform !== "win32") {
			return;
		}
		const normalizedExePath = resolveWindowsPath(exePath);
		const stoppedPids = await stopProcessesOfExe(
			this.$childProcess,
			normalizedExePath,
		);
		if (stoppedPids.length > 0) {
			this.$logger.info(
				`Stopped the running app (${stoppedPids.join(", ")}) before building.`,
			);
			await waitForFileUnlock(normalizedExePath);
		}
	}

	public async prepareProject<T>(
		_projectData: IProjectData,
		_prepareData: T,
	): Promise<void> {
		// Stage native plugin sources into
		// platforms/windows/<ProjectName>/plugins/<plugin>/ and generate
		// Plugins.props / Plugins.targets that the template csproj imports.
		const projectData = _projectData;
		const platformData = this.getPlatformData(projectData);
		const appProjectDir = path.join(
			platformData.projectRoot,
			projectData.projectName,
		);

		// Run dotnet-tool to publish DotNetBridge. It (and the bridge csproj) write
		// dotnet-bridge/publish/.dotnet_tool_done, which the app csproj waits on.
		try {
			const arch = process.arch === "arm64" ? "arm64" : "x64";
			const exeCandidates = [
				process.env.DOTNET_TOOL_PATH,
				path.join(platformData.projectRoot, "tools", `dotnet-tool-${arch}.exe`),
				path.join(platformData.projectRoot, "tools", "dotnet-tool.exe"),
			].filter(Boolean as any);
			let exePath: string | null = null;
			for (const p of exeCandidates) {
				if (p && fs.existsSync(p)) {
					exePath = p as string;
					break;
				}
			}
			if (exePath) {
				this.$logger.info(`Running dotnet-tool: ${exePath}`);
				const result = await this.$childProcess.spawnFromEvent(
					exePath,
					["--app-root", appProjectDir, "--dir", "app"],
					"close",
					{ cwd: platformData.projectRoot },
					{ throwError: false },
				);
				if (result && result.stdout) {
					this.$logger.info(result.stdout);
				}
				if (result && result.exitCode !== 0) {
					this.$logger.warn(
						`dotnet-tool exited with code ${result.exitCode}${result.stderr ? `: ${result.stderr}` : ""}`,
					);
				}
			}
		} catch (err) {
			this.$logger.warn(`dotnet-tool execution failed: ${err}`);
		}

		// Source protection: seal the just-written webpack output (app/) into an encrypted
		// app.nsbundle via nsbundle_pack.
		// Release builds only: HMR/LiveSync dev builds patch app/ incrementally, which a sealed
		// container can't do, and --release/--hmr are already mutually exclusive CLI flags.
		// Never fatal: a missing tool or failed pack just leaves the plaintext app/ folder, which
		// the .csproj already falls back to via Condition="Exists('app.nsbundle')".
		try {
			const isRelease = !!(_prepareData as any)?.release;
			const wantsSourceProtect =
				(this.$options as any).sourceProtect ??
				projectData?.nsConfig?.windows?.sourceProtect ??
				false;
			const bundlePath = path.join(appProjectDir, "app.nsbundle");
			const keyPath = path.join(appProjectDir, "nsbundle.key");
			if (!(isRelease && wantsSourceProtect) && fs.existsSync(bundlePath)) {
				// A sealed bundle from an earlier release build takes priority over app/ (the
				// .csproj condition), so it would shadow this build's fresh output.
				fs.unlinkSync(bundlePath);
				this.$logger.info(
					"Removed stale app.nsbundle from a previous source-protected build.",
				);
			}
			if (fs.existsSync(keyPath)) {
				fs.unlinkSync(keyPath);
			}
			if (isRelease && wantsSourceProtect) {
				const arch = process.arch === "arm64" ? "arm64" : "x64";
				const packCandidates = [
					process.env.NSBUNDLE_PACK_PATH,
					path.join(
						platformData.projectRoot,
						"tools",
						`nsbundle_pack-${arch}.exe`,
					),
					path.join(platformData.projectRoot, "tools", "nsbundle_pack.exe"),
				].filter(Boolean as any);
				let packExe: string | null = null;
				for (const p of packCandidates) {
					if (p && fs.existsSync(p)) {
						packExe = p as string;
						break;
					}
				}
				if (packExe) {
					const keyHex =
						(this.$options as any).sourceProtectKeyHex ||
						process.env.NS_WINDOWS_BUNDLE_KEY;
					const args = [
						"--input",
						path.join(appProjectDir, "app"),
						"--output",
						path.join(appProjectDir, "app.nsbundle"),
					];
					// Without a user key, seal with a fresh per-build key the app template embeds.
					const keyArgs = keyHex
						? ["--key-hex", keyHex]
						: ["--write-key", keyPath];
					this.$logger.info(
						`Running nsbundle_pack (source protection): ${packExe}`,
					);
					try {
						const spawnOptions = { cwd: platformData.projectRoot };
						let result = await this.$childProcess.spawnFromEvent(
							packExe,
							[...args, ...keyArgs],
							"close",
							spawnOptions,
							{ throwError: false },
						);
						if (
							!keyHex &&
							result &&
							result.exitCode !== 0 &&
							/--write-key/.test(result.stderr || "")
						) {
							// A framework from before per-build keys: seal with its shared default key.
							result = await this.$childProcess.spawnFromEvent(
								packExe,
								args,
								"close",
								spawnOptions,
								{ throwError: false },
							);
						}
						if (result && result.stdout) {
							this.$logger.info(result.stdout);
						}
					} catch (err) {
						this.$logger.warn(`nsbundle_pack execution failed: ${err}`);
					}
				} else {
					this.$logger.info(
						"Source protection requested but nsbundle_pack.exe was not found under tools/, skipping (plaintext app/ will be packaged).",
					);
				}
			}
		} catch (err) {
			this.$logger.warn(`Source protection check failed: ${err}`);
		}

		const installedPlugins = this.getWindowsPlugins(projectData);
		const staged: IPluginData[] = [];
		for (const pluginData of installedPlugins) {
			try {
				await this.preparePluginNativeCode(pluginData, projectData);
				staged.push(pluginData);
			} catch (err) {
				this.$logger.warn(
					`Failed to stage native files for plugin ${pluginData.name}: ${err}`,
				);
			}
		}
		this.writePluginImports(projectData, installedPlugins, staged);
	}

	/**
	 * Every production plugin, including plugins that only other plugins depend on (e.g.
	 * @nativescript/font-manager under @nativescript/canvas), the same set node-modules-builder
	 * stages. A plugin nested at several versions is staged once.
	 */
	private getWindowsPlugins(projectData: IProjectData): IPluginData[] {
		const pluginsService: any = injector.resolve("pluginsService");
		return _.uniqBy(
			pluginsService.getAllProductionPlugins(
				projectData,
				this.getPlatformData(projectData).platformNameLowerCase,
			),
			(p: IPluginData) => p.name,
		);
	}

	/**
	 * Removes the staged files of uninstalled plugins and writes Plugins.props, Plugins.targets
	 * and installed.json for `staged`.
	 */
	private writePluginImports(
		projectData: IProjectData,
		installedPlugins: IPluginData[],
		staged: IPluginData[],
	): void {
		const pluginsDir = path.join(
			this.getPlatformData(projectData).projectRoot,
			projectData.projectName,
			"plugins",
		);
		if (!this.$fs.exists(pluginsDir)) {
			this.$fs.ensureDirectoryExists(pluginsDir);
		}

		const manifest: any = {};
		const collect = (root: string) => {
			const out: string[] = [];
			if (!this.$fs.exists(root)) return out;
			const walk = (dir: string) => {
				for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
					const full = path.join(dir, e.name);
					if (e.isDirectory()) walk(full);
					else out.push(path.relative(root, full).split(path.sep).join("\\"));
				}
			};
			walk(root);
			return out;
		};
		for (const pluginData of staged) {
			manifest[pluginData.name] = {
				stagedFiles: collect(path.join(pluginsDir, pluginData.name)),
				package: pluginData.nativescript || null,
			};
		}

		// Drop the staged files of plugins that are no longer installed (their C# sources would
		// otherwise still be compiled into the app). Scoped plugins stage under plugins/@scope/name.
		const installedNames = new Set(
			installedPlugins.map((p: IPluginData) => p.name),
		);
		for (const entry of fs.readdirSync(pluginsDir, { withFileTypes: true })) {
			if (!entry.isDirectory()) continue;
			const names = entry.name.startsWith("@")
				? fs
						.readdirSync(path.join(pluginsDir, entry.name), {
							withFileTypes: true,
						})
						.filter((e) => e.isDirectory())
						.map((e) => `${entry.name}/${e.name}`)
				: [entry.name];
			for (const name of names) {
				if (!installedNames.has(name)) {
					this.$fs.deleteDirectory(path.join(pluginsDir, ...name.split("/")));
				}
			}
		}

		// The project csproj imports these via "plugins\Plugins.props" and "Plugins.targets".
		const propsLines: string[] = [
			'<?xml version="1.0" encoding="utf-8"?>',
			"<Project>",
		];
		const targetsLines: string[] = [
			'<?xml version="1.0" encoding="utf-8"?>',
			"<Project>",
		];
		for (const p of staged) {
			const pluginRelDir = p.name.split("/").join("\\");
			const importPathProps = `$(MSBuildThisFileDirectory)${pluginRelDir}\\plugin.props`;
			const importPathTargets = `$(MSBuildThisFileDirectory)${pluginRelDir}\\plugin.targets`;
			propsLines.push(
				`  <Import Project="${importPathProps}" Condition="Exists('${importPathProps}')" />`,
			);
			targetsLines.push(
				`  <Import Project="${importPathTargets}" Condition="Exists('${importPathTargets}')" />`,
			);
		}
		propsLines.push("</Project>");
		targetsLines.push("</Project>");
		this.$fs.writeFile(
			path.join(pluginsDir, "Plugins.props"),
			propsLines.join("\n"),
		);
		this.$fs.writeFile(
			path.join(pluginsDir, "Plugins.targets"),
			targetsLines.join("\n"),
		);
		this.$fs.writeJson(path.join(pluginsDir, "installed.json"), manifest);
	}

	public async checkForChanges(
		changesInfo: IProjectChangesInfo,
		prepareData: IPrepareData,
		projectData: IProjectData,
	): Promise<void> {
		if (prepareData?.release) {
			return;
		}
		const platformData = this.getPlatformData(projectData);
		const binDir = platformData.getBuildOutputPath(prepareData);
		const looseManifest = path.join(binDir, "AppxManifest.xml");
		// Switching from a --packaged dev build back to unpackaged leaves bin/AppxManifest.xml
		// beside an MSIX-built EXE that lacks the SxS WinRT manifest; force a rebuild.
		if (
			!this.isPackagedDev(prepareData, projectData) &&
			this.$fs.exists(looseManifest)
		) {
			changesInfo.nativeChanged = true;
		}
	}

	public prepareAppResources(projectData: IProjectData): void {
		// Copy app-level Windows resources into the platform project. We preserve
		// the original `App_Resources/Windows` layout (so imports like
		// App_Resources\Windows\app.csproj work) and additionally stage any
		// `Assets` subfolder into the project `Assets` directory (where the
		// manifest expects images).
		const projectRoot = projectData.projectDir;
		// Respect project-level `appResourcesPath` from nativescript.config.ts if present
		const candidates: string[] = [];
		const cfgAppResources =
			projectData &&
			projectData.nsConfig &&
			projectData.nsConfig.appResourcesPath
				? projectData.nsConfig.appResourcesPath
				: null;
		if (cfgAppResources) {
			const resolved = path.isAbsolute(cfgAppResources)
				? cfgAppResources
				: path.join(projectData.projectDir, cfgAppResources);
			candidates.push(path.join(resolved, "Windows"));
			candidates.push(path.join(resolved, "windows"));
		}
		// Fallback to default locations
		candidates.push(path.join(projectRoot, "App_Resources", "Windows"));
		candidates.push(path.join(projectRoot, "App_Resources", "windows"));
		candidates.push(path.join(projectRoot, "app", "App_Resources", "Windows"));
		candidates.push(path.join(projectRoot, "app", "App_Resources", "windows"));
		let srcRoot: string | null = null;
		for (const c of candidates) {
			if (this.$fs.exists(c)) {
				srcRoot = c;
				break;
			}
		}
		const platformData = this.getPlatformData(projectData);
		const platformAppDir = path.join(
			platformData.projectRoot,
			projectData.projectName,
		);
		if (!srcRoot) {
			// App_Resources/Windows was removed: its C# sources and MSBuild imports must go too.
			const staleCopy = path.join(platformAppDir, "App_Resources", "Windows");
			if (this.$fs.exists(staleCopy)) {
				this.$fs.deleteDirectory(staleCopy);
			}
			return;
		}

		// Incrementally mirror App_Resources/Windows -> platforms/windows/<Project>/App_Resources/Windows.
		// Preserves mtime of unchanged files for MSBuild incremental builds while pruning files
		// deleted from App_Resources so removed C# sources do not linger.
		const destAppResourcesWindows = path.join(
			platformAppDir,
			"App_Resources",
			"Windows",
		);
		syncDirectoryIncremental(srcRoot, destAppResourcesWindows, {
			prune: true,
			fsService: this.$fs,
		});

		// If the app resources include an Assets folder, stage changed files into the project Assets folder
		const srcAssets = path.join(srcRoot, "Assets");
		if (this.$fs.exists(srcAssets)) {
			const destAssets = path.join(platformAppDir, "Assets");
			syncDirectoryIncremental(srcAssets, destAssets, {
				prune: false,
				fsService: this.$fs,
			});
		}

		// If there's a Package.appxmanifest in App_Resources/Windows, patch and interpolate it into the project root
		const manifestInSrc = path.join(srcRoot, "Package.appxmanifest");
		if (this.$fs.exists(manifestInSrc)) {
			const destManifest = path.join(platformAppDir, "Package.appxmanifest");
			const manifestContent = fs.readFileSync(manifestInSrc, "utf8");
			const finalManifest = prepareAppResourcesManifestContent(
				manifestContent,
				projectData,
				this.$options,
				this.$fs,
				this.$logger,
			);
			writeFileIfChanged(destManifest, finalManifest, this.$fs);
		}
	}

	public isPlatformPrepared(
		projectRoot: string,
		projectData: IProjectData,
	): boolean {
		return this.$fs.exists(path.join(projectRoot, projectData.projectName));
	}

	public async preparePluginNativeCode(
		pluginData: IPluginData,
		projectData: IProjectData,
	): Promise<void> {
		// Stage native files found under the plugin's platforms/windows folder into
		// the app's plugins directory so the csproj can import them.
		const platformFolder = path.join(
			pluginData.fullPath,
			"platforms",
			"windows",
		);
		const fallbackFolder = path.join(pluginData.fullPath, "windows");
		const sourcesFolder = this.$fs.exists(platformFolder)
			? platformFolder
			: this.$fs.exists(fallbackFolder)
				? fallbackFolder
				: null;
		if (!sourcesFolder) {
			return;
		}

		if (!projectData) {
			return;
		}

		const platformData = this.getPlatformData(projectData);
		const appProjectDir = path.join(
			platformData.projectRoot,
			projectData.projectName,
		);
		const pluginStageDir = path.join(appProjectDir, "plugins", pluginData.name);
		// Restage from scratch: the plugin's C# sources are compiled into the app, so files a newer
		// plugin version dropped must not linger.
		if (this.$fs.exists(pluginStageDir)) {
			this.$fs.deleteDirectory(pluginStageDir);
		}
		this.$fs.ensureDirectoryExists(pluginStageDir);

		// recursively copy native files (exclude JS/TS/JSON)
		const walk = (dir: string) => {
			const entries = fs.readdirSync(dir, { withFileTypes: true });
			for (const e of entries) {
				const src = path.join(dir, e.name);
				const rel = path.relative(sourcesFolder, src);
				const dest = path.join(pluginStageDir, rel);
				if (e.isDirectory()) {
					this.$fs.ensureDirectoryExists(dest);
					walk(src);
				} else if (e.isFile()) {
					const ext = path.extname(e.name).toLowerCase();
					if (
						ext === ".js" ||
						ext === ".ts" ||
						ext === ".json" ||
						ext === ".map" ||
						ext === ".md"
					)
						continue;
					this.$fs.ensureDirectoryExists(path.dirname(dest));
					fs.copyFileSync(src, dest);
				}
			}
		};

		walk(sourcesFolder);

		// copy provided plugin.props/targets if present in plugin root
		const providedProps = path.join(pluginData.fullPath, "plugin.props");
		const providedTargets = path.join(pluginData.fullPath, "plugin.targets");
		if (this.$fs.exists(providedProps)) {
			this.$fs.copyFile(
				providedProps,
				path.join(pluginStageDir, "plugin.props"),
			);
		}
		if (this.$fs.exists(providedTargets)) {
			this.$fs.copyFile(
				providedTargets,
				path.join(pluginStageDir, "plugin.targets"),
			);
		}

		// Build inputs rather than files the app ships: the plugin's C# sources (staged here,
		// under the app project, so the SDK's default Compile glob builds them into the app the way
		// a plugin's Java/Kotlin or Objective-C/Swift sources are on Android/iOS) and MSBuild files.
		const buildInputExtensions = [".cs", ".csproj", ".props", ".targets"];
		const collectStagedFiles = (root: string): string[] => {
			const out: string[] = [];
			if (!this.$fs.exists(root)) return out;
			const walk = (dir: string) => {
				for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
					const full = path.join(dir, e.name);
					if (e.isDirectory()) walk(full);
					else if (
						!buildInputExtensions.includes(path.extname(e.name).toLowerCase())
					)
						out.push(path.relative(root, full).split(path.sep).join("\\"));
				}
			};
			walk(root);
			return out;
		};

		// generate plugin.props if not provided
		if (!this.$fs.exists(path.join(pluginStageDir, "plugin.props"))) {
			const stagedFiles = collectStagedFiles(pluginStageDir);
			const lines: string[] = [
				'<?xml version="1.0" encoding="utf-8"?>',
				"<Project>",
				"  <ItemGroup>",
			];
			for (const f of stagedFiles) {
				const rel = f.split(path.sep).join("\\");
				const link = `plugins\\${pluginData.name}\\${rel}`;
				lines.push(`    <Content Include="$(MSBuildThisFileDirectory)${rel}">`);
				lines.push(`      <Link>${link}</Link>`);
				lines.push(
					"      <CopyToOutputDirectory>PreserveNewest</CopyToOutputDirectory>",
				);
				lines.push("    </Content>");
			}
			lines.push("  </ItemGroup>");
			lines.push("</Project>");
			this.$fs.writeFile(
				path.join(pluginStageDir, "plugin.props"),
				lines.join("\n"),
			);
		}

		// generate plugin.targets if not provided. Uses an explicit Copy task so
		// that DLLs reach bin/ even when EnableMsixTooling=true intercepts Content items.
		if (!this.$fs.exists(path.join(pluginStageDir, "plugin.targets"))) {
			const stagedFiles = collectStagedFiles(pluginStageDir);
			if (stagedFiles.length > 0) {
				const safeName = pluginData.name.replace(/[^a-zA-Z0-9]/g, "_");
				const pluginOutDir = `plugins\\${pluginData.name.split("/").join("\\")}`;
				const lines: string[] = [
					'<?xml version="1.0" encoding="utf-8"?>',
					"<Project>",
					`  <Target Name="CopyPlugin_${safeName}" AfterTargets="Build">`,
					`    <MakeDir Directories="$(OutDir)${pluginOutDir}" />`,
				];
				for (const f of stagedFiles) {
					const rel = f.split(path.sep).join("\\");
					lines.push(
						`    <Copy SourceFiles="$(MSBuildThisFileDirectory)${rel}"`,
					);
					lines.push(
						`          DestinationFiles="$(OutDir)${pluginOutDir}\\${rel}"`,
					);
					lines.push(`          SkipUnchangedFiles="true" />`);
				}
				lines.push("  </Target>");
				lines.push("</Project>");
				this.$fs.writeFile(
					path.join(pluginStageDir, "plugin.targets"),
					lines.join("\n"),
				);
			}
		}
	}

	public async removePluginNativeCode(
		_pluginData: IPluginData,
		_projectData: IProjectData,
	): Promise<void> {
		// no-op for Windows
	}

	public async beforePrepareAllPlugins(
		_projectData: IProjectData,
		dependencies?: IDependencyData[],
	): Promise<IDependencyData[]> {
		return dependencies ?? [];
	}

	public async handleNativeDependenciesChange(
		projectData: IProjectData,
		_opts: IRelease,
	): Promise<void> {
		// Plugins added or removed since the last full prepare were staged (or not) by
		// node-modules-builder; prepareProject doesn't run for that change, so rewrite the
		// imports here or a new plugin's props and targets never reach the build.
		const installedPlugins = this.getWindowsPlugins(projectData);
		this.writePluginImports(projectData, installedPlugins, installedPlugins);
	}

	public async cleanDeviceTempFolder(
		_deviceIdentifier: string,
		_projectData: IProjectData,
	): Promise<void> {
		// no-op for Windows
	}

	public async processConfigurationFilesFromAppResources(
		_projectData: IProjectData,
		_opts: { release: boolean },
	): Promise<void> {
		// no-op for Windows
	}

	public ensureConfigurationFileInAppResources(
		projectData: IProjectData,
	): void {
		// If the project provides a Package.appxmanifest under App_Resources/Windows,
		// copy it into the platform project so the build picks it up.
		const projectRoot = projectData.projectDir;
		const candidates = [
			path.join(
				projectRoot,
				"App_Resources",
				"Windows",
				"Package.appxmanifest",
			),
			path.join(
				projectRoot,
				"App_Resources",
				"windows",
				"Package.appxmanifest",
			),
			path.join(
				projectRoot,
				"app",
				"App_Resources",
				"Windows",
				"Package.appxmanifest",
			),
			path.join(
				projectRoot,
				"app",
				"App_Resources",
				"windows",
				"Package.appxmanifest",
			),
		];
		let src: string | null = null;
		for (const c of candidates) {
			if (this.$fs.exists(c)) {
				src = c;
				break;
			}
		}
		if (!src) return;

		const dest = path.join(
			this.getPlatformData(projectData).projectRoot,
			projectData.projectName,
			"Package.appxmanifest",
		);
		this.$fs.copyFile(src, dest);
	}

	public async stopServices(_projectRoot: string): Promise<ISpawnResult> {
		return { stderr: "", stdout: "", exitCode: 0 };
	}

	public async cleanProject(
		projectRoot: string,
		options?: { keepInstallers?: boolean },
	): Promise<void> {
		const outputDirs = [path.join(projectRoot, constants.BUILD_DIR)];
		// The app project is <projectRoot>/<name>/<name>.csproj; its build output
		// lands in bin/ (debug), AppPackages/ (release), Installers/ and obj/ (intermediates).
		if (this.$fs.exists(projectRoot)) {
			for (const entry of fs.readdirSync(projectRoot, {
				withFileTypes: true,
			})) {
				const appProjectDir = path.join(projectRoot, entry.name);
				if (
					entry.isDirectory() &&
					this.$fs.exists(path.join(appProjectDir, `${entry.name}.csproj`))
				) {
					// Stop any running dev EXE before deleting bin/ so Windows does not fail with EPERM.
					await this.stopAppRunningFrom(
						path.join(
							appProjectDir,
							"bin",
							`${getWindowsExecutableName(entry.name)}.exe`,
						),
					);
					outputDirs.push(
						path.join(appProjectDir, "bin"),
						path.join(appProjectDir, "obj"),
						path.join(appProjectDir, "AppPackages"),
					);
					if (!options?.keepInstallers) {
						outputDirs.push(path.join(appProjectDir, "Installers"));
					}
				}
			}
		}
		for (const dir of outputDirs) {
			if (this.$fs.exists(dir)) {
				this.$fs.deleteDirectory(dir);
			}
		}
	}
}
injector.register("windowsProjectService", WindowsProjectService);

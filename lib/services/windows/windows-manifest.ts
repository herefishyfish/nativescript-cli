import * as fs from "fs";
import * as path from "path";
import { IFileSystem } from "../../common/declarations";
import { IOptions } from "../../declarations";
import { IProjectData } from "../../definitions/project";

const PHONE_MANIFEST_NAMESPACE =
	"http://schemas.microsoft.com/appx/2014/phone/manifest";

export function isGuid(s: string): boolean {
	return /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(
		s,
	);
}

/** Declares the `mp` prefix on `<Package>` (and marks it ignorable) unless the manifest already does. */
export function ensurePhoneManifestNamespace(manifest: string): string {
	return manifest.replace(/<Package\b([^>]*)>/i, (tag, attrs: string) => {
		if (!/\sxmlns:mp\s*=/i.test(attrs)) {
			attrs += ` xmlns:mp="${PHONE_MANIFEST_NAMESPACE}"`;
		}
		attrs = attrs.replace(
			/(\sIgnorableNamespaces\s*=\s*")([^"]*)(")/i,
			(attr, open: string, value: string, close: string) =>
				value.split(/\s+/).includes("mp")
					? attr
					: `${open}${value ? `${value} mp` : "mp"}${close}`,
		);
		return `<Package${attrs}>`;
	});
}

/** A supplied phone identity value, which is written into manifest attributes, so it must be a GUID. */
export function phoneIdentityGuid(
	value: unknown,
	flag: string,
	configKey: string,
): string | null {
	if (value === null || value === undefined || value === "") {
		return null;
	}
	const guid = String(value);
	if (!isGuid(guid)) {
		throw new Error(
			`${flag} (windows.${configKey} in nativescript.config) must be a GUID such as 00000000-0000-0000-0000-000000000000, but was "${guid}".`,
		);
	}
	return guid;
}

function generateGuid(): string {
	try {
		// eslint-disable-next-line @typescript-eslint/no-var-requires
		const crypto = require("crypto");
		if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
		const b: Buffer = crypto.randomBytes(16);
		b[6] = (b[6] & 0x0f) | 0x40;
		b[8] = (b[8] & 0x3f) | 0x80;
		const hex = Array.from(b)
			.map((n) => n.toString(16).padStart(2, "0"))
			.join("");
		return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
	} catch {
		const s4 = () =>
			Math.floor((1 + Math.random()) * 0x10000)
				.toString(16)
				.substring(1);
		return `${s4() + s4()}-${s4()}-${s4()}-${s4()}-${s4() + s4() + s4()}`;
	}
}

function generateDeterministicGuidFromString(s: string): string {
	try {
		// eslint-disable-next-line @typescript-eslint/no-var-requires
		const crypto = require("crypto");
		const hash = crypto.createHash("sha1").update(s).digest();
		const b = Buffer.from(hash.slice(0, 16));
		b[6] = (b[6] & 0x0f) | 0x50;
		b[8] = (b[8] & 0x3f) | 0x80;
		const hex = Array.from(b)
			.map((n) => n.toString(16).padStart(2, "0"))
			.join("");
		return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
	} catch {
		return generateGuid();
	}
}

export function decodeXml(value: string): string {
	return value
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&amp;/g, "&");
}

export function escapeXmlAttr(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;");
}

export function interpolateManifestText(
	content: string,
	projectName: string,
	appId?: string,
): string {
	if (appId) {
		content = content.split("__APP_IDENTIFIER__").join(appId);
	}
	return content.split("__PROJECT_NAME__").join(projectName);
}

/**
 * Ensures `<Identity Publisher="...">` in a Package.appxmanifest matches the signing
 * certificate's Subject DN so MSIX signing does not fail with APPX0105 / 0x8007000B.
 * Ignores XML comments, supports single and double quotes, and uses replacer functions
 * so `$1` / `$&` in certificate subjects are never interpreted as regex backreferences.
 */
export function syncManifestPublisher(
	manifestXml: string,
	subject: string,
): { xml: string; previousPublisher: string | null; changed: boolean } {
	const trimmedSubject = subject.trim();
	if (!trimmedSubject) {
		return { xml: manifestXml, previousPublisher: null, changed: false };
	}

	let previousPublisher: string | null = null;
	let changed = false;
	let handled = false;
	const escapedSubject = escapeXmlAttr(trimmedSubject);

	const tokenRegex = /(<!--[\s\S]*?-->)|(<Identity\b([^>]*?)(\/?)>)/gi;
	const xml = manifestXml.replace(
		tokenRegex,
		(
			fullMatch: string,
			comment: string | undefined,
			_identityTag: string | undefined,
			attrs: string | undefined,
			selfClose: string | undefined,
		) => {
			if (comment || handled || attrs === undefined) {
				return fullMatch;
			}
			handled = true;

			const pubRegex = /(\bPublisher\s*=\s*)(["'])([^"']*)\2/i;
			const pubMatch = attrs.match(pubRegex);
			previousPublisher = pubMatch ? decodeXml(pubMatch[3]) : null;
			if (previousPublisher === trimmedSubject) {
				return fullMatch;
			}

			changed = true;
			const updatedAttrs = pubMatch
				? attrs.replace(
						pubRegex,
						(_m: string, prefix: string, quote: string) =>
							`${prefix}${quote}${escapedSubject}${quote}`,
					)
				: `${attrs} Publisher="${escapedSubject}"`;
			return `<Identity${updatedAttrs}${selfClose ?? ""}>`;
		},
	);

	return { xml, previousPublisher, changed };
}

/** Patches and interpolates App_Resources/Windows/Package.appxmanifest in memory. */
export function prepareAppResourcesManifestContent(
	manifestContent: string,
	projectData: IProjectData,
	options: IOptions,
	fsService: Pick<IFileSystem, "exists">,
	logger?: ILogger,
): string {
	const appId =
		projectData.projectIdentifiers?.["windows"] ?? projectData.projectId;
	const windowsCfg: any = projectData?.nsConfig?.windows ?? null;
	const phoneProductIdArg = phoneIdentityGuid(
		(options && (options as any).phoneProductId) ||
			(windowsCfg && (windowsCfg.PhoneProductId || windowsCfg.phoneProductId)),
		"--phone-product-id",
		"PhoneProductId",
	);
	const phonePublisherIdArg = phoneIdentityGuid(
		(options && (options as any).phonePublisherId) ||
			(windowsCfg &&
				(windowsCfg.PhonePublisherId || windowsCfg.phonePublisherId)),
		"--phone-publisher-id",
		"PhonePublisherId",
	);
	const regenGuid = !!(options && (options as any).regenGuid);
	const noAutoGuid = !!options && (options as any).autoGuid === false;
	const allowZeroGuid = !!(options && (options as any).allowZeroGuid);
	const zeroGuid = "00000000-0000-0000-0000-000000000000";

	let modified = manifestContent;
	const phoneIdentityRegex = /<mp:PhoneIdentity\b([^>]*)\/>/i;
	if (phoneIdentityRegex.test(modified)) {
		if (phoneProductIdArg) {
			if (/(PhoneProductId\s*=\s*")[^"]*(")/i.test(modified)) {
				modified = modified.replace(
					/(PhoneProductId\s*=\s*")([^"]*)(")/i,
					`$1${phoneProductIdArg}$3`,
				);
			} else {
				modified = modified.replace(
					phoneIdentityRegex,
					`<mp:PhoneIdentity$1 PhoneProductId="${phoneProductIdArg}" />`,
				);
			}
		} else {
			const prodMatch = modified.match(/PhoneProductId\s*=\s*"([^"]*)"/i);
			const prodValue = prodMatch ? prodMatch[1] : null;
			const prodIsZero = prodValue === zeroGuid;
			let appIdentifier = appId;
			if (!appIdentifier) {
				try {
					const cfgCandidates = [
						path.join(projectData.projectDir, "nativescript.config.ts"),
						path.join(projectData.projectDir, "nativescript.config.js"),
						path.join(projectData.projectDir, "app", "nativescript.config.ts"),
						path.join(projectData.projectDir, "app", "nativescript.config.js"),
					];
					for (const c of cfgCandidates) {
						if (fsService.exists(c)) {
							try {
								const raw = fs.readFileSync(c, "utf8");
								const m = raw.match(/id\s*:\s*['"]([^'"]+)['"]/i);
								if (m && m[1]) {
									appIdentifier = m[1];
									break;
								}
							} catch {}
						}
					}
				} catch {}
			}
			if (allowZeroGuid) {
				modified = prodMatch
					? modified.replace(
							/(PhoneProductId\s*=\s*")([^"]*)(")/i,
							`$1${zeroGuid}$3`,
						)
					: modified.replace(
							phoneIdentityRegex,
							`<mp:PhoneIdentity$1 PhoneProductId="${zeroGuid}" />`,
						);
				if (logger && typeof logger.warn === "function") {
					logger.warn(
						"Using zero PhoneProductId because --allow-zero-guid was provided.",
					);
				}
			} else if (regenGuid) {
				const newGuid = generateGuid();
				modified = prodMatch
					? modified.replace(
							/(PhoneProductId\s*=\s*")([^"]*)(")/i,
							`$1${newGuid}$3`,
						)
					: modified.replace(
							phoneIdentityRegex,
							`<mp:PhoneIdentity$1 PhoneProductId="${newGuid}" />`,
						);
			} else if (!prodValue || !isGuid(prodValue) || prodIsZero) {
				if (!noAutoGuid) {
					const newGuid = appIdentifier
						? generateDeterministicGuidFromString(appIdentifier)
						: generateGuid();
					modified = prodMatch
						? modified.replace(
								/(PhoneProductId\s*=\s*")([^"]*)(")/i,
								`$1${newGuid}$3`,
							)
						: modified.replace(
								phoneIdentityRegex,
								`<mp:PhoneIdentity$1 PhoneProductId="${newGuid}" />`,
							);
				}
			}
		}

		if (phonePublisherIdArg) {
			modified = /(PhonePublisherId\s*=\s*")[^"]*(")/i.test(modified)
				? modified.replace(
						/(PhonePublisherId\s*=\s*")([^"]*)(")/i,
						`$1${phonePublisherIdArg}$3`,
					)
				: modified.replace(
						phoneIdentityRegex,
						`<mp:PhoneIdentity$1 PhonePublisherId="${phonePublisherIdArg}" />`,
					);
		}
	} else {
		if (
			noAutoGuid &&
			!phoneProductIdArg &&
			!phonePublisherIdArg &&
			!allowZeroGuid
		) {
			return interpolateManifestText(
				manifestContent,
				projectData.projectName,
				appId,
			);
		}
		const chosenProd =
			phoneProductIdArg ||
			(allowZeroGuid
				? zeroGuid
				: noAutoGuid
					? null
					: appId
						? generateDeterministicGuidFromString(appId)
						: generateGuid());
		const chosenPub =
			phonePublisherIdArg || "00000000-0000-0000-0000-000000000000";
		if (chosenProd) {
			if (
				allowZeroGuid &&
				!phoneProductIdArg &&
				logger &&
				typeof logger.warn === "function"
			) {
				logger.warn(
					"Using zero PhoneProductId because --allow-zero-guid was provided.",
				);
			}
			const identityTag = `  <mp:PhoneIdentity PhoneProductId="${chosenProd}" PhonePublisherId="${chosenPub}" />\n\n`;
			modified = ensurePhoneManifestNamespace(
				manifestContent.replace(/<\/Package>/i, `${identityTag}</Package>`),
			);
		} else if (phonePublisherIdArg) {
			const identityTag = `  <mp:PhoneIdentity PhonePublisherId="${phonePublisherIdArg}" />\n\n`;
			modified = ensurePhoneManifestNamespace(
				manifestContent.replace(/<\/Package>/i, `${identityTag}</Package>`),
			);
		} else {
			return interpolateManifestText(
				manifestContent,
				projectData.projectName,
				appId,
			);
		}
	}

	// Ensure required Identity, Properties, Application, and VisualElements attributes exist.
	try {
		const identityRegex = /<Identity\b([^>]*)\/>/i;
		const idMatch = modified.match(identityRegex);
		if (idMatch) {
			const attrs = idMatch[1] || "";
			let newAttrs = attrs;
			if (!/Name\s*=\s*"/i.test(attrs)) {
				newAttrs = ` Name="${projectData.projectId}"` + newAttrs;
			}
			if (!/Publisher\s*=\s*"/i.test(attrs)) {
				newAttrs = newAttrs + ` Publisher="CN=ui"`;
			}
			modified = modified.replace(identityRegex, `<Identity${newAttrs} />`);
		}
	} catch {}

	try {
		const propsRegex = /<Properties\b[^>]*>([\s\S]*?)<\/Properties>/i;
		const propsMatch = modified.match(propsRegex);
		if (propsMatch) {
			let inner = propsMatch[1];
			if (!/<DisplayName\b/i.test(inner)) {
				inner =
					`\n    <DisplayName>${projectData.projectName}</DisplayName>` + inner;
			}
			if (!/<PublisherDisplayName\b/i.test(inner)) {
				inner =
					`\n    <PublisherDisplayName>${projectData.projectName}</PublisherDisplayName>` +
					inner;
			}
			modified = modified.replace(
				propsRegex,
				`<Properties>${inner}\n  </Properties>`,
			);
		} else {
			const propsTag = `  <Properties>\n    <DisplayName>${projectData.projectName}</DisplayName>\n    <PublisherDisplayName>${projectData.projectName}</PublisherDisplayName>\n    <Logo>Assets\\StoreLogo.png</Logo>\n  </Properties>\n\n`;
			if (/<Dependencies\s*>/i.test(modified)) {
				modified = modified.replace(
					/<Dependencies\s*>/i,
					`${propsTag}<Dependencies>`,
				);
			} else {
				modified = modified.replace(
					/<\/Identity>/i,
					`</Identity>\n\n${propsTag}`,
				);
			}
		}
	} catch {}

	try {
		const appRegex = /<Application\b([^>]*)>/i;
		const appMatch = modified.match(appRegex);
		if (appMatch) {
			const attrs = appMatch[1] || "";
			let newAttrs = attrs;
			if (!/\bId\s*=\s*"/i.test(attrs)) {
				newAttrs = ` Id="App"` + newAttrs;
			}
			if (!/\bExecutable\s*=\s*"/i.test(attrs)) {
				newAttrs = newAttrs + ` Executable="$targetnametoken$.exe"`;
			}
			if (!/\bEntryPoint\s*=\s*"/i.test(attrs)) {
				newAttrs = newAttrs + ` EntryPoint="${projectData.projectName}.App"`;
			}
			modified = modified.replace(appRegex, `<Application${newAttrs}>`);
		}
	} catch {}

	try {
		const visRegex = /<uap:VisualElements\b([^>]*)>/i;
		const visMatch = modified.match(visRegex);
		if (visMatch) {
			const visAttrs = visMatch[1] || "";
			if (!/\bDisplayName\s*=\s*"/i.test(visAttrs)) {
				const newVisAttrs =
					` DisplayName="${projectData.projectName}"` + visAttrs;
				modified = modified.replace(
					visRegex,
					`<uap:VisualElements${newVisAttrs}>`,
				);
			}
		}
	} catch {}

	return interpolateManifestText(modified, projectData.projectName, appId);
}

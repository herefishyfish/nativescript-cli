import * as path from "path";
import { IChildProcess } from "../../common/declarations";

export const DEFAULT_TIMESTAMP_URL = "http://timestamp.digicert.com";

export interface ISigningOptions {
	certificate?: string;
	certificatePassword?: string;
	certificateThumbprint?: string;
	certificateTimestampUrl?: string;
}

const SIGNING_ENV_KEYS = [
	"NS_SIGN_FILES",
	"NS_SIGN_THUMBPRINT",
	"NS_SIGN_PFX",
	"NS_SIGN_PASSWORD",
	"NS_SIGN_TIMESTAMP_URL",
] as const;

export function encodePowerShell(script: string): string {
	return Buffer.from(script, "utf16le").toString("base64");
}

/** Validates a SHA-1 certificate thumbprint (40 hex chars, whitespace allowed). */
export function normalizeThumbprint(thumbprint: string): string {
	const cleaned = thumbprint.replace(/\s+/g, "");
	if (!/^[0-9a-fA-F]{40}$/.test(cleaned)) {
		throw new Error(
			`Invalid certificate thumbprint "${thumbprint}". Expected a 40-character SHA-1 hex thumbprint.`,
		);
	}
	return cleaned;
}

export function resolveCertificatePath(
	certificate: string,
	projectDir: string,
): string {
	return path.isAbsolute(certificate)
		? certificate
		: path.join(projectDir, certificate);
}

/**
 * Builds a clean PowerShell environment for certificate loading/signing. Explicitly deletes
 * all unused `NS_SIGN_*` keys so ambient process environment variables never bleed through.
 */
export function certEnv(
	signing: ISigningOptions,
	projectDir: string,
	extra?: Record<string, string>,
): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = { ...process.env };
	for (const key of SIGNING_ENV_KEYS) {
		delete env[key];
	}
	if (signing.certificateThumbprint) {
		env.NS_SIGN_THUMBPRINT = normalizeThumbprint(signing.certificateThumbprint);
	} else if (signing.certificate) {
		env.NS_SIGN_PFX = resolveCertificatePath(signing.certificate, projectDir);
		env.NS_SIGN_PASSWORD = signing.certificatePassword ?? "";
	}
	if (signing.certificateTimestampUrl) {
		env.NS_SIGN_TIMESTAMP_URL = signing.certificateTimestampUrl;
	}
	if (extra) {
		Object.assign(env, extra);
	}
	return env;
}

export function signEnv(
	files: string[],
	signing: ISigningOptions,
	projectDir: string,
): NodeJS.ProcessEnv {
	return certEnv(signing, projectDir, { NS_SIGN_FILES: files.join("|") });
}

/** Shared PowerShell snippet that loads `$cert` from thumbprint store or PFX file. */
export function loadCertScript(): string[] {
	return [
		"$cert = $null",
		"if ($env:NS_SIGN_THUMBPRINT) {",
		"  $tp = [WildcardPattern]::Escape($env:NS_SIGN_THUMBPRINT)",
		"  $cert = @('Cert:\\CurrentUser\\My', 'Cert:\\LocalMachine\\My') | ForEach-Object { Get-Item (Join-Path $_ $tp) -ErrorAction SilentlyContinue } | Select-Object -First 1",
		'  if (-not $cert) { throw "No certificate with thumbprint $env:NS_SIGN_THUMBPRINT in the CurrentUser or LocalMachine My store." }',
		"} else {",
		"  $cert = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($env:NS_SIGN_PFX, [string]$env:NS_SIGN_PASSWORD)",
		"}",
	];
}

/**
 * Authenticode-signs files through PowerShell, which takes the PFX password from the environment
 * rather than the command line. Works for .exe and .msi alike.
 */
export function signScript(): string {
	return [
		"$ErrorActionPreference = 'Stop'",
		...loadCertScript(),
		"try {",
		`  $ts = if ($env:NS_SIGN_TIMESTAMP_URL) { $env:NS_SIGN_TIMESTAMP_URL } else { '${DEFAULT_TIMESTAMP_URL}' }`,
		"  foreach ($file in $env:NS_SIGN_FILES.Split('|')) {",
		"    $sig = Set-AuthenticodeSignature -FilePath $file -Certificate $cert -HashAlgorithm SHA256 -TimestampServer $ts",
		// An untrusted chain (a test certificate) reports UnknownError yet still signs.
		'    if (-not $sig.SignerCertificate) { throw "Signing $file failed: $($sig.StatusMessage)" }',
		"  }",
		"} finally {",
		"  if ($cert) { $cert.Dispose() }",
		"}",
	].join("\n");
}

/**
 * A batch file that signs the file passed as its argument, for NSIS to run on the uninstaller as
 * it writes it. The encoded command is too long for an NSIS command string.
 */
export function signCommandFile(): string {
	return [
		"@echo off",
		'set "NS_SIGN_FILES=%~1"',
		`powershell.exe -NoProfile -NonInteractive -OutputFormat Text -EncodedCommand ${encodePowerShell(signScript())}`,
		"",
	].join("\r\n");
}

/**
 * Reads the X.509 Subject DN of a signing certificate in UTF-8. Returns null when the
 * certificate cannot be read (e.g. non-Windows host or invalid credentials).
 */
export async function readCertificateSubject(
	childProcess: IChildProcess,
	signing: ISigningOptions,
	projectDir: string,
): Promise<string | null> {
	if (!signing.certificate && !signing.certificateThumbprint) {
		return null;
	}
	const env = certEnv(signing, projectDir);
	const script = [
		"$ErrorActionPreference = 'Stop'",
		"[Console]::OutputEncoding = [Text.Encoding]::UTF8",
		...loadCertScript(),
		"try {",
		"  if ($cert) { $cert.Subject }",
		"} finally {",
		"  if ($cert) { $cert.Dispose() }",
		"}",
	].join("; ");
	try {
		const result = await childProcess.spawnFromEvent(
			"powershell.exe",
			[
				"-NoProfile",
				"-NonInteractive",
				"-OutputFormat",
				"Text",
				"-EncodedCommand",
				encodePowerShell(script),
			],
			"close",
			{ env },
			{ throwError: false },
		);
		if (result.exitCode !== 0) {
			return null;
		}
		const subject = (result.stdout || "").trim();
		return subject || null;
	} catch {
		return null;
	}
}

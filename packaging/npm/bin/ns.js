#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const https = require('https');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const pkg = require('../package.json');

const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const VERSION_RE = /^(latest|v?[0-9]+\.[0-9]+\.[0-9]+([-.][A-Za-z0-9.]+)?)$/;
const EXACT_VERSION_RE = /^v?[0-9]+\.[0-9]+\.[0-9]+([-.][A-Za-z0-9.]+)?$/;
const MAX_REDIRECTS = 5;
const REQUEST_TIMEOUT_MS = 60_000;

function isExistingFile(filePath) {
	try {
		return fs.statSync(filePath).isFile();
	} catch (_) {
		return false;
	}
}

function validateRepo(repo) {
	if (typeof repo !== 'string' || !REPO_RE.test(repo)) {
		throw new Error(`Invalid repository "${repo}": expected owner/repo matching ${REPO_RE}`);
	}
	const [owner, name] = repo.split('/');
	if (owner === '.' || owner === '..' || name === '.' || name === '..') {
		throw new Error(`Invalid repository "${repo}": segments must not be "." or ".."`);
	}
	return repo;
}

function validateVersion(version) {
	if (typeof version !== 'string' || !VERSION_RE.test(version)) {
		throw new Error(`Invalid version "${version}": expected "latest" or semver matching ${VERSION_RE}`);
	}
	return version;
}

function normalizeTag(version) {
	return version.startsWith('v') ? version : `v${version}`;
}

function sanitizeRepoId(repo) {
	const lowered = repo.toLowerCase();
	const slug = lowered.replace(/[^a-z0-9._-]+/g, '_');
	const shortHash = crypto.createHash('sha256').update(lowered).digest('hex').slice(0, 8);
	return `${slug}-${shortHash}`;
}

function assertHttpsUrl(urlStr) {
	let parsed;
	try {
		parsed = new URL(urlStr);
	} catch (_) {
		throw new Error(`Invalid URL: ${urlStr}`);
	}
	if (parsed.protocol !== 'https:') {
		throw new Error(`Refusing non-HTTPS URL: ${urlStr}`);
	}
	return parsed;
}

function resolvePlatformTarget(platform, arch) {
	const resolvedPlatform = platform === undefined ? process.platform : platform;
	const resolvedArch = arch === undefined ? process.arch : arch;
	const platformMap = {
		win32: 'windows',
		darwin: 'macos',
		linux: 'linux',
	};
	const archMap = {
		x64: 'x86_64',
		arm64: 'arm64',
	};
	const plat = platformMap[resolvedPlatform];
	const mappedArch = archMap[resolvedArch];
	if (!plat || !mappedArch) {
		throw new Error(`Unsupported platform/architecture: ${resolvedPlatform}/${resolvedArch}`);
	}
	if (plat === 'macos' && mappedArch === 'x86_64') {
		throw new Error(
			'Unsupported platform/architecture: macos-x86_64 (prebuilt macOS Intel binaries are not published; supported targets: windows-x86_64, macos-arm64, linux-x86_64, linux-arm64)'
		);
	}
	const isWin = resolvedPlatform === 'win32';
	return {
		target: `${plat}-${mappedArch}`,
		archive: isWin ? `ns-${plat}-${mappedArch}.zip` : `ns-${plat}-${mappedArch}.tar.gz`,
		binaryName: isWin ? 'ns.exe' : 'ns',
		isWin,
	};
}

function resolveCacheDir(repoScope, versionTag, target) {
	if (process.env.NS_CLI_CACHE_DIR) {
		return path.join(path.resolve(process.env.NS_CLI_CACHE_DIR), repoScope, versionTag, target);
	}
	if (process.platform === 'win32') {
		const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
		return path.join(base, 'NativeScript', 'cache', repoScope, versionTag, target);
	}
	const xdg = process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache');
	return path.join(xdg, 'nativescript-cli', repoScope, versionTag, target);
}

function httpsRequest(urlStr, options) {
	assertHttpsUrl(urlStr);
	return new Promise((resolve, reject) => {
		let settled = false;
		const finishErr = (err) => {
			if (settled) return;
			settled = true;
			reject(err);
		};
		const req = https.get(
			urlStr,
			Object.assign(
				{
					minVersion: 'TLSv1.2',
					timeout: REQUEST_TIMEOUT_MS,
					headers: { 'User-Agent': `nativescript-cli-npm/${pkg.version}` },
				},
				options || {}
			),
			(res) => {
				if (settled) {
					res.resume();
					return;
				}
				settled = true;
				resolve(res);
			}
		);
		req.setTimeout(REQUEST_TIMEOUT_MS, () => {
			req.destroy(new Error(`HTTPS request timed out after ${REQUEST_TIMEOUT_MS}ms: ${urlStr}`));
		});
		req.on('error', finishErr);
	});
}

async function resolveLatestTagFromRedirect(repo) {
	let currentUrl = `https://github.com/${repo}/releases/latest`;
	for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
		const res = await httpsRequest(currentUrl);
		res.on('error', () => {});
		res.resume();
		if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
			const nextUrl = new URL(res.headers.location, currentUrl).toString();
			const parsedNext = assertHttpsUrl(nextUrl);
			const match = parsedNext.pathname.match(/\/releases\/tag\/([^/]+)\/?$/);
			if (match) {
				let tag;
				try {
					tag = decodeURIComponent(match[1]);
				} catch (_) {
					throw new Error(`Malformed percent-encoding in release tag URL: ${nextUrl}`);
				}
				if (!EXACT_VERSION_RE.test(tag)) {
					throw new Error(`Resolved release tag "${tag}" does not match expected semver format`);
				}
				return normalizeTag(tag);
			}
			currentUrl = nextUrl;
			continue;
		}
		break;
	}
	return null;
}

async function resolveLatestTagFromApi(repo, redirectsLeft) {
	const remaining = redirectsLeft === undefined ? MAX_REDIRECTS : redirectsLeft;
	let currentUrl = `https://api.github.com/repos/${repo}/releases/latest`;
	for (let hop = 0; hop <= remaining; hop++) {
		const res = await httpsRequest(currentUrl, {
			headers: {
				'User-Agent': `nativescript-cli-npm/${pkg.version}`,
				Accept: 'application/vnd.github+json',
			},
		});
		if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
			res.on('error', () => {});
			res.resume();
			const nextUrl = new URL(res.headers.location, currentUrl).toString();
			assertHttpsUrl(nextUrl);
			currentUrl = nextUrl;
			continue;
		}
		if (res.statusCode !== 200) {
			res.on('error', () => {});
			res.resume();
			throw new Error(`HTTP ${res.statusCode} querying latest release for ${repo}`);
		}
		const chunks = [];
		for await (const chunk of res) {
			chunks.push(chunk);
		}
		const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
		if (!data || typeof data.tag_name !== 'string' || !EXACT_VERSION_RE.test(data.tag_name)) {
			throw new Error(`GitHub API returned invalid tag_name for ${repo}`);
		}
		return normalizeTag(data.tag_name);
	}
	throw new Error(`Too many redirects querying latest release for ${repo}`);
}

async function resolveLatestTag(repo) {
	const fromRedirect = await resolveLatestTagFromRedirect(repo);
	if (fromRedirect) {
		return fromRedirect;
	}
	return resolveLatestTagFromApi(repo);
}

function downloadToFile(urlStr, destPath, redirectsLeft) {
	const remaining = redirectsLeft === undefined ? MAX_REDIRECTS : redirectsLeft;
	assertHttpsUrl(urlStr);
	return new Promise((resolve, reject) => {
		let settled = false;
		let out = null;
		const finishErr = (err) => {
			if (settled) return;
			settled = true;
			if (out) {
				try { out.destroy(); } catch (_) {}
			}
			try { fs.unlinkSync(destPath); } catch (_) {}
			reject(err);
		};
		const finishOk = () => {
			if (settled) return;
			settled = true;
			resolve();
		};

		const req = https.get(
			urlStr,
			{
				minVersion: 'TLSv1.2',
				timeout: REQUEST_TIMEOUT_MS,
				headers: { 'User-Agent': `nativescript-cli-npm/${pkg.version}` },
			},
			(res) => {
				if (settled) {
					res.on('error', () => {});
					res.resume();
					return;
				}
				if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
					res.on('error', () => {});
					res.resume();
					if (remaining <= 0) {
						finishErr(new Error(`Too many redirects downloading ${urlStr}`));
						return;
					}
					let nextUrl;
					try {
						nextUrl = new URL(res.headers.location, urlStr).toString();
						assertHttpsUrl(nextUrl);
					} catch (err) {
						finishErr(err);
						return;
					}
					downloadToFile(nextUrl, destPath, remaining - 1).then(finishOk, finishErr);
					return;
				}
				if (res.statusCode !== 200) {
					res.on('error', () => {});
					res.resume();
					finishErr(new Error(`HTTP ${res.statusCode} downloading ${urlStr}`));
					return;
				}
				out = fs.createWriteStream(destPath);
				res.on('error', finishErr);
				out.on('error', finishErr);
				out.on('finish', () => {
					out.close((err) => {
						if (err) {
							finishErr(err);
						} else {
							finishOk();
						}
					});
				});
				res.pipe(out);
			}
		);
		req.setTimeout(REQUEST_TIMEOUT_MS, () => {
			req.destroy(new Error(`Download timed out after ${REQUEST_TIMEOUT_MS}ms: ${urlStr}`));
		});
		req.on('error', finishErr);
	});
}

function sha256File(filePath) {
	const hash = crypto.createHash('sha256');
	hash.update(fs.readFileSync(filePath));
	return hash.digest('hex').toLowerCase();
}

function verifyChecksum(archivePath, archiveName, sumsPath) {
	if (!isExistingFile(sumsPath)) {
		throw new Error(`Required checksum file not found: ${sumsPath}`);
	}
	const lines = fs.readFileSync(sumsPath, 'utf8').split(/\r?\n/);
	let expected = null;
	for (const line of lines) {
		const m = line.trim().match(/^([0-9a-fA-F]{64})\s+\*?(.+)$/);
		if (m && path.basename(m[2].trim()) === archiveName) {
			expected = m[1].toLowerCase();
			break;
		}
	}
	if (!expected) {
		throw new Error(`SHA256SUMS.txt does not contain an entry for ${archiveName}`);
	}
	const actual = sha256File(archivePath);
	if (actual !== expected) {
		throw new Error(`SHA-256 mismatch for ${archiveName}: expected ${expected}, got ${actual}`);
	}
}

function extractArchive(archivePath, destDir, isWin) {
	fs.mkdirSync(destDir, { recursive: true });
	if (isWin) {
		const tarRes = spawnSync('tar', ['-xf', archivePath, '-C', destDir], { stdio: 'pipe' });
		if (tarRes.status === 0) return;
		const psCmd = 'Expand-Archive -LiteralPath $env:NS_ZIP_ARCHIVE -DestinationPath $env:NS_ZIP_DEST -Force';
		const psRes = spawnSync('powershell', ['-NoProfile', '-Command', psCmd], {
			stdio: 'pipe',
			env: Object.assign({}, process.env, {
				NS_ZIP_ARCHIVE: archivePath,
				NS_ZIP_DEST: destDir,
			}),
		});
		if (psRes.status !== 0) {
			throw new Error(`Failed to extract ${archivePath}: ${(psRes.stderr || '').toString()}`);
		}
		return;
	}
	const tarRes = spawnSync('tar', ['-xzf', archivePath, '-C', destDir], { stdio: 'pipe' });
	if (tarRes.status !== 0) {
		throw new Error(`Failed to extract ${archivePath}: ${(tarRes.stderr || '').toString()}`);
	}
}

function findFileRecursive(dir, targetName) {
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isFile() && entry.name.toLowerCase() === targetName.toLowerCase()) {
			return full;
		}
		if (entry.isDirectory()) {
			const nested = findFileRecursive(full, targetName);
			if (nested) return nested;
		}
	}
	return null;
}

async function ensureNativeBinary() {
	if (process.env.NS_CLI_BIN) {
		const explicit = path.resolve(process.env.NS_CLI_BIN);
		if (!isExistingFile(explicit)) {
			throw new Error(`NS_CLI_BIN points to a missing or non-file path: ${explicit}`);
		}
		return explicit;
	}

	const info = resolvePlatformTarget();
	const repo = validateRepo(process.env.NS_RELEASE_REPO || 'NativeScript/nativescript-cli');
	const rawVersion = validateVersion(process.env.NS_CLI_VERSION || 'latest');
	const resolvedTag = rawVersion === 'latest'
		? await resolveLatestTag(repo)
		: normalizeTag(rawVersion);

	const repoScope = sanitizeRepoId(repo);
	const cacheDir = resolveCacheDir(repoScope, resolvedTag, info.target);
	const cachedBin = path.join(cacheDir, info.binaryName);

	if (isExistingFile(cachedBin)) {
		return cachedBin;
	}

	const baseUrl = `https://github.com/${repo}/releases/download/${resolvedTag}`;

	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ns-npm-bin-'));
	try {
		const archivePath = path.join(tmpDir, info.archive);
		const sumsPath = path.join(tmpDir, 'SHA256SUMS.txt');

		await downloadToFile(`${baseUrl}/${info.archive}`, archivePath);
		await downloadToFile(`${baseUrl}/SHA256SUMS.txt`, sumsPath);
		verifyChecksum(archivePath, info.archive, sumsPath);

		const extractDir = path.join(tmpDir, 'extract');
		extractArchive(archivePath, extractDir, info.isWin);
		const extracted = findFileRecursive(extractDir, info.binaryName);
		if (!extracted) {
			throw new Error(`Archive ${info.archive} did not contain ${info.binaryName}`);
		}

		fs.mkdirSync(cacheDir, { recursive: true });
		const randSuffix = crypto.randomBytes(8).toString('hex');
		const staged = path.join(cacheDir, `${info.binaryName}.tmp.${process.pid}.${randSuffix}`);
		try {
			fs.copyFileSync(extracted, staged);
			if (!info.isWin) {
				fs.chmodSync(staged, 0o755);
			}
			try {
				fs.renameSync(staged, cachedBin);
			} catch (renameErr) {
				if (isExistingFile(cachedBin)) {
					try { fs.unlinkSync(staged); } catch (_) {}
					return cachedBin;
				}
				throw renameErr;
			}
			return cachedBin;
		} catch (err) {
			try { fs.unlinkSync(staged); } catch (_) {}
			throw err;
		}
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
}

async function main() {
	const binaryPath = await ensureNativeBinary();
	const res = spawnSync(binaryPath, process.argv.slice(2), { stdio: 'inherit' });
	if (res.error) {
		throw res.error;
	}
	if (res.signal) {
		process.kill(process.pid, res.signal);
		return;
	}
	process.exit(res.status === null ? 1 : res.status);
}

if (require.main === module) {
	main().catch((err) => {
		process.stderr.write(`ns launcher error: ${err && err.message ? err.message : String(err)}\n`);
		process.exit(1);
	});
} else {
	module.exports = {
		validateRepo,
		validateVersion,
		normalizeTag,
		sanitizeRepoId,
		assertHttpsUrl,
		resolvePlatformTarget,
		resolveCacheDir,
		verifyChecksum,
		isExistingFile,
	};
}

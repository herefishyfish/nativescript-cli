#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const https = require('https');
const http = require('http');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const pkg = require('../package.json');

function resolvePlatformTarget() {
	const platformMap = {
		win32: 'windows',
		darwin: 'macos',
		linux: 'linux',
	};
	const archMap = {
		x64: 'x86_64',
		arm64: 'arm64',
	};
	const plat = platformMap[process.platform];
	const arch = archMap[process.arch];
	if (!plat || !arch) {
		throw new Error(`Unsupported platform/architecture: ${process.platform}/${process.arch}`);
	}
	const isWin = process.platform === 'win32';
	return {
		target: `${plat}-${arch}`,
		archive: isWin ? `ns-${plat}-${arch}.zip` : `ns-${plat}-${arch}.tar.gz`,
		binaryName: isWin ? 'ns.exe' : 'ns',
		isWin,
	};
}

function resolveCacheDir(versionTag, target) {
	if (process.env.NS_CLI_CACHE_DIR) {
		return path.join(path.resolve(process.env.NS_CLI_CACHE_DIR), versionTag, target);
	}
	if (process.platform === 'win32') {
		const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
		return path.join(base, 'NativeScript', 'cache', versionTag, target);
	}
	const xdg = process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache');
	return path.join(xdg, 'nativescript-cli', versionTag, target);
}

function downloadToFile(urlStr, destPath, redirectsLeft) {
	const remaining = redirectsLeft === undefined ? 5 : redirectsLeft;
	return new Promise((resolve, reject) => {
		const client = urlStr.startsWith('http://') ? http : https;
		const req = client.get(
			urlStr,
			{ headers: { 'User-Agent': `nativescript-cli-npm/${pkg.version}` } },
			(res) => {
				if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
					res.resume();
					if (remaining <= 0) {
						reject(new Error(`Too many redirects downloading ${urlStr}`));
						return;
					}
					const nextUrl = new URL(res.headers.location, urlStr).toString();
					downloadToFile(nextUrl, destPath, remaining - 1).then(resolve, reject);
					return;
				}
				if (res.statusCode !== 200) {
					res.resume();
					reject(new Error(`HTTP ${res.statusCode} downloading ${urlStr}`));
					return;
				}
				const out = fs.createWriteStream(destPath);
				res.pipe(out);
				out.on('finish', () => out.close(resolve));
				out.on('error', (err) => {
					try { fs.unlinkSync(destPath); } catch (_) {}
					reject(err);
				});
			}
		);
		req.on('error', reject);
	});
}

function sha256File(filePath) {
	const hash = crypto.createHash('sha256');
	hash.update(fs.readFileSync(filePath));
	return hash.digest('hex').toLowerCase();
}

function verifyChecksumIfPresent(archivePath, archiveName, sumsPath) {
	if (!fs.existsSync(sumsPath)) return;
	const lines = fs.readFileSync(sumsPath, 'utf8').split(/\r?\n/);
	let expected = null;
	for (const line of lines) {
		const m = line.trim().match(/^([0-9a-fA-F]{64})\s+\*?(.+)$/);
		if (m && path.basename(m[2].trim()) === archiveName) {
			expected = m[1].toLowerCase();
			break;
		}
	}
	if (!expected) return;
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
		const psCmd = `Expand-Archive -LiteralPath '${archivePath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`;
		const psRes = spawnSync('powershell', ['-NoProfile', '-Command', psCmd], { stdio: 'pipe' });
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
		if (!fs.existsSync(explicit)) {
			throw new Error(`NS_CLI_BIN points to a missing file: ${explicit}`);
		}
		return explicit;
	}

	const info = resolvePlatformTarget();
	const versionTag = process.env.NS_CLI_VERSION || 'latest';
	const cacheDir = resolveCacheDir(versionTag, info.target);
	const cachedBin = path.join(cacheDir, info.binaryName);

	if (fs.existsSync(cachedBin)) {
		return cachedBin;
	}

	const repo = process.env.NS_RELEASE_REPO || 'NativeScript/nativescript-cli';
	const baseUrl = versionTag === 'latest'
		? `https://github.com/${repo}/releases/latest/download`
		: `https://github.com/${repo}/releases/download/${versionTag.startsWith('v') ? versionTag : `v${versionTag}`}`;

	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ns-npm-bin-'));
	try {
		const archivePath = path.join(tmpDir, info.archive);
		const sumsPath = path.join(tmpDir, 'SHA256SUMS.txt');

		await downloadToFile(`${baseUrl}/${info.archive}`, archivePath);
		try {
			await downloadToFile(`${baseUrl}/SHA256SUMS.txt`, sumsPath);
		} catch (_) {
			// Checksums file is optional when pointing at custom mirrors or prereleases.
		}
		verifyChecksumIfPresent(archivePath, info.archive, sumsPath);

		const extractDir = path.join(tmpDir, 'extract');
		extractArchive(archivePath, extractDir, info.isWin);
		const extracted = findFileRecursive(extractDir, info.binaryName);
		if (!extracted) {
			throw new Error(`Archive ${info.archive} did not contain ${info.binaryName}`);
		}

		fs.mkdirSync(cacheDir, { recursive: true });
		const staged = path.join(cacheDir, `${info.binaryName}.tmp.${process.pid}`);
		fs.copyFileSync(extracted, staged);
		if (!info.isWin) {
			fs.chmodSync(staged, 0o755);
		}
		fs.renameSync(staged, cachedBin);
		return cachedBin;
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

main().catch((err) => {
	process.stderr.write(`ns launcher error: ${err && err.message ? err.message : String(err)}\n`);
	process.exit(1);
});

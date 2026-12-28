import * as fs from "fs";
import * as path from "path";
import { IFileSystem } from "../../common/declarations";

type WriteFs = Pick<IFileSystem, "exists" | "writeFile">;
type CopyFs = Pick<IFileSystem, "exists" | "copyFile">;
type SyncFs = Pick<
	IFileSystem,
	"exists" | "ensureDirectoryExists" | "copyFile" | "deleteDirectory"
>;

/** Writes `content` to `filePath` only when the file does not exist or its text changed. */
export function writeFileIfChanged(
	filePath: string,
	content: string,
	fsService?: WriteFs,
): boolean {
	const exists = fsService
		? fsService.exists(filePath)
		: fs.existsSync(filePath);
	if (exists) {
		try {
			if (fs.readFileSync(filePath, "utf8") === content) {
				return false;
			}
		} catch {
			/* rewrite */
		}
	}
	if (fsService) {
		fsService.writeFile(filePath, content);
	} else {
		fs.mkdirSync(path.dirname(filePath), { recursive: true });
		fs.writeFileSync(filePath, content, "utf8");
	}
	return true;
}

/** Copies `srcPath` to `destPath` only when `destPath` is missing or differs in bytes. */
export function copyFileIfChanged(
	srcPath: string,
	destPath: string,
	fsService?: CopyFs,
): boolean {
	const exists = fsService
		? fsService.exists(destPath)
		: fs.existsSync(destPath);
	if (exists) {
		try {
			const srcStat = fs.statSync(srcPath);
			const destStat = fs.lstatSync(destPath);
			if (
				destStat.isFile() &&
				srcStat.size === destStat.size &&
				Buffer.compare(fs.readFileSync(srcPath), fs.readFileSync(destPath)) ===
					0
			) {
				return false;
			}
		} catch {
			/* recopy */
		}
	}
	if (fsService) {
		fsService.copyFile(srcPath, destPath);
	} else {
		fs.mkdirSync(path.dirname(destPath), { recursive: true });
		fs.copyFileSync(srcPath, destPath);
	}
	return true;
}

/**
 * Incrementally mirrors `srcDir` into `destDir`, preserving mtimes of unchanged files for
 * MSBuild incremental builds. Handles NTFS case-only renames and optionally prunes files
 * deleted from `srcDir` (`prune: true` by default).
 */
export function syncDirectoryIncremental(
	srcDir: string,
	destDir: string,
	options?: { prune?: boolean; fsService?: SyncFs },
): void {
	const prune = options?.prune ?? true;
	const fsService = options?.fsService;
	if (fsService) {
		fsService.ensureDirectoryExists(destDir);
	} else {
		fs.mkdirSync(destDir, { recursive: true });
	}

	const existingByLower = new Map<string, fs.Dirent>();
	for (const existing of fs.readdirSync(destDir, { withFileTypes: true })) {
		existingByLower.set(existing.name.toLowerCase(), existing);
	}

	const srcEntries = fs.readdirSync(srcDir, { withFileTypes: true });
	const srcNamesLower = new Set(srcEntries.map((e) => e.name.toLowerCase()));

	for (const e of srcEntries) {
		const srcPath = path.join(srcDir, e.name);
		const destPath = path.join(destDir, e.name);
		const existing = existingByLower.get(e.name.toLowerCase());

		if (existing && existing.name !== e.name) {
			// Case-only rename on NTFS: update directory entry casing in place without rewriting bytes.
			const currentPath = path.join(destDir, existing.name);
			fs.renameSync(currentPath, destPath);
		}

		let destStat: fs.Stats | null = null;
		try {
			destStat = fs.lstatSync(destPath);
		} catch {
			destStat = null;
		}

		if (e.isDirectory()) {
			if (destStat && !destStat.isDirectory()) {
				fs.rmSync(destPath, { force: true });
			}
			syncDirectoryIncremental(srcPath, destPath, options);
		} else if (e.isFile()) {
			if (destStat && destStat.isDirectory()) {
				if (fsService) {
					fsService.deleteDirectory(destPath);
				} else {
					fs.rmSync(destPath, { recursive: true, force: true });
				}
			}
			copyFileIfChanged(srcPath, destPath, fsService);
		}
	}

	if (prune) {
		for (const existing of fs.readdirSync(destDir, { withFileTypes: true })) {
			if (!srcNamesLower.has(existing.name.toLowerCase())) {
				const stalePath = path.join(destDir, existing.name);
				if (existing.isDirectory()) {
					if (fsService) {
						fsService.deleteDirectory(stalePath);
					} else {
						fs.rmSync(stalePath, { recursive: true, force: true });
					}
				} else {
					fs.rmSync(stalePath, { force: true });
				}
			}
		}
	}
}

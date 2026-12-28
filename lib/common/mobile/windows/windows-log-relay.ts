import * as os from "os";
import { StringDecoder } from "string_decoder";

// Internal Rust runtime diagnostics written via debug_output(). Useful in
// VS Output / DebugView but noisy in the CLI. Suppress them; errors/exceptions
// are kept because their prefix contains "error", "exception", or "PANIC".
export const WINDOWS_INTERNAL_LOG_PREFIXES = [
	"[NativeScript] init_console:",
	"[NativeScript] log file:",
	"[NativeScript] delegate ctor:",
];

export function isWindowsInternalTrace(line: string): boolean {
	return WINDOWS_INTERNAL_LOG_PREFIXES.some((p) => line.startsWith(p));
}

export type WindowsLogSource = "pipe" | "file";

/**
 * Deduplicates lines arriving from both piped stdout/stderr and the console.log file tailer
 * without dropping legitimate repeated log lines from the same source.
 */
export class CrossSourceLogDeduper {
	private readonly _windowMs: number;
	private readonly _maxKeys: number;
	private _recentPipeLogs: Map<string, number[]> = new Map();
	private _recentFileLogs: Map<string, number[]> = new Map();

	constructor(windowMs = 2000, maxKeys = 4096) {
		this._windowMs = windowMs;
		this._maxKeys = maxKeys;
	}

	public reset(): void {
		this._recentPipeLogs.clear();
		this._recentFileLogs.clear();
	}

	public shouldEmit(source: WindowsLogSource, line: string): boolean {
		const now = Date.now();
		const cutoff = now - this._windowMs;
		const otherMap =
			source === "pipe" ? this._recentFileLogs : this._recentPipeLogs;
		const ownMap =
			source === "pipe" ? this._recentPipeLogs : this._recentFileLogs;

		const otherTimes = otherMap.get(line);
		if (otherTimes) {
			while (otherTimes.length > 0 && otherTimes[0] < cutoff) {
				otherTimes.shift();
			}
			if (otherTimes.length > 0) {
				otherTimes.shift();
				if (otherTimes.length === 0) {
					otherMap.delete(line);
				}
				return false;
			}
			otherMap.delete(line);
		}

		let ownTimes = ownMap.get(line);
		if (!ownTimes) {
			if (ownMap.size >= this._maxKeys) {
				this._pruneExpired(ownMap, cutoff);
			}
			if (ownMap.size >= this._maxKeys) {
				const oldestKey = ownMap.keys().next().value;
				if (oldestKey !== undefined) {
					ownMap.delete(oldestKey);
				}
			}
			ownTimes = [];
			ownMap.set(line, ownTimes);
		}
		while (ownTimes.length > 0 && ownTimes[0] < cutoff) {
			ownTimes.shift();
		}
		ownTimes.push(now);
		return true;
	}

	private _pruneExpired(map: Map<string, number[]>, cutoff: number): void {
		for (const [key, times] of map) {
			while (times.length > 0 && times[0] < cutoff) {
				times.shift();
			}
			if (times.length === 0) {
				map.delete(key);
			}
		}
	}
}

export class WindowsLogRelay {
	private readonly _deduper = new CrossSourceLogDeduper();

	constructor(
		private readonly _deviceLogProvider: Mobile.IDeviceLogProvider,
		private readonly _deviceId: string = os.hostname(),
	) {}

	public reset(): void {
		this._deduper.reset();
	}

	public emit(source: WindowsLogSource, line: string): void {
		if (!line.trim() || isWindowsInternalTrace(line)) {
			return;
		}
		if (this._deduper.shouldEmit(source, line)) {
			this._deviceLogProvider.logData(line, "Windows", this._deviceId);
		}
	}
}

export interface ILineDecoder {
	push(chunk: Buffer | string): void;
	flush(): void;
	reset(): void;
}

/**
 * Decodes chunked UTF-8 byte streams into complete newline-delimited lines so multi-byte
 * sequences or partial writes split across reads never corrupt or emit premature fragments.
 */
export function createLineDecoder(
	onLine: (line: string) => void,
): ILineDecoder {
	let decoder = new StringDecoder("utf8");
	let buffer = "";

	const emitRawLine = (rawLine: string) => {
		const line = rawLine.replace(/\r$/, "");
		if (line.trim()) {
			onLine(line);
		}
	};

	return {
		push(chunk: Buffer | string): void {
			buffer += typeof chunk === "string" ? chunk : decoder.write(chunk);
			const lines = buffer.split("\n");
			buffer = lines.pop() ?? "";
			for (const line of lines) {
				emitRawLine(line);
			}
		},
		flush(): void {
			const tail = buffer + decoder.end();
			buffer = "";
			decoder = new StringDecoder("utf8");
			if (tail) {
				emitRawLine(tail);
			}
		},
		reset(): void {
			decoder = new StringDecoder("utf8");
			buffer = "";
		},
	};
}

/**
 * Attaches UTF-8-safe line-buffered forwarding for a child process pipe, gated by `isActive`.
 * Returns a detach callback that unregisters listeners so stale pipes cannot leak into a new run.
 */
export function attachPipedOutput(
	stream: NodeJS.ReadableStream | null,
	onLine: (line: string) => void,
	isActive: () => boolean,
): () => void {
	if (!stream) {
		return () => undefined;
	}
	const lineDecoder = createLineDecoder((line) => {
		if (isActive()) {
			onLine(line);
		}
	});
	const onData = (chunk: Buffer | string) => {
		if (!isActive()) {
			return;
		}
		lineDecoder.push(chunk);
	};
	const onEnd = () => {
		if (isActive()) {
			lineDecoder.flush();
		}
	};
	stream.on("data", onData);
	stream.on("end", onEnd);
	return () => {
		stream.removeListener("data", onData);
		stream.removeListener("end", onEnd);
	};
}

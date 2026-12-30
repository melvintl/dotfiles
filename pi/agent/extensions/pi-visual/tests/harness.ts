/** Shared by the test files: a counter, a scratch directory under the OS temp dir, and small helpers. No pi imports. */
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const state = { failures: 0, passed: 0, skipped: [] as string[] };

export function check(ok: unknown, label: string, detail?: unknown): boolean {
	console.log(`${ok ? "ok  " : "FAIL"} ${label}${!ok && detail !== undefined ? `\n     ${String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 1200)}` : ""}`);
	if (ok) state.passed++;
	else state.failures++;
	return Boolean(ok);
}

export function section(name: string): void {
	console.log(`\n# ${name}`);
}

const scratch: string[] = [];
/** A throwaway directory, never under the real visuals directory or $HOME. */
export function tempDir(label: string): string {
	const dir = mkdtempSync(join(tmpdir(), `pi-visual-test-${label}-`));
	scratch.push(dir);
	return dir;
}
export function cleanup(): void {
	for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}

export async function throwsWith(fn: () => unknown, pattern: RegExp): Promise<string | true> {
	try {
		await fn();
	} catch (error) {
		const message = (error as Error).message;
		return pattern.test(message) ? true : `threw, but the message was: ${message}`;
	}
	return "did not throw";
}
/** check() that an action throws an error matching the pattern. */
export async function rejects(fn: () => unknown, pattern: RegExp, label: string): Promise<void> {
	const got = await throwsWith(fn, pattern);
	check(got === true, label, got);
}

export function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const probe = createServer();
		probe.once("error", reject);
		probe.listen(0, "127.0.0.1", () => {
			const { port } = probe.address() as { port: number };
			probe.close(() => resolve(port));
		});
	});
}

export const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

export async function until<T>(fn: () => T | undefined | false | Promise<T | undefined | false>, ms = 4000): Promise<T | undefined> {
	const end = Date.now() + ms;
	for (;;) {
		const got = await fn();
		if (got) return got;
		if (Date.now() > end) return undefined;
		await wait(50);
	}
}

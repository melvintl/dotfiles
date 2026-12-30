/**
 * A small driver for headless Chrome over its debugging pipe, for tests that need a real browser
 * around the viewer (the check has its own, inside checkVisual). Fresh temporary profile, no
 * debugging port; the browser is killed and the profile removed when the callback returns.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";

export interface Tab {
	/** Navigate and wait for the load event plus `settle` ms. */
	goto(url: string, options?: { width?: number; height?: number; settle?: number; media?: "print" | "screen" }): Promise<void>;
	/** Evaluate in the top page. */
	eval<T = unknown>(expression: string): Promise<T>;
	/** Evaluate inside the first frame whose URL contains `urlPart` (sandboxed frames are separate targets). */
	frame<T = unknown>(urlPart: string, expression: string): Promise<T>;
	key(key: string, options?: { code?: string; modifiers?: number }): Promise<void>;
	click(x: number, y: number): Promise<void>;
	/** The page printed with Chrome's defaults; returns the number of sheets. */
	pdfPages(): Promise<number>;
	/** Printed with the page's own paper size (@page), as the browser's print dialog does: sheets and their shape. */
	pdfPaper(): Promise<{ pages: number; landscape: boolean }>;
	/** Console errors, exceptions and failed requests since the last goto. */
	errors(): string[];
	send(method: string, params?: Record<string, unknown>, sessionId?: string): Promise<any>;
}

const CANDIDATES = process.env.PI_VISUAL_BROWSER ? [process.env.PI_VISUAL_BROWSER] : process.platform === "darwin"
	? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium"]
	: ["google-chrome", "chromium", "chromium-browser", "chrome"];

/** Run `fn` with a browser tab. Returns undefined (and runs nothing) when no browser can be started. */
export async function withBrowser<T>(fn: (tab: Tab) => Promise<T>): Promise<T | undefined> {
	const profile = mkdtempSync(join(tmpdir(), "pi-visual-test-chrome-"));
	let child: ReturnType<typeof spawn> | undefined;
	for (const executable of CANDIDATES) {
		const attempt = spawn(executable, ["--headless=new", "--remote-debugging-pipe", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-background-networking", "about:blank"], { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] });
		const ok = await new Promise<boolean>((resolve) => { attempt.once("spawn", () => resolve(true)); attempt.once("error", () => resolve(false)); });
		if (ok) { child = attempt; break; }
	}
	if (!child) { rmSync(profile, { recursive: true, force: true }); return undefined; }
	(child.stderr as Readable).resume();
	const closed = new Promise<void>((resolve) => child!.once("close", () => resolve()));
	const input = child.stdio[3] as Writable;
	const output = child.stdio[4] as Readable;
	input.on("error", () => {});
	let sequence = 0;
	let buffer = "";
	const pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
	const events: { method: string; params: any; sessionId?: string }[] = [];
	const waiters: { method: string; done: () => void }[] = [];
	output.setEncoding("utf8");
	output.on("data", (chunk: string) => {
		buffer += chunk;
		for (let end = buffer.indexOf("\0"); end >= 0; end = buffer.indexOf("\0")) {
			const message = JSON.parse(buffer.slice(0, end));
			buffer = buffer.slice(end + 1);
			if (message.id !== undefined) {
				const waiting = pending.get(message.id);
				pending.delete(message.id);
				if (message.error) waiting?.reject(new Error(message.error.message));
				else waiting?.resolve(message.result);
			} else {
				events.push(message);
				for (const waiter of waiters.splice(0)) (waiter.method === message.method ? waiter.done() : waiters.push(waiter));
			}
		}
	});
	let session: string | undefined;
	const send: Tab["send"] = (method, params = {}, sessionId = session) => new Promise((resolve, reject) => {
		const id = ++sequence;
		pending.set(id, { resolve, reject });
		setTimeout(() => { if (pending.delete(id)) reject(new Error(`${method} timed out`)); }, 30_000);
		input.write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
	});
	const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
	const evaluate = async (expression: string, sessionId?: string) => {
		const got = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId);
		if (got.exceptionDetails) throw new Error(got.exceptionDetails.exception?.description ?? got.exceptionDetails.text);
		return got.result.value;
	};
	try {
		const target = await send("Target.createTarget", { url: "about:blank" }, "");
		session = (await send("Target.attachToTarget", { targetId: target.targetId, flatten: true }, "")).sessionId;
		for (const domain of ["Page", "Runtime", "Log", "Network"]) await send(`${domain}.enable`);
		const tab: Tab = {
			send,
			async goto(url, { width = 1280, height = 900, settle = 600, media = "screen" } = {}) {
				await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
				await send("Emulation.setEmulatedMedia", { media: media === "print" ? "print" : "" });
				events.length = 0;
				const loaded = new Promise<void>((done) => waiters.push({ method: "Page.loadEventFired", done }));
				await send("Page.navigate", { url });
				await Promise.race([loaded, wait(10_000)]);
				await wait(settle);
			},
			eval: (expression) => evaluate(expression),
			async frame(urlPart, expression) {
				const { targetInfos } = await send("Target.getTargets", {}, "");
				const found = targetInfos.find((info: { type: string; url: string }) => info.type === "iframe" && info.url.includes(urlPart));
				if (!found) throw new Error(`no frame whose address contains ${urlPart}`);
				const attached = await send("Target.attachToTarget", { targetId: found.targetId, flatten: true }, "");
				try { return await evaluate(expression, attached.sessionId); } finally { await send("Target.detachFromTarget", { sessionId: attached.sessionId }, "").catch(() => {}); }
			},
			async key(key, { code = key.length === 1 ? `Key${key.toUpperCase()}` : key, modifiers = 0 } = {}) {
				const virtual: Record<string, number> = { ArrowRight: 39, ArrowLeft: 37, ArrowDown: 40, ArrowUp: 38, Escape: 27, Enter: 13 };
				for (const type of ["rawKeyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key, code, modifiers, windowsVirtualKeyCode: virtual[key] ?? key.toUpperCase().charCodeAt(0) });
			},
			async click(x, y) {
				for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
			},
			async pdfPages() {
				const { data } = await send("Page.printToPDF", { printBackground: false });
				const pdf = Buffer.from(data, "base64").toString("latin1");
				return (pdf.match(/\/Type\s*\/Page[^s]/g) ?? []).length;
			},
			async pdfPaper() {
				const { data } = await send("Page.printToPDF", { printBackground: false, preferCSSPageSize: true });
				const pdf = Buffer.from(data, "base64").toString("latin1");
				const boxes = [...pdf.matchAll(/\/MediaBox\s*\[\s*[\d.]+\s+[\d.]+\s+([\d.]+)\s+([\d.]+)\s*\]/g)].map((box) => Number(box[1]) > Number(box[2]));
				return { pages: (pdf.match(/\/Type\s*\/Page[^s]/g) ?? []).length, landscape: boxes.length > 0 && boxes.every(Boolean) };
			},
			errors() {
				return events.flatMap((event) => {
					if (event.method === "Runtime.exceptionThrown") return [`exception: ${event.params.exceptionDetails.exception?.description ?? event.params.exceptionDetails.text}`];
					if (event.method === "Runtime.consoleAPICalled" && event.params.type === "error") return [`console: ${event.params.args.map((arg: { value?: unknown; description?: string }) => arg.value ?? arg.description).join(" ")}`];
					if (event.method === "Log.entryAdded" && event.params.entry.level === "error") return [`log: ${event.params.entry.text} ${event.params.entry.url ?? ""}`];
					return [];
				});
			},
		};
		return await fn(tab);
	} finally {
		child.kill("SIGKILL");
		await closed;
		rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
	}
}
